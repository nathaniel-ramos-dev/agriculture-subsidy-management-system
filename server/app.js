import crypto from 'node:crypto';
import fs from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import connectPgSimple from 'connect-pg-simple';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import session from 'express-session';
import helmet from 'helmet';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  getBarangayNames,
  getCropTypeById,
  getCropTypes,
  initializeDatabase,
  isKnownBarangay,
  pool,
} from './db.js';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const viewsDir = path.join(rootDir, 'views');
const distDir = path.join(rootDir, 'dist');
const ocrCacheDir = path.join(rootDir, '.cache', 'tesseract');
fs.mkdirSync(ocrCacheDir, { recursive: true });
const PgSessionStore = connectPgSimple(session);
const sessionSecret = process.env.SESSION_SECRET;
const isProduction = process.env.NODE_ENV === 'production';

if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must contain at least 32 characters.');
}

const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

const parseList = (value) =>
  String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const asList = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  return parseList(value);
};

const isValidBarangaySelection = (value, currentValue = '') => {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return false;
  return isKnownBarangay(trimmed) || trimmed === String(currentValue).trim();
};

const parsePositiveNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const parseNonNegativeNumber = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

const isValidDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};

const isValidPassword = (value) =>
  value.length >= 10 && Buffer.byteLength(value, 'utf8') <= 72;

const MAX_ID_BYTES = 5 * 1024 * 1024;

const ID_DOCUMENT_TYPES = [
  { value: 'philsys_national_id', label: 'Philippine National ID (PhilSys)' },
  { value: 'drivers_license', label: "Driver's License" },
  { value: 'passport', label: 'Passport' },
  { value: 'umid', label: 'UMID' },
  { value: 'voters_id', label: "Voter's ID / Voter's Certificate" },
  { value: 'postal_id', label: 'Postal ID' },
  { value: 'senior_citizen_id', label: 'Senior Citizen ID' },
  { value: 'pwd_id', label: 'PWD ID' },
  { value: 'prc_id', label: 'PRC ID' },
  { value: 'nbi_clearance', label: 'NBI Clearance' },
  { value: 'police_clearance', label: 'Police Clearance' },
  { value: 'barangay_id', label: 'Barangay ID' },
  { value: 'rsbsa_id', label: 'RSBSA Farmer ID' },
  { value: 'other_government_id', label: 'Other government-issued ID' },
];

const ID_DOCUMENT_VALUES = new Set(ID_DOCUMENT_TYPES.map((type) => type.value));

const identityHashSecret = process.env.IDENTITY_HASH_SECRET || sessionSecret;

const normalizeIdNumber = (value) =>
  String(value ?? '')
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase();

const hashIdNumber = (value) =>
  crypto.createHmac('sha256', identityHashSecret).update(value).digest('hex');

const detectDocumentMime = (buffer) => {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString() === '%PDF') {
    return 'application/pdf';
  }
  return null;
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ID_BYTES, files: 1, fields: 25 },
});

const OCR_KEYWORDS = [
  'PHILIPPINE',
  'PILIPINAS',
  'PHILSYS',
  'PAMBANSANG',
  'PAGKAKAKILANLAN',
  'REPUBLIKA',
  'IDENTIFICATION',
];

let ocrQueue = Promise.resolve();

function resolveCropNames(values) {
  const names = [];
  for (const value of values) {
    const cropType = getCropTypeById(value);
    if (!cropType) return null;
    names.push(cropType.name);
  }
  return [...new Set(names)];
}

function validateIdUpload(req) {
  const file = (req.files ?? []).find(
    (item) => item.fieldname === 'id_document',
  );
  if (!file?.size) {
    return {
      error:
        'Upload a clear photo or PDF of a valid government-issued ID. The file is required.',
    };
  }
  if (file.size > MAX_ID_BYTES) {
    return { error: 'The ID file must be 5 MB or smaller.' };
  }
  const mimeType = detectDocumentMime(file.buffer);
  if (!mimeType) {
    return {
      error: 'The ID file must be a JPEG, PNG, or PDF.',
    };
  }
  return { file, mimeType };
}

async function runVerificationOcr(accountId) {
  const result = await pool.query(
    `SELECT file_data, mime_type, id_number_last4
     FROM farmer_verifications WHERE account_id = $1`,
    [accountId],
  );
  const record = result.rows[0];
  if (!record) return;

  if (!['image/jpeg', 'image/png'].includes(record.mime_type)) {
    await pool.query(
      `UPDATE farmer_verifications
       SET ocr_status = 'skipped', updated_at = NOW()
       WHERE account_id = $1`,
      [accountId],
    );
    return;
  }

  try {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('eng', 1, {
      cachePath: ocrCacheDir,
    });
    let text = '';
    let confidence = null;
    try {
      const { data } = await worker.recognize(record.file_data);
      text = String(data.text ?? '');
      confidence = Number.isFinite(data.confidence) ? data.confidence : null;
    } finally {
      await worker.terminate();
    }

    const normalizedText = text.replace(/[^a-z0-9]/gi, '').toUpperCase();
    const idMatch = normalizedText.includes(
      String(record.id_number_last4 ?? '').toUpperCase(),
    );
    const keywordMatch = OCR_KEYWORDS.some((keyword) =>
      normalizedText.includes(keyword),
    );

    await pool.query(
      `UPDATE farmer_verifications
       SET ocr_status = 'done', ocr_text = $2, ocr_confidence = $3,
           ocr_id_match = $4, ocr_keyword_match = $5, updated_at = NOW()
       WHERE account_id = $1`,
      [accountId, text.slice(0, 4000), confidence, idMatch, keywordMatch],
    );
  } catch (error) {
    console.error('ID OCR failed:', error.message);
    await pool.query(
      `UPDATE farmer_verifications
       SET ocr_status = 'failed', updated_at = NOW()
       WHERE account_id = $1`,
      [accountId],
    );
  }
}

function queueVerificationOcr(accountId) {
  ocrQueue = ocrQueue
    .then(() => runVerificationOcr(accountId))
    .catch((error) => console.error('OCR queue failed:', error.message));
  return ocrQueue;
}

function flash(req, type, message) {
  req.session.flash = { type, message };
}

function redirectWithMessage(req, res, path, type, message) {
  flash(req, type, message);
  res.redirect(path);
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.session.user) {
      return res.redirect(
        role === 'officer' ? '/officer/auth/login' : '/farmer/auth/login',
      );
    }

    if (req.session.user.role !== role) {
      return res.redirect(
        req.session.user.role === 'officer'
          ? '/officer/dashboard'
          : '/farmer/dashboard',
      );
    }

    next();
  };
}

function sameOriginReferer(req) {
  const referer = req.get('referer');
  if (!referer) return null;
  try {
    const url = new URL(referer);
    if (url.host !== req.get('host')) return null;
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

function csrfProtection(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return next();
  }

  const token = req.body?._csrf;
  const submittedToken =
    typeof token === 'string' ? Buffer.from(token) : Buffer.alloc(0);
  const sessionToken = Buffer.from(req.session.csrfToken ?? '');
  if (
    sessionToken.length &&
    submittedToken.length === sessionToken.length &&
    crypto.timingSafeEqual(submittedToken, sessionToken)
  ) {
    return next();
  }

  const hasSessionCookie = /(?:^|;\s*)asms\.sid=/.test(
    req.headers.cookie ?? '',
  );
  console.warn(
    `CSRF check failed: ${req.method} ${req.originalUrl} (session cookie ${
      hasSessionCookie ? 'present' : 'missing'
    }, form token ${submittedToken.length ? 'present' : 'missing'})`,
  );

  if (!hasSessionCookie) {
    // Without the cookie there is no session to compare against, so no form
    // can ever validate. Say so instead of looping the user back to a page
    // that will keep failing.
    return renderError(
      res,
      403,
      'Cookies are required',
      'Your browser did not send this site’s session cookie, so the form could not be verified. Allow cookies for this site (or leave private browsing) and try again.',
    );
  }

  // The session itself is fine, so only the submitted token was stale: an old
  // tab, a page restored from the back/forward cache, or a cookie that arrived
  // after the form was rendered. Send the user back to the page that submitted
  // the form so it re-renders with a fresh token instead of dead-ending here.
  const back = sameOriginReferer(req);
  if (back) {
    flash(
      req,
      'error',
      'That form had expired. It has been refreshed — please submit it again.',
    );
    return res.redirect(303, back);
  }

  return renderError(
    res,
    403,
    'Form expired',
    'This form expired. Return to the page and try again.',
  );
}

function renderError(res, status, title, message) {
  return res.status(status).render('error', { title, message });
}

function getApplicationEligibility(profile, program) {
  const barangayMatches =
    program.covered_barangays.length === 0 ||
    program.covered_barangays.some(
      (barangay) => barangay.toLowerCase() === profile.barangay.toLowerCase(),
    );
  const cropMatches =
    program.qualified_crops.length === 0 ||
    profile.crops.some((crop) =>
      program.qualified_crops.some(
        (qualifiedCrop) => qualifiedCrop.toLowerCase() === crop.toLowerCase(),
      ),
    );
  const farmSizeMatches =
    Number(profile.farm_size_hectares) >= Number(program.min_farm_hectares) &&
    Number(profile.farm_size_hectares) <= Number(program.max_farm_hectares);

  return { barangayMatches, cropMatches, farmSizeMatches };
}

async function beginTransaction() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    return client;
  } catch (error) {
    client.release();
    throw error;
  }
}

export async function createApp() {
  await initializeDatabase();

  const app = express();
  const httpServer = createHttpServer(app);
  const dummyPasswordHash = await bcrypt.hash(
    crypto.randomBytes(32).toString('hex'),
    12,
  );
  app.disable('x-powered-by');
  app.set('views', viewsDir);
  app.set('view engine', 'ejs');

  // Rendered pages carry a session-bound CSRF token, so they must never be
  // replayed from the browser cache or the back/forward cache: a cached copy
  // submits a token that no longer matches the session. Only rendered HTML is
  // marked no-store, so static assets keep their normal caching.
  app.use((_req, res, next) => {
    const render = res.render.bind(res);
    res.render = (view, options, callback) => {
      res.set('Cache-Control', 'no-store');
      return render(view, options, callback);
    };
    next();
  });

  // TLS usually terminates at a reverse proxy, so Express needs to trust
  // X-Forwarded-Proto before req.secure can be believed. Without this the
  // session cookie below would never be marked secure (or, worse, would be
  // marked secure while the browser is on plain HTTP and silently dropped).
  const trustProxyHops = Number.parseInt(
    process.env.TRUST_PROXY_HOPS ?? '',
    10,
  );
  if (Number.isInteger(trustProxyHops) && trustProxyHops >= 0) {
    app.set('trust proxy', trustProxyHops);
  } else if (isProduction) {
    app.set('trust proxy', 1);
  }
  app.use(
    helmet({
      contentSecurityPolicy: isProduction
        ? undefined
        : {
            directives: {
              ...helmet.contentSecurityPolicy.getDefaultDirectives(),
              'connect-src': ["'self'", 'ws:', 'wss:'],
              'worker-src': ["'self'", 'blob:'],
            },
          },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(
    session({
      store: new PgSessionStore({
        pool,
        tableName: 'user_sessions',
        createTableIfMissing: true,
      }),
      name: 'asms.sid',
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        // "auto" marks the cookie Secure only when the request itself arrived
        // over HTTPS. Tying this to NODE_ENV alone breaks every plain-HTTP
        // origin (localhost, LAN, a bare container): express-session then
        // refuses to send Set-Cookie, so the CSRF token rendered into a form
        // can never be matched on submit and every POST fails with
        // "This form expired."
        secure: 'auto',
        maxAge: 1000 * 60 * 60 * 8,
      },
    }),
  );
  app.use((req, res, next) => {
    req.session.csrfToken ??= crypto.randomBytes(32).toString('hex');
    res.locals.csrfToken = req.session.csrfToken;
    res.locals.user = req.session.user ?? null;
    res.locals.flash = req.session.flash ?? null;
    res.locals.currentPath = req.path;
    delete req.session.flash;
    next();
  });
  // Multipart forms (ID uploads) must be parsed before the CSRF middleware
  // can read the hidden token from req.body.
  app.use((req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    upload.any()(req, res, (error) => {
      if (!error) return next();
      if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
          return renderError(
            res,
            413,
            'File too large',
            'The ID file must be 5 MB or smaller.',
          );
        }
        return renderError(
          res,
          400,
          'Upload problem',
          'Upload exactly one ID file and try again.',
        );
      }
      return next(error);
    });
  });
  app.use(csrfProtection);

  let vite;
  if (isProduction) {
    const manifestPath = path.join(distDir, '.vite', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const mainEntry = manifest['src/main.js'];
    if (!mainEntry) {
      throw new Error(
        `Missing src/main.js entry in Vite manifest: ${manifestPath}`,
      );
    }

    app.locals.assets = mainEntry.css ?? [];
    app.locals.mainScript = `/${mainEntry.file}`;
    app.use(express.static(distDir));
  } else {
    vite = await createViteServer({
      configFile: path.join(rootDir, 'vite.config.js'),
      root: rootDir,
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'custom',
    });
    app.locals.assets = [];
    app.locals.mainScript = '/src/main.js';
    app.use(vite.middlewares);
  }
  app.locals.isProduction = isProduction;

  app.get(
    '/api/health',
    asyncRoute(async (_req, res) => {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', service: 'asms', database: 'connected' });
    }),
  );

  app.get('/api/barangays', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=3600');
    res.json(getBarangayNames());
  });

  app.get('/', (_req, res) =>
    res.render('index/index', {
      title: 'Agriculture Subsidy Management System',
    }),
  );

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  });

  app.get(
    '/farmer/auth/register',
    asyncRoute(async (_req, res) =>
      res.render('farmer/auth/register', {
        title: 'Farmer Registration',
        cropTypes: getCropTypes(),
        documentTypes: ID_DOCUMENT_TYPES,
      }),
    ),
  );
  app.post(
    '/farmer/auth/register',
    authLimiter,
    asyncRoute(async (req, res) => {
      const fullName = String(req.body.full_name ?? '').trim();
      const email = String(req.body.email ?? '')
        .trim()
        .toLowerCase();
      const password = String(req.body.password ?? '');
      const contactNumber = String(req.body.contact_number ?? '').trim();
      const barangay = String(req.body.barangay ?? '').trim();
      const farmSize = parseNonNegativeNumber(req.body.farm_size_hectares);
      const cropTypeIds = asList(req.body.crop_type_ids);
      const crops = resolveCropNames(cropTypeIds);
      const documentType = String(req.body.document_type ?? '').trim();
      const idNumber = normalizeIdNumber(req.body.id_number);
      const consent = req.body.consent === 'yes';
      const idUpload = validateIdUpload(req);

      if (
        fullName.length < 2 ||
        fullName.length > 120 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !isValidPassword(password) ||
        contactNumber.length < 7 ||
        contactNumber.length > 32 ||
        !isValidBarangaySelection(barangay) ||
        farmSize === null ||
        !crops ||
        crops.length === 0
      ) {
        return redirectWithMessage(
          req,
          res,
          '/farmer/auth/register',
          'error',
          'Enter a valid name, email, password (at least 10 characters), contact number, farm size, and at least one crop. Choose your barangay from the list.',
        );
      }

      if (
        !ID_DOCUMENT_VALUES.has(documentType) ||
        idNumber.length < 4 ||
        idNumber.length > 40 ||
        !consent ||
        idUpload.error
      ) {
        return redirectWithMessage(
          req,
          res,
          '/farmer/auth/register',
          'error',
          idUpload.error ??
            'Choose a valid ID type, enter the ID number, and confirm that the ID belongs to you.',
        );
      }

      const idNumberHash = hashIdNumber(idNumber);
      const duplicateId = await pool.query(
        'SELECT 1 FROM farmer_verifications WHERE id_number_hash = $1',
        [idNumberHash],
      );
      if (duplicateId.rowCount) {
        return redirectWithMessage(
          req,
          res,
          '/farmer/auth/register',
          'error',
          'This ID is already registered. If this is your ID, contact your Municipal Agriculture Office.',
        );
      }

      const client = await beginTransaction();
      try {
        const passwordHash = await bcrypt.hash(password, 12);
        const account = await client.query(
          `INSERT INTO accounts (role, email, password_hash)
           VALUES ('farmer', $1, $2)
           RETURNING id, role, email`,
          [email, passwordHash],
        );
        await client.query(
          `INSERT INTO farmer_profiles
            (account_id, full_name, contact_number, barangay, farm_size_hectares, crops)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            account.rows[0].id,
            fullName,
            contactNumber,
            barangay,
            farmSize,
            crops,
          ],
        );
        await client.query(
          `INSERT INTO farmer_verifications
            (account_id, document_type, id_number_hash, id_number_last4,
             original_name, mime_type, size_bytes, file_data, consent_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
          [
            account.rows[0].id,
            documentType,
            idNumberHash,
            idNumber.slice(-4),
            idUpload.file.originalname.slice(0, 200),
            idUpload.mimeType,
            idUpload.file.size,
            idUpload.file.buffer,
          ],
        );
        await client.query('COMMIT');

        queueVerificationOcr(account.rows[0].id);

        await new Promise((resolve, reject) =>
          req.session.regenerate((error) =>
            error ? reject(error) : resolve(),
          ),
        );
        req.session.user = account.rows[0];
        req.session.csrfToken = crypto.randomBytes(32).toString('hex');
        return redirectWithMessage(
          req,
          res,
          '/farmer/dashboard',
          'success',
          'Your farmer account is ready. Your ID is awaiting verification.',
        );
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') {
          if (
            String(error.constraint ?? '').includes(
              'farmer_verifications_id_hash',
            )
          ) {
            return redirectWithMessage(
              req,
              res,
              '/farmer/auth/register',
              'error',
              'This ID is already registered. If this is your ID, contact your Municipal Agriculture Office.',
            );
          }
          return redirectWithMessage(
            req,
            res,
            '/farmer/auth/register',
            'error',
            'An account with that email address already exists.',
          );
        }
        throw error;
      } finally {
        client.release();
      }
    }),
  );

  app.get('/officer/auth/register', (_req, res) =>
    res.render('officer/auth/register', { title: 'Officer Registration' }),
  );
  app.post(
    '/officer/auth/register',
    authLimiter,
    asyncRoute(async (req, res) => {
      const email = String(req.body.email ?? '')
        .trim()
        .toLowerCase();
      const password = String(req.body.password ?? '');
      const confirmPassword = String(req.body.confirm_password ?? '');

      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !isValidPassword(password) ||
        password !== confirmPassword
      ) {
        return redirectWithMessage(
          req,
          res,
          '/officer/auth/register',
          'error',
          'Enter a valid email address and a password of at least 10 characters. Both password fields must match.',
        );
      }

      const passwordHash = await bcrypt.hash(password, 12);
      let account;
      try {
        const inserted = await pool.query(
          `INSERT INTO accounts (role, email, password_hash)
           VALUES ('officer', $1, $2)
           RETURNING id, role, email`,
          [email, passwordHash],
        );
        account = inserted.rows[0];
      } catch (error) {
        if (error.code === '23505') {
          return redirectWithMessage(
            req,
            res,
            '/officer/auth/register',
            'error',
            'An account with that email address already exists.',
          );
        }
        throw error;
      }

      await new Promise((resolve, reject) =>
        req.session.regenerate((error) => (error ? reject(error) : resolve())),
      );
      req.session.user = {
        id: account.id,
        role: account.role,
        email: account.email,
      };
      req.session.csrfToken = crypto.randomBytes(32).toString('hex');
      return redirectWithMessage(
        req,
        res,
        '/officer/dashboard',
        'success',
        'Your officer account is ready.',
      );
    }),
  );

  // The shared /login URL only asks which portal to enter. The actual sign-in
  // forms are role-specific, so farmers and officers never share a form.
  const renderRoleChooser = (_req, res) =>
    res.render('auth/choose-role', { title: 'Sign In' });

  const loginPathFor = (role) =>
    role === 'officer' ? '/officer/auth/login' : '/farmer/auth/login';

  const renderLogin = (role) => (_req, res) =>
    res.render(
      role === 'officer' ? 'officer/auth/login' : 'farmer/auth/login',
      {
        title: role === 'officer' ? 'Officer Sign In' : 'Farmer Sign In',
      },
    );

  app.get('/login', renderRoleChooser);
  app.get('/farmer/auth/login', renderLogin('farmer'));
  app.get('/officer/auth/login', renderLogin('officer'));

  const findMatchingAccount = async (email, password) => {
    const result = await pool.query(
      'SELECT id, role, email, password_hash FROM accounts WHERE email = $1',
      [email],
    );
    const account = result.rows[0];
    const passwordMatches =
      account && isValidPassword(password)
        ? await bcrypt.compare(password, account.password_hash)
        : await bcrypt.compare(password, dummyPasswordHash);
    return account && passwordMatches ? account : null;
  };

  const submitLogin = (expectedRole) =>
    asyncRoute(async (req, res) => {
      const email = String(req.body.email ?? '')
        .trim()
        .toLowerCase();
      const password = String(req.body.password ?? '');
      const account = await findMatchingAccount(email, password);

      if (!account) {
        return redirectWithMessage(
          req,
          res,
          expectedRole ? loginPathFor(expectedRole) : '/login',
          'error',
          'Email or password is incorrect.',
        );
      }

      if (expectedRole && account.role !== expectedRole) {
        return redirectWithMessage(
          req,
          res,
          loginPathFor(expectedRole),
          'error',
          account.role === 'officer'
            ? 'That email belongs to an agriculture officer account. Use the officer sign-in page.'
            : 'That email belongs to a farmer account. Use the farmer sign-in page.',
        );
      }

      await new Promise((resolve, reject) =>
        req.session.regenerate((error) => (error ? reject(error) : resolve())),
      );
      req.session.user = {
        id: account.id,
        role: account.role,
        email: account.email,
      };
      req.session.csrfToken = crypto.randomBytes(32).toString('hex');
      return res.redirect(
        account.role === 'officer' ? '/officer/dashboard' : '/farmer/dashboard',
      );
    });

  app.post('/farmer/auth/login', authLimiter, submitLogin('farmer'));
  app.post('/officer/auth/login', authLimiter, submitLogin('officer'));
  // Legacy shared endpoint: keeps tabs opened before the deploy working.
  // It authenticates any role, then redirects by the account's role.
  app.post('/login', authLimiter, submitLogin(null));
  app.post('/auth/logout', requireRole('farmer'), (req, res, next) => {
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie('asms.sid');
      res.redirect('/');
    });
  });
  app.post('/officer/logout', requireRole('officer'), (req, res, next) => {
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie('asms.sid');
      res.redirect('/');
    });
  });
  app.get(
    '/account/security',
    asyncRoute(async (req, res) => {
      if (!req.session.user) return res.redirect('/login');
      res.render('account/security', { title: 'Account Security' });
    }),
  );
  app.post(
    '/account/security',
    asyncRoute(async (req, res) => {
      if (!req.session.user) return res.redirect('/login');
      const currentPassword = String(req.body.current_password ?? '');
      const nextEmail = String(req.body.email ?? '')
        .trim()
        .toLowerCase();
      const nextPassword = String(req.body.new_password ?? '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        return redirectWithMessage(
          req,
          res,
          '/account/security',
          'error',
          'Enter a valid email address.',
        );
      }

      const accountResult = await pool.query(
        'SELECT password_hash FROM accounts WHERE id = $1',
        [req.session.user.id],
      );
      if (
        !accountResult.rows[0] ||
        !(await bcrypt.compare(
          currentPassword,
          accountResult.rows[0].password_hash,
        ))
      ) {
        return redirectWithMessage(
          req,
          res,
          '/account/security',
          'error',
          'Current password is incorrect.',
        );
      }
      if (nextPassword && !isValidPassword(nextPassword)) {
        return redirectWithMessage(
          req,
          res,
          '/account/security',
          'error',
          'A new password must contain at least 10 characters and no more than 72 UTF-8 bytes.',
        );
      }

      try {
        await pool.query(
          `UPDATE accounts SET email = $2, password_hash = $3 WHERE id = $1`,
          [
            req.session.user.id,
            nextEmail,
            nextPassword
              ? await bcrypt.hash(nextPassword, 12)
              : accountResult.rows[0].password_hash,
          ],
        );
      } catch (error) {
        if (error.code === '23505') {
          return redirectWithMessage(
            req,
            res,
            '/account/security',
            'error',
            'That email is already in use.',
          );
        }
        throw error;
      }

      req.session.user.email = nextEmail;
      redirectWithMessage(
        req,
        res,
        '/account/security',
        'success',
        'Account credentials updated.',
      );
    }),
  );

  app.get(
    '/farmer/dashboard',
    requireRole('farmer'),
    asyncRoute(async (req, res) => {
      const profileResult = await pool.query(
        'SELECT * FROM farmer_profiles WHERE account_id = $1',
        [req.session.user.id],
      );
      const profile = profileResult.rows[0];
      if (!profile)
        return renderError(
          res,
          404,
          'Profile not found',
          'Your farmer profile could not be found.',
        );

      const programsResult = await pool.query(
        `SELECT p.*, s.item_name, s.item_unit,
           (SELECT COUNT(*)::integer FROM subsidy_applications a
            WHERE a.program_id = p.id AND a.status <> 'rejected') AS claimed_slots,
           (SELECT a.status FROM subsidy_applications a
            WHERE a.program_id = p.id AND a.farmer_id = $1) AS my_status
         FROM subsidy_programs p
         JOIN stock_items s ON s.id = p.stock_item_id
         WHERE p.status = 'active' AND p.application_deadline >= CURRENT_DATE
         ORDER BY p.application_deadline, p.created_at DESC`,
        [req.session.user.id],
      );
      const applicationsResult = await pool.query(
        `SELECT a.*, p.name AS program_name, a.quantity_to_release AS quantity_per_farmer,
                s.item_name, s.item_unit
         FROM subsidy_applications a
         JOIN subsidy_programs p ON p.id = a.program_id
         JOIN stock_items s ON s.id = a.stock_item_id
         WHERE a.farmer_id = $1 ORDER BY a.applied_at DESC`,
        [req.session.user.id],
      );
      const verificationResult = await pool.query(
        `SELECT status, rejection_reason, ocr_status, ocr_id_match,
                ocr_keyword_match
         FROM farmer_verifications WHERE account_id = $1`,
        [req.session.user.id],
      );
      const programs = programsResult.rows.map((program) => ({
        ...program,
        eligibility: getApplicationEligibility(profile, program),
      }));

      res.render('farmer/dashboard/dashboard', {
        title: 'Farmer Dashboard',
        profile,
        programs,
        applications: applicationsResult.rows,
        verification: verificationResult.rows[0] ?? null,
      });
    }),
  );
  app.get(
    '/farmer/profile',
    requireRole('farmer'),
    asyncRoute(async (req, res) => {
      const profileResult = await pool.query(
        'SELECT * FROM farmer_profiles WHERE account_id = $1',
        [req.session.user.id],
      );
      const profile = profileResult.rows[0];
      if (!profile) {
        return renderError(
          res,
          404,
          'Profile not found',
          'Your farmer profile could not be found.',
        );
      }

      const verificationResult = await pool.query(
        `SELECT status, document_type, id_number_last4, original_name,
                mime_type, size_bytes, ocr_status, ocr_confidence,
                ocr_id_match, ocr_keyword_match, rejection_reason,
                created_at, updated_at
         FROM farmer_verifications WHERE account_id = $1`,
        [req.session.user.id],
      );

      res.render('farmer/profile/profile', {
        title: 'My Profile',
        profile,
        cropTypes: getCropTypes(),
        documentTypes: ID_DOCUMENT_TYPES,
        verification: verificationResult.rows[0] ?? null,
      });
    }),
  );
  app.post(
    '/farmer/profile',
    requireRole('farmer'),
    asyncRoute(async (req, res) => {
      const fullName = String(req.body.full_name ?? '').trim();
      const contactNumber = String(req.body.contact_number ?? '').trim();
      const barangay = String(req.body.barangay ?? '').trim();
      const farmSize = parseNonNegativeNumber(req.body.farm_size_hectares);
      const cropTypeIds = asList(req.body.crop_type_ids);
      const crops = resolveCropNames(cropTypeIds);

      const currentProfile = await pool.query(
        'SELECT barangay FROM farmer_profiles WHERE account_id = $1',
        [req.session.user.id],
      );

      if (
        !fullName ||
        !contactNumber ||
        !isValidBarangaySelection(barangay, currentProfile.rows[0]?.barangay) ||
        farmSize === null ||
        !crops ||
        !crops.length
      ) {
        return redirectWithMessage(
          req,
          res,
          '/farmer/profile',
          'error',
          'Complete all profile fields and choose at least one crop from the list.',
        );
      }

      await pool.query(
        `UPDATE farmer_profiles
         SET full_name = $2, contact_number = $3, barangay = $4,
             farm_size_hectares = $5, crops = $6, updated_at = NOW()
         WHERE account_id = $1`,
        [
          req.session.user.id,
          fullName,
          contactNumber,
          barangay,
          farmSize,
          crops,
        ],
      );
      redirectWithMessage(
        req,
        res,
        '/farmer/profile',
        'success',
        'Profile updated.',
      );
    }),
  );

  app.post(
    '/farmer/verification/document',
    requireRole('farmer'),
    authLimiter,
    asyncRoute(async (req, res) => {
      const documentType = String(req.body.document_type ?? '').trim();
      const idNumber = normalizeIdNumber(req.body.id_number);
      const consent = req.body.consent === 'yes';
      const idUpload = validateIdUpload(req);

      if (
        !ID_DOCUMENT_VALUES.has(documentType) ||
        idNumber.length < 4 ||
        idNumber.length > 40 ||
        !consent ||
        idUpload.error
      ) {
        return redirectWithMessage(
          req,
          res,
          '/farmer/profile',
          'error',
          idUpload.error ??
            'Choose a valid ID type, enter the ID number, and confirm that the ID belongs to you.',
        );
      }

      const idNumberHash = hashIdNumber(idNumber);
      const duplicateId = await pool.query(
        `SELECT 1 FROM farmer_verifications
         WHERE id_number_hash = $1 AND account_id <> $2`,
        [idNumberHash, req.session.user.id],
      );
      if (duplicateId.rowCount) {
        return redirectWithMessage(
          req,
          res,
          '/farmer/profile',
          'error',
          'This ID is already registered to another account. Contact your Municipal Agriculture Office.',
        );
      }

      try {
        await pool.query(
          `INSERT INTO farmer_verifications
            (account_id, document_type, id_number_hash, id_number_last4,
             original_name, mime_type, size_bytes, file_data, consent_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
           ON CONFLICT (account_id) DO UPDATE SET
             document_type = EXCLUDED.document_type,
             id_number_hash = EXCLUDED.id_number_hash,
             id_number_last4 = EXCLUDED.id_number_last4,
             original_name = EXCLUDED.original_name,
             mime_type = EXCLUDED.mime_type,
             size_bytes = EXCLUDED.size_bytes,
             file_data = EXCLUDED.file_data,
             status = 'pending',
             ocr_status = 'pending',
             ocr_text = '',
             ocr_confidence = NULL,
             ocr_id_match = NULL,
             ocr_keyword_match = NULL,
             reviewed_by = NULL,
             reviewed_at = NULL,
             rejection_reason = '',
             consent_at = NOW(),
             updated_at = NOW()`,
          [
            req.session.user.id,
            documentType,
            idNumberHash,
            idNumber.slice(-4),
            idUpload.file.originalname.slice(0, 200),
            idUpload.mimeType,
            idUpload.file.size,
            idUpload.file.buffer,
          ],
        );
      } catch (error) {
        if (error.code === '23505') {
          return redirectWithMessage(
            req,
            res,
            '/farmer/profile',
            'error',
            'This ID is already registered to another account. Contact your Municipal Agriculture Office.',
          );
        }
        throw error;
      }

      queueVerificationOcr(req.session.user.id);
      redirectWithMessage(
        req,
        res,
        '/farmer/profile',
        'success',
        'Your ID was submitted for verification.',
      );
    }),
  );
  app.post(
    '/farmer/applications',
    requireRole('farmer'),
    asyncRoute(async (req, res) => {
      const programId = String(req.body.program_id ?? '');
      const verification = await pool.query(
        'SELECT status FROM farmer_verifications WHERE account_id = $1',
        [req.session.user.id],
      );
      if (verification.rows[0] && verification.rows[0].status !== 'approved') {
        return redirectWithMessage(
          req,
          res,
          '/farmer/dashboard#programs',
          'error',
          'Your ID must be verified before you can apply for a program. Check My profile for the status.',
        );
      }

      const client = await beginTransaction();
      try {
        const programResult = await client.query(
          `SELECT * FROM subsidy_programs
           WHERE id = $1 AND status = 'active' AND application_deadline >= CURRENT_DATE
           FOR UPDATE`,
          [programId],
        );
        const program = programResult.rows[0];
        if (!program) {
          await client.query('ROLLBACK');
          return redirectWithMessage(
            req,
            res,
            '/farmer/dashboard#programs',
            'error',
            'That program is closed or no longer available.',
          );
        }

        const countResult = await client.query(
          `SELECT COUNT(*)::integer AS count FROM subsidy_applications
           WHERE program_id = $1 AND status <> 'rejected'`,
          [program.id],
        );
        if (countResult.rows[0].count >= program.slot_limit) {
          await client.query('ROLLBACK');
          return redirectWithMessage(
            req,
            res,
            '/farmer/dashboard#programs',
            'error',
            'All application slots for that program have been filled.',
          );
        }

        await client.query(
          `INSERT INTO subsidy_applications
            (farmer_id, program_id, stock_item_id, quantity_to_release,
             covered_barangays_snapshot, qualified_crops_snapshot,
             min_farm_hectares_snapshot, max_farm_hectares_snapshot)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            req.session.user.id,
            program.id,
            program.stock_item_id,
            program.quantity_per_farmer,
            program.covered_barangays,
            program.qualified_crops,
            program.min_farm_hectares,
            program.max_farm_hectares,
          ],
        );
        await client.query('COMMIT');
        redirectWithMessage(
          req,
          res,
          '/farmer/dashboard#applications',
          'success',
          'Application submitted. Its status is Pending.',
        );
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') {
          return redirectWithMessage(
            req,
            res,
            '/farmer/dashboard#programs',
            'error',
            'You have already applied to that program.',
          );
        }
        throw error;
      } finally {
        client.release();
      }
    }),
  );

  app.get(
    '/officer/dashboard',
    requireRole('officer'),
    asyncRoute(async (_req, res) => {
      const [
        pending,
        farmerCount,
        openProgramCount,
        verificationCount,
        lowStock,
        recentApplications,
      ] = await Promise.all([
        pool.query(
          "SELECT COUNT(*)::integer AS count FROM subsidy_applications WHERE status = 'pending'",
        ),
        pool.query(
          "SELECT COUNT(*)::integer AS count FROM accounts WHERE role = 'farmer'",
        ),
        pool.query(
          "SELECT COUNT(*)::integer AS count FROM subsidy_programs WHERE status = 'active' AND application_deadline >= CURRENT_DATE",
        ),
        pool.query(
          "SELECT COUNT(*)::integer AS count FROM farmer_verifications WHERE status = 'pending'",
        ),
        pool.query(
          'SELECT * FROM stock_items WHERE quantity_on_hand <= low_stock_threshold ORDER BY item_name',
        ),
        pool.query(
          `SELECT a.id, a.status, a.applied_at, f.full_name, p.name AS program_name
             FROM subsidy_applications a
             JOIN farmer_profiles f ON f.account_id = a.farmer_id
             JOIN subsidy_programs p ON p.id = a.program_id
             ORDER BY a.applied_at DESC LIMIT 10`,
        ),
      ]);
      res.render('officer/dashboard', {
        title: 'Officer Dashboard',
        counts: {
          pending: pending.rows[0].count,
          farmers: farmerCount.rows[0].count,
          programs: openProgramCount.rows[0].count,
          verifications: verificationCount.rows[0].count,
        },
        lowStock: lowStock.rows,
        applications: recentApplications.rows,
      });
    }),
  );

  app.get(
    '/officer/verifications',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const status = ['pending', 'approved', 'rejected'].includes(
        req.query.status,
      )
        ? req.query.status
        : 'pending';
      const result = await pool.query(
        `SELECT v.account_id, v.status, v.document_type, v.id_number_last4,
                v.ocr_status, v.ocr_id_match, v.ocr_keyword_match, v.created_at,
                f.full_name, f.barangay, f.contact_number, a.email
         FROM farmer_verifications v
         JOIN farmer_profiles f ON f.account_id = v.account_id
         JOIN accounts a ON a.id = v.account_id
         WHERE v.status = $1
         ORDER BY v.created_at DESC
         LIMIT 500`,
        [status],
      );
      res.render('officer/verifications', {
        title: 'ID Verifications',
        verifications: result.rows,
        selectedStatus: status,
        documentTypes: ID_DOCUMENT_TYPES,
      });
    }),
  );
  app.get(
    '/officer/verifications/:accountId',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const result = await pool.query(
        `SELECT v.account_id, v.document_type, v.id_number_last4,
                v.original_name, v.mime_type, v.size_bytes, v.status,
                v.ocr_status, v.ocr_text, v.ocr_confidence, v.ocr_id_match,
                v.ocr_keyword_match, v.rejection_reason, v.created_at,
                v.reviewed_at, f.full_name, f.contact_number, f.barangay,
                f.farm_size_hectares, f.crops, a.email,
                reviewer.email AS reviewed_by_email
         FROM farmer_verifications v
         JOIN farmer_profiles f ON f.account_id = v.account_id
         JOIN accounts a ON a.id = v.account_id
         LEFT JOIN accounts reviewer ON reviewer.id = v.reviewed_by
         WHERE v.account_id = $1`,
        [req.params.accountId],
      );
      const verification = result.rows[0];
      if (!verification) {
        return renderError(
          res,
          404,
          'Verification not found',
          'This ID verification record does not exist.',
        );
      }
      res.render('officer/verification', {
        title: 'Verify Farmer ID',
        verification,
        documentTypes: ID_DOCUMENT_TYPES,
      });
    }),
  );
  app.get(
    '/officer/verifications/:accountId/document',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const result = await pool.query(
        `SELECT mime_type, file_data, original_name
         FROM farmer_verifications WHERE account_id = $1`,
        [req.params.accountId],
      );
      const document = result.rows[0];
      if (!document) {
        return renderError(
          res,
          404,
          'Document not found',
          'This ID document does not exist.',
        );
      }
      const extension =
        document.mime_type === 'application/pdf'
          ? 'pdf'
          : document.mime_type === 'image/png'
            ? 'png'
            : 'jpg';
      res.set({
        'Content-Type': document.mime_type,
        'Content-Disposition': `inline; filename="farmer-id-${req.params.accountId}.${extension}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.send(document.file_data);
    }),
  );
  app.post(
    '/officer/verifications/:accountId/decision',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const decision = req.body.decision;
      const reason = String(req.body.reason ?? '').trim();
      if (
        !['approved', 'rejected'].includes(decision) ||
        (decision === 'rejected' && !reason)
      ) {
        return redirectWithMessage(
          req,
          res,
          `/officer/verifications/${req.params.accountId}`,
          'error',
          'Choose approve or reject. A reason is required when rejecting.',
        );
      }

      const result = await pool.query(
        `UPDATE farmer_verifications
         SET status = $2, reviewed_by = $3, reviewed_at = NOW(),
             rejection_reason = $4, updated_at = NOW()
         WHERE account_id = $1
         RETURNING account_id`,
        [
          req.params.accountId,
          decision,
          req.session.user.id,
          decision === 'rejected' ? reason : '',
        ],
      );
      if (!result.rowCount) {
        return renderError(
          res,
          404,
          'Verification not found',
          'This ID verification record does not exist.',
        );
      }
      redirectWithMessage(
        req,
        res,
        `/officer/verifications/${req.params.accountId}`,
        'success',
        decision === 'approved'
          ? 'Farmer ID approved. The farmer can now apply for programs.'
          : 'Farmer ID rejected. The farmer can upload a new ID.',
      );
    }),
  );

  app.get(
    '/officer/applications',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const status = ['pending', 'approved', 'rejected', 'released'].includes(
        req.query.status,
      )
        ? req.query.status
        : '';
      const applications = await pool.query(
        `SELECT a.id, a.status, a.applied_at, a.reference_code, f.full_name, f.barangay,
                p.name AS program_name
         FROM subsidy_applications a
         JOIN farmer_profiles f ON f.account_id = a.farmer_id
         JOIN subsidy_programs p ON p.id = a.program_id
         WHERE $1 = '' OR a.status = $1
         ORDER BY CASE WHEN a.status = 'pending' THEN 0 ELSE 1 END, a.applied_at DESC
         LIMIT 500`,
        [status],
      );
      res.render('officer/applications', {
        title: 'Application Queue',
        applications: applications.rows,
        selectedStatus: status,
      });
    }),
  );
  app.get(
    '/officer/farmers',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const search = String(req.query.q ?? '').trim();
      const farmers = await pool.query(
        `SELECT a.id AS account_id, a.email, f.*,
                v.status AS verification_status
         FROM accounts a
         JOIN farmer_profiles f ON f.account_id = a.id
         LEFT JOIN farmer_verifications v ON v.account_id = a.id
         WHERE a.role = 'farmer'
           AND ($1 = '' OR f.full_name ILIKE $2 OR f.barangay ILIKE $2
                OR f.contact_number ILIKE $2 OR a.email ILIKE $2)
         ORDER BY f.full_name LIMIT 200`,
        [search, `%${search}%`],
      );
      res.render('officer/farmers', {
        title: 'Farmer Directory',
        farmers: farmers.rows,
        cropTypes: getCropTypes(),
        search,
      });
    }),
  );
  app.post(
    '/officer/farmers/:id',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const farmSize = parseNonNegativeNumber(req.body.farm_size_hectares);
      const cropTypeIds = asList(req.body.crop_type_ids);
      const crops = resolveCropNames(cropTypeIds);
      const fullName = String(req.body.full_name ?? '').trim();
      const contactNumber = String(req.body.contact_number ?? '').trim();
      const barangay = String(req.body.barangay ?? '').trim();
      const currentProfile = await pool.query(
        'SELECT barangay FROM farmer_profiles WHERE account_id = $1',
        [req.params.id],
      );
      if (
        !fullName ||
        !contactNumber ||
        !isValidBarangaySelection(barangay, currentProfile.rows[0]?.barangay) ||
        farmSize === null ||
        !crops ||
        !crops.length
      ) {
        return redirectWithMessage(
          req,
          res,
          '/officer/farmers',
          'error',
          'Complete all farmer profile fields and choose at least one crop from the list.',
        );
      }
      await pool.query(
        `UPDATE farmer_profiles
         SET full_name = $2, contact_number = $3, barangay = $4,
             farm_size_hectares = $5, crops = $6, updated_at = NOW()
         WHERE account_id = $1`,
        [req.params.id, fullName, contactNumber, barangay, farmSize, crops],
      );
      redirectWithMessage(
        req,
        res,
        '/officer/farmers',
        'success',
        'Farmer profile updated.',
      );
    }),
  );

  app.get(
    '/officer/users',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const users = await pool.query(
        `SELECT a.id, a.email, a.role, a.created_at, f.full_name, f.barangay
         FROM accounts a
         LEFT JOIN farmer_profiles f ON f.account_id = a.id
         ORDER BY CASE WHEN a.role = 'officer' THEN 0 ELSE 1 END, a.email`,
      );

      res.render('officer/users', {
        title: 'User Accounts',
        users: users.rows,
        currentUserId: req.session.user.id,
      });
    }),
  );
  app.post(
    '/officer/users/:id/role',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const role = String(req.body.role ?? '');
      if (!['farmer', 'officer'].includes(role)) {
        return redirectWithMessage(
          req,
          res,
          '/officer/users',
          'error',
          'Choose a valid role.',
        );
      }

      if (req.params.id === req.session.user.id) {
        return redirectWithMessage(
          req,
          res,
          '/officer/users',
          'error',
          'You cannot change your own role.',
        );
      }

      const target = await pool.query(
        'SELECT id, role FROM accounts WHERE id = $1',
        [req.params.id],
      );
      if (!target.rows[0]) {
        return redirectWithMessage(
          req,
          res,
          '/officer/users',
          'error',
          'That account no longer exists.',
        );
      }

      if (target.rows[0].role === role) {
        return redirectWithMessage(
          req,
          res,
          '/officer/users',
          'success',
          'That account already has this role.',
        );
      }

      if (target.rows[0].role === 'officer' && role === 'farmer') {
        const officers = await pool.query(
          "SELECT COUNT(*)::integer AS count FROM accounts WHERE role = 'officer'",
        );
        if (officers.rows[0].count <= 1) {
          return redirectWithMessage(
            req,
            res,
            '/officer/users',
            'error',
            'At least one officer account must remain.',
          );
        }

        const profile = await pool.query(
          'SELECT 1 FROM farmer_profiles WHERE account_id = $1',
          [req.params.id],
        );
        if (!profile.rowCount) {
          return redirectWithMessage(
            req,
            res,
            '/officer/users',
            'error',
            'This account has no farmer profile, so it cannot become a farmer. Ask the person to register as a farmer first.',
          );
        }
      }

      await pool.query('UPDATE accounts SET role = $2 WHERE id = $1', [
        req.params.id,
        role,
      ]);

      try {
        await pool.query('DELETE FROM user_sessions WHERE sess::text LIKE $1', [
          `%${req.params.id}%`,
        ]);
      } catch (error) {
        console.error(
          'Could not clear sessions for the updated account:',
          error.message,
        );
      }

      redirectWithMessage(
        req,
        res,
        '/officer/users',
        'success',
        `Role updated to ${role}. That user must sign in again for the change to take effect.`,
      );
    }),
  );

  app.get(
    '/officer/programs',
    requireRole('officer'),
    asyncRoute(async (_req, res) => {
      const [programs, stockItems] = await Promise.all([
        pool.query(
          `SELECT p.*, s.item_name, s.item_unit,
             (SELECT COUNT(*)::integer FROM subsidy_applications a
              WHERE a.program_id = p.id AND a.status <> 'rejected') AS claimed_slots
           FROM subsidy_programs p JOIN stock_items s ON s.id = p.stock_item_id
           ORDER BY p.status, p.application_deadline DESC`,
        ),
        pool.query(
          'SELECT id, item_name, item_unit FROM stock_items ORDER BY item_name',
        ),
      ]);
      res.render('officer/programs', {
        title: 'Subsidy Programs',
        programs: programs.rows,
        stockItems: stockItems.rows,
        cropTypes: getCropTypes(),
      });
    }),
  );
  app.post(
    '/officer/programs',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const name = String(req.body.name ?? '').trim();
      const description = String(req.body.description ?? '').trim();
      const stockItemId = String(req.body.stock_item_id ?? '');
      const quantity = parsePositiveNumber(req.body.quantity_per_farmer);
      const slots = Number.parseInt(req.body.slot_limit, 10);
      const deadline = String(req.body.application_deadline ?? '');
      const minFarm = parseNonNegativeNumber(req.body.min_farm_hectares);
      const maxFarm = parseNonNegativeNumber(req.body.max_farm_hectares);
      const barangays = asList(req.body.covered_barangays);
      const crops = resolveCropNames(asList(req.body.qualified_crop_ids));
      if (
        !name ||
        !stockItemId ||
        quantity === null ||
        !Number.isInteger(slots) ||
        slots < 1 ||
        !isValidDate(deadline) ||
        minFarm === null ||
        maxFarm === null ||
        maxFarm < minFarm ||
        !crops
      ) {
        return redirectWithMessage(
          req,
          res,
          '/officer/programs',
          'error',
          'Enter a valid program name, item, quantity, slot limit, deadline, and farm-size range.',
        );
      }

      await pool.query(
        `INSERT INTO subsidy_programs
          (name, description, stock_item_id, quantity_per_farmer, slot_limit,
           application_deadline, covered_barangays, qualified_crops,
           min_farm_hectares, max_farm_hectares)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          name,
          description,
          stockItemId,
          quantity,
          slots,
          deadline,
          barangays,
          crops,
          minFarm,
          maxFarm,
        ],
      );
      redirectWithMessage(
        req,
        res,
        '/officer/programs',
        'success',
        'Subsidy program created.',
      );
    }),
  );
  app.post(
    '/officer/programs/:id/update',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const quantity = parsePositiveNumber(req.body.quantity_per_farmer);
      const slots = Number.parseInt(req.body.slot_limit, 10);
      const minFarm = parseNonNegativeNumber(req.body.min_farm_hectares);
      const maxFarm = parseNonNegativeNumber(req.body.max_farm_hectares);
      const name = String(req.body.name ?? '').trim();
      const deadline = String(req.body.application_deadline ?? '');
      const stockItemId = String(req.body.stock_item_id ?? '');
      const crops = resolveCropNames(asList(req.body.qualified_crop_ids));
      if (
        !name ||
        !stockItemId ||
        quantity === null ||
        !Number.isInteger(slots) ||
        slots < 1 ||
        minFarm === null ||
        maxFarm === null ||
        maxFarm < minFarm ||
        !isValidDate(deadline) ||
        !crops
      ) {
        return redirectWithMessage(
          req,
          res,
          '/officer/programs',
          'error',
          'Enter valid program details.',
        );
      }

      const client = await beginTransaction();
      try {
        const program = await client.query(
          'SELECT id FROM subsidy_programs WHERE id = $1 FOR UPDATE',
          [req.params.id],
        );
        if (!program.rowCount) {
          await client.query('ROLLBACK');
          return renderError(
            res,
            404,
            'Program not found',
            'This subsidy program does not exist.',
          );
        }

        const claimedSlots = await client.query(
          `SELECT COUNT(*)::integer AS count FROM subsidy_applications
           WHERE program_id = $1 AND status <> 'rejected'`,
          [req.params.id],
        );
        if (slots < claimedSlots.rows[0].count) {
          await client.query('ROLLBACK');
          return redirectWithMessage(
            req,
            res,
            '/officer/programs',
            'error',
            'The slot limit cannot be lower than the number of submitted applications.',
          );
        }

        const stockItem = await client.query(
          'SELECT id FROM stock_items WHERE id = $1',
          [stockItemId],
        );
        if (!stockItem.rowCount) {
          await client.query('ROLLBACK');
          return redirectWithMessage(
            req,
            res,
            '/officer/programs',
            'error',
            'Select an existing stock item.',
          );
        }

        await client.query(
          `UPDATE subsidy_programs
           SET name = $2, description = $3, stock_item_id = $4,
               quantity_per_farmer = $5, slot_limit = $6, application_deadline = $7,
               covered_barangays = $8, qualified_crops = $9, min_farm_hectares = $10,
               max_farm_hectares = $11, updated_at = NOW()
           WHERE id = $1`,
          [
            req.params.id,
            name,
            String(req.body.description ?? '').trim(),
            stockItemId,
            quantity,
            slots,
            deadline,
            asList(req.body.covered_barangays),
            crops,
            minFarm,
            maxFarm,
          ],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }

      redirectWithMessage(
        req,
        res,
        '/officer/programs',
        'success',
        'Program details updated.',
      );
    }),
  );
  app.post(
    '/officer/programs/:id/archive',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      await pool.query(
        "UPDATE subsidy_programs SET status = 'archived', updated_at = NOW() WHERE id = $1",
        [req.params.id],
      );
      redirectWithMessage(
        req,
        res,
        '/officer/programs',
        'success',
        'Program archived.',
      );
    }),
  );
  app.post(
    '/officer/programs/:id/restore',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      await pool.query(
        "UPDATE subsidy_programs SET status = 'active', updated_at = NOW() WHERE id = $1",
        [req.params.id],
      );
      redirectWithMessage(
        req,
        res,
        '/officer/programs',
        'success',
        'Program restored.',
      );
    }),
  );

  app.get(
    '/officer/applications/:id',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const result = await pool.query(
        `SELECT a.*, f.full_name, f.contact_number, f.barangay, f.farm_size_hectares,
                f.crops, f.account_id AS farmer_id, p.name AS program_name, p.description,
                a.stock_item_id, a.quantity_to_release AS quantity_per_farmer,
                a.covered_barangays_snapshot AS covered_barangays,
                a.qualified_crops_snapshot AS qualified_crops,
                a.min_farm_hectares_snapshot AS min_farm_hectares,
                a.max_farm_hectares_snapshot AS max_farm_hectares,
                s.item_name, s.item_unit,
                v.status AS verification_status
         FROM subsidy_applications a
         JOIN farmer_profiles f ON f.account_id = a.farmer_id
         JOIN subsidy_programs p ON p.id = a.program_id
         JOIN stock_items s ON s.id = a.stock_item_id
         LEFT JOIN farmer_verifications v ON v.account_id = a.farmer_id
         WHERE a.id = $1`,
        [req.params.id],
      );
      const application = result.rows[0];
      if (!application)
        return renderError(
          res,
          404,
          'Application not found',
          'This application does not exist.',
        );

      const [history, duplicateRelease] = await Promise.all([
        pool.query(
          `SELECT status, officer_remarks, reference_code, applied_at, reviewed_at, released_at
           FROM subsidy_applications WHERE id = $1`,
          [application.id],
        ),
        pool.query(
          `SELECT EXISTS(
             SELECT 1
             FROM subsidy_applications previous
             WHERE previous.farmer_id = $1
               AND previous.stock_item_id = $2
               AND previous.status = 'released'
               AND previous.id <> $3
           ) AS has_previous_release`,
          [application.farmer_id, application.stock_item_id, application.id],
        ),
      ]);
      const stock = await pool.query(
        'SELECT quantity_on_hand FROM stock_items WHERE id = $1',
        [application.stock_item_id],
      );

      res.render('officer/application', {
        title: 'Review Application',
        application,
        eligibility: getApplicationEligibility(application, application),
        duplicateRelease: duplicateRelease.rows[0].has_previous_release,
        stockQuantity: stock.rows[0].quantity_on_hand,
        history: history.rows[0],
      });
    }),
  );
  app.post(
    '/officer/applications/:id/decision',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const decision = req.body.decision;
      const reason = String(req.body.reason ?? '').trim();
      if (
        !['approved', 'rejected'].includes(decision) ||
        (decision === 'rejected' && !reason)
      ) {
        return redirectWithMessage(
          req,
          res,
          `/officer/applications/${req.params.id}`,
          'error',
          'Provide a decision and a reason when rejecting an application.',
        );
      }

      const referenceCode =
        decision === 'approved'
          ? `ASMS-${crypto.randomBytes(5).toString('hex').toUpperCase()}`
          : null;
      const result = await pool.query(
        `UPDATE subsidy_applications
         SET status = $2, officer_remarks = $3, reference_code = $4,
             reviewed_at = NOW(), reviewed_by = $5
         WHERE id = $1 AND status = 'pending'
         RETURNING id`,
        [req.params.id, decision, reason, referenceCode, req.session.user.id],
      );
      if (!result.rowCount) {
        return redirectWithMessage(
          req,
          res,
          `/officer/applications/${req.params.id}`,
          'error',
          'This application has already been reviewed.',
        );
      }
      redirectWithMessage(
        req,
        res,
        `/officer/applications/${req.params.id}`,
        'success',
        decision === 'approved'
          ? `Application approved. Reference code: ${referenceCode}`
          : 'Application rejected. The farmer can see your reason.',
      );
    }),
  );
  app.post(
    '/officer/applications/:id/release',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const referenceCode = String(req.body.reference_code ?? '')
        .trim()
        .toUpperCase();
      if (req.body.identity_confirmed !== 'yes' || !referenceCode) {
        return redirectWithMessage(
          req,
          res,
          `/officer/applications/${req.params.id}`,
          'error',
          'Confirm the farmer’s identity in person and enter the reference code.',
        );
      }

      const client = await beginTransaction();
      try {
        const result = await client.query(
          `SELECT a.id, a.status, a.reference_code, a.program_id, a.farmer_id,
                  a.stock_item_id, a.quantity_to_release
           FROM subsidy_applications a
           WHERE a.id = $1 FOR UPDATE OF a`,
          [req.params.id],
        );
        const application = result.rows[0];
        if (
          application?.status !== 'approved' ||
          application.reference_code !== referenceCode
        ) {
          await client.query('ROLLBACK');
          return redirectWithMessage(
            req,
            res,
            `/officer/applications/${req.params.id}`,
            'error',
            'Only an approved application with the matching reference code can be released.',
          );
        }

        const stockResult = await client.query(
          'SELECT quantity_on_hand FROM stock_items WHERE id = $1 FOR UPDATE',
          [application.stock_item_id],
        );
        if (
          Number(stockResult.rows[0].quantity_on_hand) <
          Number(application.quantity_to_release)
        ) {
          await client.query('ROLLBACK');
          return redirectWithMessage(
            req,
            res,
            `/officer/applications/${req.params.id}`,
            'error',
            'There is not enough stock to release this allocation.',
          );
        }

        await client.query(
          `UPDATE stock_items
           SET quantity_on_hand = quantity_on_hand - $2, updated_at = NOW()
           WHERE id = $1`,
          [application.stock_item_id, application.quantity_to_release],
        );
        await client.query(
          `INSERT INTO stock_movements
            (stock_item_id, movement_type, quantity_change, application_id, reference_note, recorded_by)
           VALUES ($1, 'release', $2, $3, $4, $5)`,
          [
            application.stock_item_id,
            -Number(application.quantity_to_release),
            application.id,
            `Release ${application.reference_code}`,
            req.session.user.id,
          ],
        );
        await client.query(
          "UPDATE subsidy_applications SET status = 'released', released_at = NOW() WHERE id = $1",
          [application.id],
        );
        await client.query('COMMIT');
        redirectWithMessage(
          req,
          res,
          `/officer/applications/${application.id}`,
          'success',
          'Items recorded as released.',
        );
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') {
          return redirectWithMessage(
            req,
            res,
            `/officer/applications/${req.params.id}`,
            'error',
            'This application already has a recorded release.',
          );
        }
        throw error;
      } finally {
        client.release();
      }
    }),
  );

  app.get(
    '/officer/inventory',
    requireRole('officer'),
    asyncRoute(async (_req, res) => {
      const [items, movements] = await Promise.all([
        pool.query(
          `SELECT s.*, (s.quantity_on_hand <= s.low_stock_threshold) AS low_stock
           FROM stock_items s ORDER BY s.item_name`,
        ),
        pool.query(
          `SELECT m.*, s.item_name, s.item_unit, a.email AS officer_email
           FROM stock_movements m
           JOIN stock_items s ON s.id = m.stock_item_id
           JOIN accounts a ON a.id = m.recorded_by
           ORDER BY m.recorded_at DESC LIMIT 100`,
        ),
      ]);
      res.render('officer/inventory', {
        title: 'Stock Inventory',
        items: items.rows,
        movements: movements.rows,
      });
    }),
  );
  app.get(
    '/officer/inventory/report',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const itemId = String(req.query.item ?? '').trim();
      const from = String(req.query.from ?? '').trim();
      const to = String(req.query.to ?? '').trim();

      if ((from && !isValidDate(from)) || (to && !isValidDate(to))) {
        return redirectWithMessage(
          req,
          res,
          '/officer/inventory/report',
          'error',
          'Enter a valid date in both date fields.',
        );
      }

      const [items, balances, movements] = await Promise.all([
        pool.query('SELECT id, item_name FROM stock_items ORDER BY item_name'),
        pool.query(
          `SELECT s.id, s.item_name, s.item_unit, s.quantity_on_hand,
                  s.low_stock_threshold,
                  (s.quantity_on_hand <= s.low_stock_threshold) AS low_stock
           FROM stock_items s
           WHERE $1 = '' OR s.id = NULLIF($1, '')::uuid
           ORDER BY s.item_name`,
          [itemId],
        ),
        pool.query(
          `SELECT m.recorded_at, m.movement_type, m.quantity_change,
                  m.reference_note, s.item_name, s.item_unit,
                  a.email AS officer_email
           FROM stock_movements m
           JOIN stock_items s ON s.id = m.stock_item_id
           JOIN accounts a ON a.id = m.recorded_by
           WHERE ($1 = '' OR m.stock_item_id = NULLIF($1, '')::uuid)
             AND ($2 = '' OR m.recorded_at >= $2::date)
             AND ($3 = '' OR m.recorded_at < ($3::date + INTERVAL '1 day'))
           ORDER BY m.recorded_at DESC
           LIMIT 500`,
          [itemId, from, to],
        ),
      ]);

      const selectedItem = items.rows.find((item) => item.id === itemId);
      const lowStockCount = balances.rows.filter((row) => row.low_stock).length;

      res.render('officer/inventory-report', {
        title: 'Inventory Report',
        items: items.rows,
        balances: balances.rows,
        movements: movements.rows,
        selectedItemId: itemId,
        selectedItemName: selectedItem?.item_name ?? '',
        from,
        to,
        lowStockCount,
      });
    }),
  );
  app.post(
    '/officer/inventory/items',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const itemName = String(req.body.item_name ?? '').trim();
      const itemUnit = String(req.body.item_unit ?? '').trim();
      const initialQuantity = parseNonNegativeNumber(req.body.initial_quantity);
      const lowStockThreshold = parseNonNegativeNumber(
        req.body.low_stock_threshold,
      );
      if (
        !itemName ||
        !itemUnit ||
        initialQuantity === null ||
        lowStockThreshold === null
      ) {
        return redirectWithMessage(
          req,
          res,
          '/officer/inventory',
          'error',
          'Enter valid stock item details.',
        );
      }

      const client = await beginTransaction();
      try {
        const inserted = await client.query(
          `INSERT INTO stock_items (item_name, item_unit, quantity_on_hand, low_stock_threshold)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [itemName, itemUnit, initialQuantity, lowStockThreshold],
        );
        if (initialQuantity > 0) {
          await client.query(
            `INSERT INTO stock_movements
              (stock_item_id, movement_type, quantity_change, reference_note, recorded_by)
             VALUES ($1, 'receipt', $2, 'Initial stock balance', $3)`,
            [inserted.rows[0].id, initialQuantity, req.session.user.id],
          );
        }
        await client.query('COMMIT');
        redirectWithMessage(
          req,
          res,
          '/officer/inventory',
          'success',
          'Stock item added.',
        );
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') {
          return redirectWithMessage(
            req,
            res,
            '/officer/inventory',
            'error',
            'That item already exists.',
          );
        }
        throw error;
      } finally {
        client.release();
      }
    }),
  );
  app.post(
    '/officer/inventory/items/:id/update',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const itemName = String(req.body.item_name ?? '').trim();
      const itemUnit = String(req.body.item_unit ?? '').trim();
      const threshold = parseNonNegativeNumber(req.body.low_stock_threshold);
      if (!itemName || !itemUnit || threshold === null) {
        return redirectWithMessage(
          req,
          res,
          '/officer/inventory',
          'error',
          'Enter valid stock item details.',
        );
      }
      await pool.query(
        `UPDATE stock_items
         SET item_name = $2, item_unit = $3, low_stock_threshold = $4, updated_at = NOW()
         WHERE id = $1`,
        [req.params.id, itemName, itemUnit, threshold],
      );
      redirectWithMessage(
        req,
        res,
        '/officer/inventory',
        'success',
        'Stock item updated.',
      );
    }),
  );
  app.post(
    '/officer/inventory/items/:id/receipt',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const quantity = parsePositiveNumber(req.body.quantity);
      const note = String(req.body.note ?? '').trim();
      if (quantity === null) {
        return redirectWithMessage(
          req,
          res,
          '/officer/inventory',
          'error',
          'Receipt quantity must be greater than zero.',
        );
      }
      const client = await beginTransaction();
      try {
        const update = await client.query(
          'UPDATE stock_items SET quantity_on_hand = quantity_on_hand + $2, updated_at = NOW() WHERE id = $1 RETURNING id',
          [req.params.id, quantity],
        );
        if (!update.rowCount)
          throw Object.assign(new Error('Stock item not found.'), {
            status: 404,
          });
        await client.query(
          `INSERT INTO stock_movements (stock_item_id, movement_type, quantity_change, reference_note, recorded_by)
           VALUES ($1, 'receipt', $2, $3, $4)`,
          [req.params.id, quantity, note, req.session.user.id],
        );
        await client.query('COMMIT');
        redirectWithMessage(
          req,
          res,
          '/officer/inventory',
          'success',
          'Stock receipt recorded.',
        );
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }),
  );
  app.post(
    '/officer/inventory/items/:id/adjustment',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const quantity = Number(req.body.quantity_change);
      const note = String(req.body.note ?? '').trim();
      if (!Number.isFinite(quantity) || quantity === 0 || !note) {
        return redirectWithMessage(
          req,
          res,
          '/officer/inventory',
          'error',
          'Enter a non-zero adjustment and a reason.',
        );
      }
      const client = await beginTransaction();
      try {
        const updated = await client.query(
          `UPDATE stock_items SET quantity_on_hand = quantity_on_hand + $2, updated_at = NOW()
           WHERE id = $1 AND quantity_on_hand + $2 >= 0 RETURNING id`,
          [req.params.id, quantity],
        );
        if (!updated.rowCount) {
          await client.query('ROLLBACK');
          return redirectWithMessage(
            req,
            res,
            '/officer/inventory',
            'error',
            'Item not found or adjustment would result in negative stock.',
          );
        }
        await client.query(
          `INSERT INTO stock_movements
            (stock_item_id, movement_type, quantity_change, reference_note, recorded_by)
           VALUES ($1, 'adjustment', $2, $3, $4)`,
          [req.params.id, quantity, note, req.session.user.id],
        );
        await client.query('COMMIT');
        redirectWithMessage(
          req,
          res,
          '/officer/inventory',
          'success',
          'Stock adjustment recorded.',
        );
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }),
  );

  app.get(
    '/officer/reports',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const barangay = String(req.query.barangay ?? '').trim();
      const programId = String(req.query.program ?? '').trim();
      const itemId = String(req.query.item ?? '').trim();
      const status = ['pending', 'approved', 'rejected', 'released'].includes(
        req.query.status,
      )
        ? req.query.status
        : '';
      const from = String(req.query.from ?? '').trim();
      const to = String(req.query.to ?? '').trim();

      if ((from && !isValidDate(from)) || (to && !isValidDate(to))) {
        return redirectWithMessage(
          req,
          res,
          '/officer/reports',
          'error',
          'Enter a valid date in both date fields.',
        );
      }
      if (from && to && from > to) {
        return redirectWithMessage(
          req,
          res,
          '/officer/reports',
          'error',
          'The start date must be on or before the end date.',
        );
      }

      // Released rows use the release date; everything else falls back to the
      // application date, so one date range works for every status.
      const activityDate = 'COALESCE(a.released_at, a.applied_at)';
      const logParams = [barangay, programId, itemId, status, from, to];
      const reportParams = [barangay, programId, itemId, from, to];

      const [
        barangays,
        programOptions,
        itemOptions,
        farmerLog,
        stock,
        statusBreakdown,
        programTotals,
        cropTotals,
      ] = await Promise.all([
        pool.query(
          `SELECT DISTINCT barangay FROM farmer_profiles ORDER BY barangay`,
        ),
        pool.query('SELECT id, name FROM subsidy_programs ORDER BY name'),
        pool.query('SELECT id, item_name FROM stock_items ORDER BY item_name'),
        pool.query(
          `SELECT a.id, a.status, a.quantity_to_release, a.reference_code,
                  a.officer_remarks, a.applied_at, a.reviewed_at, a.released_at,
                  f.full_name, f.barangay, f.contact_number,
                  p.name AS program_name, s.item_name, s.item_unit,
                  reviewer.email AS reviewed_by_email,
                  releaser.email AS released_by_email
           FROM subsidy_applications a
           JOIN farmer_profiles f ON f.account_id = a.farmer_id
           JOIN subsidy_programs p ON p.id = a.program_id
           JOIN stock_items s ON s.id = a.stock_item_id
           LEFT JOIN accounts reviewer ON reviewer.id = a.reviewed_by
           LEFT JOIN LATERAL (
             SELECT m.recorded_by
             FROM stock_movements m
             WHERE m.application_id = a.id AND m.movement_type = 'release'
             ORDER BY m.recorded_at DESC
             LIMIT 1
           ) release_movement ON TRUE
           LEFT JOIN accounts releaser ON releaser.id = release_movement.recorded_by
           WHERE ($1 = '' OR f.barangay = $1)
             AND ($2 = '' OR a.program_id = NULLIF($2, '')::uuid)
             AND ($3 = '' OR a.stock_item_id = NULLIF($3, '')::uuid)
             AND ($4 = '' OR a.status = $4)
             AND ($5 = '' OR ${activityDate} >= $5::date)
             AND ($6 = '' OR ${activityDate} < ($6::date + INTERVAL '1 day'))
           ORDER BY CASE WHEN a.status = 'released' THEN 0 ELSE 1 END,
                    ${activityDate} DESC, f.full_name
           LIMIT 1000`,
          logParams,
        ),
        pool.query(
          `SELECT s.id, s.item_name, s.item_unit, s.quantity_on_hand,
                  s.low_stock_threshold,
                  (s.quantity_on_hand <= s.low_stock_threshold) AS low_stock,
                  COALESCE(agg.released_quantity, 0) AS released_quantity,
                  COALESCE(agg.awaiting_quantity, 0) AS awaiting_quantity,
                  COALESCE(agg.pending_quantity, 0) AS pending_quantity
           FROM stock_items s
           LEFT JOIN (
             SELECT a.stock_item_id,
                    SUM(a.quantity_to_release) FILTER (WHERE a.status = 'released') AS released_quantity,
                    SUM(a.quantity_to_release) FILTER (WHERE a.status = 'approved') AS awaiting_quantity,
                    SUM(a.quantity_to_release) FILTER (WHERE a.status = 'pending') AS pending_quantity
             FROM subsidy_applications a
             JOIN farmer_profiles f ON f.account_id = a.farmer_id
             WHERE ($1 = '' OR f.barangay = $1)
               AND ($2 = '' OR a.program_id = NULLIF($2, '')::uuid)
               AND ($4 = '' OR ${activityDate} >= $4::date)
               AND ($5 = '' OR ${activityDate} < ($5::date + INTERVAL '1 day'))
             GROUP BY a.stock_item_id
           ) agg ON agg.stock_item_id = s.id
           WHERE ($3 = '' OR s.id = NULLIF($3, '')::uuid)
           ORDER BY s.item_name`,
          reportParams,
        ),
        pool.query(
          `SELECT a.status, COUNT(*)::integer AS applications,
                  COUNT(DISTINCT a.farmer_id)::integer AS farmers
           FROM subsidy_applications a
           JOIN farmer_profiles f ON f.account_id = a.farmer_id
           WHERE ($1 = '' OR f.barangay = $1)
             AND ($2 = '' OR a.program_id = NULLIF($2, '')::uuid)
             AND ($3 = '' OR a.stock_item_id = NULLIF($3, '')::uuid)
             AND ($4 = '' OR ${activityDate} >= $4::date)
             AND ($5 = '' OR ${activityDate} < ($5::date + INTERVAL '1 day'))
           GROUP BY a.status`,
          reportParams,
        ),
        pool.query(
          `SELECT p.name AS program_name, f.barangay, s.item_name, s.item_unit,
                  COUNT(a.id)::integer AS farmer_count,
                  SUM(a.quantity_to_release)::numeric AS quantity_distributed
           FROM subsidy_applications a
           JOIN subsidy_programs p ON p.id = a.program_id
           JOIN stock_items s ON s.id = a.stock_item_id
           JOIN farmer_profiles f ON f.account_id = a.farmer_id
           WHERE a.status = 'released'
             AND ($1 = '' OR f.barangay = $1)
             AND ($2 = '' OR a.program_id = NULLIF($2, '')::uuid)
             AND ($3 = '' OR a.stock_item_id = NULLIF($3, '')::uuid)
             AND ($4 = '' OR a.released_at >= $4::date)
             AND ($5 = '' OR a.released_at < ($5::date + INTERVAL '1 day'))
           GROUP BY p.id, p.name, f.barangay, s.item_name, s.item_unit
           ORDER BY p.name, f.barangay`,
          reportParams,
        ),
        pool.query(
          `SELECT INITCAP(BTRIM(crop)) AS crop, s.item_name, s.item_unit,
                  SUM(a.quantity_to_release)::numeric AS quantity_distributed,
                  COUNT(DISTINCT a.id)::integer AS farmer_count
           FROM subsidy_applications a
           JOIN subsidy_programs p ON p.id = a.program_id
           JOIN stock_items s ON s.id = a.stock_item_id
           JOIN farmer_profiles f ON f.account_id = a.farmer_id
           CROSS JOIN LATERAL unnest(f.crops) AS crops(crop)
           WHERE a.status = 'released'
             AND BTRIM(crop) <> ''
             AND ($1 = '' OR f.barangay = $1)
             AND ($2 = '' OR a.program_id = NULLIF($2, '')::uuid)
             AND ($3 = '' OR a.stock_item_id = NULLIF($3, '')::uuid)
             AND ($4 = '' OR a.released_at >= $4::date)
             AND ($5 = '' OR a.released_at < ($5::date + INTERVAL '1 day'))
           GROUP BY INITCAP(BTRIM(crop)), s.item_name, s.item_unit
           ORDER BY crop, s.item_name`,
          reportParams,
        ),
      ]);

      const statusTotals = {
        pending: { applications: 0, farmers: 0 },
        approved: { applications: 0, farmers: 0 },
        rejected: { applications: 0, farmers: 0 },
        released: { applications: 0, farmers: 0 },
      };
      for (const row of statusBreakdown.rows) {
        statusTotals[row.status] = {
          applications: row.applications,
          farmers: row.farmers,
        };
      }

      const selectedProgram = programOptions.rows.find(
        (program) => program.id === programId,
      );
      const selectedItem = itemOptions.rows.find((item) => item.id === itemId);

      res.render('officer/reports', {
        title: 'Distribution & Stock Report',
        barangays: barangays.rows.map((row) => row.barangay),
        programOptions: programOptions.rows,
        itemOptions: itemOptions.rows,
        farmerLog: farmerLog.rows,
        stockRows: stock.rows,
        statusTotals,
        programs: programTotals.rows,
        crops: cropTotals.rows,
        selectedBarangay: barangay,
        selectedProgramId: programId,
        selectedProgramName: selectedProgram?.name ?? '',
        selectedItemId: itemId,
        selectedItemName: selectedItem?.item_name ?? '',
        selectedStatus: status,
        from,
        to,
        lowStockCount: stock.rows.filter((row) => row.low_stock).length,
      });
    }),
  );

  app.use((_req, res) =>
    renderError(
      res,
      404,
      'Page not found',
      'The page you requested could not be found.',
    ),
  );
  app.use((error, _req, res, _next) => {
    console.error('Request failed:', error.message);
    if (res.headersSent) return;
    const status = Number(error.status) || 500;
    renderError(
      res,
      status,
      status >= 500 ? 'Something went wrong' : 'Request could not be completed',
      status >= 500
        ? 'The request could not be completed. Please try again.'
        : error.message,
    );
  });

  return { app, vite, httpServer };
}

export async function startServer() {
  const { vite, httpServer } = await createApp();
  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, () => {
    console.log(`ASMS is running at http://localhost:${port}`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, async () => {
      httpServer.close();
      await vite?.close();
      await pool.end();
      process.exit(0);
    });
  }
}

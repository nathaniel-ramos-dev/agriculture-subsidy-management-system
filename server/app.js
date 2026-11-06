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
import { createServer as createViteServer } from 'vite';
import {
  getBarangayNames,
  initializeDatabase,
  isKnownBarangay,
  pool,
} from './db.js';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const viewsDir = path.join(rootDir, 'views');
const distDir = path.join(rootDir, 'dist');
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
      return res.redirect('/login');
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

  app.get('/farmer/auth/register', (_req, res) =>
    res.render('farmer/auth/register', { title: 'Farmer Registration' }),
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
      const crops = parseList(req.body.crops);

      if (
        fullName.length < 2 ||
        fullName.length > 120 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !isValidPassword(password) ||
        contactNumber.length < 7 ||
        contactNumber.length > 32 ||
        !isValidBarangaySelection(barangay) ||
        farmSize === null ||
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
        await client.query('COMMIT');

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
          'Your farmer account is ready.',
        );
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') {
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

  // One canonical sign-in URL for both roles: the role is read from the
  // account after authentication, so officers do not need their own form.
  const renderLogin = (_req, res) =>
    res.render('farmer/auth/login', { title: 'Sign In' });

  app.get('/login', renderLogin);
  // Older/bookmarked paths for the same form.
  app.get('/farmer/auth/login', (_req, res) => res.redirect(302, '/login'));
  app.get('/officer/auth/login', (_req, res) => res.redirect(302, '/login'));

  const submitLogin = asyncRoute(async (req, res) => {
    const email = String(req.body.email ?? '')
      .trim()
      .toLowerCase();
    const password = String(req.body.password ?? '');
    const result = await pool.query(
      'SELECT id, role, email, password_hash FROM accounts WHERE email = $1',
      [email],
    );
    const account = result.rows[0];
    const passwordMatches =
      account && isValidPassword(password)
        ? await bcrypt.compare(password, account.password_hash)
        : await bcrypt.compare(password, dummyPasswordHash);

    if (!account || !passwordMatches) {
      return redirectWithMessage(
        req,
        res,
        '/login',
        'error',
        'Email or password is incorrect.',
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

  app.post('/login', authLimiter, submitLogin);
  // The previous URLs still accept submissions so a tab left open across the
  // deploy keeps working instead of failing on a missing route.
  app.post('/farmer/auth/login', authLimiter, submitLogin);
  app.post('/officer/auth/login', authLimiter, submitLogin);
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
      const programs = programsResult.rows.map((program) => ({
        ...program,
        eligibility: getApplicationEligibility(profile, program),
      }));

      res.render('farmer/dashboard/dashboard', {
        title: 'Farmer Dashboard',
        profile,
        programs,
        applications: applicationsResult.rows,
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

      res.render('farmer/profile/profile', {
        title: 'My Profile',
        profile,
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
      const crops = parseList(req.body.crops);

      const currentProfile = await pool.query(
        'SELECT barangay FROM farmer_profiles WHERE account_id = $1',
        [req.session.user.id],
      );

      if (
        !fullName ||
        !contactNumber ||
        !isValidBarangaySelection(barangay, currentProfile.rows[0]?.barangay) ||
        farmSize === null ||
        !crops.length
      ) {
        return redirectWithMessage(
          req,
          res,
          '/farmer/profile',
          'error',
          'Complete all profile fields and include at least one crop. Choose your barangay from the list.',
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
    '/farmer/applications',
    requireRole('farmer'),
    asyncRoute(async (req, res) => {
      const programId = String(req.body.program_id ?? '');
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
        },
        lowStock: lowStock.rows,
        applications: recentApplications.rows,
      });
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
        `SELECT a.id AS account_id, a.email, f.*
         FROM accounts a JOIN farmer_profiles f ON f.account_id = a.id
         WHERE a.role = 'farmer'
           AND ($1 = '' OR f.full_name ILIKE $2 OR f.barangay ILIKE $2
                OR f.contact_number ILIKE $2 OR a.email ILIKE $2)
         ORDER BY f.full_name LIMIT 200`,
        [search, `%${search}%`],
      );
      res.render('officer/farmers', {
        title: 'Farmer Directory',
        farmers: farmers.rows,
        search,
      });
    }),
  );
  app.post(
    '/officer/farmers/:id',
    requireRole('officer'),
    asyncRoute(async (req, res) => {
      const farmSize = parseNonNegativeNumber(req.body.farm_size_hectares);
      const crops = parseList(req.body.crops);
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
        !crops.length
      ) {
        return redirectWithMessage(
          req,
          res,
          '/officer/farmers',
          'error',
          'Complete all farmer profile fields and choose a barangay from the list.',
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
      const crops = parseList(req.body.qualified_crops);
      if (
        !name ||
        !stockItemId ||
        quantity === null ||
        !Number.isInteger(slots) ||
        slots < 1 ||
        !isValidDate(deadline) ||
        minFarm === null ||
        maxFarm === null ||
        maxFarm < minFarm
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
      if (
        !name ||
        !stockItemId ||
        quantity === null ||
        !Number.isInteger(slots) ||
        slots < 1 ||
        minFarm === null ||
        maxFarm === null ||
        maxFarm < minFarm ||
        !isValidDate(deadline)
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
            parseList(req.body.qualified_crops),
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
                s.item_name, s.item_unit
         FROM subsidy_applications a
         JOIN farmer_profiles f ON f.account_id = a.farmer_id
         JOIN subsidy_programs p ON p.id = a.program_id
         JOIN stock_items s ON s.id = a.stock_item_id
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
         SET status = $2, officer_remarks = $3, reference_code = $4, reviewed_at = NOW()
         WHERE id = $1 AND status = 'pending'
         RETURNING id`,
        [req.params.id, decision, reason, referenceCode],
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
      const [barangays, programs, crops] = await Promise.all([
        pool.query(
          `SELECT DISTINCT barangay FROM farmer_profiles ORDER BY barangay`,
        ),
        pool.query(
          `SELECT p.name AS program_name, f.barangay, s.item_name, s.item_unit,
                  COUNT(a.id)::integer AS farmer_count,
                  SUM(a.quantity_to_release)::numeric AS quantity_distributed
           FROM subsidy_applications a
           JOIN subsidy_programs p ON p.id = a.program_id
           JOIN stock_items s ON s.id = a.stock_item_id
           JOIN farmer_profiles f ON f.account_id = a.farmer_id
           WHERE a.status = 'released' AND ($1 = '' OR f.barangay = $1)
           GROUP BY p.id, p.name, f.barangay, s.item_name, s.item_unit
           ORDER BY p.name, f.barangay`,
          [barangay],
        ),
        pool.query(
          `SELECT crop, s.item_name, s.item_unit,
                  SUM(a.quantity_to_release)::numeric AS quantity_distributed,
                  COUNT(DISTINCT a.id)::integer AS farmer_count
           FROM subsidy_applications a
           JOIN subsidy_programs p ON p.id = a.program_id
           JOIN stock_items s ON s.id = a.stock_item_id
           JOIN farmer_profiles f ON f.account_id = a.farmer_id
           CROSS JOIN LATERAL unnest(f.crops) AS crops(crop)
           WHERE a.status = 'released' AND ($1 = '' OR f.barangay = $1)
           GROUP BY crop, s.item_name, s.item_unit
           ORDER BY crop, s.item_name`,
          [barangay],
        ),
      ]);
      res.render('officer/reports', {
        title: 'Distribution Reports',
        barangays: barangays.rows.map((row) => row.barangay),
        programs: programs.rows,
        crops: crops.rows,
        selectedBarangay: barangay,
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

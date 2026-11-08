import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required. Set it in the root .env file.');
}

// Neon (PostgreSQL 17+) supports "direct" TLS negotiation, where the TLS
// handshake starts immediately on the socket. The default "postgres"
// negotiation sends an 8-byte SSLRequest first and waits for the server's
// single-byte reply; some networks silently drop that exchange, which makes
// every connection hang until connectionTimeoutMillis fires. Direct
// negotiation avoids that extra round trip, so it is the default here.
const sslNegotiation =
  process.env.DATABASE_SSL_NEGOTIATION === 'postgres' ? 'postgres' : 'direct';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: true },
  sslnegotiation: sslNegotiation,
  keepAlive: true,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
});

let barangayList = [];
let barangayNames = new Set();
let cropTypeList = [];
let cropTypeById = new Map();

const CROP_ALIASES = new Map([
  ['palay', 'Rice'],
  ['rice', 'Rice'],
  ['maize', 'Corn'],
  ['corn', 'Corn'],
  ['coco', 'Coconut'],
  ['coconut', 'Coconut'],
  ['sugar cane', 'Sugarcane'],
  ['sugarcane', 'Sugarcane'],
  ['banana', 'Banana'],
  ['mango', 'Mango'],
  ['cassava', 'Cassava'],
  ['camote', 'Sweet Potato'],
  ['sweet potato', 'Sweet Potato'],
  ['peanut', 'Peanut'],
  ['groundnut', 'Peanut'],
  ['soybean', 'Soybean'],
  ['soya', 'Soybean'],
  ['coffee', 'Coffee'],
  ['tobacco', 'Tobacco'],
  ['vegetable', 'Vegetables'],
  ['vegetables', 'Vegetables'],
  ['veggies', 'Vegetables'],
  ['legume', 'Legumes'],
  ['legumes', 'Legumes'],
  ['root crop', 'Root Crops'],
  ['root crops', 'Root Crops'],
  ['abaca', 'Abaca'],
  ['rubber', 'Rubber'],
  ['pineapple', 'Pineapple'],
  ['watermelon', 'Watermelon'],
]);

function titleCase(value) {
  return value
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// Region II minus Batanes: only mainland Cagayan Valley is offered.
const EXCLUDED_PROVINCES = ['Batanes'];

async function seedBarangays() {
  const raw = await fs.readFile(
    path.join(rootDir, 'server', 'data', 'barangays.json'),
    'utf8',
  );
  const rows = JSON.parse(raw).filter(
    (row) => !EXCLUDED_PROVINCES.includes(row.province),
  );

  if (rows.length > 0) {
    await pool.query(
      `INSERT INTO barangays (psgc_code, name, municipality, province, display_name)
       SELECT psgc, nm, mun, prov, disp
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
         AS t(psgc, nm, mun, prov, disp)
       ON CONFLICT DO NOTHING`,
      [
        rows.map((row) => row.psgcCode),
        rows.map((row) => row.name),
        rows.map((row) => row.municipality),
        rows.map((row) => row.province),
        rows.map((row) => row.displayName),
      ],
    );
  }

  await pool.query('DELETE FROM barangays WHERE province = ANY($1::text[])', [
    EXCLUDED_PROVINCES,
  ]);
}

async function cacheBarangays() {
  const result = await pool.query(
    `SELECT display_name FROM barangays
     ORDER BY province, municipality, name`,
  );

  barangayList = result.rows.map((row) => row.display_name);
  barangayNames = new Set(barangayList);
}

export function getBarangayNames() {
  return barangayList;
}

export function isKnownBarangay(value) {
  return barangayNames.has(String(value ?? '').trim());
}

async function cacheCropTypes() {
  const result = await pool.query(
    `SELECT id, name FROM crop_types
     WHERE is_active
     ORDER BY sort_order, name`,
  );
  cropTypeList = result.rows;
  cropTypeById = new Map(cropTypeList.map((row) => [row.id, row]));
}

export function getCropTypes() {
  return cropTypeList;
}

export function getCropTypeById(value) {
  return cropTypeById.get(String(value ?? ''));
}

async function normalizeCropValues() {
  const typeResult = await pool.query('SELECT name FROM crop_types');
  const canonical = new Map(
    typeResult.rows.map((row) => [row.name.toLowerCase(), row.name]),
  );

  const normalize = (value) => {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) return '';
    const key = trimmed.toLowerCase();
    return canonical.get(key) ?? CROP_ALIASES.get(key) ?? titleCase(trimmed);
  };

  const profiles = await pool.query(
    'SELECT account_id, crops FROM farmer_profiles',
  );
  for (const row of profiles.rows) {
    const next = [...new Set(row.crops.map(normalize).filter(Boolean))].sort(
      (a, b) => a.localeCompare(b),
    );
    if (JSON.stringify(next) !== JSON.stringify(row.crops)) {
      await pool.query(
        'UPDATE farmer_profiles SET crops = $2 WHERE account_id = $1',
        [row.account_id, next],
      );
    }
  }

  const programs = await pool.query(
    'SELECT id, qualified_crops FROM subsidy_programs',
  );
  for (const row of programs.rows) {
    const next = [
      ...new Set(row.qualified_crops.map(normalize).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b));
    if (JSON.stringify(next) !== JSON.stringify(row.qualified_crops)) {
      await pool.query(
        'UPDATE subsidy_programs SET qualified_crops = $2 WHERE id = $1',
        [row.id, next],
      );
    }
  }
}

export async function initializeDatabase() {
  const schema = await fs.readFile(
    path.join(rootDir, 'server', 'schema.sql'),
    'utf8',
  );
  await pool.query(schema);
  await seedBarangays();
  await cacheBarangays();
  await normalizeCropValues();
  await cacheCropTypes();

  const email = process.env.INITIAL_OFFICER_EMAIL?.trim().toLowerCase();
  const password = process.env.INITIAL_OFFICER_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'INITIAL_OFFICER_EMAIL and INITIAL_OFFICER_PASSWORD are required to provision the initial officer account.',
    );
  }

  const existing = await pool.query(
    'SELECT role FROM accounts WHERE email = $1',
    [email],
  );
  if (existing.rows[0]) {
    if (existing.rows[0].role !== 'officer') {
      throw new Error(
        'INITIAL_OFFICER_EMAIL is already assigned to a non-officer account.',
      );
    }
    return;
  }

  const bcrypt = await import('bcryptjs');
  const passwordHash = await bcrypt.hash(password, 12);
  await pool.query(
    `INSERT INTO accounts (role, email, password_hash)
     VALUES ('officer', $1, $2)
     ON CONFLICT (email) DO NOTHING`,
    [email, passwordHash],
  );
}

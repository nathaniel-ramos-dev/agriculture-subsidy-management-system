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

export async function initializeDatabase() {
  const schema = await fs.readFile(
    path.join(rootDir, 'server', 'schema.sql'),
    'utf8',
  );
  await pool.query(schema);
  await seedBarangays();
  await cacheBarangays();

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

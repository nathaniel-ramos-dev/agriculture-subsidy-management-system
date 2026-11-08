import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { initializeDatabase, isKnownBarangay, pool } from './db.js';

const DEMO_ACCOUNTS = {
  officer: {
    role: 'officer',
    email: 'officer.demo@asms.gov.ph',
    password: 'OfficerDemo2026',
  },
  farmer: {
    role: 'farmer',
    email: 'farmer.demo@asms.gov.ph',
    password: 'FarmerDemo2026',
  },
};

const DEMO_FARMER_PROFILE = {
  full_name: 'Maria Santos',
  contact_number: '0917 555 0142',
  barangay: 'Centro Poblacion, City of Ilagan, Isabela',
  farm_size_hectares: 2.5,
  crops: ['Rice', 'Corn'],
};

async function upsertAccount(client, { role, email, password }) {
  const existing = await client.query(
    'SELECT role FROM accounts WHERE email = $1',
    [email],
  );

  if (existing.rows[0] && existing.rows[0].role !== role) {
    throw new Error(
      `${email} already belongs to a "${existing.rows[0].role}" account. Pick another demo email.`,
    );
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const result = await client.query(
    `INSERT INTO accounts (role, email, password_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
     RETURNING id`,
    [role, email, passwordHash],
  );

  return result.rows[0].id;
}

async function main() {
  await initializeDatabase();

  if (!isKnownBarangay(DEMO_FARMER_PROFILE.barangay)) {
    throw new Error(
      `The demo barangay "${DEMO_FARMER_PROFILE.barangay}" is not in the barangays table.`,
    );
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await upsertAccount(client, DEMO_ACCOUNTS.officer);
    const farmerId = await upsertAccount(client, DEMO_ACCOUNTS.farmer);

    await client.query(
      `INSERT INTO farmer_profiles
         (account_id, full_name, contact_number, barangay, farm_size_hectares, crops)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (account_id) DO UPDATE SET
         full_name = EXCLUDED.full_name,
         contact_number = EXCLUDED.contact_number,
         barangay = EXCLUDED.barangay,
         farm_size_hectares = EXCLUDED.farm_size_hectares,
         crops = EXCLUDED.crops,
         updated_at = NOW()`,
      [
        farmerId,
        DEMO_FARMER_PROFILE.full_name,
        DEMO_FARMER_PROFILE.contact_number,
        DEMO_FARMER_PROFILE.barangay,
        DEMO_FARMER_PROFILE.farm_size_hectares,
        DEMO_FARMER_PROFILE.crops,
      ],
    );

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  console.log(
    'Demo accounts are ready. Sign in at /farmer/auth/login or /officer/auth/login\n',
  );
  console.log(
    `  Officer  ${DEMO_ACCOUNTS.officer.email}  ${DEMO_ACCOUNTS.officer.password}  /officer/auth/login`,
  );
  console.log(
    `  Farmer   ${DEMO_ACCOUNTS.farmer.email}   ${DEMO_ACCOUNTS.farmer.password}  /farmer/auth/login`,
  );
  console.log(
    `\n  Farmer profile: ${DEMO_FARMER_PROFILE.full_name}, ${DEMO_FARMER_PROFILE.barangay}, ` +
      `${DEMO_FARMER_PROFILE.farm_size_hectares} ha, ${DEMO_FARMER_PROFILE.crops.join(' / ')}`,
  );
  console.log(
    '\nThese are demo credentials. Change or delete them before real use.',
  );
}

main()
  .catch((error) => {
    console.error(`Seeding failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());

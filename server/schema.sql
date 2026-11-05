-- Initial logical schema for the ASMS mini-capstone.
-- Apply only to a development Neon database after reviewing the migration.

CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role TEXT NOT NULL CHECK (role IN ('farmer', 'officer')),
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS farmer_profiles (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  contact_number TEXT NOT NULL,
  barangay TEXT NOT NULL,
  farm_size_hectares NUMERIC(8, 2) NOT NULL CHECK (farm_size_hectares >= 0),
  crops TEXT[] NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS farmer_profiles_barangay_idx ON farmer_profiles (barangay);

CREATE TABLE IF NOT EXISTS subsidy_programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  item_name TEXT NOT NULL,
  item_unit TEXT NOT NULL,
  quantity_per_farmer NUMERIC(12, 2) NOT NULL CHECK (quantity_per_farmer > 0),
  slot_limit INTEGER NOT NULL CHECK (slot_limit > 0),
  application_deadline DATE NOT NULL,
  covered_barangays TEXT[] NOT NULL DEFAULT '{}',
  qualified_crops TEXT[] NOT NULL DEFAULT '{}',
  min_farm_hectares NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (min_farm_hectares >= 0),
  max_farm_hectares NUMERIC(8, 2) NOT NULL DEFAULT 999999 CHECK (max_farm_hectares >= min_farm_hectares),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS subsidy_programs_status_deadline_idx ON subsidy_programs (status, application_deadline);

CREATE TABLE IF NOT EXISTS subsidy_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id UUID NOT NULL REFERENCES farmer_profiles(account_id),
  program_id UUID NOT NULL REFERENCES subsidy_programs(id),
  reference_code TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'released')),
  officer_remarks TEXT NOT NULL DEFAULT '',
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  -- One application per farmer/program also protects against duplicate submissions.
  UNIQUE (farmer_id, program_id)
);

CREATE INDEX IF NOT EXISTS subsidy_applications_status_idx ON subsidy_applications (status, applied_at DESC);
CREATE INDEX IF NOT EXISTS subsidy_applications_farmer_idx ON subsidy_applications (farmer_id, applied_at DESC);

CREATE TABLE IF NOT EXISTS stock_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_name TEXT NOT NULL UNIQUE,
  item_unit TEXT NOT NULL,
  quantity_on_hand NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  low_stock_threshold NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (low_stock_threshold >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id UUID NOT NULL REFERENCES stock_items(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('receipt', 'adjustment', 'release')),
  quantity_change NUMERIC(14, 2) NOT NULL CHECK (quantity_change <> 0),
  application_id UUID REFERENCES subsidy_applications(id),
  reference_note TEXT NOT NULL DEFAULT '',
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((movement_type = 'release' AND quantity_change < 0) OR movement_type <> 'release')
);

CREATE INDEX IF NOT EXISTS stock_movements_item_date_idx ON stock_movements (stock_item_id, recorded_at DESC);

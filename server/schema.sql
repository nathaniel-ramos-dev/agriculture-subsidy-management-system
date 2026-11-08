CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role TEXT NOT NULL CHECK (role IN ('farmer', 'officer')),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS crop_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS crop_types_name_lower_idx
  ON crop_types (LOWER(name));

INSERT INTO crop_types (name, slug, sort_order) VALUES
  ('Rice', 'rice', 10),
  ('Corn', 'corn', 20),
  ('Coconut', 'coconut', 30),
  ('Sugarcane', 'sugarcane', 40),
  ('Banana', 'banana', 50),
  ('Mango', 'mango', 60),
  ('Cassava', 'cassava', 70),
  ('Sweet Potato', 'sweet-potato', 80),
  ('Peanut', 'peanut', 90),
  ('Soybean', 'soybean', 100),
  ('Coffee', 'coffee', 110),
  ('Tobacco', 'tobacco', 120),
  ('Vegetables', 'vegetables', 130),
  ('Legumes', 'legumes', 140),
  ('Root Crops', 'root-crops', 150),
  ('Abaca', 'abaca', 160),
  ('Rubber', 'rubber', 170),
  ('Pineapple', 'pineapple', 180),
  ('Watermelon', 'watermelon', 190),
  ('Other', 'other', 200)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS barangays (
  psgc_code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  municipality TEXT NOT NULL,
  province TEXT NOT NULL,
  display_name TEXT NOT NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS barangays_location_idx
  ON barangays (province, municipality, name);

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

CREATE TABLE IF NOT EXISTS farmer_verifications (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL,
  id_number_hash TEXT NOT NULL,
  id_number_last4 TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  size_bytes INTEGER NOT NULL
    CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  file_data BYTEA NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  ocr_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (ocr_status IN ('pending', 'done', 'failed', 'skipped')),
  ocr_text TEXT NOT NULL DEFAULT '',
  ocr_confidence NUMERIC(5, 2),
  ocr_id_match BOOLEAN,
  ocr_keyword_match BOOLEAN,
  reviewed_by UUID REFERENCES accounts(id),
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT NOT NULL DEFAULT '',
  consent_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS farmer_verifications_id_hash_idx
  ON farmer_verifications (id_number_hash);
CREATE INDEX IF NOT EXISTS farmer_verifications_status_idx
  ON farmer_verifications (status, created_at DESC);

CREATE TABLE IF NOT EXISTS stock_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_name TEXT NOT NULL UNIQUE,
  item_unit TEXT NOT NULL,
  quantity_on_hand NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  low_stock_threshold NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (low_stock_threshold >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subsidy_programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  stock_item_id UUID NOT NULL REFERENCES stock_items(id),
  quantity_per_farmer NUMERIC(12, 2) NOT NULL CHECK (quantity_per_farmer > 0),
  slot_limit INTEGER NOT NULL CHECK (slot_limit > 0),
  application_deadline DATE NOT NULL,
  covered_barangays TEXT[] NOT NULL DEFAULT '{}',
  qualified_crops TEXT[] NOT NULL DEFAULT '{}',
  min_farm_hectares NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (min_farm_hectares >= 0),
  max_farm_hectares NUMERIC(8, 2) NOT NULL DEFAULT 999999 CHECK (max_farm_hectares >= min_farm_hectares),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS subsidy_programs_status_deadline_idx
  ON subsidy_programs (status, application_deadline);

CREATE TABLE IF NOT EXISTS subsidy_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  farmer_id UUID NOT NULL REFERENCES farmer_profiles(account_id),
  program_id UUID NOT NULL REFERENCES subsidy_programs(id),
  stock_item_id UUID NOT NULL REFERENCES stock_items(id),
  quantity_to_release NUMERIC(12, 2) NOT NULL CHECK (quantity_to_release > 0),
  covered_barangays_snapshot TEXT[] NOT NULL,
  qualified_crops_snapshot TEXT[] NOT NULL,
  min_farm_hectares_snapshot NUMERIC(8, 2) NOT NULL,
  max_farm_hectares_snapshot NUMERIC(8, 2) NOT NULL,
  reference_code TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'released')),
  officer_remarks TEXT NOT NULL DEFAULT '',
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES accounts(id),
  released_at TIMESTAMPTZ,
  UNIQUE (farmer_id, program_id)
);

ALTER TABLE subsidy_applications
  ADD COLUMN IF NOT EXISTS stock_item_id UUID REFERENCES stock_items(id);
ALTER TABLE subsidy_applications
  ADD COLUMN IF NOT EXISTS quantity_to_release NUMERIC(12, 2);
ALTER TABLE subsidy_applications
  ADD COLUMN IF NOT EXISTS covered_barangays_snapshot TEXT[];
ALTER TABLE subsidy_applications
  ADD COLUMN IF NOT EXISTS qualified_crops_snapshot TEXT[];
ALTER TABLE subsidy_applications
  ADD COLUMN IF NOT EXISTS min_farm_hectares_snapshot NUMERIC(8, 2);
ALTER TABLE subsidy_applications
  ADD COLUMN IF NOT EXISTS max_farm_hectares_snapshot NUMERIC(8, 2);
ALTER TABLE subsidy_applications
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES accounts(id);

CREATE INDEX IF NOT EXISTS subsidy_applications_status_released_idx
  ON subsidy_applications (status, released_at DESC);
CREATE INDEX IF NOT EXISTS subsidy_applications_program_status_idx
  ON subsidy_applications (program_id, status);
CREATE INDEX IF NOT EXISTS subsidy_applications_item_status_idx
  ON subsidy_applications (stock_item_id, status);

UPDATE subsidy_applications a
SET stock_item_id = p.stock_item_id,
    quantity_to_release = p.quantity_per_farmer,
    covered_barangays_snapshot = p.covered_barangays,
    qualified_crops_snapshot = p.qualified_crops,
    min_farm_hectares_snapshot = p.min_farm_hectares,
    max_farm_hectares_snapshot = p.max_farm_hectares
FROM subsidy_programs p
WHERE p.id = a.program_id
  AND (a.stock_item_id IS NULL OR a.quantity_to_release IS NULL
       OR a.covered_barangays_snapshot IS NULL OR a.qualified_crops_snapshot IS NULL
       OR a.min_farm_hectares_snapshot IS NULL OR a.max_farm_hectares_snapshot IS NULL);

ALTER TABLE subsidy_applications ALTER COLUMN stock_item_id SET NOT NULL;
ALTER TABLE subsidy_applications ALTER COLUMN quantity_to_release SET NOT NULL;
ALTER TABLE subsidy_applications ALTER COLUMN covered_barangays_snapshot SET NOT NULL;
ALTER TABLE subsidy_applications ALTER COLUMN qualified_crops_snapshot SET NOT NULL;
ALTER TABLE subsidy_applications ALTER COLUMN min_farm_hectares_snapshot SET NOT NULL;
ALTER TABLE subsidy_applications ALTER COLUMN max_farm_hectares_snapshot SET NOT NULL;

CREATE INDEX IF NOT EXISTS subsidy_applications_status_idx
  ON subsidy_applications (status, applied_at DESC);
CREATE INDEX IF NOT EXISTS subsidy_applications_farmer_idx
  ON subsidy_applications (farmer_id, applied_at DESC);
CREATE INDEX IF NOT EXISTS subsidy_applications_stock_item_idx
  ON subsidy_applications (stock_item_id, status);

CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_item_id UUID NOT NULL REFERENCES stock_items(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('receipt', 'adjustment', 'release')),
  quantity_change NUMERIC(14, 2) NOT NULL CHECK (quantity_change <> 0),
  application_id UUID UNIQUE REFERENCES subsidy_applications(id),
  reference_note TEXT NOT NULL DEFAULT '',
  recorded_by UUID NOT NULL REFERENCES accounts(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((movement_type = 'release' AND quantity_change < 0) OR movement_type <> 'release'),
  CHECK ((movement_type = 'release') = (application_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS stock_movements_item_date_idx
  ON stock_movements (stock_item_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS subsidy_programs_stock_item_idx
  ON subsidy_programs (stock_item_id);

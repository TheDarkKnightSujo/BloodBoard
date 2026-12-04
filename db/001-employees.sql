CREATE TABLE IF NOT EXISTS bloodboard_employees (
  name text PRIMARY KEY CHECK (name ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  bank_id text NOT NULL CHECK (bank_id ~ '^[a-z][a-z0-9]{0,31}$'),
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_by text,
  disabled_at timestamptz,
  CHECK ((disabled_by IS NULL) = (disabled_at IS NULL))
);

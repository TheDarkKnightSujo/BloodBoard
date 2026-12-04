CREATE TABLE IF NOT EXISTS bloodboard_banks (
  id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9]{0,31}$'),
  inventory_name text NOT NULL UNIQUE CHECK (inventory_name ~ '^[a-z0-9][a-z0-9.-]{0,119}$'),
  name text NOT NULL CHECK (btrim(name) <> ''),
  area text NOT NULL CHECK (btrim(area) <> ''),
  contact text NOT NULL CHECK (contact ~ '^[+][1-9][0-9]{7,14}$'),
  hours text NOT NULL CHECK (btrim(hours) <> ''),
  receiving_wallet text CHECK (receiving_wallet ~ '^0x[0-9a-fA-F]{40}$'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

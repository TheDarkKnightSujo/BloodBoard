CREATE TABLE IF NOT EXISTS bloodboard_listing_drafts (
  entity_key text PRIMARY KEY,
  bank_id text NOT NULL,
  employee text NOT NULL,
  owner_wallet text NOT NULL,
  slot text NOT NULL,
  blood_group text NOT NULL,
  component text NOT NULL,
  units integer NOT NULL CHECK (units > 0),
  collected_at integer NOT NULL,
  confirmed_at integer NOT NULL,
  expires_at integer NOT NULL,
  draft_tx text NOT NULL UNIQUE,
  activation_tx text,
  CHECK (expires_at > confirmed_at)
);

ALTER TABLE bloodboard_listing_drafts
  ADD COLUMN IF NOT EXISTS created_block numeric(20,0) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS transaction_index integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS bloodboard_drafts_bank ON bloodboard_listing_drafts (bank_id, confirmed_at DESC);

CREATE TABLE IF NOT EXISTS bloodboard_reservations (
  contract_address text NOT NULL,
  id text NOT NULL,
  slot text NOT NULL,
  bank_hash text NOT NULL,
  buyer text NOT NULL,
  open_tx text NOT NULL,
  settlement_tx text,
  status integer NOT NULL DEFAULT 1,
  PRIMARY KEY (contract_address, id)
);

CREATE INDEX IF NOT EXISTS bloodboard_reservations_buyer ON bloodboard_reservations (contract_address, buyer);
CREATE INDEX IF NOT EXISTS bloodboard_reservations_bank ON bloodboard_reservations (contract_address, bank_hash);
CREATE TABLE IF NOT EXISTS bloodboard_payments_cursor (
  contract_address text PRIMARY KEY,
  next_block numeric(20,0) NOT NULL
);

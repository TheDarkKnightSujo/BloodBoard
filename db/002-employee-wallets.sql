ALTER TABLE bloodboard_employees
  ADD COLUMN IF NOT EXISTS wallet_address text
    CHECK (wallet_address ~ '^0x[0-9a-f]{40}$');

CREATE UNIQUE INDEX IF NOT EXISTS bloodboard_employee_wallet_unique
  ON bloodboard_employees (wallet_address) WHERE wallet_address IS NOT NULL;

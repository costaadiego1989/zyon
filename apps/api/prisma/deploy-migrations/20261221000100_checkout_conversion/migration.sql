ALTER TABLE checkout_settings ADD COLUMN conversion JSONB;

CREATE TABLE checkout_conversion_decisions (
  merchant_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  offer_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('accepted','declined')),
  result JSONB NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (merchant_id, session_id, offer_id),
  FOREIGN KEY (merchant_id, session_id) REFERENCES checkout_sessions (merchant_id, session_id)
    ON DELETE CASCADE ON UPDATE CASCADE
);
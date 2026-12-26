PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS observation (
  brand TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  model TEXT NOT NULL,
  market TEXT NOT NULL,
  prompt TEXT NOT NULL,
  replicate TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
  present INTEGER,
  CHECK (
    (status = 'success' AND present IS NOT NULL AND present IN (0, 1))
    OR (status = 'failed' AND present IS NULL)
  ),
  PRIMARY KEY (brand, snapshot, model, market, prompt, replicate)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS citation (
  brand TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  model TEXT NOT NULL,
  market TEXT NOT NULL,
  prompt TEXT NOT NULL,
  replicate TEXT NOT NULL,
  domain TEXT NOT NULL,
  PRIMARY KEY (brand, snapshot, model, market, prompt, replicate, domain),
  FOREIGN KEY (brand, snapshot, model, market, prompt, replicate)
    REFERENCES observation (brand, snapshot, model, market, prompt, replicate)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  week_start TEXT NOT NULL DEFAULT 'monday'
    CHECK (week_start IN ('monday', 'sunday')),
  time_format TEXT NOT NULL DEFAULT '24h'
    CHECK (time_format IN ('12h', '24h')),
  default_category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (
  id, week_start, time_format, default_category_id, version, updated_at
) VALUES (
  1, 'monday', '24h', NULL, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

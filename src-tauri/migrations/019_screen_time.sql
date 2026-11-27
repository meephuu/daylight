-- Screen Time on the App page: how long each app on this PC was in front, per Bangkok hour, counted while
-- someone is at the PC (src-tauri/src/screentime.rs). New tables only; nothing existing changes.
CREATE TABLE IF NOT EXISTS screen_time_apps (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  -- The lowercased .exe path, or "aumid:<app id>" for a Store app.
  app_key    TEXT NOT NULL UNIQUE,
  -- What its icon is drawn from: the .exe path or "shell:AppsFolder\<app id>".
  target     TEXT NOT NULL,
  name       TEXT NOT NULL,
  -- The icon as a data: URL, read once from Windows; NULL until then.
  icon       TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS screen_time_usage (
  app_id  INTEGER NOT NULL REFERENCES screen_time_apps(id) ON DELETE CASCADE,
  -- Bangkok day "YYYY-MM-DD" and hour 0-23.
  day     TEXT    NOT NULL,
  hour    INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, day, hour)
);

CREATE INDEX IF NOT EXISTS idx_screen_time_usage_day ON screen_time_usage(day);

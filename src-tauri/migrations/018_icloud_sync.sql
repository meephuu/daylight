-- Apple Calendar (iCloud) sync and Thai holidays. Only adds tables and columns; nothing existing changes.

-- The iCloud calendars of the signed-in Apple ID (Home, Work, ...), refreshed by every sync.
CREATE TABLE icloud_calendars (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    href      TEXT    NOT NULL UNIQUE,              -- the calendar's full https URL on iCloud
    name      TEXT    NOT NULL,
    color     TEXT    NOT NULL DEFAULT '#3b82f6',
    writable  INTEGER NOT NULL DEFAULT 1,           -- 0: shared with you read-only (or a real calendar in a dev build)
    shown     INTEGER NOT NULL DEFAULT 1,           -- 0: hidden in Daylight (its events are not shown)
    role      TEXT    CHECK (role IN ('tasks')),    -- 'tasks': the "Daylight Tasks" calendar tasks are copied into
    ctag      TEXT,                                 -- iCloud's version of the whole calendar at the last pull
    position  INTEGER NOT NULL DEFAULT 0
);

-- Events: which iCloud calendar they belong to, multi-day spans, "every N weeks" and read-only copies.
ALTER TABLE calendar_items ADD COLUMN calendar_id      INTEGER REFERENCES icloud_calendars(id) ON DELETE SET NULL;
ALTER TABLE calendar_items ADD COLUMN source           TEXT    NOT NULL DEFAULT 'daylight';  -- 'daylight' or 'icloud' (made on another device)
ALTER TABLE calendar_items ADD COLUMN end_date         TEXT;                                 -- last day of a multi-day item; NULL = same day
ALTER TABLE calendar_items ADD COLUMN repeat_interval  INTEGER NOT NULL DEFAULT 1;           -- every N weeks / months / years
ALTER TABLE calendar_items ADD COLUMN occurrence_dates TEXT;                                 -- JSON list of days, for repeats Daylight can only show (edit on iPhone)
ALTER TABLE calendar_items ADD COLUMN parent_id        INTEGER REFERENCES calendar_items(id) ON DELETE CASCADE;  -- one changed day of a repeating iCloud event
ALTER TABLE calendar_items ADD COLUMN updated_at       TEXT;

-- Any change to an item stamps it, so a clash with an edit on the iPhone goes to the newer one.
CREATE TRIGGER calendar_items_touch AFTER UPDATE ON calendar_items
WHEN NEW.updated_at IS OLD.updated_at
BEGIN
    UPDATE calendar_items SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

CREATE INDEX idx_calendar_items_calendar ON calendar_items(calendar_id);
CREATE INDEX idx_calendar_items_parent   ON calendar_items(parent_id);

-- One row per event file on iCloud that mirrors a Daylight item or task. When the item or task is deleted
-- here its id goes NULL, and the next sync deletes the file on iCloud too.
CREATE TABLE icloud_links (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    calendar_id  INTEGER NOT NULL REFERENCES icloud_calendars(id) ON DELETE CASCADE,
    href         TEXT    NOT NULL UNIQUE,           -- the event file's full URL
    uid          TEXT    NOT NULL,
    etag         TEXT,                              -- iCloud's version of the file at the last sync
    ics          TEXT    NOT NULL DEFAULT '',       -- the file as last synced (keeps alarms, location, invitees...)
    item_id      INTEGER UNIQUE REFERENCES calendar_items(id) ON DELETE SET NULL,
    task_id      INTEGER UNIQUE REFERENCES tasks(id) ON DELETE SET NULL,
    local_state  TEXT    NOT NULL DEFAULT '',       -- the Daylight side as last synced, to spot local edits
    synced_at    TEXT
);

-- Thai public holidays and observances, from a public calendar feed.
CREATE TABLE holidays (
    date  TEXT NOT NULL,                            -- YYYY-MM-DD
    name  TEXT NOT NULL,
    kind  TEXT NOT NULL CHECK (kind IN ('public', 'observance')),
    PRIMARY KEY (date, name)
);

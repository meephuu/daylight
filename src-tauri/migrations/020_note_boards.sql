-- Several note boards (owner's request, 2026-12-14). Every note so far goes on the first board, "Main".
CREATE TABLE note_boards (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    position   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO note_boards (id, name, position) VALUES (1, 'Main', 0);

-- SQLite cannot add a column with both a REFERENCES clause and a non-null default, so the link to
-- note_boards is kept by the app: deleting a board deletes its notes (lib/db/notes.ts).
ALTER TABLE notes ADD COLUMN board_id INTEGER NOT NULL DEFAULT 1;

CREATE INDEX idx_notes_board ON notes(board_id);

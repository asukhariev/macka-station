-- Additive only: the existing tracks and radio_state tables are not changed.
CREATE TABLE IF NOT EXISTS genres (
    id   SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS track_genres (
    track_id     INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    genre_id     INTEGER NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
    position     SMALLINT NOT NULL DEFAULT 1,
    confirmed_by TEXT NOT NULL DEFAULT '',   -- '', 'deezer', 'file_tag', 'manual'
    PRIMARY KEY (track_id, genre_id)
);
CREATE INDEX IF NOT EXISTS track_genres_genre_idx ON track_genres (genre_id);

CREATE TABLE IF NOT EXISTS track_meta (
    track_id     INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    mood         TEXT,                       -- 'chill', 'party' or NULL
    bpm          SMALLINT,
    is_ukrainian BOOLEAN,                    -- NULL = not checked
    confidence   TEXT NOT NULL DEFAULT 'low' -- 'low', 'medium', 'high'
);

CREATE TABLE IF NOT EXISTS stations (
    slug      TEXT PRIMARY KEY,
    label     TEXT NOT NULL,
    position  SMALLINT NOT NULL,
    mood      TEXT,
    ukrainian BOOLEAN NOT NULL DEFAULT FALSE,
    enabled   BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS station_genres (
    station_slug TEXT NOT NULL REFERENCES stations(slug) ON DELETE CASCADE,
    genre_id     INTEGER NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
    PRIMARY KEY (station_slug, genre_id)
);

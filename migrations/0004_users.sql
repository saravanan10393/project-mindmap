-- Name and photo of everyone who has signed in, refreshed at each sign-in,
-- so teammates can be shown by face rather than by address.
CREATE TABLE users (
  email      TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  picture    TEXT,
  updated_at INTEGER NOT NULL
);

-- Each project belongs to the signed-in person who created it.
-- Rows created before sign-in existed keep an empty owner until assigned.
ALTER TABLE projects ADD COLUMN owner TEXT NOT NULL DEFAULT '';
DROP INDEX projects_updated_at;
CREATE INDEX projects_owner_updated ON projects (owner, updated_at DESC);

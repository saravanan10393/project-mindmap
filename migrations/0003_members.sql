-- People a project's owner has shared it with. Members can open and edit;
-- only the owner can delete the project or change who is on it.
CREATE TABLE project_members (
  project_id TEXT NOT NULL,
  email      TEXT NOT NULL,
  added_at   INTEGER NOT NULL,
  PRIMARY KEY (project_id, email)
);
CREATE INDEX project_members_email ON project_members (email);

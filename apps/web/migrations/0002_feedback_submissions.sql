-- One row per note: a Send with several notes stores one row for each, every
-- row with its own code (codes holds at most one from now on) and the Send's
-- face, grouped by submission_id. Count a face once per submission. A row from
-- before this migration is its own submission.
ALTER TABLE feedback ADD COLUMN submission_id TEXT;

UPDATE feedback SET submission_id = id WHERE submission_id IS NULL;

CREATE INDEX feedback_submission ON feedback (submission_id);

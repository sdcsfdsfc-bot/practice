CREATE TABLE subject_questions (
  id TEXT PRIMARY KEY NOT NULL,
  subject TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_page INTEGER NOT NULL,
  source_last_page INTEGER NOT NULL,
  question_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  solution TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE UNIQUE INDEX subject_questions_source_number_idx
ON subject_questions (subject, source_id, question_number);

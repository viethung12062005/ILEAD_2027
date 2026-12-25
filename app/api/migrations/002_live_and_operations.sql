/* Live moments: something the whole hall does at the same time. */
CREATE TABLE live_moments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('poll','questions','lanterns')),
  title text NOT NULL, options text[] NOT NULL DEFAULT '{}', audience text[] NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','live','closed')),
  show_results boolean NOT NULL DEFAULT false, started_at timestamptz, author text NOT NULL
);
CREATE TABLE live_votes (
  moment_id bigint NOT NULL REFERENCES live_moments ON DELETE CASCADE, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  option int NOT NULL, PRIMARY KEY (moment_id, participant_id)
);
CREATE TABLE live_questions (
  id uuid PRIMARY KEY, moment_id bigint NOT NULL REFERENCES live_moments ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  body text NOT NULL, state text NOT NULL DEFAULT 'new' CHECK (state IN ('new','shown','answered','hidden')), at timestamptz NOT NULL
);
CREATE INDEX live_questions_moment ON live_questions (moment_id);
CREATE TABLE live_likes (
  question_id uuid NOT NULL REFERENCES live_questions ON DELETE CASCADE, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  PRIMARY KEY (question_id, participant_id)
);

/* The OC run sheet: who does what, where and when. */
CREATE TABLE oc_tasks (
  id uuid PRIMARY KEY, title text NOT NULL, team text NOT NULL, owner text NOT NULL DEFAULT '', place text NOT NULL DEFAULT '',
  due_at timestamptz NOT NULL, done_by text, done_at timestamptz
);

CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY, participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  p256dh text NOT NULL, auth text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

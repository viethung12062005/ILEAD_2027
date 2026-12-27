-- A rating for one session, and one closing feedback for the whole conference.
-- The person is kept so a second answer replaces the first; the OC never sees the name of anonymous answers.
CREATE TABLE session_ratings (
  item_id text NOT NULL REFERENCES agenda_items ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  stars int NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment text,
  anonymous boolean NOT NULL DEFAULT false,
  at timestamptz NOT NULL,
  PRIMARY KEY (item_id, participant_id)
);
CREATE TABLE final_feedback (
  participant_id uuid PRIMARY KEY REFERENCES participants ON DELETE CASCADE,
  overall int NOT NULL CHECK (overall BETWEEN 1 AND 5),
  recommend int NOT NULL CHECK (recommend BETWEEN 0 AND 10),
  best text,
  change text,
  anonymous boolean NOT NULL DEFAULT false,
  at timestamptz NOT NULL
);

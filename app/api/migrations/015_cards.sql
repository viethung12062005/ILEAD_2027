/* A card says what a person looks for and can help with. Fixed topics only, no free text, so there is nothing to moderate. */
CREATE TABLE cards (
  participant_id uuid PRIMARY KEY REFERENCES participants ON DELETE CASCADE,
  role text NOT NULL,
  seeks text[] NOT NULL DEFAULT '{}',
  helps text[] NOT NULL DEFAULT '{}',
  listed boolean NOT NULL DEFAULT true,
  at timestamptz NOT NULL
);

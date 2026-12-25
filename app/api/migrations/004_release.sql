/* Release support: feature flags, experiments and exposure log. Add-only migration. */

CREATE TABLE flags (
  name text PRIMARY KEY,
  level text NOT NULL CHECK (level IN ('off','oc','groups','on')),
  groups text[] NOT NULL DEFAULT '{}',
  version int NOT NULL DEFAULT 1,
  reason text NOT NULL DEFAULT '',
  updated_by text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE experiments (
  id text PRIMARY KEY,
  question text NOT NULL,
  owner text NOT NULL DEFAULT '',
  unit text NOT NULL CHECK (unit IN ('person','room')),
  design text NOT NULL CHECK (design IN ('between','crossover')),
  variant_a text NOT NULL,
  variant_b text NOT NULL,
  main_measure text NOT NULL,
  guardrail text NOT NULL,
  target int NOT NULL CHECK (target > 0),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','running','stopped')),
  started_at timestamptz,
  stopped_at timestamptz,
  stop_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE TABLE experiment_exposures (
  experiment_id text NOT NULL REFERENCES experiments ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES participants ON DELETE CASCADE,
  day date NOT NULL,
  variant text NOT NULL CHECK (variant IN ('a','b')),
  at timestamptz NOT NULL,
  /* The person turned messages off on this day (guardrail push_off). */
  push_off boolean NOT NULL DEFAULT false,
  PRIMARY KEY (experiment_id, participant_id, day)
);
CREATE INDEX experiment_exposures_exp ON experiment_exposures (experiment_id, variant);

INSERT INTO experiments (id, question, owner, unit, design, variant_a, variant_b, main_measure, guardrail, target, starts_at, ends_at, state)
VALUES
  ('X1', 'When to ask for daily feedback?', '', 'person', 'crossover', 'At the last session''s end', '45 minutes later', 'daily_feedback', 'push_off', 200, '2027-01-27T00:00:00+07:00', '2027-01-31T23:59:00+07:00', 'draft'),
  ('X2', 'How to invite to My Weave?', '', 'person', 'between', 'Empty page', 'A question to answer', 'weave_commitment', 'daily_feedback', 200, '2027-01-27T00:00:00+07:00', '2027-01-31T23:59:00+07:00', 'draft')
ON CONFLICT (id) DO NOTHING;

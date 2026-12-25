/* Merchandise at the venue. Stock and cash are ledgers: rows are added, never edited (a close only stamps its cash rows). */
CREATE TABLE merch_catalog (id int PRIMARY KEY CHECK (id = 1), data jsonb NOT NULL, fetched_at timestamptz NOT NULL);
CREATE TABLE merch_settings (id int PRIMARY KEY CHECK (id = 1), place text NOT NULL, hours text NOT NULL);
/* What a website promotion deal consists of. An unmapped deal cannot be handed over. */
CREATE TABLE merch_bundles (deal_id text NOT NULL, sku text NOT NULL, qty int NOT NULL CHECK (qty > 0), PRIMARY KEY (deal_id, sku));
CREATE TABLE merch_imports (
  code text PRIMARY KEY, name text NOT NULL, email text NOT NULL DEFAULT '', committee text NOT NULL DEFAULT '',
  paid boolean NOT NULL, lines jsonb NOT NULL, created_at timestamptz NOT NULL, imported_by text NOT NULL
);
/* The first answer to a client-made id, returned again when the phone repeats the write. */
CREATE TABLE merch_requests (id uuid PRIMARY KEY, op text NOT NULL, response jsonb NOT NULL, at timestamptz NOT NULL);
CREATE TABLE merch_movements (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sku text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('count','in','damaged','correction','sale','handover','return')),
  qty int NOT NULL, reason text, actor text NOT NULL, at timestamptz NOT NULL
);
CREATE INDEX merch_movements_sku ON merch_movements (sku);
CREATE TABLE merch_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seq bigint GENERATED ALWAYS AS IDENTITY, order_code text NOT NULL, committee text, receiver text NOT NULL,
  actor text NOT NULL, at timestamptz NOT NULL, undone_at timestamptz, undone_by text, undo_reason text
);
CREATE INDEX merch_handovers_order ON merch_handovers (order_code);
CREATE TABLE merch_handover_lines (
  handover_id uuid NOT NULL REFERENCES merch_handovers ON DELETE CASCADE, sku text NOT NULL, qty int NOT NULL CHECK (qty > 0),
  PRIMARY KEY (handover_id, sku)
);
CREATE TABLE merch_sales (
  id uuid PRIMARY KEY, at timestamptz NOT NULL, actor text NOT NULL, method text NOT NULL CHECK (method IN ('cash','transfer')),
  total bigint NOT NULL CHECK (total >= 0), state text NOT NULL CHECK (state IN ('done','waiting','confirmed','undone')),
  memo text NOT NULL UNIQUE, buyer_id uuid REFERENCES participants ON DELETE SET NULL, entered_late boolean NOT NULL DEFAULT false,
  reference text, confirmed_by text, confirmed_at timestamptz, undone_by text, undone_at timestamptz, undo_reason text
);
/* returned and exchanged only grow; what the buyer still has from a line is qty - returned - exchanged. */
CREATE TABLE merch_sale_lines (
  sale_id uuid NOT NULL REFERENCES merch_sales ON DELETE CASCADE, line int NOT NULL, sku text NOT NULL, name text NOT NULL, size text,
  qty int NOT NULL CHECK (qty > 0), price bigint NOT NULL CHECK (price > 0), returned int NOT NULL DEFAULT 0, exchanged int NOT NULL DEFAULT 0,
  PRIMARY KEY (sale_id, line), CHECK (returned >= 0 AND exchanged >= 0 AND returned + exchanged <= qty)
);
CREATE TABLE merch_closes (
  id uuid PRIMARY KEY, actor text NOT NULL, person_id uuid, at timestamptz NOT NULL, from_at timestamptz,
  expected bigint NOT NULL, counted bigint NOT NULL, difference bigint NOT NULL, reason text, confirmed_by text, confirmed_at timestamptz
);
CREATE TABLE merch_cash (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sale_id uuid NOT NULL REFERENCES merch_sales ON DELETE CASCADE,
  amount bigint NOT NULL, actor text NOT NULL, at timestamptz NOT NULL, close_id uuid REFERENCES merch_closes
);
CREATE INDEX merch_cash_open ON merch_cash (sale_id) WHERE close_id IS NULL;

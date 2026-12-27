-- What the desk keeps for one person until it is paid there. Not a sale: no money, no stock movement.
CREATE TABLE merch_holds (
  person_id uuid PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
  lines jsonb NOT NULL, -- [{ sku, qty }]
  until timestamptz NOT NULL, at timestamptz NOT NULL
);

/* Combos for the merch store: a few existing products sold together at one price, set up by an admin.
   Additive: an old backend ignores the table; with no row, or no active row, the store shows no combo section.
     items_json  JSON array of {id, qty}: product ids from site-config.js
     price       VND for the whole combo
     slots       NULL means no limit; sold counts every pending or paid order and goes back when an order expires or is cancelled
     active      only active combos are on sale; a new combo starts as a draft */
CREATE TABLE IF NOT EXISTS merch_combos (
  id text PRIMARY KEY,
  name text NOT NULL,
  blurb text NOT NULL DEFAULT '',
  image text,
  items_json text NOT NULL,
  price integer NOT NULL CHECK (price > 0),
  slots integer CHECK (slots IS NULL OR slots >= 0),
  sold integer NOT NULL DEFAULT 0 CHECK (sold >= 0),
  active boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

-- Documents and links on a registration or on one ledger row (design/LIFECYCLE_PLAN.md Q6, Q7, Q8), and the VAT flag.
-- An attachment is a stored file (storage_key) or an https link (url), never both. Removal is soft: the row stays with deleted_at / deleted_by.
CREATE TABLE registration_attachments (
  id text PRIMARY KEY,
  registration_code text NOT NULL REFERENCES registrations(code),
  adjustment_id text REFERENCES registration_adjustments(id),
  kind text NOT NULL CHECK (kind IN ('vat_document', 'vat_adjustment_record', 'refund_proof', 'other_document')),
  name text CHECK (name IS NULL OR length(name) <= 200),
  storage_key text,
  url text CHECK (url IS NULL OR length(url) <= 2000),
  content_type text,
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by text,
  CONSTRAINT registration_attachments_file_or_link CHECK ((storage_key IS NOT NULL) <> (url IS NOT NULL))
);
CREATE INDEX registration_attachments_code_idx ON registration_attachments (registration_code, created_at);
CREATE INDEX registration_attachments_adjustment_idx ON registration_attachments (adjustment_id) WHERE adjustment_id IS NOT NULL;

-- "VAT attached" means vat_document_at IS NOT NULL: set when a vat_document attachment is added to a paid registration.
ALTER TABLE registrations ADD COLUMN vat_document_at timestamptz, ADD COLUMN vat_document_by text;
-- Rows that already have a vat_document attachment cannot exist yet, so nothing to backfill.
CREATE INDEX registrations_vat_idx ON registrations (vat_document_at) WHERE vat_document_at IS NOT NULL;

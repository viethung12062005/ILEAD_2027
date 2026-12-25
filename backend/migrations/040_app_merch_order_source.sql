/* Read-only contract for the onsite app: website merch orders that are paid or still waiting for payment (expired ones are gone).
   items is the order's own line list (JSON text). Never add phone, payment reference, transfer content or token here. */
CREATE VIEW app_merch_order_source AS
SELECT code, name, lower(email) AS email, status = 'PAID' AS paid, items_json AS items, amount, created_at
FROM merch_orders
WHERE status <> 'EXPIRED';

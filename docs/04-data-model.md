# Data model (main entities)

Common columns: id (UUID), restaurant_id, outlet_id, created_at, updated_at, deleted_at. Money is integer paise. Time is UTC, shown in the outlet's zone.

| Area | Tables |
|---|---|
| Tenant | restaurants, outlets, settings, domains, plans, subscriptions, feature_flags |
| People | users, memberships(role), sessions, invitations, recovery_codes |
| Floor | floors, areas, tables, table_sessions, assistance_requests, qr_codes |
| Menu | categories, items, variants, modifier_groups, modifiers, combos, combo_lines, outlet_item_overrides |
| Stock | ingredients, recipes, recipe_lines, stock_movements, vendors, purchase_invoices, wastage |
| Orders | orders, order_rounds, order_lines, order_events, attachments |
| Kitchen | stations, kot, kot_lines, kitchen_links, print_jobs |
| Money | bills, bill_lines, payments, refunds, credit_debit_notes, cash_sessions, expenses |
| Delivery | delivery_zones, couriers, deliveries, delivery_proofs |
| Booking | slots, reservations, booking_deposits |
| CRM | customers, loyalty_ledger, coupons, redemptions, leads, carts, feedback |
| System | audit_log, notifications, announcements, backups, ai_jobs |

## Rules
- `order_lines` and `bill_lines` store a snapshot of name, price, tax rate and HSN/SAC. Later menu edits never change history.
- `stock_movements`, `loyalty_ledger` and `audit_log` are append-only; balances derive from them.
- One open `table_session` per table; it holds many rounds and one bill (more only after a split).
- Unique: (outlet_id, invoice_series, financial_year, invoice_number) and (restaurant_id, idempotency_key).

## Status flows
- Order: placed > accepted > preparing > ready > served or handed_over > completed. Side exits: rejected, cancelled.
- Bill: open > partially_paid > paid. Side exits: void, refunded.
- Reservation: requested > confirmed > seated > completed. Side exits: cancelled, no_show.

# Product Requirements Document

## 1. Summary
A cloud, mobile-first operating system for Indian restaurants: QR ordering, counter POS, kitchen display, GST billing, inventory, bookings, CRM and reports, for a flat subscription with no per-order commission.

## 2. Problem
- Orders are missed or misheard between floor and kitchen.
- Billing stops when the internet drops.
- Voids, discounts and reprints leak cash without a trace.
- Stock runs out or spoils because nobody tracks it.
- Owners cannot see the day's numbers when away.

## 3. Target users
Primary: single-outlet cafes, QSRs, dine-in restaurants, cloud kitchens and bakeries. Later: bars, food courts, chains.

| Persona | Needs |
|---|---|
| Owner | Sales, cash safety, setup without training |
| Manager | Approvals, stock, staff, day close |
| Cashier | Fast billing that works offline |
| Waiter | Table status, add rounds, alerts |
| Kitchen | Clear tickets, timers, one-tap ready |
| Diner | Order and pay without installing an app |
| Platform owner | Onboard, bill and support restaurants |

## 4. Goals and success metrics (targets to validate)
| Goal | Metric | Target |
|---|---|---|
| Quick activation | Signup to first live order | under 30 min |
| Fast ordering | Scan to order placed | median under 90 s |
| Kitchen speed | Order to kitchen screen | p95 under 2 s |
| Reliability | Offline bills lost or duplicated | 0 |
| Conversion | Trial to paid | 20% |
| Retention | Monthly logo churn | under 4% |

## 5. Positioning
RestroSense is the reference product. Differentiation is still open. Options: a vertical niche (cafes or cloud kitchens), regional language support, simpler setup, or assisted onboarding. Pick one before building marketing.

## 6. Scope
In scope: every feature in modules/M01-M18.
Out of scope for now: food aggregator sync (Swiggy/Zomato), payroll, accounting ledger, native iOS/Android apps, own payment gateway.

## 7. MVP (Phase 1)
Signup and staff login, menu setup, table QR ordering, live order board, KDS, counter POS with offline queue, cash/card/UPI recording, dynamic UPI QR, one payment gateway, GST invoice, receipt printing, manager PIN with audit, daily sales report, subscription plans and trial.

## 8. Core journeys
1. Setup: create outlet > add GSTIN and tables > import menu > print QR > test order.
2. Dine-in: scan > pick > send > accept > KDS > ready > serve > add rounds > one bill > pay > close table.
3. Counter: punch items > take payment > pickup number > KOT > handoff.
4. Offline: connection drops > bill locally > print > reconnect > sync once.
5. Day close: count cash > record expenses > reconcile > send end-of-day report.

## 9. Assumptions
India first; INR; GST; English with Hindi next; restaurants use their own Android phones, tablets or laptops; each restaurant owns its payment gateway account.

## 10. Risks
| Risk | Mitigation |
|---|---|
| Feature list too large for first release | Ship by phase; do not start Phase 2 until Phase 1 runs in a real outlet |
| Browser printing limits | Ship a small local print agent or Android wrapper |
| Offline sync conflicts | Append-only events, client-generated IDs, idempotent sync |
| GST errors | CA review of tax logic and invoice formats |
| AI cost and mistakes | Usage quotas, human approval before publishing |
| Copying the reference too closely | Own name, design, text and images; reuse only the general feature ideas |

## 11. Open decisions
- Product name and domain
- Niche and pricing
- Team size, budget and launch date
- First payment gateway
- Pilot restaurants (aim for 3 to 5)

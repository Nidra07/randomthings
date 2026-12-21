# M11: Loss control and cash

**Core phase:** 1 (PIN, audit), 2 (cash, expenses)

## Goal
Stop silent leakage and reconcile cash daily.

## Features
- [ ] M11-F01 Manager PIN, Voids, Cancellations and Discount/Reprint Audits
- [ ] M11-F02 Expenses, Petty Cash and Cash Drawer Reconciliation

## Main flows
- Sensitive action > reason > manager PIN > audit entry
- Open shift with float > sales, expenses, payouts > count > variance

## Business rules and edge cases
- Each approver has a personal PIN so logs name a person
- Audit log cannot be edited or deleted
- A variance above threshold alerts the owner

## Data
audit_log, cash_sessions, cash_movements, expenses

## API
/approvals, /audit, /cash-sessions, /expenses

## Acceptance criteria
- No void, discount or reprint path skips the PIN, including via API
- Expected cash equals float plus cash sales minus payouts and refunds

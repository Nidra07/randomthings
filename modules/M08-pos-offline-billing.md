# M08: Counter POS and offline billing

**Core phase:** 1 (split bills: 2)

## Goal
Fast billing that keeps working without internet.

## Features
- [ ] M08-F01 Offline POS and Reconnection Sync
- [ ] M08-F02 Split Bills and Card-terminal Processing
- [ ] M08-F03 Pay at Counter: Cash, Card and UPI
- [ ] M08-F04 Receipt Preview, Custom Receipt Branding and Reprints

## Main flows
- Punch items > discount (PIN) > take payment > print
- Split by item, amount or head count
- Reconnect > outbox uploads in order > conflicts listed for review

## Business rules and edge cases
- Menu, taxes, staff PIN hashes and tables are cached on the device
- Offline PIN checks are rate-limited locally and re-audited on sync
- Each device has its own invoice series
- Card terminal starts as manual entry of reference; direct integration depends on the vendor
- Warn before logout if unsynced bills exist
- Split totals must equal the original to the paisa

## Data
bills, bill_lines, payments, devices, outbox (client)

## API
/bills, /bills/{id}/split, /sync/batch, /sync/changes

## Acceptance criteria
- 50 bills made offline sync with zero duplicates, even after a reload
- Cashier always sees the pending sync count

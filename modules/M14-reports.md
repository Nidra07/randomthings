# M14: Reports

**Core phase:** 1 (daily), 2 (full), 3 (multi-outlet)

## Goal
Show owners what happened and what to do.

## Features
- [ ] M14-F01 Sales, Menu, Finance and Kitchen Reports
- [ ] M14-F02 Payment and Source Breakdowns, Date Filters and Data Exports
- [ ] M14-F03 End-of-day Reports and Multi-outlet Reporting

## Main flows
- Pick date range and outlet > view > export CSV, Excel or PDF
- Day close > summary sent to owner

## Business rules and edge cases
- Business day can end after midnight (configurable)
- Define gross, discount, tax, net and refund once and reuse
- Estimated profit needs recipe costs; label it as an estimate
- Reports respect role permissions

## Data
Reads orders, bills, payments, stock, expenses; add summary tables when slow

## API
/reports/{type}, /exports

## Acceptance criteria
- Report totals equal the sum of bills
- Offline bills appear on their original business day

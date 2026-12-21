# Testing

- Unit: pricing, tax, rounding, discounts, stock deduction, loyalty.
- Integration: order to KOT to bill to payment; webhook replay; tenant isolation.
- End to end (Playwright): the five journeys in the PRD.
- Offline: cut network mid-bill, reload, reconnect; expect no loss or duplicate.
- Concurrency: two users edit one table; last portion ordered twice.
- Devices: low-end Android, iPad, 58 mm and 80 mm printers.
- Load: dinner rush at twice the expected peak.

## Release gate
All money and tax tests pass, no open critical bugs, backup restore verified.

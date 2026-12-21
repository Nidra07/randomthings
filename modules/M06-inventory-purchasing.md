# M06: Inventory and purchasing

**Core phase:** 2

## Goal
Know what is in stock, what it costs and what is wasted.

## Features
- [ ] M06-F01 Ingredients, Raw Materials and Low-stock Alerts
- [ ] M06-F02 Stock Inward, Adjustments and Movement History
- [ ] M06-F03 Recipe-based Stock Deduction and Wastage Tracking
- [ ] M06-F04 Vendor Invoice Scanning and Vendor Price Tracking

## Main flows
- Add ingredients with units > map recipes
- Scan invoice > match lines > confirm > stock inward
- Record wastage with a reason

## Business rules and edge cases
- Unit conversion (kg, g, l, ml, piece) is explicit
- Deduct when the KOT is accepted; cancelled after cooking counts as wastage
- Negative stock is allowed with a warning so billing never blocks
- Scanned invoices need human confirmation
- Add expiry dates per batch, needed for clearance suggestions

## Data
ingredients, recipes, recipe_lines, stock_movements, vendors, purchase_invoices, wastage

## API
/ingredients, /recipes, /stock/movements, /vendors, /purchases/scan

## Acceptance criteria
- Stock equals the sum of movements
- Price rise from a vendor is visible in history

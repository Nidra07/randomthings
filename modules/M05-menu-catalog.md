# M05: Menu and catalogue

**Core phase:** 1 (import and scan: 2)

## Goal
A flexible menu that is fast to set up and keep current.

## Features
- [ ] M05-F01 Menu Categories and Dish Management
- [ ] M05-F02 Portions, Variants, Add-ons and Modifiers
- [ ] M05-F03 Combos and Bundle Management
- [ ] M05-F04 Variant Pricing and Stock
- [ ] M05-F05 Menu Photo Scan, Editable Draft and Approval
- [ ] M05-F06 CSV Import, CSV Export and Bulk Editing
- [ ] M05-F07 Draft, Available and Sold-out States
- [ ] M05-F08 Timed Sold-out and Restock
- [ ] M05-F09 Daily Stock Limits, Live Stock Deduction and Stock Restoration
- [ ] M05-F10 Quantity Limits and Preparation Times
- [ ] M05-F11 Product Sampling, Seasonal Items and Custom Quotes
- [ ] M05-F12 Dietary Labels, Allergens and FSSAI Display
- [ ] M05-F13 Default Menu Templates

## Main flows
- Create category > item > variants and modifiers > publish
- Upload photo > AI draft > edit > approve > publish
- CSV upload > validate > preview errors > apply

## Business rules and edge cases
- Scanned or imported items stay draft until approved
- Modifier groups have min and max selection
- Daily stock is reserved atomically on order and restored on cancel or rejection
- Sold-out items leave live menus within 5 s
- Custom quote items need staff price confirmation before billing
- Archive items instead of deleting

## Data
categories, items, variants, modifier_groups, modifiers, combos, combo_lines

## API
/categories, /items, /combos, /menu/import, /menu/export, /menu/scan

## Acceptance criteria
- The last portion cannot be sold twice
- A bad CSV row is reported with its line number and nothing is half-applied

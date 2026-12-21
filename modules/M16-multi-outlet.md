# M16: Multi-outlet

**Core phase:** 3 (schema from day 1)

## Goal
Run several branches from one login.

## Features
- [ ] M16-F01 Multi-outlet Management, Branch Switching and Shared Menus

## Main flows
- Add branch > copy or link menu > assign staff
- Switch outlet or view combined totals

## Business rules and edge cases
- Shared menu with per-outlet price and availability overrides
- Staff see only assigned outlets
- Stock, invoice series and cash are per outlet; outlets may have different GSTINs

## Data
outlets, memberships, outlet_item_overrides

## API
/outlets, /outlets/{id}/menu-overrides

## Acceptance criteria
- A branch manager cannot read another branch
- A shared menu edit keeps local overrides

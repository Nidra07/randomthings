# M03: Ordering and tables

**Core phase:** 1 (pre-orders: 2)

## Goal
One place for every order, from any source, through to completion.

## Features
- [ ] M03-F01 Dine-in, Takeaway and Delivery
- [ ] M03-F02 Pickup Numbers and Counter Confirmation
- [ ] M03-F03 Live Order Board and Order History
- [ ] M03-F04 Counter, Walk-in and Phone Order Entry
- [ ] M03-F05 Waiter Table View and Staff-entered Rounds
- [ ] M03-F06 Added Order Rounds and One Bill per Table
- [ ] M03-F07 Auto-accept and Manual Acceptance
- [ ] M03-F08 Floors, Areas, Tables and Seating Capacity
- [ ] M03-F09 Scheduled Orders and Pre-orders
- [ ] M03-F10 Line-item Preparation Notes
- [ ] M03-F11 Product Photos and Customer Order Attachments

## Main flows
- Order placed > accept (auto or manual) > KOT > ready > served
- Add a round to an open table; it prints as a new KOT on the same bill
- Scheduled order releases to the kitchen at due time minus prep time

## Business rules and edge cases
- Pickup numbers reset daily per outlet
- Rejection needs a reason shown to the diner
- Unaccepted orders re-alert after 60 s
- Attachments: images or PDF only, size-limited and scanned
- Table move and merge keep history
- Prices are calculated on the server

## Data
floors, areas, tables, table_sessions, orders, order_rounds, order_lines, order_events, attachments

## API
/orders, /orders/{id}/rounds, /tables

## Acceptance criteria
- Two waiters adding rounds at once lose nothing
- Every status change records who and when

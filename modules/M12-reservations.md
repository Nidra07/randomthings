# M12: Reservations and visit later

**Core phase:** 2

## Goal
Take bookings without overbooking.

## Features
- [ ] M12-F01 Visit Later and Table Reservations
- [ ] M12-F02 Capacity, Time Slots and Recurring Slots
- [ ] M12-F03 Manual and Automatic Booking Confirmation
- [ ] M12-F04 Seating, Cancellation and No-show Tracking
- [ ] M12-F05 Booking Deposits, Booking Pre-orders and Guest Booking Management

## Main flows
- Guest picks date, time and party size > confirm (auto or manual) > reminder > seated
- Guest changes or cancels via a secure link

## Business rules and edge cases
- Capacity check is atomic
- Deposit refund rule is shown before payment
- Deposits are adjusted on the final bill
- Mark no-show after a grace period
- Pre-orders reach the kitchen only when due

## Data
slots, reservations, booking_deposits

## API
/public/{slug}/reservations, /reservations, /slots

## Acceptance criteria
- A full slot cannot be booked
- A deposit appears correctly on the bill

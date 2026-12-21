# M04: Delivery and riders

**Core phase:** 3

## Goal
Run the restaurant's own delivery.

## Features
- [ ] M04-F01 Delivery Fees, Zones, Minimums and Free-delivery Thresholds
- [ ] M04-F02 Courier and Rider Management, Tracking and Proof of Delivery

## Main flows
- Address > zone check > fee and minimum applied
- Assign rider > picked up > out > delivered with OTP or photo
- Rider shares location from a web link during the trip

## Business rules and edge cases
- Outside all zones: block and offer takeaway
- Browser location tracking stops when the screen locks; say so in the rider UI or build an app later
- Delete location history after a set period
- Cash on delivery is reconciled per rider per day

## Data
delivery_zones, couriers, deliveries, delivery_proofs

## API
/delivery/zones, /riders, /deliveries/{id}/status, /deliveries/{id}/proof

## Acceptance criteria
- Fee matches zone rules in all boundary tests
- Delivery cannot close without proof or a manager override

# M02: Storefront and QR ordering

**Core phase:** 1 (custom domains: 3)

## Goal
A branded, app-free ordering page reached by link or QR.

## Features
- [ ] M02-F01 Branded Restaurant Storefront
- [ ] M02-F02 Custom Domains and White Labeling
- [ ] M02-F03 Public QR Menu and Table QR Ordering
- [ ] M02-F04 Branded QR Stands and Dedicated Pickup QR
- [ ] M02-F05 Menu Search, Category Filters and Dietary Filters
- [ ] M02-F06 GPS Guard
- [ ] M02-F07 Opening Hours, Order Pausing and Holiday Closures
- [ ] M02-F08 Table Assistance: Waiter, Water, Cutlery and Bill

## Main flows
- Scan table QR > menu > cart > name and phone > send > live status
- Scan pickup QR > order > pay or pay at counter > pickup number
- Tap assistance > staff alert > staff marks done

## Business rules and edge cases
- QR carries a signed table token that can be regenerated
- GPS Guard radius is 100 to 500 m; if location is denied or inaccurate, the order waits for staff approval (GPS can be faked, so it only reduces pranks)
- Closed or paused: menu is viewable, ordering disabled
- Rate-limit orders and assistance per device
- Custom domain needs DNS verification and automatic TLS

## Data
domains, settings, qr_codes, assistance_requests

## API
/public/{slug}/menu, /orders, /assist

## Acceptance criteria
- Menu loads under 2.5 s on 4G
- An order outside the radius is not auto-accepted

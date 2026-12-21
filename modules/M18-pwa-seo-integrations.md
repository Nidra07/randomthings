# M18: App, discovery and integrations

**Core phase:** 1 (PWA), 3 (directory)

## Goal
Make the product installable, resilient and findable.

## Features
- [ ] M18-F01 Installable App, Offline Menu and Live Updates
- [ ] M18-F02 Public Restaurant Directory, SEO and Sitemaps
- [ ] M18-F03 Seller Verification and Compliance Labels

## Main flows
- Install from browser > cached menu opens offline
- Restaurant opts in > verified > listed in directory

## Business rules and edge cases
- Offline menu shows a stale notice and does not send diner orders
- New app versions never reload during an open bill
- Listing is opt-in; verified badge only after checking documents
- Sitemaps exclude private pages

## Data
verifications, directory_listings

## API
/directory, /sitemap.xml, /verifications

## Acceptance criteria
- App is installable on Android
- Unverified sellers carry no badge

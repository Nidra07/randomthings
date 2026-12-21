# M07: Kitchen, KDS and printing

**Core phase:** 1

## Goal
Get every ticket to the right station and track it.

## Features
- [ ] M07-F01 Kitchen Order Tickets (KOT) and Kitchen Display (KDS)
- [ ] M07-F02 Station Routing and Multi-screen Kitchen Sync
- [ ] M07-F03 Kitchen Chimes, Voice Announcements, Timers and ETA
- [ ] M07-F04 Prepare, Ready, Serve and Handoff
- [ ] M07-F05 Browser Printing, Thermal Printing and Automatic KOT Printing
- [ ] M07-F06 Bluetooth, USB and Wi-Fi Printer Support
- [ ] M07-F07 Expiring Kitchen Links and Link Revocation

## Main flows
- KOT splits by station > chime > preparing > ready > waiter alerted > served
- Setup: add printer > test print > map to station

## Business rules and edge cases
- Sound needs one tap to enable (browser autoplay rule)
- Timer turns amber then red against item prep time
- Status syncs across screens in under 2 s
- Failed print jobs retry and alert; reprints are marked DUPLICATE and audited
- Voided lines show struck through on the KDS
- Silent auto-print and most direct printer access need the local print agent

## Data
stations, kot, kot_lines, kitchen_links, print_jobs

## API
/kot, /stations, /kitchen-links, /printers

## Acceptance criteria
- No ticket is lost after a KDS reconnect
- A revoked link stops working immediately

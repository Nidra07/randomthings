# M09: Payments and refunds

**Core phase:** 1 (one gateway, UPI QR), 2 (rest)

## Goal
Collect money to the restaurant's own account and confirm it reliably.

## Features
- [ ] M09-F01 Dynamic UPI QR and Payment Links
- [ ] M09-F02 Razorpay, Paytm, Cashfree, PhonePe, Google Pay/UPI and Stripe
- [ ] M09-F03 Merchant Account Setup and Server-verified Payment Confirmation
- [ ] M09-F04 Advance Payments, Payment History and Refunds

## Main flows
- Connect gateway keys > test payment > go live
- Create payment > diner pays > signed webhook > bill marked paid
- Refund (PIN) > gateway > status updated

## Business rules and edge cases
- Never trust the client's success message
- Webhooks are idempotent; poll if one is late
- A plain UPI intent QR has no automatic confirmation; only gateway payments are auto-verified
- Refunds cannot exceed the amount captured
- Put all gateways behind one adapter interface
- Check each gateway's current India availability and terms before building

## Data
payment_accounts, payments, refunds, webhook_events

## API
/payments, /refunds, /webhooks/{gateway}

## Acceptance criteria
- A replayed webhook changes nothing
- A forged signature is rejected

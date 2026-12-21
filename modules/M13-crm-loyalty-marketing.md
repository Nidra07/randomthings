# M13: CRM, loyalty and marketing

**Core phase:** 2

## Goal
Bring diners back.

## Features
- [ ] M13-F01 Customer Directory, Spend History and Customer Tiers
- [ ] M13-F02 Loyalty Codes, Points, Rewards and Redemption
- [ ] M13-F03 Coupon Rules, Offer Codes and Scheduled Promo Banners
- [ ] M13-F04 Sales Leads, Follow-ups and Abandoned-cart Tracking
- [ ] M13-F05 Ratings, Dining Feedback and Resolution Logs
- [ ] M13-F06 Google Reviews and WhatsApp CRM

## Main flows
- Phone captured on order > profile > points earned on paid bill
- Apply coupon or redeem points with OTP
- Feedback > low rating alerts manager > resolution logged

## Business rules and edge cases
- Marketing needs explicit consent with easy opt-out
- Refunds reverse points
- Coupon rules: validity, minimum, usage caps, stacking
- Offer the Google review link to everyone, not only happy diners
- WhatsApp uses the official Business API and approved templates

## Data
customers, loyalty_ledger, coupons, redemptions, leads, carts, feedback, campaigns

## API
/customers, /loyalty, /coupons, /leads, /feedback

## Acceptance criteria
- A coupon cannot exceed its caps under concurrent use
- Opted-out customers receive no campaigns

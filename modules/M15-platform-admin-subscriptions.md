# M15: Platform admin and subscriptions

**Core phase:** 1 (basic), 2

## Goal
Operate the software business.

## Features
- [ ] M15-F01 Platform Restaurant List, Details and Menu Management
- [ ] M15-F02 Plans, Feature Controls, Subscription Billing and Renewals
- [ ] M15-F03 Platform Announcements and Expenses
- [ ] M15-F04 Custom Integrations, Training, Priority Support and Uptime SLA

## Main flows
- Review signup > activate > assign plan
- Renewal reminder > payment > invoice; failure leads to grace then read-only

## Business rules and edge cases
- Feature flags are enforced on the server
- Platform staff access to tenant data is logged and time-limited
- Training, support and SLA are service commitments tied to plans; define response times before selling them

## Data
plans, subscriptions, feature_flags, announcements, platform_expenses, tickets

## API
/platform/*, /billing

## Acceptance criteria
- A gated feature is blocked by API as well as UI
- Every platform edit to a tenant menu is audited

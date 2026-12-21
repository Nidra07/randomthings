# M01: Onboarding, sign-in and staff

**Core phase:** 1

## Goal
Get a restaurant live quickly and give each person the right access.

## Features
- [ ] M01-F01 Restaurant Onboarding, Activation and Suspension
- [ ] M01-F02 Restaurant Owner, Manager, Waiter, Cashier, Kitchen and Platform Owner Roles
- [ ] M01-F03 Role Dashboards, Permissions, Staff Status and Session Revocation
- [ ] M01-F04 Owner and Staff Invitations, Password Change and Reset
- [ ] M01-F05 Passwordless OTP, Two-step Sign-in and Recovery Codes
- [ ] M01-F06 Restaurant Settings, Scoped Data Deletion and Backups

## Main flows
- Signup > OTP > outlet details > GSTIN (optional) > tables > menu > trial starts
- Owner invites by phone or email; invitee accepts and signs in
- Lost second factor: use a one-time recovery code

## Business rules and edge cases
- Invites expire in 72 hours
- Disabling staff revokes all sessions at once
- The last owner cannot be removed
- Deletion is scoped (orders, customers, menu), needs OTP and offers export first; legally required records are kept
- Suspended outlets cannot take new orders; owner can still sign in and export

## Data
restaurants, outlets, users, memberships, sessions, invitations, recovery_codes, settings, backups

## API
/auth/*, /onboarding, /staff, /invitations, /sessions, /settings

## Acceptance criteria
- A new owner reaches a test order without help
- A revoked session fails on its next request

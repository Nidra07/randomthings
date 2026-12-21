# M17: AI features

**Core phase:** 2 (menu and invoice scan), 3 (rest)

## Goal
Cut manual work and raise order value.

## Features
- [ ] M17-F01 AI Menu Assistant, Voice Search and Voice Billing
- [ ] M17-F02 AI Dish Photos, Recipes, Upselling and Stock-clearance Suggestions

## Main flows
- Diner asks in Hindi or English > suggestions from the live menu only
- Cashier speaks items > draft lines > confirm > KOT
- Expiring stock > suggested combo > owner approves > banner

## Business rules and edge cases
- AI never publishes, bills or changes price without human confirmation
- Allergen answers come only from stored data, with a prompt to confirm with staff
- Generated dish photos are labelled illustrative
- Upsell starts rule-based (frequently bought together)
- Per-plan quotas, cost logging and manual fallback
- Voice needs internet; test with noisy Hinglish audio

## Data
ai_jobs, ai_usage, suggestions

## API
/ai/assist, /ai/voice-bill, /ai/photos, /ai/suggestions

## Acceptance criteria
- Unknown dishes are flagged, not guessed
- Turning AI off leaves ordering and billing fully usable

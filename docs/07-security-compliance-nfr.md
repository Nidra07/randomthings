# Security, compliance and non-functional requirements

## Security
- OTP rate limits and expiry; 2-step sign-in for owners; hashed recovery codes and PINs.
- PIN lockout after 5 wrong tries.
- Tenant isolation tests on every endpoint.
- Never store card numbers or CVV; gateways handle card data.
- Gateway secrets encrypted at rest; webhooks signature-checked.
- Immutable audit log for money, price, permission and deletion actions.

## Privacy and legal (confirm with a lawyer or CA)
- Customer consent for marketing messages; opt-out honoured (DPDP Act).
- Data export and scoped deletion; tax records kept for the legal period.
- GST invoice format, rates, composition scheme and note rules reviewed by a CA.
- FSSAI licence number and allergen display.
- WhatsApp messages only through an approved Business API with approved templates.
- Privacy policy, terms and refund policy pages.

## Non-functional
| Area | Target |
|---|---|
| Availability | 99.9% monthly (promise an SLA only once measured) |
| API latency | p95 under 400 ms |
| Menu load on 4G | under 2.5 s |
| Scale | 1,000 outlets, 50 orders/s platform-wide |
| Backups | Daily plus point-in-time; restore tested monthly |
| Recovery | RPO 15 min, RTO 4 h |
| Accessibility | WCAG 2.1 AA on diner screens |

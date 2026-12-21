# Roles and permissions

Y = allowed, P = needs manager PIN, - = denied. Owners can override the defaults per staff member, except Platform rights.

| Action | Owner | Manager | Cashier | Waiter | Kitchen |
|---|---|---|---|---|---|
| Create or edit order | Y | Y | Y | Y | - |
| Accept or reject order | Y | Y | Y | - | - |
| Change kitchen status | Y | Y | - | Serve only | Y |
| Take payment | Y | Y | Y | - | - |
| Void, cancel, discount, reprint | Y | Y | P | P | - |
| Refund | Y | Y | P | - | - |
| Edit menu and price | Y | Y | - | - | - |
| Mark sold out | Y | Y | Y | - | Y |
| Stock and purchases | Y | Y | - | - | - |
| Reports | Y | Y | Own shift | - | - |
| Staff management | Y | Non-owner staff | - | - | - |
| Subscription and data deletion | Y | - | - | - | - |

Platform owner: onboard, activate, suspend, manage plans, announcements and default menu templates. Support access to a restaurant is time-limited and logged.

Kitchen link: an expiring, revocable URL that shows one station's tickets and allows status changes only. It exposes no prices or customer data.

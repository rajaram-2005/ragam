# Private WhatsApp contact for payment discussions

The owner chose to replace the manual UPI payment flow with a **Contact on WhatsApp** button. Model pricing, credit-policy configuration, private usage drafts and provider-cost visibility remain in place. The token-based statements remain non-payable drafts.

This is **contact only**, not WhatsApp Pay integration or a payment gateway. Ragam does not send a message automatically, open a chat on page load, collect money, verify receipt, settle invoices, issue refunds or credit balances. A phone number's ownership and availability on WhatsApp are not verified by the application.

## Customer and owner experience

Open the Core-backed **Provider Connection Center → Cloud billing setup and your draft statement**. Signed-in customers see the contact button only when the owner enables sharing. Clicking it explicitly opens WhatsApp in a new tab with no prefilled message, account ID, usage, amount or payment details. Links use the fixed `https://wa.me/` origin, international digits only, no query/fragment, and `noopener noreferrer`/no-referrer protections. No external SDK or messaging API is loaded.

The owner has a private contact-settings form with an international number (including country code) and an explicit sharing checkbox. The number is stored in private Core runtime data, never in source, fixtures, documentation, public assets or default configuration. Enabling sharing necessarily discloses the link's number to signed-in customers. While disabled, ordinary accounts receive no phone or link; the interactive owner can still edit the saved number.

## API

| Method | Native path | Permission |
|---|---|---|
| GET | `/api/billing/contact` | Signed-in session or `usage.read` bearer; phone editor field is interactive-owner only |
| PUT | `/api/billing/contact` | Interactive owner only; never a universal bearer |

Both routes have canonical `/api/v1/billing/contact` and compatibility `/api/aetheris/v1/billing/contact` aliases, generated OpenAPI/SDK entries and shared scope policy. Mutations require JSON and `x-aetheris-request: 1`.

PUT fields: `expectedRevision` (current integer revision), `enabled` (boolean), `phone` (8–15 international digits, optionally prefixed by `+`). An empty phone is permitted only when disabled, to clear it. Do not supply URLs, messages, punctuation, extensions or interior spaces. Stale saves return 409. GET returns `href: null` when disabled and always reports `automaticPayments: false` and `paymentVerification: false`.

Owner changes are audited by revision/enabled status only. Numbers and contact URLs are not copied into audit details.

## Private operator import

The owner UI is the preferred setup method. For an operator-controlled Core host, the import utility reads the number from standard input, not source code or command arguments:

```sh
node scripts/payments/import-whatsapp-contact.mjs \
  --data-dir /private/persistent/core-data --enable < /private/contact-number.txt
```

The input file must be kept outside Git and contain only the international number. Omit `--enable` to configure without sharing. Use the same private directory as `AETHERIS_ONLINE_DATA_DIR`. The tool prints only operational flags; it sends no message, makes no external request, creates no account and performs no deployment.

Settings live in the mode-0600 `billing.sqlite` alongside existing pricing and usage observations. Preserve private persistent storage and backups. A workspace-local import is not a production deployment; configure the number separately on the actual hosted installation. Fresh checkouts and CI start disabled with no number. The standalone hosted-BYOK application remains separate from this Core-backed panel.

## Removal of the previous payment flow

The QR display, QR upload, payment-reference claim submission, claim review screens, old manual UPI APIs, `billing.claim` scope, and QR import utility are removed from the active application and generated contracts. Authenticated old URLs return not-found/method-not-allowed errors, and bearer access fails closed. No compatibility route re-enables them.

For installations that used the old version, startup disables the previous QR-sharing flag once without deleting the stored QR, customer claims or owner reviews. This preserves historical private records and backups but does not expose them through the application. There is no destructive reset or bulk history deletion. The new contact settings do not reuse an old UPI ID or infer a phone number from the old image.

## Validation boundary

Tests use reserved example numbers only. They cover strict number/URL validation, explicit link-only UI, absence of prefilled data, signed-in access, owner-only configuration, scope denial, native/versioned/compatibility routing, optimistic revisions, disabled-number privacy, private persistence, safe retirement of QR sharing, removal of payment endpoints and preservation of pricing/drafts. They do not establish ownership of a real number, WhatsApp availability, payment receipt or live-provider qualification.

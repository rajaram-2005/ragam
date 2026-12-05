# Private manual UPI payments

The owner selected **manual QR-based UPI payments**, replacing the proposed Cashfree gateway path. No Cashfree integration, merchant account, automatic collection or bank verification is enabled by this feature. The owner's actual QR, UPI address and telephone number must never be committed to source, tests, fixtures, public assets or CI artifacts.

## What customers see

In the **Core-backed Provider Connection Center → Cloud billing setup and your draft statement**, the manual UPI panel shows an owner-configured QR only to authenticated accounts when sharing is enabled. The QR is served by a private, no-store PNG endpoint, not a public asset URL or third-party image host.

Customers must verify the actual recipient in their banking app and pay only an amount separately agreed with the owner. The token-only billing draft remains **non-payable** and is not converted into a payment demand. The application does not initiate a transfer or open a payment app automatically.

After making a transfer outside Ragam, a customer may enter the amount and bank transaction reference. This creates a **claim**, never proof of payment. There is no screenshot-upload success path, payment redirect callback, automatic balance credit, invoice settlement or model-access grant.

## Status and review

- `pending_owner_review`: the customer asserts that a payment was made. It is **not confirmed**.
- `owner_confirmed`: an interactive owner attests that the matching amount and reference were independently checked in the receiving bank account. This is **manual attestation, not gateway/bank API verification**.
- `owner_rejected`: the owner rejects the claim. No refund is issued by the application.

To confirm, the owner must separately enter the amount received and reference shown by the bank, and explicitly check the bank-receipt checkbox. A screenshot or customer message alone is not sufficient. Reviewed claims are terminal; stale/concurrent review attempts fail with 409. Incorrect reviews or disputes need out-of-band bank reconciliation; there is no administrative rewrite that silently changes the record.

Payment references are globally unique within the installation, case-normalized, and cannot be reused across accounts or for another amount. Identical retries by the same account return the same claim. Each account can have at most ten pending claims, with additional HTTP throttling. References can be fraudulent or mistaken: reference uniqueness is only duplicate protection, never a bank-verification guarantee.

The amount is a customer assertion, **not a client-controlled invoice adjustment**. No draft, debt, prepaid balance, credit limit or model entitlement changes when a claim is submitted or reviewed.

## Private configuration

The interactive owner can upload a PNG and configure a recipient display name in the manual UPI panel. Enabling sharing is explicit. Uploads are bounded to 512 KiB, 64–4096 pixels per dimension and 12 megapixels; SVG, HTML, external URLs and incomplete PNG structures are refused. Image checks do not establish that an image contains a valid UPI QR, that the named recipient owns the destination, or that a payment app will accept it. The app tells customers to verify these details themselves.

A configuration revision binds new claims to the instructions the customer saw. Claims retain the recipient display name, revision and QR SHA-256 digest; replacing the QR does not rewrite older claims. Disabling sharing stops QR retrieval and new claims but retains the review queue.

For operator-controlled import on the **target Core host**, use a private file outside Git:

```sh
node scripts/payments/import-manual-upi.mjs \
  --data-dir /private/persistent/core-data \
  --qr-file /private/payment-qr.png \
  --enable
```

Point `AETHERIS_ONLINE_DATA_DIR` at that same Core data directory. `--recipient-name` is optional; otherwise a generic display label is used and the QR/banking app supplies the recipient the customer must verify. Omit `--enable` to stage the QR without sharing it. Replacing an existing imported QR requires explicit `--replace`. The import prints only operational flags, not QR bytes, payee details or a UPI address. It creates no account, starts no server and performs no payment transaction or deployment.

The QR, settings and claims live in the existing mode-0600 `billing.sqlite`, inside private runtime data. Include it in consistent private backups and persistent volumes, never in Git. A sandbox-local import is **not deployment configuration**: separately import/upload the QR on the actual hosted installation. Fresh checkouts/CI have no recipient and start disabled. The standalone hosted-BYOK app does not gain this Core-backed panel automatically.

## API and authorization

All routes have the same native, `/api/v1/...` and `/api/aetheris/v1/...` mappings, manifest-backed scope checks and generated OpenAPI/SDK entries.

| Method | Native path | Permission |
|---|---|---|
| GET | `/api/billing/manual-upi` | Authenticated session or `usage.read` bearer |
| PUT | `/api/billing/manual-upi` | Interactive owner only |
| GET | `/api/billing/manual-upi/qr` | Authenticated session or `usage.read` bearer; enabled instructions required |
| GET | `/api/billing/manual-upi/claims` | Own claims; interactive owner sees all accounts for review |
| POST | `/api/billing/manual-upi/claims` | Own account session or `billing.claim` bearer |
| POST | `/api/billing/manual-upi/claims/{claimId}/review` | Interactive owner only, never universal bearer |

Mutations require JSON and `x-aetheris-request: 1`. Client-supplied account IDs and status/approval fields cannot override session ownership or review controls. The list is paginated at 50 claims with an exclusive `before` cursor. Owner-backed developer keys still see only their own account's claims, not the installation queue.

Configuration fields: `expectedRevision`, `enabled`, `recipientName`, optional `qrBase64` (omit to retain the QR). Claim fields: `expectedRevision` (instruction revision), `amountPaise` (integer 1–100000000), `reference` (8–40 letters/digits). Review fields: `expectedRevision` (claim revision) and `decision` (`confirm` or `reject`); confirmation additionally requires `bankReceiptChecked: true`, matching `verifiedAmountPaise` and matching `verifiedReference`.

Instruction and review actions are audited by IDs/status/revision only. Audit details do not include QR bytes, recipient names or transaction references. Those private details are returned only through authenticated payment routes and stored inside the private billing database.

## Evidence boundary

Tests use a synthetic blank PNG and synthetic references, not any person's QR or bank data. They cover upload bounds, private retrieval, account isolation, exact INR arithmetic, duplicate references, pending limits, revision/conflict controls, bank-attestation requirements, immutable review outcomes, restart durability, owner-only administration, bearer denial and native/versioned/compatibility routing.

This is manual reconciliation software, not a regulated payment gateway or bank integration. No real transfer, account ownership, refund, tax invoice, automatic payment confirmation or production payment qualification is established by these tests.

# Cloud provider configuration and INR postpaid billing setup

> Optional [WhatsApp contact](payment-contact.md) lets signed-in customers discuss payment directly with the owner. The former QR/claim/review flow is removed. Contact does not turn token drafts into payable invoices or enable payment collection or verification.

## Selected scope

- Customer currency: **INR**.
- Customer billing model: **postpaid**.
- Payment processor: **not selected**; setup only.

The draft-rating implementation cannot create a payable invoice, initiate/automatically confirm a transfer, charge a card, enable gateway checkout, enforce credit limits, calculate GST/tax, or automatically convert provider currencies. A configured credit limit is a **draft policy**, not a provider-spending safeguard. Existing provider-account billing continues independently. Do not offer a commercial paid service based on these drafts alone.

## Configure real model access

1. Run the Core-backed application in explicit hosted mode (`AETHERIS_MODE=hosted npm run core`) on a machine with access to the vendor API. Strict local mode intentionally does not permit cloud egress.
2. Sign in as the installation owner and open **Provider Connection Center**. Use the existing encrypted-vault credential form or a supported authorization flow. Do not paste credentials into source files, API examples, billing forms, logs or chat.
3. Save the exact provider endpoint/account configuration and run its non-inference checks. Select an exact model returned by that connection. Saving a credential or discovering models does not prove inference works.
4. For Chat, explicitly approve **Verify text inference** if you want a potentially billable minimal live test. Media generation must be deliberately authorized in its own product area. No bulk live test, automatic fallback, or automatic model download is introduced here.
5. Open **Cloud billing setup and your draft statement** in the connection center. Owners can price exact saved connection/model pairs; members can see only their own draft statement. Existing per-request provider consent and API scopes still apply. A price is not a new API credential or a model entitlement.

Cloud credentials are installation-wide and owner-managed, as before. Billing configuration does not create provider accounts, vendor keys, quota, free credits or account entitlements. The standalone `VITE_HOSTED_BYOK=true` deployment is a separate application; this panel and durable billing store belong to the Core-backed Web application, not a new Supabase/Vercel payment service.

## Pricing and usage semantics

Customer selling prices are explicit **integer paise per million input/output tokens**. There are no built-in vendor price guesses or margins. Zero is an explicit owner-entered price; an absent price is **unrated**, not free.

A rate revision is captured before a Chat request awaits its provider. Observed input/output token counts are taken from the wire's response, never estimated from prompt/output characters. Each event stores the rate snapshot, so editing/deleting a rate never reprices historical usage. Missing or invalid token counts remain unknown. Integer/BigInt arithmetic preserves fractional paise across events; the aggregate draft is rounded upward to a whole paise only for presentation. `totalMicroPaise` and `totalPaise` are decimal strings to avoid JSON number overflow.

This is a **basic token-only draft**. It does not rate cache discounts, reasoning surcharges, searches, tools, media, failed/aborted requests without a completed wire response, or provider minimum charges. Observed completed wire responses are captured before application response/policy validation; a later-rejected response may therefore appear in the non-payable draft. These are reconciliation observations, not proof of delivery, an invoice, or customer debt. Verification events are marked `operator_verification` and excluded from customer draft totals, while available provider cost estimates are retained separately.

The provider-cost view accepts explicit `usage.costUsd` measurements exposed by a wire, plus the documented USD `usage.cost` field specifically for OpenRouter. It labels these **provider-reported estimates**, not settled invoices. Most providers do not supply a cost in inference responses: those events show **unknown cost**. For other vendors, no currency is inferred from an ambiguous `cost` field; no USD estimate is added to an INR draft. The existing connection center also retains provider-account usage/limit metadata where its adapter supports it. Complete vendor invoices, other currencies, refunds and exchange rates require later reconciliation/integration.

## API

The native routes below also have canonical `/api/v1/billing/...` and compatibility `/api/aetheris/v1/billing/...` aliases, generated OpenAPI/SDK entries and shared authorization policy.

| Method | Native path | Permission |
|---|---|---|
| GET | `/api/billing/config` | Interactive owner only |
| PUT | `/api/billing/config` | Interactive owner only; JSON and mutation header required |
| GET | `/api/billing/statement?period=2026-12&before=123` | Own account only; session or `usage.read` key |
| GET | `/api/billing/provider-costs?period=2026-12` | Interactive owner only |

A universal bearer never grants billing administration. The caller cannot choose a different account through query parameters. `period` is a UTC month (`2000-01` through `2099-12`), defaulting to the current month. Statements return at most 100 events with an exclusive `nextCursor`; totals cover **all** observed events in the month, not just the page or the audit meter's newest 500 entries.

Read config, then replace its complete `rates` and `customers` arrays using the returned `revision` as `expectedRevision`:

```json
{
  "expectedRevision": 0,
  "rates": [],
  "customers": []
}
```

Each rate contains `provider` (exact saved connection ID), `model` (exact discovered model ID), `inputPaisePerMillion`, and `outputPaisePerMillion`. Each customer policy contains an existing installation `accountId` and `creditLimitPaise`. Use the UI to avoid guessing connection/model IDs. Integer prices/limits are bounded to 0–100000000; at most 200 rates and 1000 customer policies are supported. A stale revision returns 409. Client attempts to enable payments or select a processor cannot change the fixed setup-only flags.

There is no public usage-ingestion, balance-adjustment, gateway-payment, invoice-finalization or webhook endpoint. Authenticated contact settings are documented separately; contact never settles this draft. Clients cannot submit their own token counts or draft charges.

## Durability and security

`billing.sqlite` is stored beside the existing account/vault data in `AETHERIS_ONLINE_DATA_DIR`, with mode 0600 and SQLite WAL durability. Preserve it with the same consistent backup/restore and persistent-volume discipline as the rest of Core data. This is a single-installation persistent-disk implementation, not a serverless/shared external billing database. Losing the database loses draft evidence; it is not reconstructed from the bounded usage meter.

Events have unique server-created IDs; identical record retries are idempotent and conflicting payloads cannot overwrite old observations. Event payloads contain finite usage fields and exact connection/model IDs only, never prompts, generated text, arbitrary provider responses or secrets. Owner settings writes are audited. There is no retroactive backfill from historical character-based usage.

Before enabling real collections later, select a processor and establish verified payment webhooks, tax/legal terms, customer consent, enforceable credit reservations and concurrent-request limits, complete modality/failure/retry reconciliation, immutable issued invoices, refunds/disputes and production operational qualification. None is represented as complete by this setup.

## Tests

`services/core/test/billing.test.mjs` covers setup-only flags, finite prices, optimistic revisions, exact arithmetic, immutable snapshots, idempotence/conflicts, unknown usage, verification exclusion, private persistence, pagination beyond 500 events, period/account isolation, provider-cost separation, owner/scope authorization across namespaces, and the real Chat/provider route against a deterministic loopback fixture. Web SSR tests cover owner controls, member restrictions and precise large INR presentation. Fixtures are not live-vendor or payment qualification.

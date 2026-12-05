# PR #62 failure reconciliation

The failing revision was `aa04aa020f63cf55fe486d1bd1656c3cb1970dcf` on PR #62. The session integration PR #63 already contained broader contracts and local-runtime changes; its earlier green checks do not certify a later revision of #62.

## 1. Documentation failure — reproduced and corrected

Running #62's own documentation suite from an isolated archive reproduced two failures:

- The architecture component header claimed **52,791** Core source lines; the source tree contained **52,847**.
- The README component table repeated **52,791**, producing the second independent assertion failure.

That archive's documentation result was **50 pass, 2 fail**. These assertions also explain why the Core and measured release workflows failed: both execute the documentation assertions inside the full Core suite. They were not evidence of an inference-engine failure.

The integration keeps filesystem-derived counts for its actual, larger source tree rather than copying #62's stale totals. `scripts/api/sync-inventory.mjs` now refreshes module rows, the module sum, component source/test line headers, and README source/test line columns. It does **not** invent or modify measured test-case totals. Missing/removed module descriptions require explicit review.

```sh
node scripts/api/sync-inventory.mjs --write
node scripts/api/sync-inventory.mjs --check
```

`npm run api:generate` refreshes generated API artifacts and line inventories; `npm run api:check` checks both without writing. CI and the independent documentation assertions enforce consistency.

## 2. Authorization regression — reproduced and corrected

The newer #62 revision bypassed `apiKeyScopesFor()` for every path beginning `/api/v1/`. Replaying that edit on the integration tree reproduced two authorization regression failures: unsupported methods returned a dispatcher 405 and unknown suffixes returned a dispatcher 404 instead of being rejected at the shared fail-closed scope boundary.

The integration deliberately rejects that bypass. Both canonical and compatibility paths resolve through the same manifest-backed policy. Regression coverage now checks unknown operations, extra path suffixes, unsupported methods and owner-only key metadata with both empty-scope and universal bearers in both namespaces. The fix does not relax scope assertions to make tests green.

## 3. Release consistency — reverified

After reconciliation:

- Documentation: **52/52 pass**.
- API version/security/contract suites: **24/24 pass**.
- Documentation plus release consistency: **67/67 pass**.
- Generated artifacts and line inventories: current.

Full-suite and exact-head CI results are recorded on PR #63 after execution. This report records focused reproduction and resolution, not a claim that earlier green checks automatically apply to a new head.

## Evidence boundaries retained

Skipped production gates, untested live-provider credentials/inference, missing optional legacy-artifact fixtures, signing/notarization and unqualified hardware are not silently relabelled PASS. They remain separate from the reproduced software failures above. No provider request, production deployment or new qualification evidence is fabricated to close a check.

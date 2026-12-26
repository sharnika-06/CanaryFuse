# Frozen demo path

This is the complete component boundary for the demo. A component not listed
below is not part of the demo path.

## In-scope components

1. **Dashboard** (`dashboard/`): presents the demo and invokes the configured
   wallet and Guard actions.
2. **Wallet** (`contracts/bot_wallet/`): requires an owner-authorized,
   registered payment, checks Guard and the rulebook router, then transfers the
   configured token only when both checks allow it.
3. **Guard** (`contracts/guard/`): enforces fleet, per-bot, recipient and pause
   limits on the payment path.
4. **Rulebook router and policy** (`contracts/rulebook/`): resolves the
   configured policy and checks its executable hash before asking it to decide.
   The test policy fixture `TestPolicy` is a capped allow policy; the
   unsafe, allow-all `ChangedPolicy` fixture is only used to check
   executable-change rejection. Neither fixture is a production policy.
5. **Upgrade Manager** (`contracts/upgrade_manager/`): is included as the
   demo's fail-closed upgrade boundary. Promotion and rollback are disabled;
   the dashboard's unauthorized upgrade attempt is expected to be rejected.
6. **Antibody vectors** (`antibodies/`) and their contract test harness:
   replay the payment cases and the unauthorized upgrade attempt. The
   deliberately vulnerable `PerPaymentVulnerableGuard` negative control is
   test-only and proves the split-payment vector detects per-payment-only
   enforcement; it is not an enabled policy or demo contract.

## Conditional promotion-only components

`contracts/policy_observer/` and its reverting sandbox are not on the current
demo path. The manager's promotion operations remain disabled, and observer or
sandbox results are not accepted as promotion evidence. Include these
components in a future promotion path only after promotion actually consumes
their verified results atomically.

## Explicitly out of scope

All `shadow/*.js` tools and fixtures are **experimental, not connected to
promotion**. This includes live/advisory policy observation, request adapters,
signing and verification, ledger provenance and scans, event collection,
coverage audits, testnet smoke checks, helpers, and their tests. They are not
part of the current demo flow and must not be extended as part of this scope
freeze. Their detailed limitations remain documented in [shadow/README.md](../shadow/README.md).

This boundary does not claim a production-ready promotion system or live shadow
coverage. The demo exercises contract behavior and test vectors; the optional
testnet dashboard integration is not evidence that the full promotion path has
been deployed or verified.

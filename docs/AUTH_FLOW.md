# Bot Wallet Authorization Flow

## Trust boundary

The wallet is initialized once with its owner, Guard contract, and one token contract address. The token address is immutable after initialization. The workspace pins Soroban SDK 22.0.7 and uses its SEP-41 `TokenClient` interface, so a testnet deployment can configure the Stellar Asset Contract (SAC) for native XLM or USDC. No token address is hard-coded into the contract.

The owner authorizes calls to `send_payment`; the wallet contract authorizes its own downstream calls only after that owner check. A direct token call that tries to spend from the wallet cannot use the owner's signature to bypass the Guard.

## Payment sequence

1. The caller invokes `send_payment(recipient, amount)`. The wallet rejects non-positive amounts and requires authorization from its stored owner.
2. The wallet creates an `authorize_as_current_contract` entry for exactly `Guard.check_and_record(wallet_address, recipient, amount)`, then immediately invokes that Guard method. This scoped contract authorization satisfies the Guard's `wallet_address.require_auth()` check.
3. If Guard returns `false` for a per-bot cap breach, the wallet returns `false` and does not call the token contract. The Guard's explicit denial decision, pause, and event can persist. If Guard returns an error, the wallet returns `InvalidPayment`; Soroban rolls back the failed invocation.
4. Only when Guard returns `true`, the wallet creates an authorization entry for exactly `token.transfer(wallet_address, recipient, amount)`, then immediately invokes the configured SEP-41 token contract. No allowance is created or left behind.
5. A token transfer failure returns `InvalidPayment`. Since it fails the Soroban invocation, the preceding Guard accounting is rolled back with the payment.

The two `authorize_as_current_contract` entries are deliberately separate and immediately precede their respective contract calls. Each authorizes only the expected contract, function, and arguments; the token authorization is not created until after Guard approval.

## Why `__check_auth` rejects

`__check_auth` returns `Unauthorized` for all externally supplied wallet-account authorization contexts. The payment path does not rely on an owner signature being accepted as a wallet-account signature: the owner signs the ordinary `send_payment` authorization, while the wallet's own downstream authorization is scoped to the Guard and token calls described above.

This keeps a direct `token.transfer(from = wallet, ...)` from being authorized by an owner-signed custom-account action. The only spending entry point exposed by this wallet is the owner-gated `send_payment`, whose implementation calls Guard before transferring.

## Tests and verification state

The wallet tests cover:

- A direct token-transfer authorization context with no Guard call is rejected by `__check_auth`.
- A direct SAC transfer from the wallet without wallet authorization does not succeed.
- A per-bot-cap denial returns `false` and leaves token balances unchanged.
- An approved payment moves SAC tokens and updates Guard epoch and fresh-recipient usage.

The direct transfer auth-context test is the regression test for the former owner-accepting `__check_auth`. The separate direct SAC call verifies an unauthenticated transfer is rejected; it does not by itself simulate an owner-signed custom-account authorization.

Tests use the Soroban SDK's registered SAC fixture, not a live testnet asset. A testnet deployment must initialize the wallet with the intended native-asset SAC or USDC contract address. `cargo test --workspace --no-run` compiles these wallet tests, but Windows Application Control blocks the generated executable (`os error 4551`), so their assertions have not run here.

## Stellar documentation

- [Complex Account / `__check_auth`](https://developers.stellar.org/docs/build/smart-contracts/example-contracts/complex-account) explains that custom-account implementations must authenticate signatures and apply policy to `auth_context`; its example is an API reference, not a production-ready account.
- [Contract authorization](https://developers.stellar.org/docs/build/guides/auth/contract-authorization) documents `authorize_as_current_contract`, exact sub-invocation trees, and the requirement to authorize immediately before a contract call.
- [Testing contract authorization](https://developers.stellar.org/docs/build/guides/testing/test-contract-auth) recommends `try_invoke_contract_check_auth` for testing custom-account policy and notes that auth mocks do not run `__check_auth`.
- [SEP-41 token interface](https://developers.stellar.org/docs/tokens/token-interface) defines the token `transfer` used by the wallet.
- [Stellar Asset Contract](https://developers.stellar.org/docs/tokens/stellar-asset-contract) documents the SAC as a SEP-41 token and the SDK SAC test fixture.

# Release WASM sizes and upload fee

The configured release profile follows Stellar's Rust contract setup:
`opt-level = "z"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`,
`strip = "symbols"`, with overflow checks enabled. CI builds release artifacts
with CLI optimization disabled first, records their byte lengths, then runs
`stellar contract optimize` and records the optimized lengths in its job
summary. The optimized artifacts have the `.optimized.wasm` suffix.

| Contract | Before `contract optimize` | After `contract optimize` |
| --- | ---: | ---: |
| `canary_guard` | Not measured | Not measured |
| `canary_bot_wallet` | Not measured | Not measured |
| `canary_rulebook` | Not measured | Not measured |
| `canary_policy_observer` | Not measured | Not measured |
| `canary_upgrade_manager` | Not measured | Not measured |

These five measurements are pending a successful CI or local WASM build. This
Windows environment blocks Cargo build-script executables and the
checksum-verified Stellar CLI with Application Control (`os error 4551`), and
there are no WASM artifacts available to measure. The CI optimization step
prints exact before/after byte counts, but those values have not been
substituted into this table.

## Testnet upload simulation

The previously recorded smoke simulation reported **61,115,588,794 stroops**
(**6,111.5588794 XLM**) as the minimum resource fee. A replacement simulation
using the optimized artifact has **not** run; its fee is therefore not yet
known and must not be inferred from the old result.

The old smoke helper accepts an arbitrary WASM path and passes its bytes
directly to `uploadContractWasm`; it does not build, enforce a release profile,
or optimize that input. The configured Rust profile also previously had no
size-optimization settings. These are artifact-size/build-pipeline causes, not
a manually raised resource-fee setting: the helper simulates the supplied
bytes and uses `minResourceFee`, without a `resource-fee` override. The exact
old WASM size and hash were not recorded, so whether that particular file was
unoptimized cannot be proven from the available evidence.

CI now builds all five contracts with the explicit release profile and runs
`stellar contract optimize`. Re-simulate a normal upload using the resulting
`.optimized.wasm` file before recording a new fee here. Stellar documents
contract size as an upload-cost factor and recommends the release profile and
CLI WASM optimization:
[Rust contract setup](https://developers.stellar.org/docs/build/smart-contracts/getting-started/hello-world)
and [analyzing smart-contract cost](https://developers.stellar.org/docs/build/guides/fees/analyzing-smart-contract-cost#wasm-size).

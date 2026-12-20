#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
CONTRACTS_DIR="$ROOT_DIR/contracts"
ENV_FILE="$ROOT_DIR/.env"

STELLAR_NETWORK="${STELLAR_NETWORK:-testnet}"
OWNER_IDENTITY="${OWNER_IDENTITY:-canary-owner}"
ALARM_IDENTITY="${ALARM_IDENTITY:-canary-alarm}"
ROLLBACK_IDENTITY="${ROLLBACK_IDENTITY:-canary-rollback}"
CANARYFUSE_TOKEN_ID="${CANARYFUSE_TOKEN_ID:-}"
FLEET_BUDGET="${FLEET_BUDGET:-1000000}"
BOT_CAP="${BOT_CAP:-100000}"
RECIPIENT_CAP="${RECIPIENT_CAP:-10000}"
RECIPIENT_FLEET_BUDGET="${RECIPIENT_FLEET_BUDGET:-100000}"
EPOCH_LEDGERS="${EPOCH_LEDGERS:-1000}"
WARMUP_LEDGERS="${WARMUP_LEDGERS:-100}"
BOT_FUND_AMOUNT="${BOT_FUND_AMOUNT:-1000000}"
SMOKE_PAYMENT_AMOUNT="${SMOKE_PAYMENT_AMOUNT:-1}"

fail() {
    printf 'Error: %s\n' "$1" >&2
    exit 1
}

load_env_file() {
    local line key value

    [[ -f "$ENV_FILE" ]] || return 0
    while IFS= read -r line || [[ -n "$line" ]]; do
        line="${line%$'\r'}"
        [[ "$line" =~ ^[[:space:]]*$ || "$line" =~ ^[[:space:]]*# ]] && continue
        [[ "$line" == *=* ]] || fail "Invalid .env line; use KEY=value entries only."

        key="${line%%=*}"
        value="${line#*=}"
        key="${key//[[:space:]]/}"
        case "$key" in
            STELLAR_NETWORK|OWNER_IDENTITY|ALARM_IDENTITY|ROLLBACK_IDENTITY|CANARYFUSE_TOKEN_ID|FLEET_BUDGET|BOT_CAP|RECIPIENT_CAP|RECIPIENT_FLEET_BUDGET|EPOCH_LEDGERS|WARMUP_LEDGERS|BOT_FUND_AMOUNT|SMOKE_PAYMENT_AMOUNT)
                ;;
            *)
                fail "Unsupported .env setting '$key'. Only public deployment settings are accepted; never store keys or seed phrases here."
                ;;
        esac

        if [[ "$value" == \"*\" ]]; then
            value="${value:1:${#value}-2}"
        elif [[ "$value" == \'*\' ]]; then
            value="${value:1:${#value}-2}"
        fi
        printf -v "$key" '%s' "$value"
    done < "$ENV_FILE"
}

normalize_uint() {
    local name="$1"
    local value="$2"
    local maximum="$3"
    local normalized

    [[ "$value" =~ ^[0-9]{1,10}$ ]] || fail "$name must be a positive decimal integer."
    normalized=$((10#$value))
    (( normalized > 0 && normalized <= maximum )) || fail "$name is outside its supported range."
    printf '%s' "$normalized"
}

load_env_file

[[ "$STELLAR_NETWORK" == "testnet" ]] || fail "This script only deploys to testnet."
command -v stellar >/dev/null 2>&1 || fail "Stellar CLI is required."
command -v node >/dev/null 2>&1 || fail "Node.js is required to write deployments/testnet.json."

for identity in "$OWNER_IDENTITY" "$ALARM_IDENTITY" "$ROLLBACK_IDENTITY"; do
    [[ "$identity" =~ ^[A-Za-z0-9_-]+$ ]] || fail "Identity aliases may contain only letters, digits, underscores, and hyphens."
done

FLEET_BUDGET="$(normalize_uint FLEET_BUDGET "$FLEET_BUDGET" 1000000000)"
BOT_CAP="$(normalize_uint BOT_CAP "$BOT_CAP" 100000000)"
RECIPIENT_CAP="$(normalize_uint RECIPIENT_CAP "$RECIPIENT_CAP" 10000000)"
RECIPIENT_FLEET_BUDGET="$(normalize_uint RECIPIENT_FLEET_BUDGET "$RECIPIENT_FLEET_BUDGET" 100000000)"
EPOCH_LEDGERS="$(normalize_uint EPOCH_LEDGERS "$EPOCH_LEDGERS" 10000)"
WARMUP_LEDGERS="$(normalize_uint WARMUP_LEDGERS "$WARMUP_LEDGERS" 4294967295)"
BOT_FUND_AMOUNT="$(normalize_uint BOT_FUND_AMOUNT "$BOT_FUND_AMOUNT" 1000000000)"
SMOKE_PAYMENT_AMOUNT="$(normalize_uint SMOKE_PAYMENT_AMOUNT "$SMOKE_PAYMENT_AMOUNT" 10000000)"

(( SMOKE_PAYMENT_AMOUNT <= FLEET_BUDGET )) || fail "SMOKE_PAYMENT_AMOUNT exceeds FLEET_BUDGET."
(( SMOKE_PAYMENT_AMOUNT <= BOT_CAP )) || fail "SMOKE_PAYMENT_AMOUNT exceeds BOT_CAP."
(( SMOKE_PAYMENT_AMOUNT <= RECIPIENT_CAP )) || fail "SMOKE_PAYMENT_AMOUNT exceeds RECIPIENT_CAP."
(( SMOKE_PAYMENT_AMOUNT <= RECIPIENT_FLEET_BUDGET )) || fail "SMOKE_PAYMENT_AMOUNT exceeds RECIPIENT_FLEET_BUDGET."
(( BOT_FUND_AMOUNT >= SMOKE_PAYMENT_AMOUNT )) || fail "BOT_FUND_AMOUNT must cover the smoke payment."

printf 'Building Soroban contracts for testnet...\n'
cd "$CONTRACTS_DIR"
stellar contract build

GUARD_WASM="$CONTRACTS_DIR/target/wasm32v1-none/release/canary_guard.wasm"
MANAGER_WASM="$CONTRACTS_DIR/target/wasm32v1-none/release/canary_upgrade_manager.wasm"
WALLET_WASM="$CONTRACTS_DIR/target/wasm32v1-none/release/canary_bot_wallet.wasm"
[[ -f "$GUARD_WASM" ]] || fail "Guard WASM was not produced by stellar contract build."
[[ -f "$MANAGER_WASM" ]] || fail "Upgrade Manager WASM was not produced by stellar contract build."
[[ -f "$WALLET_WASM" ]] || fail "Bot Wallet WASM was not produced by stellar contract build."

ensure_testnet_identity() {
    local identity="$1"

    if stellar keys address "$identity" >/dev/null 2>&1; then
        if ! stellar keys fund "$identity" --network "$STELLAR_NETWORK" >/dev/null 2>&1; then
            fail "Friendbot could not fund the existing '$identity' identity."
        fi
    elif ! stellar keys generate "$identity" --network "$STELLAR_NETWORK" --secure-store --fund >/dev/null 2>&1; then
        fail "Could not create and Friendbot-fund '$identity' in the Stellar CLI secure store."
    fi
}

printf 'Creating or reusing the three testnet identities and funding them with Friendbot...\n'
ensure_testnet_identity "$OWNER_IDENTITY"
ensure_testnet_identity "$ALARM_IDENTITY"
ensure_testnet_identity "$ROLLBACK_IDENTITY"

OWNER_ADDRESS="$(stellar keys address "$OWNER_IDENTITY")"
ALARM_ADDRESS="$(stellar keys address "$ALARM_IDENTITY")"
ROLLBACK_ADDRESS="$(stellar keys address "$ROLLBACK_IDENTITY")"
for address in "$OWNER_ADDRESS" "$ALARM_ADDRESS" "$ROLLBACK_ADDRESS"; do
    [[ "$address" =~ ^G[A-Z2-7]{55}$ ]] || fail "Stellar CLI returned an invalid account address."
done
[[ "$OWNER_ADDRESS" != "$ALARM_ADDRESS" && "$OWNER_ADDRESS" != "$ROLLBACK_ADDRESS" && "$ALARM_ADDRESS" != "$ROLLBACK_ADDRESS" ]] ||
    fail "Owner, alarm, and rollback identities must be distinct."

if [[ -n "$CANARYFUSE_TOKEN_ID" ]]; then
    TOKEN_ID="$CANARYFUSE_TOKEN_ID"
else
    TOKEN_ID="$(stellar contract id asset --network "$STELLAR_NETWORK" --asset native)"
fi
[[ "$TOKEN_ID" =~ ^C[A-Z2-7]{55}$ ]] || fail "CANARYFUSE_TOKEN_ID must be a deployed SAC contract address."

upload_wasm() {
    local wasm="$1"
    local hash

    hash="$(stellar contract upload --wasm "$wasm" --source-account "$OWNER_IDENTITY" --network "$STELLAR_NETWORK")"
    [[ "$hash" =~ ^[[:xdigit:]]{64}$ ]] || fail "Stellar CLI returned an invalid WASM hash."
    printf '%s' "$hash"
}

deploy_contract() {
    local wasm_hash="$1"
    local alias="$2"
    local contract_id

    contract_id="$(stellar contract deploy --wasm-hash "$wasm_hash" --source-account "$OWNER_IDENTITY" --network "$STELLAR_NETWORK" --alias "$alias")"
    [[ "$contract_id" =~ ^C[A-Z2-7]{55}$ ]] || fail "Stellar CLI returned an invalid contract ID for '$alias'."
    printf '%s' "$contract_id"
}

printf 'Uploading contract WASMs...\n'
GUARD_WASM_HASH="$(upload_wasm "$GUARD_WASM")"
MANAGER_WASM_HASH="$(upload_wasm "$MANAGER_WASM")"
WALLET_WASM_HASH="$(upload_wasm "$WALLET_WASM")"

printf 'Deploying and initializing Guard...\n'
GUARD_ID="$(deploy_contract "$GUARD_WASM_HASH" canary_guard)"
LIMITS_JSON="$(printf '{"fleet_budget":"%s","bot_cap":"%s","recipient_cap":"%s","recipient_fleet_budget":"%s","epoch_ledgers":%s,"warmup_ledgers":%s}' \
    "$FLEET_BUDGET" "$BOT_CAP" "$RECIPIENT_CAP" "$RECIPIENT_FLEET_BUDGET" "$EPOCH_LEDGERS" "$WARMUP_LEDGERS")"
stellar contract invoke \
    --id "$GUARD_ID" \
    --source-account "$OWNER_IDENTITY" \
    --network "$STELLAR_NETWORK" \
    -- initialize \
    --owner "$OWNER_ADDRESS" \
    --alarm "$ALARM_ADDRESS" \
    --limits "$LIMITS_JSON" >/dev/null

printf 'Deploying and initializing Upgrade Manager...\n'
MANAGER_ID="$(deploy_contract "$MANAGER_WASM_HASH" canary_upgrade_manager)"
stellar contract invoke \
    --id "$MANAGER_ID" \
    --source-account "$OWNER_IDENTITY" \
    --network "$STELLAR_NETWORK" \
    -- initialize \
    --owner "$OWNER_ADDRESS" \
    --rollback "$ROLLBACK_ADDRESS" \
    --target "$GUARD_ID" \
    --last-known-good "$GUARD_WASM_HASH" >/dev/null

BOT_WALLET_IDS=()
for index in 1 2 3; do
    alias="canary_bot_wallet_$index"
    printf 'Deploying and initializing bot wallet %s of 3...\n' "$index"
    wallet_id="$(deploy_contract "$WALLET_WASM_HASH" "$alias")"
    stellar contract invoke \
        --id "$wallet_id" \
        --source-account "$OWNER_IDENTITY" \
        --network "$STELLAR_NETWORK" \
        -- initialize \
        --owner "$OWNER_ADDRESS" \
        --guard "$GUARD_ID" \
        --token "$TOKEN_ID" >/dev/null
    BOT_WALLET_IDS+=("$wallet_id")
done

printf 'Funding the three bot wallets with the configured token...\n'
for wallet_id in "${BOT_WALLET_IDS[@]}"; do
    stellar contract invoke \
        --id "$TOKEN_ID" \
        --source-account "$OWNER_IDENTITY" \
        --network "$STELLAR_NETWORK" \
        -- transfer \
        --from "$OWNER_ADDRESS" \
        --to "$wallet_id" \
        --amount "$BOT_FUND_AMOUNT" >/dev/null
done

DEPLOYMENT_FILE="$ROOT_DIR/deployments/testnet.json"
mkdir -p "$(dirname -- "$DEPLOYMENT_FILE")"
export DEPLOYMENT_FILE STELLAR_NETWORK OWNER_IDENTITY OWNER_ADDRESS ALARM_IDENTITY ALARM_ADDRESS
export ROLLBACK_IDENTITY ROLLBACK_ADDRESS TOKEN_ID GUARD_ID MANAGER_ID
export BOT_WALLET_1="${BOT_WALLET_IDS[0]}"
export BOT_WALLET_2="${BOT_WALLET_IDS[1]}"
export BOT_WALLET_3="${BOT_WALLET_IDS[2]}"
export BOT_FUND_AMOUNT SMOKE_PAYMENT_AMOUNT
node <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const manifest = {
  network: process.env.STELLAR_NETWORK,
  identities: {
    owner: { alias: process.env.OWNER_IDENTITY, address: process.env.OWNER_ADDRESS },
    alarm: { alias: process.env.ALARM_IDENTITY, address: process.env.ALARM_ADDRESS },
    rollback: { alias: process.env.ROLLBACK_IDENTITY, address: process.env.ROLLBACK_ADDRESS },
  },
  token_contract_id: process.env.TOKEN_ID,
  contracts: {
    guard: process.env.GUARD_ID,
    upgrade_manager: process.env.MANAGER_ID,
    bot_wallets: [
      process.env.BOT_WALLET_1,
      process.env.BOT_WALLET_2,
      process.env.BOT_WALLET_3,
    ],
  },
  bot_fund_amount: Number(process.env.BOT_FUND_AMOUNT),
  smoke_payment_amount: Number(process.env.SMOKE_PAYMENT_AMOUNT),
};

const output = process.env.DEPLOYMENT_FILE;
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
NODE

printf 'Running a smoke payment through the first bot wallet...\n'
SMOKE_RESULT="$(stellar contract invoke \
    --id "${BOT_WALLET_IDS[0]}" \
    --source-account "$OWNER_IDENTITY" \
    --network "$STELLAR_NETWORK" \
    -- send_payment \
    --recipient "$OWNER_ADDRESS" \
    --amount "$SMOKE_PAYMENT_AMOUNT")"
SMOKE_RESULT="${SMOKE_RESULT//$'\r'/}"
SMOKE_RESULT="${SMOKE_RESULT//$'\n'/}"
[[ "$SMOKE_RESULT" == "true" || "$SMOKE_RESULT" == '"true"' ]] ||
    fail "Smoke payment did not return true; deployment IDs are preserved in deployments/testnet.json."

printf 'Testnet deployment and smoke payment succeeded. Public contract IDs: %s\n' "$DEPLOYMENT_FILE"

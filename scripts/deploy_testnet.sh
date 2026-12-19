#!/usr/bin/env bash
set -euo pipefail

stellar contract build

stellar contract deploy --wasm target/wasm32v1-none/release/canary_guard.wasm --network testnet
stellar contract deploy --wasm target/wasm32v1-none/release/canary_bot_wallet.wasm --network testnet
stellar contract deploy --wasm target/wasm32v1-none/release/canary_upgrade_manager.wasm --network testnet


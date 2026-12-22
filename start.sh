#!/usr/bin/env bash
# Start all MAXIMUM Web3 Modules locally.
cd "$(dirname "$0")"
[ -d node_modules ] || npm install --no-audit --no-fund
mkdir -p .run
node index-server.mjs > .run/index.log 2>&1 & echo $! > .run/index.pid
(cd usdc-payments && exec node server.mjs) > .run/usdc.log 2>&1 & echo $! > .run/usdc.pid
(cd passkey-wallet && exec node server.mjs) > .run/wallet.log 2>&1 & echo $! > .run/wallet.pid
sleep 1
echo "Index:            http://localhost:4180/"
echo "USDC payments:    http://localhost:4181/dashboard"
echo "Passkey wallet:   http://localhost:4182/   (open via localhost, passkeys need it)"
echo "Stop: bash stop.sh"

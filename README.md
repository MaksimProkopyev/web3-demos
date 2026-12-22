# MAXIMUM Web3 Modules

**Open-source backend and wallet modules by MAXIMUM (https://maximumstudio.dev)**

**Live HTTPS:**
- Modules overview: https://web3.134.209.89.101.sslip.io/
- USDC Payments & Reconciliation: https://web3.134.209.89.101.sslip.io/usdc/dashboard
- Passkey Embedded Wallet: https://web3.134.209.89.101.sslip.io/passkey/

Working open-source modules for stablecoin payments and wallets, built by MAXIMUM. The live instances reset their data daily at 04:00 UTC.

| Module | What it does | Network |
| --- | --- | --- |
| [USDC Payments & Reconciliation](usdc-payments/README.md) | Non-custodial USDC invoicing, payment links with QR codes, HMAC-signed webhooks with retries, reconciliation dashboard, CSV export | Base Sepolia testnet simulation (no blockchain calls, no real funds) |
| [Passkey Embedded Wallet](passkey-wallet/README.md) | Seedless client cabinet: account creation and sign-in with a passkey, embedded account bound to the passkey, transfers approved with the passkey | Real WebAuthn passkeys; balances and transfers in test mode on a Base Sepolia testnet simulation |

![MAXIMUM Web3 Modules overview](screens/index.svg)

## Run locally

Requirements: **Node.js 22.13 or newer** (the modules use the built-in `node:sqlite` module) and npm.

```bash
git clone https://github.com/MaksimProkopyev/web3-modules.git
cd web3-modules
bash start.sh       # installs dependencies on first run and starts all modules
```

- Modules overview: http://localhost:4180/
- USDC Payments & Reconciliation: http://localhost:4181/dashboard
- Passkey Embedded Wallet: http://localhost:4182/ — open it via `localhost`, not an IP address, because browsers allow passkeys only on `localhost` or HTTPS.

Stop everything with `bash stop.sh`.

Each module can also be started on its own:

```bash
npm install
node usdc-payments/server.mjs     # http://localhost:4181/dashboard
node passkey-wallet/server.mjs    # http://localhost:4182/
```

On-chain activity runs in test mode: no real blockchain, no real money and no browser wallet extension. Nothing asks for or stores seed phrases or private keys.

## Stack

- Backend: Node.js (`node:http`, `node:crypto`, `node:sqlite`), no framework
- Frontend: plain HTML, CSS and JavaScript, in the visual style of maximumstudio.dev
- Passkeys: `@simplewebauthn/server` and `@simplewebauthn/browser`
- QR codes: `qrcode-generator`

## Screenshots

| USDC Payments & Reconciliation | Payment link | Passkey Embedded Wallet |
| --- | --- | --- |
| ![USDC payments dashboard](screens/usdc-1-dashboard.svg) | ![Payment link](screens/usdc-2-payment-link.svg) | ![Passkey wallet cabinet](screens/wallet-4-history.svg) |

More screenshots are in [screens/](screens/) and in each module's README.

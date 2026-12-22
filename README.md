# MAXIMUM — Web3 demos

**Demo / Own Project — MAXIMUM (https://maximumstudio.dev)**

**Live HTTPS demos** (reset daily at 04:00 UTC):
- Demo index: https://web3.134.209.89.101.sslip.io/
- USDC payment acceptance: https://web3.134.209.89.101.sslip.io/usdc/dashboard
- Passkey wallet cabinet: https://web3.134.209.89.101.sslip.io/passkey/

Two small, working web3 demos built by MAXIMUM to show how we build backends around stablecoin payments and wallets. They are our own projects, not client work. All customers, contacts and balances shown in them are fictional.

| Demo | What it shows | Runs on |
| --- | --- | --- |
| [USDC payment acceptance](usdc-payments/README.md) | Invoices and payment links with QR codes, HMAC-signed webhooks with retries, reconciliation dashboard, CSV export | Simulated Base Sepolia settlement (no blockchain calls, no real funds) |
| [Passkey wallet cabinet](passkey-wallet/README.md) | Account creation and sign-in with a passkey, embedded account bound to the passkey, transfers approved with the passkey | Real WebAuthn passkeys; balances and transfers on a simulated test network |

![Demo index](screens/index.svg)

## Run locally

Requirements: **Node.js 22.13 or newer** (the demos use the built-in `node:sqlite` module) and npm.

```bash
git clone https://github.com/MaksimProkopyev/web3-demos.git
cd web3-demos
bash start.sh       # installs dependencies on first run and starts the demos
```

- Index page: http://localhost:4180/
- USDC payment acceptance: http://localhost:4181/dashboard
- Passkey wallet cabinet: http://localhost:4182/ — open it via `localhost`, not an IP address, because browsers allow passkeys only on `localhost` or HTTPS.

Stop everything with `bash stop.sh`.

Each demo can also be started on its own:

```bash
npm install
node usdc-payments/server.mjs     # http://localhost:4181/dashboard
node passkey-wallet/server.mjs    # http://localhost:4182/
```

No real blockchain, no real money and no browser wallet extension are involved. Nothing asks for or stores seed phrases or private keys.

## Stack

- Backend: Node.js (`node:http`, `node:crypto`, `node:sqlite`), no framework
- Frontend: plain HTML, CSS and JavaScript, in the visual style of the industry demo stands on maximumstudio.dev/cases
- Passkeys: `@simplewebauthn/server` and `@simplewebauthn/browser`
- QR codes: `qrcode-generator`

## Screenshots

| USDC payments dashboard | Payment link | Passkey wallet cabinet |
| --- | --- | --- |
| ![USDC payments dashboard](screens/usdc-1-dashboard.svg) | ![Payment link](screens/usdc-2-payment-link.svg) | ![Passkey wallet cabinet](screens/wallet-4-history.svg) |

More screenshots are in [screens/](screens/) and in each demo's README.

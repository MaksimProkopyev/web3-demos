# Passkey Embedded Wallet — client cabinet, embedded account, no seed phrase

**Open-source module by MAXIMUM (https://maximumstudio.dev)**

The sample counterparties (Acme Studio, Orbit Media) are fictional.

> **Passkeys are real.** Account creation, sign-in and transfer approval use real WebAuthn passkeys, verified on the server. Balances and transfers live on a simulated test network; no real funds are moved.

## What it shows

A client cabinet where the user creates an account and signs in with a **passkey** (WebAuthn). The server verifies the passkey and creates an **embedded account** whose address is derived from the passkey credential. Every outgoing transfer needs a fresh passkey approval.

- **Real passkeys.** Registration and sign-in use the browser WebAuthn API. The server verifies the challenge, origin, RP ID and user verification with `@simplewebauthn/server`. Challenges are single-use, so a captured approval cannot be replayed.
- **No seed phrase, no private key.** The passkey's private key stays on the user's device or password manager. The server stores only the public key, credential ID, sign counter and device type. No browser wallet extension is used.
- **Cabinet.** Balance in test USDC, account address, send form with sample counterparties, incoming test transfer, transaction history with confirmation status and the passkey that approved each transfer, list of passkeys, and a security and event log.
- **Extra passkey.** "Add another passkey" registers a second passkey for the same account.
- **Simulated test network.** New accounts get 250 test USDC from a test faucet; incoming transfers are credited after 2 confirmations.

Note: the embedded account here is a ledger entry bound to the passkey, not a deployed smart-contract account. In a real product it would be a smart account (for example ERC-4337 with P-256 / RIP-7212 passkey verification) or an account from a wallet infrastructure provider.

## Screenshots

![Cabinet with balance, send and receive, transaction history, passkeys and security log](../screens/wallet-4-history.svg)

| Create account | Cabinet after sign-up | Approve a transfer with the passkey |
| --- | --- | --- |
| ![Create account](../screens/wallet-1-signup.svg) | ![Cabinet](../screens/wallet-2-cabinet.svg) | ![Approve transfer](../screens/wallet-3-approve-transfer.svg) |

| Sign in with a passkey | Mobile view |
| --- | --- |
| ![Sign in](../screens/wallet-5-signin.svg) | ![Mobile view](../screens/wallet-6-mobile.svg) |

## Stack

Node.js 22.13+ (`node:http`, `node:sqlite`), `@simplewebauthn/server`, `@simplewebauthn/browser`, plain HTML/CSS/JS.

## Run locally

```bash
cd web3-modules
npm install
node passkey-wallet/server.mjs     # http://localhost:4182/
```

Open **http://localhost:4182/**. Browsers allow passkeys only on `localhost` or HTTPS, so opening the page by IP address will not work. Environment variable: `PORT` (default 4182). Data is stored in `data/wallet.db`, which is created on first start.

By default the server expects RP ID `localhost` and origins `http://localhost:4182` / `http://127.0.0.1:4182`. To run it behind HTTPS on a domain, set `RP_ID` and `ORIGIN` (comma-separated origins) accordingly.

# USDC Payments & Reconciliation — invoices, webhooks, reconciliation

**Open-source module by MAXIMUM (https://maximumstudio.dev)**

The sample customers in the seeded data (Acme Studio, Northwind Labs, Orbit Media) are fictional.

> **Settlement is simulated.** The module imitates USDC transfers on the Base Sepolia testnet locally. It makes no blockchain calls and moves no real funds.

## What it shows

A merchant creates an invoice in USDC and gets a payment link with a QR code. Each invoice gets its own deposit address. The simulated test network produces the incoming transfer; the backend waits for 3 confirmations, sends an HMAC-SHA256 signed webhook to the merchant endpoint and reconciles the transfer with the invoice.

- **Invoice and payment link.** Create an invoice (customer, description, amount). The payment page shows the amount, network, deposit address, QR code, expiry and live status with confirmations.
- **Test-mode payments on the payment page.** Pay the exact amount, pay 80% (underpaid), pay 110% (overpaid), or pay the remaining balance after an underpayment.
- **Webhooks.** Events: `payment.detected`, `payment.confirmed`, `payment.underpaid`, `payment.overpaid`, `payment.late`, `payment.duplicate`, `payment.unmatched`. Each delivery carries `X-MX-Signature: sha256=<HMAC>`. The merchant endpoint verifies it with a timing-safe comparison and rejects forged signatures with 401.
- **Retries.** "Make merchant endpoint fail" simulates an outage: deliveries get HTTP 503 and are retried with exponential backoff, up to 6 attempts. When the endpoint is restored, pending deliveries are sent again. Manual "Retry" is also available.
- **Reconciliation.** Each transfer is classified as matched, underpaid, overpaid, late (paid after expiry), duplicate (invoice already paid) or unmatched (unknown address). The invoice status follows the confirmed totals, and exceptions are counted in the KPI row. CSV export for accounting.
- **Event log** of merchant, chain, reconciliation and webhook activity.

## Screenshots

![Merchant dashboard: invoices, reconciliation, incoming transfers, webhook deliveries](../screens/usdc-1-dashboard.svg)

| Payment link | Underpaid | Paid |
| --- | --- | --- |
| ![Payment link](../screens/usdc-2-payment-link.svg) | ![Underpaid invoice](../screens/usdc-3-underpaid.svg) | ![Paid invoice](../screens/usdc-4-paid.svg) |

| Webhook retries during an endpoint outage | Exceptions: overpayment and duplicate payment | Payment page on mobile |
| --- | --- | --- |
| ![Webhook retries](../screens/usdc-5-webhook-retry.svg) | ![Exceptions](../screens/usdc-8-exceptions.svg) | ![Mobile payment page](../screens/usdc-7-payment-mobile.svg) |

## Stack

Node.js 22.13+ (`node:http`, `node:crypto`, `node:sqlite`), plain HTML/CSS/JS, `qrcode-generator` for QR codes. No framework, no external services.

## Run locally

```bash
cd web3-modules
npm install
node usdc-payments/server.mjs      # http://localhost:4181/dashboard
```

Environment variables: `PORT` (default 4181) and `WEBHOOK_SECRET` (a built-in test secret is used otherwise). Data is stored in `data/payments.db`, which is created on first start. "Reset sample data" restores the sample invoices.

## Moving to production

The test-mode transfer source would be replaced by an RPC provider, an indexer or a webhook source (for example on Base, Ethereum, Polygon or Solana). Deposit addresses would come from an HD wallet or a payment provider, and the merchant endpoint would be the client's own system. Webhook signing, retries, idempotency and reconciliation would stay the same.

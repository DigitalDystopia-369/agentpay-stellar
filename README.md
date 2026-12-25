# stellar-agent-pay

**Payment requests, one-call settlement and Horizon-verifiable receipts for AI agents on Stellar — testnet-first, zero backend, MIT licensed.**

Built for **Stellar Hacks: Full Orbit** (DoraHacks) by [DigitalDystopia-369](https://github.com/DigitalDystopia-369).

```
web+stellar:pay?...  →  [Payment + ManageData] signed by the agent's wallet  →  Horizon check  →  receipt.json ✓
```

---

## The problem

Autonomous agents are starting to buy things — API credits, data, compute, a colleague agent's time. On Stellar the primitives for machine-to-machine payment already exist: **SEP-7** payment URIs, **Payment** operations for any issued asset, **Memo** and **ManageData** for binding an on-chain payment to a business intent, and **Horizon** as a public source of truth. What is missing is the glue an agent can actually call:

1. a machine-readable *request* ("pay 25 XLM to this address for this invoice, before this deadline");
2. a single call that pays it correctly and atomically;
3. a portable, deterministic *proof* that the payment happened — one a vendor, a bookkeeper or another agent can re-check without trusting the payer's logs.

`stellar-agent-pay` is that glue. It is a small Node.js library + CLI (`agentpay`) + static browser dashboard. There is no custodian, no smart contract to audit, no backend to operate, and no token of its own. It uses Stellar's built-in operations, so it works with every Stellar wallet and explorer on day one.

## What it does

| Step | Command | Result |
|---|---|---|
| Ask for money | `agentpay request --to G... --amount 25 --description "API credits"` | `request.json` with id, memo, expiry, asset and a standard **SEP-7** `web+stellar:pay` URI |
| Pay | `agentpay pay request.json` (secret from env or file) | One signed testnet transaction containing a `Payment` **and** a `ManageData` entry `apreq.<id>=<id>` on the payer account, with the request id as memo |
| Prove | automatic after `pay`, or `agentpay verify <txhash> --request request.json` | `receipt.json` with six deterministic checks, the Horizon record, and the signed envelope XDR |
| Inspect | `agentpay inspect <file|URI|JSON>` / `agentpay doctor` | Normalized request or network health — never touches keys |
| Explore | `npm start` → <http://127.0.0.1:4173/> | Static dashboard: live demo payment, browser-side Horizon verification, SEP-7 decoder |

### The atomic 2-operation transaction

```
Transaction (testnet, fee = 200 stroops = 0.0000200 XLM)
├── Memo: text "AP-995A2F73E543299B"        ← binds the payment to the request id
├── Op 1: Payment  25.0000000 XLM → merchant
└── Op 2: ManageData  account: payer  key: "apreq.AP-995A2F73E543299B"  value: "AP-995A2F73E543299B"
```

Op 2 is written in the same envelope as Op 1: either both succeed or neither does. It leaves durable, publicly queryable proof on the payer's account that survives even if nobody kept the receipt. Payments made from an **external wallet** using the emitted SEP-7 URI are also accepted by the verifier — the binding is reported as an optional check, while memo + destination + asset + amount + validity window remain required.

### Receipt checks (deterministic, pure function of Horizon data + request)

| Check | Required | Rule |
|---|---|---|
| `transaction_successful` | yes | Horizon record has `successful: true` |
| `memo_matches` | yes | `memo_type` and `memo` equal the request's |
| `payment_to_destination` | yes | ≥ 1 `payment` operation to `request.destination` in the requested asset (native XLM or exact `code` + `issuer`) |
| `payment_amount_at_least` | yes | exact BigInt-stroop sum of matching payments ≥ requested amount (overpayment and split payments accepted) |
| `within_validity_window` | yes | ledger close time ≤ `request.expires_at` (no fixed amount ⇒ any positive payment) |
| `request_binding` | **no** | payer account data `apreq.<id>` equals the request id (present for every payment built by this tool) |

A receipt is self-contained: `request`, `payments`, `data_writes`, `checks`, `tx_hash`, `ledger`, `closed_at`, `explorer_url`, plus `tx_envelope_xdr` / `tx_result_xdr`. Anyone can decode the envelope with the Stellar SDK and confirm that its hash equals `tx_hash`.

## Real Stellar testnet evidence

All transactions below were produced by this repository's code on **Stellar testnet** on 2026-12-25. Wallets are ephemeral and funded only through [Friendbot](https://friendbot.stellar.org). No mainnet, no real funds.

| # | Flow | Amount | Tx hash | Ledger / closed | Explorer |
|---|---|---|---|---|---|
| 1 | `npm run demo` (library: request → pay → verify, 6/6 checks) | 25.0000000 XLM | `5552c34150890e53ff99de09e2d58496cdb3a226c0ad3777e2463f3843013567` | 6429660 · 2026-12-25T04:12:39Z | [stellar.expert](https://stellar.expert/explorer/testnet/tx/5552c34150890e53ff99de09e2d58496cdb3a226c0ad3777e2463f3843013567) · [Horizon](https://horizon-testnet.stellar.org/transactions/5552c34150890e53ff99de09e2d58496cdb3a226c0ad3777e2463f3843013567) |
| 2 | CLI: `agentpay request` → `agentpay pay` → `agentpay verify` (6/6 checks) | 1.5000000 XLM | `d1fa1b6d82e2f848301ffa7d9a2d17fe50ce11f42b24801050a0a1f0b59a72b0` | 6429686 · 2026-12-25T04:14:49Z | [stellar.expert](https://stellar.expert/explorer/testnet/tx/d1fa1b6d82e2f848301ffa7d9a2d17fe50ce11f42b24801050a0a1f0b59a72b0) · [Horizon](https://horizon-testnet.stellar.org/transactions/d1fa1b6d82e2f848301ffa7d9a2d17fe50ce11f42b24801050a0a1f0b59a72b0) |

**Transaction 1 details** (from [`demo/receipt.json`](demo/receipt.json) and [`demo/evidence.json`](demo/evidence.json)):

- Request `AP-995A2F73E543299B`, memo (text) `AP-995A2F73E543299B`, description “Full Orbit demo: 25 XLM for API credits”.
- Payer `GBGBUJWPDI53VW3GK33A7J2LDANR22OGLWKPJEFFBWAZNN3TKUZJDKHX` → merchant `GCBHTXCK4CSK3FURCEQL7JJZJHH73DJ7APOMVY7VGADOMRIIPACDHZAZ`.
- 2 operations, fee charged 200 stroops; merchant balance 10000.0000000 → **10025.0000000 XLM** (+25.0000000); payer 10000.0000000 → 9974.9999800 XLM.
- Payer account data after settlement: `apreq.AP-995A2F73E543299B = AP-995A2F73E543299B`.
- Receipt checks: all six pass, including `request_binding`. Independent re-read of Horizon with a fresh client returned `valid=true`; decoding `tx_envelope_xdr` locally reproduced the same hash and showed 1 signature over 2 operations.
- **Negative control:** the same transaction verified against a request with `amount: 25.0000001` returned `valid=false` (failed required check: `payment_amount_at_least`).
- Friendbot funding transactions: payer `838c4e1a090d9ccc89e21103a42667b20e1aa3e2af9b10e93b83b3bf9061bf3f`, merchant `8d295bf7f63c997a24eb5cb20febbe797c200ecc387e1a6553b9a05e2c745c71`.
- Whole flow (fund → request → pay → independent re-verify → negative control) completed in ~6.6 s of wall-clock time after funding.

Reproduce the verification from a clone without any secret:

```bash
npm install
node bin/agentpay.mjs verify 5552c34150890e53ff99de09e2d58496cdb3a226c0ad3777e2463f3843013567 --request demo/request.json
# → JSON receipt on stdout, exit code 0, "valid": true
```

Or re-run the whole thing with fresh ephemeral wallets (creates a new real testnet transaction): `npm run demo`.

## Architecture

```
src/
  constants.mjs   testnet passphrase, Horizon/explorer/Friendbot URLs, tool version
  amount.mjs      BigInt stroop math (string decimal ⇄ integer stroops, max 7 decimals)
  asset.mjs       "XLM" | "CODE:ISSUER" ⇄ canonical asset descriptor
  sep7.mjs        SEP-7 pay URI encode / decode (no dependencies)
  request.mjs     createRequest(), requestFromUri(), normalizeRequestObject(), expiry & memo validation
  horizon.mjs     tiny fetch-based Horizon client (root, account, tx, ops, submit, Friendbot)
  pay.mjs         buildPaymentTransaction(), payRequest(), verifyTransaction()  ← only file importing the SDK for signing
  receipt.mjs     evaluateTransaction() + buildReceipt() — pure, deterministic, network-free
  cli.mjs         `agentpay` command line (JSON stdout, exit codes 0/1/2)
  index.mjs       library exports
bin/agentpay.mjs  CLI entry point
docs/             static dashboard (vanilla HTML/CSS/JS, no build step, no tracking)
scripts/          testnet-demo.mjs (real E2E), serve-web.mjs (zero-dependency static server)
test/             28 node:test unit tests, Horizon mocked by decoding real signed envelopes
demo/             real testnet artifacts (request, receipts, evidence, cli receipt, doctor)
```

Data flow: `createRequest()` produces pure JSON + a SEP-7 URI → `payRequest()` loads the payer account from Horizon, builds the transaction with `@stellar/stellar-sdk`, signs locally, submits the signed XDR to Horizon, fetches the canonical transaction + operations, runs `evaluateTransaction()`, and emits the receipt via `buildReceipt()`. Keys never leave the machine; only the signed envelope is sent.

Dependencies: exactly one runtime dependency (`@stellar/stellar-sdk` ^17.5.0). Node.js ≥ 20 (developed and tested on Node 26.15.0). No database, no server, no build toolchain.

## Quickstart

```bash
git clone https://github.com/DigitalDystopia-369/agentpay-stellar.git
cd stellar-agent-pay
npm install
npm test          # 28 unit tests
npm run demo      # real testnet E2E with fresh Friendbot-funded ephemeral wallets
npm start         # static dashboard on http://127.0.0.1:4173/
```

### CLI walkthrough

```bash
# 0. Is testnet reachable?
node bin/agentpay.mjs doctor

# 1. Create an ephemeral testnet wallet, Friendbot-funded, secret saved to a gitignored file
node bin/agentpay.mjs wallet --fund --out demo/keys.json

# 2. Create a payment request (expires in 1 hour by default)
node bin/agentpay.mjs request --to <MERCHANT_G_ADDRESS> --amount 25 \
  --description "API credits" --expires 3600 --out demo/request.json
# stdout: request JSON incl. "uri": "web+stellar:pay?destination=...&amount=25.0000000&memo=AP-...&..."

# 3. Pay it. The secret is read from $STELLAR_SECRET or --secret-file (never from --secret argv).
export STELLAR_SECRET=<PAYER_SECRET>          # PowerShell: $env:STELLAR_SECRET = "<PAYER_SECRET>"
node bin/agentpay.mjs pay demo/request.json --out demo/receipt.json

# 4. Verify later, from any machine, with no key
node bin/agentpay.mjs verify <TX_HASH> --request demo/request.json --out receipt.json

# Convenience: pay accepts a raw SEP-7 URI or a JSON string as well as a file path
node bin/agentpay.mjs pay "web+stellar:pay?destination=...&amount=1&memo=AP-..." --secret-file demo/keys.json
```

`agentpay pay` and `agentpay verify` print the receipt JSON to stdout; diagnostics go to stderr. Exit codes: `0` success/valid, `1` error, `2` receipt invalid. `demo/keys.json` is gitignored — **never commit secret keys**.

### Library

```js
import { createRequest, payRequest, verifyTransaction, HorizonClient } from 'stellar-agent-pay';

const horizon = new HorizonClient();                       // defaults to horizon-testnet.stellar.org
const request = createRequest({ destination: MERCHANT, amount: '25', description: 'API credits' });
console.log(request.uri);                                  // give this to any Stellar wallet

const { receipt } = await payRequest({ request, secret: process.env.STELLAR_SECRET, horizon });
if (!receipt.valid) throw new Error('payment did not verify');

const later = await verifyTransaction({ txHash: receipt.tx_hash, request, horizon });
console.log(later.receipt.valid, later.receipt.explorer_url);
```

### Web dashboard

`npm start` serves [`docs/index.html`](docs/index.html) at <http://127.0.0.1:4173/>. It is fully static and can be hosted on any static host (e.g. GitHub Pages from the `/docs` folder). It has three panels: the latest demo payment rendered from `docs/demo-receipt.json` and re-checked live on Horizon from the browser; a verifier where you paste any request JSON + tx hash and get the same checks computed client-side; and an offline SEP-7 URI decoder.

## Design decisions & guarantees

- **Testnet only.** Requests, payments and verification reject any other network passphrase. There is no mainnet switch in v1.0.0 — deliberate, so an agent cannot accidentally spend real funds.
- **No secret in argv.** `pay` reads the secret from an environment variable (`STELLAR_SECRET` or `--secret-env VAR`) or a file (`--secret-file`, plain text or the wallet JSON written by `wallet --out`), avoiding shell history and process-list leaks.
- **Refuses unsafe payments.** Expired requests, requests without a fixed amount, malformed destinations, text memos over 28 UTF-8 bytes, and network mismatches are rejected before any network call or signature.
- **Integer money.** All amount comparisons use BigInt stroops; no floating point anywhere.
- **Settlement is checked, not assumed.** After submission the tool re-reads the transaction and its operations from Horizon, recomputes all checks, and exits `2` if the receipt is not valid. It also asserts that Horizon's returned hash equals the locally computed hash of the signed envelope.
- **Resource-aware.** Only built-in Stellar operations are used, so fees are deterministic (200 stroops for the 2-operation flow) and no Soroban contract needs deploying or auditing. The `ManageData` entry adds one account data entry on the payer (0.5 XLM testnet reserve).

## Limitations and roadmap

- v1.0.0 supports native XLM and any issued asset (`CODE:ISSUER`) that the destination already trusts; it does not create trustlines, path payments, fee-bump transactions, sponsored reserves or clawback-enabled assets.
- One request id = one payment intent. A transaction that pays the same destination more than once sums correctly, but there is no on-chain escrow/refund/dispute flow; that is where a Soroban escrow module could plug in later.
- SEP-7 `signature`, `origin_domain` verification and `callback`/`url` POST delivery are passed through in the URI but not yet implemented server-side (this toolkit has no server).
- The browser verifier and the CLI verifier are two implementations of the same rules; the unit tests cover the CLI/library side, and the web page has no automated browser tests yet.
- Mainnet support, an HTTP 402 (x402-style) middleware, and multi-asset FX quoting are natural next steps.

## Testing

`npm test` runs 28 tests with `node --test --test-isolation=none` (in-process isolation so the suite also runs in sandboxes that forbid child-process spawning). They cover stroop arithmetic and precision limits, SEP-7 round-trips for native and issued assets, request creation/expiry/memo validation, every receipt check (positive, negative, overpayment, split payment, wrong memo/destination/asset/issuer, failed tx, late tx, missing binding), transaction construction (2 operations, fee, memo, binding entry), and the full `payRequest` / `verifyTransaction` flow against a mock Horizon that decodes and hashes the real signed envelope. The real-network path is exercised by `npm run demo`; its artifacts are committed under [`demo/`](demo/) and [`docs/`](docs/).

```text
ℹ tests 28
ℹ pass 28
ℹ fail 0
```

## Hackathon

Submitted to **Stellar Hacks: Full Orbit** on DoraHacks (deadline December 2026). Everything here is original work written for the hackathon; it builds on Stellar's public standards and primitives — SEP-7, Horizon, Payment / ManageData / Memo operations — and the official `@stellar/stellar-sdk`.

## License

[MIT](LICENSE) © 2026 DigitalDystopia-369

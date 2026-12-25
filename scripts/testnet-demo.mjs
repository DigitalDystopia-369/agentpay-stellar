#!/usr/bin/env node
/**
 * Real Stellar testnet end-to-end demo.
 *
 *  1. checks Horizon testnet
 *  2. creates two ephemeral wallets and funds them with Friendbot (testnet XLM only)
 *  3. creates a payment request + SEP-7 URI
 *  4. pays it with one atomic 2-operation transaction (payment + manageData binding)
 *  5. independently re-verifies the transaction on Horizon and writes a receipt
 *  6. runs a negative control (tampered request must NOT verify)
 *
 * Secrets are written only to demo/keys.json (gitignored) and never printed.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { fromStroops, toStroops } from '../src/amount.mjs';
import { createRequest, isExpired } from '../src/request.mjs';
import { HorizonClient } from '../src/horizon.mjs';
import { payRequest, verifyTransaction } from '../src/pay.mjs';
import { TOOL_NAME, TOOL_VERSION, TESTNET } from '../src/constants.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_DIR = join(ROOT, 'demo');
const WEB_DIR = join(ROOT, 'docs');
mkdirSync(DEMO_DIR, { recursive: true });
mkdirSync(WEB_DIR, { recursive: true });

const log = (step, detail = '') => console.log(`[${new Date().toISOString()}] ${step}${detail ? ' — ' + detail : ''}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fundWithRetry(horizon, publicKey, label) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const result = await horizon.friendbot(publicKey);
      log(`friendbot:${label}`, result.funded ? `funded via ${result.transaction_hash ?? 'friendbot'}` : 'already funded');
      return result;
    } catch (error) {
      log(`friendbot:${label} attempt ${attempt} failed`, error.message);
      if (attempt === 4) throw error;
      await sleep(2500 * attempt);
    }
  }
}

const nativeBalance = (account) => account.balances.find((b) => b.asset_type === 'native').balance;

async function main() {
  const horizon = new HorizonClient();
  log('tool', `${TOOL_NAME}@${TOOL_VERSION}`);

  // 1. Network check ---------------------------------------------------------
  const root = await horizon.root();
  if (root.network_passphrase !== Networks.TESTNET) throw new Error('Horizon is not Stellar testnet — aborting');
  log('horizon', `testnet OK, latest ledger ${root.history_latest_ledger ?? root.ingest_latest_ledger}`);

  // 2. Ephemeral testnet wallets --------------------------------------------
  const merchant = Keypair.random();
  const payer = Keypair.random();
  writeFileSync(
    join(DEMO_DIR, 'keys.json'),
    JSON.stringify(
      {
        network: 'testnet',
        warning: 'Ephemeral testnet-only keys generated for the demo. Never reuse on mainnet.',
        merchant: { public_key: merchant.publicKey(), secret_key: merchant.secret() },
        payer: { public_key: payer.publicKey(), secret_key: payer.secret() },
      },
      null,
      2,
    ) + '\n',
    { encoding: 'utf8', mode: 0o600 },
  );
  log('wallets', `payer ${payer.publicKey()} | merchant ${merchant.publicKey()}`);
  const [payerFunding, merchantFunding] = await Promise.all([
    fundWithRetry(horizon, payer.publicKey(), 'payer'),
    fundWithRetry(horizon, merchant.publicKey(), 'merchant'),
  ]);
  log('funded', 'both wallets funded with testnet XLM via Friendbot');

  // 3. Payment request -------------------------------------------------------
  const amount = '25';
  const request = createRequest({
    destination: merchant.publicKey(),
    amount,
    description: 'Full Orbit demo: 25 XLM for API credits',
    expiresIn: 3600,
    originDomain: 'digitaldystopia-369.github.io',
  });
  writeFileSync(join(DEMO_DIR, 'request.json'), JSON.stringify(request, null, 2) + '\n');
  writeFileSync(join(WEB_DIR, 'demo-request.json'), JSON.stringify(request, null, 2) + '\n');
  log('request', `${request.id} for ${request.amount} XLM, memo "${request.memo}", expires ${request.expires_at}`);
  log('sep7', request.uri);

  // 4. Pay ------------------------------------------------------------------
  const payerBefore = await horizon.account(payer.publicKey());
  const merchantBefore = await horizon.account(merchant.publicKey());
  if (isExpired(request)) throw new Error('request expired before payment');

  const { receipt, tx_hash } = await payRequest({ request, secret: payer.secret(), horizon });
  writeFileSync(join(DEMO_DIR, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  writeFileSync(join(WEB_DIR, 'demo-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  log('paid', `tx ${tx_hash}`);
  log('explorer', receipt.explorer_url);
  if (!receipt.valid) throw new Error('receipt invalid after payment: ' + JSON.stringify(receipt.checks.filter((c) => !c.pass)));
  log('receipt', `valid=true, ${receipt.checks.filter((c) => c.pass).length}/${receipt.checks.length} checks pass`);

  // 5. Independent verification ---------------------------------------------
  const fresh = new HorizonClient();
  const verified = await verifyTransaction({ txHash: tx_hash, request, horizon: fresh });
  if (!verified.receipt.valid) throw new Error('independent re-verification failed');
  log('reverify', 'fresh Horizon read + verifyTransaction() => valid=true');

  const chainTx = verified.tx;
  const envelope = TransactionBuilder.fromXDR(receipt.tx_envelope_xdr, Networks.TESTNET);
  const localHash = Buffer.from(envelope.hash()).toString('hex');
  if (localHash !== tx_hash) throw new Error('envelope hash mismatch');
  if (envelope.signatures.length !== 1) throw new Error(`expected 1 signature, got ${envelope.signatures.length}`);
  log('envelope', `decoded signed XDR locally: hash matches, ${envelope.signatures.length} signature, ${envelope.operations.length} operations`);

  const payerAfter = await fresh.account(payer.publicKey());
  const merchantAfter = await fresh.account(merchant.publicKey());
  const merchantDelta = toStroops(nativeBalance(merchantAfter)) - toStroops(nativeBalance(merchantBefore));
  if (merchantDelta !== toStroops(request.amount)) throw new Error(`merchant balance delta ${merchantDelta} != ${toStroops(request.amount)}`);
  const dataEntry = payerAfter.data?.[`apreq.${request.id}`];
  const dataValue = dataEntry ? Buffer.from(dataEntry, 'base64').toString('utf8') : null;
  if (dataValue !== request.id) throw new Error(`account data binding missing on payer: ${dataValue}`);
  log('balances', `merchant +${fromStroops(merchantDelta)} XLM; payer balance ${nativeBalance(payerAfter)} XLM; data apreq.${request.id}="${dataValue}"`);

  // 6. Negative control -----------------------------------------------------
  const tampered = { ...request, amount: '25.0000001' };
  const negative = await verifyTransaction({ txHash: tx_hash, request: tampered, horizon: fresh });
  if (negative.receipt.valid) throw new Error('negative control unexpectedly verified');
  const failedChecks = negative.receipt.checks.filter((c) => c.required && !c.pass).map((c) => c.name);
  log('negative-control', `tampered request (amount 25.0000001) => valid=false; failed checks: ${failedChecks.join(', ')}`);

  const evidence = {
    generated_at: new Date().toISOString(),
    tool: `${TOOL_NAME}@${TOOL_VERSION}`,
    network: 'testnet',
    network_passphrase: root.network_passphrase,
    horizon: horizon.url,
    latest_ledger_at_start: root.history_latest_ledger ?? root.ingest_latest_ledger ?? null,
    request_id: request.id,
    amount_xlm: request.amount,
    memo: request.memo,
    payer: payer.publicKey(),
    merchant: merchant.publicKey(),
    tx_hash,
    ledger: chainTx.ledger,
    closed_at: chainTx.created_at,
    operation_count: chainTx.operation_count,
    fee_charged_stroops: chainTx.fee_charged,
    stellar_expert: receipt.explorer_url,
    horizon_transaction: receipt.horizon_url,
    receipt_valid: verified.receipt.valid,
    checks: verified.receipt.checks,
    payment_operations: verified.receipt.payments,
    data_writes: verified.receipt.data_writes,
    payer_account_data: { key: `apreq.${request.id}`, value: dataValue },
    balances: {
      payer_before: nativeBalance(payerBefore),
      payer_after: nativeBalance(payerAfter),
      merchant_before: nativeBalance(merchantBefore),
      merchant_after: nativeBalance(merchantAfter),
      merchant_delta: fromStroops(merchantDelta),
    },
    friendbot: {
      payer_tx: payerFunding.transaction_hash ?? null,
      merchant_tx: merchantFunding.transaction_hash ?? null,
    },
    negative_control: { tampered_amount: tampered.amount, valid: negative.receipt.valid, failed_required_checks: failedChecks },
    reprove_command: `node bin/agentpay.mjs verify ${tx_hash} --request demo/request.json`,
  };
  writeFileSync(join(DEMO_DIR, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  log('saved', 'demo/request.json, demo/receipt.json, demo/evidence.json, docs/demo-*.json');

  console.log('\n=== TESTNET EVIDENCE ===');
  console.log(`tx hash : ${tx_hash}`);
  console.log(`ledger  : ${chainTx.ledger} at ${chainTx.created_at}`);
  console.log(`amount  : ${request.amount} XLM  | memo: ${request.memo}`);
  console.log(`explorer: ${receipt.explorer_url}`);
  console.log(`receipt : valid=${verified.receipt.valid}`);
}

main().catch((error) => {
  console.error('DEMO FAILED:', error?.message ?? error);
  if (error?.body) console.error(JSON.stringify(error.body).slice(0, 1200));
  process.exit(1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { Account, Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET } from '../src/constants.mjs';
import { createRequest } from '../src/request.mjs';
import { buildPaymentTransaction, payRequest, verifyTransaction } from '../src/pay.mjs';

const DEST = 'GAWJY2ZHGRH3XK6VEPN5USP7IGDJIP3CXIT56MQOH243744OTRPECULL';

/** In-memory stand-in for Horizon. It decodes the signed envelope like the real server. */
function mockHorizon({ sequence = '987654321', successful = true, closeTime = '2026-12-25T04:00:05.000Z', tamper = {} } = {}) {
  let payer = null;
  let record = null;
  let ops = null;
  return {
    url: TESTNET.horizon,
    explorerBase: TESTNET.explorer,
    friendbotUrl: TESTNET.friendbot,
    get record() {
      return record;
    },
    get ops() {
      return ops;
    },
    async account(accountId) {
      payer = accountId;
      return { id: accountId, account_id: accountId, sequence };
    },
    async submit(xdr) {
      const parsed = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
      const hash = Buffer.from(parsed.hash()).toString('hex');
      ops = parsed.operations.map((op, index) => {
        const source = op.source ?? parsed.source;
        if (op.type === 'payment') {
          return {
            id: String(index + 1),
            type: 'payment',
            from: source,
            to: op.destination,
            asset_type: op.asset.isNative() ? 'native' : 'credit_alphanum4',
            asset_code: op.asset.isNative() ? undefined : op.asset.getCode(),
            asset_issuer: op.asset.isNative() ? undefined : op.asset.getIssuer(),
            amount: op.amount,
            source_account: source,
          };
        }
        if (op.type === 'manageData' || op.type === 'manage_data') {
          return {
            id: String(index + 1),
            type: 'manage_data',
            name: op.name,
            value: Buffer.from(op.value).toString('base64'),
            source_account: source,
          };
        }
        return { id: String(index + 1), type: op.type, source_account: source };
      });
      record = {
        hash,
        ledger: 555555,
        created_at: closeTime,
        successful,
        source_account: parsed.source,
        fee_account: parsed.source,
        fee_charged: '200',
        max_fee: '200',
        memo_type: parsed.memo.type === 'text' ? 'text' : parsed.memo.type === 'id' ? 'id' : 'none',
        memo: parsed.memo.value ? Buffer.from(parsed.memo.value).toString('utf8') : undefined,
        operation_count: parsed.operations.length,
        envelope_xdr: xdr,
        result_xdr: 'AAAAAAAAAGQAAAAAAAAAAQAAAAAAAAABAAAAAAAAAAA=',
        signed: parsed.signatures.length,
        ...tamper,
      };
      return record;
    },
    async transaction(hash) {
      if (record && record.hash !== hash) return null;
      return record;
    },
    async operations(hash) {
      if (record && record.hash !== hash) return [];
      return { _embedded: { records: ops } };
    },
  };
}

test('buildPaymentTransaction builds a signed-ready 2-operation testnet transaction', () => {
  const keypair = Keypair.random();
  const request = createRequest({ destination: DEST, amount: '12.5', id: 'AP-BUILD0001', description: 'unit test' });
  const tx = buildPaymentTransaction({ request, sourceAccount: new Account(keypair.publicKey(), '42') });
  const [payment, data] = tx.operations;
  assert.equal(tx.operations.length, 2);
  assert.equal(payment.type, 'payment');
  assert.equal(payment.destination, DEST);
  assert.equal(payment.amount, '12.5000000');
  assert.equal(payment.asset.isNative(), true);
  assert.equal(payment.source ?? tx.source, keypair.publicKey());
  assert.equal(data.type, 'manageData');
  assert.equal(data.name, 'apreq.AP-BUILD0001');
  assert.equal(Buffer.from(data.value).toString('utf8'), 'AP-BUILD0001');
  assert.equal(tx.memo.type, 'text');
  assert.equal(Buffer.from(tx.memo.value).toString('utf8'), 'AP-BUILD0001');
  assert.equal(tx.fee, '200'); // 100 stroops per operation x 2 operations
  assert.equal(tx.networkPassphrase, Networks.TESTNET);
  assert.ok(tx.timeBounds.maxTime > tx.timeBounds.minTime);
});

test('payRequest builds, signs, submits and returns a valid receipt', async () => {
  const payer = Keypair.random();
  const request = createRequest({ destination: DEST, amount: '12.5', description: 'Agent API credits', id: 'AP-PAYTEST01' });
  const horizon = mockHorizon();
  const { receipt, tx_hash, tx } = await payRequest({ request, secret: payer.secret(), horizon });
  assert.equal(receipt.valid, true);
  assert.equal(receipt.tx_hash, tx_hash);
  assert.equal(receipt.request_id, 'AP-PAYTEST01');
  assert.equal(receipt.matched_total, '12.5000000');
  assert.equal(receipt.memo, 'AP-PAYTEST01');
  assert.equal(receipt.memo_type, 'text');
  assert.equal(receipt.operation_count, 2);
  assert.equal(receipt.explorer_url, `${TESTNET.explorer}/tx/${tx_hash}`);
  assert.ok(receipt.checks.every((c) => c.pass));
  assert.equal(receipt.source_account, payer.publicKey());
  assert.equal(tx.signatures.length, 1);
  assert.equal(horizon.record.signed, 1);
  assert.equal(tx.signatures.length, 1);
});

test('payRequest works with a plain SEP-7 URI (no request id -> single payment op)', async () => {
  const payer = Keypair.random();
  const request = createRequest({ destination: DEST, amount: '1', description: 'from a link' });
  const horizon = mockHorizon();
  const { receipt } = await payRequest({ request: request.uri, secret: payer.secret(), horizon });
  assert.equal(receipt.valid, true);
  assert.equal(receipt.operation_count, 1);
  assert.equal(receipt.request_id, null);
  assert.equal(receipt.checks.some((c) => c.name === 'request_binding'), false);
});

test('payRequest refuses expired, unbounded or mainnet requests without touching the network', async () => {
  const payer = Keypair.random();
  let touched = false;
  const horizon = {
    account: async () => {
      touched = true;
      throw new Error('should not be called');
    },
  };
  const expired = createRequest({ destination: DEST, amount: '1', expiresIn: 60, now: new Date('2020-01-01T00:00:00Z') });
  await assert.rejects(() => payRequest({ request: expired, secret: payer.secret(), horizon }), /expired/);
  const noAmount = { ...createRequest({ destination: DEST, amount: '1' }), amount: null };
  await assert.rejects(() => payRequest({ request: noAmount, secret: payer.secret(), horizon }), /no fixed amount/);
  const mainnet = { ...createRequest({ destination: DEST, amount: '1' }), network_passphrase: 'Public Global Stellar Network ; September 2015' };
  await assert.rejects(() => payRequest({ request: mainnet, secret: payer.secret(), horizon }), /other than Stellar testnet/);
  await assert.rejects(() => payRequest({ request: createRequest({ destination: DEST, amount: '1' }), secret: '', horizon }), /secret key is required/);
  assert.equal(touched, false);
});

test('payRequest surfaces an invalid receipt when the chain says the payment failed', async () => {
  const payer = Keypair.random();
  const request = createRequest({ destination: DEST, amount: '12.5', id: 'AP-PAYTEST02' });
  // A failed tx would normally still expose no state changes; simulate Horizon reporting successful=false.
  const { receipt } = await payRequest({ request, secret: payer.secret(), horizon: mockHorizon({ successful: false }) });
  assert.equal(receipt.valid, false);
  assert.equal(receipt.checks.find((c) => c.name === 'transaction_successful').pass, false);
});

test('verifyTransaction rebuilds the same verdict from Horizon data', async () => {
  const payer = Keypair.random();
  const request = createRequest({ destination: DEST, amount: '12.5', id: 'AP-PAYTEST03' });
  const horizon = mockHorizon();
  const paid = await payRequest({ request, secret: payer.secret(), horizon });
  const verified = await verifyTransaction({ txHash: paid.tx_hash, request, horizon });
  assert.equal(verified.receipt.valid, true);
  assert.equal(verified.receipt.tx_hash, paid.tx_hash);
  assert.equal(verified.receipt.request_id, 'AP-PAYTEST03');
  // Against a different request (wrong amount) the same tx must not verify.
  const other = createRequest({ destination: DEST, amount: '13', id: 'AP-PAYTEST03' });
  const mismatch = await verifyTransaction({ txHash: paid.tx_hash, request: other, horizon });
  assert.equal(mismatch.receipt.valid, false);
  await assert.rejects(() => verifyTransaction({ txHash: 'not-a-hash', horizon }), /64 hex/);
  await assert.rejects(() => verifyTransaction({ txHash: 'b'.repeat(64), horizon }), /not found/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequest } from '../src/request.mjs';
import { buildReceipt, evaluateTransaction, horizonMemoType } from '../src/receipt.mjs';
import { TESTNET } from '../src/constants.mjs';

const PAYER = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const DEST = 'GAWJY2ZHGRH3XK6VEPN5USP7IGDJIP3CXIT56MQOH243744OTRPECULL';
const ISSUER = 'GB2W2IC6CGKDYRXO2ANAHCLMASY25GNW7D5E2SK2PHFXOZWGW6WKTDYN';

const request = createRequest({
  destination: DEST,
  amount: '12.5',
  memo: 'AP-RECEIPT01',
  memoType: 'MEMO_TEXT',
  id: 'AP-RECEIPT01',
  now: new Date('2026-12-25T03:59:00.000Z'),
  expiresIn: 600,
});

const tx = {
  hash: 'a'.repeat(64),
  ledger: 1234567,
  created_at: '2026-12-25T04:00:05.000Z',
  successful: true,
  source_account: PAYER,
  fee_account: PAYER,
  fee_charged: '200',
  max_fee: '200',
  memo_type: 'text',
  memo: 'AP-RECEIPT01',
  operation_count: 2,
  envelope_xdr: 'AAAA',
  result_xdr: 'AAAA',
};

const paymentOp = (overrides = {}) => ({
  id: '1',
  type: 'payment',
  from: PAYER,
  to: DEST,
  asset_type: 'native',
  amount: '12.5000000',
  source_account: PAYER,
  ...overrides,
});

const bindingOp = (name = 'apreq.AP-RECEIPT01', value = 'AP-RECEIPT01') => ({
  id: '2',
  type: 'manage_data',
  name,
  value: Buffer.from(value, 'utf8').toString('base64'),
  source_account: PAYER,
});

test('valid payment with matching memo and binding produces a valid receipt', () => {
  const evaluation = evaluateTransaction(tx, [paymentOp(), bindingOp()], request);
  assert.equal(evaluation.valid, true);
  assert.equal(evaluation.checks.length, 6);
  assert.ok(evaluation.checks.every((c) => c.pass));
  assert.equal(evaluation.matched_total, '12.5000000');
  assert.equal(evaluation.matched_total_stroops, '125000000');
  assert.equal(evaluation.data_writes[0].name, 'apreq.AP-RECEIPT01');
  assert.equal(evaluation.data_writes[0].value, 'AP-RECEIPT01');
});

test('an external wallet payment without the manageData binding is still valid', () => {
  const evaluation = evaluateTransaction(tx, [paymentOp()], request);
  assert.equal(evaluation.valid, true);
  const binding = evaluation.checks.find((c) => c.name === 'request_binding');
  assert.equal(binding.required, false);
  assert.equal(binding.pass, false);
});

test('overpayment and split payments satisfy the requested amount', () => {
  const over = evaluateTransaction(tx, [paymentOp({ amount: '20.0000000' })], request);
  assert.equal(over.valid, true);
  assert.equal(over.matched_total, '20.0000000');
  // 12.4999999 + 0.0000001 === 12.5000000 exactly
  const split = evaluateTransaction(tx, [paymentOp({ amount: '12.4999999' }), paymentOp({ id: '3', amount: '0.0000001' })], request);
  assert.equal(split.valid, true);
  assert.equal(split.matched_count, 2);
});

test('underpayment fails the amount check', () => {
  const evaluation = evaluateTransaction(tx, [paymentOp({ amount: '12.4999999' })], request);
  assert.equal(evaluation.valid, false);
  assert.equal(evaluation.checks.find((c) => c.name === 'payment_amount_at_least').pass, false);
});

test('wrong memo, wrong destination or wrong asset fails', () => {
  const wrongMemo = evaluateTransaction({ ...tx, memo: 'SOMEONE-ELSE' }, [paymentOp()], request);
  assert.equal(wrongMemo.valid, false);
  assert.equal(wrongMemo.checks.find((c) => c.name === 'memo_matches').pass, false);

  const wrongDest = evaluateTransaction(tx, [paymentOp({ to: PAYER })], request);
  assert.equal(wrongDest.valid, false);
  assert.equal(wrongDest.checks.find((c) => c.name === 'payment_to_destination').pass, false);

  const wrongAsset = evaluateTransaction(tx, [paymentOp({ asset_type: 'credit_alphanum4', asset_code: 'AQUA', asset_issuer: ISSUER })], request);
  assert.equal(wrongAsset.valid, false);
  assert.equal(wrongAsset.checks.find((c) => c.name === 'payment_amount_at_least').pass, false);
});

test('issued-asset requests require the exact code and issuer', () => {
  const issued = createRequest({ destination: DEST, amount: '5', asset: `AQUA:${ISSUER}`, id: 'AP-ISSUED001', now: new Date('2026-12-25T03:59:00.000Z') });
  const issuedTx = { ...tx, memo: 'AP-ISSUED001' };
  const good = evaluateTransaction(issuedTx, [{ id: '1', type: 'payment', from: PAYER, to: DEST, asset_type: 'credit_alphanum4', asset_code: 'AQUA', asset_issuer: ISSUER, amount: '5.0000000' }], issued);
  assert.equal(good.valid, true);
  const wrongIssuer = evaluateTransaction(issuedTx, [{ id: '1', type: 'payment', from: PAYER, to: DEST, asset_type: 'credit_alphanum4', asset_code: 'AQUA', asset_issuer: DEST, amount: '5.0000000' }], issued);
  assert.equal(wrongIssuer.valid, false);
  const native = evaluateTransaction(issuedTx, [paymentOp({ amount: '5.0000000' })], issued);
  assert.equal(native.valid, false);
});

test('failed transactions and late payments are rejected', () => {
  assert.equal(evaluateTransaction({ ...tx, successful: false }, [paymentOp()], request).valid, false);
  const late = evaluateTransaction({ ...tx, created_at: '2026-12-25T04:09:01.000Z' }, [paymentOp()], request);
  assert.equal(late.valid, false);
  assert.equal(late.checks.find((c) => c.name === 'within_validity_window').pass, false);
});

test('without a request only the success flag is checked', () => {
  const evaluation = evaluateTransaction(tx, [paymentOp()], null);
  assert.equal(evaluation.valid, true);
  assert.equal(evaluation.checks.length, 1);
  assert.equal(evaluation.matched_total, '0.0000000');
});

test('buildReceipt emits a portable receipt', () => {
  const evaluation = evaluateTransaction(tx, [paymentOp(), bindingOp()], request);
  const receipt = buildReceipt({
    tx,
    operations: [paymentOp(), bindingOp()],
    request,
    evaluation,
    horizonUrl: TESTNET.horizon,
    explorerBase: TESTNET.explorer,
    now: new Date('2026-12-25T04:00:10.000Z'),
  });
  assert.equal(receipt.valid, true);
  assert.equal(receipt.tx_hash, tx.hash);
  assert.equal(receipt.receipt_id, `RCPT-${'A'.repeat(16)}`);
  assert.equal(receipt.explorer_url, `${TESTNET.explorer}/tx/${tx.hash}`);
  assert.equal(receipt.horizon_url, `${TESTNET.horizon}/transactions/${tx.hash}`);
  assert.equal(receipt.request_id, 'AP-RECEIPT01');
  assert.equal(receipt.request.amount, '12.5000000');
  assert.equal(receipt.checks.length, 6);
  assert.equal(receipt.verified_at, '2026-12-25T04:00:10.000Z');
  assert.equal(receipt.tx_envelope_xdr, 'AAAA');
  assert.equal(receipt.payments[0].amount, '12.5000000');
  assert.match(receipt.verifier, /^stellar-agent-pay@/);
  assert.equal(JSON.parse(JSON.stringify(receipt)).valid, true);
});

test('memo type mapping matches Horizon vocabulary', () => {
  assert.equal(horizonMemoType('MEMO_TEXT'), 'text');
  assert.equal(horizonMemoType('MEMO_ID'), 'id');
  assert.equal(horizonMemoType('MEMO_HASH'), 'hash');
  assert.equal(horizonMemoType('MEMO_RETURN'), 'return');
  assert.equal(horizonMemoType('MEMO_NONE'), 'none');
});

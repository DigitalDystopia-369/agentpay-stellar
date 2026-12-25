import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequest, isExpired, normalizeRequestObject, parseRequestInput, requestFromUri } from '../src/request.mjs';

const DEST = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const ISSUER = 'GB2W2IC6CGKDYRXO2ANAHCLMASY25GNW7D5E2SK2PHFXOZWGW6WKTDYN';
const NOW = new Date('2026-12-25T04:00:00.000Z');

test('createRequest produces a canonical, self-describing request', () => {
  const request = createRequest({ destination: DEST, amount: '25', description: 'Design sprint', now: NOW, expiresIn: 900, id: 'AP-TEST0001' });
  assert.equal(request.id, 'AP-TEST0001');
  assert.equal(request.amount, '25.0000000');
  assert.equal(request.memo, 'AP-TEST0001');
  assert.equal(request.memo_type, 'MEMO_TEXT');
  assert.equal(request.network, 'testnet');
  assert.equal(request.created_at, '2026-12-25T04:00:00.000Z');
  assert.equal(request.expires_at, '2026-12-25T04:15:00.000Z');
  assert.match(request.uri, /^web\+stellar:pay\?destination=G/);

  const fromUri = requestFromUri(request.uri);
  assert.equal(fromUri.destination, request.destination);
  assert.equal(fromUri.amount, request.amount);
  assert.deepEqual(fromUri.asset, request.asset);
  assert.equal(fromUri.memo, request.memo);
  assert.equal(fromUri.memo_type, 'MEMO_TEXT');
  assert.equal(fromUri.description, 'Design sprint');
  assert.equal(fromUri.expires_at, request.expires_at);
});

test('a SEP-7 URI alone is enough to pay and verify', () => {
  const request = createRequest({ destination: DEST, amount: '0.5', asset: `USDX:${ISSUER}`, now: NOW, description: 'API credits' });
  const parsed = parseRequestInput(request.uri);
  assert.equal(parsed.id, null);
  assert.equal(parsed.amount, '0.5000000');
  assert.deepEqual(parsed.asset, { type: 'credit_alphanum4', code: 'USDX', issuer: ISSUER });
  assert.equal(normalizeRequestObject(parsed).asset.issuer, ISSUER);
});

test('text memos are limited to 28 UTF-8 bytes', () => {
  assert.throws(() => createRequest({ destination: DEST, amount: '1', memo: 'x'.repeat(29) }), /<= 28 bytes/);
  // 10 CJK characters = 30 UTF-8 bytes, even though String#length is 10
  assert.throws(() => createRequest({ destination: DEST, amount: '1', memo: '付款请求编号一二三四五六' }), /<= 28 bytes/);
  const ok = createRequest({ destination: DEST, amount: '1', memo: '发票一二三' });
  assert.equal(ok.memo, '发票一二三');
});

test('expiry and network guards', () => {
  const request = createRequest({ destination: DEST, amount: '1', now: NOW, expiresIn: 60 });
  assert.equal(isExpired(request, new Date(NOW.getTime() + 59_000)), false);
  assert.equal(isExpired(request, new Date(NOW.getTime() + 61_000)), true);
  assert.throws(() => createRequest({ destination: DEST, amount: '1', network: 'public' }), /only the Stellar testnet/);
  assert.throws(() => normalizeRequestObject({ ...request, network_passphrase: 'Public Global Stellar Network ; September 2015' }), /other than Stellar testnet/);
  assert.throws(() => requestFromUri('web+stellar:pay?destination=' + DEST + '&amount=1&network_passphrase=' + encodeURIComponent('Public Global Stellar Network ; September 2015')), /other than Stellar testnet/);
});

test('inline JSON and bad input are handled', () => {
  const request = createRequest({ destination: DEST, amount: '3', id: 'AP-INLINE01' });
  const parsed = parseRequestInput(JSON.stringify(request));
  assert.equal(parsed.id, 'AP-INLINE01');
  assert.equal(parsed.amount, '3.0000000');
  assert.throws(() => parseRequestInput('{not json'), /JSON/);
  assert.throws(() => parseRequestInput(''), /missing payment request/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeSep7Pay, encodeSep7Pay } from '../src/sep7.mjs';
import { TESTNET_PASSPHRASE } from '../src/constants.mjs';

const DEST = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const ISSUER = 'GB2W2IC6CGKDYRXO2ANAHCLMASY25GNW7D5E2SK2PHFXOZWGW6WKTDYN';

test('native XLM pay URI omits asset_code and round-trips', () => {
  const uri = encodeSep7Pay({
    destination: DEST,
    amount: '12.5000000',
    memo: 'AP-1234',
    msg: 'Invoice #42 — coffee',
    originDomain: 'agentpay.example',
  });
  assert.match(uri, /^web\+stellar:pay\?/);
  assert.doesNotMatch(uri, /asset_code/);
  assert.match(uri, /network_passphrase=Test\+SDF\+Network/);
  const decoded = decodeSep7Pay(uri);
  assert.equal(decoded.destination, DEST);
  assert.equal(decoded.amount, '12.5000000');
  assert.deepEqual(decoded.asset, { type: 'native', code: 'XLM', issuer: null });
  assert.equal(decoded.memo, 'AP-1234');
  assert.equal(decoded.memo_type, 'MEMO_TEXT');
  assert.equal(decoded.description, 'Invoice #42 — coffee');
  assert.equal(decoded.network_passphrase, TESTNET_PASSPHRASE);
  assert.equal(decoded.origin_domain, 'agentpay.example');
});

test('issued assets carry code and issuer through the URI', () => {
  const uri = encodeSep7Pay({ destination: DEST, amount: '5', asset: `AQUA:${ISSUER}`, memo: '777', memoType: 'MEMO_ID' });
  const decoded = decodeSep7Pay(uri);
  assert.deepEqual(decoded.asset, { type: 'credit_alphanum4', code: 'AQUA', issuer: ISSUER });
  assert.equal(decoded.memo_type, 'MEMO_ID');
  assert.equal(decoded.memo, '777');
});

test('decoder rejects malformed URIs', () => {
  assert.throws(() => decodeSep7Pay('https://example.com'), /not a SEP-7 pay URI/);
  assert.throws(() => decodeSep7Pay('web+stellar:pay?amount=1'), /missing "destination"/);
  assert.throws(() => decodeSep7Pay('web+stellar:pay?destination=' + DEST + '&asset_code=AQUA'), /both asset_code and asset_issuer/);
});

import { parseAsset } from './asset.mjs';
import { TESTNET_PASSPHRASE } from './constants.mjs';

export const SEP7_PAY_PREFIX = 'web+stellar:pay?';

/**
 * Encode a SEP-7 "pay" request URI.
 * https://stellar.org/protocol/sep-7 — native XLM omits asset_code/asset_issuer.
 */
export function encodeSep7Pay({
  destination,
  amount,
  asset = 'XLM',
  memo,
  memoType = 'MEMO_TEXT',
  msg,
  networkPassphrase = TESTNET_PASSPHRASE,
  originDomain,
  callback,
  expiration,
}) {
  if (!/^G[A-Z2-7]{55}$/.test(destination ?? '')) throw new Error('destination must be a Stellar G... address');
  const assetDesc = parseAsset(asset);
  const params = new URLSearchParams();
  params.set('destination', destination);
  if (amount !== undefined && amount !== null && amount !== '') params.set('amount', String(amount));
  if (assetDesc.type !== 'native') {
    params.set('asset_code', assetDesc.code);
    params.set('asset_issuer', assetDesc.issuer);
  }
  if (memo !== undefined && memo !== null && memo !== '' && memoType !== 'MEMO_NONE') {
    params.set('memo', String(memo));
    params.set('memo_type', memoType);
  }
  if (msg) params.set('msg', String(msg));
  if (networkPassphrase) params.set('network_passphrase', networkPassphrase);
  if (originDomain) params.set('origin_domain', originDomain);
  if (callback) params.set('callback', callback);
  if (expiration) params.set('expiration', expiration);
  return SEP7_PAY_PREFIX + params.toString();
}

/** Decode a SEP-7 pay URI into a plain object (no network access). */
export function decodeSep7Pay(uri) {
  if (typeof uri !== 'string' || !uri.startsWith(SEP7_PAY_PREFIX)) {
    throw new Error('not a SEP-7 pay URI (expected it to start with "web+stellar:pay?")');
  }
  const params = new URLSearchParams(uri.slice(SEP7_PAY_PREFIX.length));
  const get = (key) => {
    const value = params.get(key);
    return value === null || value === '' ? undefined : value;
  };
  const destination = get('destination');
  if (!destination) throw new Error('SEP-7 URI is missing "destination"');
  let asset = 'XLM';
  const code = get('asset_code');
  const issuer = get('asset_issuer');
  if (code || issuer) {
    if (!code || !issuer) throw new Error('SEP-7 URI must include both asset_code and asset_issuer');
    asset = parseAsset(`${code}:${issuer}`);
  }
  const memo = get('memo');
  return {
    destination,
    amount: get('amount') ?? null,
    asset: parseAsset(asset),
    memo: memo ?? null,
    memo_type: memo ? (get('memo_type') ?? 'MEMO_TEXT') : 'MEMO_NONE',
    description: get('msg') ?? '',
    network_passphrase: get('network_passphrase') ?? null,
    origin_domain: get('origin_domain') ?? null,
    callback: get('callback') ?? null,
    expiration: get('expiration') ?? null,
  };
}

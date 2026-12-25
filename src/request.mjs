import { randomBytes } from 'node:crypto';
import { normalizeAmount } from './amount.mjs';
import { parseAsset } from './asset.mjs';
import { MAX_MEMO_TEXT_BYTES, TESTNET, TESTNET_PASSPHRASE } from './constants.mjs';
import { decodeSep7Pay, encodeSep7Pay } from './sep7.mjs';

const ADDRESS_RE = /^G[A-Z2-7]{55}$/;
const MEMO_TYPES = new Set(['MEMO_TEXT', 'MEMO_ID', 'MEMO_HASH', 'MEMO_RETURN', 'MEMO_NONE']);

export function newRequestId() {
  return `AP-${randomBytes(8).toString('hex').toUpperCase()}`;
}

/**
 * Create a self-describing payment request with a SEP-7 URI attached.
 * The request is pure data — no keys, no network calls.
 */
export function createRequest({
  destination,
  amount,
  asset = 'XLM',
  memo,
  memoType,
  description = '',
  callback,
  originDomain,
  expiresIn = 3600,
  id,
  now = new Date(),
  network = 'testnet',
}) {
  if (network !== 'testnet') throw new Error('only the Stellar testnet is supported');
  if (!ADDRESS_RE.test(destination ?? '')) throw new Error('destination must be a Stellar G... address');
  const requestId = id ?? newRequestId();
  if (!/^[A-Za-z0-9._-]{4,40}$/.test(requestId)) throw new Error('id must be 4-40 chars of [A-Za-z0-9._-]');
  const normalizedAmount = normalizeAmount(amount);
  const assetDesc = parseAsset(asset);
  const resolvedMemo = memo ?? requestId;
  const resolvedMemoType = memoType ?? (resolvedMemo === '' ? 'MEMO_NONE' : 'MEMO_TEXT');
  if (!MEMO_TYPES.has(resolvedMemoType)) throw new Error(`unsupported memo type "${resolvedMemoType}"`);
  validateMemo(resolvedMemoType, resolvedMemo);
  if (typeof description !== 'string' || description.length > 300) throw new Error('description must be <= 300 characters');
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) throw new Error('expiresIn must be a positive number of seconds');

  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + Math.round(expiresIn * 1000)).toISOString();
  const request = {
    version: 1,
    id: requestId,
    network: 'testnet',
    network_passphrase: TESTNET.passphrase,
    destination,
    amount: normalizedAmount,
    asset: assetDesc,
    memo: resolvedMemo,
    memo_type: resolvedMemoType,
    description,
    created_at: createdAt,
    expires_at: expiresAt,
  };
  request.uri = encodeSep7Pay({
    destination,
    amount: normalizedAmount,
    asset: assetDesc,
    memo: resolvedMemoType === 'MEMO_NONE' ? undefined : resolvedMemo,
    memoType: resolvedMemoType,
    msg: description || undefined,
    networkPassphrase: TESTNET_PASSPHRASE,
    originDomain,
    callback,
    expiration: expiresAt,
  });
  if (originDomain) request.origin_domain = originDomain;
  if (callback) request.callback = callback;
  return request;
}

export function validateMemo(memoType, memo) {
  if (memoType === 'MEMO_TEXT') {
    if (typeof memo !== 'string') throw new Error('text memo must be a string');
    const bytes = Buffer.byteLength(memo, 'utf8');
    if (bytes > MAX_MEMO_TEXT_BYTES) throw new Error(`text memo must be <= ${MAX_MEMO_TEXT_BYTES} bytes (got ${bytes})`);
  } else if (memoType === 'MEMO_ID') {
    if (!/^\d{1,20}$/.test(String(memo)) || BigInt(memo) > 18446744073709551615n) {
      throw new Error('id memo must be an unsigned 64-bit integer');
    }
  } else if (memoType === 'MEMO_HASH' || memoType === 'MEMO_RETURN') {
    if (!/^[0-9a-fA-F]{64}$/.test(String(memo))) throw new Error(`${memoType} must be 32 bytes of hex`);
  }
  return true;
}

export function isExpired(request, now = new Date()) {
  return Boolean(request.expires_at) && new Date(request.expires_at).getTime() < now.getTime();
}

/** Turn a decoded SEP-7 URI into the same shape as createRequest() output. */
export function requestFromUri(uri) {
  const decoded = decodeSep7Pay(uri);
  const passphrase = decoded.network_passphrase ?? TESTNET.passphrase;
  if (passphrase !== TESTNET.passphrase) throw new Error('SEP-7 URI targets a network other than Stellar testnet');
  const amount = decoded.amount === null ? null : normalizeAmount(decoded.amount);
  const request = {
    version: 1,
    id: null,
    network: 'testnet',
    network_passphrase: passphrase,
    destination: decoded.destination,
    amount,
    asset: decoded.asset,
    memo: decoded.memo,
    memo_type: decoded.memo ? decoded.memo_type : 'MEMO_NONE',
    description: decoded.description ?? '',
    created_at: null,
    expires_at: decoded.expiration ?? null,
    uri,
  };
  if (request.memo_type !== 'MEMO_NONE') validateMemo(request.memo_type, request.memo ?? '');
  return request;
}

/** Parse a request from a file path, JSON string, or SEP-7 URI string. */
export function parseRequestInput(input, { readFileSync } = {}) {
  if (typeof input !== 'string' || input.trim() === '') throw new Error('missing payment request');
  const text = input.trim();
  if (text.startsWith('web+stellar:')) return requestFromUri(text);
  if (text.startsWith('{')) return normalizeRequestObject(JSON.parse(text));
  if (!readFileSync) throw new Error('file input is not available in this context');
  const raw = readFileSync(text, 'utf8');
  const trimmed = raw.trim();
  if (trimmed.startsWith('web+stellar:')) return requestFromUri(trimmed);
  return normalizeRequestObject(JSON.parse(trimmed));
}

/** Validate the fields we rely on when paying/verifying a stored request. */
export function normalizeRequestObject(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('payment request must be a JSON object');
  if (!ADDRESS_RE.test(obj.destination ?? '')) throw new Error('request.destination is not a Stellar G... address');
  if (obj.amount !== null && obj.amount !== undefined) normalizeAmount(obj.amount);
  const asset = parseAsset(obj.asset ?? 'XLM');
  const passphrase = obj.network_passphrase ?? TESTNET.passphrase;
  if (passphrase !== TESTNET.passphrase) throw new Error('payment request targets a network other than Stellar testnet');
  const memoType = obj.memo_type ?? (obj.memo ? 'MEMO_TEXT' : 'MEMO_NONE');
  if (!MEMO_TYPES.has(memoType)) throw new Error(`unsupported memo type "${memoType}"`);
  if (memoType !== 'MEMO_NONE') validateMemo(memoType, obj.memo ?? '');
  return {
    ...obj,
    version: obj.version ?? 1,
    id: obj.id ?? null,
    network: 'testnet',
    network_passphrase: passphrase,
    asset,
    memo_type: memoType,
    amount: obj.amount === null || obj.amount === undefined ? null : normalizeAmount(obj.amount),
  };
}

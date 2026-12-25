const ISSUER_RE = /^G[A-Z2-7]{55}$/;
const CODE_RE = /^[A-Za-z0-9]{1,12}$/;

export const NATIVE_ASSET = Object.freeze({ type: 'native', code: 'XLM', issuer: null });

/**
 * Accepts "XLM" / "native" or "CODE:ISSUER" and returns the canonical asset
 * descriptor used in requests, receipts and the SEP-7 URI.
 */
export function parseAsset(input = 'XLM') {
  if (input && typeof input === 'object') {
    if (input.type === 'native') return { ...NATIVE_ASSET };
    const code = String(input.code ?? '');
    const issuer = String(input.issuer ?? '');
    if (!CODE_RE.test(code) || !ISSUER_RE.test(issuer)) throw new Error('invalid asset descriptor');
    return { type: `credit_alphanum${code.length <= 4 ? 4 : 12}`, code, issuer };
  }
  const text = String(input ?? 'XLM').trim();
  if (text === '' || text.toUpperCase() === 'XLM' || text.toLowerCase() === 'native') {
    return { ...NATIVE_ASSET };
  }
  const parts = text.split(':');
  if (parts.length !== 2) throw new Error('asset must be "XLM" or "CODE:ISSUER"');
  const [code, issuer] = parts;
  if (!CODE_RE.test(code)) throw new Error(`invalid asset code "${code}"`);
  if (code.toUpperCase() === 'XLM') throw new Error('XLM cannot be issued as a custom asset');
  if (!ISSUER_RE.test(issuer)) throw new Error(`invalid asset issuer "${issuer}"`);
  return { type: `credit_alphanum${code.length <= 4 ? 4 : 12}`, code, issuer };
}

export function assetLabel(asset) {
  return asset.type === 'native' ? 'XLM' : `${asset.code}:${asset.issuer}`;
}

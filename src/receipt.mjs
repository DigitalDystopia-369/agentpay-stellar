import { assetLabel, parseAsset } from './asset.mjs';
import { fromStroops, sumAmounts, toStroops } from './amount.mjs';
import { dataKeyFor, TOOL_NAME, TOOL_VERSION } from './constants.mjs';

const HORIZON_MEMO_TYPES = {
  MEMO_TEXT: 'text',
  MEMO_ID: 'id',
  MEMO_HASH: 'hash',
  MEMO_RETURN: 'return',
  MEMO_NONE: 'none',
};

export function horizonMemoType(memoType) {
  return HORIZON_MEMO_TYPES[String(memoType ?? 'MEMO_NONE').toUpperCase()] ?? String(memoType).toLowerCase();
}

export function assetMatches(expected, payment) {
  const want = parseAsset(expected ?? 'XLM');
  if (want.type === 'native') return payment.asset_type === 'native';
  return (
    (payment.asset_type === 'credit_alphanum4' || payment.asset_type === 'credit_alphanum12') &&
    payment.asset_code === want.code &&
    payment.asset_issuer === want.issuer
  );
}

export function normalizePayment(op) {
  return {
    id: op.id ?? null,
    from: op.from ?? op.source_account ?? null,
    to: op.to ?? null,
    asset_type: op.asset_type ?? null,
    asset_code: op.asset_code ?? null,
    asset_issuer: op.asset_issuer ?? null,
    asset: op.asset_type === 'native' ? 'XLM' : `${op.asset_code ?? '?'}:${op.asset_issuer ?? ''}`,
    amount: op.amount ?? null,
    source_account: op.source_account ?? null,
  };
}

/**
 * Deterministic receipt logic. Pure function of (Horizon transaction record,
 * Horizon operations, optional payment request) — no network access.
 */
export function evaluateTransaction(tx, operations, request = null) {
  const ops = Array.isArray(operations) ? operations : operations?._embedded?.records ?? [];
  const payments = ops.filter((op) => op.type === 'payment').map(normalizePayment);
  const dataWrites = ops
    .filter((op) => op.type === 'manage_data')
    .map((op) => ({
      name: op.name,
      value: op.value == null ? null : Buffer.from(String(op.value), 'base64').toString('utf8'),
      value_base64: op.value ?? null,
      source_account: op.source_account ?? null,
    }));

  const checks = [];
  const add = (name, pass, detail, required = true) => checks.push({ name, required, pass: Boolean(pass), detail });
  add('transaction_successful', tx?.successful === true, tx?.successful === true ? 'Horizon reports successful=true' : 'transaction failed or is not yet confirmed');

  let matched = [];
  let matchedTotal = 0n;

  if (request) {
    const expectedMemoType = horizonMemoType(request.memo_type);
    const memoPass = tx?.memo_type === expectedMemoType && String(tx?.memo ?? '') === String(request.memo ?? '');
    add(
      'memo_matches',
      memoPass,
      memoPass
        ? `memo ${expectedMemoType} "${tx?.memo ?? ''}" matches the request`
        : `expected memo ${expectedMemoType} "${request.memo ?? ''}", transaction has ${tx?.memo_type} "${tx?.memo ?? ''}"`,
    );

    matched = payments.filter((p) => p.to === request.destination && assetMatches(request.asset, p));
    add(
      'payment_to_destination',
      matched.length > 0,
      matched.length > 0
        ? `${matched.length} payment operation(s) to ${request.destination} in ${assetLabel(request.asset)}`
        : `no ${assetLabel(request.asset)} payment to ${request.destination} found`,
    );

    if (request.amount === null || request.amount === undefined) {
      add('payment_amount_at_least', true, 'request has no fixed amount; any positive payment satisfies it');
      matched = matched.filter((p) => toStroops(p.amount) > 0n);
      matchedTotal = sumAmounts(matched.map((p) => p.amount));
    } else {
      matchedTotal = sumAmounts(matched.map((p) => p.amount));
      const required = toStroops(request.amount);
      add(
        'payment_amount_at_least',
        matchedTotal >= required,
        `${fromStroops(matchedTotal)} ${assetLabel(request.asset)} paid vs ${request.amount} requested`,
      );
    }

    if (request.expires_at) {
      const closedAt = Date.parse(tx?.created_at ?? '');
      const expiresAt = Date.parse(request.expires_at);
      const within = Number.isFinite(closedAt) && Number.isFinite(expiresAt) && closedAt <= expiresAt;
      add('within_validity_window', within, within ? `closed ${tx.created_at} before expiry ${request.expires_at}` : `closed ${tx?.created_at ?? 'unknown'} after expiry ${request.expires_at}`);
    } else {
      add('within_validity_window', true, 'request has no expiry');
    }

    if (request.id) {
      const key = dataKeyFor(request.id);
      const binding = dataWrites.find((d) => d.name === key && d.value === request.id);
      add(
        'request_binding',
        Boolean(binding),
        binding ? `account data entry ${key} binds this payment to request ${request.id}` : `optional data entry ${key} not present (external wallet payment?)`,
        false,
      );
    }
  }

  const valid = checks.filter((c) => c.required).every((c) => c.pass);
  return {
    valid,
    checks,
    payments,
    matched_count: matched.length,
    matched_total: fromStroops(matchedTotal),
    matched_total_stroops: matchedTotal.toString(),
    data_writes: dataWrites,
  };
}

/** Assemble the portable, JSON-serializable receipt. */
export function buildReceipt({ tx, operations, request = null, evaluation, horizonUrl, explorerBase, network = 'testnet', now = new Date() }) {
  const txHash = tx.hash ?? tx.id;
  if (!txHash) throw new Error('transaction record has no hash');
  const evaluated = evaluation ?? evaluateTransaction(tx, operations, request);
  return {
    receipt_version: 1,
    receipt_id: `RCPT-${String(txHash).slice(0, 16).toUpperCase()}`,
    valid: evaluated.valid,
    network,
    network_passphrase: request?.network_passphrase ?? 'Test SDF Network ; September 2015',
    tx_hash: txHash,
    ledger: tx.ledger ?? tx.ledger_attr ?? null,
    closed_at: tx.created_at ?? null,
    verified_at: now.toISOString(),
    explorer_url: `${String(explorerBase).replace(/\/+$/, '')}/tx/${txHash}`,
    horizon_url: `${String(horizonUrl).replace(/\/+$/, '')}/transactions/${txHash}`,
    source_account: tx.source_account ?? null,
    fee_account: tx.fee_account ?? tx.fee_payer ?? null,
    fee_charged: tx.fee_charged ?? null,
    max_fee: tx.max_fee ?? null,
    successful: tx.successful === true,
    memo_type: tx.memo_type ?? 'none',
    memo: tx.memo ?? null,
    operation_count: tx.operation_count ?? null,
    request_id: request?.id ?? null,
    request,
    matched_total: evaluated.matched_total,
    matched_total_stroops: evaluated.matched_total_stroops,
    payments: evaluated.payments,
    data_writes: evaluated.data_writes,
    checks: evaluated.checks,
    tx_envelope_xdr: tx.envelope_xdr ?? null,
    tx_result_xdr: tx.result_xdr ?? null,
    verifier: `${TOOL_NAME}@${TOOL_VERSION}`,
  };
}

import { Account, Asset, BASE_FEE, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { TESTNET } from './constants.mjs';
import { HorizonClient } from './horizon.mjs';
import { normalizeRequestObject, parseRequestInput } from './request.mjs';
import { buildReceipt, evaluateTransaction, horizonMemoType } from './receipt.mjs';

/** Map our request memo type onto the SDK Memo object. */
export function memoFromRequest(request) {
  const memo = request.memo;
  switch (request.memo_type ?? 'MEMO_NONE') {
    case 'MEMO_TEXT':
      return Memo.text(memo);
    case 'MEMO_ID':
      return Memo.id(String(memo));
    case 'MEMO_HASH':
      return Memo.hash(memo);
    case 'MEMO_RETURN':
      return Memo.return(memo);
    default:
      return Memo.none();
  }
}

export function sdkAsset(asset) {
  return asset.type === 'native' ? Asset.native() : new Asset(asset.code, asset.issuer);
}

/**
 * Build (but do not sign) the payment transaction for a request.
 * Operation 1: payment of the requested asset.
 * Operation 2 (when the request has an id): manageData `apreq.<id>` = `<id>`
 * on the payer's own account, atomically binding the payment to the request.
 */
export function buildPaymentTransaction({ request, sourceAccount, timeoutSeconds = 180 }) {
  const builder = new TransactionBuilder(sourceAccount, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({
        destination: request.destination,
        asset: sdkAsset(request.asset),
        amount: request.amount,
      }),
    )
    .addMemo(memoFromRequest(request));
  if (request.id) {
    builder.addOperation(Operation.manageData({ name: `apreq.${request.id}`, value: request.id }));
  }
  return builder.setTimeout(timeoutSeconds).build();
}

/**
 * End-to-end payment: build -> sign -> submit -> fetch -> verify -> receipt.
 * Only the Stellar testnet is accepted.
 */
export async function payRequest({ request, secret, horizon, timeoutSeconds = 180, now = new Date() }) {
  if (!secret) throw new Error('a testnet secret key is required (--secret-env / --secret-file / STELLAR_SECRET)');
  const req = typeof request === 'string' ? parseRequestInput(request) : normalizeRequestObject(request);
  if (req.network_passphrase !== Networks.TESTNET) throw new Error('refusing to pay: only the Stellar testnet is supported');
  if (req.amount === null || req.amount === undefined) {
    throw new Error('refusing to pay: the request has no fixed amount (unbounded payment)');
  }
  if (req.expires_at && Date.parse(req.expires_at) < now.getTime()) {
    throw new Error(`payment request ${req.id ?? ''} expired at ${req.expires_at}`);
  }

  const client = horizon ?? new HorizonClient();
  const keypair = Keypair.fromSecret(secret);
  const account = await client.account(keypair.publicKey());
  const source = new Account(account.account_id ?? account.id ?? keypair.publicKey(), String(account.sequence));
  const tx = buildPaymentTransaction({ request: req, sourceAccount: source, timeoutSeconds });
  tx.sign(keypair);

  const localHash = Buffer.from(tx.hash()).toString('hex');
  const submitted = await client.submit(tx.toXDR());
  const returnedHash = submitted?.hash ?? localHash;
  if (returnedHash !== localHash) {
    throw new Error(`Horizon returned hash ${returnedHash} but the signed envelope hashes to ${localHash}`);
  }

  const [txRecord, ops] = await Promise.all([client.transaction(localHash), client.operations(localHash)]);
  const record = txRecord ?? submitted;
  if ((record.hash ?? record.id) !== localHash) throw new Error('Horizon transaction record hash does not match the signed envelope');

  const evaluation = evaluateTransaction(record, ops, req);
  const receipt = buildReceipt({
    tx: record,
    operations: ops,
    request: req,
    evaluation,
    horizonUrl: client.url ?? TESTNET.horizon,
    explorerBase: client.explorerBase ?? TESTNET.explorer,
    network: 'testnet',
    now,
  });
  return { receipt, tx, tx_hash: localHash, local_hash: localHash, memo_type: horizonMemoType(req.memo_type) };
}

/** Verify an already-submitted transaction against an optional request. */
export async function verifyTransaction({ txHash, request = null, horizon, now = new Date() }) {
  if (!/^[0-9a-fA-F]{64}$/.test(txHash ?? '')) throw new Error('tx hash must be 64 hex characters');
  const client = horizon ?? new HorizonClient();
  const tx = await client.transaction(txHash.toLowerCase());
  if (!tx) throw new Error(`transaction ${txHash} not found on ${client.url ?? TESTNET.horizon}`);
  const ops = await client.operations(txHash.toLowerCase());
  const req = request ? (typeof request === 'string' ? parseRequestInput(request) : normalizeRequestObject(request)) : null;
  const evaluation = evaluateTransaction(tx, ops, req);
  const receipt = buildReceipt({
    tx,
    operations: ops,
    request: req,
    evaluation,
    horizonUrl: client.url ?? TESTNET.horizon,
    explorerBase: client.explorerBase ?? TESTNET.explorer,
    network: 'testnet',
    now,
  });
  return { receipt, tx, ops };
}

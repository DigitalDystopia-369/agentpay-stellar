#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Keypair } from '@stellar/stellar-sdk';
import { TESTNET, TOOL_NAME, TOOL_VERSION } from './constants.mjs';
import { HorizonClient } from './horizon.mjs';
import { payRequest, verifyTransaction } from './pay.mjs';
import { createRequest, normalizeRequestObject, parseRequestInput } from './request.mjs';

const USAGE = `${TOOL_NAME} ${TOOL_VERSION} — payment requests, payments and verifiable receipts for AI agents on Stellar testnet

USAGE
  agentpay <command> [options]

COMMANDS
  doctor                         Check Horizon testnet + Friendbot reachability
  wallet [--fund] [--out FILE]   Create an ephemeral testnet keypair (optionally Friendbot-funded)
  request --to G... --amount N   Create a payment request + SEP-7 URI
          [--asset XLM|CODE:ISSUER] [--memo TEXT] [--description TEXT]
          [--expires SECONDS] [--id ID] [--origin-domain DOMAIN] [--callback URL] [--out FILE]
  inspect <file|URI|JSON>        Normalize a request from a file, SEP-7 URI or inline JSON
  pay <file|URI|JSON>            Pay a request: build -> sign -> submit -> verify -> receipt
          [--secret-env VAR]     Environment variable holding the secret (default STELLAR_SECRET)
          [--secret-file FILE]   File holding the secret, or a wallet JSON written by "wallet --out"
          [--out FILE]           Write the receipt JSON here
  verify <txhash> [--request FILE|URI] [--out FILE]
                                 Re-check a transaction on Horizon and emit a receipt

GLOBAL OPTIONS
  --horizon URL                  Override Horizon (default ${TESTNET.horizon})
  -h, --help                     Show this help

Testnet only. Output is JSON on stdout; diagnostics go to stderr.
Exit codes: 0 ok, 1 error, 2 receipt invalid.
`;

function fail(message) {
  process.stderr.write(`agentpay: ${message}\n`);
  process.exit(1);
}

function makeClient(values) {
  const options = {};
  if (values.horizon) options.url = values.horizon;
  return new HorizonClient(options);
}

function writeJson(path, value, mode) {
  const target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode });
  return target;
}

function loadRequestArg(arg) {
  if (!arg) throw new Error('missing payment request (file path, SEP-7 URI or inline JSON)');
  if (existsSync(arg)) return parseRequestInput(readFileSync(arg, 'utf8'));
  return parseRequestInput(arg);
}

function resolveSecret(values) {
  if (values['secret-file']) {
    const raw = readFileSync(values['secret-file'], 'utf8').trim();
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      const secret = parsed.secret_key ?? parsed.secret ?? parsed.secretKey;
      if (!secret) throw new Error(`no secret_key field in ${values['secret-file']}`);
      return secret;
    }
    return raw;
  }
  const envName = values['secret-env'] ?? 'STELLAR_SECRET';
  const secret = process.env[envName];
  if (!secret) throw new Error(`no secret found: set ${envName} or pass --secret-file FILE`);
  return secret.trim();
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        fund: { type: 'boolean' },
        out: { type: 'string' },
        to: { type: 'string' },
        amount: { type: 'string' },
        asset: { type: 'string' },
        memo: { type: 'string' },
        'memo-type': { type: 'string' },
        description: { type: 'string' },
        expires: { type: 'string' },
        id: { type: 'string' },
        'origin-domain': { type: 'string' },
        callback: { type: 'string' },
        'secret-file': { type: 'string' },
        'secret-env': { type: 'string' },
        horizon: { type: 'string' },
        request: { type: 'string' },
      },
    });
  } catch (error) {
    fail(error.message);
  }
  const { values, positionals } = parsed;
  if (values.help || positionals.length === 0) {
    process.stdout.write(USAGE);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const [command, ...rest] = positionals;

  switch (command) {
    case 'doctor': {
      const client = makeClient(values);
      const root = await client.root();
      let friendbotReachable = false;
      try {
        const response = await client.fetchImpl(TESTNET.friendbot, { signal: AbortSignal.timeout(15_000) });
        friendbotReachable = response.status < 500;
      } catch {
        friendbotReachable = false;
      }
      const ok = root.network_passphrase === TESTNET.passphrase;
      process.stdout.write(
        JSON.stringify(
          {
            ok,
            testnet_only: true,
            horizon: client.url,
            network_passphrase: root.network_passphrase ?? null,
            latest_ledger: root.history_latest_ledger ?? root.ingest_latest_ledger ?? null,
            protocol_version: root.current_protocol_version ?? null,
            friendbot_reachable: friendbotReachable,
          },
          null,
          2,
        ) + '\n',
      );
      if (!ok) process.exitCode = 1;
      return;
    }

    case 'wallet': {
      const pair = Keypair.random();
      const result = {
        network: 'testnet',
        public_key: pair.publicKey(),
        created_at: new Date().toISOString(),
        warning: 'Ephemeral testnet key. Never reuse it on mainnet or fund it with real assets.',
      };
      if (values.fund) result.funding = await makeClient(values).friendbot(pair.publicKey());
      if (values.out) {
        result.key_file = writeJson(values.out, { public_key: pair.publicKey(), secret_key: pair.secret(), network: 'testnet' }, 0o600);
      } else {
        result.secret_key = pair.secret();
      }
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      return;
    }

    case 'request': {
      if (!values.to) throw new Error('request requires --to G...');
      if (values.amount === undefined) throw new Error('request requires --amount N');
      const request = createRequest({
        destination: values.to,
        amount: values.amount,
        asset: values.asset ?? 'XLM',
        memo: values.memo,
        memoType: values['memo-type'],
        description: values.description ?? '',
        expiresIn: values.expires === undefined ? 3600 : Number(values.expires),
        id: values.id,
        originDomain: values['origin-domain'],
        callback: values.callback,
      });
      if (values.out) writeJson(values.out, request);
      process.stdout.write(JSON.stringify(request, null, 2) + '\n');
      return;
    }

    case 'inspect': {
      const request = normalizeRequestObject(loadRequestArg(rest[0]));
      process.stdout.write(JSON.stringify(request, null, 2) + '\n');
      return;
    }

    case 'pay': {
      const request = loadRequestArg(rest[0]);
      const secret = resolveSecret(values);
      const { receipt } = await payRequest({ request, secret, horizon: makeClient(values) });
      if (values.out) writeJson(values.out, receipt);
      process.stdout.write(JSON.stringify(receipt, null, 2) + '\n');
      if (!receipt.valid) {
        process.stderr.write('agentpay: receipt is NOT valid — see checks[]\n');
        process.exitCode = 2;
      }
      return;
    }

    case 'verify': {
      if (!rest[0]) throw new Error('verify requires a transaction hash');
      const request = values.request ? loadRequestArg(values.request) : null;
      const { receipt } = await verifyTransaction({ txHash: rest[0], request, horizon: makeClient(values) });
      if (values.out) writeJson(values.out, receipt);
      process.stdout.write(JSON.stringify(receipt, null, 2) + '\n');
      if (!receipt.valid) {
        process.stderr.write('agentpay: receipt is NOT valid — see checks[]\n');
        process.exitCode = 2;
      }
      return;
    }

    default:
      throw new Error(`unknown command "${command}" (run "agentpay --help")`);
  }
}

main().catch((error) => fail(error?.message ?? String(error)));

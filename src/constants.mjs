export const TOOL_NAME = 'stellar-agent-pay';
export const TOOL_VERSION = '1.0.0';

/** Stellar testnet passphrase. This toolkit is testnet-only by design. */
export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

export const TESTNET = Object.freeze({
  name: 'testnet',
  passphrase: TESTNET_PASSPHRASE,
  horizon: 'https://horizon-testnet.stellar.org',
  explorer: 'https://stellar.expert/explorer/testnet',
  friendbot: 'https://friendbot.stellar.org',
});

export const STROOPS_PER_UNIT = 10_000_000n;
export const MAX_MEMO_TEXT_BYTES = 28;

/** Account data entry written atomically with every payment this toolkit builds. */
export const DATA_KEY_PREFIX = 'apreq.';
export const dataKeyFor = (requestId) => `${DATA_KEY_PREFIX}${requestId}`;

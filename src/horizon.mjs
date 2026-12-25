import { TESTNET } from './constants.mjs';

export class HorizonError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'HorizonError';
    this.status = status;
    this.body = body;
  }
}

/**
 * Tiny dependency-free Horizon client built on WHATWG fetch.
 * Every method is injectable/mockable, which is what the unit tests exercise.
 */
export class HorizonClient {
  constructor({
    url = TESTNET.horizon,
    friendbotUrl = TESTNET.friendbot,
    explorerBase = TESTNET.explorer,
    fetchImpl = globalThis.fetch,
    timeoutMs = 25_000,
  } = {}) {
    this.url = url.replace(/\/+$/, '');
    this.friendbotUrl = friendbotUrl.replace(/\/+$/, '');
    this.explorerBase = explorerBase.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async #request(path, init = {}) {
    const response = await this.fetchImpl(this.url + path, {
      ...init,
      headers: { Accept: 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    if (!response.ok) {
      const codes = body?.extras?.result_codes;
      const reason = codes ? JSON.stringify(codes) : typeof body === 'string' ? body : JSON.stringify(body);
      throw new HorizonError(`Horizon ${response.status} on ${path}: ${reason}`.slice(0, 600), {
        status: response.status,
        body,
      });
    }
    return body;
  }

  root() {
    return this.#request('/');
  }

  account(accountId) {
    return this.#request(`/accounts/${encodeURIComponent(accountId)}`);
  }

  transaction(hash) {
    return this.#request(`/transactions/${encodeURIComponent(hash)}`);
  }

  operations(hash) {
    return this.#request(`/transactions/${encodeURIComponent(hash)}/operations?limit=200&order=asc`);
  }

  /** Submit a signed transaction envelope (base64 XDR). Returns the Horizon transaction record. */
  submit(signedXdr) {
    return this.#request('/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ tx: signedXdr }).toString(),
    });
  }

  /** Fund an account on testnet via Friendbot. Idempotent when already funded. */
  async friendbot(address) {
    const response = await this.fetchImpl(`${this.friendbotUrl}/?addr=${encodeURIComponent(address)}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await response.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    if (response.ok) {
      return { funded: true, transaction_hash: body?.hash ?? body?.hashCode ?? null, raw: body };
    }
    const detail = typeof body === 'object' && body ? body.detail : String(body);
    if (response.status === 400 && /already funded|already has|account already exists/i.test(String(detail))) {
      return { funded: false, already_funded: true, detail: String(detail), raw: body };
    }
    throw new HorizonError(`Friendbot ${response.status}: ${detail}`.slice(0, 400), { status: response.status, body });
  }
}

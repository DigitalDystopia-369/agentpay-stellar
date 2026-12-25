import { STROOPS_PER_UNIT } from './constants.mjs';

const AMOUNT_RE = /^(\d{1,12})(?:\.(\d{1,7}))?$/;

/** Convert a decimal XLM/asset amount string into integer stroops (BigInt). */
export function toStroops(value) {
  if (typeof value === 'number') value = String(value);
  if (typeof value !== 'string') throw new TypeError('amount must be a string or number');
  const match = AMOUNT_RE.exec(value.trim());
  if (!match) throw new Error(`invalid Stellar amount "${value}" (max 7 decimal places)`);
  const fraction = (match[2] ?? '').padEnd(7, '0');
  return BigInt(match[1]) * STROOPS_PER_UNIT + BigInt(fraction);
}

/** Convert integer stroops (BigInt|string|number) into a 7-decimal amount string. */
export function fromStroops(stroops) {
  let s = BigInt(stroops);
  const negative = s < 0n;
  if (negative) s = -s;
  const whole = s / STROOPS_PER_UNIT;
  const fraction = (s % STROOPS_PER_UNIT).toString().padStart(7, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/** Validate, enforce > 0, and return the canonical 7-decimal representation. */
export function normalizeAmount(value) {
  const stroops = toStroops(value);
  if (stroops <= 0n) throw new Error('amount must be greater than zero');
  return fromStroops(stroops);
}

/** Sum Horizon payment amounts without floating point. */
export function sumAmounts(amounts) {
  let total = 0n;
  for (const amount of amounts) total += toStroops(amount);
  return total;
}

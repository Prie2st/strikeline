import type { Pool } from "./model";

// Match the contract in token base units. Fixed debts reduce equity and
// reserves equally. Only open risk consumes the global budget.
export function exposureLimits(pool: Pool) {
  const scaled = [pool.cash, pool.locked, pool.owed, pool.shares].map((n) =>
    Math.round(n * 1e7),
  );
  const zero = { contracts: 0, withdrawal: 0, shares: 0 };
  if (!scaled.every(Number.isSafeInteger)) return zero;
  const [cash, locked, owed, supply] = scaled.map(BigInt);
  const free = cash - locked;
  const buffer = free - (locked - owed);
  if (owed < 0n || locked < owed || buffer <= 0n || supply <= 0n) return zero;
  // floor(burn * free / supply) <= buffer. Include the last fraction
  // of a share that still rounds down to the allowed withdrawal.
  const shares =
    locked === owed ? supply : ((buffer + 1n) * supply - 1n) / free;
  return {
    contracts: Number(buffer / 20000000n),
    withdrawal: Number(buffer) / 1e7,
    shares: Number(shares) / 1e7,
  };
}

import { nativeToScVal as sc, xdr } from "@stellar/stellar-sdk";
import { addr, assets, read, sym, time, uint } from "./chain";
export const market = import.meta.env.MARKET,
  live = !!market;
export const spots = [47886.79, 1477.42, 0.1235],
  steps = [100, 5, 0.0005];
export type Order = {
  asset: string;
  side: string;
  strike: number;
  upper: number;
  expiry: number;
  units: number;
};
export type Trade = Order & {
  id: number;
  cost: number;
  paid: boolean;
  tx?: string;
  settlement?: string | null;
  redemption?: string | null;
  void_tx?: string | null;
  refund_tx?: string | null;
  voided?: boolean;
  outcome?: boolean;
  close?: number;
};
export type Pool = {
  cash: number;
  locked: number;
  owed: number;
  shares: number;
  fees: number;
};
export type State = {
  pool: Pool;
  balance: number;
  wallet: number;
  trades: Trade[];
};
export const initial: State = {
  pool: { cash: 5000, shares: 5000, locked: 0, owed: 0, fees: 0 },
  balance: 0,
  wallet: 10000,
  trades: [],
};
export const round = (p: number) => +p.toFixed(7);
export const dollars = (v: bigint) => Number(v) / 1e7;
export const price = (v: bigint) => Number(v) / 1e14;
export const won = (o: Trade) =>
  o.outcome ??
  (o.side === "Below"
    ? o.close! <= o.strike
    : o.close! > o.strike && (!o.upper || o.close! <= o.upper));
const strike = (n: number) =>
  sc(BigInt(Math.round(n * 1e7)) * 10000000n, { type: "i128" });
export function encode(o: Order) {
  const args = {
    asset: sym(o.asset),
    expiry: time(o.expiry),
    side: sym(o.side),
    strike: strike(o.strike),
    units: uint(o.units),
    upper: strike(o.upper),
  };
  return xdr.ScVal.scvMap(
    Object.entries(args).map(
      ([k, val]) => new xdr.ScMapEntry({ key: sym(k), val }),
    ),
  );
}
export async function history(asset: string) {
  const rows = await read(
    import.meta.env.ORACLE,
    "prices",
    xdr.ScVal.scvVec([sym("Other"), sym(asset)]),
    uint(12),
  );
  if (!rows?.length) throw Error("No price history");
  return rows
    .map((p: { price: bigint; timestamp: bigint }) => ({
      p: price(p.price),
      t: Number(p.timestamp),
    }))
    .sort((a: Point, b: Point) => a.t - b.t) as Point[];
}
type IndexedTrade = Omit<
  Trade,
  "strike" | "upper" | "cost" | "close" | "paid"
> & {
  strike: string;
  upper: string;
  cost: string;
  close: string | null;
  redemption: string | null;
  void_tx: string | null;
  refund_tx: string | null;
  won?: boolean;
};
async function indexedPositions(
  user: string,
  count: number,
  lastWrite: number,
): Promise<Trade[] | undefined> {
  try {
    const res = await fetch("/api/positions?user=" + encodeURIComponent(user), {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return;
    const data = await res.json();
    if (
      data.market !== market ||
      data.status !== "ready" ||
      !data.updated ||
      data.updated <= lastWrite ||
      Date.now() - data.updated > 60000 ||
      data.rows.length !== count
    )
      return;
    return data.rows.map((t: IndexedTrade, i: number) => {
      if (t.id !== count - i - 1) throw Error("Position gap");
      return {
        ...t,
        strike: price(BigInt(t.strike)),
        upper: price(BigInt(t.upper)),
        cost: dollars(BigInt(t.cost)),
        paid: !!t.redemption || !!t.refund_tx,
        voided: !!t.void_tx,
        close: t.close ? price(BigInt(t.close)) : undefined,
        outcome: t.won,
      };
    });
  } catch {
    return;
  }
}
export async function snapshot(user: string, lastWrite = 0): Promise<State> {
  const p = await read(market, "pool");
  const pool = {
    cash: dollars(p.cash),
    locked: dollars(p.locked),
    owed: dollars(p.owed),
    shares: dollars(p.shares),
    fees: dollars(p.fees),
  };

  if (!user) return { ...initial, pool, wallet: 0 };
  const who = addr(user);
  const n = await read(market, "count", who);
  const trades: Trade[] = (await indexedPositions(user, n, lastWrite)) ?? [];
  for (let id = trades.length ? -1 : n - 1; id >= 0; id--) {
    const pos = await read(market, "position", who, uint(id));
    const o = pos.order;
    const close = price(
      await read(market, "price", sym(o.asset), time(Number(o.expiry))),
    );
    trades.push({
      ...o,
      id,
      expiry: Number(o.expiry),
      strike: price(o.strike),
      upper: price(o.upper),
      cost: dollars(pos.cost),
      paid: pos.paid,
      voided:
        !close &&
        (await read(market, "voided", sym(o.asset), time(Number(o.expiry)))),
      close,
    });
  }
  return {
    pool,
    trades,
    wallet: 0,
    balance: dollars(await read(market, "balance", who)),
  };
}
export type Point = { p: number; t: number };
export function simulated(i: number, now: number) {
  let seed = 182 + i;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const path = [
    0, 1, 1.6, 0.7, 1.5, 1.2, 2.3, 3.5, 3.1, 3.7, 2.6, 2.85, 1.7, 1.35, 2.3, 2,
    3.2, 4.4, 3.95, 5.3, 4.7, 5, 4.25, 4.85, 5.75,
  ];
  let drift = 0;
  const data = Array.from({ length: 289 }, (_, j) => {
    const x = j / 12,
      k = Math.floor(x);
    drift = 0.72 * drift + rnd() * 0.59;
    return {
      p: path[k] + ((path[k + 1] ?? path[k]) - path[k]) * (x - k) + drift,
      t: now - (288 - j) * 300,
    };
  });
  return data.map((d) => ({
    ...d,
    p: spots[i] * (1 + (d.p - data[288].p) * 0.0042),
  }));
}
export async function quote(o: Order, spot: number, now: number) {
  if (live) return dollars(await read(market, "quote", encode(o)));
  const w =
    [0.6, 0.8, 1][assets.indexOf(o.asset)] *
    Math.sqrt(Math.max(1, o.expiry - now) / 31536000);
  const call = (k: number) => {
    const d = Math.log(spot / k) / w - w / 2;
    const x = Math.abs(d) / Math.SQRT2,
      t = 1 / (1 + 0.3275911 * x);
    const tail =
      0.5 *
      Math.exp(-x * x) *
      t *
      (0.254829592 +
        t *
          (-0.284496736 +
            t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
    return d > 0 ? 1 - tail : tail;
  };
  const prob =
    o.side === "Below"
      ? 1 - call(o.strike)
      : call(o.strike) - (o.upper ? call(o.upper) : 0);
  return (
    Math.ceil(o.units * Math.min(0.99, Math.max(0.01, prob + 0.025)) * 1e7) /
    1e7
  );
}

// Mirror Soroban's integer division. A withdrawal relinquishes any future
// release of the burned shares' part of unresolved reserves.
export function vaultOutput(pool: Pool, value: number, withdraw: boolean) {
  const scale = (n: number) => Math.round(n * 1e7);
  const values = [value, pool.cash, pool.shares, pool.locked, pool.owed].map(
    scale,
  );
  if (
    value <= 0 ||
    round(value) !== value ||
    !values.every(Number.isSafeInteger)
  )
    return 0;
  const [n, cash, supply, locked, owed] = values.map(BigInt);
  if (!supply) return withdraw ? 0 : value;
  if (owed > locked || locked > cash || owed === cash) return 0;
  const out = withdraw
    ? (n * (cash - locked)) / supply
    : (n * supply) / (cash - owed);
  return Number.isSafeInteger(Number(out)) ? dollars(out) : 0;
}

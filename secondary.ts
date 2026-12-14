import assert from "node:assert/strict";
import { xdr } from "@stellar/stellar-sdk";
import { read, uint } from "./chain";

export type Report = {
  package_timestamp: bigint;
  write_timestamp: bigint;
  price: bigint;
};
export async function redHistory(
  adapter: string,
  asset: string,
): Promise<Report[]> {
  const rows = await read(
    adapter,
    "read_price_history",
    xdr.ScVal.scvString(asset),
    uint(10),
  );
  assert(
    Array.isArray(rows) && rows.length > 0 && rows.length <= 10,
    asset + " missing RedStone data",
  );
  return rows;
}
export function reference(rows: Report[], expiry: bigint) {
  let best: Report | undefined;
  for (const row of rows) {
    if (row.write_timestamp > expiry * 1000n) continue;
    assert(
      row.package_timestamp > 0n &&
        row.package_timestamp <= row.write_timestamp,
      "invalid RedStone time",
    );
    if (best && best.package_timestamp > row.package_timestamp) continue;
    if (best?.package_timestamp === row.package_timestamp)
      assert.equal(row.price, best.price, "conflicting RedStone prices");
    best = row;
  }
  if (!best) return;
  assert(best.price > 0n && best.price <= 10n ** 17n, "invalid RedStone price");
  return {
    ageMs: expiry * 1000n - best.package_timestamp,
    price: best.price * 1_000_000n,
  };
}
export function agrees(price: bigint, other: bigint) {
  const delta = price > other ? price - other : other - price;
  return price > 0n && delta * 100n <= price;
}

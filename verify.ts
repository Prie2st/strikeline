import { reference, agrees, redHistory } from "./secondary";
import { xdr } from "@stellar/stellar-sdk";
import { read, sym, time, uint, assets } from "./chain";
import assert from "node:assert/strict";
const feed = process.env.REFLECTOR_ID!;
assert(feed, "Configure REFLECTOR_ID");
assert.equal(await read(feed, "decimals"), 14);
assert.equal(Number(await read(feed, "resolution")), 300);
assert.deepEqual(await read(feed, "base"), ["Other", "USD"]);
const red = process.env.REDSTONE_ID;
assert(red && red !== feed, "Configure a distinct REDSTONE_ID");
assert(
  (await read(red, "unique_signer_threshold")) >= 3n,
  "RedStone requires at least three signers",
);
for (const asset of assets) {
  const arg = xdr.ScVal.scvVec([sym("Other"), sym(asset)]);
  const series = await read(feed, "prices", arg, uint(12));
  assert([12, 13].includes(series?.length));
  for (const [i, row] of series.entries()) {
    assert(
      row.price > 0n && row.timestamp === series[0].timestamp - BigInt(300 * i),
    );
  }
  const latest = Number(series[0].timestamp);
  assert(latest % 300 === 0 && Math.abs(Date.now() / 1000 - latest) <= 600);
  assert.deepEqual(
    await read(feed, "price", arg, time(latest - 900)),
    series[3],
  );
  const point = reference(await redHistory(red, asset), series[0].timestamp);
  assert(
    point && point.ageMs <= 1800000n,
    asset + " missing fresh pre-tick RedStone observation",
  );
  assert(
    agrees(series[0].price, point.price),
    asset + " RedStone scale or deviation check failed",
  );
  console.log(
    asset,
    "RedStone age at tick (s)",
    Number(point.ageMs) / 1000,
    "within 1%",
  );
  console.log(
    asset,
    series.length,
    "records, latest UTC",
    new Date(latest * 1000).toISOString(),
    "exact historical tick verified",
  );
}

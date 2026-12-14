// Read-only. No account, private key, signing or submission.
import assert from "node:assert/strict";
import { xdr } from "@stellar/stellar-sdk";
import { assets, read, uint, time, sym } from "./chain";
import { redHistory, reference, agrees } from "./secondary";
const {
  REFLECTOR_ID: feed,
  REDSTONE_ID: red,
  CHAINLINK_ID: proxy,
} = process.env;
assert(feed && red && proxy, "Set all three provider addresses");
const cache = await read(proxy, "get_cache");
const threshold = await read(red, "unique_signer_threshold");
console.log("Chainlink cache", cache, "RedStone signer threshold", threshold);
const counts = { ticks: 0, redstone: 0, chainlink: 0 };
for (const asset of assets) {
  const hex = process.env["CHAINLINK_" + asset] || "";
  assert(/^[0-9a-f]{64}$/i.test(hex), "Expected 32-byte data ID for " + asset);
  const id = xdr.ScVal.scvBytes(Buffer.from(hex, "hex"));
  assert.equal(await read(proxy, "description", id), asset + "/USD");
  assert.equal(await read(proxy, "decimals", id), 18);
  const [frozen] = await read(cache, "is_frozen", xdr.ScVal.scvVec([id]));
  assert.equal(frozen, false);
  const latest = await read(proxy, "latest_round", id, uint(14));
  const previous = await read(
    proxy,
    "get_round",
    id,
    time(Number(latest.round_id - 1n)),
    uint(14),
  );
  assert(previous.timestamp <= latest.timestamp && previous.answer > 0n);
  const rows = await redHistory(red, asset);
  const ticks = await read(
    feed,
    "prices",
    xdr.ScVal.scvVec([sym("Other"), sym(asset)]),
    uint(12),
  );
  console.log(
    asset,
    "Chainlink round",
    latest.round_id,
    "RedStone records",
    rows.length,
  );
  for (const i of [0, 1, 3, 6, 9, 12]) {
    const tick = ticks[i];
    if (!tick) continue;
    counts.ticks++;
    const rs = reference(rows, tick.timestamp);
    // Chainlink cache Bound::AtOrBefore = 0. Raw answers use 18 decimals.
    const round = await read(
      cache,
      "find_round",
      id,
      time(Number(tick.timestamp)),
      uint(0),
    );
    const age = round ? tick.timestamp - round.timestamp : undefined;
    const clPrice = round?.primary ? round.answer / 10000n : undefined;
    const okRed =
      !!rs &&
      threshold >= 3n &&
      rs.ageMs <= 1800000n &&
      agrees(tick.price, rs.price);
    const okCl =
      !!clPrice &&
      age !== undefined &&
      age >= 0n &&
      age <= 1800n &&
      agrees(tick.price, clPrice);
    if (okRed) counts.redstone++;
    if (okCl) counts.chainlink++;
    console.log(new Date(Number(tick.timestamp) * 1000).toISOString(), {
      redstoneAgeSec: rs && Number(rs.ageMs) / 1000,
      chainlinkAgeSec: age === undefined ? null : Number(age),
      okRed,
      okCl,
    });
  }
}
console.log("Eligible comparisons within 30 minutes and 1%", counts);

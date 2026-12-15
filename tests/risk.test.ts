import { test } from "node:test";
import assert from "node:assert/strict";
import { exposureLimits } from "../risk";

const pool = { cash: 1000, locked: 498, owed: 0, shares: 1000, fees: 0 };
test("whole contracts round down and fixed claims cannot inflate capacity", () => {
  const limits = exposureLimits(pool);
  assert.equal(limits.contracts, 2);
  assert.equal(limits.withdrawal, 4);
  assert.deepEqual(
    exposureLimits({ ...pool, owed: 100, cash: 1100, locked: 598 }),
    limits,
  );
  assert.equal(exposureLimits({ ...pool, cash: 999.9999999 }).contracts, 1);
  assert.equal(exposureLimits({ ...pool, locked: 0 }).shares, 1000);
});
test("last allowed share fraction respects the base-unit withdrawal boundary", () => {
  const { shares } = exposureLimits(pool);
  const burn = BigInt(Math.round(shares * 1e7));
  assert.equal((burn * 502n) / 1000n, 40000000n);
  assert.equal(((burn + 1n) * 502n) / 1000n, 40000001n);
  for (const locked of [500, 501])
    assert.deepEqual(exposureLimits({ ...pool, locked }), {
      contracts: 0,
      withdrawal: 0,
      shares: 0,
    });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { reference, agrees } from "../secondary";
const t = 1797267600n;
const btc = {
  package_timestamp: 1797266730000n,
  price: 4671540000000n,
  write_timestamp: 1797266738000n,
};
test("normalize RedStone milliseconds and price precision without floating point", () => {
  const late = {
    ...btc,
    package_timestamp: t * 1000n,
    write_timestamp: t * 1000n + 1n,
    price: 42n,
  };
  assert.deepEqual(reference([late, btc], t), {
    ageMs: 870000n,
    price: 4671540000000000000n,
  });
  assert.equal(reference([late], t), undefined);
  assert.throws(() => reference([btc, { ...btc, price: 1n }], t));
  assert.throws(() => reference([{ ...btc, price: 2n ** 255n }], t));
});
test("one percent boundary is symmetric and inclusive", () => {
  const spot = 12_000_000_000_000n;
  for (const sign of [1n, -1n]) {
    assert(agrees(spot, spot + sign * (spot / 100n)));
    assert(!agrees(spot, spot + sign * (spot / 100n + 1n)));
  }
});

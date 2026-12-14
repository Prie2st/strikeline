import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Contract,
  StrKey,
  xdr,
  scValToNative,
  rpc,
} from "@stellar/stellar-sdk";
import { IndexStore, sync } from "../index-store";
import { rank } from "../ranking";
function fixtures(file: string) {
  return readFileSync(new URL(file, import.meta.url), "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line, i) => {
      const e = xdr.ContractEvent.fromXdr(line, "hex");
      if (e.body.type !== "v0" || !e.contractId) throw Error("invalid fixture");
      return {
        type: "contract" as const,
        contractId: new Contract(
          StrKey.encodeContract(Buffer.from(e.contractId.value)),
        ),
        ledger: i + 20,
        topic: e.body.v0.topics,
        value: e.body.v0.data,
        id: String(i),
        txHash: "test-" + i,
        ledgerClosedAt: "",
        transactionIndex: 0,
        operationIndex: 0,
      };
    });
}
const events = fixtures("./contract-events.hex");
const market = events[0].contractId.contractId();
const user = scValToNative(events[1].value).user;
test("replay Soroban XDR, restart from cursor, settle once and redeem", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "strikeline-"));
  const file = join(dir, "history.sqlite");
  let store = new IndexStore(market, file);
  t.after(() => {
    store.db.close();
    rmSync(dir, { recursive: true });
  });
  const requests: rpc.Api.GetEventsRequest[] = [];
  const client = {
    getHealth: async () => ({
      oldestLedger: 10,
      latestLedger: 40,
      status: "healthy" as const,
      ledgerRetentionWindow: 30,
    }),
    getEvents: async (req: rpc.Api.GetEventsRequest) => {
      requests.push(req);
      return {
        events: req.cursor ? events.slice(1, 4) : events.slice(0, 3),
        cursor: req.cursor ? "171798691840-1" : "94489280512-1",
        latestLedger: 40,
        oldestLedger: 10,
        oldestLedgerCloseTime: "",
        latestLedgerCloseTime: "",
      };
    },
  };
  assert.equal(await sync(store, client), false);
  assert.equal(requests[0].startLedger, 10);
  assert.equal(store.positions(user).length, 2);
  assert.deepEqual(store.leaderboard(), []);
  store.db.close();
  store = new IndexStore(market, file);
  assert.equal(await sync(store, client), true);
  assert.equal(requests[1].cursor, "94489280512-1");
  assert.equal(store.positions(user).length, 2);
  assert.deepEqual(
    store.positions(user).map((row) => row.won),
    [false, true],
  );
  assert.equal(store.positions(user)[1].redemption, null);
  const scores = store.leaderboard();
  assert.deepEqual(scores, [{ user, net: "-5000001", wins: 1, settled: 2 }]);
  store.apply({ events, cursor: "last" }, 10);
  assert.equal(store.positions(user)[1].redemption, "test-4");
  assert.deepEqual(store.leaderboard(), scores);
});
test("reject partial batch and ignore unsuccessful or unrelated calls", () => {
  const store = new IndexStore(market, ":memory:");
  store.apply(
    {
      events: [
        { ...events[1], inSuccessfulContractCall: false },
        { ...events[2], contractId: undefined },
      ],
      cursor: "ok",
    },
    10,
  );
  assert.throws(() =>
    store.apply(
      {
        events: [events[1], { ...events[2], value: events[0].value }],
        cursor: "bad",
      },
      10,
    ),
  );
  assert.equal(store.checkpoint()?.cursor, "ok");
  assert.deepEqual(store.positions(user), []);
  store.db.close();
});
test("exact net ordering with deterministic ties", () => {
  const results = ["C", "B", "A"].map((user) => ({
    user,
    units: 100,
    won: true,
    cost: user === "C" ? 20n : 21n,
  }));
  assert.deepEqual(
    rank(results).map((row) => row.user),
    ["C", "A", "B"],
  );
});

test("void releases both positions, only the paid refund appears, neither is ranked", (t) => {
  const store = new IndexStore(market, ":memory:");
  t.after(() => store.db.close());
  const batch = { events: fixtures("./refund-events.hex"), cursor: "done" };
  store.apply(batch, 10);
  store.apply(batch, 10);
  const rows = store.positions(user);
  assert.deepEqual(
    rows.map((r) => [r.void_tx, r.refund_tx, r.won, r.redemption]),
    [
      ["test-3", null, undefined, null],
      ["test-3", "test-4", undefined, null],
    ],
  );
  assert.deepEqual(store.leaderboard(), []);
});

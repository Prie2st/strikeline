import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { KeeperMonitor, monitoringServer } from "../keeper-monitor";
import { scan, type Journal } from "../recovery";

const btc = { asset: "BTC", expiry: 900 };
const trade = {
  ...btc,
  user: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  id: 0,
};
const noop = () => {};
function fixture(pending: Journal["pending"] = {}) {
  const store = { nextTicket: 0, pending };
  const events: string[] = [];
  let now = 900;
  const monitor = new KeeperMonitor(
    store,
    (line) => events.push(line),
    () => now,
  );
  return {
    store,
    monitor,
    events,
    advance: (n: number) => {
      now += n;
    },
  };
}
test("local health separates responsiveness, ticket lag, failed passes and stale heartbeats", async (t) => {
  const { store, monitor, advance } = fixture();
  const server = monitoringServer(monitor).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const get = (path = "/healthz") =>
    fetch("http://127.0.0.1:" + address.port + path);
  assert.equal((await get("/livez")).status, 200);
  assert.equal((await get("/nope")).status, 404);
  assert.equal((await get()).status, 503);
  monitor.begin();
  const read = async (method: string) =>
    method === "ticket_count" ? 51n : { ...trade, expiry: 3600n };
  monitor.unscanned = await scan(store, read);
  monitor.finish();
  const lag = await (await get()).json();
  assert.equal(lag.unscannedTickets, 1);
  assert.deepEqual(lag.reasons, ["catching_up"]);
  monitor.begin();
  monitor.unscanned = await scan(store, read);
  monitor.finish();
  assert.equal((await get()).status, 200);
  advance(180);
  assert.equal((await get()).status, 503);
  assert.deepEqual(monitor.snapshot().reasons, ["stale"]);
  monitor.begin();
  monitor.unscanned = null;
  monitor.creationFailures = 2;
  monitor.finish(true);
  assert.deepEqual(monitor.snapshot().reasons, [
    "pass_failed",
    "scan_failed",
    "creation_failed",
  ]);
  store.pending.due = trade;
  const response = await get("/backlog");
  assert.equal(response.status, 200);
  const backlog = await response.json();
  assert.equal(backlog.duePositions, 1);
  assert.equal(backlog.markets.length, 1);
  assert(!JSON.stringify(backlog).includes(trade.user));
});
test("one alert per asset and expiry, retries once per pass, closes on settlement", async () => {
  const { store, monitor, events, advance } = fixture({
    market: btc,
    first: trade,
    second: { ...trade, id: 1 },
    later: { ...btc, expiry: 3600 },
  });
  let price = 0n,
    settles = 0;
  const read = async (method: string) => {
    if (method === "price") return price;
    if (method === "settlement_prices") return [10000n, 10101n];
    return { resolved: true };
  };
  const invoke = async () => {
    settles++;
    throw Error("private RPC details");
  };
  monitor.begin();
  monitor.unscanned = 0;
  await monitor.drain(read, invoke, noop);
  monitor.finish();
  assert.deepEqual(monitor.snapshot().reasons, ["oracle_disagreement"]);
  advance(300);
  await monitor.drain(read, invoke, noop);
  const status = monitor.snapshot();
  assert.equal(settles, 2);
  assert.equal(status.dueMarkets, 1);
  assert.equal(status.duePositions, 2);
  assert.equal(status.oldestSeconds, 300);
  assert(status.reasons.includes("overdue"));
  assert.deepEqual(status.markets[0].failure, { stage: "settle", attempts: 2 });
  assert.equal(status.markets[0].deadline, 87300);
  assert.equal(status.alerts[0].lastSeen, 1200);
  assert.equal(
    events.filter((line) => JSON.parse(line).event === "oracle_disagreement")
      .length,
    1,
  );
  assert(!events.join("").includes("private RPC details"));
  price = 10000n;
  monitor.begin();
  await monitor.drain(read, invoke, noop);
  monitor.finish();
  assert(monitor.snapshot().healthy);
  assert.equal(JSON.parse(events.at(-1)!).outcome, "settled");
  assert.deepEqual(Object.keys(store.pending), ["later"]);
});
test("missing data and exactly 1% do not alert, timeout closes an incident even if refund fails", async () => {
  const { monitor, advance, events } = fixture({ first: trade });
  let prices: bigint[] | undefined;
  const read = async (method: string) => {
    if (method === "price") return 0n;
    if (method === "settlement_prices") {
      if (!prices) throw Error("data unavailable");
      return prices;
    }
    if (method === "voided") return true;
    return { paid: false };
  };
  const fail = async () => {
    throw Error("failed");
  };
  await monitor.drain(read, fail, noop);
  prices = [10000n, 9900n];
  await monitor.drain(read, fail, noop);
  assert.equal(monitor.snapshot().alerts.length, 0);
  prices = [10000n, 9899n];
  await monitor.drain(read, fail, noop);
  assert.equal(monitor.snapshot().alerts.length, 1);
  prices = undefined;
  await monitor.drain(read, fail, noop);
  assert.equal(monitor.snapshot().alerts.length, 1);
  advance(86400);
  await monitor.drain(read, fail, noop);
  assert.equal(monitor.snapshot().alerts.length, 0);
  assert.equal(monitor.snapshot().markets[0].failure?.stage, "refund");
  assert(events.some((e) => JSON.parse(e).outcome === "voided"));
});

test("a blocked market does not delay another asset or a sibling refund", async () => {
  const { monitor, store } = fixture({
    blocked: btc,
    eth: { asset: "ETH", expiry: 900 },
    second: trade,
  });
  let prices = 0,
    saved = 0;
  await monitor.drain(
    async (method) => {
      assert.equal(method, "price");
      if (++prices === 1) throw Error("RPC failed");
      return 100n;
    },
    async () => assert.fail("unexpected send"),
    () => saved++,
  );
  assert.equal(saved, 1);
  assert.deepEqual(Object.keys(store.pending), ["blocked", "second"]);
  assert.equal(monitor.snapshot().markets[0].failure?.stage, "price");

  const refunds = fixture({ first: trade, second: { ...trade, id: 1 } });
  refunds.advance(86400);
  let transfers = 0;
  await refunds.monitor.drain(
    async (method) =>
      method === "price" ? 0n : method === "voided" ? true : { paid: false },
    async (method) => {
      assert.equal(method, "refund");
      if (++transfers === 1) throw Error("transfer unavailable");
    },
    noop,
  );
  assert.equal(transfers, 2);
  assert.deepEqual(Object.keys(refunds.store.pending), ["first"]);
});

import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { StrKey } from "@stellar/stellar-sdk";
import { server } from "./chain";
import { IndexStore, sync } from "./index-store";
const market = process.env.MARKET_ID || "";
if (!StrKey.isValidContract(market))
  throw Error("Set MARKET_ID to a testnet contract");
const store = new IndexStore(market, ".index-" + market + ".sqlite");
let status = "syncing";
createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  const checkpoint = store.checkpoint();
  const meta = {
    market,
    status,
    start: checkpoint?.start,
    updated: checkpoint?.updated,
  };
  const user = url.searchParams.get("user") || "";
  if (req.method !== "GET") res.writeHead(405).end();
  else if (url.pathname === "/api/leaderboard")
    res.end(JSON.stringify({ ...meta, rows: store.leaderboard() }));
  else if (
    url.pathname === "/api/positions" &&
    (StrKey.isValidEd25519PublicKey(user) || StrKey.isValidContract(user))
  )
    res.end(JSON.stringify({ ...meta, rows: store.positions(user) }));
  else res.writeHead(404).end("{}");
}).listen(8787, "127.0.0.1", () =>
  console.log("Indexer listening on 127.0.0.1:8787"),
);
for (;;) {
  try {
    const count = await sync(store, server);
    status = count === 500 ? "syncing" : "ready";
    if (status === "syncing") continue;
  } catch (error) {
    status = "stale";
    console.warn(
      "Could not update index. Check RPC retention and connectivity.",
      error instanceof Error ? error.message : "",
    );
  }
  await sleep(10000);
}

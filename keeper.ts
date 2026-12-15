import { KeeperMonitor, monitoringServer, seconds } from "./keeper-monitor";
import { scan, type Journal } from "./recovery";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  sym,
  time,
  assets,
  periods,
  expiry,
  networkPassphrase,
  read,
  send,
  type Arg,
} from "./chain";
const id = process.env.MARKET_ID!;
if (!id || !process.env.KEEPER_SECRET)
  throw Error("Set MARKET_ID and KEEPER_SECRET for testnet");
const signer = Keypair.fromSecret(process.env.KEEPER_SECRET);
async function invoke(method: string, ...args: Arg[]) {
  const hash = await send(
    id,
    signer.publicKey(),
    async (s) => {
      const t = TransactionBuilder.fromXDR(s, networkPassphrase);
      t.sign(signer);
      return t.toXDR();
    },
    method,
    ...args,
  );
  console.log(method, hash);
}
const file = ".keeper-" + id + ".json";
const store: Journal = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : { nextTicket: 0, pending: {} };
const query = read.bind(null, id);
function save() {
  writeFileSync(file + ".tmp", JSON.stringify(store));
  renameSync(file + ".tmp", file);
}
const monitor = new KeeperMonitor(store);
const port = Number(process.env.KEEPER_PORT || 8788);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("Invalid KEEPER_PORT");
monitoringServer(monitor)
  .on("error", () =>
    console.error("Keeper monitoring unavailable. Check KEEPER_PORT."),
  )
  .listen(port, "127.0.0.1");
async function tick() {
  try {
    monitor.unscanned = await scan(store, query);
  } catch {
    monitor.unscanned = null;
    console.warn("Ticket sync incomplete. Retrying next pass.");
  }
  save();
  await monitor.drain(query, invoke, save);
  let creationFailures = 0;
  const now = seconds();
  for (const a of assets)
    for (const p of periods) {
      const t = expiry(now, p);
      for (const end of [t, t + p]) {
        if (end <= now + 120 || end > now + 86400) continue;
        try {
          const args = [sym(a), time(end)];
          if ((await read(id, "price", ...args)) == null)
            await invoke("create", ...args);
          store.pending[a + "-" + end] = { asset: a, expiry: end };
        } catch {
          creationFailures++;
          console.warn("Retrying market", a, end);
        }
      }
    }
  save();
  monitor.creationFailures = creationFailures;
}
do {
  monitor.begin();
  try {
    await tick();
    monitor.finish();
  } catch {
    monitor.finish(true);
    console.warn("Keeper sync failed. Check testnet RPC, cursor and account.");
  }
  await sleep(60000);
} while (true);

import {
  Keypair,
  TransactionBuilder,
  scValToNative,
} from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  addr,
  uint,
  sym,
  time,
  assets,
  periods,
  expiry,
  server,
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
type Entry = {
  asset: string;
  expiry: number;
  user?: string;
  id?: number;
  done?: boolean;
};
const file = ".keeper-" + id + ".json";
const store: { cursor?: string; events: Record<string, Entry> } = existsSync(
  file,
)
  ? JSON.parse(readFileSync(file, "utf8"))
  : { events: {} };
function save() {
  writeFileSync(file + ".tmp", JSON.stringify(store));
  renameSync(file + ".tmp", file);
}
async function scan() {
  const latest = await server.getLatestLedger();
  const batch = await server.getEvents({
    filters: [{ type: "contract", contractIds: [id] }],
    limit: 500,
    ...(store.cursor
      ? { cursor: store.cursor }
      : { startLedger: Math.max(1, latest.sequence - 15000) }),
  });
  for (const event of batch.events) {
    if (event.inSuccessfulContractCall === false || !event.topic.length)
      continue;
    const kind = scValToNative(event.topic[0]);
    if (kind !== "created" && kind !== "bought") continue;
    const v = scValToNative(event.value);
    if (v.asset && v.expiry)
      store.events[event.id] ??= {
        asset: v.asset,
        user: v.user,
        id: v.id,
        expiry: Number(v.expiry),
      };
  }
  store.cursor = batch.cursor;
  save();
  return Math.floor(Date.now() / 1000);
}
async function tick() {
  const now = await scan();
  for (const entry of Object.values(store.events)) {
    if (entry.done || entry.expiry > now) continue;
    try {
      const args = [sym(entry.asset), time(entry.expiry)];
      if ((await read(id, "price", ...args)) === 0n)
        await invoke("settle", ...args);
      if (entry.user) {
        const pos = [addr(entry.user), uint(entry.id!)];
        if (!(await read(id, "position", ...pos)).resolved)
          await invoke("resolve", ...pos);
      }
      entry.done = true;
      save();
    } catch {
      console.warn("Pending settlement", entry.asset, entry.expiry);
    }
  }
  for (const a of assets)
    for (const p of periods) {
      const t = expiry(now, p);
      for (const end of [t, t + p]) {
        if (end <= now + 120 || end > now + 86400) continue;
        try {
          const args = [sym(a), time(end)];
          if ((await read(id, "price", ...args)) == null)
            await invoke("create", ...args);
        } catch {
          console.warn("Retrying market", a, end);
        }
      }
    }
}
do {
  try {
    await tick();
  } catch {
    console.warn("Keeper sync failed. Check testnet RPC, cursor and account.");
  }
  await sleep(60000);
} while (true);

import { scan, recover, type Journal } from "./recovery";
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
async function tick() {
  try {
    await scan(store, query);
  } catch {
    console.warn("Ticket sync incomplete. Retrying next pass.");
  }
  save();
  const now = Math.floor(Date.now() / 1000);
  for (const [key, entry] of Object.entries(store.pending)) {
    try {
      if (await recover(entry, now, query, invoke)) {
        delete store.pending[key];
        save();
      }
    } catch {
      console.warn("Pending recovery", entry.asset, entry.expiry);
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
          store.pending[a + "-" + end] = { asset: a, expiry: end };
        } catch {
          console.warn("Retrying market", a, end);
        }
      }
    }
  save();
}
do {
  try {
    await tick();
  } catch {
    console.warn("Keeper sync failed. Check testnet RPC, cursor and account.");
  }
  await sleep(60000);
} while (true);

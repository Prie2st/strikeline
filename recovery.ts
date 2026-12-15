import { addr, uint, sym, time, type Arg } from "./chain";

export const settlementWindow = 86400;
export type Entry = {
  asset: string;
  expiry: number;
  user?: string;
  id?: number;
};
export type Journal = { nextTicket: number; pending: Record<string, Entry> };
export type Query = (method: string, ...args: Arg[]) => Promise<any>;
export type Invoke = (method: string, ...args: Arg[]) => Promise<void>;

// Purchases remain discoverable after RPC event history or a local checkpoint is lost.
export async function scan(store: Journal, read: Query) {
  const count = Number(await read("ticket_count"));
  if (!Number.isSafeInteger(count) || count < store.nextTicket)
    throw Error("Invalid ticket count");
  const end = Math.min(count, store.nextTicket + 50);
  while (store.nextTicket < end) {
    const ticket = await read("ticket", time(store.nextTicket));
    store.pending[store.nextTicket] = {
      ...ticket,
      expiry: Number(ticket.expiry),
    };
    store.nextTicket++;
  }
  return count - store.nextTicket;
}

export type Stage = "price" | "settle" | "void_market" | "resolve" | "refund";
export async function recover(
  entry: Entry,
  now: number,
  read: Query,
  invoke: Invoke,
  stage: (step: Stage) => void = () => {},
) {
  if (now < entry.expiry) return false;
  const args = [sym(entry.asset), time(entry.expiry)];
  stage("price");
  const price = await read("price", ...args);
  if (price == null) throw Error("Missing market");
  const expired = price === 0n && now >= entry.expiry + settlementWindow;
  if (expired) {
    stage("void_market");
    // Commit reserve release independently, even if a token transfer fails.
    if (!(await read("voided", ...args))) await invoke("void_market", ...args);
  } else if (price === 0n) {
    stage("settle");
    await invoke("settle", ...args);
  }
  stage(expired ? "refund" : "resolve");
  if (entry.user) {
    const pos = [addr(entry.user), uint(entry.id!)];
    const position = await read("position", ...pos);
    if (expired) {
      if (!position.paid) await invoke("refund", ...pos);
    } else if (!position.resolved) await invoke("resolve", ...pos);
  }
  return true;
}

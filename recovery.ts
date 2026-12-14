import { addr, uint, sym, time, type Arg } from "./chain";

export const settlementWindow = 86400;
type Entry = { asset: string; expiry: number; user?: string; id?: number };
export type Journal = { nextTicket: number; pending: Record<string, Entry> };
type Query = (method: string, ...args: Arg[]) => Promise<any>;
type Invoke = (method: string, ...args: Arg[]) => Promise<void>;

// Purchases remain discoverable after RPC event history or a local checkpoint is lost.
export async function scan(store: Journal, read: Query) {
  const end = Math.min(
    Number(await read("ticket_count")),
    store.nextTicket + 50,
  );
  while (store.nextTicket < end) {
    const ticket = await read("ticket", time(store.nextTicket));
    store.pending[store.nextTicket] = {
      ...ticket,
      expiry: Number(ticket.expiry),
    };
    store.nextTicket++;
  }
}

export async function recover(
  entry: Entry,
  now: number,
  read: Query,
  invoke: Invoke,
) {
  if (now < entry.expiry) return false;
  const args = [sym(entry.asset), time(entry.expiry)];
  const price = await read("price", ...args);
  if (price == null) throw Error("Missing market");
  const expired = price === 0n && now >= entry.expiry + settlementWindow;
  if (expired) {
    // Commit reserve release independently, even if a token transfer fails.
    if (!(await read("voided", ...args))) await invoke("void_market", ...args);
  } else if (price === 0n) await invoke("settle", ...args);
  if (entry.user) {
    const pos = [addr(entry.user), uint(entry.id!)];
    const position = await read("position", ...pos);
    if (expired) {
      if (!position.paid) await invoke("refund", ...pos);
    } else if (!position.resolved) await invoke("resolve", ...pos);
  }
  return true;
}

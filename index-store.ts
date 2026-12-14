import { DatabaseSync } from "node:sqlite";
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { rank } from "./ranking";
type Position = {
  user: string;
  id: number;
  asset: string;
  expiry: number;
  side: string;
  strike: string;
  upper: string;
  units: number;
  cost: string;
  tx: string;
  close: string | null;
  redemption: string | null;
  settlement: string | null;
  refund_tx?: string | null;
  void_tx?: string | null;
};
export function outcome(row: Position) {
  if (!row.close) return undefined;
  const close = BigInt(row.close);
  return row.side === "Below"
    ? close <= BigInt(row.strike)
    : close > BigInt(row.strike) &&
        (row.side === "Above" || close <= BigInt(row.upper));
}
// Store token and oracle integers as decimal text. Stellar i128 exceeds SQLite INTEGER.
export class IndexStore {
  db: DatabaseSync;
  constructor(
    public market: string,
    filename: string,
  ) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
  CREATE TABLE IF NOT EXISTS checkpoint (market TEXT PRIMARY KEY, cursor TEXT NOT NULL, start INTEGER NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS events (event_id TEXT PRIMARY KEY,ledger INTEGER NOT NULL,tx TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS positions(user TEXT NOT NULL,id INTEGER NOT NULL,asset TEXT NOT NULL,expiry INTEGER NOT NULL,side TEXT NOT NULL,strike TEXT NOT NULL,upper TEXT NOT NULL,units INTEGER NOT NULL,cost TEXT NOT NULL,tx TEXT NOT NULL,PRIMARY KEY(user,id));
  CREATE TABLE IF NOT EXISTS settlements(asset TEXT NOT NULL,expiry INTEGER NOT NULL,close TEXT NOT NULL,settlement TEXT NOT NULL,PRIMARY KEY(asset,expiry));
  CREATE TABLE IF NOT EXISTS redemptions(user TEXT NOT NULL,id INTEGER NOT NULL,redemption TEXT NOT NULL,PRIMARY KEY(user,id));
  CREATE TABLE IF NOT EXISTS voids(asset TEXT NOT NULL,expiry INTEGER NOT NULL,void_tx TEXT NOT NULL,PRIMARY KEY(asset,expiry));
  CREATE TABLE IF NOT EXISTS refunds(user TEXT NOT NULL,id INTEGER NOT NULL,refund_tx TEXT NOT NULL,PRIMARY KEY(user,id));
  CREATE VIEW IF NOT EXISTS history AS SELECT p.*,s.close,s.settlement,r.redemption FROM positions p LEFT JOIN settlements s USING(asset,expiry) LEFT JOIN redemptions r USING(user,id);`);
    if (this.checkpoint()?.market && this.checkpoint()?.market !== market)
      throw Error("Wrong market database");
  }
  checkpoint() {
    return this.db.prepare("SELECT * FROM checkpoint").get() as
      | { market: string; cursor: string; start: number; updated: number }
      | undefined;
  }
  apply(
    batch: Pick<rpc.Api.GetEventsResponse, "events" | "cursor">,
    start: number,
  ) {
    const db = this.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const event of batch.events) {
        if (
          event.contractId?.contractId() !== this.market ||
          event.type !== "contract" ||
          event.inSuccessfulContractCall === false ||
          !event.topic.length
        )
          continue;
        const kind = scValToNative(event.topic[0]);
        if (
          ![
            "created",
            "bought",
            "settled",
            "redeemed",
            "voided",
            "refunded",
          ].includes(kind)
        )
          continue;
        const v = scValToNative(event.value);
        const payload = JSON.stringify(v, (_, value) =>
          typeof value === "bigint" ? String(value) : value,
        );
        if (
          !db
            .prepare(
              "INSERT INTO events VALUES(?,?,?,?,?) ON CONFLICT(event_id) DO NOTHING",
            )
            .run(event.id, event.ledger, event.txHash, kind, payload).changes
        )
          continue;
        if (kind === "bought")
          db.prepare("INSERT INTO positions VALUES(?,?,?,?,?,?,?,?,?,?)").run(
            v.user,
            v.id,
            v.asset,
            Number(v.expiry),
            v.side,
            v.strike.toString(),
            v.upper.toString(),
            v.units,
            v.cost.toString(),
            event.txHash,
          );
        if (kind === "settled")
          db.prepare("INSERT INTO settlements VALUES(?,?,?,?)").run(
            v.asset,
            Number(v.expiry),
            v.price.toString(),
            event.txHash,
          );
        if (kind === "voided")
          db.prepare("INSERT INTO voids VALUES(?,?,?)").run(
            v.asset,
            Number(v.expiry),
            event.txHash,
          );
        if (kind === "refunded")
          db.prepare("INSERT INTO refunds VALUES(?,?,?)").run(
            v.user,
            v.id,
            event.txHash,
          );
        if (kind === "redeemed")
          db.prepare("INSERT INTO redemptions VALUES(?,?,?)").run(
            v.user,
            v.id,
            event.txHash,
          );
      }
      db.prepare("INSERT OR REPLACE INTO checkpoint VALUES(?,?,?,?)").run(
        this.market,
        batch.cursor,
        start,
        Date.now(),
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  positions(user: string) {
    return (
      this.db
        .prepare(
          "SELECT * FROM history LEFT JOIN voids USING(asset,expiry) LEFT JOIN refunds USING(user,id) WHERE user=? ORDER BY id DESC",
        )
        .all(user) as Position[]
    ).map((row) => ({ ...row, won: outcome(row) }));
  }
  leaderboard() {
    const rows = this.db
      .prepare("SELECT * FROM history WHERE close IS NOT NULL")
      .all() as Position[];
    return rank(
      rows.map((row) => ({
        user: row.user,
        cost: BigInt(row.cost),
        units: row.units,
        won: outcome(row)!,
      })),
    );
  }
}
export async function sync(
  store: IndexStore,
  client: Pick<rpc.Server, "getHealth" | "getEvents">,
) {
  const saved = store.checkpoint();
  const start = saved?.start ?? (await client.getHealth()).oldestLedger;
  const page = await client.getEvents({
    filters: [{ type: "contract", contractIds: [store.market] }],
    limit: 500,
    ...(saved ? { cursor: saved.cursor } : { startLedger: start }),
  });
  // RPC bounds the ledger range even when fewer than limit events match.
  // The high 32 bits of the TOID in an event cursor are the ledger number.
  if (!/^\d+-\d+$/.test(page.cursor))
    throw Error("Unknown Stellar cursor format");
  const through = Number(BigInt(page.cursor.split("-")[0]) >> 32n);
  store.apply(page, start);
  return through >= page.latestLedger && page.events.length < 500;
}

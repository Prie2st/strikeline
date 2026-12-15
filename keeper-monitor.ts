import { createServer } from "node:http";
import { sym, time } from "./chain";
import { agrees } from "./secondary";
import {
  recover,
  settlementWindow,
  type Journal,
  type Query,
  type Invoke,
  type Stage,
} from "./recovery";

const staleSeconds = 180;
const overdueSeconds = 300;
export const seconds = () => Math.floor(Date.now() / 1000);
type Market = { asset: string; expiry: number };
type Alert = Market & {
  primary: string;
  secondary: string;
  firstSeen: number;
  lastSeen: number;
};
type Failure = { stage: Stage; attempts: number };

export class KeeperMonitor {
  private started: number | null = null;
  private completed: number | null = null;
  private failures = new Map<string, Failure>();
  private alerts = new Map<string, Alert>();
  unscanned: number | null = null;
  creationFailures = 0;
  passFailed = false;

  constructor(
    private store: Journal,
    private log = (message: string) => console.warn(message),
    private clock = seconds,
  ) {}
  begin() {
    this.started = this.clock();
  }
  finish(failed = false) {
    this.passFailed = failed;
    this.completed = this.clock();
  }

  private async diagnose(key: string, market: Market, read: Query) {
    // RPC transaction errors can omit contract diagnostics. Re-read the
    // configured feeds through the contract only after a failed settle.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const [primary, secondary] = await Promise.race([
        read("settlement_prices", sym(market.asset), time(market.expiry)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("timeout")), 5000);
        }),
      ]);
      if (
        typeof primary !== "bigint" ||
        typeof secondary !== "bigint" ||
        primary <= 0n ||
        secondary <= 0n ||
        agrees(primary, secondary)
      )
        return;
      const now = this.clock();
      const previous = this.alerts.get(key);
      const alert = {
        ...market,
        primary: String(primary),
        secondary: String(secondary),
        firstSeen: previous?.firstSeen ?? now,
        lastSeen: now,
      };
      this.alerts.set(key, alert);
      if (!previous)
        this.log(JSON.stringify({ event: "oracle_disagreement", ...alert }));
    } catch {
      // Missing data is not evidence of disagreement or recovery.
    } finally {
      clearTimeout(timer);
    }
  }

  async drain(read: Query, invoke: Invoke, save: () => void) {
    const blocked = new Set<string>();
    for (const [id, entry] of Object.entries(this.store.pending)) {
      const { asset, expiry } = entry;
      const key = asset + "-" + expiry;
      if (blocked.has(key) || expiry > this.clock()) continue;
      const attempt: { stage: Stage } = { stage: "price" };
      try {
        const done = await recover(
          entry,
          this.clock(),
          read,
          invoke,
          (step) => {
            attempt.stage = step;
            if (
              (step === "refund" || step === "resolve") &&
              this.alerts.delete(key)
            )
              this.log(
                JSON.stringify({
                  event: "oracle_disagreement_closed",
                  asset,
                  expiry,
                  outcome: step === "refund" ? "voided" : "settled",
                  at: this.clock(),
                }),
              );
          },
        );
        if (!done) continue;
      } catch {
        const { stage } = attempt;
        const attempts = (this.failures.get(id)?.attempts ?? 0) + 1;
        this.failures.set(id, { stage, attempts });
        // One failed market call per pass. Position failures are independent.
        if (["price", "settle", "void_market"].includes(stage))
          blocked.add(key);
        if (stage === "settle")
          await this.diagnose(key, { asset, expiry }, read);
        this.log(
          JSON.stringify({
            event: "keeper_retry",
            asset,
            expiry,
            stage,
            attempts,
          }),
        );
        continue;
      }
      this.failures.delete(id);
      delete this.store.pending[id];
      save();
    }
  }

  snapshot() {
    const now = this.clock();
    const groups = new Map<
      string,
      Market & {
        positions: number;
        ageSeconds: number;
        deadline: number;
        failure?: Failure;
      }
    >();
    let duePositions = 0;
    for (const [id, entry] of Object.entries(this.store.pending)) {
      const { asset, expiry } = entry;
      if (expiry > now) continue;
      const key = asset + "-" + expiry;
      const group = groups.get(key) ?? {
        asset,
        expiry,
        positions: 0,
        ageSeconds: now - expiry,
        deadline: expiry + settlementWindow,
      };
      if (entry.user) {
        group.positions++;
        duePositions++;
      }
      const failure = this.failures.get(id);
      if (failure && failure.attempts >= (group.failure?.attempts ?? 0))
        group.failure = failure;
      groups.set(key, group);
    }
    const markets = [...groups.values()].sort((a, b) => a.expiry - b.expiry);
    const oldestSeconds = markets[0]?.ageSeconds ?? 0;
    const reasons: string[] = [];
    if (this.completed === null) reasons.push("starting");
    if (now - (this.completed ?? this.started ?? now) >= staleSeconds)
      reasons.push("stale");
    if (this.passFailed) reasons.push("pass_failed");
    if (this.unscanned === null) {
      if (this.completed !== null) reasons.push("scan_failed");
    } else if (this.unscanned > 0) reasons.push("catching_up");
    if (this.creationFailures) reasons.push("creation_failed");
    if (oldestSeconds >= overdueSeconds) reasons.push("overdue");
    if (this.alerts.size) reasons.push("oracle_disagreement");
    return {
      healthy: !reasons.length,
      reasons,
      now,
      lastStarted: this.started,
      lastCompleted: this.completed,
      unscannedTickets: this.unscanned,
      creationFailures: this.creationFailures,
      dueMarkets: markets.length,
      duePositions,
      oldestSeconds,
      alerts: [...this.alerts.values()],
      markets,
    };
  }
}

export function monitoringServer(monitor: KeeperMonitor) {
  return createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    if (
      req.method !== "GET" ||
      !["/livez", "/healthz", "/backlog"].includes(req.url ?? "")
    ) {
      res.writeHead(404).end("{}");
      return;
    }
    if (req.url === "/livez") {
      res.end('{"alive":true}');
      return;
    }
    const { markets, ...health } = monitor.snapshot();
    if (req.url === "/healthz" && !health.healthy) res.statusCode = 503;
    res.end(
      JSON.stringify(req.url === "/backlog" ? { ...health, markets } : health),
    );
  });
}

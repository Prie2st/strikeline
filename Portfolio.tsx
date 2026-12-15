import { ArrowUpRight } from "lucide-react";
import { fmt } from "./Chart";
import { type Trade, won, round } from "./model";
import { explorer } from "./transactions";

export function net(t: Trade) {
  return t.voided ? 0 : round((won(t) ? t.units : 0) - t.cost);
}

export function NetAmount({ amount }: { amount: number }) {
  return (
    <strong className={amount > 0 ? "gain" : amount < 0 ? "loss" : ""}>
      {amount > 0 ? "+" : amount < 0 ? "−" : ""}$
      {fmt(Math.abs(amount), amount !== 0 && Math.abs(amount) < 0.01 ? 7 : 2)}
    </strong>
  );
}

export function HistorySummary({ rows }: { rows: Trade[] }) {
  const wins = rows.filter((t) => !t.voided && won(t)).length;
  const refunds = rows.filter((t) => t.voided).length;
  return (
    <div className="history-total">
      <div>
        <small>Closed net · before network fees</small>
        <NetAmount amount={round(rows.reduce((n, t) => n + net(t), 0))} />
      </div>
      <div>
        {wins} won · {rows.length - wins - refunds} lost · {refunds} refunded
      </div>
    </div>
  );
}

export function Receipts({ trade: t }: { trade: Trade }) {
  const entries = Object.entries({
    Purchase: t.tx,
    Settlement: t.settlement,
    Redemption: t.redemption,
    Void: t.void_tx,
    Refund: t.refund_tx,
  }).filter(([, hash]) => explorer(hash));
  if (!entries.length) return null;
  return (
    <details className="receipts">
      <summary>Testnet transactions</summary>
      {entries.map(([label, hash]) => (
        <a key={label} href={explorer(hash)} target="_blank" rel="noreferrer">
          {label} <ArrowUpRight size={13} />
        </a>
      ))}
    </details>
  );
}

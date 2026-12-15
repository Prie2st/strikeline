import { useRef, useState } from "react";
import { assets } from "./chain";
import { spots, won, round, type Trade } from "./model";
import { fmt } from "./Chart";

export function DemoExpiry({
  trade,
  trades,
  finish,
}: {
  trade: Trade;
  trades: Trade[];
  finish: (close: number | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const spot = spots[assets.indexOf(trade.asset)];
  const standard = round(spot * 0.996);
  const [price, setPrice] = useState(String(standard));
  const close = Number(price);
  const valid = close > 0 && close <= 1e9 && round(close) === close;
  const group = trades.filter(
    (t) =>
      t.asset === trade.asset &&
      t.expiry === trade.expiry &&
      !t.close &&
      !t.voided,
  );
  const premium = group.reduce((s, t) => s + t.cost, 0);
  const payout = group.reduce(
    (s, t) => s + (won({ ...t, close }) ? t.units : 0),
    0,
  );
  const net = round(payout - premium);
  return (
    <>
      <aside className="demo-actions">
        <button onClick={() => finish(standard)}>Simulate expiry</button>
        <button
          className="customize"
          onClick={() => dialog.current?.showModal()}
        >
          Choose outcome
        </button>
      </aside>
      <dialog
        className="scenario"
        ref={dialog}
        aria-labelledby={"scenario-" + trade.id}
      >
        <div className="row">
          <strong>DEMO · {trade.asset}</strong>
          <button aria-label="Close" onClick={() => dialog.current?.close()}>
            ×
          </button>
        </div>
        <h2 id={"scenario-" + trade.id}>Simulate market close</h2>
        <p>
          Applies to {group.length} open{" "}
          {group.length === 1 ? "position" : "positions"} expiring{" "}
          {new Date(trade.expiry * 1000)
            .toISOString()
            .slice(0, 16)
            .replace("T", " ")}{" "}
          UTC.
        </p>
        <label>
          Closing price in USD
          <input
            type="number"
            step="any"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </label>
        <div className="durations">
          <button onClick={() => setPrice(String(round(spot * 0.95)))}>
            −5%
          </button>
          <button onClick={() => setPrice(String(trade.strike))}>
            At strike
          </button>
          <button onClick={() => setPrice(String(round(spot * 1.05)))}>
            +5%
          </button>
        </div>
        <div className="scenario-preview" aria-live="polite">
          {valid ? (
            <>
              <div className="row">
                Payout <strong>${fmt(payout)}</strong>
              </div>
              <div className="row">
                After premiums{" "}
                <strong>
                  {net < 0 ? "−" : net > 0 ? "+" : ""}${fmt(Math.abs(net))}
                </strong>
              </div>
            </>
          ) : (
            "Enter a positive price up to $1 billion with at most seven decimal places."
          )}
        </div>
        <button
          className="primary"
          disabled={!valid}
          onClick={() => finish(close)}
        >
          Apply closing price
        </button>
        <hr />
        <strong>Oracle unavailable</strong>
        <p>
          Skip ahead 24 hours without a verified price. Claim ${fmt(premium)} in
          premium refunds from Portfolio.
        </p>
        <button className="timeout" onClick={() => finish(null)}>
          Simulate timeout
        </button>
      </dialog>
    </>
  );
}

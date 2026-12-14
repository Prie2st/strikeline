import { useEffect, useState } from "react";
import { Trophy, ArrowRight, RefreshCw } from "lucide-react";
import { fmt } from "./Chart";
import { live, market, won, type Trade } from "./model";
import { rank, type Score } from "./ranking";

type Board = {
  market: string;
  status: string;
  updated?: number;
  start?: number;
  rows: Score[];
};
export function Leaderboard({
  trades,
  user,
  explore,
}: {
  trades: Trade[];
  user: string;
  explore: () => void;
}) {
  const [board, setBoard] = useState<Board>();
  const [error, setError] = useState(false);
  const [retry, refresh] = useState(0);
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (!live) return;
    let active = true;
    async function load() {
      try {
        const res = await fetch("/api/leaderboard", {
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw Error();
        const result: Board = await res.json();
        if (result.market !== market || !Array.isArray(result.rows))
          throw Error();
        if (active) {
          setBoard(result);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      }
    }
    load();
    const timer = setInterval(load, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [retry]);
  const scores = live
    ? (board?.rows ?? [])
    : rank(
        trades
          .filter((t) => t.close)
          .map((t) => ({
            user: "Demo wallet",
            cost: BigInt(Math.round(t.cost * 1e7)),
            units: t.units,
            won: won(t),
          })),
      );
  const stale =
    error ||
    board?.status === "stale" ||
    (board?.updated && Date.now() - board.updated > 60000);
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(scores.length / 20) - 1),
  );
  const start = current * 20;
  return (
    <>
      <h1>Leaderboard</h1>
      <section className="board">
        <div className="row">
          <h2>
            <Trophy size={20} />
            Settled results
          </h2>
          <small>{live ? "Stellar testnet" : "Local demo"}</small>
        </div>
        <p>
          Ranked by payouts earned minus premiums on settled positions.
          Unclaimed wins count immediately. Network fees are excluded.
        </p>
        {live ? (
          <div className="row boardSync">
            <small>
              {stale
                ? "Index unavailable. Saved results may be outdated."
                : board?.status === "ready"
                  ? "Indexed from ledger " + board.start
                  : "Syncing events…"}{" "}
              {board?.updated &&
                " · " +
                  new Date(board.updated).toISOString().slice(11, 19) +
                  " UTC"}
            </small>
            <button onClick={() => refresh((n) => n + 1)}>
              <RefreshCw size={15} />
              Refresh
            </button>
          </div>
        ) : (
          <small>Only simulated trades from this browser appear here.</small>
        )}
        {scores.length ? (
          <>
            <table>
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Wallet</th>
                  <th>Settled</th>
                  <th>Win rate</th>
                  <th>Net USDC</th>
                </tr>
              </thead>
              <tbody>
                {scores.slice(start, start + 20).map((s, i) => {
                  const net = Number(s.net) / 1e7;
                  return (
                    <tr key={s.user} className={user === s.user ? "mine" : ""}>
                      <td>{start + i + 1}</td>
                      <td title={s.user}>
                        {live
                          ? s.user.slice(0, 5) + "…" + s.user.slice(-4)
                          : s.user}
                        {user === s.user && live ? " (you)" : ""}
                      </td>
                      <td>{s.settled}</td>
                      <td>{fmt((100 * s.wins) / s.settled, 1)}%</td>
                      <td
                        className={net < 0 ? "loss" : "gain"}
                        title={net.toFixed(7)}
                      >
                        {net > 0 ? "+" : ""}
                        {fmt(net, Math.abs(net) < 0.01 && net !== 0 ? 7 : 2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {scores.length > 20 && (
              <div className="row">
                <button
                  disabled={!current}
                  onClick={() => setPage(current - 1)}
                >
                  Previous
                </button>
                <small>
                  {start + 1}–{Math.min(scores.length, start + 20)} of{" "}
                  {scores.length}
                </small>
                <button
                  disabled={start + 20 >= scores.length}
                  onClick={() => setPage(current + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </>
        ) : (
          (!live || (!stale && board?.status === "ready")) && (
            <div className="empty">
              <Trophy size={32} />
              <h2>No settled positions yet</h2>
              <p>
                {live
                  ? "Results appear when the oracle price is recorded."
                  : "Open a position and simulate expiry in Portfolio to see your result."}
              </p>
              <button className="primary" onClick={explore}>
                Explore markets <ArrowRight size={16} />
              </button>
            </div>
          )
        )}
      </section>
    </>
  );
}

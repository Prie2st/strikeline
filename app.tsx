import { Feedback, type Tone } from "./Feedback";
import { TransactionIssue } from "./transactions";
import { HistorySummary, NetAmount, Receipts, net } from "./Portfolio";
import { exposureLimits } from "./risk";
import { DemoExpiry } from "./DemoExpiry";
import { settlementWindow } from "./recovery";
import { Leaderboard } from "./Leaderboard";
import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  Shield,
  ChartNoAxesCombined,
  Wallet,
  ChevronDown,
  Clock3,
  Layers,
  Minus,
  Plus,
  Check,
  Activity,
  Info,
  Settings2,
  RotateCcw,
  Bitcoin,
} from "lucide-react";
import "@fontsource-variable/inter";
import "./style.css";
import {
  assets,
  periods,
  expiry,
  sym,
  time as timestamp,
  addr,
  uint,
  usd,
  sendTracked,
  type Arg,
} from "./chain";
import {
  vaultOutput,
  spots,
  steps,
  round,
  type State,
  type Order,
  history,
  snapshot,
  encode,
  initial,
  live,
  market,
  quote,
  simulated,
  won,
  type Point,
} from "./model";
import { Chart, clock, fmt } from "./Chart";
const now = () => Math.floor(Date.now() / 1000);
const names = ["Bitcoin", "Ethereum", "Stellar"],
  labels = ["15m", "1h", "4h", "1d"];
const storage = "strikeline-local-1";
const short = (u: string) =>
  u.length > 15 ? u.slice(0, 5) + "…" + u.slice(-4) : u;
function Switch({
  items,
  value,
  onChange,
}: {
  items: string[];
  value: number;
  onChange: (i: number) => void;
}) {
  return (
    <div className="switch">
      {items.map((v, i) => (
        <button
          key={v}
          aria-pressed={value === i}
          className={value === i ? "active" : ""}
          onClick={() => onChange(i)}
        >
          {v}
        </button>
      ))}
    </div>
  );
}
function Coin({ i }: { i: number }) {
  return (
    <span aria-hidden="true" className={"coin c" + i}>
      {[<Bitcoin size={26} strokeWidth={2.8} />, "♦", "✦"][i]}
    </span>
  );
}
function App() {
  const lastWrite = React.useRef(0);
  const [page, go] = useState(0),
    [asset, choose] = useState(0),
    [menu, open] = useState(false),
    [frame, zoom] = useState(live ? 2 : 3),
    [period, duration] = useState(1),
    [mode, predict] = useState(0),
    [side, direction] = useState("Below");
  const [offset, move] = useState(-1),
    [gap, widen] = useState(2),
    [amount, input] = useState("100"),
    [slip, limit] = useState("1"),
    [settings, toggle] = useState(false);
  const [state, update] = useState<State>(() =>
    live
      ? { ...initial, pool: { ...initial.pool, cash: 0, shares: 0 } }
      : JSON.parse(localStorage.getItem(storage) || "null") || initial,
  );
  const [user, login] = useState(""),
    [busy, wait] = useState(false),
    [message, setMessage] = useState(""),
    [tone, setTone] = useState<Tone>("success"),
    [hash, setHash] = useState(""),
    [historyAsset, selectHistory] = useState("All assets"),
    [feedFailed, setFeedFailed] = useState(false),
    [feedRetry, retryFeed] = useState(0),
    [syncFailed, setSyncFailed] = useState(false),
    [time, tick] = useState(now),
    [revision, reload] = useState(0);
  useEffect(() => {
    if (!message || live || tone !== "success") return;
    const timer = setTimeout(() => notify(""), 6500);
    return () => clearTimeout(timer);
  }, [message, tone]);
  const [rows, setRows] = useState<Point[]>([]),
    [quoted, setQuoted] = useState<{ key: string; value: number }>(),
    [prices, setPrices] = useState<number[][]>([]);
  const [filter, filterBy] = useState(0);
  const [phase, setPhase] = useState("");
  function notify(text: string, status: Tone = "success", receipt = "") {
    setMessage(text);
    setTone(status);
    setHash(receipt);
  }
  const [quoteFailed, failQuote] = useState(false);
  const [vaultTab, tab] = useState(0),
    [quantity, enter] = useState("500");
  const symbol = assets[asset],
    step = steps[asset],
    digits = asset === 2 ? 4 : 2;
  const bucket = Math.floor(time / 300) * 300;
  useEffect(() => {
    const t = setInterval(() => tick(now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!live) return;
    let active = true;
    snapshot(user, lastWrite.current)
      .then((s) => {
        if (active) {
          update(s);
          setSyncFailed(false);
        }
      })
      .catch(() => {
        if (active) setSyncFailed(true);
      });
    return () => {
      active = false;
    };
  }, [user, revision, Math.floor(time / 60)]);
  useEffect(() => {
    if (!live) return;
    let active = true;
    setRows([]);
    setFeedFailed(false);
    history(symbol)
      .then((r) => active && setRows(r))
      .catch(() => active && setFeedFailed(true));
    return () => {
      active = false;
    };
  }, [symbol, bucket, feedRetry]);
  const frames = live ? ["15m", "30m", "1h"] : ["15m", "1h", "4h", "1D"];
  const data = (live ? rows : simulated(asset, bucket)).slice(
    -(live ? [4, 7, 13] : [4, 13, 49, 289])[frame],
  );
  const spot = data.at(-1)?.p ?? spots[asset],
    change = (spot / (data[0]?.p || spot) - 1) * 100;
  const strikeAt = (n: number) => round((Math.round(spot / step) + n) * step);
  const strike = strikeAt(offset),
    upper = side === "Range" ? strikeAt(offset + gap) : 0;
  const p = periods[period];
  let end = live ? expiry(time, p) : bucket + p;
  // A simulated market that has closed must not accept a second trade.
  if (!live)
    while (
      state.trades.some(
        (t) => (t.close || t.voided) && t.asset === symbol && t.expiry === end,
      )
    )
      end += 300;
  const seconds = Math.max(0, end - time - 120);
  const countdown = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  const tomorrow = Math.floor(end / 86400) > Math.floor(time / 86400);
  const stale = live && !!data.length && time - data.at(-1)!.t > 600;
  const units = Number(amount),
    valid =
      Number.isSafeInteger(units) &&
      units > 0 &&
      units <= 4294967295 &&
      strike > 0 &&
      Number(slip) >= 0 &&
      Number(slip) <= 20 &&
      !!slip &&
      end - time > 120 &&
      !stale &&
      data.length > 1;
  const order: Order = {
    asset: symbol,
    expiry: end,
    units,
    strike,
    upper,
    side,
  };
  const ladder = [2, 1, 0, -1, -2];
  const stamp = Math.floor(time / 30);
  const quoteKey = JSON.stringify([order, spot, stamp, revision]);
  const cost = valid && quoted?.key === quoteKey ? quoted.value : undefined;
  useEffect(() => {
    let active = true;
    setQuoted(undefined);
    failQuote(false);
    if (valid) {
      const timer = setTimeout(
        () =>
          quote(order, spot, time)
            .then((n) => active && setQuoted({ key: quoteKey, value: n }))
            .catch(() => active && failQuote(true)),
        live ? 300 : 0,
      );
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }
  }, [strike, upper, side, end, symbol, units, valid, spot, stamp, revision]);
  useEffect(() => {
    let active = true;
    setPrices([]);
    if (!stale && data.length > 1 && seconds > 0)
      Promise.all(
        ladder.map((k) =>
          Promise.all(
            ["Below", "Above"].map((side) =>
              quote(
                { ...order, strike: strikeAt(k), side, upper: 0, units: 1 },
                spot,
                time,
              ),
            ),
          ),
        ),
      )
        .then((v) => active && setPrices(v))
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [spot, symbol, end, stamp, data.length > 1, stale, seconds > 0]);
  const { pool, balance, trades } = state;
  const maxCost = cost
    ? Math.floor(Math.round(cost * 1e7) * (1 + Number(slip) / 100)) / 1e7
    : 0;
  const refundable = (t: (typeof trades)[number]) =>
    !t.close && (t.voided || (live && time >= t.expiry + settlementWindow));
  const openTrades = trades.filter((t) => !t.close && !refundable(t));
  const ready = trades.filter(
    (t) => !t.paid && (refundable(t) || (t.close && won(t))),
  );
  const paid = trades.filter((t) => t.paid && !t.voided);
  const closed = trades.filter((t) => t.paid || (t.close && !won(t)));
  const shown = [
    trades,
    openTrades,
    ready,
    closed.filter(
      (t) => historyAsset === "All assets" || t.asset === historyAsset,
    ),
  ][filter];
  const total = (items: typeof trades) =>
    items.reduce((sum, t) => sum + (refundable(t) ? t.cost : t.units), 0);
  const utilization = pool.cash ? (pool.locked * 100) / pool.cash : 0;
  const exit = pool.shares ? (pool.cash - pool.locked) / pool.shares : 1;
  const nav = pool.shares ? (pool.cash - pool.owed) / pool.shares : 1;
  const output = vaultOutput(pool, Number(quantity), !!vaultTab);
  const limits = exposureLimits(pool);
  const overCap = units > limits.contracts;
  const maxShares = Math.min(balance, limits.shares);
  const withdrawalBlocked = !!vaultTab && +quantity > limits.shares;
  const minimum = output
    ? Math.max(1, Math.floor(Math.round(output * 1e7) * 0.995)) / 1e7
    : 0;
  function save(s: State) {
    localStorage.setItem(storage, JSON.stringify(s));
    update(s);
  }
  async function action(fn: () => Promise<void>) {
    setPhase("");
    wait(true);
    notify("");
    try {
      await fn();
    } catch (e) {
      if (e instanceof TransactionIssue) {
        notify(e.message, e.uncertain ? "uncertain" : "error", e.hash);
        reload((v) => v + 1);
      } else {
        const detail = e instanceof Error ? e.message.slice(0, 180) : "";
        notify(
          /reject|cancel|declin/i.test(detail)
            ? "Wallet request cancelled. No transaction submitted."
            : detail ||
                "Request interrupted. Check your wallet before retrying.",
          "error",
        );
      }
    } finally {
      setPhase("");
      wait(false);
    }
  }
  async function connect() {
    setPhase(user ? "Disconnecting wallet…" : "Connecting wallet…");
    if (user) {
      if (live) await (await import("./wallet")).disconnect();
      login("");
      return;
    }
    login(live ? await (await import("./wallet")).connect() : "Demo wallet");
  }
  async function submit(method: string, ...args: Arg[]) {
    setPhase("Preparing transaction…");
    const { sign } = await import("./wallet");
    const hash = await sendTracked(
      market,
      user,
      async (envelope) => {
        setPhase("Approve in wallet…");
        const signed = await sign(envelope);
        setPhase("Submitting to Stellar…");
        return signed;
      },
      (text, id) => {
        setPhase(text);
        setHash(id);
      },
      method,
      ...args,
    );
    reload((v) => v + 1);
    lastWrite.current = Date.now();
    const operation: Record<string, string> = {
      buy: "Position opened",
      settle: "Market settled",
      refund: "Premium refunded",
      redeem: "Payout redeemed",
      deposit: "Deposit confirmed",
      withdraw: "Withdrawal confirmed",
    };
    notify(
      (operation[method] || "Transaction confirmed") + " · Stellar testnet",
      "success",
      hash,
    );
  }
  async function buy() {
    if (!cost || !valid) return;
    if (now() >= end - 120 || Math.floor(now() / 30) !== stamp) {
      tick(now());
      throw Error("Quote expired. Review the refreshed order before buying.");
    }
    if (overCap)
      throw Error("Order exceeds the vault’s 50% global exposure cap.");
    if (live) await submit("buy", addr(user), encode(order), usd(maxCost));
    else {
      if (cost > state.wallet) throw Error("Insufficient demo USDC");
      const open = trades.filter(
        (t) => t.asset === symbol && t.expiry === end && !t.close && !t.voided,
      );
      const equity = pool.cash - pool.owed;
      if (
        pool.cash - pool.locked < units ||
        open.reduce((v, t) => v + t.units, units) > equity / 5 ||
        [strike, upper].some(
          (k) =>
            k &&
            open.reduce(
              (v, t) => v + ([t.strike, t.upper].includes(k) ? t.units : 0),
              units,
            ) >
              equity / 20,
        )
      )
        throw Error(
          "Vault risk limit reached. Reduce the payout or choose another expiry.",
        );
      save({
        ...state,
        wallet: state.wallet - cost,
        pool: {
          ...pool,
          cash: pool.cash + cost,
          fees: pool.fees + cost,
          locked: pool.locked + units,
        },
        trades: [{ ...order, cost, id: trades.length, paid: false }, ...trades],
      });
      notify(
        "Demo position opened · " +
          units +
          " " +
          symbol +
          " contracts for $" +
          fmt(cost) +
          ". Choose an outcome below.",
      );
    }
    filterBy(0);
    go(1);
    window.scrollTo(0, 0);
  }
  function settle(id: number, close: number | null) {
    if (live) return;
    const target = trades.find((t) => t.id === id)!;
    const nextPool = { ...pool };
    const next = trades.map((t) => {
      if (
        t.asset !== target.asset ||
        t.expiry !== target.expiry ||
        t.close ||
        t.voided
      )
        return t;
      if (close === null) {
        nextPool.locked = round(nextPool.locked - t.units + t.cost);
        nextPool.owed = round(nextPool.owed + t.cost);
        nextPool.fees = round(nextPool.fees - t.cost);
        return { ...t, voided: true };
      }
      const settled = { ...t, close };
      if (won(settled)) nextPool.owed = round(nextPool.owed + t.units);
      else nextPool.locked = round(nextPool.locked - t.units);
      return settled;
    });
    save({ ...state, trades: next, pool: nextPool });
    filterBy(0);
    notify(
      close === null
        ? "Demo timeout. Premiums are ready to refund."
        : "Demo market closed at $" + fmt(close, 7) + ".",
    );
  }
  async function claim(t: (typeof trades)[number]) {
    if (t.paid) return;
    if (live)
      return submit(
        refundable(t) ? "refund" : "redeem",
        addr(user),
        uint(t.id),
      );
    if (!t.voided && (!t.close || !won(t))) return;
    const n = t.voided ? t.cost : t.units;
    notify(
      (t.voided ? "Refunded" : "Redeemed") +
        " $" +
        fmt(n) +
        " to your demo wallet.",
    );
    save({
      ...state,
      trades: trades.map((row) =>
        row.id === t.id ? { ...row, paid: true } : row,
      ),
      wallet: round(state.wallet + n),
      pool: {
        ...pool,
        cash: round(pool.cash - n),
        locked: round(pool.locked - n),
        owed: round(pool.owed - n),
      },
    });
  }
  async function fund() {
    const n = Number(quantity);
    if (!Number.isFinite(n) || n <= 0 || round(n) !== n || (!vaultTab && n < 1))
      throw Error(
        "Check amount. Minimum deposit is 1 USDC. Use up to 7 decimals.",
      );
    if (withdrawalBlocked)
      throw Error("Withdrawal exceeds the vault’s 50% global exposure cap.");
    if (!output)
      throw Error("This amount would return less than one base unit.");
    if (vaultTab && n === pool.shares && pool.locked > pool.owed)
      throw Error(
        "Wait for all open positions to resolve before the last withdrawal.",
      );
    if (live)
      return submit(
        vaultTab ? "withdraw" : "deposit",
        addr(user),
        usd(n),
        usd(minimum),
      );
    const value = vaultTab ? -output : n,
      shares = vaultTab ? -n : output;
    if (
      value > state.wallet ||
      -value > pool.cash - pool.locked ||
      -shares > balance
    )
      throw Error("Insufficient balance or free liquidity");
    save({
      ...state,
      balance: round(balance + shares),
      wallet: state.wallet - value,
      pool: {
        ...pool,
        cash: pool.cash + value,
        shares: round(pool.shares + shares),
      },
    });
    notify(
      (vaultTab ? "Demo withdrawal complete" : "Demo deposit complete") +
        " · " +
        fmt(output, 7) +
        (vaultTab ? " USDC received" : " shares received"),
    );
  }
  const cta = (label: string, fn: () => Promise<void>, blocked = false) => (
    <button
      className="primary"
      disabled={busy || (!!user && blocked)}
      onClick={() => action(user ? fn : connect)}
    >
      {busy
        ? phase || "Processing…"
        : user
          ? label
          : live
            ? "Connect wallet"
            : "Use demo wallet"}
      <ArrowRight size={18} />
    </button>
  );
  const money = (n: number) => "$" + fmt(n, digits);
  return (
    <>
      <header>
        <div className="wrap bar">
          <button className="brand" onClick={() => go(0)}>
            <span className="mark">
              <i />
              <i />
              <i />
            </span>
            Strikeline
          </button>
          <nav>
            {["Trade", "Portfolio", "Vault", "Leaderboard"].map((t, i) => (
              <button
                key={t}
                onClick={() => {
                  if (!live) notify("");
                  selectHistory("All assets");
                  go(i);
                  open(false);
                  filterBy(0);
                  window.scrollTo(0, 0);
                }}
                aria-current={page === i ? "page" : undefined}
                className={page === i ? "selected" : ""}
              >
                {t}
              </button>
            ))}
          </nav>
          <div className="right">
            <span className="network">
              <i />
              {live ? "Stellar testnet" : "Local demo"}
            </span>
            <button
              className="wallet"
              disabled={busy}
              title={user ? "Disconnect wallet" : ""}
              onClick={() => action(connect)}
            >
              <Wallet size={17} />
              {user ? short(user) : live ? "Connect wallet" : "Use demo wallet"}
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        {(phase || message) && (
          <Feedback
            message={phase || message}
            tone={phase ? "pending" : tone}
            hash={hash}
            dismiss={() => notify("")}
          />
        )}
        {syncFailed && (
          <p className="warning" role="alert">
            Balances and positions may be out of date.{" "}
            <button onClick={() => reload((v) => v + 1)}>Refresh data</button>
          </p>
        )}
        {!page ? (
          <div className="layout">
            <div className="left">
              <section className="graph">
                <div className="row top">
                  <div className="picker">
                    <button
                      className="pair"
                      aria-expanded={menu}
                      onClick={() => open(!menu)}
                    >
                      <Coin i={asset} />
                      {names[asset]} <small>{symbol}/USD</small>
                      <ChevronDown size={18} />
                    </button>
                    {menu && (
                      <div className="menu">
                        {assets.map((a, i) => (
                          <button
                            key={a}
                            onClick={() => {
                              choose(i);
                              move(-1);
                              open(false);
                            }}
                          >
                            <Coin i={i} />
                            {names[i]} {i === asset && <Check size={16} />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <Switch items={frames} value={frame} onChange={zoom} />
                </div>
                <div className="spot">
                  {data.length ? money(spot) : "—"}{" "}
                  <span className={change >= 0 ? "green" : "red"}>
                    {change >= 0 ? (
                      <ArrowUpRight size={16} />
                    ) : (
                      <ArrowDownRight size={16} />
                    )}
                    {fmt(Math.abs(change))}%
                  </span>
                  <small>{frames[frame]}</small>
                </div>
                {data.length > 1 ? (
                  <Chart
                    data={data}
                    digits={digits}
                    strike={strike}
                    upper={upper}
                  />
                ) : feedFailed ? (
                  <p role="alert" className="warning">
                    Price history unavailable. Trading paused.{" "}
                    <button onClick={() => retryFeed((i) => i + 1)}>
                      Retry
                    </button>
                  </p>
                ) : (
                  <p>Waiting for oracle data…</p>
                )}
                <div className="row caption">
                  <span>
                    <Activity size={15} />
                    {live ? "Reflector" : "Simulated prices"}
                  </span>
                  <span>
                    {live && data.length
                      ? "As of " + clock(data.at(-1)!.t) + " UTC"
                      : "5 min intervals · UTC"}
                  </span>
                </div>
              </section>
              <section className="ladder">
                <div className="row">
                  <h2>
                    <Layers size={19} />
                    Strike ladder
                  </h2>
                  <small>$1 payout per contract</small>
                </div>
                <div className="line heading">
                  <span>Strike price</span>
                  <span>Below</span>
                  <span>Above</span>
                </div>
                {ladder.map((k, i) => (
                  <div
                    key={k}
                    className={"line " + (k === offset ? "chosen" : "")}
                  >
                    <button onClick={() => move(k)}>
                      {money(strikeAt(k))}
                      {k === offset && <Check size={15} />}
                    </button>
                    {["Below", "Above"].map((s, j) => (
                      <button
                        key={s}
                        className={j ? "green" : "red"}
                        onClick={() => {
                          move(k);
                          direction(s);
                          if (j) predict(1);
                        }}
                      >
                        {j ? (
                          <ArrowUpRight size={15} />
                        ) : (
                          <ArrowDownRight size={15} />
                        )}
                        {prices[i] ? fmt(prices[i][j] * 100, 1) + "¢" : "—"}
                      </button>
                    ))}
                  </div>
                ))}
              </section>
            </div>
            <section className="ticket">
              <div className="modes">
                {["Protect", "Predict"].map((v, i) => (
                  <button
                    className={mode === i ? "active" : ""}
                    key={v}
                    onClick={() => {
                      predict(i);
                      direction(i ? "Above" : "Below");
                      move(i ? 1 : -1);
                    }}
                  >
                    {i ? (
                      <ChartNoAxesCombined size={18} />
                    ) : (
                      <Shield size={18} />
                    )}
                    {v}
                  </button>
                ))}
              </div>
              {mode ? (
                <Switch
                  items={["Above", "Below", "Range"]}
                  value={["Above", "Below", "Range"].indexOf(side)}
                  onChange={(i) => direction(["Above", "Below", "Range"][i])}
                />
              ) : (
                <p>
                  Get paid if {symbol} closes at or below {money(strike)}.
                </p>
              )}
              {!!mode && (
                <p>
                  {symbol} must close{" "}
                  {side === "Above"
                    ? "above " + money(strike)
                    : side === "Below"
                      ? "at or below " + money(strike)
                      : "above " +
                        money(strike) +
                        " and at or below " +
                        money(upper)}
                  .
                </p>
              )}
              <div className="row field">
                Expiry{" "}
                <small>
                  <Clock3 size={14} />
                  {tomorrow ? "Tomorrow · " : ""}
                  {clock(end)} UTC
                </small>
              </div>
              <div className="durations">
                {labels.map((s, i) => (
                  <button
                    key={s}
                    aria-pressed={period === i}
                    className={period === i ? "active" : ""}
                    onClick={() => duration(i)}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="row cutoff">
                <span>{seconds ? "Trading closes in" : "Trading closed"}</span>
                <b>{countdown}</b>
              </div>
              {[strike, upper].filter(Boolean).map((value, i) => (
                <React.Fragment key={i}>
                  <div className="field">
                    {i
                      ? "Upper strike"
                      : upper
                        ? "Lower strike"
                        : "Strike price"}
                  </div>
                  <div className="stepper">
                    <button
                      aria-label="Decrease strike"
                      onClick={() =>
                        i
                          ? widen(Math.max(1, gap - 1))
                          : strike > step && move(offset - 1)
                      }
                    >
                      <Minus size={17} />
                    </button>
                    {money(value)}
                    <button
                      aria-label="Increase strike"
                      onClick={() => (i ? widen(gap + 1) : move(offset + 1))}
                    >
                      <Plus size={17} />
                    </button>
                  </div>
                </React.Fragment>
              ))}
              <label className="field" htmlFor="amount">
                Contracts
              </label>
              <div className="amount">
                <input
                  id="amount"
                  type="number"
                  min="1"
                  value={amount}
                  onChange={(e) => input(e.target.value)}
                />
                <div>
                  {[10, 50, 100].map((n) => (
                    <button
                      key={n}
                      aria-pressed={units === n}
                      onClick={() => input(String(n))}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <div className="summary">
                <div className="row">
                  Price per contract
                  <b>{cost ? fmt((cost / units) * 100, 2) + "¢" : "—"}</b>
                </div>
                <div className="row">
                  Payout multiple<b>{cost ? fmt(units / cost) + "×" : "—"}</b>
                </div>
                <button
                  className="row"
                  aria-expanded={settings}
                  onClick={() => toggle(!settings)}
                >
                  Max slippage{" "}
                  <b>
                    {slip}% <Settings2 size={15} />
                  </b>
                </button>
                {settings && (
                  <label className="slippage">
                    Slippage % (0–20)
                    <input
                      type="number"
                      min="0"
                      max="20"
                      step="0.1"
                      value={slip}
                      onChange={(e) => limit(e.target.value)}
                    />
                  </label>
                )}
              </div>
              <div className="result">
                <div className="row">
                  Estimated premium
                  <b>{cost ? "$" + fmt(cost, cost < 0.1 ? 4 : 2) : "—"}</b>
                </div>
                <div className="row">
                  Maximum premium
                  <b>
                    {valid && cost
                      ? "$" +
                        maxCost.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 7,
                        })
                      : "—"}
                  </b>
                </div>
                <div className="row">
                  Est. net if you win{" "}
                  <b>
                    {cost ? <NetAmount amount={round(units - cost)} /> : "—"}
                  </b>
                </div>
                <div className="row">
                  Potential payout<b>{valid ? "$" + fmt(units) : "—"}</b>
                </div>
              </div>
              {cta(
                mode ? "Buy " + side : "Protect " + symbol,
                buy,
                !valid || !cost || overCap,
              )}
              <small className="fine" role="status">
                <Info size={14} />
                {stale
                  ? "Price feed is stale. Trading paused."
                  : !seconds
                    ? "Select a later expiry."
                    : !Number.isSafeInteger(units) ||
                        units < 1 ||
                        units > 4294967295
                      ? "Enter a positive whole number of contracts."
                      : !slip || +slip < 0 || +slip > 20
                        ? "Set slippage between 0% and 20%."
                        : overCap
                          ? "The 50% global exposure cap allows up to " +
                            limits.contracts +
                            " more contracts across all markets."
                          : quoteFailed
                            ? "Quote unavailable. Try another expiry."
                            : cost
                              ? "Maximum loss is the full premium" +
                                (live ? " plus network fees." : ".")
                              : "Waiting for a tradable quote"}
                {quoteFailed && (
                  <button onClick={() => reload((v) => v + 1)}>Retry</button>
                )}
              </small>
              <details className="risk-note">
                <summary>How settlement and refunds work</summary>
                <p>
                  Only the price at expiry counts. Crossing a strike earlier
                  does not secure a payout. Net estimates use the quoted premium
                  and exclude network fees.
                </p>
                <p>
                  {live
                    ? "Missing prices or oracle disagreement can delay settlement."
                    : "Demo prices and outcomes are simulated."}{" "}
                  After 24 hours without settlement, claim the original premium
                  in Portfolio. Even a winning prediction then earns no payout.
                  Network fees are nonrefundable.
                </p>
              </details>
            </section>
          </div>
        ) : page === 1 ? (
          <>
            <h1>Portfolio</h1>
            {user && (
              <div className="metrics">
                <section>
                  <small>Open positions</small>
                  <strong>{openTrades.length}</strong>
                  <small>${fmt(total(openTrades))} potential payout</small>
                </section>
                <section>
                  <small>Ready to claim</small>
                  <strong>${fmt(total(ready))}</strong>
                  <small>
                    {ready.length} {ready.length === 1 ? "claim" : "claims"} ·{" "}
                    {ready.filter(refundable).length}{" "}
                    {ready.filter(refundable).length === 1
                      ? "refund"
                      : "refunds"}
                  </small>
                </section>
                <section>
                  <small>Total redeemed</small>
                  <strong>${fmt(total(paid))}</strong>
                  <small>Before premiums and fees</small>
                </section>
              </div>
            )}
            <section>
              <div className="row history-heading">
                <h2>Positions & history</h2>
                {!live && user && (
                  <small>Demo USDC · ${fmt(state.wallet)}</small>
                )}
              </div>
              {user && trades.length > 0 && (
                <div className="history-tools">
                  <div className="filters">
                    <Switch
                      items={["All", "Open", "Ready", "History"]}
                      value={filter}
                      onChange={filterBy}
                    />
                  </div>
                  {filter === 3 && (
                    <select
                      aria-label="History asset"
                      value={historyAsset}
                      onChange={(e) => selectHistory(e.target.value)}
                    >
                      {["All assets", ...assets].map((a) => (
                        <option key={a}>{a}</option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              {user && filter === 3 && shown.length > 0 && (
                <HistorySummary rows={shown} />
              )}
              {!user ? (
                <div className="empty">
                  Connect to view your positions.{cta("", connect)}
                </div>
              ) : !trades.length ? (
                <div className="empty">
                  No positions yet.
                  <button className="primary" onClick={() => go(0)}>
                    Explore markets
                  </button>
                </div>
              ) : !shown.length ? (
                <p>No positions in this view.</p>
              ) : (
                shown.map((t) => (
                  <div key={t.id} className="position">
                    <Coin i={assets.indexOf(t.asset)} />
                    <div>
                      {t.asset} · {t.side} $
                      {fmt(t.strike, t.asset === "XLM" ? 4 : 2)}{" "}
                      {t.upper
                        ? "– $" + fmt(t.upper, t.asset === "XLM" ? 4 : 2)
                        : ""}
                      <small>
                        {new Date(t.expiry * 1000)
                          .toISOString()
                          .slice(0, 16)
                          .replace("T", " ")}{" "}
                        UTC · ID {t.id}
                      </small>
                      {t.close ? (
                        <small>
                          Closed at ${fmt(t.close, t.asset === "XLM" ? 7 : 2)}
                        </small>
                      ) : t.voided ? (
                        <small>Voided after timeout</small>
                      ) : null}
                      <Receipts trade={t} />
                    </div>
                    <div className="position-value">
                      <span>
                        {t.units} {t.units === 1 ? "contract" : "contracts"} · $
                        {fmt(t.cost)} paid
                      </span>
                      <small>
                        {t.voided
                          ? "Premium refund"
                          : t.close
                            ? "$" + fmt(won(t) ? t.units : 0) + " payout"
                            : "$" + fmt(t.units) + " potential payout"}
                      </small>
                      {(t.voided || !!t.close) && (
                        <small>
                          Net <NetAmount amount={net(t)} />
                        </small>
                      )}
                    </div>
                    {t.paid ? (
                      <span className="badge green">
                        {t.voided ? "Refunded" : "Redeemed"}
                      </span>
                    ) : refundable(t) ? (
                      <button
                        disabled={busy}
                        onClick={() => action(() => claim(t))}
                      >
                        Refund ${fmt(t.cost)}
                      </button>
                    ) : !t.close ? (
                      live ? (
                        time < t.expiry ? (
                          "Open"
                        ) : (
                          <button
                            disabled={busy}
                            onClick={() =>
                              action(() =>
                                submit(
                                  "settle",
                                  sym(t.asset),
                                  timestamp(t.expiry),
                                ),
                              )
                            }
                          >
                            Settle market
                          </button>
                        )
                      ) : (
                        <DemoExpiry
                          trade={t}
                          trades={trades}
                          finish={(close) => settle(t.id, close)}
                        />
                      )
                    ) : won(t) ? (
                      <button
                        disabled={busy}
                        onClick={() => action(() => claim(t))}
                      >
                        Redeem ${t.units}
                      </button>
                    ) : (
                      <span className="badge muted">No payout</span>
                    )}
                  </div>
                ))
              )}
            </section>
          </>
        ) : page === 3 ? (
          <Leaderboard user={user} trades={trades} explore={() => go(0)} />
        ) : (
          <>
            <h1>USDC vault</h1>
            <div className="layout">
              <section>
                <h2>Liquidity overview</h2>
                <div className="spot">${fmt(pool.cash)}</div>
                <div className="meter">
                  <span style={{ width: utilization + "%" }} />
                </div>
                <div className="row legend">
                  <small>{fmt(utilization, 1)}% reserved</small>
                  <small>{fmt(100 - utilization, 1)}% free</small>
                </div>
                <p>
                  Earn trading premiums and cover winning positions. Payouts can
                  exceed premiums and reduce the value of your shares.
                </p>
                <div className="summary">
                  {Object.entries({
                    "Open exposure": "$" + fmt(pool.locked - pool.owed),
                    "Global cap (50% of equity)":
                      "$" + fmt((pool.cash - pool.owed) / 2),
                    "Vault withdrawal limit": "$" + fmt(limits.withdrawal, 7),
                    "Reserved payouts": "$" + fmt(pool.locked),
                    "Premiums less voids": "$" + fmt(pool.fees),
                    "Deposit price per share": "$" + fmt(nav, 7),
                    "Exit value per share": "$" + fmt(exit, 7),
                    "Estimated return per share": fmt((nav - 1) * 100, 3) + "%",
                    "Your shares": user ? fmt(balance, 7) : "—",
                  }).map(([k, v]) => (
                    <div className="row" key={k}>
                      {k}
                      <b>{v}</b>
                    </div>
                  ))}
                </div>
                <small>
                  Returns include unsettled premiums and may fall after
                  settlement.
                </small>
              </section>
              <section className="ticket">
                <Switch
                  items={["Deposit", "Withdraw"]}
                  value={vaultTab}
                  onChange={(i) => {
                    tab(i);
                    if (!live) notify("");
                  }}
                />
                <label className="field" htmlFor="qty">
                  {vaultTab ? "Shares" : "USDC"}
                </label>
                {user && !!vaultTab && (
                  <div className="row available">
                    <small>{fmt(maxShares, 7)} shares available</small>
                    <button onClick={() => enter(String(maxShares))}>
                      {maxShares < balance ? "Use max" : "Use all"}
                    </button>
                  </div>
                )}
                <input
                  id="qty"
                  type="number"
                  value={quantity}
                  onChange={(e) => enter(e.target.value)}
                />
                <p>
                  Receive approximately {fmt(output, 7)}{" "}
                  {vaultTab ? "USDC" : "shares"}.
                </p>
                <small>
                  Minimum received · {fmt(minimum, 7)}{" "}
                  {vaultTab ? "USDC" : "shares"} (0.5% tolerance)
                </small>
                {vaultTab === 1 && pool.locked > pool.owed && (
                  <p>
                    Withdrawing now gives up your share of any reserves released
                    later.
                  </p>
                )}
                {user && withdrawalBlocked && +quantity <= balance && (
                  <p className="warning">
                    Reduce the withdrawal to stay within the 50% global exposure
                    cap.
                  </p>
                )}
                {user && !!vaultTab && +quantity > balance && (
                  <p className="warning">Amount exceeds your share balance.</p>
                )}
                <div className="risk-box">
                  <strong>
                    <Shield size={16} /> Capital at risk
                  </strong>
                  The vault limits open payouts to 50% of current equity.
                  Repeated losses can consume more than half your deposit. At
                  the cap, withdrawals pause until exposure falls or equity
                  increases.
                </div>
                {cta(
                  vaultTab ? "Withdraw" : "Deposit",
                  fund,
                  !output ||
                    withdrawalBlocked ||
                    (vaultTab ? +quantity > balance : +quantity < 1),
                )}
              </section>
            </div>
          </>
        )}
        <footer>
          <span>
            {live
              ? "Stellar testnet · Test assets only"
              : "Local simulation · No real funds"}
          </span>
          {!live && (
            <button
              onClick={() => {
                if (confirm("Clear demo trades and balances?")) {
                  save(initial);
                  notify("");
                  go(0);
                }
              }}
            >
              <RotateCcw size={13} />
              Reset demo
            </button>
          )}
        </footer>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

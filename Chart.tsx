import { useState } from "react";
import type { Point } from "./model";
export const fmt = (n: number, d = 2) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
export const clock = (t: number) =>
  new Date(t * 1000).toISOString().slice(11, 16);
export function Chart({
  data,
  strike,
  upper,
  digits,
}: {
  data: Point[];
  strike: number;
  upper: number;
  digits: number;
}) {
  const [index, set] = useState(-1);
  const prices = data.map((v) => v.p),
    end = prices.at(-1)!;
  const min = Math.min(...prices, strike, upper || end),
    max = Math.max(...prices, strike, upper);
  const range = max - min || 1,
    low = min - 0.11 * range,
    high = max + 0.11 * range;
  const y = (p: number) => (100 * (high - p)) / (high - low);
  const coords = data
    .map(({ p }, i) => (i * 1000) / (data.length - 1) + "," + y(p) * 3)
    .join(" ");
  return (
    <div className="chart">
      <div
        className="plot"
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          set(Math.round(((e.clientX - b.left) / b.width) * (data.length - 1)));
        }}
        onPointerLeave={() => set(-1)}
      >
        {[0, 1, 2, 3, 4].map((j) => (
          <div key={j} className="gridline" style={{ top: j * 25 + "%" }}>
            {[end, strike, upper].every((p) => Math.abs(y(p) - j * 25) > 9) && (
              <span>
                {fmt(high - ((high - low) * j) / 4, digits === 2 ? 0 : digits)}
              </span>
            )}
          </div>
        ))}
        <svg viewBox="0 0 1000 300" preserveAspectRatio="none">
          <defs>
            <linearGradient id="fill" x2="0" y2="1">
              <stop stopColor="#7955ff" stopOpacity=".24" />
              <stop offset="1" stopColor="#987cff" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <polygon points={"0,300 " + coords + " 1000,300"} fill="url(#fill)" />
          <polyline
            points={coords}
            vectorEffect="non-scaling-stroke"
            stroke="#6b46ed"
            strokeWidth="2.35"
            strokeLinejoin="round"
            fill="none"
          />
        </svg>
        {[strike, upper].filter(Boolean).map((p) => (
          <div key={p} className="guide" style={{ top: y(p) + "%" }}>
            <b>Strike {fmt(p, digits)}</b>
          </div>
        ))}
        <div className="last" style={{ top: y(end) + "%" }}>
          <i />
          <span>{fmt(end, digits)}</span>
        </div>
        {data[index] && (
          <div
            className="cursor"
            style={{ left: (index * 100) / (data.length - 1) + "%" }}
          >
            <b style={{ right: index > data.length / 2 ? 0 : "auto" }}>
              {clock(data[index].t)} UTC · ${fmt(data[index].p, digits)}
            </b>
          </div>
        )}
        <div className="axis">
          {[0, 1, 2, 3, 4].map((j) => (
            <span key={j}>
              {clock(data[Math.round(((data.length - 1) * j) / 4)].t)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

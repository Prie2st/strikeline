export type Result = {
  user: string;
  cost: bigint;
  units: number;
  won: boolean;
};
export type Score = {
  user: string;
  net: string;
  wins: number;
  settled: number;
};
export function rank(results: Result[]): Score[] {
  const scores = new Map<
    string,
    { net: bigint; wins: number; settled: number }
  >();
  for (const { user, cost, units, won } of results) {
    const row = scores.get(user) ?? { net: 0n, wins: 0, settled: 0 };
    row.settled++;
    if (won) row.wins++;
    row.net += (won ? BigInt(units) * 10_000_000n : 0n) - cost;
    scores.set(user, row);
  }
  return Array.from(scores, ([user, row]) => ({ user, ...row }))
    .sort((a, b) =>
      a.net === b.net ? a.user.localeCompare(b.user) : a.net > b.net ? -1 : 1,
    )
    .map((row) => ({ ...row, net: String(row.net) }));
}

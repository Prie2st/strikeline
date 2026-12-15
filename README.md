# Strikeline

Simple price protection and predictions on Stellar. A holder buys a fixed payout on BTC, ETH or XLM. A shared vault of test USDC takes the other side. Each winning contract pays $1 in test tokens. The smallest position is one contract.

**Status · December 14, 2026** — A local demo, two buildable Soroban contracts and read-only testnet oracle checks are ready. Deployment and wallet transactions are pending the December testnet reset. This is an unaudited hackathon prototype.

## How to run

Install Node 22.12+ with npm (tested on Node 24.22.3). From the project directory run `npm ci` once. Leave `MARKET_ID` empty. No wallet or credentials are needed for the local demo.

```sh
npm run demo
```

Open the URL printed by Vite, normally http://localhost:5173. Select **Use demo wallet** and **Protect BTC** with the defaults. In Portfolio, select **Simulate expiry**, then **Redeem $100**. Vault shows how this affects LP returns. Reset demo clears this browser's simulated trades and balances.

For a custom demo, open a position and select **Choose outcome** in Portfolio. Enter a closing price or choose a preset to preview the payout after premiums. **Apply closing price** settles all open positions for that asset and expiry. **Simulate timeout** skips the 24-hour wait and releases excess reserves. Use **Refund** on each voided position to return its premium to the demo wallet. The demo advances past previously settled or voided expiries for that asset in five-minute steps.

In **Portfolio → History**, filter by asset to see redeemed wins, settled losses and completed refunds. Closed net subtracts premiums from payouts, counts refunded trades as zero and excludes network fees. Unclaimed wins and refunds stay under **Ready**. The leaderboard includes settled wins before redemption, so its total can differ.

On testnet, follow the wallet, submission and confirmation steps in the status banner. If confirmation is delayed, check the transaction link before submitting again. Indexed positions also link to their available purchase, settlement, redemption, void and refund records on Stellar Expert. The direct RPC fallback shows positions without these historical links.

### Who benefits

- Ada holds 10,000 XLM and wants cash if XLM falls before a payment is due. Select Stellar, Protect, a strike and an expiry. A 100-contract position pays 100 test USDC if the condition holds. The premium varies. This fixed payment may cover only part of her loss.
- A savings DAO can deposit 5,000 test USDC and receive vault shares. Compare free liquidity and share value before and after a winning claim. Gross premiums can be smaller than payouts.
- Predict offers directional and range views. The chart window and contract expiry are independent controls. A buyer can lose the full premium plus network fees.

Stellar combines small denominations, low network fees and permissionless settlement. The design targets settlement within minutes of the oracle tick. Network costs and latency have yet to be measured for this deployment.

## How it works

```mermaid
flowchart LR
  Buyer -->|premium| Market[Strikeline on Soroban]
  LP -->|test USDC| Vault[Vault module]
  Vault -->|shares| LP
  Market <-->|reserve and pay| Vault
  Feed[Reflector] -->|history and exact tick| Market
  Keeper -->|create, settle, resolve, void, refund| Market
  Market -->|winning redemption| Buyer
```

The shared-pool concept draws inspiration from DeepBook Predict on Sui. Strikeline has an independent Rust implementation and UI. In a parimutuel event pool, participant stakes determine the payoff. Here the buyer gets an on-chain premium quote and fixed payout before entering. The vault absorbs the resulting profit or loss.

### Pricing

The pricing crate uses signed integers with 15 fractional digits, a range-reduced logarithm series, Newton square root, a reduced Taylor exponential and Abramowitz & Stegun 7.1.26. No floating point runs on-chain.

For spot S, strike K, annual volatility σ and remaining years T, the Above probability is Φ((ln(S/K) − σ²T/2)/(σ√T)). Below is its complement and Range subtracts the upper call from the lower. Above pays for S > K, Below for S ≤ K and Range for lower < S ≤ upper. Add 2.5 percentage points, clamp to 1–99 cents per dollar and round aggregate cost up to seven decimals. A purchase recomputes the quote and fails above the signed maximum cost.

Volatility uses the annualized root mean square of consecutive five-minute log returns, capped at 2,000%, with admin-set floors of 60% BTC, 80% ETH and 100% XLM. The model assumes zero rates and lognormal returns. A short sample can miss jumps, volatility skew, large moves since the last tick and correlated losses. The price cap can undercharge nearly certain outcomes.

### Vault and risk

The contract mints transferable seven-decimal sUSDC shares at (cash − resolved unpaid wins − outstanding void refunds) / shares, starting at one. Each purchase locks its entire possible payout. An asset and expiry may accept up to 20% of current equity, and each exact strike up to 5%, counting both boundaries of a Range. These are admission checks. They do not rebalance after withdrawal or aggregate nearby strikes.

**Global exposure cap.** All assets, strikes, directions and expiries share a single budget. Open exposure is locked reserves minus fixed debts. The vault limits this to 50% of equity (cash minus fixed debts), rounded down in token base units. This leaves half of current equity outside unresolved payouts while allowing two full 20% markets and room for other orders. A purchase must fit before its premium arrives. Each Range counts once globally. Resolution or voiding removes the open exposure and records any unpaid win or refund as a fixed debt. Paying that debt leaves capacity unchanged.

Withdrawals must preserve the same limit. With 1,000 USDC of equity and 498 USDC of open exposure, at most 4 USDC can leave or two more $1 contracts can open. At the cap, LPs must wait for resolution, voiding or deposits before withdrawing. The vault shows the maximum permitted burn for the connected wallet. This limit can delay exits even when the vault holds enough cash to cover every payout.

Withdrawals pay a proportional share of free cash, rounded down. With 1,000 USDC in the pool and 100 locked, burning 10% of the shares returns 90 USDC. Those shares give up their claim to any reserves released later. The final LP can exit once all remaining reserves back fixed winner payouts or refunds. Depositors buy at the higher book value, which includes open premiums. The difference can be substantial when utilization is high. Both operations require a positive signed minimum output. The UI uses 0.5% tolerance.

Resolution releases losing reserves and records winner debts. Redemption sends funds only to the original owner, once. The contract checks that unpaid wins plus pending refunds never exceed locked funds and locked funds never exceed cash. Share returns are cumulative estimates and may include unsettled premiums. Long-lived records use persistent storage with TTL extension.

### Oracles and keeper

The keeper targets UTC quarter-hour, hourly, four-hour and daily boundaries. The actual time remaining depends on the current clock. Trading closes 120 seconds before expiry. Anyone can create an aligned market up to a day ahead, settle once the exact tick exists, resolve a position or redeem to its owner.

On December 14 the read-only testnet check confirmed 14 decimals, USD base, 300-second resolution and exact historical reads for all three assets. A request for 12 intervals returned 13 samples. The live chart uses up to one hour because larger requests including 48 and 288 returned no series. Deployment checks Reflector’s USD base, decimals and resolution and rejects identical primary and secondary addresses. Quotes reject stale data over 600 seconds old, future or misaligned ticks, duplicate timestamps, gaps and out-of-bounds prices. A missing or mismatched expiry tick aborts settlement. RedStone provides an independent price check. Only the exact Reflector price determines the winner.

Run one keeper continuously to maximize the chance of settlement. Each purchase records a persistent, sequential ticket. The keeper scans up to 50 tickets per pass using `ticket_count` and `ticket(index)`, atomically saves pending work and the next index to `.keeper-<market>.json`, and retries failures. Restarting without the journal replays tickets from zero and checks on-chain status before acting. Recovery is independent of RPC event retention. A large backlog takes multiple passes. Archived Soroban entries may require restoration.

### Keeper monitoring

After deployment, run `npm run keeper` with the new contract version. The keeper starts a read-only HTTP server on 127.0.0.1. Set `KEEPER_PORT` to change the default port. A bind failure logs a warning and leaves settlement running. Check the endpoints from the keeper host.

```sh
curl -fsS http://127.0.0.1:8788/livez
curl -i http://127.0.0.1:8788/healthz
curl -fsS http://127.0.0.1:8788/backlog
```

- **Liveness** returns 200 when the process responds. Monitor this separately from readiness to avoid restarting a working keeper while an oracle is unavailable.
- **Health** returns 200 when ready and 503 during startup, after 180 seconds without a completed pass, on failed passes, incomplete ticket scans, market creation failures, confirmed oracle incidents or work outstanding for at least 300 seconds after expiry. The JSON includes reasons, pass timestamps and the number of tickets still to scan. A null count means the scan has no reliable result.
- **Backlog** returns 200 even when degraded. It groups due work by asset and expiry, oldest first, including empty scheduled markets and pending position resolutions or refunds. Each row shows position count, age in seconds, the 24-hour settlement deadline and the most retried pending step when available. Timestamps are Unix seconds. The journal only covers work already discovered, so check scan lag before treating an empty list as complete.

After a failed settlement the keeper simulates `settlement_prices` against the configured contract. It uses the same historical feed selection and validation as settlement. A difference strictly above 1% of the primary price emits a JSON `oracle_disagreement` event on stderr and appears in `alerts`. Prices are integer strings scaled by 10¹⁴. Exactly 1%, missing data and failed diagnostics do not open an incident. The diagnostic wait is capped at five seconds. No prices are substituted.

Route stderr to your log collector and alert on `oracle_disagreement`. The keeper logs one opening per asset and expiry per process, updates the last confirmed observation, and emits `oracle_disagreement_closed` after settlement or voiding. Retry records use `keeper_retry`. The keeper skips duplicate attempts for a blocked market during a pass and continues other markets. A failed refund does not block sibling refunds. Restarting resets incident and retry counters, while pending work survives in the journal. No external notification service is configured.

### Recovery during downtime

The 24-hour settlement window matches Reflector’s approximate history. The contract uses ledger time. From expiry until just before expiry + 86,400 seconds, anyone can call `settle` with the usual oracle checks. A recorded close is final. Anyone may call `resolve(user, id)` to unlock losing reserves or record a winning debt even years later, subject to state availability. Winners can redeem as usual.

At the deadline an unsettled market can only be voided. The first successful `void_market(asset, expiry)` releases the full market’s excess reserves in one transaction without querying oracles or looping over trades. For example, with $100 of payouts reserved and $32 of premiums, $68 becomes free and $32 stays reserved for refunds. The vault removes those premiums from earnings. LPs can withdraw free cash without waiting for traders.

Portfolio offers **Settle market** after expiry and **Refund** after the deadline for unsettled trades on testnet. Anyone can submit `refund(user, id)`, which also voids the market if needed and returns the exact premium once to the original wallet. Network fees are separate. Time alone moves no funds. If the keeper is offline, a funded caller must submit the transaction. A restarted keeper voids first, then retries each refund separately so a failed token transfer leaves only that refund pending.

For manual recovery after deployment, set `SIGNER` to a funded testnet alias, `ASSET` to the asset symbol, `EXPIRY` to its Unix timestamp in seconds and `OWNER` and `POSITION_ID` to the purchase wallet and per-wallet position number. Skip the first command if the market is already voided.

```sh
stellar contract invoke --network testnet --id "$MARKET_ID" --source-account "$SIGNER" -- void_market --asset "$ASSET" --expiry "$EXPIRY"
stellar contract invoke --network testnet --id "$MARKET_ID" --source-account "$SIGNER" -- refund --user "$OWNER" --id "$POSITION_ID"
```

### Secondary oracle verification

Run `npm run compare:oracles` with the provider addresses and Chainlink data IDs from `.env.example` copied to `.env`. This read-only comparison needs no funded account. It samples the most recent Reflector tick and ticks 5, 15, 30, 45 and 60 minutes earlier for each asset. A qualifying observation is at most 30 minutes old at the tick and differs by at most 1% of the Reflector price. These are prototype risk limits. The short testnet sample cannot establish long-term availability.

| December 14, 2026 sample ending 17:00 UTC | BTC/USD | ETH/USD | XLM/USD |
| --- | ---: | ---: | ---: |
| RedStone | 6/6 | 6/6 | 6/6 |
| Chainlink | 3/6 | 6/6 | 5/6 |

**RedStone** had fresher coverage in this sample. The testnet adapter returned ten reports per asset even when asked for 100. The contract reads the ten most recent reports for the string IDs BTC, ETH and XLM. It requires a signer threshold of at least three, verified on testnet. The latest eligible package and its ledger write must both be at or before expiry. The timestamps are milliseconds. The adapter exposes no decimals getter. The deployment check validates the inferred eight-decimal USD scale against Reflector by multiplying raw prices by 1,000,000. At 17:00 UTC the eligible reports were 870, 120 and 930 seconds old respectively.

**Chainlink** supports deeper historical queries. The comparison resolves the proxy’s cache via `get_cache`, checks USD descriptions, 18 decimals and freeze flags, reads the latest and prior proxy rounds, and queries the cache’s `find_round` with `AtOrBefore`. The 32-byte feed IDs in the example came from cache `FeedUpdated` events and were confirmed via the proxy. Three BTC and one XLM observations were older than the allowed window. Chainlink is used for comparison only.

**Settlement availability.** Missing, stale, malformed or divergent RedStone data blocks settlement. Later prices cannot replace a missing pre-expiry report. If verification fails throughout the settlement window, everyone in that market receives the premium refund option, including traders who expected a winning payout. This creates an incentive for a losing party to delay settlement. Independent callers can reduce that risk by settling promptly. There is no administrator override.

### Indexer and leaderboard

Local demo mode ranks only the simulated wallet in this browser. Open a position and simulate expiry to populate the board. Testnet mode reads a separate SQLite index. No sample rankings are mixed into testnet data.

After deployment, set `MARKET_ID` and run `npm run indexer` alongside the keeper and web app. The read-only service requires no signing key. It listens on 127.0.0.1:8787. Vite forwards `/api/` to it. A production web host needs the same reverse proxy. Run one writer per database and preserve `.index-<market>.sqlite` across restarts. This prototype targets small datasets.

- `GET /api/positions?user=<address>` returns newest-first history with purchase, settlement, redemption, void and refund hashes. Portfolio falls back to RPC when the index is missing, stale, behind a recent write or missing positions.
- `GET /api/leaderboard` ranks wallets by net settled USDC in seven-decimal base units. Each settled position contributes its payout earned minus the purchase premium. Open and voided positions, network fees and vault activity are excluded. Redemption never counts twice. Ties sort by wallet address.
- Each batch commits event IDs, derived records and the restart cursor together. On first start the indexer reads from the oldest retained RPC ledger. Start it promptly because public RPC only retains about a week. Keep backups. If the cursor expires, recover missing ledgers from an archive before resuming for complete rankings. The displayed start ledger describes coverage. A stale warning means results may be incomplete.

## Economic stress and accounting invariants

The [economic tests](contracts/src/tests/economics.rs) run in both native and compiled Wasm modes in CI. They use synthetic oracle observations and simulated authorization.

| Scenario | Expected result |
| --- | --- |
| Correlated price shock | Of the same 26 orders across seven expiries, 13 fit the global cap. The 1,000 USDC vault collects 12.625 USDC and reserves 505 USDC. Nine attempted 100-share withdrawals are rejected. A one-share exit succeeds. After a 20× price jump all admitted trades win. The LP receives 507.625 USDC across both withdrawals and every winner is paid. |
| Three simultaneous oracle outages | Missing secondary reports prevent settlement of 48 positions with 480 USDC reserved. Voiding each market releases only its excess reserves. The last LP exits, another deposits, and shuffled refunds restore all four buyers’ premiums without consuming the new deposit. |
| Mixed trade and liquidity sequences | Eight fixed seeds exercise 96 purchases, partial withdrawals, transfers, deposits, settlements, voids and claims. A separate ledger tracks wallets, shares and individual obligations using quoted premiums and independently evaluated outcomes. The tests compare it with contract state and token balances, exercise rejected operations, and reconcile the original supply after final withdrawal. |

**LP risk.** In this replay the loss falls from 99.9375% before the cap to 49.2375%. The 50% limit applies to open risk at a point in time. Repeated losses can consume more than half of an initial deposit as settlement frees capacity for new trades. The scenario uses synthetic prices and does not estimate the probability of this loss or prove solvency for every state.

Run just these cases with the commands below. The seed appears in captured output on failure.

```sh
cargo test --locked -p strikeline economics
stellar contract build
cargo test --locked -p strikeline --features wasm-tests economics
```

## Verification

The [GitHub Actions workflow](.github/workflows/ci.yml) runs on pushes and pull requests and supports manual runs. The contracts job checks Rust formatting, native tests, Wasm builds and host tests. The web job checks the SQLite indexer, type-checks and builds the frontend, then runs Chromium against the production bundle. Neither job signs transactions or needs credentials.


Use Rust 1.100.1, the wasm32v1-none target, Stellar CLI 30.0.1, Soroban SDK 30.0.0 and Stellar JS SDK 17.4.0. Use Git Bash on Windows.

```sh
rustup target add wasm32v1-none
cargo test --locked
stellar contract build
cargo test --locked -p strikeline --features wasm-tests
npm test
npm run build
```

The wasm-tests feature runs the contract scenarios against both compiled Wasm artifacts with a mock feed. Build both artifacts before enabling it. The committed reference CSV covers 1,601 normal CDF values and 792 combinations of spot, strike, volatility and time. Tests require absolute error at most 0.0000001. Regenerate with Python and mpmath using `python pricing/tests/generate.py`. With the local demo running, install Python Playwright and Chromium and run `python tests/browser.py` for the desktop and mobile smoke test.

## Testnet deployment after the reset

Use only testnet accounts. Recheck the [Stellar oracle directory](https://developers.stellar.org/docs/data/oracles/oracle-providers) first. Copy `.env.example` to `.env`. Keep it private. The Vite client receives only the market and feed IDs.

| Variable | Meaning |
| --- | --- |
| REFLECTOR_ID | External USD feed. The example is the pre-reset address. |
| REDSTONE_ID | Required by the deployment helper. Verify the testnet multi-feed adapter after reset. |
| CHAINLINK_ID | Testnet proxy for the comparison script only. |
| CHAINLINK_BTC, CHAINLINK_ETH, CHAINLINK_XLM | Hex-encoded 32-byte data IDs for comparison. Reconfirm after reset. |
| TOKEN_ID | Leave blank for a new demo token or set a seven-decimal asset contract ID. |
| MARKET_ID | Leave blank until deployment. A populated value enables testnet mode. |
| KEEPER_PORT | Local keeper monitoring port, default 8788. |
| KEEPER_SECRET | Funded testnet keeper signing key for the Node process only. |

1. After the reset, recheck all provider addresses and feed IDs. Run `npm run compare:oracles` to reassess coverage and `npm run verify` to check Reflector and RedStone. Deployment repeats the latter and stops before submitting if a feed fails.
2. With a funded testnet Stellar CLI identity and a funded Varial wallet, run `npm run deploy:testnet -- ALIAS PUBLIC_G_ADDRESS` using the alias and wallet address. This submits testnet transactions. The helper builds Wasm, deploys the demo asset if needed, mints 10,000 dUSDC to that wallet for a new token, deploys the market and saves IDs to .env. It refuses to replace a configured market. A preconfigured token requires its own funding. Circle testnet USDC requires a trustline and [faucet](https://faucet.circle.com).
3. Start `npm run keeper` and `npm run indexer` in separate terminals. Restart `npm run demo`, select Stellar testnet in Varial and connect. Deposit 5,000 dUSDC in Vault before buying.
4. Choose a tradable expiry. Buy Above and Below at the same strike to exercise both paths, then a Range. Wait for the keeper, redeem the winner and check the resulting vault cash. Save the confirmed hashes from the app and keeper. Check each in [Stellar Lab](https://lab.stellar.org) on testnet.

### Deployment evidence

No Strikeline contracts have been deployed yet. There are no deposit, purchase, settlement or redemption hashes to report. The external Reflector address in the environment example is only a dependency. Add the market and token IDs and verified transaction hashes here after the reset.

## What is mocked or unfinished

- Local mode runs entirely in browser storage. It uses synthetic price paths, floor volatility, simulated balances, simplified timing and a default 0.4% decline on simulated expiry with optional custom closes and timeouts. It never signs a transaction.
- Contract tests use a mock feed and simulated authorizations. The deployment helper, live keeper, transaction resource budgets, Varial signing and complete testnet lifecycle are unverified.
- The demo token and LP shares implement direct transfers and balance reads without the full SEP-41 allowance interface. The demo asset has no real value.
- Live oracle checks use read-only RPC simulations. The integrated RedStone guard has passed local host and Wasm tests with mock adapters. A post-reset on-chain settlement is still pending.
- Indexer tests replay local Soroban events from `tests/contract-events.hex`. The testnet index has yet to process a deployed Strikeline lifecycle. There is no hosted index service, passkey sponsorship, limit order service or weekly expiry.

## Regulation

Testnet only. A real launch would require jurisdiction-specific legal advice, licensing, user eligibility checks, geographic restrictions, risk disclosures and independent security review. Licensed front ends could use the protocol where permitted.

## Credits and license

Built with AI assistance from OpenAI Codex for design, implementation, testing and documentation. Original project code is available under the [MIT license](LICENSE). Dependencies retain their respective licenses.

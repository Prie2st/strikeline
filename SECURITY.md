# Strikeline security model

**Stellar testnet only.** This is an unaudited prototype. Use disposable test accounts and assets with no real value. Local demo balances live in browser storage and can be edited or cleared. The live wallet, keeper and end-to-end recovery paths still require post-reset verification.

For an incident, start with the [recovery guide](docs/recovery.md). If a key, dependency or displayed transaction looks wrong, stop signing and preserve the public identifiers. Stopping the website or keeper leaves the contracts callable.

## Who controls what

| Actor or dependency | Authority | Assumption and failure impact |
| --- | --- | --- |
| Trader or liquidity provider | Authorizes purchases, deposits, withdrawals and transfers of their own vault shares. | Verify the testnet, contract, method, assets, amount, maximum premium or minimum output and fees in the wallet. A signed share transfer gives the receiver the associated withdrawal rights. A compromised signer can lose control of its assets. |
| Market administrator | Can set each supported asset’s annual volatility floor between 1% and 2,000%. | A change can alter new quotes immediately. Purchases recompute cost against the signed maximum. Existing strikes, premiums and settlement rules remain fixed. |
| Token administrator or issuer | The demo administrator can mint arbitrary dUSDC. The deployment helper uses the same identity for both administration roles when it creates the token. | Minting can distort demo economics and rankings. A supplied token must implement exact seven-decimal transfers and remain available. The decimals check alone cannot establish this. Issuer controls or missing trustlines may block transfers. |
| Reflector and secondary adapter | Reflector supplies spot, price history and the exact expiry price. The secondary feed can prevent settlement. | Trust the configured addresses, units, timestamps, data sources and adapter implementation. Matching prices can still be wrong. The secondary check applies at settlement only. |
| Keeper and other callers | Anyone can create eligible markets, settle, resolve, redeem, void and refund under the same rules. The keeper pays its own transaction fees. | Keeper downtime or fee exhaustion delays work. A caller cannot select a replacement price or redirect a payout. Redemptions and refunds go to the recorded owner. |
| Stellar network, RPC, frontend and indexer | Ledger time and executed contract state determine outcomes. RPC provides simulations and transaction status. The indexer reconstructs history and rankings from events. | RPC and UI data may be stale, incomplete or misleading. Inspect the wallet request and reconcile against an independent testnet source when in doubt. The indexer has no signing role. |

The [market](contracts/src/lib.rs) exposes no administrative pause, forced settlement, emergency withdrawal, oracle replacement or code upgrade method. Admin addresses and token configuration are fixed at construction. A new deployment has separate state and cannot recover balances from an older one. Review the [deployment helper](deploy.ts) and [demo token](token/src/lib.rs) before choosing identities.

## Limits of the protections

### Pricing and settlement

- The [pricing model](pricing/src/lib.rs) uses recent observations and a volatility floor. Jumps, skew, correlated moves and price changes between ticks can make the premium inadequate. The 99¢ price ceiling can underprice likely winners. The buyer can lose the entire premium plus fees. A fixed payout may cover only part of a holding’s loss.
- Trading stops 120 seconds before expiry. [Reflector validation](contracts/src/oracle.rs) accepts aligned quote history up to 600 seconds old. Settlement requires the exact expiry tick. A final close cannot be corrected through the contract.
- The supplied deployment path requires [RedStone](contracts/src/redstone.rs). The contract also permits other configurations, including no secondary. Verify the actual constructor arguments. The adapter reports its signer threshold, which must be at least three. Strikeline relies on the adapter for signature verification. Its eight-decimal USD scale is inferred and checked against Reflector. Chainlink is only a comparison tool.
- The newest eligible RedStone package among ten reports must be written by expiry, with a package time no more than 30 minutes before expiry. A difference **greater than 1%** of Reflector blocks settlement. A valid report can leave history well before the 24-hour deadline. A delay can turn a potential win into a premium refund. Anyone can attempt prompt settlement. A later spot price cannot replace the expiry tick.

### Vault and liquidity

The [vault](contracts/src/vault.rs) checks these conditions on each pool save. All amounts use seven-decimal token units.

| Quantity | Rule |
| --- | --- |
| Fixed debts | Unpaid resolved wins plus outstanding void refunds. These must fit inside locked reserves, which must fit inside accounted cash. |
| LP equity | Accounted cash minus fixed debts. Zero share supply requires zero equity and vice versa. |
| Open exposure | Locked reserves minus fixed debts. This cannot exceed half of current LP equity. Purchases must fit before adding their own premium. Withdrawals must preserve the cap. |
| Withdrawal | Burned shares receive their proportion of cash minus locked reserves, rounded down. Exiting forfeits later reserve releases on those shares. The last LP cannot leave unresolved risk behind. |

The 20% per-asset/expiry and 5% per-strike limits apply at purchase. Nearby strikes and different expiries can move together. The global limit can temporarily block withdrawals. **It does not cap cumulative losses.** Repeated settlements can reduce equity and reopen capacity for more risk. Depositors pay a share price that includes unsettled premiums. See the [stress scenario](README.md#economic-stress-and-accounting-invariants).

Use the deposit method to receive shares. Direct token transfers to the market do not credit the internal pool or mint shares. The contract has no general sweep method. The demo token and share interface lack full SEP-41 allowance support.

### Operations and privacy

- Keep the keeper signer separate from administrator and user identities. Fund it only for testnet operations. Store secrets in protected local configuration. Never publish seed phrases, private keys, signed envelopes or complete environment files. Vite only needs public market and feed IDs.
- Keep keeper monitoring and the SQLite service bound to loopback. Expose only intended read-only index routes through a controlled proxy. Wallet addresses, purchases, public tickets and event history can link activity. Treat journals, database backups and logs as sensitive operational records.
- A healthy keeper cannot guarantee oracle availability, RPC retention or claim delivery. Alerts are local. Large backlogs take multiple passes. Persistent entries have finite lifetimes and may require restoration. A network reset can erase all testnet state.
- Native, Wasm and browser tests cover selected scenarios with mocks and simulated authorization. They do not establish live transaction budgets, continuous service, key security or independent audit coverage. See [verification](README.md#verification).

## Reporting a concern

Use GitHub’s private **Report a vulnerability** option if enabled for this repository. Otherwise ask the maintainer for a private channel without posting sensitive details. Include the affected commit, testnet contract ID, ledger or UTC time, expected and observed behavior, and a minimal local reproduction if available. Remove credentials, personal data and signed payloads. Use local fixtures for investigation and avoid disrupting shared testnet services.

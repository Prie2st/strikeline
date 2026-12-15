# Strikeline recovery guide

Use this guide for an existing Stellar **testnet** deployment. No deployment is required to read it. Commands that submit transactions are separated from diagnostics. Consult the [security model](../SECURITY.md) for trust boundaries and known limitations.

## Triage

1. Record the network, market and token IDs, asset, expiry, latest ledger timestamp, affected public wallet, position ID, transaction hashes and last successful keeper pass. Redact secrets. Confirm the deployment identity before signing.
2. If a transaction is pending or confirmation was lost, look up its hash on testnet in [Stellar Lab](https://lab.stellar.org) and check contract state. A timeout alone cannot establish failure. Repeating a purchase or deposit could create a second position or deposit.
3. For suspected compromises, [contain the incident](#compromised-key-or-untrusted-service) first. For overdue markets, check [market state](#inspect-market-state) immediately. Oracle history can disappear while an operator repairs the keeper.
4. Preserve the keeper journal and SQLite database before repairs. Stop their respective writers before copying files. Preserve associated SQLite journal or WAL files together. Keep copies outside the repository.

## Inspect market state

Use Stellar CLI 30.0.1 from the project directory. Set the following shell variables to verified values. The CLI does not depend on the app loading its `.env`.

| Variable | Value |
| --- | --- |
| `MARKET_ID` | Existing Strikeline contract ID for this testnet deployment |
| `SIGNER` | Local CLI alias for a funded testnet account, never its secret |
| `ASSET`, `EXPIRY` | BTC, ETH or XLM and the exact market expiry in Unix **seconds**, divisible by 300 |
| `OWNER`, `POSITION_ID` | Original wallet address and its zero-based position ID. A global ticket index is a different identifier. |

These commands use simulation only. The explicit send mode matters because even a read may extend storage lifetime when submitted.

```sh
inspect_market() {
  stellar contract invoke --network testnet --id "${MARKET_ID:?}" \
    --source-account "${SIGNER:?}" --send=no -- "$@"
}
inspect_market price --asset "${ASSET:?}" --expiry "${EXPIRY:?}"
inspect_market voided --asset "$ASSET" --expiry "$EXPIRY"
inspect_market pool
inspect_market count --user "${OWNER:?}"
inspect_market position --user "$OWNER" --id "${POSITION_ID:?}"
```

Check the position’s order against the asset and expiry. If the ID is unknown, inspect IDs from zero through `count - 1` for that owner. For a missing market, check the ID, network and timestamp before continuing. A failed simulation is unknown state. Never interpret a failed read as a zero balance or a missing position.

| Observed state | Action |
| --- | --- |
| No stored price entry | Verify deployment and market identity. Do not create a replacement to recover an existing trade. |
| Positive price | Settlement is final, even after the deadline. Resolve outstanding positions. Redeem unpaid winners. |
| Zero price, `voided` true | Claim only unpaid refunds. A zero price alone cannot distinguish a void from a pending market. |
| Zero price, `voided` false, before expiry | Wait for the expiry ledger. |
| Zero price, `voided` false, from expiry until just before expiry + 86,400 | Check both feeds and attempt settlement. |
| Zero price, `voided` false, at or after expiry + 86,400 | Void the market to release excess reserves, then refund each unpaid position. |

Use **ledger time** for these boundaries. The keeper and browser clocks are estimates. For an unsettled market during its settlement window, run the following diagnostic.

```sh
inspect_market settlement_prices --asset "$ASSET" --expiry "$EXPIRY"
```

The result contains the primary and optional secondary price in 14-decimal USD units. If the configured secondary is absent unexpectedly, stop new trading and verify the deployment. If the values differ by more than 1% of the primary, or either required feed fails, check RPC freshness and provider status. Retry while the window remains open. The contract checks again during settlement. Never substitute a current quote, change the volatility floor to force settlement or bypass the secondary check.

## Submit only the applicable action

The following helper **submits testnet transactions and spends fees**. Any funded caller may sponsor these methods. Define it once, then choose a single applicable command from the table. Check state after each submission. Another caller may have completed the same work.

```sh
submit_recovery() {
  stellar contract invoke --network testnet --id "${MARKET_ID:?}" \
    --source-account "${SIGNER:?}" --send=yes -- "$@"
}
```

| Condition | Command | Evidence of success |
| --- | --- | --- |
| Eligible unsettled market | `submit_recovery settle --asset "$ASSET" --expiry "$EXPIRY"` | Positive stored price |
| Settled, unresolved position | `submit_recovery resolve --user "$OWNER" --id "$POSITION_ID"` | `resolved` true. A false return means the position lost and its reserve was released. |
| Settled, unpaid winner | `submit_recovery redeem --user "$OWNER" --id "$POSITION_ID"` | `paid` true and payout to the owner. Redemption can also resolve a winner. |
| Unsettled market past the cutoff, including the exact deadline | `submit_recovery void_market --asset "$ASSET" --expiry "$EXPIRY"` | `voided` true. Only premiums remain reserved for this market. |
| Voided, unpaid position | `submit_recovery refund --user "$OWNER" --id "$POSITION_ID"` | `paid` true and original premium transferred to the owner |

A refund can void an eligible market in the same transaction. Prefer a separate void during incident response so that a failed token transfer cannot roll back the reserve release. If payment fails, verify the asset, recipient trustline and issuer restrictions where applicable, fee balance and storage availability. Recheck `paid` before retrying. There is no alternate recipient. An unresolved transfer remains backed by its reserve.

## Withdrawal blocked or balances disagree

Inspect `pool` and the LP’s share balance. Run the following with `OWNER` set to the LP address. This balance is in vault shares, distinct from the token balance.

```sh
inspect_market balance --user "${OWNER:?}"
```

Divide raw amounts by 10,000,000 for display. Check that `0 ≤ owed ≤ locked ≤ cash` and `2 × (locked − owed) ≤ cash − owed`. The maximum cash outflow permitted by the exposure cap is `cash − owed − 2 × (locked − owed)`. The actual output also depends on the shares burned and integer rounding. Use **Use max** when offered or wait for outstanding positions to resolve. Do not lower a signed minimum without reviewing the revised amount.

If accounting fails these checks, stop new activity through the affected interface. Compare the token balance held at the market address with accounted cash at the same ledger. Direct transfers can create a surplus without minting shares. Escalate unexplained differences and preserve the ledger evidence. Editing the index cannot change the vault.

## Keeper down or behind

Run these checks on the keeper host. Replace 8788 if `KEEPER_PORT` differs.

```sh
curl -i http://127.0.0.1:8788/livez
curl -i http://127.0.0.1:8788/healthz
curl -fsS http://127.0.0.1:8788/backlog
```

- **No response.** Check process logs, port binding and the configured port before starting a second instance. A failed monitoring bind can leave settlement running.
- **503 or growing backlog.** Check `reasons`, `oldestSeconds`, `unscannedTickets` and each market’s failure stage. Verify the host clock, RPC availability, keeper fee balance and journal permissions. For an oracle incident, follow the market table above. Restarting cannot repair missing oracle data.
- **Lost or damaged journal.** Stop the keeper. Preserve and move the damaged `.keeper-<market>.json` out of the working directory. With the verified market ID and a funded keeper key, run `npm run keeper` once. This resumes automated testnet writes. It reconstructs purchased positions from on-chain tickets, up to 50 per pass. Empty historical markets may need manual attention. If storage is archived, restore it before replaying.
- **Confirm recovery.** Check that completed-pass timestamps advance, unscanned tickets fall to zero and the backlog drains. Verify the concrete market and position state even after a restart clears in-memory alerts. See [monitoring semantics](../README.md#keeper-monitoring).

## Stale index or missing history

Check the market ID, status, start ledger and update time on the indexer host. The indexer’s `updated` timestamp is in milliseconds.

```sh
curl -fsS http://127.0.0.1:8787/api/leaderboard
curl -fsS "http://127.0.0.1:8787/api/positions?user=${OWNER:?}"
```

1. Use the contract reads above to check any disputed claim. A leaderboard entry is insufficient evidence of payment.
2. Stop the single writer and preserve `.index-<market>.sqlite` and its side files. Restore a consistent same-market backup with a cursor still covered by RPC, then restart `npm run indexer`.
3. If the cursor expired, complete history requires the missing events from an archive. There is no built-in archive importer. If partial coverage is acceptable, preserve the old database separately and start with a fresh database from the oldest retained ledger. Disclose the new start ledger. Never splice in a cursor to hide a gap.
4. Confirm `ready`, a recent update and the correct market. Compare sample rows and transaction hashes with ledger records. A fresh status alone cannot prove historical completeness.

## Compromised key or untrusted service

- Stop affected processes and wallet approvals. Preserve sanitized evidence. Disable an untrusted UI or proxy and warn operators that public contract calls remain possible.
- **Keeper key.** Retire the exposed signer, provision a separate funded testnet account, replace the protected keeper secret and restart one instance. Review transactions made by the old signer. Check whether the same key had any other roles.
- **Wallet or administrator key.** Use a trusted Stellar account recovery process if independent signers still control the account. Changing an environment variable does not change on-chain authorization. Market and demo token contracts have no admin reassignment method. Treat a deployment with permanently compromised administration as untrusted. Reconcile existing obligations separately before considering a replacement.
- **Suspect RPC, oracle or token.** Cross-check public IDs, ledger state and transactions independently. Stop new activity until the dependency is trusted. The contract cannot reverse a recorded close, redirect a refund or switch providers in place. Follow [private reporting guidance](../SECURITY.md#reporting-a-concern).

## Archived state, reset or interrupted deployment

**Archived entries.** Confirm the network and determine the affected contract code, instance or persistent keys from simulation. Check `stellar contract restore --help` for the installed CLI. For persistent market entries, use the exact serialized key with `--key-xdr` because the contract uses typed enum keys. Omitting keys targets the instance. Use a funded testnet signer and explicitly select `--network testnet`. Review the footprint and resource fees, then simulate the original read again. Replaying local storage cannot restore ledger state.

**Testnet reset.** Stop writers, archive old identifiers, journals and databases, and confirm the reset with Stellar before any deployment. A reset is not storage archival. Local records cannot restore erased testnet positions. Recheck provider IDs, units, account funding and feed coverage using the [post-reset checklist](../README.md#testnet-deployment-after-the-reset). Keep old records separate even if an address repeats. Rebuild the frontend with the verified public IDs.

**Interrupted deployment.** Check the deployment identity’s transaction history and the local IDs before rerunning anything. The helper stores a new token ID before minting. A configured token skips the mint on retry. Verify the recipient balance and confirmed mint hash first. If the market creation succeeded but saving its ID failed, recover the existing ID from the confirmed transaction. A blank local field does not prove that deployment failed.

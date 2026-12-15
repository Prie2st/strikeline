use super::*;
extern crate std;
use std::vec::Vec as List;

fn close_at(f: &Fixture, price: i128) {
    for feed in [&f.feed, f.backup.as_ref().unwrap()] {
        f.e.as_contract(feed, || f.e.storage().instance().set(&1u32, &price));
    }
}

#[test]
fn correlated_shock_and_withdrawal_run_respect_global_cap() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let token = token::Client::new(&f.e, &f.token);
    let buyer = Address::generate(&f.e);
    token.transfer(&f.user, &buyer, &(100 * USD));
    // Alternating 100:1 observations saturate the annualized volatility cap.
    f.e.as_contract(&f.feed, || f.e.storage().instance().set(&2u32, &5u32));
    let mut o = order(symbol_short!("Above"));
    for market in 0..7 {
        o.expiry = 6900 + market * 300;
        if market > 0 {
            c.create(&o.asset, &o.expiry);
        }
        // Far out of the money at purchase. All strikes win on the same shock.
        for i in 0..if market == 6 { 2 } else { 4 } {
            o.strike = (1000 + i) * Q;
            o.units = if market == 6 && i == 1 { 25 } else { 40 };
            let cost = o.units as i128 * USD / 40;
            assert_eq!(c.quote(&o), cost);
            // Replay the same 26 orders as the original uncapped scenario.
            if market < 3 || (market == 6 && i == 1) {
                c.buy(&buyer, &o, &cost);
            } else {
                assert!(c.try_buy(&buyer, &o, &cost).is_err());
            }
        }
    }
    let reserve = 505 * USD;
    let free = 1000 * USD + reserve / 40 - reserve;
    assert_eq!(c.pool().locked, reserve);
    assert_eq!(c.pool().cash, reserve + free);
    assert_eq!(c.count(&buyer), 13);
    for _ in 0..9 {
        assert!(c.try_withdraw(&f.user, &(100 * USD), &1).is_err());
    }
    assert_eq!(c.balance(&f.user), 1000 * USD);
    assert_eq!(c.withdraw(&f.user, &USD, &1), free / 1000);
    close_at(&f, 2000 * Q);
    f.e.ledger().set_timestamp(8700);
    for market in 0..7 {
        c.settle(&o.asset, &(6900 + market * 300));
    }
    for id in 0..13 {
        assert!(c.resolve(&buyer, &id));
    }
    assert_eq!(c.pool().owed, reserve);
    assert_eq!(c.withdraw(&f.user, &(999 * USD), &1), free - free / 1000);
    assert_eq!(token.balance(&f.id), reserve);
    for id in (0..13).rev() {
        c.redeem(&buyer, &id);
    }
    assert_eq!(token.balance(&buyer), 100 * USD + reserve - reserve / 40);
    assert_eq!(token.balance(&f.id), 0);
    assert_eq!(c.pool().locked, 0);
    assert_eq!(c.pool().owed, 0);
}

// Reproducible choices without a host-specific RNG or a new dependency.
struct Rng(u64);
impl Rng {
    fn pick(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1);
        (self.0 >> 32) as usize % n
    }
}

struct Claim {
    owner: usize,
    id: u32,
    market: usize,
    premium: i128,
    payout: i128,
    wins: bool,
    resolved: bool,
    paid: bool,
}
struct Book {
    users: [Address; 3],
    wallets: [i128; 3],
    shares: [i128; 3],
    claims: List<Claim>,
    voided: bool,
}
impl Book {
    // Derive cash from initial token supply and liabilities from individual
    // claims. Never use the contract's aggregates to predict the next action.
    fn totals(&self) -> Pool {
        let mut p = Pool {
            cash: 10000 * USD - self.wallets.iter().sum::<i128>(),
            shares: self.shares.iter().sum(),
            locked: 0,
            owed: 0,
            fees: 0,
        };
        for t in &self.claims {
            if t.market == 2 && self.voided {
                if !t.paid {
                    p.owed += t.premium;
                }
            } else {
                p.fees += t.premium;
                if !t.resolved {
                    p.locked += t.payout;
                } else if t.wins && !t.paid {
                    p.owed += t.payout;
                }
            }
        }
        p.locked += p.owed;
        p
    }
    fn check(&self, f: &Fixture) {
        let c = StrikelineClient::new(&f.e, &f.id);
        let token = token::Client::new(&f.e, &f.token);
        let p = c.pool();
        let b = self.totals();
        assert_eq!(
            (p.cash, p.locked, p.owed, p.shares, p.fees),
            (b.cash, b.locked, b.owed, b.shares, b.fees)
        );
        assert!(0 <= p.owed && p.owed <= p.locked && p.locked <= p.cash);
        assert!(2 * (p.locked - p.owed) <= p.cash - p.owed);
        assert_eq!(p.shares == 0, p.cash == p.owed);
        assert_eq!(token.balance(&f.id), b.cash);
        for i in 0..3 {
            assert_eq!(token.balance(&self.users[i]), self.wallets[i]);
            assert_eq!(c.balance(&self.users[i]), self.shares[i]);
        }
    }
    fn liquidity(&mut self, f: &Fixture, r: &mut Rng) {
        let c = StrikelineClient::new(&f.e, &f.id);
        let i = r.pick(3);
        let j = (i + 1 + r.pick(2)) % 3;
        let p = self.totals();
        let amount = USD + r.pick(12 * USD as usize) as i128;
        let part = self.shares[i] / (2 + r.pick(5) as i128);
        match r.pick(3) {
            0 if part > 0 => {
                c.transfer(&self.users[i], &self.users[j], &part);
                self.shares[i] -= part;
                self.shares[j] += part;
            }
            1 if part > 0 => {
                let out = part * (p.cash - p.locked) / p.shares;
                assert!(c.try_withdraw(&self.users[i], &part, &(out + 1)).is_err());
                self.check(f);
                if 2 * (p.locked - p.owed) > p.cash - p.owed - out {
                    assert!(c.try_withdraw(&self.users[i], &part, &1).is_err());
                } else if out > 0 {
                    assert_eq!(c.withdraw(&self.users[i], &part, &out), out);
                    self.shares[i] -= part;
                    self.wallets[i] += out;
                }
            }
            _ => {
                let minted = amount * p.shares / (p.cash - p.owed);
                assert_eq!(c.deposit(&self.users[i], &amount, &minted), minted);
                self.shares[i] += minted;
                self.wallets[i] -= amount;
            }
        }
        self.check(f);
    }
}

#[test]
fn seeded_mixed_markets_conserve_tokens_shares_and_claims() {
    for seed in [1, 17, 42, 93, 257, 2026, 65537, 999983] {
        std::println!("economic sequence seed {seed}");
        let mut r = Rng(seed);
        let f = setup();
        let c = StrikelineClient::new(&f.e, &f.id);
        let token = token::Client::new(&f.e, &f.token);
        let mut b = Book {
            users: [
                f.user.clone(),
                Address::generate(&f.e),
                Address::generate(&f.e),
            ],
            wallets: [7000 * USD, 1000 * USD, 1000 * USD],
            shares: [1000 * USD, 0, 0],
            claims: List::new(),
            voided: false,
        };
        for u in &b.users[1..] {
            token.transfer(&f.user, u, &(1000 * USD));
        }
        let assets = [
            symbol_short!("BTC"),
            symbol_short!("ETH"),
            symbol_short!("XLM"),
        ];
        for a in &assets[1..] {
            c.create(a, &6900);
        }
        let closes = [
            (97 + r.pick(7) as i128) * Q,
            (97 + r.pick(7) as i128) * Q,
            0,
        ];
        let mut counts = [0u32; 3];
        for n in 0..12 {
            if r.pick(2) == 0 {
                b.liquidity(&f, &mut r);
            }
            let i = r.pick(3);
            let m = n % 3;
            let side = r.pick(3);
            let strike = (98 + r.pick(5) as i128) * Q;
            let upper = if side == 2 { strike + 2 * Q } else { 0 };
            let units = 1 + r.pick(4) as u32;
            let o = Order {
                asset: assets[m].clone(),
                expiry: 6900,
                strike,
                upper,
                units,
                side: [
                    symbol_short!("Above"),
                    symbol_short!("Below"),
                    symbol_short!("Range"),
                ][side]
                    .clone(),
            };
            let payout = units as i128 * USD;
            let premium = c.quote(&o);
            assert!((payout / 100..=99 * payout / 100).contains(&premium));
            let id = counts[i];
            assert_eq!(c.buy(&b.users[i], &o, &premium), id);
            counts[i] += 1;
            b.wallets[i] -= premium;
            let wins = match side {
                0 => closes[m] > strike,
                1 => closes[m] <= strike,
                _ => strike < closes[m] && closes[m] <= upper,
            };
            b.claims.push(Claim {
                owner: i,
                id,
                market: m,
                premium,
                payout,
                wins,
                resolved: false,
                paid: false,
            });
            b.check(&f);
        }
        f.e.ledger().set_timestamp(6900);
        let first = r.pick(2);
        for m in [first, 1 - first] {
            close_at(&f, closes[m]);
            assert_eq!(c.settle(&assets[m], &6900), closes[m]);
            b.check(&f);
        }
        close_at(&f, 0);
        assert!(c.try_settle(&assets[2], &6900).is_err());
        b.check(&f);
        f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW);
        c.void_market(&assets[2], &6900);
        b.voided = true;
        b.check(&f);

        // Shuffle individual claims across settled and voided markets. A
        // winning resolution can be paid later or redeemed in a single call.
        let mut todo: List<_> = (0..b.claims.len()).collect();
        while !todo.is_empty() {
            if r.pick(2) == 0 {
                b.liquidity(&f, &mut r);
            }
            let k = todo.swap_remove(r.pick(todo.len()));
            let t = &mut b.claims[k];
            let u = &b.users[t.owner];
            if t.market == 2 {
                assert_eq!(c.refund(u, &t.id), t.premium);
                b.wallets[t.owner] += t.premium;
                t.resolved = true;
                t.paid = true;
                assert!(c.try_refund(u, &t.id).is_err());
            } else if !t.resolved && (!t.wins || r.pick(2) == 0) {
                assert_eq!(c.resolve(u, &t.id), t.wins);
                t.resolved = true;
                if t.wins {
                    todo.push(k);
                } else {
                    assert!(c.try_redeem(u, &t.id).is_err());
                }
            } else {
                c.redeem(u, &t.id);
                b.wallets[t.owner] += t.payout;
                t.resolved = true;
                t.paid = true;
                assert!(c.try_redeem(u, &t.id).is_err());
            }
            let pos = c.position(u, &t.id);
            assert_eq!((pos.resolved, pos.paid), (t.resolved, t.paid));
            b.check(&f);
        }
        for i in 0..3 {
            if b.shares[i] == 0 {
                continue;
            }
            let p = b.totals();
            let out = b.shares[i] * p.cash / p.shares;
            assert_eq!(c.withdraw(&b.users[i], &b.shares[i], &out), out);
            b.wallets[i] += out;
            b.shares[i] = 0;
            b.check(&f);
        }
        assert_eq!(b.wallets.iter().sum::<i128>(), 10000 * USD);
    }
}

#[test]
fn simultaneous_oracle_outage_and_refunds_across_lp_turnover() {
    let f = configured(true);
    let c = StrikelineClient::new(&f.e, &f.id);
    let token = token::Client::new(&f.e, &f.token);
    let assets = [
        symbol_short!("BTC"),
        symbol_short!("ETH"),
        symbol_short!("XLM"),
    ];
    let buyers: [Address; 4] = core::array::from_fn(|_| Address::generate(&f.e));
    for buyer in &buyers {
        token.transfer(&f.user, buyer, &(200 * USD));
    }
    let mut claims = List::new();
    let mut premiums = [0; 3];
    for (m, a) in assets.iter().enumerate() {
        if m > 0 {
            c.create(a, &6900);
        }
        for strike in 98..102 {
            let o = Order {
                asset: a.clone(),
                strike: strike * Q,
                ..order(symbol_short!("Below"))
            };
            let cost = c.quote(&o);
            for buyer in &buyers {
                let id = c.buy(buyer, &o, &cost);
                claims.push((buyer, id, cost));
                premiums[m] += cost;
            }
        }
    }
    let mut outstanding = premiums.iter().sum::<i128>();
    f.e.ledger().set_timestamp(6900);
    for a in &assets {
        assert!(c.try_settle(a, &6900).is_err());
    }
    assert_eq!(c.pool().locked, 480 * USD);
    f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW);
    let mut owed = 0;
    for (m, a) in assets.iter().enumerate() {
        c.void_market(a, &6900);
        owed += premiums[m];
        let p = c.pool();
        assert_eq!(p.locked, owed + (2 - m as i128) * 160 * USD);
        assert_eq!(p.owed, owed);
        assert_eq!(p.fees, outstanding - owed);
        if m < 2 {
            assert!(c.try_withdraw(&f.user, &(1000 * USD), &1).is_err());
        }
    }
    assert_eq!(c.withdraw(&f.user, &(1000 * USD), &1), 1000 * USD);
    // New shares must have no claim on refunds owed to the previous cohort.
    assert_eq!(c.deposit(&buyers[0], &(10 * USD), &1), 10 * USD);
    let mut rng = Rng(77);
    while !claims.is_empty() {
        let (buyer, id, cost) = claims.swap_remove(rng.pick(claims.len()));
        assert_eq!(c.refund(buyer, &id), cost);
        outstanding -= cost;
        let p = c.pool();
        assert_eq!(
            (p.locked, p.owed, p.cash),
            (outstanding, outstanding, outstanding + 10 * USD)
        );
        assert_eq!(token.balance(&f.id), p.cash);
    }
    assert_eq!(c.withdraw(&buyers[0], &(10 * USD), &1), 10 * USD);
    for buyer in &buyers {
        assert_eq!(token.balance(buyer), 200 * USD);
    }
    assert_eq!(token.balance(&f.id), 0);
}

#[test]
fn cap_spans_assets_wallets_and_ranges_and_reopens_after_resolution() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let token = token::Client::new(&f.e, &f.token);
    let other = Address::generate(&f.e);
    token.transfer(&f.user, &other, &(100 * USD));
    let btc = symbol_short!("BTC");
    let mut o = order(symbol_short!("Above"));
    for asset in [btc.clone(), symbol_short!("ETH"), symbol_short!("XLM")] {
        if asset != btc {
            c.create(&asset, &6900);
        }
        o.asset = asset;
        o.units = 40;
        for k in 0..4 {
            o.strike = (1000 + k) * Q;
            c.buy(&f.user, &o, &USD);
        }
    }
    // 480 open + 26 Range = exactly half of 1,012 pre-trade equity.
    o.side = symbol_short!("Range");
    o.strike = 1100 * Q;
    o.upper = 1101 * Q;
    o.units = 26;
    c.buy(&other, &o, &USD);
    let p = c.pool();
    assert_eq!(p.locked, 506 * USD);
    assert_eq!(p.cash, 1012 * USD + 65 * USD / 100);
    // A near-certain payout would pass if its own premium counted.
    let extra = Order {
        strike: Q,
        units: 1,
        asset: o.asset.clone(),
        ..order(symbol_short!("Above"))
    };
    assert_eq!(c.quote(&extra), 99 * USD / 100);
    let before = token.balance(&other);
    assert!(c.try_buy(&other, &extra, &USD).is_err());
    assert_eq!(token.balance(&other), before);
    assert_eq!(c.ticket_count(), 13);
    assert_eq!(c.count(&other), 1);
    assert_eq!(c.pool().cash, p.cash);
    // Largest share burn paying exactly the available 0.65 USDC.
    let headroom = p.cash - 2 * p.locked;
    let shares = ((headroom + 1) * p.shares - 1) / (p.cash - p.locked);
    assert!(c.try_withdraw(&f.user, &(shares + 1), &1).is_err());
    assert_eq!(c.balance(&f.user), p.shares);
    assert_eq!(c.withdraw(&f.user, &shares, &1), headroom);
    assert_eq!(c.pool().cash, 2 * p.locked);
    // At the boundary a winner reduces both risk and equity. Paying it
    // changes neither, and voiding the other markets releases their risk.
    close_at(&f, 2000 * Q);
    f.e.ledger().set_timestamp(6900);
    c.settle(&btc, &6900);
    assert!(c.resolve(&f.user, &0));
    assert_eq!(c.pool().owed, 40 * USD);
    assert!(c.pool().within_cap(20 * USD));
    assert!(!c.pool().within_cap(20 * USD + 1));
    c.redeem(&f.user, &0);
    assert!(c.pool().within_cap(20 * USD));
    assert!(!c.pool().within_cap(20 * USD + 1));
    f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW);
    c.void_market(&o.asset, &6900);
    let v = c.pool();
    assert_eq!(v.locked - v.owed, 280 * USD);
    let capacity = (v.cash - v.owed) / 2 - 280 * USD;
    c.refund(&other, &0);
    assert!(c.pool().within_cap(capacity));
    assert!(!c.pool().within_cap(capacity + 1));
}

mod economics;
use super::*;
use oracle::{Asset, PriceData};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Vec,
};
#[contract]
struct Mock;
#[contractimpl]
impl Mock {
    pub fn decimals() -> u32 {
        14
    }
    pub fn resolution() -> u32 {
        300
    }
    pub fn base() -> Asset {
        Asset::Other(symbol_short!("USD"))
    }
    pub fn prices(e: Env, _asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let mut out = Vec::new(&e);
        let fault: u32 = e.storage().instance().get(&2u32).unwrap_or(0);
        for i in 0..=records {
            out.push_back(PriceData {
                price: match fault {
                    4 => 0,
                    5 if i % 2 == 1 => Q,
                    _ => 100 * Q,
                },
                timestamp: match fault {
                    1 => 6001,
                    2 if i == 4 => 5100,
                    3 => 6300,
                    _ => 6000,
                } - if fault == 2 && i == 4 {
                    0
                } else {
                    i as u64 * 300
                },
            })
        }
        Some(out)
    }
    pub fn price(e: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        let value = e.storage().instance().get(&1u32).unwrap_or(101 * Q);
        Some(PriceData {
            price: value,
            timestamp: if value == 0 {
                timestamp - 300
            } else {
                timestamp
            },
        })
    }
}
struct Fixture {
    e: Env,
    id: Address,
    user: Address,
    feed: Address,
    token: Address,
    red: Option<Address>,
    backup: Option<Address>,
}
fn setup() -> Fixture {
    configured(false)
}
fn configured(use_red: bool) -> Fixture {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(6000);
    let user = Address::generate(&e);
    #[cfg(feature = "wasm-tests")]
    let token = e.register(
        &include_bytes!("../../target/wasm32v1-none/release/demo_usdc.wasm")[..],
        (user.clone(),),
    );
    #[cfg(not(feature = "wasm-tests"))]
    let token = e.register_stellar_asset_contract_v2(user.clone()).address();
    token::StellarAssetClient::new(&e, &token).mint(&user, &(10000 * USD));
    let feed = e.register(Mock, ());
    let backup = if use_red {
        None
    } else {
        Some(e.register(Mock, ()))
    };
    let redstone = if use_red {
        Some(e.register(RedMock, ()))
    } else {
        None
    };
    #[cfg(feature = "wasm-tests")]
    let contract = &include_bytes!("../../target/wasm32v1-none/release/strikeline.wasm")[..];
    #[cfg(not(feature = "wasm-tests"))]
    let contract = Strikeline;
    let id = e.register(
        contract,
        (Config {
            admin: user.clone(),
            token: token.clone(),
            feed: feed.clone(),
            backup: backup.clone(),
            redstone: redstone.clone(),
        },),
    );
    let c = StrikelineClient::new(&e, &id);
    assert_eq!(c.deposit(&user, &(1000 * USD), &1), 1000 * USD);
    c.create(&symbol_short!("BTC"), &6900);
    Fixture {
        e,
        id,
        user,
        feed,
        token,
        red: redstone,
        backup,
    }
}
fn order(side: Symbol) -> Order {
    Order {
        asset: symbol_short!("BTC"),
        expiry: 6900,
        side,
        strike: 100 * Q,
        upper: 0,
        units: 10,
    }
}
#[test]
fn lifecycle() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let u = &f.user;
    let a = order(symbol_short!("Above"));
    let b = order(symbol_short!("Below"));
    let r = Order {
        upper: 101 * Q,
        ..order(symbol_short!("Range"))
    };
    let mut fees = 0;
    for o in [&a, &b, &r] {
        let cost = c.quote(o);
        fees += cost;
        c.buy(u, o, &cost);
    }
    assert_eq!(c.pool().locked, 30 * USD);
    assert!(c.try_withdraw(u, &(1000 * USD), &1).is_err());
    assert!(c.try_redeem(u, &0).is_err());
    assert!(c.try_settle(&a.asset, &6900).is_err());
    f.e.ledger().set_timestamp(7200);
    c.settle(&a.asset, &6900);
    assert!(!c.resolve(u, &1));
    assert!(!c.resolve(u, &1));
    assert!(c.try_redeem(u, &1).is_err());
    assert_eq!(c.pool().locked, 20 * USD);
    assert!(c.resolve(u, &2));
    assert_eq!(c.pool().owed, 10 * USD);
    c.redeem(u, &0);
    c.redeem(u, &2);
    assert!(c.try_redeem(u, &0).is_err());
    assert_eq!(c.pool().locked, 0);
    assert_eq!(c.withdraw(u, &(1000 * USD), &1), 980 * USD + fees);
    assert_eq!(token::Client::new(&f.e, &f.token).balance(u), 10000 * USD);
}
#[test]
fn rejects_bad_trades() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let u = &f.user;
    let mut a = order(symbol_short!("Above"));
    assert!(c.try_create(&a.asset, &7000).is_err());
    assert!(c.try_create(&a.asset, &6900).is_err());
    assert!(c.try_buy(u, &a, &(c.quote(&a) - 1)).is_err());
    a.units = 51;
    assert!(c.try_buy(u, &a, &(51 * USD)).is_err());
    assert_eq!(c.count(u), 0);
    a.units = 50;
    for i in 0..4 {
        a.strike = (100 + i) * Q;
        c.buy(u, &a, &(50 * USD));
    }
    a.strike = 110 * Q;
    assert!(c.try_buy(u, &a, &(50 * USD)).is_err());
    f.e.ledger().set_timestamp(6601);
    assert!(c.try_quote(&a).is_err());
    f.e.ledger().set_timestamp(6780);
    assert!(c.try_quote(&a).is_err());
}
#[test]
fn retry_settlement() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let asset = symbol_short!("BTC");
    f.e.ledger().set_timestamp(6900);
    for v in [0, 200 * Q] {
        f.e.as_contract(&f.feed, || f.e.storage().instance().set(&1u32, &v));
        assert!(c.try_settle(&asset, &6900).is_err());
        assert_eq!(c.price(&asset, &6900), Some(0))
    }
    f.e.as_contract(&f.feed, || f.e.storage().instance().set(&1u32, &(101 * Q)));
    assert_eq!(c.settle(&asset, &6900), 101 * Q);
    assert!(c.try_settle(&asset, &6900).is_err());
}
#[test]
fn shares_follow_ownership_and_nav() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let other = Address::generate(&f.e);
    c.transfer(&f.user, &other, &(100 * USD));
    assert_eq!(c.balance(&other), 100 * USD);
    assert_eq!(c.balance(&f.user), 900 * USD);
    assert!(c.try_transfer(&other, &f.user, &(101 * USD)).is_err());
    assert_eq!(c.pool().shares, 1000 * USD);
    let a = order(symbol_short!("Below"));
    let premium = c.quote(&a);
    c.buy(&f.user, &a, &premium);
    f.e.ledger().set_timestamp(6900);
    c.settle(&a.asset, &6900);
    c.resolve(&f.user, &0);
    let received = c.withdraw(&other, &(100 * USD), &1);
    assert_eq!(received, 100 * USD + premium / 10);
    assert!(c.deposit(&other, &received, &1) < received);
}
#[test]
fn equality_goes_to_below() {
    let above = order(symbol_short!("Above"));
    let below = order(symbol_short!("Below"));
    let range = Order {
        upper: 102 * Q,
        ..order(symbol_short!("Range"))
    };
    assert!(!above.wins(100 * Q) && below.wins(100 * Q));
    assert!(!range.wins(100 * Q) && range.wins(102 * Q) && !range.wins(103 * Q));
}

#[test]
fn pending_risk_is_shared_and_minimums_are_atomic() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let second = Address::generate(&f.e);
    c.transfer(&f.user, &second, &(500 * USD));
    let o = order(symbol_short!("Above"));
    let premium = c.quote(&o);
    c.buy(&f.user, &o, &premium);
    let free = 1000 * USD + premium - 10 * USD;
    assert!(c
        .try_withdraw(&second, &(500 * USD), &(free / 2 + 1))
        .is_err());
    assert_eq!(c.balance(&second), 500 * USD);
    assert!(c.try_deposit(&f.user, &USD, &USD).is_err());
    assert_eq!(c.pool().shares, 1000 * USD);
    assert_eq!(c.withdraw(&second, &(500 * USD), &(free / 2)), free / 2);
    assert!(c.try_withdraw(&f.user, &(500 * USD), &1).is_err());
    f.e.ledger().set_timestamp(6900);
    c.settle(&o.asset, &6900);
    assert!(c.resolve(&f.user, &0));
    assert_eq!(c.withdraw(&f.user, &(500 * USD), &1), free - free / 2);
    assert_eq!(c.pool().cash, 10 * USD);
    c.redeem(&f.user, &0);
    assert_eq!(c.pool().cash, 0);
    assert_eq!(c.deposit(&f.user, &USD, &USD), USD);
}

#[test]
fn malformed_history_cannot_charge_buyer() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let o = order(symbol_short!("Above"));
    for fault in 1u32..=4 {
        f.e.as_contract(&f.feed, || f.e.storage().instance().set(&2u32, &fault));
        assert!(c.try_buy(&f.user, &o, &(10 * USD)).is_err());
        assert_eq!(c.pool().cash, 1000 * USD);
        assert_eq!(c.count(&f.user), 0);
    }
}
#[test]
fn unauthorized_mutations_fail() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    f.e.set_auths(&[]);
    assert!(c
        .try_transfer(&f.user, &Address::generate(&f.e), &USD)
        .is_err());
    assert!(c.try_withdraw(&f.user, &USD, &1).is_err());
    assert!(c.try_deposit(&f.user, &USD, &1).is_err());
    assert!(c
        .try_buy(&f.user, &order(symbol_short!("Below")), &(10 * USD))
        .is_err());
    assert!(c.try_set_floor(&symbol_short!("BTC"), &Q).is_err());
    assert_eq!(c.balance(&f.user), 1000 * USD);
}

// These are local test events only. The TypeScript tests replay their XDR.
#[test]
#[cfg(not(feature = "wasm-tests"))]
fn indexer_fixtures() {
    extern crate std;
    use soroban_sdk::{
        testutils::Events,
        xdr::{Limits, WriteXdr},
    };
    use std::fmt::Write;
    for cancel in [false, true] {
        let f = setup();
        let c = StrikelineClient::new(&f.e, &f.id);
        let mut fixture = std::string::String::new();
        let mut capture = || {
            let events = f.e.events().all().filter_by_contract(&f.id);
            assert_eq!(events.events().len(), 1);
            for byte in events.events()[0].to_xdr(Limits::none()).unwrap() {
                write!(fixture, "{byte:02x}").unwrap()
            }
            fixture.push('\n');
        };
        capture();
        for side in [symbol_short!("Above"), symbol_short!("Below")] {
            c.buy(&f.user, &order(side), &(10 * USD));
            capture();
        }
        if cancel {
            f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW);
            c.void_market(&symbol_short!("BTC"), &6900);
            capture();
            c.refund(&f.user, &0);
            capture();
        } else {
            f.e.ledger().set_timestamp(6900);
            c.settle(&symbol_short!("BTC"), &6900);
            capture();
            c.redeem(&f.user, &0);
            capture();
        }
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(if cancel {
            "../tests/refund-events.hex"
        } else {
            "../tests/contract-events.hex"
        });
        if std::env::var_os("UPDATE_EVENT_FIXTURES").is_some() {
            std::fs::write(&file, &fixture).unwrap();
        }
        assert_eq!(
            fixture,
            std::fs::read_to_string(file).unwrap().replace("\r\n", "\n")
        );
    }
}

use redstone::RedPoint;
use soroban_sdk::{String, U256};
#[contract]
struct RedMock;
#[contractimpl]
impl RedMock {
    pub fn unique_signer_threshold(e: Env) -> u64 {
        e.storage().instance().get(&5u32).unwrap_or(3)
    }
    pub fn read_price_history(e: Env, feed_id: String, limit: u32) -> Vec<RedPoint> {
        assert_eq!(limit, 10);
        e.storage().instance().get(&feed_id).unwrap_or(Vec::new(&e))
    }
}
fn report(e: &Env, t: u64, write: u64, raw: u128) -> RedPoint {
    RedPoint {
        package_timestamp: t,
        write_timestamp: write,
        price: U256::from_u128(e, raw),
    }
}
fn reports(f: &Fixture, asset: &str, rows: &[RedPoint]) {
    f.e.as_contract(f.red.as_ref().unwrap(), || {
        f.e.storage()
            .instance()
            .set(&String::from_str(&f.e, asset), &Vec::from_slice(&f.e, rows))
    })
}
#[test]
fn redstone_guards_expiry_and_retries_without_changing_payout() {
    let f = configured(true);
    let c = StrikelineClient::new(&f.e, &f.id);
    let o = order(symbol_short!("Above"));
    c.buy(&f.user, &o, &(10 * USD));
    f.e.ledger().set_timestamp(7200);
    let t = 6900000;
    let raw = (101 * Q / 1_000_000) as u128;
    let good = report(&f.e, t - 5000, t, raw);
    let late = report(&f.e, t - 1000, t + 1000, raw * 2);
    let high = report(&f.e, t, t, raw + raw / 100 + 1);
    assert!(c.try_settlement_prices(&o.asset, &6900).is_err());
    reports(&f, "BTC", &[high.clone()]);
    assert_eq!(
        c.settlement_prices(&o.asset, &6900),
        (101 * Q, Some((raw + raw / 100 + 1) as i128 * 1_000_000))
    );
    assert!(c.try_settle(&o.asset, &6900).is_err());
    assert_eq!(c.price(&o.asset, &6900), Some(0));
    for rows in [
        soroban_sdk::vec![&f.e],
        soroban_sdk::vec![&f.e, late.clone()],
        soroban_sdk::vec![&f.e, report(&f.e, t - 1800001, t, raw)],
        soroban_sdk::vec![&f.e, report(&f.e, t, t - 1, raw)],
        soroban_sdk::vec![&f.e, report(&f.e, t, t, 0)],
        soroban_sdk::vec![&f.e, report(&f.e, t, t, u128::MAX)],
        soroban_sdk::vec![&f.e, high.clone(), good.clone()],
        soroban_sdk::vec![&f.e, good.clone(), report(&f.e, t - 5000, t, raw + 1)],
    ] {
        f.e.as_contract(f.red.as_ref().unwrap(), || {
            f.e.storage()
                .instance()
                .set(&String::from_str(&f.e, "BTC"), &rows)
        });
        assert!(c.try_settle(&o.asset, &6900).is_err());
        assert_eq!(c.price(&o.asset, &6900), Some(0));
        assert_eq!(c.pool().locked, 10 * USD);
    }
    reports(
        &f,
        "BTC",
        &[late, good, report(&f.e, t - 10000, t - 9000, raw * 2)],
    );
    f.e.as_contract(f.red.as_ref().unwrap(), || {
        f.e.storage().instance().set(&5u32, &2u64)
    });
    assert!(c.try_settle(&o.asset, &6900).is_err());
    f.e.as_contract(f.red.as_ref().unwrap(), || {
        f.e.storage().instance().set(&5u32, &3u64)
    });
    assert_eq!(c.settle(&o.asset, &6900), 101 * Q);
    c.redeem(&f.user, &0);
    assert_eq!(c.pool().locked, 0)
}
#[test]
fn redstone_asset_routing_and_inclusive_boundaries() {
    let f = configured(true);
    let c = StrikelineClient::new(&f.e, &f.id);
    for asset in ["XLM", "ETH"] {
        c.create(&Symbol::new(&f.e, asset), &6900)
    }
    f.e.ledger().set_timestamp(6900);
    for (asset, price) in [
        ("XLM", 12_000_000_000_000i128),
        ("ETH", 1450 * 100_000_000_000_000i128),
    ] {
        f.e.as_contract(&f.feed, || f.e.storage().instance().set(&1u32, &price));
        let raw = (price / 1_000_000) as u128;
        reports(
            &f,
            asset,
            &[report(&f.e, 5100000, 5105000, raw - raw / 100)],
        );
        assert_eq!(c.settle(&Symbol::new(&f.e, asset), &6900), price)
    }
}

#[test]
fn timeout_releases_every_reserve_before_any_claim() {
    let f = configured(true); // RedStone history is empty
    let c = StrikelineClient::new(&f.e, &f.id);
    let other = Address::generate(&f.e);
    let token = token::Client::new(&f.e, &f.token);
    token.transfer(&f.user, &other, &(50 * USD));
    let before = token.balance(&other);
    let a = order(symbol_short!("Above"));
    let r = Order {
        upper: 102 * Q,
        ..order(symbol_short!("Range"))
    };
    let x = c.quote(&a);
    let y = c.quote(&r);
    c.buy(&f.user, &a, &x);
    c.buy(&other, &r, &y);
    assert_eq!(c.ticket_count(), 2);
    let ticket = c.ticket(&1);
    assert_eq!(
        (ticket.user, ticket.id, ticket.asset, ticket.expiry),
        (other.clone(), 0, a.asset.clone(), 6900)
    );
    f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW - 1);
    assert!(c.try_settle(&a.asset, &6900).is_err());
    assert!(c.try_refund(&other, &0).is_err());
    assert!(c.try_void_market(&a.asset, &6900).is_err());
    assert_eq!(c.pool().locked, 20 * USD);
    f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW);
    f.e.set_auths(&[]);
    assert!(c.try_void_market(&a.asset, &6600).is_err());
    c.void_market(&a.asset, &6900);
    assert!(c.voided(&a.asset, &6900));
    assert!(c.try_void_market(&a.asset, &6900).is_err());
    assert!(c.try_settle(&a.asset, &6900).is_err());
    assert!(c.try_resolve(&other, &0).is_err());
    assert!(c.try_redeem(&other, &0).is_err());
    let p = c.pool();
    assert_eq!(
        (p.locked, p.owed, p.fees, p.cash),
        (x + y, x + y, 0, 1000 * USD + x + y)
    );
    // The last LP may exit even while every refund is still outstanding.
    f.e.mock_all_auths();
    assert_eq!(c.withdraw(&f.user, &(1000 * USD), &1), 1000 * USD);
    f.e.set_auths(&[]);
    assert_eq!(c.refund(&other, &0), y);
    assert_eq!(token.balance(&other), before);
    assert!(c.try_refund(&other, &0).is_err());
    assert_eq!(c.refund(&f.user, &0), x);
    assert_eq!(token.balance(&f.id), 0);
    let p = c.pool();
    assert_eq!((p.locked, p.owed, p.cash), (0, 0, 0));
}

#[test]
fn deadline_is_exclusive_and_refunds_do_not_touch_settled_claims() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let a = order(symbol_short!("Above"));
    let b = Order {
        asset: symbol_short!("ETH"),
        ..order(symbol_short!("Below"))
    };
    c.create(&b.asset, &6900);
    let x = c.quote(&a);
    let y = c.quote(&b);
    c.buy(&f.user, &a, &x);
    c.buy(&f.user, &b, &y);
    f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW - 1);
    c.settle(&a.asset, &6900);
    f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW);
    // Even if a mock oracle still has data, there is no race to choose an outcome.
    assert!(c.try_settle(&b.asset, &6900).is_err());
    assert!(c.try_refund(&f.user, &0).is_err());
    assert!(c.try_void_market(&a.asset, &6900).is_err());
    assert!(!c.voided(&a.asset, &6900));
    f.e.ledger().set_timestamp(6900 + 30 * 86400);
    assert_eq!(c.refund(&f.user, &1), y);
    assert_eq!(c.pool().fees, x);
    assert_eq!(c.pool().locked, 10 * USD);
    c.redeem(&f.user, &0);
    assert_eq!(c.pool().cash, 990 * USD + x);
    assert_eq!(c.pool().locked, 0);
    assert!(c.try_refund(&f.user, &0).is_err());
}

#[test]
fn deposits_exclude_outstanding_refunds_from_equity() {
    let f = setup();
    let c = StrikelineClient::new(&f.e, &f.id);
    let a = order(symbol_short!("Above"));
    let cost = c.quote(&a);
    c.buy(&f.user, &a, &cost);
    f.e.ledger().set_timestamp(6900 + SETTLEMENT_WINDOW);
    c.void_market(&a.asset, &6900);
    let lp = Address::generate(&f.e);
    token::Client::new(&f.e, &f.token).transfer(&f.user, &lp, &(10 * USD));
    assert_eq!(c.deposit(&lp, &(10 * USD), &(10 * USD)), 10 * USD);
    assert_eq!(c.refund(&f.user, &0), cost);
    assert_eq!(c.withdraw(&lp, &(10 * USD), &(10 * USD)), 10 * USD);
    assert_eq!(c.pool().cash, 1000 * USD);
}

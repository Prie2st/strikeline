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
                price: if fault == 4 { 0 } else { 100 * Q },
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
}
fn setup() -> Fixture {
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
    let backup = Some(e.register(Mock, ()));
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
            backup,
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
    f.e.ledger().set_timestamp(6900);
    c.settle(&symbol_short!("BTC"), &6900);
    capture();
    c.redeem(&f.user, &0);
    capture();
    let file =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/contract-events.hex");
    if std::env::var_os("UPDATE_EVENT_FIXTURES").is_some() {
        std::fs::write(&file, &fixture).unwrap();
    }
    assert_eq!(
        fixture,
        std::fs::read_to_string(file).unwrap().replace("\r\n", "\n")
    );
}

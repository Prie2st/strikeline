//! Independent USD comparison only. Reflector remains the payoff oracle.
use super::oracle::MAX_PRICE;
use soroban_sdk::{
    contractclient, contracttype, symbol_short, Address, Env, String, Symbol, Vec, U256,
};

const WINDOW_MS: u64 = 1_800_000;
const SCALE: u128 = 1_000_000; // RedStone 8 decimals -> Reflector 14
#[contracttype]
#[derive(Clone)]
pub struct RedPoint {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}
#[contractclient(name = "Adapter")]
pub trait RedStone {
    fn read_price_history(e: Env, feed_id: String, limit: u32) -> Vec<RedPoint>;
    fn unique_signer_threshold(e: Env) -> u64;
}
pub fn validate(e: &Env, id: &Address) {
    assert!(
        Adapter::new(e, id).unique_signer_threshold() >= 3,
        "invalid signer threshold"
    );
}
pub fn reference(e: &Env, id: &Address, asset: &Symbol, expiry: u64) -> i128 {
    validate(e, id);
    let feed = if *asset == symbol_short!("BTC") {
        "BTC"
    } else if *asset == symbol_short!("ETH") {
        "ETH"
    } else {
        assert_eq!(*asset, symbol_short!("XLM"));
        "XLM"
    };
    let points = Adapter::new(e, id).read_price_history(&String::from_str(e, feed), &10);
    assert!(points.len() <= 10);
    let cutoff = expiry * 1000;
    let mut latest: Option<RedPoint> = None;
    for point in points.iter() {
        // Both the signed observation and its on-chain publication must predate
        // or equal expiry. A backdated write cannot change a retry's result.
        if point.write_timestamp > cutoff {
            continue;
        }
        assert!(
            point.package_timestamp > 0 && point.package_timestamp <= point.write_timestamp,
            "invalid timestamps"
        );
        if let Some(best) = &latest {
            if point.package_timestamp < best.package_timestamp {
                continue;
            }
            if point.package_timestamp == best.package_timestamp {
                assert!(point.price == best.price, "conflicting prices");
            }
        }
        latest = Some(point)
    }
    let point = latest.expect("missing RedStone history");
    assert!(
        cutoff - point.package_timestamp <= WINDOW_MS,
        "stale RedStone price"
    );
    let price = point.price.to_u128().expect("RedStone overflow");
    assert!(
        price > 0 && price <= MAX_PRICE as u128 / SCALE,
        "invalid RedStone price"
    );
    (price * SCALE) as i128
}

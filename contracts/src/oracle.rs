use pricing::volatility;
use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol, Vec};
#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Other(Symbol),
    Stellar(Address),
}
#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}
#[contractclient(name = "Feed")]
pub trait Oracle {
    fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
    fn price(e: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
}
pub fn recent(e: &Env, id: &Address, a: Symbol, floor: i128) -> (i128, i128) {
    let history = Feed::new(e, id).prices(&Asset::Other(a), &12).unwrap();
    assert!((12..=13).contains(&history.len()));
    let mut prices = [0; 13];
    let latest = history
        .first()
        .unwrap()
        .timestamp
        .max(history.last().unwrap().timestamp);
    let now = e.ledger().timestamp();
    assert!(latest <= now && now - latest <= 600, "stale feed");
    for point in history.iter() {
        let age = latest - point.timestamp;
        assert!(age % 300 == 0 && age < 300 * history.len() as u64 && point.price > 0);
        prices[(age / 300) as usize] = point.price;
    }
    (
        prices[0],
        volatility(&prices[..history.len() as usize], floor),
    )
}
pub fn exact(e: &Env, id: &Address, a: Symbol, t: u64) -> i128 {
    let p = Feed::new(e, id).price(&Asset::Other(a), &t).unwrap();
    assert!(p.timestamp == t && p.price > 0);
    p.price
}

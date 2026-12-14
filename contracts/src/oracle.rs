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
    fn decimals(e: Env) -> u32;
    fn resolution(e: Env) -> u32;
    fn base(e: Env) -> Asset;
    fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
    fn price(e: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
}
pub fn validate(e: &Env, id: &Address) {
    let feed = Feed::new(e, id);
    assert_eq!(feed.decimals(), 14);
    assert_eq!(feed.resolution(), 300);
    assert!(matches!(feed.base(),Asset::Other(s) if s==soroban_sdk::symbol_short!("USD")));
}
pub const MAX_PRICE: i128 = 100_000_000_000_000_000_000_000;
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
    assert!(
        latest % 300 == 0 && latest <= now && now - latest <= 600,
        "stale feed"
    );
    for point in history.iter() {
        let age = latest.checked_sub(point.timestamp).expect("future sample");
        assert!(
            age % 300 == 0
                && age < 300 * history.len() as u64
                && (1..=MAX_PRICE).contains(&point.price)
        );
        let slot = &mut prices[(age / 300) as usize];
        assert_eq!(*slot, 0, "duplicate tick");
        *slot = point.price;
    }
    (
        prices[0],
        volatility(&prices[..history.len() as usize], floor),
    )
}
pub fn exact(e: &Env, id: &Address, a: Symbol, t: u64) -> i128 {
    let p = Feed::new(e, id).price(&Asset::Other(a), &t).unwrap();
    assert!(p.timestamp == t && (1..=MAX_PRICE).contains(&p.price));
    p.price
}

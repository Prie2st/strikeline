#![no_std]
pub mod oracle;
pub mod redstone;
mod vault;
use pricing::{above, premium, Q};
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, token, Address, Env, IntoVal, Symbol,
    TryFromVal, Val,
};
const SETTLEMENT_WINDOW: u64 = 86400;
#[soroban_sdk::contractevent]
pub struct Voided {
    pub asset: Symbol,
    pub expiry: u64,
    pub premiums: i128,
    pub released: i128,
}
#[soroban_sdk::contractevent]
pub struct Refunded {
    pub user: Address,
    pub id: u32,
    pub amount: i128,
}
#[contracttype]
#[derive(Clone)]
pub struct Ticket {
    pub user: Address,
    pub id: u32,
    pub asset: Symbol,
    pub expiry: u64,
}
const USD: i128 = 10_000_000;
#[soroban_sdk::contractevent]
pub struct Bought {
    pub cost: i128,
    pub units: u32,
    pub strike: i128,
    pub upper: i128,
    pub side: Symbol,
    pub user: Address,
    pub id: u32,
    pub asset: Symbol,
    pub expiry: u64,
}
#[soroban_sdk::contractevent]
pub struct Settled {
    pub asset: Symbol,
    pub expiry: u64,
    pub price: i128,
}
#[soroban_sdk::contractevent]
pub struct Redeemed {
    pub user: Address,
    pub id: u32,
}
#[soroban_sdk::contractevent]
pub struct Created {
    pub asset: Symbol,
    pub expiry: u64,
}
#[contract]
pub struct Strikeline;
#[contracttype]
#[derive(Clone)]
pub struct Pool {
    pub cash: i128,
    pub shares: i128,
    pub locked: i128,
    pub owed: i128,
    pub fees: i128,
}
#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub admin: Address,
    pub token: Address,
    pub feed: Address,
    pub backup: Option<Address>,
    pub redstone: Option<Address>,
}
#[contracttype]
#[derive(Clone)]
pub struct Order {
    pub asset: Symbol,
    pub expiry: u64,
    pub side: Symbol,
    pub strike: i128,
    pub upper: i128,
    pub units: u32,
}
impl Order {
    fn wins(&self, p: i128) -> bool {
        if self.side == symbol_short!("Below") {
            p <= self.strike
        } else if self.side == symbol_short!("Above") {
            p > self.strike
        } else {
            p > self.strike && p <= self.upper
        }
    }
    fn payout(&self) -> i128 {
        self.units as i128 * USD
    }
}
#[contracttype]
#[derive(Clone)]
pub struct Position {
    pub order: Order,
    pub cost: i128,
    pub resolved: bool,
    pub paid: bool,
}
#[contracttype]
#[derive(Clone)]
pub enum Key {
    Config,
    Pool,
    Floor(Symbol),
    Market(Symbol, u64),
    Exposure(Symbol, u64, i128),
    Balance(Address),
    Count(Address),
    Trade(Address, u32),
    Premiums(Symbol, u64),
    Voided(Symbol, u64),
    Tickets,
    Ticket(u64),
}
fn read<T: TryFromVal<Env, Val>>(e: &Env, k: &Key) -> Option<T> {
    let db = e.storage().persistent();
    let v = db.get(k);
    if v.is_some() {
        db.extend_ttl(k, 100000, 3000000)
    }
    v
}
fn write<T: IntoVal<Env, Val>>(e: &Env, k: &Key, v: &T) {
    let db = e.storage().persistent();
    db.set(k, v);
    db.extend_ttl(k, 100000, 3000000);
    e.storage().instance().extend_ttl(100000, 3000000);
}
fn config(e: &Env) -> Config {
    read(e, &Key::Config).unwrap()
}
fn transfer(e: &Env, from: &Address, to: &Address, value: i128) {
    token::Client::new(e, &config(e).token).transfer(from, to, &value)
}
fn floor(e: &Env, a: Symbol) -> i128 {
    read(e, &Key::Floor(a)).unwrap()
}
fn market(o: &Order) -> Key {
    Key::Market(o.asset.clone(), o.expiry)
}
fn limit(e: &Env, o: &Order, k: i128, cap: i128) {
    let key = Key::Exposure(o.asset.clone(), o.expiry, k);
    let total = read::<i128>(e, &key).unwrap_or(0) + o.payout();
    assert!(total <= cap, "exposure limit");
    write(e, &key, &total)
}
#[contractimpl]
impl Strikeline {
    pub fn __constructor(e: Env, cfg: Config) {
        assert_eq!(token::Client::new(&e, &cfg.token).decimals(), 7);
        oracle::validate(&e, &cfg.feed);
        if let Some(backup) = &cfg.backup {
            assert!(backup != &cfg.feed);
            oracle::validate(&e, backup);
        }
        if let Some(red) = &cfg.redstone {
            assert!(cfg.backup.is_none() && red != &cfg.feed);
            redstone::validate(&e, red);
        }
        write(&e, &Key::Config, &cfg);
        write(
            &e,
            &Key::Pool,
            &Pool {
                cash: 0,
                locked: 0,
                shares: 0,
                owed: 0,
                fees: 0,
            },
        );
        for (asset, percent) in [
            (symbol_short!("BTC"), 60),
            (symbol_short!("ETH"), 80),
            (symbol_short!("XLM"), 100),
        ] {
            write(&e, &Key::Floor(asset), &(Q * percent / 100))
        }
    }
    pub fn set_floor(e: Env, asset: Symbol, value: i128) {
        config(&e).admin.require_auth();
        floor(&e, asset.clone());
        assert!((Q / 100..=20 * Q).contains(&value));
        write(&e, &Key::Floor(asset), &value)
    }
    pub fn create(e: Env, asset: Symbol, expiry: u64) {
        floor(&e, asset.clone());
        let now = e.ledger().timestamp();
        assert!(expiry % 300 == 0 && expiry > now + 120 && expiry <= now + 86400);
        Created {
            asset: asset.clone(),
            expiry,
        }
        .publish(&e);
        let key = Key::Market(asset, expiry);
        assert!(!e.storage().persistent().has(&key));
        write(&e, &key, &0i128)
    }
    pub fn price(e: Env, asset: Symbol, expiry: u64) -> Option<i128> {
        read(&e, &Key::Market(asset, expiry))
    }
    pub fn quote(e: Env, o: Order) -> i128 {
        let now = e.ledger().timestamp();
        assert!(
            o.expiry > now + 120 && read::<i128>(&e, &market(&o)) == Some(0),
            "closed"
        );
        assert!(
            o.units > 0
                && (1..=oracle::MAX_PRICE).contains(&o.strike)
                && o.upper <= oracle::MAX_PRICE
        );
        let (spot, v) = oracle::recent(
            &e,
            &config(&e).feed,
            o.asset.clone(),
            floor(&e, o.asset.clone()),
        );
        let call = |k| above(spot, k, v, o.expiry - now);
        let a = call(o.strike);
        let fair = if o.side == symbol_short!("Range") {
            assert!(o.upper > o.strike);
            a - call(o.upper)
        } else {
            assert_eq!(o.upper, 0);
            if o.side == symbol_short!("Above") {
                a
            } else {
                assert_eq!(o.side, symbol_short!("Below"));
                Q - a
            }
        };
        (premium(fair) * o.payout() + Q - 1) / Q
    }
    pub fn count(e: Env, user: Address) -> u32 {
        read(&e, &Key::Count(user)).unwrap_or(0)
    }
    pub fn position(e: Env, user: Address, id: u32) -> Position {
        read(&e, &Key::Trade(user, id)).unwrap()
    }
    // A durable discovery path even when the RPC event cursor has expired.
    pub fn ticket_count(e: Env) -> u64 {
        read(&e, &Key::Tickets).unwrap_or(0)
    }
    pub fn ticket(e: Env, index: u64) -> Ticket {
        read(&e, &Key::Ticket(index)).unwrap()
    }
    pub fn buy(e: Env, user: Address, o: Order, max_cost: i128) -> u32 {
        user.require_auth();
        let cost = Self::quote(e.clone(), o.clone());
        assert!(cost <= max_cost, "slippage");
        let mut p = Self::pool(e.clone());
        let equity = p.cash - p.owed;
        assert!(p.locked + o.payout() <= p.cash && p.shares > 0, "liquidity");
        // Check before collecting the premium so an order cannot fund itself.
        assert!(p.within_cap(o.payout()), "global exposure cap");
        limit(&e, &o, 0, equity / 5);
        limit(&e, &o, o.strike, equity / 20);
        if o.upper > 0 {
            limit(&e, &o, o.upper, equity / 20)
        }
        transfer(&e, &user, &e.current_contract_address(), cost);
        p.cash += cost;
        p.locked += o.payout();
        p.fees += cost;
        p.save(&e);
        let id = Self::count(e.clone(), user.clone());
        let premiums = Key::Premiums(o.asset.clone(), o.expiry);
        write(
            &e,
            &premiums,
            &(read::<i128>(&e, &premiums).unwrap_or(0) + cost),
        );
        let index = Self::ticket_count(e.clone());
        write(
            &e,
            &Key::Ticket(index),
            &Ticket {
                user: user.clone(),
                id,
                asset: o.asset.clone(),
                expiry: o.expiry,
            },
        );
        write(&e, &Key::Tickets, &(index + 1));
        Bought {
            cost,
            units: o.units,
            strike: o.strike,
            upper: o.upper,
            side: o.side.clone(),
            user: user.clone(),
            id,
            asset: o.asset.clone(),
            expiry: o.expiry,
        }
        .publish(&e);
        write(&e, &Key::Count(user.clone()), &(id + 1));
        write(
            &e,
            &Key::Trade(user, id),
            &Position {
                order: o,
                cost,
                resolved: false,
                paid: false,
            },
        );
        id
    }
    // Read-only diagnostics use exactly the same feeds and tick selection
    // as settlement, including RedStone timestamp and signer validation.
    pub fn settlement_prices(e: Env, asset: Symbol, expiry: u64) -> (i128, Option<i128>) {
        let cfg = config(&e);
        let price = oracle::exact(&e, &cfg.feed, asset.clone(), expiry);
        let secondary = if let Some(red) = cfg.redstone {
            Some(redstone::reference(&e, &red, &asset, expiry))
        } else {
            cfg.backup
                .map(|b| oracle::exact(&e, &b, asset.clone(), expiry))
        };
        (price, secondary)
    }
    pub fn settle(e: Env, asset: Symbol, expiry: u64) -> i128 {
        let key = Key::Market(asset.clone(), expiry);
        let now = e.ledger().timestamp();
        assert!(
            now >= expiry && now - expiry < SETTLEMENT_WINDOW,
            "outside settlement window"
        );
        assert!(read::<i128>(&e, &key) == Some(0));
        let (price, secondary) = Self::settlement_prices(e.clone(), asset.clone(), expiry);
        if let Some(other) = secondary {
            assert!((price - other).abs() * 100 <= price, "oracle disagreement");
        }
        write(&e, &key, &price);
        Settled {
            asset,
            expiry,
            price,
        }
        .publish(&e);
        price
    }
    pub fn voided(e: Env, asset: Symbol, expiry: u64) -> bool {
        read(&e, &Key::Voided(asset, expiry)).unwrap_or(false)
    }
    // No oracle calls or iteration. The total at strike zero includes every
    // order once, including ranges, and no position can resolve before settle.
    pub fn void_market(e: Env, asset: Symbol, expiry: u64) {
        let now = e.ledger().timestamp();
        assert!(
            now >= expiry && now - expiry >= SETTLEMENT_WINDOW,
            "settlement still possible"
        );
        assert!(
            Self::price(e.clone(), asset.clone(), expiry) == Some(0),
            "missing or settled"
        );
        assert!(
            !Self::voided(e.clone(), asset.clone(), expiry),
            "already voided"
        );
        let payouts = read::<i128>(&e, &Key::Exposure(asset.clone(), expiry, 0)).unwrap_or(0);
        let premiums = read::<i128>(&e, &Key::Premiums(asset.clone(), expiry)).unwrap_or(0);
        assert!((payouts == 0) == (premiums == 0) && premiums <= payouts);
        let released = payouts - premiums;
        let mut p = Self::pool(e.clone());
        p.locked -= released;
        p.owed += premiums;
        p.fees -= premiums;
        p.save(&e);
        write(&e, &Key::Voided(asset.clone(), expiry), &true);
        Voided {
            asset,
            expiry,
            premiums,
            released,
        }
        .publish(&e);
    }
    // Any caller may sponsor this action. Only the recorded owner is paid.
    pub fn refund(e: Env, user: Address, id: u32) -> i128 {
        let key = Key::Trade(user.clone(), id);
        let mut pos = Self::position(e.clone(), user.clone(), id);
        assert!(!pos.paid && !pos.resolved, "already finalized");
        let o = &pos.order;
        if !Self::voided(e.clone(), o.asset.clone(), o.expiry) {
            Self::void_market(e.clone(), o.asset.clone(), o.expiry);
        }
        let amount = pos.cost;
        let mut p = Self::pool(e.clone());
        p.owed -= amount;
        p.locked -= amount;
        p.cash -= amount;
        p.save(&e);
        pos.resolved = true;
        pos.paid = true;
        write(&e, &key, &pos);
        transfer(&e, &e.current_contract_address(), &user, amount);
        Refunded { user, id, amount }.publish(&e);
        amount
    }
    pub fn resolve(e: Env, user: Address, id: u32) -> bool {
        let mut pos = Self::position(e.clone(), user.clone(), id);
        let price = read::<i128>(&e, &market(&pos.order)).unwrap();
        assert!(price > 0);
        let won = pos.order.wins(price);
        if !pos.resolved {
            let mut p = Self::pool(e.clone());
            if won {
                p.owed += pos.order.payout()
            } else {
                p.locked -= pos.order.payout()
            }
            pos.resolved = true;
            p.save(&e);
            write(&e, &Key::Trade(user, id), &pos)
        }
        won
    }
    pub fn redeem(e: Env, user: Address, id: u32) {
        assert!(Self::resolve(e.clone(), user.clone(), id));
        let mut pos = Self::position(e.clone(), user.clone(), id);
        assert!(!pos.paid);
        let mut p = Self::pool(e.clone());
        let amount = pos.order.payout();
        p.cash -= amount;
        p.locked -= amount;
        p.owed -= amount;
        pos.paid = true;
        p.save(&e);
        write(&e, &Key::Trade(user.clone(), id), &pos);
        transfer(&e, &e.current_contract_address(), &user, amount);
        Redeemed { user, id }.publish(&e)
    }
}
#[cfg(test)]
mod tests;

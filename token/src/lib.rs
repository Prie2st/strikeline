#![no_std]
//! Minimal seven-decimal demo asset. No approvals or delegated transfers.
use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env, String};
#[contract]
pub struct DemoUsdc;
fn set(e: &Env, owner: &Address, amount: i128) {
    assert!(amount >= 0);
    let db = e.storage().persistent();
    db.set(owner, &amount);
    db.extend_ttl(owner, 100000, 3000000);
    e.storage().instance().extend_ttl(100000, 3000000);
}
#[contractimpl]
impl DemoUsdc {
    pub fn __constructor(e: Env, admin: Address) {
        e.storage().instance().set(&symbol_short!("admin"), &admin);
    }
    pub fn decimals() -> u32 {
        7
    }
    pub fn name(e: Env) -> String {
        String::from_str(&e, "Strikeline Demo USDC")
    }
    pub fn symbol(e: Env) -> String {
        String::from_str(&e, "dUSDC")
    }
    pub fn balance(e: Env, id: Address) -> i128 {
        e.storage().persistent().get(&id).unwrap_or(0)
    }
    pub fn mint(e: Env, to: Address, amount: i128) {
        let admin: Address = e.storage().instance().get(&symbol_short!("admin")).unwrap();
        admin.require_auth();
        assert!(amount > 0);
        set(&e, &to, Self::balance(e.clone(), to.clone()) + amount)
    }
    pub fn transfer(e: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        assert!(amount >= 0);
        set(&e, &from, Self::balance(e.clone(), from.clone()) - amount);
        set(&e, &to, Self::balance(e.clone(), to.clone()) + amount)
    }
}
#[test]
fn balances() {
    use soroban_sdk::testutils::Address as _;
    let e = Env::default();
    let a = Address::generate(&e);
    let b = Address::generate(&e);
    let id = e.register(DemoUsdc, (a.clone(),));
    let c = DemoUsdcClient::new(&e, &id);
    assert!(c.try_mint(&a, &50).is_err());
    e.mock_all_auths();
    c.mint(&a, &50);
    c.transfer(&a, &b, &30);
    assert!(c.try_transfer(&a, &b, &21).is_err());
    assert_eq!(c.balance(&a), 20);
    assert_eq!(c.balance(&b), 30)
}

use super::*;
#[contractimpl]
impl Strikeline {
    pub fn pool(e: Env) -> Pool {
        read(&e, &Key::Pool).unwrap()
    }
    pub fn balance(e: Env, user: Address) -> i128 {
        read(&e, &Key::Balance(user)).unwrap_or(0)
    }
    pub fn deposit(e: Env, user: Address, amount: i128) -> i128 {
        user.require_auth();
        assert!(amount >= USD);
        let mut p = Self::pool(e.clone());
        let minted = if p.shares == 0 {
            amount
        } else {
            amount * p.shares / (p.cash - p.owed)
        };
        assert!(minted > 0);
        transfer(&e, &user, &e.current_contract_address(), amount);
        let balance = Self::balance(e.clone(), user.clone());
        p.cash += amount;
        p.shares += minted;
        write(&e, &Key::Balance(user), &(balance + minted));
        write(&e, &Key::Pool, &p);
        minted
    }
    pub fn withdraw(e: Env, user: Address, shares: i128) -> i128 {
        user.require_auth();
        let balance = Self::balance(e.clone(), user.clone());
        assert!(shares > 0 && shares <= balance);
        let mut p = Self::pool(e.clone());
        let amount = shares * (p.cash - p.owed) / p.shares;
        assert!(amount > 0 && amount <= p.cash - p.locked, "locked");
        p.cash -= amount;
        p.shares -= shares;
        write(&e, &Key::Balance(user.clone()), &(balance - shares));
        write(&e, &Key::Pool, &p);
        transfer(&e, &e.current_contract_address(), &user, amount);
        amount
    }
}

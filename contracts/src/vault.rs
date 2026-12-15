use super::*;
impl Pool {
    // Fixed claims are fully funded and excluded from both sides. Integer
    // division rounds the 50% ceiling down to a token base unit.
    pub(super) fn within_cap(&self, additional: i128) -> bool {
        additional <= (self.cash - self.owed) / 2 - (self.locked - self.owed)
    }

    pub(super) fn save(&self, e: &Env) {
        assert!(
            self.fees >= 0
                && self.owed >= 0
                && self.owed <= self.locked
                && self.locked <= self.cash
        );
        assert!(self.within_cap(0), "global exposure cap");
        assert!(self.shares >= 0 && (self.shares == 0) == (self.cash == self.owed));
        write(e, &Key::Pool, self)
    }
}
#[contractimpl]
impl Strikeline {
    pub fn pool(e: Env) -> Pool {
        read(&e, &Key::Pool).unwrap()
    }
    pub fn balance(e: Env, user: Address) -> i128 {
        read(&e, &Key::Balance(user)).unwrap_or(0)
    }
    pub fn name(e: Env) -> soroban_sdk::String {
        soroban_sdk::String::from_str(&e, "Strikeline Vault Share")
    }
    pub fn symbol(e: Env) -> soroban_sdk::String {
        soroban_sdk::String::from_str(&e, "sUSDC")
    }
    pub fn decimals() -> u32 {
        7
    }
    pub fn transfer(e: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let balance = Self::balance(e.clone(), from.clone());
        assert!(amount > 0 && amount <= balance);
        write(&e, &Key::Balance(from), &(balance - amount));
        let received = Self::balance(e.clone(), to.clone()) + amount;
        write(&e, &Key::Balance(to), &received);
    }
    pub fn deposit(e: Env, user: Address, amount: i128, min_shares: i128) -> i128 {
        user.require_auth();
        assert!(amount >= USD);
        let mut p = Self::pool(e.clone());
        let minted = if p.shares == 0 {
            amount
        } else {
            amount * p.shares / (p.cash - p.owed)
        };
        assert!(min_shares > 0 && minted >= min_shares, "minimum shares");
        transfer(&e, &user, &e.current_contract_address(), amount);
        let balance = Self::balance(e.clone(), user.clone());
        p.cash += amount;
        p.shares += minted;
        write(&e, &Key::Balance(user), &(balance + minted));
        p.save(&e);
        minted
    }
    pub fn withdraw(e: Env, user: Address, shares: i128, min_amount: i128) -> i128 {
        user.require_auth();
        let balance = Self::balance(e.clone(), user.clone());
        assert!(shares > 0 && shares <= balance);
        let mut p = Self::pool(e.clone());
        // Only the free portion is guaranteed to survive all pending outcomes.
        // Never leave a potential reserve release with no shareholders.
        assert!(
            shares < p.shares || p.locked == p.owed,
            "last exit while pending"
        );
        let amount = shares * (p.cash - p.locked) / p.shares;
        assert!(min_amount > 0 && amount >= min_amount, "minimum withdrawal");
        p.cash -= amount;
        p.shares -= shares;
        write(&e, &Key::Balance(user.clone()), &(balance - shares));
        p.save(&e);
        transfer(&e, &e.current_contract_address(), &user, amount);
        amount
    }
}

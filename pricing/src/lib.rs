#![no_std]
//! Prices share an arbitrary input scale. Probabilities and annual volatility use Q.
pub const Q: i128 = 1_000_000_000_000_000;
const YEAR: i128 = 365 * 86400;
const LN2: i128 = 693147180559945;
fn mul(a: i128, b: i128) -> i128 {
    a * b / Q
}

fn sqrt(n: i128) -> i128 {
    if n == 0 {
        return 0;
    }
    let mut x = 1i128 << ((128 - n.leading_zeros()).div_ceil(2));
    loop {
        let y = (x + n / x) / 2;
        if y >= x {
            return x;
        }
        x = y
    }
}

// Reduce ratio to [1,2), then ln(x)=2 atanh((x-1)/(x+1)).
fn log_ratio(mut s: i128, mut k: i128) -> i128 {
    assert!(s > 0 && k > 0 && s <= 10i128.pow(23) && k <= 10i128.pow(23));
    let mut shift = 0;
    while s < k {
        s *= 2;
        shift -= LN2
    }
    while s >= 2 * k {
        k *= 2;
        shift += LN2
    }
    let z = (s - k) * Q / (s + k);
    let mut term = z;
    let mut sum = z;
    for i in 1..16 {
        term = mul(term, mul(z, z));
        sum += term / (2 * i + 1)
    }
    shift + 2 * sum
}

// exp(-x) for 0 <= x <= 32.
fn decay(x: i128) -> i128 {
    let mut v = Q;
    for i in (1..=16).rev() {
        v = Q - mul(v, x % LN2) / i
    }
    v >> (x / LN2)
}

pub fn normal(x: i128) -> i128 {
    if x == 0 {
        return Q / 2;
    }
    if x <= -8 * Q {
        return 0;
    }
    if x >= 8 * Q {
        return Q;
    }
    // Abramowitz & Stegun 7.1.26, evaluated at |x|/sqrt(2).
    let a = mul(x.abs(), 707106781186548);
    let t = Q * Q / (Q + mul(327591100000000, a));
    let mut p = 0;
    for c in [
        1061405429000000,
        -1453152027000000,
        1421413741000000,
        -284496736000000,
        254829592000000,
    ] {
        p = mul(p + c, t);
    }
    let tail = mul(p, decay(mul(a, a))) / 2;
    if x < 0 {
        tail
    } else {
        Q - tail
    }
}

/// Strictly above. A tie pays Below.
pub fn above(s: i128, k: i128, sigma: i128, seconds: u64) -> i128 {
    assert!((0..=20 * Q).contains(&sigma) && seconds <= YEAR as u64);
    if seconds == 0 || sigma == 0 {
        return if s > k { Q } else { 0 };
    }
    let width = mul(sigma, sqrt(seconds as i128 * Q * Q / YEAR));
    assert!(width > 0);
    normal(log_ratio(s, k) * Q / width - width / 2)
}

/// Annualized root mean squared 5-minute log return, capped at 2000%.
pub fn volatility(samples: &[i128], floor: i128) -> i128 {
    assert!(samples.len() >= 2 && samples.len() <= 24 && floor > 0 && floor <= 20 * Q);
    let mut sum = 0;
    for pair in samples.windows(2) {
        let r = log_ratio(pair[0], pair[1]);
        sum += mul(r, r)
    }
    let variance = (sum / (samples.len() as i128 - 1) * (YEAR / 300)).min(400 * Q);
    sqrt(variance * Q).max(floor)
}

pub fn premium(fair: i128) -> i128 {
    (fair + Q / 40).clamp(Q / 100, 99 * Q / 100)
}

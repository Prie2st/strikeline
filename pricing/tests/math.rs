use pricing::*;
#[test]
fn reference() {
    for row in include_str!("reference.csv").lines() {
        let nums: Vec<i128> = row.split(',').map(|n| n.parse().unwrap()).collect();
        let result = match nums.as_slice() {
            &[x, _] => normal(x),
            &[s, k, v, t, _] => above(s, k, v, t as u64),
            _ => panic!(),
        };
        assert!(
            (result - nums.last().unwrap()).abs() <= Q / 10_000_000,
            "{row}: {result}"
        );
    }
}
#[test]
fn limits() {
    assert_eq!(above(1, 1, Q, 0), 0);
    assert_eq!(above(2, 1, 0, 900), Q);
    assert_eq!(volatility(&[100, 100, 100], Q), Q);
    assert_eq!(volatility(&[1, 100], Q), 20 * Q);
    assert!((volatility(&[1000, 1001], Q / 10) - 324060000000000).abs() < Q / 10000);
    assert_eq!(premium(Q), 99 * Q / 100);
    assert_eq!(premium(0), Q / 40);
    for i in 1..800 {
        assert_eq!(normal(i * Q / 100) + normal(-i * Q / 100), Q)
    }
}

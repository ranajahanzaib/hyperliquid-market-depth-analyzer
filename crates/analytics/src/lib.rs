use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Level {
    pub price: Decimal,
    pub size: Decimal,
    pub orders: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Book {
    pub bids: Vec<Level>,
    pub asks: Vec<Level>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Metrics {
    pub midpoint: Option<Decimal>,
    pub spread: Option<Decimal>,
    pub spread_bps: Option<Decimal>,
    pub bid_notional: Decimal,
    pub ask_notional: Decimal,
    pub imbalance: Option<Decimal>,
    pub microprice: Option<Decimal>,
    pub bid_levels_observed: usize,
    pub ask_levels_observed: usize,
    pub crossed: bool,
    pub bid_quantity: Decimal,
    pub ask_quantity: Decimal,
    pub combined_notional: Decimal,
    pub average_order_size: Option<Decimal>,
    pub outermost_bid_distance_bps: Option<Decimal>,
    pub outermost_ask_distance_bps: Option<Decimal>,
    pub microprice_minus_midpoint: Option<Decimal>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DepthBand {
    pub bps: Decimal,
    pub bid_quantity: Decimal,
    pub ask_quantity: Decimal,
    pub bid_notional: Decimal,
    pub ask_notional: Decimal,
    pub bid_boundary_beyond_observed: bool,
    pub ask_boundary_beyond_observed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SideConcentration {
    pub levels_observed: usize,
    pub total_notional: Decimal,
    pub largest_level_share: Option<Decimal>,
    pub top_three_share: Option<Decimal>,
    pub top_five_share: Option<Decimal>,
    pub hhi: Option<Decimal>,
    pub notional_weighted_distance_bps: Option<Decimal>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Concentration {
    pub midpoint: Option<Decimal>,
    pub bids: SideConcentration,
    pub asks: SideConcentration,
    pub scope: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Simulation {
    pub side: String,
    pub requested: Decimal,
    pub filled: Decimal,
    pub remaining: Decimal,
    pub executed_notional: Decimal,
    pub average_price: Option<Decimal>,
    pub slippage_bps_mid: Option<Decimal>,
    pub fill_pct: Decimal,
    pub levels_consumed: usize,
    pub partial: bool,
    pub best_executable_price: Option<Decimal>,
    pub worst_consumed_price: Option<Decimal>,
    pub slippage_bps_best: Option<Decimal>,
    pub terminal_displacement_bps: Option<Decimal>,
}

#[derive(Clone, Debug)]
pub enum BookError {
    InvalidLevel,
    CrossedBook,
}

impl Book {
    pub fn validate(&self) -> Result<(), BookError> {
        if self
            .bids
            .iter()
            .chain(&self.asks)
            .any(|l| l.price <= Decimal::ZERO || l.size < Decimal::ZERO)
        {
            return Err(BookError::InvalidLevel);
        }
        if self.bids.windows(2).any(|w| w[0].price < w[1].price)
            || self.asks.windows(2).any(|w| w[0].price > w[1].price)
        {
            return Err(BookError::InvalidLevel);
        }
        if let (Some(b), Some(a)) = (self.bids.first(), self.asks.first())
            && b.price > a.price
        {
            return Err(BookError::CrossedBook);
        }
        Ok(())
    }

    pub fn metrics(&self) -> Metrics {
        let bid = self.bids.first();
        let ask = self.asks.first();
        let midpoint = match (bid, ask) {
            (Some(b), Some(a)) => Some((b.price + a.price) / Decimal::TWO),
            _ => None,
        };
        let spread = match (bid, ask) {
            (Some(b), Some(a)) => Some(a.price - b.price),
            _ => None,
        };
        let spread_bps = match (spread, midpoint) {
            (Some(s), Some(m)) if m > Decimal::ZERO => Some(s * Decimal::from(10_000) / m),
            _ => None,
        };
        let bid_notional: Decimal = self.bids.iter().map(|l| l.price * l.size).sum();
        let ask_notional: Decimal = self.asks.iter().map(|l| l.price * l.size).sum();
        let denom: Decimal = bid_notional + ask_notional;
        let imbalance = if denom.is_zero() {
            None
        } else {
            Some((bid_notional - ask_notional) / denom)
        };
        let microprice = match (bid, ask) {
            (Some(b), Some(a)) if b.size + a.size > Decimal::ZERO => {
                Some((a.price * b.size + b.price * a.size) / (b.size + a.size))
            }
            _ => None,
        };
        let bid_quantity: Decimal = self.bids.iter().map(|l| l.size).sum();
        let ask_quantity: Decimal = self.asks.iter().map(|l| l.size).sum();
        let order_count: u64 = self
            .bids
            .iter()
            .chain(&self.asks)
            .map(|l| u64::from(l.orders))
            .sum();
        let average_order_size =
            (order_count > 0).then(|| (bid_quantity + ask_quantity) / Decimal::from(order_count));
        let outermost_bid_distance_bps = match (bid, self.bids.last(), midpoint) {
            (Some(_), Some(last), Some(mid)) if mid > Decimal::ZERO => {
                Some((mid - last.price) * Decimal::from(10_000) / mid)
            }
            _ => None,
        };
        let outermost_ask_distance_bps = match (ask, self.asks.last(), midpoint) {
            (Some(_), Some(last), Some(mid)) if mid > Decimal::ZERO => {
                Some((last.price - mid) * Decimal::from(10_000) / mid)
            }
            _ => None,
        };
        Metrics {
            midpoint,
            spread,
            spread_bps,
            bid_notional,
            ask_notional,
            imbalance,
            microprice,
            bid_levels_observed: self.bids.len(),
            ask_levels_observed: self.asks.len(),
            crossed: matches!((bid,ask),(Some(b),Some(a)) if b.price > a.price),
            bid_quantity,
            ask_quantity,
            combined_notional: bid_notional + ask_notional,
            average_order_size,
            outermost_bid_distance_bps,
            outermost_ask_distance_bps,
            microprice_minus_midpoint: microprice.zip(midpoint).map(|(m, mid)| m - mid),
        }
    }

    pub fn imbalance_by_levels(&self, levels: usize, notional: bool) -> Option<Decimal> {
        let value = |side: &[Level]| {
            side.iter()
                .take(levels)
                .map(|l| if notional { l.price * l.size } else { l.size })
                .sum::<Decimal>()
        };
        let bid = value(&self.bids);
        let ask = value(&self.asks);
        let total = bid + ask;
        (total > Decimal::ZERO).then(|| (bid - ask) / total)
    }

    pub fn depth_band(&self, bps: Decimal) -> Option<DepthBand> {
        if bps < Decimal::ZERO {
            return None;
        }
        let mid = self.metrics().midpoint?;
        let factor = bps / Decimal::from(10_000);
        let bid_floor = mid * (Decimal::ONE - factor);
        let ask_ceiling = mid * (Decimal::ONE + factor);
        let bids: Vec<&Level> = self.bids.iter().filter(|l| l.price >= bid_floor).collect();
        let asks: Vec<&Level> = self
            .asks
            .iter()
            .filter(|l| l.price <= ask_ceiling)
            .collect();
        Some(DepthBand {
            bps,
            bid_quantity: bids.iter().map(|l| l.size).sum(),
            ask_quantity: asks.iter().map(|l| l.size).sum(),
            bid_notional: bids.iter().map(|l| l.price * l.size).sum(),
            ask_notional: asks.iter().map(|l| l.price * l.size).sum(),
            bid_boundary_beyond_observed: self.bids.last().is_none_or(|l| l.price > bid_floor),
            ask_boundary_beyond_observed: self.asks.last().is_none_or(|l| l.price < ask_ceiling),
        })
    }

    pub fn concentration(&self) -> Concentration {
        let midpoint = self.metrics().midpoint;
        let side = |levels: &[Level]| {
            let notionals: Vec<Decimal> = levels.iter().map(|l| l.price * l.size).collect();
            let total: Decimal = notionals.iter().sum();
            let share = |n: usize| {
                (total > Decimal::ZERO).then(|| notionals.iter().take(n).sum::<Decimal>() / total)
            };
            let hhi = (total > Decimal::ZERO).then(|| {
                notionals
                    .iter()
                    .map(|n| {
                        let s = *n / total;
                        s * s
                    })
                    .sum()
            });
            let weighted_distance = midpoint.and_then(|mid| {
                (total > Decimal::ZERO && mid > Decimal::ZERO).then(|| {
                    levels
                        .iter()
                        .zip(&notionals)
                        .map(|(l, n)| ((l.price - mid).abs() * Decimal::from(10_000) / mid) * *n)
                        .sum::<Decimal>()
                        / total
                })
            });
            SideConcentration {
                levels_observed: levels.len(),
                total_notional: total,
                largest_level_share: share(1),
                top_three_share: share(3),
                top_five_share: share(5),
                hhi,
                notional_weighted_distance_bps: weighted_distance,
            }
        };
        Concentration {
            midpoint,
            bids: side(&self.bids),
            asks: side(&self.asks),
            scope: "Recorded top-20 levels per side in this snapshot".into(),
        }
    }

    pub fn simulate(
        &self,
        side: &str,
        requested: Decimal,
        quote_notional: bool,
    ) -> Option<Simulation> {
        if requested <= Decimal::ZERO || !["buy", "sell"].contains(&side) {
            return None;
        }
        let mid = self.metrics().midpoint?;
        let levels = if side == "buy" {
            &self.asks
        } else {
            &self.bids
        };
        let mut remaining = requested;
        let mut filled = Decimal::ZERO;
        let mut notional = Decimal::ZERO;
        let mut count = 0;
        let mut best_executable_price = None;
        let mut worst_consumed_price = None;
        for level in levels {
            if remaining <= Decimal::ZERO {
                break;
            }
            let available = if quote_notional {
                level.size.min(remaining / level.price)
            } else {
                level.size.min(remaining)
            };
            if available <= Decimal::ZERO {
                continue;
            }
            best_executable_price.get_or_insert(level.price);
            worst_consumed_price = Some(level.price);
            let cost = available * level.price;
            filled += available;
            notional += cost;
            remaining -= if quote_notional { cost } else { available };
            count += 1;
        }
        let avg = if filled > Decimal::ZERO {
            Some(notional / filled)
        } else {
            None
        };
        let slippage = avg.map(|p| {
            if side == "buy" {
                (p - mid) * Decimal::from(10_000) / mid
            } else {
                (mid - p) * Decimal::from(10_000) / mid
            }
        });
        let slippage_bps_best = match (avg, best_executable_price) {
            (Some(avg), Some(best)) if best > Decimal::ZERO => Some(if side == "buy" {
                (avg - best) * Decimal::from(10_000) / best
            } else {
                (best - avg) * Decimal::from(10_000) / best
            }),
            _ => None,
        };
        let terminal_displacement_bps = match (worst_consumed_price, mid) {
            (Some(last), mid) if mid > Decimal::ZERO => Some(if side == "buy" {
                (last - mid) * Decimal::from(10_000) / mid
            } else {
                (mid - last) * Decimal::from(10_000) / mid
            }),
            _ => None,
        };
        let requested_base = requested;
        Some(Simulation {
            side: side.into(),
            requested: requested_base,
            filled,
            remaining: remaining.max(Decimal::ZERO),
            executed_notional: notional,
            average_price: avg,
            slippage_bps_mid: slippage,
            fill_pct: if quote_notional {
                if requested.is_zero() {
                    Decimal::ZERO
                } else {
                    (requested - remaining) * Decimal::from(100) / requested
                }
            } else {
                requested.min(filled) * Decimal::from(100) / requested
            },
            levels_consumed: count,
            partial: remaining > Decimal::ZERO,
            best_executable_price,
            worst_consumed_price,
            slippage_bps_best,
            terminal_displacement_bps,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn d(s: &str) -> Decimal {
        s.parse().unwrap()
    }
    fn book() -> Book {
        Book {
            bids: vec![
                Level {
                    price: d("99"),
                    size: d("2"),
                    orders: 1,
                },
                Level {
                    price: d("98"),
                    size: d("3"),
                    orders: 2,
                },
            ],
            asks: vec![
                Level {
                    price: d("101"),
                    size: d("1"),
                    orders: 1,
                },
                Level {
                    price: d("102"),
                    size: d("4"),
                    orders: 3,
                },
            ],
        }
    }
    #[test]
    fn spread_and_imbalance_are_observed_depth_metrics() {
        let m = book().metrics();
        assert_eq!(m.midpoint, Some(d("100")));
        assert_eq!(m.spread_bps, Some(d("200")));
        assert!(m.imbalance.unwrap() < Decimal::ZERO);
    }
    #[test]
    fn buy_walks_asks_and_marks_partial_fill() {
        let s = book().simulate("buy", d("6"), false).unwrap();
        assert_eq!(s.filled, d("5"));
        assert!(s.partial);
        assert_eq!(s.levels_consumed, 2);
        assert!(s.average_price.unwrap() > d("101"));
    }
    #[test]
    fn quote_size_consumes_quote_units() {
        let s = book().simulate("buy", d("101"), true).unwrap();
        assert_eq!(s.filled, d("1"));
        assert_eq!(s.executed_notional, d("101"));
        assert_eq!(s.remaining, Decimal::ZERO);
    }
    #[test]
    fn sell_walks_bids_from_best_to_worse_price() {
        let s = book().simulate("sell", d("4"), false).unwrap();
        assert_eq!(s.filled, d("4"));
        assert_eq!(s.executed_notional, d("394"));
        assert_eq!(s.levels_consumed, 2);
        assert!(s.average_price.unwrap() <= d("99"));
    }
    #[test]
    fn exact_base_depth_exhaustion_is_a_full_fill() {
        let s = book().simulate("buy", d("5"), false).unwrap();
        assert_eq!(s.filled, d("5"));
        assert_eq!(s.remaining, Decimal::ZERO);
        assert!(!s.partial);
        assert_eq!(s.fill_pct, d("100"));
    }
    #[test]
    fn simulation_rejects_zero_size_and_unknown_sides() {
        assert!(book().simulate("buy", Decimal::ZERO, false).is_none());
        assert!(book().simulate("hold", d("1"), false).is_none());
    }
    #[test]
    fn one_sided_book_has_no_midpoint_or_spread() {
        let b = Book {
            bids: vec![book().bids[0].clone()],
            asks: vec![],
        };
        let m = b.metrics();
        assert_eq!(m.midpoint, None);
        assert_eq!(m.spread, None);
        assert_eq!(m.spread_bps, None);
    }
    #[test]
    fn zero_observed_notional_has_no_imbalance() {
        let b = Book {
            bids: vec![Level {
                price: d("99"),
                size: Decimal::ZERO,
                orders: 0,
            }],
            asks: vec![Level {
                price: d("101"),
                size: Decimal::ZERO,
                orders: 0,
            }],
        };
        assert_eq!(b.metrics().imbalance, None);
    }
    #[test]
    fn crossed_books_are_rejected() {
        let mut b = book();
        b.bids[0].price = d("102");
        assert!(matches!(b.validate(), Err(BookError::CrossedBook)));
    }

    #[test]
    fn depth_band_and_boundary_flags_use_midpoint_basis_points() {
        let band = book().depth_band(d("200")).unwrap();
        assert_eq!(band.bid_quantity, d("5"));
        assert_eq!(band.ask_quantity, d("5"));
        assert!(!band.bid_boundary_beyond_observed);
        assert!(!band.ask_boundary_beyond_observed);
        let wide_band = book().depth_band(d("400")).unwrap();
        assert!(wide_band.bid_boundary_beyond_observed);
        assert!(wide_band.ask_boundary_beyond_observed);
    }

    #[test]
    fn concentration_is_bounded_and_uses_observed_notional() {
        let result = book().concentration();
        assert_eq!(result.bids.levels_observed, 2);
        assert!(result.bids.hhi.unwrap() <= Decimal::ONE);
        assert!(result.bids.hhi.unwrap() > Decimal::ZERO);
        assert!(result.bids.top_three_share.unwrap() <= Decimal::ONE);
        assert!(result.bids.notional_weighted_distance_bps.unwrap() >= Decimal::ZERO);
    }

    #[test]
    fn level_scope_imbalance_uses_quantity_or_notional_as_requested() {
        let b = book();
        assert_eq!(b.imbalance_by_levels(1, false), Some(d("1") / d("3")));
        assert_eq!(b.imbalance_by_levels(1, true), Some(d("97") / d("299")));
        assert_eq!(b.imbalance_by_levels(0, false), None);
    }

    #[test]
    fn execution_invariants_hold_across_requested_sizes() {
        let b = book();
        for side in ["buy", "sell"] {
            for size in 1..=100 {
                let requested = Decimal::from(size) / Decimal::from(10);
                let simulation = b.simulate(side, requested, false).unwrap();
                assert!(simulation.filled <= requested);
                assert!(simulation.remaining >= Decimal::ZERO);
                assert!(simulation.executed_notional >= Decimal::ZERO);
                if let Some(average) = simulation.average_price {
                    let (min, max) = if side == "buy" {
                        (d("101"), d("102"))
                    } else {
                        (d("98"), d("99"))
                    };
                    assert!(average >= min && average <= max);
                }
            }
        }
    }
}

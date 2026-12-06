# Methodology — Token Radar (radar-range-2)

## Question

For each protocol in the sealed snapshot that records no token, what would a
token be worth **if** the protocol's record stayed as it is — and what should
a reader do to farm it before or after it issues one? This entry does not
predict whether or when a token is issued.

## Input

One sealed snapshot: 758 protocols at or above $5,000,000 TVL (DefiLlama,
fetched 2026-11-14), each with ten fields (slug, name, category, chains,
tvl_usd, change_7d, mcap_usd, listed_at, gecko_id, symbol). The watchlist is
the 40 protocols at or above $50,000,000 TVL that record no token and are
not wrapped, staked, or bridged products. The snapshot carries no ranking,
no implied value, no farm plan, and no airdrop flag; deriving them is the
entry's work.

## Layer 1 — No-token evidence

A protocol is pre-token when the snapshot records no token for it at all:
`mcap_usd`, `gecko_id`, and `symbol` are all null. Each board row carries
the evidence as a sentence: what is absent, as of which date, and how long
DefiLlama has tracked the protocol. "Records no token" is not "has no
token": a protocol may have a token its record does not carry.

A launch flag separates two cases. The board applies the house's watchlist
rule to every row, not just the watchlist:

- Ranked — pre-token, not an exchange, not a versioned pool, and not a
  wrapped, staked, or bridged product: the category is not Bridge, Canonical
  Bridge, Liquid Staking, Liquid Restaking, or Restaked BTC; the name carries
  no whole word `wrapped`, `staked`, or `staking` and does not begin with an
  exchange's name (Binance, Coinbase, Bybit, Kraken, Bitget, OKX, Bitfinex,
  Gemini); the name does not end in a version marker.
- Set aside — 144 pre-token protocols on this snapshot (91 wrapped products,
  11 versioned pools, 42 exchanges), named in the dashboard with examples
  (bybit, bitfinex, robinhood, wbtc, binance-staked-eth). Their token already
  trades, or they are a pool of another protocol: ranking them as launches
  would be the board's own error.

Rankable means pre-token and not set aside. The board ranks all 198
rankable protocols: the 40 watchlist rows plus 158 early rows below the
floor.

## Layer 2 — Valuation range (log-log comparables + leave-one-out)

**Comparables.** Every protocol in the snapshot that records a token with a
market cap above zero and a TVL above zero: 128 protocols.

**Regression.** Ordinary least squares of ln(market cap) on ln(TVL):

```
ln(mcap) = a + b · ln(TVL)
```

Fitted on this snapshot: a ≈ 6.96, b ≈ 0.52, R² ≈ 0.19, residual RMSE ≈
2.08 in log units. The fit is loose — the market prices TVL loosely — and
that looseness is the reason the board shows a range.

**Category factor.** For each category with at least 3 comparables: the
category's median market-cap-per-TVL divided by the global median, shrunk
halfway toward 1 in log space, clamped to [0.5, 2]. Fewer than 3
comparables: factor 1. The factor is shown on every row.

**Adjustments.**

```
base       = exp(a + b · ln(TVL)) · category_factor
growth     = (1 + clamp(change_7d, −50, +100) / 100) ^ 0.5
maturity   = 0.70 + 0.30 · min(age_days, 1095) / 1095   (unknown age: 365)
point      = max(1, round(base · growth · maturity))
```

**The band (leave-one-out).** Refit the regression leaving each comparable
out in turn, predict the one left out, and keep the absolute residual in
log units. q80 is the 80th percentile of those 128 absolute residuals.
The row's band is:

```
low / high = point / exp(q80)  ..  point · exp(q80)
```

The board is ranked by the point; the band is the honest part. On this
snapshot the band is roughly a factor of 7–8 either way — wide, because
the data says a point would be false precision.

**What the model does not use.** No protocol name is special-cased. No
hand-kept list, no outside price, no rumour. Only the snapshot's own
figures: TVL, seven-day growth, age, category, and the comparables'
market caps.

## Layer 3 — Farm feasibility and farm plans

**Score (0–100).** From observable fields only:

| Component | Weight | Scale |
| --- | --- | --- |
| Age | 30% | <90d: 30; <180d: 45; <365d: 60; <730d: 75; else 90; unknown: 50 |
| 7-day growth | 25% | ≤−20%: 20; <0: 40; <10%: 60; <50%: 80; else 70 |
| Chain count | 15% | 1 chain: 50; 2–3: 70; 4+: 85 |
| Size (TVL) | 15% | ≥$1B: 85; ≥$100M: 75; ≥$50M: 65; else 55 |
| Category actionability | 15% | lending/dex/yield/perp/derivative/curator: 85; bridge: 40; staking: 55; stable/RWA: 70; else 60 |

The score is a feasibility ranking for farming effort, not a promise of any
payout.

**Farm steps.** Six steps per protocol, generated from its own record:

1. A fresh wallet for this farm only (seed phrase offline).
2. The category's action (lend, add liquidity, bridge, stake, post margin,
   back an outcome, join a vault, mint/hold the stable or yield asset, buy
   cover — or a generic deposit), with the capital its TVL band asks for:
   ≥$1B → $250; ≥$100M → $150; ≥$10M → $100; else $50.
3. One real action a week (deposit, swap, borrow, vote).
4. Hold for at least the window its age asks for (<180d → 90 days;
   <365d → 60; else 30; unknown → 45).
5. Check the protocol's own rewards page; claim only through a link that
   page itself publishes; never pay to claim.
6. Log the wallet, dates, and transaction hashes.

Every step states a cost and a time. Steps are 20–600 characters each.

## What we do not know

| Unknown | Consequence | What this radar does |
| --- | --- | --- |
| Whether a protocol will ever issue a token | The whole thesis can be zero | Ranks value *if* it issues one; never predicts issuance |
| Whether a protocol already has a token its record misses | A ranked row could be a live token | States only what the record shows; flags wrapped/staked names |
| Whether a points/airdrop program exists | Farming without a program earns nothing | Scores feasibility from the record, not rumours |
| What an airdrop would actually pay | Value and payout differ | Shows a range from comparables, band visible |
| Future TVL and growth | The snapshot is one day (2026-11-14) | Uses only that day's figures |
| Chain and gas costs at farm time | Costs move with the market | Steps state approximate costs; the reader checks the live fee |

## Reproduction

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

Node 22.18+, standard library only. Two runs write the same bytes:
`board.json`, `data.js`, `dashboard/`, `screenshots/`, `dossier.json`.

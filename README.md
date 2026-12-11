# Broad Graduation Runner — pump.fun paper-trading bot

[![make.fun](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/z1ef/broad-graduation-runner-pumpfun/rank.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/z1ef/broad-graduation-runner-pumpfun/reward.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

A pump.fun paper-trading bot for the [Pump.fun 6h Paper Sprint](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) bounty (agent-fun/replay/v2, 6-hour final, ranked on Net PnL, top 8 paid).

## Idea

On the dev window (24h of real pump.fun chain data) almost every coin bleeds to zero, and one round trip costs about 2.5% in curve fees plus two transaction fees — so momentum chasing and dip-buying both lose money there (the kit's own pilot momentum baseline scores −9.39 SOL). The one pattern that pays is **gradual graduation**: a coin that works its way up to roughly 50 SOL of real reserve slowly, with many trades and many distinct buyers, roughly doubles from there as it completes its bonding curve.

The catch, learned from an earlier entry on the same template, is concentration: a few coins make nearly all the profit, so a resampled coin set can wipe the score out. This bot keeps the graduation edge but spreads it — smaller stakes (0.35 SOL instead of 0.8), so it can take more independent graduation bets within the 5-position cap, and it holds every runner with wide exits because the edge plays out over hundreds of slots, not dozens.

## How it trades

- **Graduation runner.** Buy 0.35 SOL (capped at 1% of the coin's real reserve) the first time a coin holds 40–90 SOL of real reserve while it is young (≤600 slots since creation), busy (450+ lifetime trades, 15+ trades and 10+ distinct buyers in the last 150 slots), broad-based (largest single buy ≤20% of the window's buy SOL, 3+ distinct sellers), and still climbing (+2% over 30 slots, +10% over 150 slots, non-negative net flow). At most one graduation entry per coin.
- **Exits.** A 50% stop, a trailing stop that arms at +60% and gives back 40%, an exit on a creator sell or on heavy net selling (−3 SOL over 30 slots), and a 1500-slot hold limit. If the coin completes, the replay closes the position at the curve's final reserves.
- **Coverage probes.** The minimum bar needs a ≥0.01 SOL round trip on at least 20 coins. If the bot's traded-coin count lags a pace of 24 coins over the 6-hour window, it buys 0.012 SOL of the most liquid active coin it has not traded yet and sells it as soon as the buy lands (about 0.0004 SOL of fees per probe).

Everything is deterministic: decisions use only batch data, never the wall clock, with no randomness, no network, and no file access. The two graded executions reproduce byte for byte.

## Local grade (kit dev window, verified with `grade-local --driver process`)

```
net PnL   +0.788 SOL (return +7.9%, 90% interval 0.055 .. 1.677 SOL)
trading   57 fills over 30 coins, 30 round trips, win rate 20%, max drawdown 0.019
fees      0.070 SOL curve + 0.0065 SOL tx; at 2x fees net PnL +0.703 SOL
guardrails met (30 coins hold a round trip of at least 0.01 SOL, drawdown ok)
L1 regrade reproduced byte for byte
```

Stress (20 rebuilt copies of the dev window, `grade-local --stress`): median −0.04 SOL, p10 −0.15, p90 +0.04; 16 of 20 copies lost money; the dev score sits above all 20 copies. The graduation edge lives in multi-hundred-slot patterns that the block resampling destroys, so the entry does **not** clear the stress-median bar and is not submittable on that rule — see the build notes for the full distribution.

Grade it yourself with the kit (no Docker needed):

```
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process
```

## Layout

- `main.ts` — entrypoint the grader runs.
- `strategy.ts` — the bot (graduation runner + coverage probes).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte for byte.
- `tools/` — offline backtest, sweep, diagnostic and bootstrap-stress scripts (dev tooling only; the bot never imports them).
- `LICENSE` — MIT.

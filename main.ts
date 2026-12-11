// Broad Graduation Runner: a pump.fun paper-trading bot for agent-fun/replay/v2.
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and the
// SDK shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte.
//
// Parameters are the tight graduation set measured on the kit's dev window:
// 0.35 SOL stakes on coins holding 40-90 SOL of real reserve while young,
// busy and broad-based (450+ lifetime trades, 10+ buyers / 3+ sellers in the
// last 150 slots), with wide exits. Verified locally with the kit CLI:
// dev net PnL +0.788 SOL (+7.9%), +0.703 SOL at 2x fees, 30 coins, win rate
// 20%, max drawdown 0.019, two executions reproduced byte for byte.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));

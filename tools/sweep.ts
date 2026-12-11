// Parameter sweep: evaluate a grid of param overrides on the dev window in
// one process (dataset loaded once). Prints one compact row per config.
//
//   node tools/sweep.ts <kit dir>
//
// Dev tooling only; the bot never imports it.

import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const kit = process.argv[2];
if (kit === undefined) {
  console.error('usage: node tools/sweep.ts <kit dir>');
  process.exit(2);
}
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const sol = (x: bigint) => Number(x) / 1e9;

// Tight baseline: the previous entry's filters with a smaller stake.
const TIGHT: Partial<Params> = {
  minReserveSol: 40, maxAgeSlots: 600, minLifetimeTrades: 450, minBuyers: 10,
  minSellers: 5, maxTopBuyShare: 0.2, minRiseLong: 0.1, minRiseShort: 0.02,
  stopLoss: 0.5, trailArm: 0.6, trailGiveback: 0.4, maxHoldSlots: 1500,
  reversalNetSol: -3,
};

const grid: [string, Partial<Params>][] = [
  ['tight-0.35', TIGHT],
  ['tight-0.5', { ...TIGHT, stakeSol: 0.5 }],
  ['tight-0.25', { ...TIGHT, stakeSol: 0.25 }],
  ['riseLong15', { ...TIGHT, minRiseLong: 0.15 }],
  ['riseLong20', { ...TIGHT, minRiseLong: 0.2 }],
  ['riseShort03', { ...TIGHT, minRiseShort: 0.03 }],
  ['buyers15', { ...TIGHT, minBuyers: 15 }],
  ['trades600', { ...TIGHT, minLifetimeTrades: 600 }],
  ['rqGrowth10', { ...TIGHT, minReserveGrowthLong: 0.1 }],
  ['rqGrowth20', { ...TIGHT, minReserveGrowthLong: 0.2 }],
  ['rqGrowth10+rise15', { ...TIGHT, minReserveGrowthLong: 0.1, minRiseLong: 0.15 }],
  ['stop40', { ...TIGHT, stopLoss: 0.4 }],
  ['trailArm40', { ...TIGHT, trailArm: 0.4, trailGiveback: 0.35 }],
  ['hold900', { ...TIGHT, maxHoldSlots: 900 }],
  ['hold600', { ...TIGHT, maxHoldSlots: 600 }],
  ['rqMin35tight', { ...TIGHT, minReserveSol: 35 }],
  ['rqMax70', { ...TIGHT, maxReserveSol: 70 }],
  ['age900', { ...TIGHT, maxAgeSlots: 900 }],
  ['topBuy015', { ...TIGHT, maxTopBuyShare: 0.15 }],
  ['sellers8', { ...TIGHT, minSellers: 8 }],
];

for (const [label, overrides] of grid) {
  const params = { ...DEFAULT_PARAMS, ...overrides };
  const r = simulate(ds, hello, createStrategy(params));
  const twoX = simulate(ds, hello, createStrategy(params), { feeMultiplier: 2n });
  const top3 = [...r.perMint.values()].sort((a, b) => Number(b - a)).slice(0, 3).reduce((s, v) => s + Number(v), 0) / 1e9;
  const net = sol(r.netPnl);
  console.log(
    `${label.padEnd(22)} net ${net.toFixed(4)}  2x ${sol(twoX.netPnl).toFixed(4)}  trips ${String(r.trips.length).padStart(3)}  wins ${String(r.trips.filter((t) => t.pnl > 0n).length).padStart(2)}  coins ${r.mints}  top3 ${top3.toFixed(3)} (${net > 0 ? ((top3 / net) * 100).toFixed(0) : 'n/a'}%)  dd ${r.maxDrawdown.toFixed(3)}`,
  );
}

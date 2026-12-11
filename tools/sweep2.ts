import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';
const kit = process.argv[2];
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const sol = (x: bigint) => Number(x) / 1e9;
const grid: [string, Partial<Params>][] = [
  ['base', {}],
  ['flow3', { minNetFlowLong: 3 }],
  ['flow5', { minNetFlowLong: 5 }],
  ['flow8', { minNetFlowLong: 8 }],
  ['flow5+norise', { minNetFlowLong: 5, minRiseLong: 0, minRiseShort: 0 }],
  ['flow3+norise', { minNetFlowLong: 3, minRiseLong: 0, minRiseShort: 0 }],
  ['flow8+norise', { minNetFlowLong: 8, minRiseLong: 0, minRiseShort: 0 }],
  ['norise', { minRiseLong: 0, minRiseShort: 0 }],
  ['flow5+stake05', { minNetFlowLong: 5, stakeSol: 0.5 }],
  ['flow5+buyers15', { minNetFlowLong: 5, minBuyers: 15 }],
];
for (const [label, overrides] of grid) {
  const params = { ...DEFAULT_PARAMS, ...overrides };
  const r = simulate(ds, hello, createStrategy(params));
  const twoX = simulate(ds, hello, createStrategy(params), { feeMultiplier: 2n });
  const top3 = [...r.perMint.values()].sort((a, b) => Number(b - a)).slice(0, 3).reduce((s, v) => s + Number(v), 0) / 1e9;
  const net = sol(r.netPnl);
  console.log(`${label.padEnd(18)} net ${net.toFixed(4)}  2x ${sol(twoX.netPnl).toFixed(4)}  trips ${String(r.trips.length).padStart(3)}  wins ${String(r.trips.filter((t) => t.pnl > 0n).length).padStart(2)}  coins ${r.mints}  top3 ${top3.toFixed(3)}  dd ${r.maxDrawdown.toFixed(3)}`);
}

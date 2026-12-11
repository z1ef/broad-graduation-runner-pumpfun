// Diagnose the graduation entries: for every round trip the strategy took on
// the dev window, print the entry-time features next to the outcome, so the
// winners can be told apart from the losers.
//
//   node tools/diag.ts <kit dir> [params json]
//
// Dev tooling only; the bot never imports it.

import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const kit = process.argv[2];
if (kit === undefined) {
  console.error('usage: node tools/diag.ts <kit dir> [params json]');
  process.exit(2);
}
const overrides = process.argv[3] !== undefined && process.argv[3].startsWith('{') ? (JSON.parse(process.argv[3]) as Partial<Params>) : {};
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const params = { ...DEFAULT_PARAMS, ...overrides };
const r = simulate(ds, hello, createStrategy(params));

const LAM = 1e9;
interface Ev { slot: number; event: string; mint: string; [k: string]: any }
const byMint = new Map<string, Ev[]>();
for (const e of ds.events as Ev[]) {
  const arr = byMint.get(e.mint);
  if (arr) arr.push(e);
  else byMint.set(e.mint, [e]);
}

const sol = (x: bigint) => Number(x) / 1e9;
console.log('mint(open slot) pnl | age rqEntry buyers sellers topBuy% trades150 rise150% rise30% lifeTrades | completed peakAfter%');
for (const trip of [...r.trips].sort((a, b) => Number(b.pnl - a.pnl))) {
  const evs = byMint.get(trip.mint) ?? [];
  const create = evs.find((e) => e.event === 'CreateEvent');
  const completed = evs.some((e) => e.event === 'CompleteEvent');
  const before = evs.filter((e) => e.event === 'TradeEvent' && e.slot <= trip.open);
  const entry = before[before.length - 1];
  const win = evs.filter((e) => e.event === 'TradeEvent' && e.slot > trip.open - 150 && e.slot <= trip.open);
  const win30 = evs.filter((e) => e.event === 'TradeEvent' && e.slot > trip.open - 30 && e.slot <= trip.open);
  const after = evs.filter((e) => e.event === 'TradeEvent' && e.slot > trip.open && e.slot <= trip.open + 600);
  const price = (e: Ev) => Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
  const buyers = new Set(win.filter((e) => e.is_buy).map((e) => e.user));
  const sellers = new Set(win.filter((e) => !e.is_buy).map((e) => e.user));
  const buySol = win.filter((e) => e.is_buy).reduce((s, e) => s + Number(e.sol_amount) / LAM, 0);
  const topBuy = win.filter((e) => e.is_buy).reduce((m, e) => Math.max(m, Number(e.sol_amount) / LAM), 0);
  const p0 = win.length > 0 ? price(win[0]!) : 0;
  const p30 = win30.length > 0 ? price(win30[0]!) : 0;
  const peak = after.length > 0 && entry ? Math.max(...after.map(price)) / price(entry) : 0;
  console.log(
    `${trip.mint.slice(0, 8)}(${trip.open}) ${sol(trip.pnl).toFixed(4).padStart(8)} | age ${String(create ? trip.open - create.slot : -1).padStart(4)} rq ${(entry ? Number(entry.real_quote_reserves) / LAM : 0).toFixed(1).padStart(5)} buy ${String(buyers.size).padStart(3)} sell ${String(sellers.size).padStart(3)} top ${(buySol > 0 ? (topBuy / buySol) * 100 : 0).toFixed(0).padStart(3)}% tr ${String(win.length).padStart(3)} r150 ${p0 > 0 && entry ? (((price(entry) / p0 - 1) * 100).toFixed(0).padStart(4)) : '  n/a'}% r30 ${p30 > 0 && entry ? (((price(entry) / p30 - 1) * 100).toFixed(0).padStart(4)) : '  n/a'}% life ${String(before.length).padStart(4)} | ${completed ? 'COMPLETE' : '   -    '} peak +${((peak - 1) * 100).toFixed(0)}%`,
  );
}

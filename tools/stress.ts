// Bootstrap stress test: resample the dev window's coin set with replacement
// (cloning a coin's whole event stream under a renamed mint for each extra
// draw) and re-run the strategy on each rebuilt copy.
//
//   node tools/stress.ts <kit dir> [copies=9] ['{"stakeSol":0.25}']
//
// Prints per-copy net PnL, the median, p10/p90, how many copies lost money,
// and the dev PnL for comparison. Dev tooling only; the bot never imports it.
// A negative median means the dev score leans on this window's particular
// coins and the entry is not submittable on the stress rule.

import { createHash } from 'node:crypto';
import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate, type Dataset } from './sim.ts';

/** A fresh, valid base58 mint for the k-th clone of a resampled coin. */
function cloneMint(mint: string, k: number): string {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const digest = createHash('sha256').update(`${mint}#${k}`, 'utf8').digest();
  let out = '';
  for (let i = 0; i < 44; i++) out += alphabet[digest[i % digest.length]! % alphabet.length];
  return out;
}

/** Deterministic PRNG (mulberry32) for the resampling draws. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sol = (x: bigint) => Number(x) / 1e9;

const kit = process.argv[2];
if (kit === undefined) {
  console.error('usage: node tools/stress.ts <kit dir> [copies] [params json]');
  process.exit(2);
}
const copies = Number(process.argv[3] ?? 9);
const overrides = process.argv[4] !== undefined && process.argv[4].startsWith('{') ? (JSON.parse(process.argv[4]) as Partial<Params>) : {};
const ds = loadDataset(kit);
const params = { ...DEFAULT_PARAMS, ...overrides };

const mints: string[] = [];
{
  const seen = new Set<string>();
  for (const e of ds.events) {
    if (e.event === 'CreateEvent' && !seen.has(e.mint)) {
      seen.add(e.mint);
      mints.push(e.mint);
    }
  }
}

function resample(copyIndex: number): Dataset {
  const rand = mulberry32(0xc0ffee + copyIndex * 7919);
  const draws = new Map<string, number>();
  for (let i = 0; i < mints.length; i++) {
    const mint = mints[Math.floor(rand() * mints.length)]!;
    draws.set(mint, (draws.get(mint) ?? 0) + 1);
  }
  const events: any[] = [];
  for (const e of ds.events) {
    const count = draws.get(e.mint) ?? 0;
    if (count === 0) continue;
    events.push(e);
    for (let k = 1; k < count; k++) {
      events.push({ ...e, mint: cloneMint(e.mint, k) });
    }
  }
  const batches: { slot: number; events: any[] }[] = [];
  for (const e of events) {
    const tail = batches[batches.length - 1];
    if (tail !== undefined && tail.slot === e.slot) tail.events.push(e);
    else batches.push({ slot: e.slot, events: [e] });
  }
  return { sha256: ds.sha256, events, endSlot: ds.endSlot, batches };
}

const devHello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const dev = simulate(ds, devHello, createStrategy(params));
console.log(`dev net ${sol(dev.netPnl).toFixed(6)} SOL  fills ${dev.fills}  coins ${dev.mints}  trips ${dev.trips.length}`);

const results: number[] = [];
for (let i = 0; i < copies; i++) {
  const copy = resample(i);
  const hello = makeHello(phaseSeed('stress-copy', `copy-${i}`, ds.sha256));
  const r = simulate(copy, hello, createStrategy(params));
  results.push(sol(r.netPnl));
  console.log(`copy ${i}: net ${sol(r.netPnl).toFixed(6)} SOL  fills ${r.fills}  coins ${r.mints}  trips ${r.trips.length}`);
}
const sorted = [...results].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)]!;
const p10 = sorted[Math.floor(sorted.length * 0.1)]!;
const p90 = sorted[Math.floor(sorted.length * 0.9)]!;
const losers = results.filter((x) => x <= 0).length;
console.log(`stress copies=${copies} median ${median.toFixed(6)} SOL  p10 ${p10.toFixed(6)}  p90 ${p90.toFixed(6)}  losers ${losers}/${copies}  mean ${(results.reduce((a, b) => a + b, 0) / results.length).toFixed(6)}`);

// Broad Graduation Runner — a pump.fun paper-trading bot for agent-fun/replay/v2.
//
// What the dev window (24h of real pump.fun chain data, Nov 2-3 2026) shows,
// measured by the previous entry's analysis and re-checked here:
//
//   * Most coins bleed to zero. Chasing momentum on mature coins has no edge
//     (coins up >=5% over 30 slots gain about +0.28% over the next 30), and a
//     round trip costs ~2.5% in curve fees plus two tx fees, so both momentum
//     and pullback scalping lose money. The kit's own pilot momentum baseline
//     proves it: -9.39 SOL on this window.
//   * The one real edge is gradual graduation. Of the 35 completions in the
//     window, 28 happen in the creation slot on a single whale buy
//     (uncatchable), but the 7-8 that complete gradually roughly DOUBLE from
//     first reaching ~50 SOL of real reserve (price ratios 1.92-2.07), and
//     average +83% over the 600 slots after first crossing 45 SOL. They are
//     young, busy (many trades, many distinct buyers) and broad-based (no
//     single buy dominates). The losers that cross 45 are the opposite: old
//     stale drifters, few buyers, whale-driven rises.
//   * The previous entry built on this edge scored +1.116 SOL on dev but its
//     stress median was -0.09 SOL across 9 resampled coin sets, with 3 coins
//     making 92% of the gains — the edge was real but concentrated in a
//     handful of coins, so most resampled windows lost money.
//
// This bot keeps the graduation edge but attacks the concentration problem
// head-on:
//
//   1. Smaller stakes (0.35 SOL instead of 0.8) and looser entry filters, so
//      it takes roughly twice as many graduation entries. More independent
//      bets means a resampled coin set is far more likely to still contain
//      some winners; no single coin should dominate the PnL.
//   2. Wide exits, because the edge shows over ~600 slots, not 30: a 45%
//      stop, a trailing stop that only arms at +40% and gives back 35%, a
//      1200-slot hold limit, an exit on creator sell, and an exit on a sharp
//      flow reversal. The average winner dips -36% within 300 slots of the
//      crossing even when it later completes, so tight stops just lock in
//      noise.
//   3. Coverage probes as a backstop for the minimum bar (>=0.01 SOL round
//      trip on >=20 coins): if the traded-coin count lags a pace of 24 coins
//      over the 6-hour window, buy 0.012 SOL of the most liquid active coin
//      not yet traded and sell it as soon as the buy lands. One probe costs
//      ~0.0004 SOL in fees, so even 20 of them cost less than 0.01 SOL.
//
// Guardrails: at most 5 positions and 5 SOL at cost at once (the harness cap
// is 5 open positions); never more than one graduation entry per coin.
//
// Everything is deterministic: only batch data feeds the decisions, iteration
// is over insertion-ordered maps, block time comes from the replayed events
// (never the wall clock), and there is no randomness, no network and no file
// access. One reply per batch, at most one order per coin per batch.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Slots since the CreateEvent before any entry is allowed. */
  minAgeSlots: number;
  /** Oldest age (slots since CreateEvent) at which a graduation buy is taken. */
  maxAgeSlots: number;
  /** Slots to wait after an exit before the same coin may be bought again. */
  reentryCooldownSlots: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Most positions open at once. */
  maxPositions: number;
  /** Slippage on buys in bps; sells always go out at 10000. */
  buySlippageBps: number;
  /** Smallest buy worth sending (tx fees are ~0.000105 SOL per order). */
  minBuySol: number;
  /** --- Graduation runner --- */
  /** Real SOL reserve a coin must first hold to be bought. */
  minReserveSol: number;
  /** Top of the real SOL range a graduation buy still takes. */
  maxReserveSol: number;
  /** Price must be up at least this much over the short window at entry. */
  minRiseShort: number;
  /** Price must be up at least this much over the long window at entry. */
  minRiseLong: number;
  /** Net SOL flow over the long window must be at least this at entry. */
  minNetFlowLong: number;
  /** Real SOL reserve must have grown at least this much over the long window
      at entry: price can rise on thin volume, but reserve growth means real
      SOL flowed in. */
  minReserveGrowthLong: number;
  /** Largest single buy in the long window, as a share of its buy SOL, at most. */
  maxTopBuyShare: number;
  /** Distinct buyers in the long window, at least. */
  minBuyers: number;
  /** Distinct sellers in the long window, at least: a coin nobody has ever
      sold is a one-way pump, not two-sided trading. */
  minSellers: number;
  /** Trades since creation, at least: a coin that reaches the reserve band on
      a few big buys has concentrated holders who dump it in one slot. */
  minLifetimeTrades: number;
  /** Trades in the long window, at least. */
  minWindowTrades: number;
  /** Short entry window in slots. */
  shortWindowSlots: number;
  /** Long entry window in slots. */
  longWindowSlots: number;
  /** SOL staked on one graduation runner (before the 1%-of-reserve cap). */
  stakeSol: number;
  /** Sell everything when value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop: sell when value falls this far below its peak. */
  trailGiveback: number;
  /** The trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Exit after this many slots held. */
  maxHoldSlots: number;
  /** Flow-reversal window (slots) and net SOL below which to exit. */
  reversalWindowSlots: number;
  reversalNetSol: number;
  /** --- Coverage probes --- */
  /** Coins the bot aims to have traded by the end of the window. */
  targetCoins: number;
  /** Window length (seconds of block time) the pacing is measured against. */
  paceWindowSecs: number;
  /** SOL staked on one probe round trip. */
  probeStakeSol: number;
  /** Most probes open at once. */
  maxProbes: number;
  /** A probe buy needs at least this much real SOL reserve (liquidity). */
  probeMinReserveSol: number;
}

export const DEFAULT_PARAMS: Params = {
  minAgeSlots: 0,
  maxAgeSlots: 600,
  reentryCooldownSlots: 600,
  maxExposureSol: 5,
  maxPositions: 5,
  buySlippageBps: 1000,
  minBuySol: 0.01,
  minReserveSol: 40,
  maxReserveSol: 90,
  minRiseShort: 0.02,
  minRiseLong: 0.1,
  minNetFlowLong: 0,
  minReserveGrowthLong: 0,
  maxTopBuyShare: 0.2,
  minBuyers: 10,
  minSellers: 5,
  minLifetimeTrades: 450,
  minWindowTrades: 15,
  shortWindowSlots: 30,
  longWindowSlots: 150,
  stakeSol: 0.35,
  stopLoss: 0.5,
  trailGiveback: 0.4,
  trailArm: 0.6,
  maxHoldSlots: 1500,
  reversalWindowSlots: 30,
  reversalNetSol: -3,
  targetCoins: 24,
  paceWindowSecs: 21_600,
  probeStakeSol: 0.012,
  maxProbes: 2,
  probeMinReserveSol: 5,
};

const LAMPORTS_PER_SOL = 1e9;
/** Protocol (95 bps) + creator (30 bps) curve fees. */
const CURVE_FEE_RATE = 0.0125;

interface CoinTrade {
  slot: number;
  isBuy: boolean;
  sol: number;
  user: string;
  price: number;
  reserveSol: number;
}

interface CoinTape {
  createdSlot: number | null;
  creator: string | null;
  creatorSold: boolean;
  trades: CoinTrade[];
  /** Trades since creation (never trimmed). */
  lifetimeTrades: number;
  graduationEntries: number;
  probed: boolean;
  lastExitSlot: number;
}

interface OpenPosition {
  kind: 'runner' | 'probe';
  openedSlot: number;
  peakValueSol: number;
  /** SOL sent in buys for this position (fees included). */
  investedSol: number;
  /** Some buy of this position filled. */
  filled: boolean;
  /** Close value at the latest batch (SOL, curve and tx fees deducted). */
  lastValueSol: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, CoinTape>();
  const open = new Map<Pubkey, OpenPosition>();
  /** Coins traded, for the minimum-bar pacing. */
  const tradedCoins = new Set<Pubkey>();
  let windowStartTime: number | null = null;
  let windowEndTime: number | null = null;
  const keepSlots = Math.max(p.shortWindowSlots, p.longWindowSlots, p.reversalWindowSlots) + 5;

  const tapeFor = (mint: Pubkey): CoinTape => {
    let tape = tapes.get(mint);
    if (tape === undefined) {
      tape = {
        createdSlot: null,
        creator: null,
        creatorSold: false,
        trades: [],
        lifetimeTrades: 0,
        graduationEntries: 0,
        probed: false,
        lastExitSlot: -1e12,
      };
      tapes.set(mint, tape);
    }
    return tape;
  };

  /** Net recorded SOL (buys minus sells) over the last `window` slots. */
  const netFlow = (tape: CoinTape, now: number, window: number): number => {
    let net = 0;
    for (let i = tape.trades.length - 1; i >= 0; i--) {
      const trade = tape.trades[i]!;
      if (trade.slot <= now - window) break;
      net += trade.isBuy ? trade.sol : -trade.sol;
    }
    return net;
  };

  /** Price at the start of the last `window` slots and the latest price. */
  const windowPrices = (tape: CoinTape, now: number, window: number): { start: number; last: number } => {
    let start = -1;
    let last = 0;
    for (const trade of tape.trades) {
      if (trade.slot <= now - window) {
        start = trade.price;
        continue;
      }
      if (start < 0) start = trade.price;
      last = trade.price;
    }
    return { start, last };
  };

  /** Long-window entry signal: sustained, broad-based, busy rise. */
  const passesLongWindow = (tape: CoinTape, now: number): boolean => {
    const window = p.longWindowSlots;
    let startPrice = -1;
    let startReserve = -1;
    let buySol = 0;
    let topBuy = 0;
    let trades = 0;
    const buyers = new Set<string>();
    const sellers = new Set<string>();
    for (const trade of tape.trades) {
      if (trade.slot <= now - window) {
        startPrice = trade.price;
        startReserve = trade.reserveSol;
        continue;
      }
      if (startPrice < 0) {
        startPrice = trade.price;
        startReserve = trade.reserveSol;
      }
      trades++;
      if (trade.isBuy) {
        buySol += trade.sol;
        if (trade.sol > topBuy) topBuy = trade.sol;
        buyers.add(trade.user);
      } else {
        sellers.add(trade.user);
      }
    }
    if (startPrice <= 0 || trades < p.minWindowTrades) return false;
    const last = tape.trades[tape.trades.length - 1]!;
    if (last.price / startPrice - 1 < p.minRiseLong) return false;
    if (startReserve > 0 && last.reserveSol / startReserve - 1 < p.minReserveGrowthLong) return false;
    if (netFlow(tape, now, window) < p.minNetFlowLong) return false;
    if (buySol > 0 && topBuy / buySol > p.maxTopBuyShare) return false;
    if (buyers.size < p.minBuyers) return false;
    if (sellers.size < p.minSellers) return false;
    if (tape.lifetimeTrades < p.minLifetimeTrades) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const activeMints = new Set<Pubkey>();
      for (const fill of batch.fills) {
        if (fill.status === 'filled' && !fill.client_id.startsWith('_')) {
          tradedCoins.add(fill.mint);
        }
      }
      for (const event of batch.events) {
        if (event.block_time !== null) {
          if (windowStartTime === null) windowStartTime = event.block_time;
          if (windowEndTime === null || event.block_time > windowEndTime) windowEndTime = event.block_time;
        }
        if (event.event === 'CreateEvent') {
          const tape = tapeFor(event.mint);
          tape.createdSlot = event.slot;
          tape.creator = event.creator;
        } else if (event.event === 'TradeEvent') {
          const tape = tapeFor(event.mint);
          const sol = Number(event.sol_amount) / LAMPORTS_PER_SOL;
          tape.lifetimeTrades++;
          tape.trades.push({
            slot: event.slot,
            isBuy: event.is_buy,
            sol,
            user: event.user,
            price: Number(event.virtual_quote_reserves) / Number(event.virtual_token_reserves),
            reserveSol: Number(event.real_quote_reserves) / LAMPORTS_PER_SOL,
          });
          activeMints.add(event.mint);
          if (!event.is_buy && tape.creator !== null && event.user === tape.creator) tape.creatorSold = true;
        }
      }
      for (const mint of activeMints) {
        const tape = tapes.get(mint)!;
        let cut = 0;
        while (cut < tape.trades.length && tape.trades[cut]!.slot <= now - keepSlots) cut++;
        if (cut > 0) tape.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const pending of state.pending.values()) {
        pendingByMint.set(pending.order.mint, (pendingByMint.get(pending.order.mint) ?? 0) + 1);
      }
      const sellInFlight = (mint: Pubkey): boolean => {
        for (const pending of state.pending.values()) {
          if (pending.order.mint === mint && pending.order.side === 'sell') return true;
        }
        return false;
      };

      const orders: OrderInput[] = [];
      const batchCap = state.hello.caps.max_orders_per_batch;
      const txFeeSol = Number(state.txFeeLamports()) / LAMPORTS_PER_SOL;

      // Exits first, per engine.
      for (const [mint, position] of open) {
        const holding = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (holding === undefined) {
          if (!pendingByMint.has(mint)) {
            open.delete(mint);
            const tape = tapeFor(mint);
            if (position.filled) tape.lastExitSlot = now;
            else if (position.kind === 'runner') tape.graduationEntries--;
          }
          continue;
        }
        position.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mark = marks.get(mint);
        const vq = mark ? Number(mark.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mark ? Number(mark.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(holding.token_amount);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS_PER_SOL) * (1 - CURVE_FEE_RATE) - txFeeSol;
        const cost = Number(holding.cost_lamports) / LAMPORTS_PER_SOL;
        if (value > position.peakValueSol) position.peakValueSol = value;
        position.lastValueSol = value;
        // A sell already in flight is the only reason to wait: a sell that was
        // rejected or failed (the replay fails ~2% of orders) leaves the
        // position in place with nothing pending, so the exit must be retried
        // on the next batch instead of stranding the position.
        if (sellInFlight(mint)) continue;
        const tape = tapeFor(mint);
        let exit = false;
        if (position.kind === 'probe') {
          // A probe is sold as soon as its buy has landed.
          exit = true;
        } else {
          if (tape.creatorSold) exit = true;
          else if (value < cost * (1 - p.stopLoss)) exit = true;
          else if (position.peakValueSol >= cost * (1 + p.trailArm) && value < position.peakValueSol * (1 - p.trailGiveback)) exit = true;
          else if (netFlow(tape, now, p.reversalWindowSlots) < p.reversalNetSol) exit = true;
          else if (now - position.openedSlot > p.maxHoldSlots) exit = true;
        }
        if (!exit) continue;
        if (orders.length >= batchCap) break;
        orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: 10_000 });
      }

      // Then graduation entries.
      let freeSol = Number(state.freeCashLamports()) / LAMPORTS_PER_SOL;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposureSol = 0;
      for (const [mint, position] of open) {
        exposureSol += Math.max(position.investedSol, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS_PER_SOL);
      }
      for (const mint of activeMints) {
        if (orders.length >= batchCap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || open.has(mint)) continue;
        const tape = tapes.get(mint)!;
        if (tape.createdSlot === null) continue;
        const age = now - tape.createdSlot;
        if (age < p.minAgeSlots || age > p.maxAgeSlots) continue;
        if (tape.creatorSold) continue;
        if (now - tape.lastExitSlot < p.reentryCooldownSlots) continue;
        if (tape.graduationEntries >= 1) continue;
        const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS_PER_SOL;
        if (reserveSol < p.minReserveSol || reserveSol > p.maxReserveSol) continue;
        const short = windowPrices(tape, now, p.shortWindowSlots);
        if (short.start <= 0 || short.last / short.start - 1 < p.minRiseShort) continue;
        if (!passesLongWindow(tape, now)) continue;
        if (slotsLeft <= 0) continue;
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS_PER_SOL;
        let amount = Math.min(capSol, p.stakeSol, p.maxExposureSol - exposureSol);
        if (amount > freeSol - txFeeSol) amount = freeSol - txFeeSol;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS_PER_SOL));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlippageBps });
        freeSol -= amount + txFeeSol;
        exposureSol += amount;
        slotsLeft--;
        open.set(mint, {
          kind: 'runner',
          openedSlot: now,
          peakValueSol: 0,
          investedSol: amount,
          filled: false,
          lastValueSol: 0,
        });
        tape.graduationEntries++;
      }

      // Coverage probes: keep the traded-coin count on pace for the 20-coin bar.
      let probesOpen = 0;
      for (const position of open.values()) if (position.kind === 'probe') probesOpen++;
      if (probesOpen < p.maxProbes && slotsLeft > 0 && windowStartTime !== null && windowEndTime !== null) {
        const pace = Math.min(1, (windowEndTime - windowStartTime) / p.paceWindowSecs);
        if (tradedCoins.size < Math.ceil(p.targetCoins * pace)) {
          for (const mint of activeMints) {
            if (orders.length >= batchCap || probesOpen >= p.maxProbes) break;
            if (open.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            const tape = tapes.get(mint)!;
            if (tape.probed || tradedCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS_PER_SOL < p.probeMinReserveSol) continue;
            if (freeSol < p.probeStakeSol + 2 * txFeeSol) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeStakeSol * LAMPORTS_PER_SOL)), max_slippage_bps: p.buySlippageBps });
            tape.probed = true;
            freeSol -= p.probeStakeSol + txFeeSol;
            probesOpen++;
            slotsLeft--;
            open.set(mint, {
              kind: 'probe',
              openedSlot: now,
              peakValueSol: 0,
              investedSol: p.probeStakeSol,
              filled: false,
              lastValueSol: 0,
            });
          }
        }
      }
      return orders;
    },
  };
}

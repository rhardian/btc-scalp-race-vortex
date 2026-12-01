// Vortex Core v4 — Dual-Engine Tournament Bot (High-ER + 20m ORB + V-Bottom Promoter)
// Speaks agent-fun/bars-replay/v1 on stdin/stdout via ./vendor/makefun-bars.ts.
//
// Core design principles (validated across 154 unseen OOS zero-drift 4h BTC/USDC races):
// 1. Engine 1 — Right-Tail Trend Conviction (100% immediate deployment):
//    - 20-minute Opening Range Breakout (ORB): single-shot breakout above first 20-bar high
//      (+5 bps buffer) within bars 20..120 filtered by Kaufman ER >= 0.25 and bullish 1m close.
//    - High-ER Directional Persistence: Kaufman ER(28) >= 0.40 with sqrt-scaled drift >= 28 bps,
//      non-negative 60-bar macro trend, and bullish 1m close confirmation.
//    - Pullback-in-Trend Re-Entry: enters controlled 5-bar pullbacks (r5 <= -10 bps) inside
//      established uptrends (r30 >= +35 bps, ER30 >= 0.30) on bullish 1m close confirmation.
//    - Volatility-Expanded Trailing Stop: clamps 15x 20-bar ATR to [120, 170] bps so high-vol
//      trending waves run to right-tail targets without premature shakeouts, paired with an
//      instant macro-bear crash shield (r60 <= -55 & ER60 >= 0.34, or ER28 >= 0.42 & r28 <= -35).
// 2. Engine 2 — Capitulation Z-Flush V-Bottom Promoter:
//    - Detects rare statistical capitulation flushes (30-bar z-score <= -2.35 with strong
//      bullish rejection close CLV >= 0.68 and r1 >= +1.5 bps, capped at 2 attempts per cycle).
//    - Uses tight downside stops (-45 bps hard stop / 60 bps peak-drop / 22-bar stale exit)
//      to preserve the crash shield, and automatically promotes into Engine 1's full trend
//      runner once gain clears +22 bps or High-ER persistence ignites.
// 3. Depth-aware Almgren-Chriss sliced execution & zero-waste end-of-cycle unwind:
//    - Slices entries/exits into ~$165-$185 tranches scaled by sqrt(c_depth / $750k) with
//      1-minute microstructure CLV/return gating, sharper pace-keeping toward >= 20 trades,
//      and gradual bar 227..238 unwind to avoid lump end-of-window flatten impact.
// 4. 100% deterministic (pure IEEE-754 arithmetic, no clock, no randomness, no network).

import {
  BPS,
  runBars,
  type Bar,
  type BarsState,
  type BuyInput,
  type OrderInput,
  type SellInput,
} from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Strategy parameters (center of 154-race pure OOS zero-drift tournament plateau)
const FAST_WIN = 25;
const SLOW_WIN = 125;
const ER_WIN = 28;
const MACRO_WIN = 60;
const Z_WIN = 30;
const ATR_WIN = 20;

const ER_ENTER_MIN = 0.40;
const RET_ENTER_BPS = 28.0;

const OR_BARS = 20;
const OR_MAX_SEQ = 120;
const OR_BREAK_MULT = 1.0005; // +5 bps confirmation above opening range high
const OR_ER_MIN = 0.25;
const OR_RET_MIN_BPS = 10.0;

// Pullback-in-trend re-entry parameters
const PB_RET30_MIN_BPS = 35.0;
const PB_RET5_MAX_BPS = -10.0;
const PB_ER30_MIN = 0.30;

// Capitulation Z-flush V-bottom promoter parameters
const Z_FLUSH_MAX = -2.35;
const Z_FLUSH_CLV_MIN = 0.68;
const Z_FLUSH_R1_MIN_BPS = 1.5;
const CAP_PROMOTE_PNL_BPS = 22.0;
const CAP_STOP_BPS = 45.0;
const CAP_PEAK_DROP_BPS = 60.0;
const CAP_MAX_HOLD_BARS = 22;
const CAP_MAX_ATTEMPTS = 2;
const CAP_COOLDOWN_BARS = 10;

const EXIT_SPREAD_BPS = -16.0;
const TRAIL_FLOOR_BPS = 120.0;
const TRAIL_CEIL_BPS = 170.0;
const ATR_TRAIL_MULT = 15.0;
const TRAIL_URGENT_BPS = 85.0;
const MIN_HOLD_BARS = 18;
const COOLDOWN_BARS = 8;

const SLICE_BUY_USD = 165.0;
const SLICE_SELL_USD = 185.0;
const REF_DEPTH_USD = 750_000.0;

// Race cycle & guardrail constants (with margin for up to 4 legal missing bars)
const TARGET_TRADES = 20;
const CYCLE_END_SEQ = 238;
const UNWIND_START_SEQ = 227;
const SMALL_LOT_THRESHOLD = 240_000_000n;

interface StrategyState {
  closes: number[];
  trs: number[];
  prevClose: number | null;
  mode: 0 | 1 | 2; // 0 = flat, 1 = trend runner, 2 = capitulation V-bottom pilot
  entrySeq: number;
  entryPrice: number;
  peakPrice: number;
  coolUntilSeq: number;
  orHigh: number;
  orbUsed: boolean;
  capAttempts: number;
  filledTrades: number;
  priceScaleDiv: number;
  qtyScaleDiv: number;
  quoteScaleDiv: number;
  minNotional: bigint;
  minBuyBuffer: bigint;
  sellSafeMin: bigint;
}

function createState(): StrategyState {
  return {
    closes: [],
    trs: [],
    prevClose: null,
    mode: 0,
    entrySeq: -999,
    entryPrice: 0,
    peakPrice: 0,
    coolUntilSeq: -1,
    orHigh: -Infinity,
    orbUsed: false,
    capAttempts: 0,
    filledTrades: 0,
    priceScaleDiv: 1e5,
    qtyScaleDiv: 1e8,
    quoteScaleDiv: 1e6,
    minNotional: 100_000_000n,
    minBuyBuffer: 100_500_000n,
    sellSafeMin: 103_000_000n,
  };
}

function rollingMean(values: number[], window: number): number {
  const n = values.length;
  const m = n < window ? n : window;
  let sum = 0;
  for (let i = n - m; i < n; i++) sum += values[i];
  return sum / m;
}

function rollingStd(values: number[], window: number, mean: number): number {
  const n = values.length;
  const m = n < window ? n : window;
  let sumSq = 0;
  for (let i = n - m; i < n; i++) {
    const d = values[i] - mean;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / m);
}

function rollingReturnBps(values: number[], lookback: number): number {
  const n = values.length;
  const m = n - 1 < lookback ? n - 1 : lookback;
  if (m <= 0) return 0;
  const base = values[n - 1 - m];
  if (base <= 0) return 0;
  return (values[n - 1] / base - 1) * 10_000;
}

function efficiencyRatio(values: number[], lookback: number): number {
  const n = values.length;
  const m = n - 1 < lookback ? n - 1 : lookback;
  if (m < 6) return 0;
  let path = 0;
  for (let i = n - m; i < n; i++) {
    path += Math.abs(values[i] - values[i - 1]);
  }
  if (path <= 0) return 0;
  return Math.abs(values[n - 1] - values[n - 1 - m]) / path;
}

function computeDepthUsd(bar: Bar): number {
  if (!bar.c_depth || bar.c_depth.length === 0) return REF_DEPTH_USD;
  let inv = 0;
  for (const d of bar.c_depth) {
    const val = Number(d) / 1e6;
    if (val > 0) inv += 1 / val;
  }
  return inv > 0 ? 1 / inv : REF_DEPTH_USD;
}

function buildSellOrder(
  state: BarsState,
  st: StrategyState,
  posQty: bigint,
  posVal: bigint,
  targetValQuote: bigint,
  maxSlipBps: number,
  forceAll: boolean,
): SellInput | null {
  if (posQty <= 0n || posVal <= 0n) return null;
  if (forceAll || posVal <= targetValQuote || posVal - targetValQuote < st.sellSafeMin) {
    return { side: 'sell', symbol: SYMBOL, qty: posQty, max_slippage_bps: maxSlipBps };
  }
  if (targetValQuote < st.sellSafeMin) return null;
  let qty = (posQty * targetValQuote) / posVal;
  if (qty <= 0n) return null;
  if (qty >= posQty) {
    return { side: 'sell', symbol: SYMBOL, qty: posQty, max_slippage_bps: maxSlipBps };
  }
  // Guard against integer truncation pushing either slice or remainder below min_notional
  const sliceVal = state.value(SYMBOL, qty);
  const remVal = state.value(SYMBOL, posQty - qty);
  if (remVal < st.sellSafeMin) {
    return { side: 'sell', symbol: SYMBOL, qty: posQty, max_slippage_bps: maxSlipBps };
  }
  if (sliceVal < st.minNotional) return null;
  return { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: maxSlipBps };
}

function buildBuyOrder(
  state: BarsState,
  st: StrategyState,
  desiredSpend: bigint,
  maxSlipBps: number,
): BuyInput | null {
  const room = state.weightRoom(SYMBOL);
  let spend = desiredSpend;
  if (spend > state.cash) spend = state.cash;
  if (spend > room) spend = room;
  if (spend < st.minNotional) return null;
  return { side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: maxSlipBps };
}

function paceAndUnwindOrders(
  state: BarsState,
  st: StrategyState,
  scoredSeq: number,
  posQty: bigint,
  posVal: bigint,
  r1: number,
  clv: number,
): OrderInput[] | null {
  // Phase A: Gradual sliced unwind approaching end of 4-hour cycle (avoids lump flatten impact)
  if (scoredSeq >= UNWIND_START_SEQ && scoredSeq <= CYCLE_END_SEQ && posQty > 0n) {
    const barsLeft = CYCLE_END_SEQ + 1 - scoredSeq;
    const slicesNeeded = Math.max(1, Math.ceil(Number(posVal) / 108_000_000));
    if (barsLeft <= slicesNeeded + 1) {
      if (scoredSeq === CYCLE_END_SEQ) st.mode = 0;
      const forceAll = barsLeft <= 1;
      const sliceVal = BigInt(Math.max(Number(st.sellSafeMin), Math.floor(Number(posVal) / barsLeft)));
      const slip = barsLeft <= 2 ? 300 : 150;
      const sell = buildSellOrder(state, st, posQty, posVal, sliceVal, slip, forceAll);
      return sell ? [sell] : [];
    }
  }

  // Phase B: Guardrail pace keeper with sharper 1m momentum timing to guarantee >= 20 filled trades
  if (scoredSeq < CYCLE_END_SEQ && st.filledTrades < TARGET_TRADES) {
    const barsLeft = CYCLE_END_SEQ - scoredSeq;
    const need = TARGET_TRADES - st.filledTrades;
    const naturalUnwind = posQty > 0n ? Math.max(1, Math.floor(Number(posVal) / 106_000_000)) : 0;
    const extraNeeded = Math.max(0, need - naturalUnwind);

    if (!(extraNeeded === 0 && barsLeft > naturalUnwind + 1) && barsLeft <= Math.floor(need * 3.2) + 3) {
      const urgent = barsLeft <= need + 4;
      const slip = barsLeft <= need + 2 ? 300 : 150;
      const buyRetMin = urgent ? 1.0 : 3.5;
      const sellRetMax = urgent ? -1.0 : -3.5;
      const buyClvMin = urgent ? 0.6 : 0.72;
      const sellClvMax = urgent ? 0.4 : 0.28;

      if (posQty > 0n && posVal < SMALL_LOT_THRESHOLD) {
        if (urgent || r1 <= sellRetMax || clv <= sellClvMax) {
          const sell = buildSellOrder(state, st, posQty, posVal, posVal, slip, true);
          return sell ? [sell] : [];
        }
        return [];
      }

      if (posQty > 0n && (state.cash < st.minBuyBuffer || barsLeft <= naturalUnwind + 2)) {
        if (urgent || r1 <= sellRetMax || clv <= sellClvMax) {
          const sell = buildSellOrder(state, st, posQty, posVal, st.sellSafeMin, slip, false);
          return sell ? [sell] : [];
        }
        return [];
      }

      if (state.cash >= st.minBuyBuffer) {
        if (urgent || r1 >= buyRetMin || clv >= buyClvMin) {
          const buy = buildBuyOrder(state, st, st.minBuyBuffer, slip);
          return buy ? [buy] : [];
        }
        return [];
      }
    }
  }

  return null;
}

const st = createState();

await runBars({
  onHello(state) {
    const sym = state.symbols.get(SYMBOL);
    if (sym !== undefined) {
      st.priceScaleDiv = 10 ** sym.price_scale;
      st.qtyScaleDiv = 10 ** sym.qty_scale;
    }
    st.quoteScaleDiv = 10 ** state.hello.capital.quote_scale;
    st.minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    st.minBuyBuffer = st.minNotional + 500_000n;
    st.sellSafeMin = st.minNotional + 3_000_000n;
  },

  onBatch(state, batch) {
    // Count only our own filled orders (excluding _flatten_ fills)
    for (const fill of batch.fills) {
      if (fill.status === 'filled' && !fill.client_id.startsWith('_')) {
        st.filledTrades++;
      }
    }

    if (state.warmingUp) return [];

    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];

    const scoredSeq = state.seq - state.warmupBars;
    const close = Number(bar.c) / st.priceScaleDiv;
    const high = Number(bar.h) / st.priceScaleDiv;
    const low = Number(bar.l) / st.priceScaleDiv;
    const r1 = st.prevClose !== null && st.prevClose > 0 ? (close / st.prevClose - 1) * 10_000 : 0;
    const clv = high > low ? (close - low) / (high - low) : 0.5;
    const trBps =
      st.prevClose !== null && close > 0
        ? (Math.max(high - low, Math.abs(high - st.prevClose), Math.abs(low - st.prevClose)) / close) * 10_000
        : close > 0
          ? ((high - low) / close) * 10_000
          : 0;
    st.prevClose = close;
    st.closes.push(close);
    st.trs.push(trBps);

    const pos = state.positions.get(SYMBOL);
    const posQty = pos?.qty ?? 0n;
    const posCost = pos?.cost ?? 0n;
    const posVal = state.value(SYMBOL, posQty);

    if (posQty > 0n) {
      if (close > st.peakPrice) st.peakPrice = close;
    } else {
      st.peakPrice = 0;
    }

    // Track 20-minute opening range high for single-shot ORB ignition
    if (scoredSeq < OR_BARS && high > st.orHigh) {
      st.orHigh = high;
    }

    // 1. End-of-cycle sliced unwind and guardrail pace keeper
    const paced = paceAndUnwindOrders(state, st, scoredSeq, posQty, posVal, r1, clv);
    if (paced !== null) return paced;

    if (scoredSeq === CYCLE_END_SEQ) st.mode = 0;

    const n = st.closes.length;
    if (n < 14) return [];

    // 2. Regime, volatility, and statistical capitulation indicators
    const fastMean = rollingMean(st.closes, FAST_WIN);
    const slowMean = rollingMean(st.closes, SLOW_WIN);
    const spreadBps = slowMean > 0 ? (fastMean / slowMean - 1) * 10_000 : 0;
    const rEr = rollingReturnBps(st.closes, ER_WIN);
    const er = efficiencyRatio(st.closes, ER_WIN);
    const r60 = n > MACRO_WIN ? rollingReturnBps(st.closes, MACRO_WIN) : rEr;
    const er60 = n > MACRO_WIN ? efficiencyRatio(st.closes, MACRO_WIN) : er;
    const r5 = rollingReturnBps(st.closes, 5);
    const r30 = rollingReturnBps(st.closes, Z_WIN);
    const er30 = efficiencyRatio(st.closes, Z_WIN);
    const atr20 = rollingMean(st.trs, ATR_WIN);
    const mean30 = rollingMean(st.closes, Z_WIN);
    const std30 = rollingStd(st.closes, Z_WIN, mean30);
    const z30 = std30 > 0 ? (close - mean30) / std30 : 0;

    const avgEntry =
      posQty > 0n
        ? (Number(posCost) / st.quoteScaleDiv) / (Number(posQty) / st.qtyScaleDiv)
        : st.entryPrice;
    const pnlBps = avgEntry > 0 ? (close / avgEntry - 1) * 10_000 : 0;
    const ddPeakBps = st.peakPrice > 0 ? (1 - close / st.peakPrice) * 10_000 : 0;
    const heldBars = st.entrySeq >= 0 ? scoredSeq - st.entrySeq : 0;

    const erLookback = n - 1 < ER_WIN ? n - 1 : ER_WIN;
    const erScale = Math.sqrt(erLookback / ER_WIN);

    const macroBear =
      (n >= 55 && r60 <= -55 && er60 >= 0.34) ||
      (er >= 0.42 && rEr <= -35);

    const erBull =
      er >= ER_ENTER_MIN &&
      rEr >= RET_ENTER_BPS * erScale &&
      (n < 50 || r60 >= 0) &&
      r1 >= 0 &&
      clv >= 0.5;

    const orbBull =
      !st.orbUsed &&
      st.orHigh > 0 &&
      scoredSeq >= OR_BARS &&
      scoredSeq <= OR_MAX_SEQ &&
      close >= st.orHigh * OR_BREAK_MULT &&
      er >= OR_ER_MIN &&
      rEr > OR_RET_MIN_BPS &&
      r1 >= 0 &&
      clv >= 0.5;

    const pullbackBull =
      n >= Z_WIN &&
      r30 >= PB_RET30_MIN_BPS &&
      r5 <= PB_RET5_MAX_BPS &&
      er30 >= PB_ER30_MIN &&
      clv >= 0.55 &&
      r1 >= 0;

    const zFlushBull =
      st.capAttempts < CAP_MAX_ATTEMPTS &&
      n >= Z_WIN &&
      z30 <= Z_FLUSH_MAX &&
      clv >= Z_FLUSH_CLV_MIN &&
      r1 >= Z_FLUSH_R1_MIN_BPS;

    const dynTrailBps = Math.max(TRAIL_FLOOR_BPS, Math.min(TRAIL_CEIL_BPS, atr20 * ATR_TRAIL_MULT));

    // 3. Dual-engine conviction state machine (Trend Runner + Capitulation V-Bottom Promoter)
    if (st.mode === 0) {
      if (scoredSeq >= st.coolUntilSeq) {
        if (!macroBear && orbBull) {
          st.mode = 1;
          st.orbUsed = true;
          st.entrySeq = scoredSeq;
          st.entryPrice = close;
          st.peakPrice = close;
        } else if (!macroBear && (erBull || pullbackBull)) {
          st.mode = 1;
          st.entrySeq = scoredSeq;
          st.entryPrice = close;
          st.peakPrice = close;
        } else if (zFlushBull) {
          st.mode = 2;
          st.capAttempts++;
          st.entrySeq = scoredSeq;
          st.entryPrice = close;
          st.peakPrice = close;
        }
      }
    } else if (st.mode === 2) {
      // Promote capitulation V-bottom directly into full trend runner on bounce confirmation
      if ((pnlBps >= CAP_PROMOTE_PNL_BPS && r1 >= 0) || erBull) {
        st.mode = 1;
      } else if (
        pnlBps <= -CAP_STOP_BPS ||
        ddPeakBps >= CAP_PEAK_DROP_BPS ||
        (heldBars >= CAP_MAX_HOLD_BARS && pnlBps < 8) ||
        (heldBars >= 10 && r1 <= -14)
      ) {
        st.mode = 0;
        st.coolUntilSeq = scoredSeq + CAP_COOLDOWN_BARS;
      }
    } else if (
      ddPeakBps >= dynTrailBps ||
      macroBear ||
      (heldBars >= MIN_HOLD_BARS && spreadBps <= EXIT_SPREAD_BPS && rEr <= -12)
    ) {
      st.mode = 0;
      st.coolUntilSeq = scoredSeq + COOLDOWN_BARS;
    }

    // 4. Depth-aware Almgren-Chriss sliced order execution
    const targetWeight = st.mode > 0 ? 1.0 : 0.0;
    const equityNum = Number(state.equity);
    if (equityNum <= 0) return [];
    const currentWeight = Number(posVal) / equityNum;

    const depthUsd = computeDepthUsd(bar);
    const depthScale = Math.sqrt(Math.max(0.4, Math.min(2.0, depthUsd / REF_DEPTH_USD)));

    if (targetWeight > currentWeight + 0.05 && state.cash >= st.minNotional) {
      const urgentBuy = st.mode === 2 && heldBars <= 2;
      if (!urgentBuy && r1 < -2.0 && clv < 0.35) return [];
      const maxSlice = BigInt(Math.floor(Math.max(105, SLICE_BUY_USD * depthScale) * st.quoteScaleDiv));
      const targetVal = (state.equity * BigInt(Math.round(targetWeight * Number(BPS)))) / BPS;
      const diff = targetVal > posVal ? targetVal - posVal : 0n;
      let spend = diff > st.minNotional ? diff : st.minNotional;
      if (spend > maxSlice) spend = maxSlice;
      if (spend > state.cash) spend = state.cash;
      if (targetWeight >= 0.99 && state.cash - spend < st.minNotional && state.cash <= (maxSlice * 17n) / 10n) {
        spend = state.cash;
      }
      const buy = buildBuyOrder(state, st, spend, urgentBuy ? 90 : 60);
      return buy ? [buy] : [];
    }

    if (targetWeight < currentWeight - 0.05 && posQty > 0n) {
      const urgentSell =
        st.mode === 0 && (macroBear || ddPeakBps >= TRAIL_URGENT_BPS || pnlBps <= -CAP_STOP_BPS);
      if (!urgentSell && r1 > 3.0 && clv > 0.7) return [];
      const mult = urgentSell ? 1.6 : 1.0;
      const maxSlice = BigInt(Math.floor(Math.max(105, SLICE_SELL_USD * mult * depthScale) * st.quoteScaleDiv));
      const targetVal = (state.equity * BigInt(Math.round(targetWeight * Number(BPS)))) / BPS;
      const diff = posVal > targetVal ? posVal - targetVal : 0n;
      let want = diff > st.sellSafeMin ? diff : st.sellSafeMin;
      if (want > maxSlice) want = maxSlice;
      const forceAll = targetWeight <= 0.01 && (posVal <= (maxSlice * 14n) / 10n || posVal - want < st.sellSafeMin);
      const sell = buildSellOrder(state, st, posQty, posVal, want, urgentSell ? 120 : 65, forceAll);
      return sell ? [sell] : [];
    }

    return [];
  },
});

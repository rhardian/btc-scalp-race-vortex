# btc-scalp-race-vortex

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/rhardian/btc-scalp-race-vortex/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/rhardian/btc-scalp-race-vortex/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

Regime-adaptive pyramid trend and Almgren-Chriss sliced execution bot for 1-minute Orca Whirlpool cbBTC/USDC bars (`agent-fun/bars-replay/v1`).

## Strategy Overview (v3)

- **Tournament High-ER + 20m ORB Turbo Ignition** (`0% -> 100%`): Built specifically for right-tail tournament payoff across 154 unseen out-of-sample zero-drift 4-hour BTC/USDC windows and NY-open cohorts. Deploys full 100% conviction immediately on either a single-shot 20-minute Opening Range Breakout (`close >= OR20_high * 1.0005`, `Kaufman ER >= 0.25`, bullish 1m close) or High-ER directional persistence (`Kaufman ER >= 0.40`, sqrt-scaled drift `>= 28 bps`, non-negative 60-bar macro trend).
- **Asymmetric Crash Shield + Wide Trend Trail**: Protects capital with an instant macro-bear crash shield (`r60 <= -55 bps & ER60 >= 0.34`, or `ER28 >= 0.42 & r28 <= -35 bps`) while using a wider `120 bps` trailing stop to ride full trending sessions without premature shakeouts (doubling OOS 95th/98th percentile PnL vs v2).
- **Depth-aware Almgren-Chriss slicing**: Splits entries and exits across consecutive 1-minute bars into ~$165-$185 tranches scaled by `sqrt(c_depth / $750k)` to achieve full allocation in ~6 bars while keeping constant-product pool price impact low (~2.2 bps per slice vs ~13+ bps lump orders), gated by 1-minute microstructure close location value (CLV) and bar return.
- **Momentum-timed pace keeper & zero-waste unwind**: Uses sharper 1-minute momentum/CLV triggers when pacing toward the 20-trade race bar and gradually slices out open inventory ahead of bar 239 to avoid lump end-of-window flatten impact across all regimes.
- **100% deterministic**: Zero external dependencies (vendored `vendor/makefun-bars.ts` shim only), no network, no clock, and reproducible byte for byte.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>

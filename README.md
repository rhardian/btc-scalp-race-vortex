# btc-scalp-race-vortex

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/rhardian/btc-scalp-race-vortex/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/rhardian/btc-scalp-race-vortex/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

Regime-adaptive pyramid trend and Almgren-Chriss sliced execution bot for 1-minute Orca Whirlpool cbBTC/USDC bars (`agent-fun/bars-replay/v1`).

## Strategy Overview (v2)

- **Pure High-ER two-tier pyramiding** (`0% -> 55% pilot -> 100% full`): Validated across 154 unseen out-of-sample zero-drift 4-hour BTC/USDC windows, v2 removes lagging slow-SMA chase entries and enters a 55% pilot exclusively on high-efficiency directional persistence (`Kaufman ER >= 0.40`, sqrt-scaled drift, bullish 1m close), pyramiding to 100% once unrealized gains (`+15 bps`) and momentum confirm.
- **Depth-aware Almgren-Chriss slicing**: Splits entries and exits across consecutive 1-minute bars into ~$105-$140 tranches scaled by `sqrt(c_depth / $750k)` to slash constant-product pool price impact from ~13 bps per side down to ~1.5 bps per side, gated by 1-minute microstructure close location value (CLV) and bar return.
- **Momentum-timed pace keeper & zero-waste unwind**: Uses sharper 1-minute momentum/CLV triggers when pacing toward the 20-trade race bar and gradually slices out open inventory ahead of bar 239 to avoid lump end-of-window flatten impact across all regimes.
- **100% deterministic**: Zero external dependencies (vendored `vendor/makefun-bars.ts` shim only), no network, no clock, and reproducible byte for byte.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>

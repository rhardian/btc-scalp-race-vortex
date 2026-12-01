# btc-scalp-race-vortex

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/rhardian/btc-scalp-race-vortex/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/rhardian/btc-scalp-race-vortex/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

Regime-adaptive pyramid trend and Almgren-Chriss sliced execution bot for 1-minute Orca Whirlpool cbBTC/USDC bars (`agent-fun/bars-replay/v1`).

## Strategy Overview

- **Two-tier conviction pyramiding** (`0% -> 35% pilot -> 100% full`): Enters a 35% pilot position on high-efficiency directional persistence (Kaufman ER + return) or confirmed rolling-mean spread while filtering out macro selloffs, and pyramids to 100% only once the trend proves itself with unrealized gains and sustained momentum.
- **Depth-aware Almgren-Chriss slicing**: Splits entries and exits across consecutive 1-minute bars into ~$105-$140 tranches scaled by `sqrt(c_depth / $750k)` to slash constant-product pool price impact from ~13 bps per side down to ~1.5 bps per side, gated by 1-minute microstructure close location value (CLV) and bar return.
- **Zero-waste end-of-cycle unwind & guardrail pace keeper**: Gradually slices out open inventory before bar 239 to avoid lump end-of-window flatten impact and guarantee >= 20 filled trades across flat, choppy, bull, and bear 4-hour race windows.
- **100% deterministic**: Zero external dependencies (vendored `vendor/makefun-bars.ts` shim only), no network, no clock, and reproducible byte for byte.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>

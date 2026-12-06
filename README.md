# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/toandmdev/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/toandmdev/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a DefiLlama protocol snapshot, ranks every protocol that records no token by an implied launch value, and writes a static dashboard (board, filters, radar plot, detail drawer with a costed farm plan).

## Model (peer-2)

`dashboard/model.js` is the single source: `main.ts` runs it to write `board.json`, and the page runs the same file.

- **Peer multiple**: median market cap per dollar of TVL of the live tokens in the same category, shrunk toward the market median.
- **Momentum**: 7-day TVL change, clamped. **Runway**: days with no token. **Breadth**: number of chains.
- Implied value = TVL x peer x momentum x runway x breadth; airdrop pool = 8% of it; drop per $1k = pool x 1000 / TVL.
- Each farm plan picks the cheapest listed chain and states capital, weeks, gas, forgone yield and expected share.

## Run it

```sh
mkdir -p out && node main.ts --input snapshot.json --output out
```

Then open `out/dashboard/index.html`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

# Self-taught v3, round 49 (frozen 2026-12-16)

Weights: `src/bots/weights/raw-v3-r49.json`, sha256 `3d8d67f217c4bfac3fa11c6a2be70b7b898ebe770ef0c970234f73ef3f1a4250`.

## How it was made
- Code: `scripts/train/td.ts` at commit `3326b33`, bundled with `npx rolldown scripts/train/td.ts -o dist-train/tde-1.mjs -f esm -p node`.
- Start: the shipped Self-taught v2 round 274 (`src/bots/weights/raw.json`, sha256 `37f6d22a956d9730…`), copied to `td-endA/net.json`.
- League pool: `pool/snap-r254.json` … `pool/snap-r274.json` (v2 snapshots).
- Command (run 2026-12-15 20:34 UTC, 8 threads; round 49 was written about 22:30 UTC):

```
node dist-train/tde-1.mjs --out=td-endA --facts=1 --prune=1 --league=1 --mix=0.5 \
  --pool=pool/snap-r254.json,pool/snap-r259.json,pool/snap-r264.json,pool/snap-r269.json,pool/snap-r274.json \
  --lr=3e-4 --games=480 --evalEvery=5 --evalGames=240 --threads=8 --endSample=0.3 --eps0=0.05 --deadline=<ISO time>
```

`--endSample=0.3` also trains on 30% of the positions right after the bot ends its turn. Training games are not bit-for-bit reproducible across thread counts (seeds are split across workers by order of completion), so expect a similar, not identical, net.
- Training log: `train-log.jsonl`.

## How it was measured
Harness `scripts/research/plan-h2h.ts`: the candidate sits in seat `seed % 4`, the other three seats are the named opponent, and each variant plays the same seeds (paired). `z` = (games only the candidate won − games only the baseline won) / sqrt(their sum).

| Test | Seeds | Baseline v2 r274 | v3 r49 | Paired z |
|---|---|---|---|---|
| Selection run, vs 3 Hard | 371,000,000 + 0..799 | 48.6% | 52.75% | +1.84 |
| Fresh, vs 3 Hard | 372,000,000 + 0..1599 | 47.3% | 50.0% | +1.68 |
| Fresh, vs 3 Learned | 373,000,000 + 0..799 | 35.1% | 39.75% | +2.15 |

The round was picked on the selection run, so only the two fresh rows are unbiased. Pooled over both fresh runs: 515 games won only by v3, 435 only by v2, z = +2.60.
Logs: `end-eval2.log`, `confirm-hard.log`, `confirm-learned.log`.

Superseded: round 109 of the same run did better on fresh games and is the shipped Self-taught bot; see `frozen/self-taught-v3-r109/MANIFEST.md`. On those later runs round 49 measured −0.16 (vs Hard) and −2.39 (vs Learned) against v2.

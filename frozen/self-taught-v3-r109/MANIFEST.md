# Self-taught v3, round 109 (frozen 2026-12-16, shipped as the Self-taught bot)

Weights: `src/bots/weights/raw.json` (copy: `src/bots/weights/raw-v3-r109.json`), sha256 `6f6ab6e17d5a68c30265a372e8bbabd37f149a4df14f49b7ce0c11079edae7ed`.
Previous Self-taught (v2 round 274) is kept as `src/bots/weights/raw-v2-r274.json`.

## How it was made
Same run as `frozen/self-taught-v3-r49` (see its MANIFEST for code commit, start net, league pool and the full command); round 109 was written at 2026-12-16 00:44 UTC. `train-log.jsonl` is the full log of that run (rounds 0–159). Thread count for the run: 8.

## How it was measured
Harness `scripts/research/plan-h2h.ts` (paired: every variant plays the same seeds; candidate in seat `seed % 4`; three opponents of the named kind). z = (games only the candidate won − games only v2 won) / sqrt(their sum). Round 109 was never used to pick anything before its first test (eval3), so every row below is a fresh measurement.

| Test | Seeds | v2 r274 | v3 r109 | Only v3 won / only v2 won | z |
|---|---|---|---|---|---|
| eval3, vs 3 Hard | 374,000,000 + 0..799 | 50.75% | 52.5% | 179 / 165 | +0.75 |
| eval3, vs 3 Learned | 376,000,000 + 0..799 | 33.6% | 37.5% | 176 / 145 | +1.73 |
| final, vs 3 Hard | 377,000,000 + 0..1599 | 48.7% | 53.25% | 383 / 310 | +2.77 |
| final, vs 3 Learned | 378,000,000 + 0..1599 | 36.75% | 40.7% | 345 / 282 | +2.52 |

Pooled over all four: 1,083 / 902, z = +4.06. The final runs compared three candidates of the same run (r49, r109, r159); r109 was the only one above v2 on both opponents (r159: +1.77 vs Hard, −0.83 vs Learned; r49: −0.16, −2.39).
Thinking time: about 5.3 ms per move, same as v2.

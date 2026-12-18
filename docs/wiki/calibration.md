# Reading the p-map calibration

## 2026-12-18 · Historical evidence

The review of the 2026-12-17 `GhostShift-pmap-benchmark.csv` found 80 cumulative observations on Node.js 24.15.0. Each of 16 release and scenario combinations reached 1,000 calls. Adding only the final checkpoints gave 16,000 calls with expected outcomes. Correct results and rejections alone did not establish cleanup.

The historical data showed growth on all three shared signals for 7.0.2. For 7.0.3 and 7.0.5 only the already-cancelled signal still accumulated callbacks. In 7.0.6 the four final samples showed no survivors. Active cancellation used a fresh signal each time. The single survivor on the last 7.0.2 signal suggested a cleanup defect without demonstrating growth on one object. See [upstream credits](../../THIRD_PARTY_NOTICES.md).

## 2026-12-18 · Planned independent test

The review translated A01 into 4 releases × 4 scenarios × 2 isolated trials × 1,000 calls, or **32,000 calls plus controls**. Each trial would sample after 1, 10, 100, 500 and 1,000 calls.

- Classify by evidence before comparing to release expectations. Require growth across at least three increasing checkpoints on the same signal in both trials.
- After work drains, compare callback identities across two stable event-loop turns. Losing a caller’s callback fails the control even if another callback replaces it.
- Keep missing or unstable samples inconclusive. Record behavior failures separately. Listener counts cannot establish bytes saved.

Sources reviewed on 2026-12-18 included the CSV, `ghostshift-review.md` and `GhostShift-PRD.md` (BEN-01–02, DET-01–03, TST-01–03, A01–04). These were planning inputs for the [first milestone](development.md) and [independent repair](verification.md). [Index](index.md)

## 2026-12-18 · A01 result

The integrated benchmark in `GhostShift@3149a7ccb2a1` matched all 16 cases on Node.js 24.15.0. The 32 trials made 32,000 workload calls. All 64 controls passed. Each of the 80 historical observations matched twice across 160 samples. No caller callback disappeared, no sample was unstable and no functional check failed.

| Cases | What the trials showed |
| --- | --- |
| 5 with growth | All three shared-signal scenarios on 7.0.2 and the already-aborted scenario on 7.0.3 and 7.0.5 accumulated listeners. |
| 1 cleanup defect | Active cancellation on 7.0.2 left one callback on each fresh signal. |
| 10 clean | The remaining six cases on 7.0.3 and 7.0.5 and all four on 7.0.6 left no added listeners. |

The [trial](../../src/trial.ts) checks output order, exact errors and cancellation reasons, zero mapper calls for a pre-aborted signal and active cancellation after mapper entry. Controls verify that the caller’s callback survives and fires once and that mapping works without a signal. The [classifier](../../src/model.ts) requires at least three distinct listener counts with no decreases in each shared-signal trial to report growth. The [report](../../src/presentation.ts) then compares each classification and both final counts with expectations.

Run `node src/cli.ts benchmark --json` from the project root to inspect the samples. The [results table](../../README.md#calibration-results) summarizes the final counts.

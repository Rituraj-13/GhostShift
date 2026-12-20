# Independent repair and verification

## 2026-12-18 · Planned evidence

The kickoff review identified three checks beyond [calibration](calibration.md). These were acceptance criteria awaiting run evidence.

1. **Independent repair.** The PRD assigned observation, diagnosis and verification to three model-backed Omega agents. Tirion would receive only the approved 7.0.2 source in a disposable workspace, fresh evidence and a scoped brief. Keep later releases, reference changes and the full PRD out. Freeze a new test after it fails on the original for the intended reason. Recheck the candidate against unchanged tests and controls.
2. **Crash recovery.** Interrupt the real controller during verification after the patch checkpoint. Resume twice, retaining the run ID and patch digest across process changes. Verify that completed trials stay skipped. Reconcile any authorized remote action before retrying.
3. **Endurance.** Start the candidate clock at launch. Under the PRD defaults, 10 starts per second × 90% shared calls × one retained callback per shared call would reach the baseline’s 10,000-listener cap in about **18½ minutes**. Compare only completed, matched batches. Label later observations candidate-only. A gap or worker restart ends the continuous segment.

The review reserved a separate run for the [Night Shift unattended log](night-shift.md). Neither a short trial nor a successful restart could establish six uninterrupted hours. The plan left publication and runtime budgets subject to [owner approval](development.md).

## 2026-12-18 · Distinct quality checks

The PRD required a working Tirion Vortex integration in the repair workspace before editing. It also required a SonarQube Cloud result tied to the tested candidate before recommending review. The event’s passing gate on `main` alone would leave that candidate unverified.

Sources reviewed on 2026-12-18 included `ghostshift-review.md` and `GhostShift-PRD.md` (BEN-01, RUN-01–06, AGT-01, FIX-01–03, GATE-01–03, REC-01–04, A05–13). [Index](index.md)

## 2026-12-18 · Calibration recovery

In `GhostShift@3149a7ccb2a1`, [Omega Core 1.5.0](https://github.com/future-agi/omega) ran one local tool step per trial in a fixed order. The [workflow](../../src/workflow.ts) saved a checkpoint after each step. An independent check sent SIGKILL to the benchmark controller during the sixth trial. Three controller processes shared one run ID.

| Invocation | Trials restored | Workers launched | Total trials committed |
| --- | ---: | ---: | ---: |
| Interrupted benchmark | 0 | 6 | 5 |
| First resume | 5 | 27 | 32 |
| Second resume | 32 | 0 | 32 |

The first resume preserved all five committed records and retried the interrupted trial. The second produced identical trial records and classifications. A separate [automated test](../../tests/workflow.test.ts) uses synthetic trials and interrupts after four completed steps. See the [manual procedure](../../README.md#interrupt-and-resume).

Resume checks the private checkpoint’s checksum, original run ID, Node version, plan and workload hashes. Linux `flock` prevents concurrent resumes on the same machine. Keep raw checkpoints private.

This run tested the calibration controller. Verification of a repair, reuse of a patch across a restart and [six hours of unattended agent activity](night-shift.md) still require separate evidence.

## 2026-12-18 · Queue recovery evidence

The [queue upgrade](maintenance.md) in `GhostShift@f97c56db9f1e` superseded the planned library patch for this demonstration. A separate **offline** rehearsal stopped the real controller during the sixth stage after one batch had reached disk. The first restart retained five stage results, three handoffs, the calibration ID and the exact candidate manifest hash. It ran a new six-second endurance segment with 180 calls before verification. The previous partial log remained separate.

The second restart restored seven stages and produced the same decision. The live shift separately demonstrated a completed replay with four existing receipts and zero additional calls. Neither check established recovery of an in-flight model request. The implementation blocked uncertain live requests to prevent duplicate charges. See the [rehearsal instructions](../../README.md#interrupt-and-resume).

## 2026-12-20 · Separate segments

The [free integration decision](quality.md#2026-12-20--free-integration-policy) superseded the proposed Vortex prerequisite for the local queue workflow. The existing production and review restrictions stayed in place.

In `GhostShift@1f98bc5f8bf1`, a stop after the first candidate batch left five completed stages. The next offline invocation restored those five and produced a separate six-batch segment. A second resume restored all seven stages with the same decision. Neither resume created an overnight timeline. A [synthetic test](../../tests/endurance.test.ts) checked the validator against 21,600 rows and rejected a segment one millisecond short. Only the separate [rehearsal](night-shift.md#2026-12-20--overnight-rehearsal) exercised the service.

## 2026-12-20 · Interrupted package comparison

On `GhostShift@908814a40454` an offline service rehearsal stopped immediately after the first package decision. Recovery restored five stages and the ms review. The remaining comparison ran once. Both logs were preserved with separate 20-batch and 60-batch segments. The recovered decision included two local recommendations and three rejected upgrades. Its exported manifest diff passed `git apply --check`. No model calls were made.

The [instructions](../../README.md#interrupt-and-resume) separated diagnostic recovery from the [official attempt](night-shift.md).

## 2026-12-20 · Review memory

[GhostShift@543064335ab3](https://github.com/Rituraj-13/GhostShift/commit/543064335ab3aea28dad43a921cf0cfe618827dc) passed 130 tests. An offline monitored rehearsal ranked display packages after 20 readings. The [review order](../../README.md#prepare-an-uninterrupted-night-shift) used matching findings, observed failures and confirmed prior rejections. A matching rejection prompted a search for counterevidence. Mode, duration, revision, findings, measurements, tests and pins constrained reuse. Approvals still needed new trials. Public reads could retry transient failures twice. Uncertain model dispatches remained blocked.

## 2026-12-20 · Partial improvement

In a monitored diagnostic on `GhostShift@ba91453e5ea3` the Investigator proposed 7.0.3 because it improved three paths. The Verifier described 7.0.6, which passed all four. The host stopped before applying either edit because the proposed pin differed from the independently measured eligible release. The two smaller versions remained useful [counterexamples](maintenance.md). All 130 tests had passed on main and its two-pin snapshot. A real model surfaced the discrepancy.

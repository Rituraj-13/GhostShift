# Queue maintenance

## 2026-12-18 · Narrowing the repair

Following repeated interruptions to the original project, the owner requested a practical alternative for Night Shift. The local implementation in `GhostShift@f97c56db9f1e` superseded the library-editing proposal for this demo. It retained the [calibration](calibration.md), three model-backed roles and crash recovery. The host updated the dependency pin and lockfile in an isolated copy of the [queue](../../examples/queue/queue.mjs). It left the repository’s sample unchanged. No arbitrary target or model-authored program was accepted.

## 2026-12-18 · Observed results

The live run of `GhostShift@f97c56db9f1e` on Node 24.15.0 made four Tirion requests across three Omega roles. The Observer reproduced the cleanup failure, the Investigator challenged the smaller releases, and the Verifier authorized the pin trial and checked its result. Every accepted handoff had one provider attempt. Vortex status was unavailable. Review and publication stayed closed.

| Evidence | Result on 2026-12-18 |
| --- | --- |
| Benchmark | 32 trials × 1,000 operations. All 16 release and scenario pairs matched. |
| Queue regression | One added callback on each of four paths on 7.0.2, none on 7.0.6. Queue and regression source hashes matched between copies. |
| Rejected alternatives | 7.0.3 and 7.0.5 each retained 1,000 callbacks on the pre-aborted signal in both trials. |
| Endurance diagnostic | One candidate worker completed 300 calls in 10 batches over 10,001 ms. All drains were clean. |
| Completed replay | All seven stages restored. The decision digest and four receipts were unchanged. |
| Clean installation | All 45 tests passed. The compiled offline CLI also finished a three-second, 90-call run. |

The [report screenshot](../morning-brief.png) showed the live result. The local decision had SHA-256 `c23e0d10d6b293e0e3d31992abe5ed39cdd09af6577bfa8cd2549d4409a76fbe`. Its companion records stayed under the ignored run directory. See the [quickstart](../../README.md#quickstart), [recovery evidence](verification.md) and [Night Shift checklist](night-shift.md).

## 2026-12-18 · Limits on interpretation

In `GhostShift@f97c56db9f1e` the [endurance worker](../../src/endurance-worker.ts) tested only the clean candidate. Each second it exercised 30 queue operations. The [controller](../../src/endurance.ts) checked the log for missing batches, gaps above five seconds, PID changes and unexpected counts. A restarted workload began a fresh segment. The short run provided no six-hour result, no retained-byte estimate and no production recommendation.

[Index](index.md)

## 2026-12-20 · Monitored shift

In `GhostShift@1f98bc5f8bf1`, the [rehearsal](night-shift.md#2026-12-20--overnight-rehearsal) exercised the seven-stage workflow on the sample queue. The Observer, Investigator and Verifier used deterministic decisions for all four handoffs. One worker completed 60 batches in 60,001 ms with a maximum of zero added listeners. The [launcher](../../src/night.ts) labeled the evidence `offline-rehearsal`. The [recovery test](verification.md#2026-12-20--separate-segments) confirmed that resuming a diagnostic produced no overnight timeline.

## 2026-12-20 · Three applications

The owner requested multiple applications and scheduled work. In `GhostShift@908814a40454`, the [overnight review](../overnight/spec.md) superseded the queue-only plan for monitored shifts. The Observer examined queue behavior. The Investigator could submit an exact dependency edit or decline a change. The Verifier checked trial eligibility and final results. The two additional Investigator decisions compared signed duration handling in ms and memory formatting in bytes. A typed edit could change only a tested example pin. A local manifest diff and disposable npm lockfiles remained separate from the published project.

The [offline interruption exercise](verification.md#2026-12-20--interrupted-package-comparison) corrected two failing checks in ms and found no benefit from changing bytes. Its dashboard and review distinguished these outcomes from the [live diagnostic](night-shift.md#2026-12-20--model-backed-diagnostics).

## 2026-12-20 · Before and after the proposal

In `GhostShift@79267531afe1`, GhostShift ran every alternative release in a disposable preview, removed the previews, then supplied their measurements and test hashes to the agents. The Verifier authorized a fresh trial of Tirion’s proposed p-map 7.0.6 pin. It matched its preview, down to the regression and manifest digests. The [live diagnostic](night-shift.md#2026-12-20--verified-live-diagnostic) ran 1,800 queue operations with a maximum of zero added listeners after drain. The two lower releases still retained callbacks on a signal cancelled before work.

The Investigator also proposed ms 2.1.3. It fixed two signed-offset cases and resolved 59 failed parses across 60 real workload readings. Both bytes releases passed every display check, so the agent declined that change. The two proposed pins were exported in a manifest diff that passed `git apply --check`. No example pin on main was changed.

## 2026-12-20 · Repository discovery

[GhostShift@543064335ab3](https://github.com/Rituraj-13/GhostShift/commit/543064335ab3aea28dad43a921cf0cfe618827dc) added [offline inventory](../../README.md#inspect-a-repository), optional release discovery for a selected public npm package and disposable checks of one selected test script. In the [rollout application](../../examples/rollout/window.test.mjs), both semver 7.6.1 and 7.6.3 passed all four assertions. The agents recommended the patch for compatibility review. They did not report a failure fixed. A separate test exercised a failed first upgrade and a passing alternate. See [release selection](development.md#2026-12-20--release-selection).

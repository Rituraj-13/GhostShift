# GhostShift · judge walkthrough

**Start with the upgrade that looked safe.** A successful queue job on p-map 7.0.5 can finish cleanly. Cancel it before submission and the same release retains callbacks. The [regression](../wiki/calibration.md) measures listener identities. It makes no claim about the number of bytes retained.

## Reproduce the decisions

On Linux with Node 24, from a full checkout, run the following. The test suite and the local demo use no model allowance. The last command reads public GitHub and SonarQube evidence.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm run check
npm run demo
npm run candidate -- check-public 1
```

Open the printed report and compare 7.0.5 with 7.0.6 on the already-aborted path. The [full diagnostic](../../README.md#prepare-an-uninterrupted-night-shift) additionally samples signed offsets and memory display, runs the [rollout script](../../examples/rollout/window.test.mjs), and produces the morning handover.

| Evidence | What to check |
| --- | --- |
| [Draft #1](https://github.com/Rituraj-13/GhostShift/pull/1/files) | Only p-map and ms. The repository compatibility trial and the rejected bytes change stay outside the PR. |
| [Candidate checks](../../tests/candidate.test.ts) | A stale base, edited file, missing check or mismatched analysis holds review. On December 21 the live check held the original draft after main changed to [f07bba2](https://github.com/Rituraj-13/GhostShift/commit/f07bba2eb1f8508aaf4321c19e8515770188da5a). |
| [Crash tests](../../tests/handoff.test.ts) | Force interruption after a provider stub returns. Restarting applies the saved result once. An unknown result blocks further spend. The [package trial test](../../tests/portfolio.test.ts) checks that validated evidence can be restored without running the script again. |
| [Discovery and repeat](../../tests/watch.test.ts) | The preferred patch fails in a controlled fixture. A same-major fallback passes. A later changed test invalidates the saved proposal even when the exit code is zero. |
| [Morning brief](../../src/brief.ts) | Read the proposed action, holds, evidence and role counts. The exact comparison checks the patch, current analysis, PR ancestry, candidate tree, check producers and head SHA. Same files from a later shift do not imply authorship of an earlier commit. |

## Tirion and SonarQube

Tirion generated the [read-only CI workflow](../../.github/workflows/verify.yml) from a bounded request using the workspace build role. The [first run](https://github.com/Rituraj-13/GhostShift/actions/runs/50718494587) tested the existing baseline. The [integrated run](https://github.com/Rituraj-13/GhostShift/actions/runs/50718997241) exercised scheduling, recovery and the handover. Tirion also drafted the [printable renderer](../../src/handover.ts). Codex connected the measured results, limited links to the project, and added report validation.

SonarQube found [two implicit sorts](https://sonarcloud.io/project/issues?id=Rituraj-13_GhostShift&issues=AaKTC8QpJ7EgO8WEZQyv%2CAaKTC8QpJ7EgO8WEZQyw) in [the original inventory implementation](https://github.com/Rituraj-13/GhostShift/blob/543064335ab3aea28dad43a921cf0cfe618827dc/src/repo-scan.ts#L55). The [first fix](https://github.com/Rituraj-13/GhostShift/compare/5430643...22b93b8) used the host locale. For the follow-up, Tirion received those two S2871 findings, the historical source and the current implementation. It produced [a shared explicit comparator](../../src/inventory-order.ts). Both [call sites](../../src/repo-scan.ts) now use the same English numeric ordering and a deterministic fallback. The [inventory test](../../tests/inventory.test.ts) exercises numbered scripts and workspace paths. No rule or quality threshold was changed.

## Two short rehearsals

Two offline runs on [f07bba2](https://github.com/Rituraj-13/GhostShift/tree/f07bba2eb1f8508aaf4321c19e8515770188da5a) on December 21 each recorded 60 worker batches, 1,800 queue operations and zero model calls. At 03:10:20 UTC the first plan assigned an investigation of bytes. At 03:11:36 UTC the second assigned a reassessment, asking for evidence against the earlier rejection. Both kept 3.0.0. Both versions passed every display reading, so there was no measured improvement.

To repeat this on the bound machine, run `npm run night:rehearse` twice on unchanged main and compare `portfolio.plan.queue` in each private `decision.json`. A prior confirmed rejection can already affect the first plan. No core decision passes from a rehearsal to a live shift.

The official interval needs its own uninterrupted live worker and final verdict. Preserve the raw evidence privately. A resumed diagnostic demonstrates recovery only. See the [event checklist](../wiki/night-shift.md) and [scope and credits](../../README.md#scope-and-credits).

## Implementation checklist

- [Bind the run to a reviewed draft](issues/08-draft.md)
- [Run one configured repository inside the shift](issues/09-watch.md)
- [Resume completed work and handle uncertainty](issues/10-recovery.md)
- [Put human decisions first](issues/11-handover.md)

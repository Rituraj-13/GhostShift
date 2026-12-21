# Publication and quality checks

## 2026-12-19 · Repository and authorization

The owner approved public release of the tracked GhostShift project under MIT and a free SonarQube Cloud and Tirion Vortex connection limited to this repository. That approval superseded the earlier publication restriction for the [project](https://github.com/Rituraj-13/GhostShift) only. The owner deferred the six-hour live run. The [queue trial](maintenance.md) remained local.

The publication check compared every commit’s Git tree before and after assigning GitHub no-reply author and committer addresses to the public history. GitHub recognized the MIT license in `GhostShift@bcc24cda16d0`. These public commits preserved the code referred to in the earlier wiki pages.

| Earlier local ID | Public ID | Milestone |
| --- | --- | --- |
| `3149a7ccb2a1` | [a3f0878e7199](https://github.com/Rituraj-13/GhostShift/commit/a3f0878e7199) | Calibration |
| `f97c56db9f1e` | [251485a393ca](https://github.com/Rituraj-13/GhostShift/commit/251485a393ca) | Queue maintenance |
| `2f2722d` | [34e71b0b297b](https://github.com/Rituraj-13/GhostShift/commit/34e71b0b297b) | Quality checks |

## 2026-12-19 · Verification boundaries

In `GhostShift@34e71b0b297b`, [the CLI](../../src/quality.ts) compared a clean checkout with the public GitHub tree. The [Cloud reader](../../src/cloud-gate.ts) checked the latest main revision and queried the specific analysis ID. [Tirion](../../src/tirion.ts) reported connection state and checked the selected project and available analysis tool. These checks made no model calls. The integration tests used simulated service responses, and all 55 tests passed. Before Cloud sign-in, the actual readiness check correctly reported a missing Cloud result and disabled Vortex.

The [automatic analysis settings](../../.sonarcloud.properties) in `GhostShift@bcc24cda16d0` identified source and test directories without any quality gate override. [SonarQube’s guide](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/automatic-analysis) and [Tirion’s reference](https://www.tirioncode.com/reference/extending/vortex/) distinguished a published branch analysis from a review of the files changed during a coding task.

[Night Shift checklist](night-shift.md) · [Index](index.md)

## 2026-12-19 · Live service checks

SonarQube Cloud imported only GhostShift into the free organization. Automatic import of future repositories was off. The first scan of [e80e0d5](https://github.com/Rituraj-13/GhostShift/commit/e80e0d5) recorded six findings and returned `NONE` for the baseline. The project kept the default **Sonar way** gate throughout.

The fixes in [GhostShift@8dbbca0a466b](https://github.com/Rituraj-13/GhostShift/commit/8dbbca0a466b) addressed process lookup, temporary directories, error handling and data flowing from service responses into URLs and output. SonarQube analysis `0a5715c7-1773-4953-a864-f00268ea9f35` returned `OK` for the exact public revision. All five evaluated conditions passed, none were ignored, and GitHub recorded a successful SonarCloud Code Analysis check. One new style finding requested `Number.NaN`.

Tirion authenticated to SonarQube Cloud EU and discovered 16 MCP tools, including the project quality gate lookup. Its separate Vortex availability check reported that this organization lacked the entitlement. No paid plan or trial was started. [Tirion’s availability reference](https://www.tirioncode.com/reference/extending/vortex-details/) explains why a saved connection can coexist with disabled Vortex.

## 2026-12-20 · Free integration policy

The owner made Vortex optional for GhostShift. This superseded the combined Vortex requirement recorded above and the original Vortex prerequisite for the [local experiment](verification.md). The owner kept SonarQube Cloud mandatory and deferred the actual live run.

[GhostShift@1f98bc5f8bf1](https://github.com/Rituraj-13/GhostShift/commit/1f98bc5f8bf1b8a2090def9941e15135b2494adc) passed the unchanged Sonar way gate on public main. Analysis `ff93e091-64ab-4ed3-bba8-3faa770a39d3` passed all five conditions with none ignored. The project had zero open issues and GitHub showed a successful SonarCloud check. The clean checkout matched the public tree. The [quality command](../../src/quality.ts) treated disabled Vortex as advisory by default. The optional `--require-vortex` flag preserved the stricter check.

The [preflight](../../src/preflight.ts) pinned the public GhostShift project in the EU region. A local candidate still had no authorization for review or deployment. See the [rehearsal](night-shift.md#2026-12-20--overnight-rehearsal).

## 2026-12-20 · Issue triage

In `GhostShift@908814a40454`, the [Cloud reader](../../src/sonar-actions.ts) checked the main analysis on each side of an unresolved-issue query. [Routing](../../src/routing.ts) ordered the review queue by applicable finding count and held affected edits. The preflight observed zero open issues and analysis `71b5c9e6-c3c9-4a4d-9ed0-0d26551791c2` passed all five conditions. Nonempty finding cases were exercised with [test data](../../tests/sonar-actions.test.ts). The main gate supplied project evidence only. Review of a candidate still required its own analysis.

## 2026-12-20 · Diagnostic revision

The [live diagnostic](night-shift.md#2026-12-20--verified-live-diagnostic) used public `GhostShift@79267531afe1`. SonarQube analysis `dce598c5-5a2a-46aa-b949-83c3d2eb3815` passed all five conditions and ignored none. GitHub reported success on that revision. The unresolved-issue query returned zero and the agents continued. Vortex stayed disabled. A candidate still needed its own quality result before publication or merge.

## 2026-12-20 · Draft review

[GhostShift@543064335ab3](https://github.com/Rituraj-13/GhostShift/commit/543064335ab3aea28dad43a921cf0cfe618827dc) added [draft verification](../../README.md#review-the-draft) for the two example pins. The owner authorized one unmerged draft on this repository with no reviewer requests. This superseded the earlier local-only publication decision for those edits. The [candidate command](../../src/candidate.ts) reconstructed a tree from public main and checked the PR head and SonarQube Cloud independently of the main gate. A separate command and explicit publication flag were required to open the draft.

## 2026-12-20 · Quality recheck

The gate blocked `GhostShift@543064335ab3` with eleven findings. [GhostShift@22b93b8d7d43](https://github.com/Rituraj-13/GhostShift/commit/22b93b8d7d434c5e0be327be0b07a4af35638f9a) constrained directory selection, moved reports to private files, read the known candidate ref instead of constructing API paths from responses, and isolated the npm runtime. The unchanged gate passed all five conditions with zero unresolved findings. The full suite passed 130 tests. A fresh [rollout check](maintenance.md#2026-12-20--repository-discovery) used three Tirion requests. Its test identity and diff matched an independent npm trial.

## 2026-12-21 · Independent check producers

[GhostShift@e1e14ed](https://github.com/Rituraj-13/GhostShift/commit/e1e14edaa3e64c986b3dbea18971f1c4d10b229f) ran the first [read-only GitHub Actions job](https://github.com/Rituraj-13/GhostShift/actions/runs/50718494587). [GhostShift@f07bba2](https://github.com/Rituraj-13/GhostShift/commit/f07bba2eb1f8508aaf4321c19e8515770188da5a) passed the suite and Cloud analysis `1e1947be-1803-4d30-8ff5-0626866efa5c` with no open findings. The stale draft was held separately. The [walkthrough](../overnight/finalist.md) explains the original S2871 fixes and Tirion follow-up.

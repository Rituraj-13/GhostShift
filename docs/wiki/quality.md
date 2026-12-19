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

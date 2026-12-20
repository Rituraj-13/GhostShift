# Development scope

## 2026-12-18 · Owner decisions

In the GhostShift kickoff conversation the owner approved `docs/wiki/` for project history. The owner authorized Tirion’s read-only integration with an existing Codex sign-in for GhostShift development prompts and code through ChatGPT. That approval excluded metered API keys, unattended runtime spending and publication. Keep credentials and private transcripts outside the repository.

## 2026-12-18 · First milestone

The kickoff review selected [A01 calibration](calibration.md) first. The brief called for Tirion to build a local Node.js 24 CLI in strict TypeScript with prerequisite checks, a reproducible benchmark and tests against four pinned releases. Codex assisted with planning, setup and review. The [event rules](night-shift.md) required disclosure of additional AI tools.

The plan limited this step to known controls. For any external target the PRD required network isolation, bounded resources and a worker without service credentials. The [Node 24.15.0 permissions guide](https://nodejs.org/download/release/v24.15.0/docs/api/permissions.html) warned that runtime permissions alone could not contain untrusted code.

Sources reviewed on 2026-12-18 included the owner’s kickoff decisions, `ghostshift-review.md` and the 2026-12-17 `GhostShift-PRD.md` (SCP-01–03, SAFE-02–04, A01). See also [repair boundaries](verification.md) and the [index](index.md).

## 2026-12-18 · Implementation and checks

Tirion wrote the CLI, Omega workflow and tests in `GhostShift@3149a7ccb2a1`. The initial benchmark and workflow builds succeeded. Two early follow-ups stopped before completion. A later Tirion run finished the integration. Codex supported planning, setup, review, independent verification and documentation.

Early checks found that malformed worker fields could pass validation, missing controls could discard other results and the compiled CLI could look in the wrong directory. The [regression tests](../../tests/qa.test.ts) cover these cases. A clean installation also exposed a test that assumed a checkpoint directory already existed. After the test was corrected, `npm run check` built the project and passed **24 of 24 tests** with none skipped in a fresh copy on Node.js 24.15.0.

The [controller](../../src/cli.ts) passes only `LANG` and `TZ` to each worker. It limits V8 old space, combined output and elapsed time. Workers retain OS access, so the [quickstart](../../README.md#quickstart) covers only the four trusted controls.

## 2026-12-18 · Local live experiment

The owner later authorized a local-only experiment with an existing ChatGPT sign-in, up to 12 model invocations and continued production restrictions. This superseded the earlier runtime restriction for that experiment only. Automatic approval review declined a separate 23-request coding session. The live verification used four calls. No publication or continuing unattended spend was authorized by that decision.

In `GhostShift@f97c56db9f1e`, Tirion contributed the [agent roles](../../src/crew.ts), [provider bridge](../../src/tirion.ts) and tests. Codex contributed integration, the queue example, endurance workload, reporting, testing and documentation. The [local experiment](maintenance.md) used zero metered API keys. The offline demo used a deterministic provider, identified separately in both reports.

## 2026-12-19 · Publication scope

The owner explicitly authorized the [public MIT release and service integrations](quality.md) for GhostShift alone. This superseded the initial restriction for publishing this project. The owner left the overnight run for later.

## 2026-12-20 · Rehearsal scope

The owner chose free integrations and asked for [overnight preparation](night-shift.md#2026-12-20--overnight-rehearsal). Codex added the optional Vortex policy, preflight, service launcher and run evidence in `GhostShift@1f98bc5f8bf1`. All 74 tests passed. The rehearsal made zero model calls. The earlier experiment’s approval did not start an overnight attempt.

## 2026-12-20 · Expanded review

The owner requested all six improvements in the [overnight plan](../overnight/spec.md). For `GhostShift@908814a40454`, Tirion generated TypeScript for the pin proposal contract, finding-based routing and display checks using the approved account. Codex reviewed and integrated these changes, implemented the data sources, scheduling, package trials, dashboard, documentation and tests, and exercised the [recovery workflow](verification.md#2026-12-20--interrupted-package-comparison). The scope excluded paid integrations and the official six-hour launch.

## 2026-12-20 · Release selection

In [GhostShift@543064335ab3](https://github.com/Rituraj-13/GhostShift/commit/543064335ab3aea28dad43a921cf0cfe618827dc), Tirion contributed the repository agent instructions and the retry policy for idempotent reads. The first Observer stopped because it received the baseline without an eligible release. With the allowed release supplied, Observer chose investigation, Investigator proposed semver 7.6.3, and Verifier approved local review. The three requests used the existing ChatGPT profile. The proposed lockfile and manifest patch matched a separate test run byte for byte. The source and manifest checksums remained unchanged. See [repository discovery](maintenance.md#2026-12-20--repository-discovery).

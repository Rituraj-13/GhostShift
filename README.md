# GhostShift

[![SonarQube Cloud quality gate](https://sonarcloud.io/api/project_badges/measure?project=Rituraj-13_GhostShift&metric=alert_status)](https://sonarcloud.io/project/overview?id=Rituraj-13_GhostShift)

[![Free regression suite](https://github.com/Rituraj-13/GhostShift/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/Rituraj-13/GhostShift/actions/workflows/verify.yml)

**Which dependency updates should you actually ship?** GhostShift runs a Node.js queue, tests failure paths and gives maintainers a short list of changes with evidence. In the Night Shift run, two of five upgrades earned a review. The agents rejected the other three.

**[Morning brief](https://github.com/Rituraj-13/GhostShift/releases/download/night-shift-2026/Morning-brief.pdf) · [Interactive six-hour replay](https://github.com/Rituraj-13/GhostShift/releases/download/night-shift-2026/GhostShift-evidence.zip) · [Raw run log](runs/night-shift-2026/night.jsonl) · [Judge walkthrough](docs/overnight/finalist.md) · [Two proposed edits](https://github.com/Rituraj-13/GhostShift/pull/1/files)**

## Six uninterrupted hours on one worker

**21 December 2026 · 12:22:53–18:22:53 IST** · [Tested source](https://github.com/Rituraj-13/GhostShift/tree/b8270a340851f263edc858ca3d487df71dbfac46) · [Evidence release](https://github.com/Rituraj-13/GhostShift/releases/tag/night-shift-2026)

| Queue operations | Batches | Minutes recorded | Restarts | Tirion calls | Extra listeners after drain |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 648,000 | 21,600 | 360 | 0 | 9 | 0 |

The trap was **p-map 7.0.5**. A thousand successful jobs left no extra listeners. Cancel before submission and the same release left 1,000 attached to the shared signal. The result repeated. A success-only test would have missed it.

[Observer, Investigator and Verifier](src/crew.ts) run on Omega. Tirion proposes the exact pin. GhostShift reruns the unchanged test in a fresh copy, checks SonarQube findings and compares the proposed files with an independently checked draft. Maintainers decide what ships.

| Decision | What the shift found |
| --- | --- |
| **Review** [p-map 7.0.2 → 7.0.6](examples/queue/queue.mjs) | All four paths cleared twice. The sustained worker found no extra abort listeners after any batch drained. |
| **Review** [ms 2.0.0 → 2.1.3](examples/ms/regression.mjs) | Signed offset failures fell from 21,599 to zero across 21,600 readings. |
| **Reject** p-map 7.0.3 and 7.0.5 | Both retained 1,000 listeners per early cancellation trial. |
| **Skip** [bytes 3.0.0 → 3.1.2](examples/bytes/regression.mjs) | Both versions handled every memory reading. There was no measured benefit. |

**What needs a human?** Review the two pins in [draft #1](https://github.com/Rituraj-13/GhostShift/pull/1/files). The shift matched an existing draft at [c0fe046](https://github.com/Rituraj-13/GhostShift/commit/c0fe04687d8c81c7e01447a4c0779f950ff2af48). Both checks passed on that revision. Nothing was merged or deployed by the agents. The separate [semver rollout](examples/rollout/window.test.mjs) passed two compatibility trials and needs its own candidate gate. The listener benchmark does not quantify heap savings.

<details>
<summary>See the one-page handover</summary>

![GhostShift handover showing two upgrades to review, three rejected and the separate rollout](docs/overnight/morning-brief.png)

</details>

Extract the [offline replay](https://github.com/Rituraj-13/GhostShift/releases/download/night-shift-2026/GhostShift-evidence.zip) and open **index.html**. Select a minute or jump to an hourly decision. In the extracted GhostShift-evidence folder, run `python3 verify.py` and `sha256sum --check SHA256SUMS`. The [verification result](https://github.com/Rituraj-13/GhostShift/releases/download/night-shift-2026/verification.json) records original commit IDs and the worker log digest. Use [current draft checks](#review-the-draft) for later revisions.

[Run the demo](#quickstart) · [Stop and resume](#interrupt-and-resume) · [Inspect a repository](#inspect-a-repository) · [Plan a full shift](#prepare-an-uninterrupted-night-shift) · [Tirion and SonarQube](docs/overnight/finalist.md#tirion-and-sonarqube) · [Tool credits](#scope-and-credits)

## Quickstart

Use Linux, Node.js 24.x, npm, a writable local filesystem and util-linux `/usr/bin/flock`. The reference run used Ubuntu 26.04 LTS. Run these commands from the project root.

```sh
npm ci --ignore-scripts
node src/cli.ts doctor
npm run demo
```

Open the printed `.ghostshift/runs/<shift-id>/report.html`. The standalone queue demo runs real measurements and the Omega workflow with deterministic decisions. It makes zero model calls. It works without Tirion, credentials or downloads after installation.

The original example stays pinned to 7.0.2. Inspect the before and after copies, including their npm lockfiles, in `.ghostshift/shifts/<shift-id>/<version>/`. In a copy, `node regression.mjs` emits the counts and exits 1 for retained listeners or 0 for a clean result. Preserve the originals in the checkpoint directory for resume.

## Live Omega agents

| Agent | Job | Evidence required |
| --- | --- | --- |
| Observer | Decide whether to investigate | Repeated baseline counts and caller callback controls |
| Investigator | Explain why a smaller update fails | Queue code, the manifest, the Observer’s finding and all 16 benchmark cases |
| Verifier | Authorize a local trial, then independently check it | Matching regression test hashes, preserved behavior, zero added listeners and any requested endurance data |

Each role runs through [OmegaRuntime](src/crew.ts). The [workflow](src/maintenance.ts) validates identities, references and actions. In monitored shifts, the Investigator supplies a typed dependency edit. The host independently selects the eligible pin and rejects a disagreement. The standalone queue demo uses host selection. It requires a unique clean release across the complete benchmark, reproduces the original defect and runs the unchanged regression with the new pin. A missing measurement, failed control or agent hold keeps the shift from passing.

Live mode requires an already authorized Tirion workspace. The bridge uses the Linux executable at `$HOME/.local/bin/tirion`. Install a regular file owned by your user with no group or public write access. The tested setup used Tirion 0.5.0.983 with an existing ChatGPT sign-in via the Codex integration and the workspace build role `profile:chatgpt/gpt-6.1-sol`. Run `tirion config explain roles.build --json` locally from the project root to check the role. Other profiles are unsupported. Never commit settings, tokens or provider transcripts.

The following command **uses your ChatGPT allowance**. It sends structured sample evidence, the small queue source and manifest, and prior handoffs to the model. Each request runs through a fresh, tool-free [Tirion session](src/tirion.ts). The live run on December 18 used four requests. The limit includes format corrections and persists on resume. The CLI accepts 1–10 requests, with at least four needed to finish.

```sh
node src/cli.ts shift --local --max-calls 6 --soak-seconds 10
```

The report directory contains `report.html`, a portable `report.md`, `decision.json`, `events.jsonl` and a separate batch log when requested. The local verdict covers the queue sample only. Production, review and publication stay blocked. A Vortex status check alone cannot clear them.

## SonarQube Cloud and Vortex

[GhostShift on SonarQube Cloud](https://sonarcloud.io/project/overview?id=Rituraj-13_GhostShift) tracks the public `main` branch. A first analysis can establish a baseline with status `NONE`. The check requires an explicit `OK` for the current GitHub revision.

**SonarQube Cloud is required for the overnight launch. Vortex is optional.** The free organization supports the Cloud gate and Tirion’s SonarQube MCP connection. GhostShift reports Vortex availability separately. See the [verification record](docs/wiki/quality.md#2026-12-19--live-service-checks).

Run the integration check from a clean checkout. It uses public, read-only APIs and the local Tirion connection. It does not start a shift, call a model, upload source or change the gate.

```sh
npm run quality
npm run --silent quality -- --json
```

The check compares the clean checkout tree with [GitHub main](https://github.com/Rituraj-13/GhostShift/tree/main), checks that SonarQube’s latest main analysis names that exact commit, and looks up its gate by analysis ID. Exit 0 means all required checks passed. Exit 1 means a required check failed or evidence was unavailable. Exit 2 means invalid options. For an installation with Vortex, `npm run quality -- --require-vortex` also requires the correct project binding and the `vortex_analyze_changes` tool.

For a new installation, import **only GhostShift** into [SonarQube Cloud](https://docs.sonarsource.com/sonarqube-cloud/getting-started/github). Use [automatic analysis](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/automatic-analysis) with the existing event gate. The [scope file](.sonarcloud.properties) identifies `src` and `examples` as sources and `tests` as tests. This method does not ingest coverage reports. Avoid running a second scanner alongside it.

If Vortex is available, open Tirion in the repository and select `/config vortex`. Use the browser sign-in and select the same Cloud organization and project. Run `tirion vortex status` to confirm availability. For a different project key or region, set `SONAR_PROJECT_KEY` and `SONAR_REGION` (`eu` or `us`) for the standalone quality check. The overnight preflight always checks `Rituraj-13_GhostShift` in `eu`. Keep credentials in Tirion’s protected storage.

Vortex readiness reports that analysis is available. A completed [Vortex review](https://www.tirioncode.com/docs/vortex/) has its own record in Tirion. The queue agents use isolated, tool-free model sessions and never receive the SonarQube token. The GitHub gate applies to the published commit, separately from any disposable candidate workspace.

## Inspect a repository

The first command lists direct dependencies, scripts, npm workspaces and locked versions offline. The second sends the chosen public package name to npm and ranks up to two stable candidates. The third tests the baseline and the preferred release, then tries the alternate if needed. Each command prints the location of its private `review.json` in GhostShift’s `.ghostshift/runs` folder.

```sh
npm run inventory -- examples/rollout
npm run inventory -- examples/rollout --package semver
npm run inventory -- examples/rollout --package semver --test-script test:rollout
```

Use `--workspace packages/worker` to select a discovered workspace. Tests require an npm v2 or v3 lockfile, public dependencies and a passing baseline. **Only run scripts you trust.** Installation can contact the public registry for the dependency graph. Installation hooks and pre/post scripts are disabled. The selected test still executes on your machine. Each trial gets a fresh copy with a 100 MiB source limit and a 90-second timeout per command. Unsupported sources or a missing install hold the proposal.

For a different repository, change into its directory and run `node /path/to/GhostShift/src/inventory.ts .` using the actual script path. The CLI accepts the working directory or a visible subdirectory. It rejects absolute paths, parent traversal and symlinked targets. Keep the GhostShift installation separate from the project being tested.

For an exact pin, ask Observer, Investigator and Verifier to review the results using up to three Tirion requests. Use the private folder printed by the command in place of `review-ID`.

```sh
npm run assess -- examples/rollout --package semver --test-script test:rollout --patch --tirion
git apply --check --directory=examples/rollout .ghostshift/runs/review-ID/proposal.patch
```

Only the selected name, versions, test identity, outcomes and handoff metadata go to the model. A verified decision exports the manifest and lockfile diff locally. The December 20 trial of the [rollout policy](examples/rollout/window.test.mjs) selected semver 7.6.3 from 7.6.1. Both passed the same stable-release and prerelease checks. This is a compatibility result on the selected tests. The three core applications require a measured improvement. A separate [watchlist](watchlist.json) brings the rollout job into the monitored schedule. It accepts up to eight ordered, explicitly trusted projects and selects the first with an eligible update. The script runs with local user permissions. Review the project, script, exact public dependency and lockfile before opting in. Changing the watchlist for a monitored run requires a newly analyzed main revision.

The inventory command can also export a review patch with `--patch`. For locked caret or tilde ranges this proposes switching to an exact version. Check `proposal.spec` and `proposal.from` for the original range and installed version. The agent command requires an exact initial pin.

## Review the draft

The [drafts on GitHub](https://github.com/Rituraj-13/GhostShift/pulls) provide a separate review step after a completed live diagnostic or shift. Verify one with a recent full clone of this repository.

```sh
git fetch origin main
npm run candidate -- check-public 1
```

This read-only check verifies the draft, expected ancestry, exact two-file tree, no-reply identity, GitHub Actions tests and SonarQube Cloud verdict for the same head. The workflow uses a read-only token and installs locked dependencies without lifecycle scripts. It holds if the data is missing, the base has moved or the checks disagree. If GitHub reruns tests after a draft reopens, every matching test must pass on that draft commit with distinct check and suite IDs. The verifier still requires a single SonarQube verdict for the draft.

Maintainers can run `npm run candidate -- prepare <shift-id>` to reconstruct the proposed commit privately. The separate `open <shift-id> --publish-draft` action requires an explicit publication decision, the owner's GitHub CLI login, the same clean main analysis and the exact verified p-map and ms edits. The draft branch is single-use. The strict `check <shift-id> <pr-number>` command requires the original commit. A later shift can independently reconstruct the same files. Run `npm run candidate -- compare <shift-id> 1` to verify this separate provenance against the saved log, checkpoint, patch, current analysis, PR tree and checks. The draft may incorporate the new main as a second parent. No command merges a PR or requests a reviewer.

## Prepare an uninterrupted night shift

Use a Linux desktop session with a running systemd user manager and permission to inhibit sleep. Keep the machine plugged in, online, logged in and the lid open. Leave the checkout and dependencies unchanged until the shift finishes. The [launcher](scripts/night.sh) uses temporary user services. Closing the terminal after a live launch leaves the service running. Logging out, rebooting or forcing suspend can interrupt it.

| Command | What happens |
| --- | --- |
| `npm run preflight` | Tests the sleep blocker, Node and package pins, Omega, locking, private storage, Tirion role, local ChatGPT sign-in and the exact main gate. No model request. |
| `npm run night:rehearse` | Repeats preflight and runs all seven stages, including a 60-second workload, with deterministic decisions and zero model requests. Waits for completion. |
| `npm run night:diagnose` | Runs the real Tirion agents, the 60-second worker and the configured npm job. Uses up to nine requests from the signed-in account. |
| `npm run night:start` | Starts a background service. It rechecks readiness before any model request, including a read-only check of draft #1. The shift allows up to nine ChatGPT requests. |
| `npm run night:status` | Reads the recent live service journal. Check for a successful preflight and a fresh run ID. A service launch alone cannot establish either. |

The preflight checks the local sign-in for six hours plus 20 minutes of preparation and review time. It cannot verify remaining plan allowance or future network availability. The six core handoffs have one request each. The configured project has a separate ceiling of three. It queries public npm metadata and sends selected versions, test outcomes, test identity and handoffs through Tirion. Invalid core responses stop the run. An inconclusive repository trial holds that proposal. No metered API key, Vortex entitlement or paid trial is needed.

### What happens overnight

1. **Read the evidence.** GhostShift checks the public revision and reads unresolved SonarQube issues between two checks of the same analysis. A missing page, changed revision or blocking finding stops the run. Matching findings change review order and hold the affected change. Unrelated findings remain visible for human triage. The default gate stays intact.
2. **Choose a queue change.** GhostShift tests all three alternative releases in disposable previews using the baseline regression. Observer reviews the failure, Investigator proposes the exact pin, and Verifier authorizes a fresh trial. The result must match the selected preview, including test and manifest hashes. Live proposals come from Tirion through Omega. Every edit is limited to a named package, current version and tested alternative. No model-authored program runs.
3. **Test real measurements.** Every second the same process exercises the queue. Each elapsed time and peak resident memory reading becomes a regression input for both versions of the display packages. Decisions use the measured number of failures and the same regression file for each release pair.
4. **Adapt the review order.** Each hour the host rechecks main and its issue set. At hour two it ranks the display packages using matching findings, measured failures and confirmed past rejections. A matching rejection prompts a fresh search for counterevidence. The dashboard explains the order. Hours two and four trigger fresh decisions, and hours three and five repeat their checks independently. Hour six closes the interval for the Verifier. A diagnostic compresses each hour into ten seconds.
5. **Review a trusted project.** At hour one the [configured job](src/watch.ts) checks the baseline and tries the preferred stable patch first. A failed regression can trigger a same-major fallback. A trial needs all three roles to agree. Hour five repeats the chosen change independently and withdraws the patch on disagreement. Compatible diagnostic evidence can inform this job. The core review history stays specific to its mode and duration.
6. **Review the output.** Open `.ghostshift/runs/<shift-id>/dashboard.html` during the run. It refreshes every four seconds and shows the latest timestamp. The final [report](src/desk.ts) includes outcomes, a comparison per test, resource history, SonarQube analysis identity and recovery status. Inspect `review.md` and the accepted manifest edits in `proposals.patch`. The matching npm locks stay in the private copies. The launcher closes the original log before checking the draft. Open `handover.html` for the printable one-page summary and `candidate-gate.json` for provenance and check IDs. A held draft leaves the measurements intact and returns a nonzero status. The extra job has separate `watch.json` evidence and, when verified, a local `watch.patch`. Draft #1 contains only p-map and ms.

For the [Night Shift attempt](docs/wiki/night-shift.md), leave the agents alone through the final decision. Rehearsals and short live diagnostics cannot satisfy the six-hour requirement. A completed run records what happened on the eight pinned core versions and the discovered releases recorded for the selected project.

Look in `.ghostshift/runs/<shift-id>/` for the morning report, `night.jsonl`, `events.jsonl` and the worker’s `endurance-*.jsonl`. The condensed timeline includes the public revision, analysis ID, execution mode, stage outcomes, minute counts and final batch log digest. A successful live attempt has 360 minute records, 21,600 batches, 648,000 queue operations and a final `complete` record in `live` mode. Review the logs before sharing. Git ignores `.ghostshift/`. Only the [reviewed six-hour submission](runs/night-shift-2026/) belongs in the top-level `runs/` folder.

If the service stops, keep the original evidence. Use `npm run night:resume-diagnostic -- <id>` only for an interrupted short diagnostic. A validated core response saved before the stage commit can be replayed without another request. With no saved response, further dispatch is blocked. Confirmed package trials are checked against saved evidence without rerunning the regression. Recovery starts a fresh measurement interval. The service never restarts automatically. Start a fresh attempt for a new six-hour interval. A resumed job can demonstrate recovery separately. An emergency stop with `systemctl --user stop ghostshift-night.service` ends the current attempt.

### Short diagnostics

Add `--soak-seconds N` to a new shift to put a timed workload between the pin change and the final Verifier handoff. A single long-lived process uses p-map 7.0.6. Each second it runs 20 steady calls, a burst of seven, one mapper failure and two cancellation cases. It checks listener identities after drain and records PID, elapsed time, counts, heap and resident memory. A gap over five seconds or a change in worker identity invalidates the segment. A restart begins a fresh log.

For a short recovery rehearsal, run `npm run demo -- --soak-seconds 30`. The ordinary `shift` command supports diagnostics and recovery. Only the monitored launcher creates a fresh `night.jsonl`.

The [December 21 release](https://github.com/Rituraj-13/GhostShift/releases/tag/night-shift-2026) preserves the uninterrupted attempt. Earlier short diagnostics and the separate recovery exercise contribute no time to it.

## Benchmark only

`doctor` checks Node, pins, package metadata and entry files without loading p-map. `node src/cli.ts benchmark` starts a fresh calibration and prints a table. Reports include the command relative to the project root. **MATCH means the results agree with the baseline, including known defects.**

Add `--json` for one document on stdout with per-trial samples and expected classifications. The CLI also prints the run ID to stderr alongside warnings and diagnostics. With npm, use `--silent` to omit its banner.

```sh
npm run --silent ghostshift -- doctor --json
npm run --silent ghostshift -- benchmark --json
```

`npm run check` builds the strict TypeScript project and runs the tests. To build only, run `npm run build`. The compiled entry point `node dist/src/cli.js` accepts the same commands.

## Interrupt and resume

For a monitored rehearsal, note the run ID and interrupt during a workload after a comparison. Use `npm run night:recover -- <shift-id>` for the offline rehearsal. A separate `npm run night:resume-diagnostic -- <shift-id>` resumes a short live diagnostic and can use only its remaining model budget. Recovery checks the original mode, profile of work, package evidence and Cloud signal. It restores committed reviews and starts a new worker segment. A pending model call whose result was never committed blocks replay. Keep the original `night.jsonl` and inspect the separate recovery log. An official six-hour attempt cannot be extended by either recovery command.

### Standalone queue recovery

For a shift, start the 30-second rehearsal above. Press Ctrl+C during `[6/7] endurance`. Copy the printed **shift ID**. The first resume reuses the five completed stages, keeping the same candidate and three accepted handoffs. The second restores all seven. Inspect the two separate batch logs to see where the worker changed.

```sh
shift_id='paste-the-shift-id-here'
node src/cli.ts shift --offline --resume "$shift_id"
node src/cli.ts shift --offline --resume "$shift_id" --json
```

For a live shift use `--local` in place of `--offline`. A completed replay uses zero additional model calls. If the process stops while a live request has no committed response, the shift blocks to prevent duplicate spending. Run the crash demo and the unattended attempt separately.

### Calibration recovery

Start `node src/cli.ts benchmark` directly. Wait about a second after the run ID appears, then press Ctrl+C before the table prints. Copy the lowercase ID into the first line below.

```sh
run_id='paste-the-run-id-here'
node src/cli.ts resume "$run_id"
node src/cli.ts resume "$run_id" --json
```

Resume skips committed trials and retries any interrupted trial. In the [recovery test](docs/wiki/verification.md), a forced stop left five trials complete. The first resume ran the remaining 27. The second reported `restored` 32 and `executed` 0. These counters and elapsed time cover each invocation.

Keep checkpoints in the private, Git-ignored `.ghostshift/<run-id>/` directory on the same machine. Resume checks the plan, exact Node version and workload hashes. Stay in the same source or compiled mode. Wait for active runs to release their lock. Missing, damaged or incompatible checkpoints require a fresh benchmark. If a worker fails to start or returns malformed data, resume retries that trial.

| Exit | Meaning |
| --- | --- |
| 0 | Doctor passed, calibration matched or local shift verified |
| 1 | Completed calibration differed from expectations or a shift was blocked |
| 2 | Invalid command, option or run ID |
| 3 | Missing prerequisite, unavailable checkpoint or inconclusive evidence |

## Calibration results

On Node.js 24.15.0, both trials agreed on the number of added listeners after 1,000 calls per scenario.

| p-map | npm alias | Success | Mapper error | Already aborted | Aborted during work |
| --- | --- | ---: | ---: | ---: | ---: |
| 7.0.2 | `pmap-702` | 1,000 | 1,000 | 1,000 | 1 |
| 7.0.3 | `pmap-703` | 0 | 0 | 1,000 | 0 |
| 7.0.5 | `pmap-705` | 0 | 0 | 1,000 | 0 |
| 7.0.6 | `pmap-706` | 0 | 0 | 0 | 0 |

The first three scenarios reuse one signal per trial. Active cancellation uses a fresh signal per call. The **1** on 7.0.2 describes the last fresh signal. Across [32,000 calls plus controls](docs/wiki/calibration.md), five cases showed growth on a shared signal, one showed a cleanup defect across fresh signals and ten were clean.

Each trial runs in a separate process. Workers compare callback identities over two event-loop turns after work drains. They record cumulative samples at 1, 10, 100, 500 and 1,000 calls. Failed behavior checks, lost caller callbacks or unstable samples make a case inconclusive. Listener counts cannot establish retained bytes or rule out delayed cleanup.

## Scope and credits

The benchmark covers only these trusted local releases. Workers retain normal OS access. Each has a 128 MiB V8 old-space limit, a 15-second deadline and a combined 256 KiB output cap. The controller enforces a 20-second timeout per worker. Total memory use can exceed the old-space limit.

[Omega Core](https://github.com/future-agi/omega) 1.5.0 runs the calibration, agent handoffs and checkpointed maintenance stages. Verified decisions stay private until a maintainer explicitly opens the narrowly scoped [draft](#review-the-draft). The one-minute and six-hour workloads never publish. After an update, the historical calibration remains reproducible and the patch exporter skips pins already adopted.

Tirion drafted the [GitHub workflow](.github/workflows/verify.yml), the initial [handover renderer](src/handover.ts) and the explicit [inventory ordering](src/inventory-order.ts). Codex reviewed the output, integrated the scheduler, proof checks and reports, and wrote regression tests. Tirion also contributed the repository review instructions and the bounded retry policy for public reads. Temporary timeouts and selected network errors permit up to three read attempts. Stale or negative findings still stop the affected work. GhostShift never retries an uncertain model request, Git push or PR creation automatically.

Tirion wrote the structured pin proposal contract, issue routing and elapsed-time and memory regression checks. Tirion built the original CLI, benchmark, workflow, agent roles, provider bridge and associated tests. Codex contributed planning, TypeScript fixes, the sample queue, orchestration, endurance and recovery checks, reports, additional tests and documentation. Codex also integrated the overnight scheduler, bounded Cloud reader, package fixtures, dashboard and review exports. See the [project history](docs/wiki/index.md) for the milestones.

The benchmark draws on [p-map issue #75](https://github.com/sindresorhus/p-map/issues/75) and upstream fixes [#81](https://github.com/sindresorhus/p-map/pull/81) and [#91](https://github.com/sindresorhus/p-map/pull/91). See [third-party notices](THIRD_PARTY_NOTICES.md) for release links and licenses.

GhostShift is available under the [MIT license](LICENSE).

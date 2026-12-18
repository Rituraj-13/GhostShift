# GhostShift

[p-map](https://github.com/sindresorhus/p-map) can return the right answer and still leave a callback on the caller’s `AbortSignal`. GhostShift counts these listeners after work finishes. The first [Night Shift](https://www.wemakedevs.org/hackathons/nightshift) milestone (A01) calibrates the detector against four pinned releases.

## Quickstart

Use Linux, Node.js 24.x, npm, a writable local filesystem and util-linux `/usr/bin/flock`. The reference run used Ubuntu 26.04 LTS. Run these commands from the project root.

```sh
npm ci --ignore-scripts
node src/cli.ts doctor
node src/cli.ts benchmark
```

`doctor` checks Node, pins, package metadata and entry files without loading p-map. `benchmark` starts a fresh run and prints a table. Reports include the command relative to the project root. **MATCH means the results agree with the baseline, including known defects.**

Add `--json` for one document on stdout with per-trial samples and expected classifications. The CLI also prints the run ID to stderr alongside warnings and diagnostics. With npm, use `--silent` to omit its banner.

```sh
npm run --silent ghostshift -- doctor --json
npm run --silent ghostshift -- benchmark --json
```

`npm run check` builds the strict TypeScript project and runs the tests. To build only, run `npm run build`. The compiled entry point `node dist/src/cli.js` accepts the same commands.

## Interrupt and resume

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
| 0 | Doctor passed or calibration matched |
| 1 | Completed calibration differed from expectations |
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

Only these trusted local releases are supported. Workers retain normal OS access. Each has a 128 MiB V8 old-space limit, a 15-second deadline and a combined 256 KiB output cap. The controller enforces a 20-second timeout per worker. Total memory use can exceed the old-space limit.

[Omega Core](https://github.com/future-agi/omega) 1.5.0 runs one deterministic local tool step per trial and saves checkpoints. The CLI runs locally without model credentials or downloads after setup. Model-backed agents, automated repair and a six-hour unattended run remain [planned work](docs/wiki/index.md).

Tirion was the primary coding tool and wrote the CLI, workflow and tests. Codex assisted with planning, setup, review, independent verification and documentation.

The benchmark draws on [p-map issue #75](https://github.com/sindresorhus/p-map/issues/75) and upstream fixes [#81](https://github.com/sindresorhus/p-map/pull/81) and [#91](https://github.com/sindresorhus/p-map/pull/91). See [third-party notices](THIRD_PARTY_NOTICES.md) for release links and licenses.

# Night Shift submission and timing

## 2026-12-21 · Six-hour run verified

The [recorded shift](https://github.com/Rituraj-13/GhostShift/releases/tag/night-shift-2026) ran on one worker from 12:22:53 to 18:22:53 IST. The [timestamped log](../overnight/runs/night-shift-2026/night.jsonl) contains 360 consecutive minutes and the final verdict. The two accepted edits matched the existing draft. The original CI and SonarQube checks are preserved with the run. Earlier entries below describe planning, rehearsals and diagnostics.

## 2026-12-18 · Organizer requirements

The [event schedule](https://www.wemakedevs.org/hackathons/nightshift/schedule) set the window from **2026-12-17 00:01 to 2026-12-23 23:59 IST**. The [rules](https://www.wemakedevs.org/hackathons/nightshift/rules) and [FAQ](https://www.wemakedevs.org/hackathons/nightshift#faq) required each participant to register and the team to create the repository, code, agents and SonarQube project during the event. Planning could precede it. Employer material was excluded.

The [submission and judging guidance](https://www.wemakedevs.org/hackathons/nightshift#judging) called for the following evidence. This list recorded requirements only.

- A public GitHub repository with an open-source license, no secrets and a README covering setup, usage, Tirion as the primary coding tool and additional AI help including Codex.
- A SonarQube Cloud project link showing the unchanged event quality gate passing on `main`.
- A timestamped log of real Omega agent work for at least six consecutive hours without human intervention. Answering an agent question broke that interval.
- A video of at most three minutes showing Tirion, the checks, agents at work and a mid-job stop and restart that skipped completed work. Judges could repeat the test.
- Feedback on Tirion and Omega via the organizer’s form.

## 2026-12-18 · Suggested timing in IST

The planning estimate allowed a first unattended attempt on December 21, a retry on December 22 and December 23 for checking the log, recording the [separate recovery demo](verification.md) and submitting. A start at 17:59 on December 23 would leave zero time for export or upload. Each attempt depended on [runtime approval](development.md) and a working agent workflow.

## 2026-12-18 · Suggested daily check

During the event window, rerun `npm run check` and verify the [wiki links](index.md) daily. Resolve any failures before starting an overnight attempt.

[Index](index.md)

## 2026-12-18 · Readiness after the live demonstration

The [three-agent run](maintenance.md) at `GhostShift@f97c56db9f1e` produced a local brief. The [separate crash rehearsal](verification.md) used a deterministic offline provider. The timed candidate check lasted ten seconds during the live run. The six-hour entry requirement remained outstanding.

On 2026-12-18, the remaining submission work included confirming registration, obtaining an approved open-source license and publication permission, connecting the public repository to the event SonarQube quality gate, recording a continuous live run, filming the demo and submitting feedback. The organizer’s [rules](https://www.wemakedevs.org/hackathons/nightshift/rules) set the deadline at 23:59 IST on December 23.

The demo outline proposed on 2026-12-18 opened with the 7.0.5 counterexample, showed Tirion development evidence and all three Omega roles, interrupted the candidate workload on camera, resumed under the same ID, then compared the dashboard with the separate overnight log and the actual quality gate. Use only genuine run records and show the execution mode on screen.

## 2026-12-19 · Public repository

The owner approved MIT publication and a free connection for GhostShift only. The [publication record](quality.md) superseded the earlier pending repository and license items. GitHub confirmed public visibility and the license. A passing Cloud gate and the deferred live run still required separate evidence.

## 2026-12-19 · Main gate verified

The [live Cloud result](quality.md#2026-12-19--live-service-checks) for `GhostShift@8dbbca0a466b` superseded the pending gate item above. The six-hour live run remained deferred at the owner’s request. The sprint’s short checks did not count toward it.

## 2026-12-20 · Overnight rehearsal

On `GhostShift@1f98bc5f8bf1`, the [supervised launcher](../../scripts/night.sh) ran in a transient systemd user service with a temporary sleep inhibitor, private output and automatic restart disabled. The [preflight](../../src/preflight.ts) confirmed the local ChatGPT profile and sign-in horizon, filesystem and locking, Omega and [public gate](quality.md#2026-12-20--free-integration-policy). It could not measure remaining model allowance.

The 60-second rehearsal passed all seven stages with [four deterministic handoffs](maintenance.md#2026-12-20--monitored-shift), 32 trials, 1,800 candidate operations and zero model calls. The UTC timeline matched all stage events and the batch log matched its recorded digest. The rehearsal and [recovery exercise](verification.md#2026-12-20--separate-segments) were separate. Neither counted toward the six-hour requirement.

The owner requested preparation only. The [launch guide](../../README.md#prepare-an-uninterrupted-night-shift) described the separate live command and six-request cap. As of this rehearsal, the uninterrupted attempt, review of its log, registration confirmation, video, feedback and submission remained outstanding.

## 2026-12-20 · Model-backed diagnostics

The [expanded workflow](maintenance.md#2026-12-20--three-applications) in `GhostShift@908814a40454` superseded the four-handoff rehearsal for overnight preparation. One short live diagnostic stopped when Tirion reported a provider error. On the next attempt, the Investigator received the release matrix and asked for the isolated queue regression and its test identity before proposing an upgrade. Both attempts stopped without accepting a candidate. The team decided to measure every release in a disposable preview and repeat the regression on the authorized copy.

The official six-hour attempt remained deferred. The [offline recovery](verification.md#2026-12-20--interrupted-package-comparison) and short model calls provided separate evidence.

## 2026-12-20 · Verified live diagnostic

The [pre-proposal regression](maintenance.md#2026-12-20--before-and-after-the-proposal) in `GhostShift@79267531afe1` resolved the missing-evidence problem recorded above. All 105 tests passed. The live diagnostic completed in about 110 seconds including the model requests and a 60,002 ms workload. Each of the six Tirion requests recorded a single provider attempt. The running dashboard refreshed automatically during the test. Both desktop and mobile layouts showed the final decision and linked evidence.

The [Cloud check](quality.md#2026-12-20--diagnostic-revision) applied only to the public revision. The timeline, decision records and local changes remained private. The [separate recovery test](verification.md#2026-12-20--interrupted-package-comparison) and this short diagnostic supplied no six-hour result. The owner deferred that attempt.

## 2026-12-20 · Additional preparation

On [GhostShift@543064335ab3](https://github.com/Rituraj-13/GhostShift/commit/543064335ab3aea28dad43a921cf0cfe618827dc) the owner reserved the continuous attempt for later. The [repository review](maintenance.md#2026-12-20--repository-discovery), local tests and short diagnostics were separate from the six-hour evidence. The [draft permission](quality.md#2026-12-20--draft-review) covered only the p-map and ms manifests.

## 2026-12-20 · Proposal stage

In a fresh diagnostic on `GhostShift@22b93b8d7d43`, the Investigator identified one successful preview but withheld the proposal because the final repeat had not yet happened. The run correctly stopped after two requests. The design calls for the Investigator to nominate a tested pin, the Verifier to authorize an independent repeat and a final review to compare it with the preview. The [candidate gate](quality.md#2026-12-20--draft-review) requires a finished diagnostic or shift.

# Night Shift submission and timing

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

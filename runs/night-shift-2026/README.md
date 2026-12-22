# GhostShift · Night Shift, 21 December 2026

[Open the timestamped log](night.jsonl) · [Read the morning brief](Morning-brief.pdf) · [Inspect the verification summary](verification.json)

**Two upgrades earned review. Three were rejected.** The worker ran from 06:52:53 to 12:52:53 UTC without restarting. Across 21,600 batches and 648,000 queue operations, it recorded zero extra listeners after drain. The longest gap between batches was 1.003 seconds.

In the log, follow one run ID from `start` through 360 minute records to the final `complete` event. Nine Tirion handoffs cover the decisions. The same worker ran the queue workload throughout the six hours.

## Verify the evidence

From the repository root, run `(cd runs/night-shift-2026 && sha256sum -c SHA256SUMS)` to check these three files. For the full replay, download the [evidence bundle](https://github.com/Rituraj-13/GhostShift/releases/download/night-shift-2026/GhostShift-evidence.zip), extract it and run `python3 verify.py` inside the extracted folder. Open `index.html` for the minute-by-minute timeline.

[Source tested](https://github.com/Rituraj-13/GhostShift/tree/b8270a340851f263edc858ca3d487df71dbfac46) · [Draft tested](https://github.com/Rituraj-13/GhostShift/commit/c0fe04687d8c81c7e01447a4c0779f950ff2af48) · [Original release](https://github.com/Rituraj-13/GhostShift/releases/tag/night-shift-2026)

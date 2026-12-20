# Adapt monitored reviews to evidence

Part of [the repository review plan](../discovery.md). Implemented on December 20, 2026.

- Rank reviews using current findings, the measured change in failures and matching rejections.
- Revalidate prior outcomes, segregate modes and preserve the plan during recovery.
- Retry transient public reads within a bound. Preserve the budget for model calls and stop on an uncertain dispatch.

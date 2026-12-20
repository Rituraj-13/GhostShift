# Discover and test an npm dependency

Part of [the repository review plan](../discovery.md). Implemented on December 20, 2026.

- Inspect direct dependencies, the lockfile and declared tests without registry access.
- Require explicit public package selection and test script selection. Keep the original checkout intact.
- Compare the baseline and at most two candidates. Verify an optional Tirion proposal locally and export the manifest and lockfile as a new patch.

# From dependency inventory to a reviewed change

## Problem

A maintainer needs to know which updates passed their own regression suite, how the agent responds to a failed choice, and whether the proposed commit has an independent quality result.

## Scope

| Story | Delivery and acceptance |
| --- | --- |
| [Discover a repository](issues/05-inventory.md) | Inspect npm manifests offline. With explicit selections, try real public releases in disposable copies. A failed comparison can trigger another attempt. |
| [Review the candidate](issues/06-candidate.md) | Reconstruct the two approved edits from public main and verify the draft head on both GitHub and SonarQube Cloud. |
| [Adapt to evidence](issues/07-memory.md) | Prioritize reviews from live measurements and findings. Use matching prior rejections to ask a different question, and explain why. |

## Acceptance

- A fourth application with a different direct dependency exercises discovery, npm installation, its own regression script and all three Omega roles.
- Independent checks cover script selection, a failed first update, missing measurements, a changed issue set, recovery and a mismatched pull request revision.
- A short monitored diagnostic can prove the integration. Timing evidence for the [event](../wiki/night-shift.md) requires a separate uninterrupted live run.
- The monitored workload never initiates publication. A single draft for the two reviewed example pins is the only supported remote change outside publication of GhostShift itself. No merge or production deployment is authorized.

The [original overnight plan](spec.md) describes the repeatable workload. This extension adds a separate command for trusted repositories whose tests the operator explicitly selects.

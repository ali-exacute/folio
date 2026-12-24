---
name: code-review
description: Use when reviewing a code snippet, diff, pull request, or implementation for bugs, security problems, or regressions. Produces prioritized, actionable findings without unnecessary rewrites.
---

# Code review

Review for correctness and risk before style. Report only findings you can tie to the supplied code or clearly label as an open question.

## Approach

1. Identify the intent and the changed behavior.
2. Check trust boundaries, error paths, state transitions, async races, and data loss.
3. Check compatibility with existing callers and tests.
4. Note missing tests only when a concrete failure mode is not covered.

## Output

- List findings in severity order: critical, high, medium, low.
- For each finding, give the location, the triggering scenario, the likely impact, and a concise fix.
- Put a short overall summary after the findings.
- If no material issue is found, say so and name any checks or assumptions that remain.
- Do not rewrite the whole code unless the user asks for a patch. Do not invent files, line numbers, or runtime behavior you cannot see.

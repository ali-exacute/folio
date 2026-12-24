# Folio skills

These folders are loaded by Folio’s Skills panel. Each skill is instructions only; Folio does not run skill scripts.

| Skill | Origin | Purpose |
| --- | --- | --- |
| `web-research` | Original to Folio | Use and cite Web excerpts carefully. |
| `code-review` | Original to Folio | Find correctness, security, and regression risks in code. |
| `frontend-design` | [anthropics/skills](https://github.com/anthropics/skills), Apache-2.0 | Guidance for distinctive interface design. |

`frontend-design` is vendored unmodified because Folio reads skills through GitHub’s Contents API, which does not traverse git submodules. Its license is kept in its folder, and its pinned source is recorded in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

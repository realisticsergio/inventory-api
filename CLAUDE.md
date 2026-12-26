## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`realisticsergio/inventory-api`), managed via the `gh` CLI. See `docs/agents/issue-tracker.md`.

Read specs only while their issue is open. A closed spec describes a finished feature and may be outdated: learn how it works now from the code, `README.md`, `GLOSSARY.md` and `docs/adr/`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Workflow

### Ticket review

After `/implement`, the ticket waits for the user's review: leave the changes uncommitted and the issue open, and report what is ready to review. This overrides any commit step in the skill itself.

A ticket is done only once the user explicitly confirms the review ("рев'ю пройдено" / "review passed"). Then:

1. Commit the changes.
2. Push them to `origin/main`.
3. Close the issue with a comment saying that the review passed.

### Commits

Write every new commit message in the Conventional Commits format, with the issue number when there is one: `feat: record receipts (#12)`, `docs: ...`.

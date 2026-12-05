# Feedback triage (templates for the private repository)

These files belong in a **separate private repository** (`levinbaenninger/inset-feedback`), not here: `inset-shelf` is public and so are its Actions logs, and the triage reads raw feedback. They are kept here, next to the inbox API they call (`../worker/feedback.ts`), so changes to both are reviewed together. Copy them over when they change; this repository never runs them.

| File here | Goes to | What it does |
| --- | --- | --- |
| `workflows/feedback-digest.yml` | `.github/workflows/` | Monday and Thursday (and by hand): fetches untriaged entries, has Pullfrog group them into themes, opens one **Feedback digest** issue |
| `workflows/feedback-apply.yml` | `.github/workflows/` | `/apply` from Lorin or Levin on a digest: creates exactly the ticked issues or comments in `inset-shelf` |
| `scripts/*.mjs` | `scripts/` | Node 22, no dependencies |
| `prompt.md` | repository root | The agent's instructions; change them here to change how triage works |
| `config.json` | repository root | Inbox address, target repository, issue field ids |

## How it flows

1. `fetch-feedback.mjs` reads up to 300 entries from `GET /api/feedback?status=new` (the rest wait for the next run) and the open issues of `inset-shelf` into `work/`.
2. Pullfrog, in a job with no secrets and only a read-only token (passed as `GH_TOKEN`, so Pullfrog mints no App token with issue or comment rights), with `shell` and `push` disabled, reads `work/` and returns the digest as structured output following `prompt.md`. The feedback text is untrusted, so nothing it returns is acted on until a person ticks it.
3. A separate job gets that output as `work/digest.json`; `post-digest.mjs` checks it, opens the digest issue (a checkbox per proposal, the proposal data embedded in the body) and marks the entries `digested` or `noise` in the inbox.
4. Lorin ticks proposals and comments `/apply`. `apply.mjs` creates the issues with labels, issue type, Priority and Effort, or the comments, adds the feedback codes, marks the entries `linked` (with the issue) or `ignored`, and reports back on the digest. Running `/apply` again only carries out newly ticked proposals.

Each entry is one note with its own code. The notes of one Send share a `submission_id` and its face, and the digest counts that face once per submission in each theme. Entries are never deleted; the inbox keeps each one with its theme and linked issue for statistics.

## Setup in the private repository

- The Pullfrog GitHub App must have access to this repository. Its model and key come from the Pullfrog console (the same as for `inset-shelf`), so the repository holds no model key.
- The OpenAI credential in the Pullfrog console must be covered by OpenAI's business terms: a ChatGPT Business or Enterprise plan (the team uses Business), or an OpenAI API key. The privacy page promises no training and limited retention under those terms. A personal ChatGPT Plus or Pro sign-in doesn't guarantee that, so never connect one, and keep _Improve the model for everyone_ off in the workspace.
- Settings → Actions → General → **Artifact and log retention: 7 days.** A digest run's logs and artifacts hold the feedback (Pullfrog logs its tool calls and its output, and the post job's input is the digest), so they expire after a week. A deletion request is complete once the inbox row and any digest issue are handled and a week has passed.

Secrets:

- `FEEDBACK_INBOX_TOKEN`: the same value as the Worker secret of that name.
- `INSET_SHELF_TOKEN`: a fine-grained personal access token with access to `levinbaenninger/inset-shelf` only, permission **Issues: Read and write**, nothing else.

# Inset landing page

The public page for Inset: a Next.js static export with Tailwind and shadcn. It shares the button, `cn` and the app's theme with the desktop app through `@inset/ui` (`packages/ui`), and sets its own colours over that theme in `app/globals.css`.

```sh
vp install     # at the repository root
cd apps/web
vp run dev     # http://localhost:3000
vp run build   # writes the static site to out/
vp run preview # serves out/ with wrangler, as Cloudflare will
```

Cloudflare serves `out/` as Workers static assets (`wrangler.jsonc`). A small Worker script, `worker/index.ts`, runs first only for `/api/feedback` and below (the feedback inbox, see below); every other address is a static file. Workers Builds installs only this app and `@inset/ui`, so it never fetches the desktop app's Electron or native modules:

- Root directory: `apps/web`
- Build variables: `SKIP_DEPENDENCY_INSTALL=1`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<Turnstile site key>`
- Build command: `pnpm install --frozen-lockfile --filter @inset/web... && pnpm run build`
- Deploy command: `pnpm run deploy` (applies `migrations/` to D1, then `wrangler deploy`). The build token needs **D1: Edit** besides Workers.
- Build watch paths, if set: `apps/web/**`, `packages/ui/**`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`

The app windows on the page are drawn in HTML with the renderer's own classes and light theme (`components/app-ui.tsx`); compare them with `vp run screens` in `apps/desktop`. `components/react-bits/` holds the free [React Bits](https://reactbits.dev) components the page uses (Grainient, ScrollReveal, LogoLoop), installed from its shadcn registry. Their license is in `components/react-bits/LICENSE.txt`, and the site serves it at `/third-party-notices.txt`.

## Feedback inbox

The app's **Send Feedback…** opens `/feedback` with the version, OS and channel in the address. The page (`app/feedback`, `components/feedback-form.tsx`) checks the visitor with Cloudflare Turnstile and posts to `/api/feedback`, which `worker/feedback.ts` stores in the D1 database `FEEDBACK_DB` (`migrations/`). Entries are kept for good; triage records what it did with each one.

| Route | Who | What |
| --- | --- | --- |
| `POST /api/feedback` | the page, with a Turnstile token | `{ face?, notes?: [{ text, code? }], version?, os?, channel?, turnstile }` → `201 { submissionId }`; one entry per note, sharing the `submission_id` and face (a face alone is one entry with no text) |
| `GET /api/feedback?after=<seq>&status=<status>&limit=<n>` | triage, `Authorization: Bearer $FEEDBACK_INBOX_TOKEN` | entries oldest first, at most 500, and `next` to page on |
| `POST /api/feedback/triage` | triage, same token | `{ entries: [{ id, status, theme?, issue? }] }`; status is `new`, `digested`, `linked`, `ignored` or `noise` |

Secrets (`wrangler secret put`): `TURNSTILE_SECRET_KEY`, `FEEDBACK_INBOX_TOKEN`. The triage that reads the inbox runs in a separate private repository, because this one and its Actions logs are public; its workflows and prompt are in `feedback-triage/`.

To try the routes locally, after `vp run build`:

```sh
npx wrangler d1 migrations apply FEEDBACK_DB --local
npx wrangler dev --var TURNSTILE_SECRET_KEY:1x0000000000000000000000000000000AA --var FEEDBACK_INBOX_TOKEN:$(openssl rand -hex 32)
```

`1x0000000000000000000000000000000AA` is Turnstile's test secret that always passes, and `vp run dev` uses its matching test site key.

# Inset Shelf

Inset Shelf is an Electron desktop app for macOS and Windows: select text in any app, tap Shift twice, and it saves the text beside the window you're working in, with screenshots, files and notes alongside. This pnpm monorepo holds:

- `apps/desktop`: the Electron app, the only package that ships to users.
- `apps/web`: the landing page and user docs (Next.js static export on Cloudflare).
- `packages/ui`: the shadcn components and theme both apps share.

## Tooling

Vite+ (`vp`) manages Node and pnpm. Run `vp install` at the root and `vp run <script>` inside a package. A change is done when these pass from the root:

```sh
vp check          # format and lint; `vp check --fix` repairs what it can
vp run typecheck
vp test
vp run build
```

Commit messages follow Conventional Commits, with a scope where one fits (`feat(updates): ...`).

## More context

- Running the apps, the desktop screenshot tests (`vp run screens`), the real-macOS verification script and the release pipeline: [CONTRIBUTING.md](CONTRIBUTING.md).
- Website work, including its build, its Cloudflare deploy and the app windows it draws: [apps/web/README.md](apps/web/README.md).

## Versions and releases

Before you bump a version, add to the changelog, or prepare a release or tag, read the versioning skill at [.agents/skills/versioning/SKILL.md](.agents/skills/versioning/SKILL.md).

### Changelog

`apps/desktop/src/main/changelog.ts` holds one entry per release, newest first. It feeds the What's new card, the Changelog window and the stable release notes. Feature, fix and improvement pull requests leave it alone: the release PR, which Pullfrog prepares from **Actions › Prepare release**, writes the whole entry for the release from the pull requests it includes. The comment at the top of `changelog.ts` has the writing rules; `changelog.test.ts` fails while the released version has no entry.

There are two channels. Merges to `main` that change the app reach Nightly users automatically, as a daily pre-release numbered `X.Y.Z-nightly.YYYYMMDD.N`. Stable releases are deliberate: merging a pull request that bumps `apps/desktop/package.json`'s `version` releases that commit to every installed app, and it can't be taken back. Prepare one when a batch is worth it, not per merged pull request.

- A version bump appears only in a release PR (`chore(release): prepare vX.Y.Z`), opened as a draft.
- Merge a pull request that changes the desktop `version`, or mark it ready, only after the user explicitly agrees to that pull request and its head SHA in the current conversation. Pullfrog and other unattended agents never do either.
- Never create, push, move or delete a release tag, and never run the Release workflow with the channel `stable` except as a dry run. The workflow makes every tag.

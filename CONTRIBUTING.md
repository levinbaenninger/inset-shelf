# Contributing to Inset Shelf

[Open an issue](https://github.com/levinbaenninger/inset-shelf/issues/new/choose) for a bug or a feature idea.

- For a bug, give the app version, your operating system, and the shortest steps that show the problem.
- For a feature, say what you tried to do and where the app fell short.
- Use sample text and files in anything you share.

Report a security problem privately, as the [security policy](SECURITY.md) describes.

## Run the project

1. Install [Vite+](https://viteplus.dev). It provides Node 24 and pnpm 12.
2. Run `vp install` in the repository root.
3. Run `vp run dev` in `apps/desktop` for the desktop app, or in `apps/web` for the website.

Both apps use the components in `packages/ui`.

## Open a pull request

Only repository collaborators can open pull requests.

1. Create a branch from `main` and make your change.
2. Run the checks from the repository root:

   ```sh
   vp check
   vp run typecheck
   vp test
   vp run build
   ```

3. Open a pull request against `main`. Describe the change users will see, the commands you ran, and the platform you tried it on.

Before a pull request can merge:

- The branch is up to date with `main`.
- Every review conversation is resolved.
- It has one approving review. A push with code changes dismisses earlier approvals.
- The macOS package, the Windows package and the Cloudflare preview of the website pass for the latest commit. They run on docs-only changes too.

Your contributions use the [MIT license](LICENSE). If you add third-party code or assets, name their source and include their license notices. The [code of conduct](CODE_OF_CONDUCT.md) applies to issues and pull requests.

## Test the desktop app

`vp run screens` in `apps/desktop` builds the app and takes screenshots of its windows. Each window is shown in its main states, in light and dark mode, with sample data. The PNGs go to `apps/desktop/release/screens/`.

A scene fails when it overflows the 360×620 shelf or when its own check fails. To render only some scenes, set `SCREENS` to a word in their names, for example `SCREENS=details`.

To build installers, run `vp run package:mac` on macOS or `vp run package:win` on Windows in `apps/desktop`. They go to `apps/desktop/release/`.

### Test on a real Mac

For a change to capture or the clipboard, run `scripts/e2e/verify-macos.ts`. It drives the real app from outside, with real Shift taps, clicks, drags and the real clipboard.

```sh
cd apps/desktop
node scripts/e2e/verify-macos.ts dev       # builds, then tests out/ with Electron
vp run package:e2e && node scripts/e2e/verify-macos.ts packaged
```

Before you run it:

- Give your terminal **Accessibility** access.
- Give the app under test **Screen & System Audio Recording** access.
- Install the Xcode command line tools. The script needs `swiftc`.

The script controls the mouse and keyboard for about three minutes. It overwrites your clipboard and restores only plain text afterwards, not images or files. It prints the path of a temporary folder that holds every result and the event log.

## Release

Only a maintainer can release. `.github/workflows/release.yml` publishes two channels to GitHub Releases. Follow the [versioning skill](.agents/skills/versioning/SKILL.md) to pick the version and to decide when a stable release is worth it.

### Stable

Merging a pull request that bumps `version` in `apps/desktop/package.json` releases that commit. Only a release PR bumps it.

1. Open **Actions › Prepare release › Run workflow**. Leave the version blank to let the agent pick it, or type one, and add notes on what to lead with or leave out. Pullfrog's agent opens a draft pull request titled `chore(release): prepare vX.Y.Z` with the version bump, the release's changelog entry in `apps/desktop/src/main/changelog.ts` with each change's kind (`feature`, `improvement`, `fix` or `security`), and a body that lists the included pull requests and explains the bump. It uses the credentials and model set in the Pullfrog console; the run's **model** field overrides the model once. When nothing users notice changed, it opens nothing and says why. You can also write the pull request by hand, following [Prepare a release PR](.agents/skills/versioning/SKILL.md#prepare-a-release-pr).
2. Review the pull request: the version, the What's new wording and any spotlight steps. Wait for CI, including the macOS and Windows packages, then mark it ready and merge it.
3. The merge's push to `main` starts the **Release** workflow. It tags the merged commit `vX.Y.Z`, then builds, signs and publishes the release, marks the newest version as **Latest** and offers it to nightly installs too.

A push that changes `package.json` without a new version, such as a dependency update, starts the workflow too, and it releases nothing. So does a version that already has a published release, isn't above the newest stable, or whose tag is on another commit; the run's notice says which. A new version releases only from a pull request titled `chore(release): prepare vX.Y.Z` that a person squash-merged by hand under that title, and only above the version before it. A version bump in any other pull request, a merge a bot made, or auto-merge fails the run before anything is tagged or built.

Merge release pull requests by hand, never with auto-merge: auto-merge would merge whatever the head is once checks pass, including commits pushed after you looked. Keep Pullfrog's auto-merge setting off in its console. Pullfrog never merges a release PR or marks it ready, and its auto-merge would merge a ready pull request it approves.

**Recovery.** If a step fails after the tag exists, use **Re-run failed jobs** on that run. A re-run builds the same commit, even after `main` moved. That works for **Promote Latest** and **Update the nightly feed** at any time. Publish needs the built files, which are kept for three days: if Publish failed and they are gone, use **Re-run all jobs** instead. A full re-run of a release that already published builds nothing and still promotes Latest. Once the tag exists, the version belongs to that commit: if the build needs a code fix, release it as the next patch in a new release PR. Never push, move or delete a release tag; a pushed tag starts nothing.

**Rehearsal.** Open **Actions › Release › Run workflow** on any branch, pick the channel **stable**, type the version from `package.json` and check **Dry run**. It builds without the signing key and publishes nothing, and it only warns where a release would skip. A stable run without **Dry run** stops in Resolve. Neither the push to `main` nor the tagging can be rehearsed.

Pull requests are built and tested by `ci.yml`, without secrets.

### Nightly

Every day at 02:17 UTC the workflow builds `main` when the app changed since the last published release. It publishes a signed pre-release numbered `X.Y.Z-nightly.YYYYMMDD.N`, where `X.Y.Z` is the next unreleased version, so the next stable sorts above it. Apps on the Nightly channel (Settings › Updates) read it from the `nightly` release, which the workflow keeps pointed at the newest release of either channel. Never delete the `nightly` release, and never tag a nightly by hand.

- To build a nightly now, run the **Release** workflow by hand. It builds `main` when `main` has a commit no published release has.
- Its **Dry run** option builds any branch without the signing key and publishes nothing.
- To pause the daily runs, set the repository variable `PAUSE_NIGHTLY` to `true`.

### Release notes

Each release's page is its changelog. A stable release starts with its What's new entry. Every release then lists the features, fixes and dependency updates since the previous published release, linked to their pull requests. Only commits that touch the app count, as listed in `APP_PATHS` in `apps/desktop/scripts/release/cli.ts`; the same list decides whether a nightly builds. The notes read the squash-merge titles on `main`, so a pull request's title must be a Conventional Commit (`feat(shelf): …`, `fix: …`). To preview stable notes, run `gh release list --limit 1000 --exclude-drafts --json tagName --jq '.[].tagName' | node apps/desktop/scripts/release/cli.ts notes stable --version 0.3.1 --rev v0.3.1` from the root.

The workflow's comments explain the update feeds, the Latest promotion and the checks that keep an old nightly from publishing.

The macOS release job signs with the certificate in the `MAC_SIGNING_P12_BASE64` and `MAC_SIGNING_P12_PASSWORD` secrets, and fails without them. A dry run gets no secrets and signs ad hoc. A local `vp run package:mac` signs with that certificate when `~/Library/Keychains/inset-signing.keychain-db` exists, and signs ad hoc otherwise.

Keep the `preview` release (**Legacy update feed**). Apps installed before versioned releases still read it.

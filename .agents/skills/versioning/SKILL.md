---
name: versioning
description: How Inset Shelf picks its next version number (major, minor or patch), how its stable and nightly channels differ, when a change is worth a stable release, and how a stable release is prepared and published by merging a version bump. Use when bumping `version` in apps/desktop/package.json, writing a What's new entry, preparing or discussing a release, or when anyone mentions a tag, a release, a nightly or a version number.
---

# Versioning and releases

Inset Shelf uses `MAJOR.MINOR.PATCH` version numbers in the style of [Semantic Versioning](https://semver.org), for example `0.2.0`, but **bends the rules on purpose**: it is a desktop app that updates itself, and nobody pins a version range. The number tells users how much a release matters, not whether an API stays compatible. So a small new feature goes in a PATCH, and MINOR is kept for releases worth a headline. Commit messages still follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) (`feat:`, `fix:`, `docs:`, …), but the commit type alone does not decide the bump; the size of the change does.

## Two channels

- **Nightly.** Every day the release workflow builds `main` when the app changed since the last release, and publishes it as a pre-release numbered `X.Y.Z-nightly.YYYYMMDD.N`. People who switch to the nightly channel in Settings get it as an update. Nobody tags a nightly: the workflow makes its tag (`vX.Y.Z-nightly.YYYYMMDD.N`) when it publishes. A manual run of the **Release** workflow builds one whenever `main` has a commit no release has yet.
- **Stable.** A stable release is offered to every installed app, nightly ones included. **Merging a pull request that bumps `version` in `apps/desktop/package.json` releases that exact commit**: the push to `main` starts the **Release** workflow, which tags the commit `vX.Y.Z`, builds, signs and publishes it. That pull request is a release PR, prepared as below. Stable releases are deliberate and less frequent than merges.

`package.json` always holds a plain `X.Y.Z`. The nightly suffix exists only inside the workflow's build, which never commits it. While `package.json`'s version is already tagged, nightlies count up to the next patch (`0.3.1` tagged gives `0.3.2-nightly.…`), so the next stable release always sorts above them.

## The hard rules

A merged version bump signs the app, publishes a GitHub Release and, once promoted to Latest, offers it to every installed app as an update. It can't be taken back from users who already downloaded it.

- **A version bump appears only in a release PR**, never in another pull request and never in a commit pushed straight to `main`.
- **An agent merges a pull request that changes the desktop `version`, or marks it ready for review, only after the user explicitly agrees to that pull request and its head SHA in the current conversation.** The agreement covers that SHA only. A new push to the pull request needs a new agreement.
- **Pullfrog and any other unattended agent never mark a release PR ready and never merge one.** They open it as a draft and stop.
- **Nobody creates, pushes, moves or deletes a release tag by hand**, stable (`vX.Y.Z`) or nightly (`v*-nightly.*`), nor the `nightly` release. Only the release workflow makes them, and installed nightly apps read their updates from the `nightly` release. A pushed tag starts nothing.
- Never run the **Release** workflow with the channel `stable` unless it is a dry run. The workflow refuses any other stable run.
- Once a version is tagged, it belongs to that commit. If its release is broken, fix it on `main` and release the next patch in a new release PR.

## Which number to bump

Only `apps/desktop/package.json`'s `version` is a release version. `apps/web` and `packages/ui` are private workspace packages; leave their versions alone.

The test for MINOR: **judge the release as a whole: would What's new lead with something new to try?** That is one headline capability, or several smaller features that together change how people use the shelf. If yes, it is MINOR. If the release is mostly fixes and tweaks, it is PATCH. When in doubt between the two, choose PATCH. A version labels a release, not a change: two features in one release still bump once.

| Change since the last release | Typical commit | Bump |
| --- | --- | --- |
| Something users relied on stops working or works differently: a removed control or shortcut, settings or saved data that don't carry over, a dropped OS version, an update path that needs a manual reinstall | `feat!:` / `fix!:` or a `BREAKING CHANGE:` footer | **MINOR** (MAJOR only if it is also a redesign or forces users to migrate) |
| A headline capability, or a noticeably changed behaviour of the shelf | a bigger `feat:` | **MINOR** |
| Bug fixes, security fixes, performance, dependency updates, and small or incremental features | `fix:`, `perf:`, `deps`, small `feat:` | **PATCH** |
| Nothing users notice: docs, CI, tests and the website, which never reach the app, and refactors or build changes, which reach nightly users but call for no stable release on their own | `docs:`, `ci:`, `test:`, `chore:`, `refactor:`, `style:`, `build:` | no stable release |
| The first public release, and later only a redesign or a change that forces users to migrate |  | **MAJOR** |

Take the highest row any commit since the last stable release reaches, bump that number once, and reset the numbers to its right to zero (`0.2.3` → `0.3.0`, `1.4.2` → `2.0.0`). Don't bump once per commit.

Find what changed since the last published stable release. A `vX.Y.Z` tag whose release never published, because its run failed, reached no user, so it doesn't count:

```sh
git fetch origin main
git fetch origin 'refs/tags/v*:refs/tags/v*'
# The newest published stable release on main, from the published releases' tags.
# Without gh, list those tags with your GitHub tools and pipe them in the same way.
LAST="$(gh release list --limit 1000 --exclude-drafts --json tagName --jq '.[].tagName' \
  | node apps/desktop/scripts/release/cli.ts last-stable origin/main)"
[ -n "$LAST" ] || { echo "No published stable release on main"; exit 1; }
git log --oneline "$LAST..origin/main"
```

### Moving to 1.0.0

The first public release is `1.0.0`. Moving there is the user's decision, made when they consider the app stable; suggest it, never do it on your own. Until then the major number stays `0`. After `1.0.0` the major number changes only for a redesign or a change that forces users to migrate, and breaking changes bump MINOR.

### What this project doesn't use

- **Pre-release versions you pick by hand** (`1.0.0-beta.1`) and **build metadata** (`1.0.0+42`). The only pre-releases are the nightlies, which the workflow numbers itself. The What's new test only accepts `X.Y.Z` in `package.json`.
- **A "build" number.** In SemVer the third number is PATCH. Builds from `main` before versioned releases were numbered `0.1.<run number>`; that scheme is retired, and versions must stay above `0.1.x` so installed apps see them as newer.

## When to release

Don't release for each merged PR. Every merge that changes the app reaches nightly users the next day on its own. Release stable when a batch is worth it for everyone.

- **Release soon:** a security fix, a crash or data-loss fix, or a broken update path. Make it a patch release on its own, without waiting for features.
- **Release when ready:** one or more finished and tested features, or a useful batch of small ones, or a useful batch of fixes, ideally after nightly users have run them for a few days.
- **Don't release:** only docs, CI, tests, the website or refactors changed. The website deploys on its own. Docs, CI, tests and the website build no nightly either, but a refactor or build change that touches the app does, and its notes say "Internal changes only".

## Prepare a release PR

A maintainer starts **Actions › Prepare release**, which has Pullfrog follow these steps, or an agent follows them when the user asks for a release PR. A person can follow them by hand too.

1. Find the last published stable release and the commits since it, with the command in [Which number to bump](#which-number-to-bump). Read each pull request the commits name. If none changed anything users notice (the "no stable release" row), open no pull request and say so.
2. If an open pull request titled `chore(release): prepare v…` exists, open no new one and link it.
3. If `version` in `apps/desktop/package.json` on `main` is already above the last published stable, find the commit that set it: `git log -1 --format=%s -S"\"version\": \"$MAIN_VERSION\"" origin/main -- apps/desktop/package.json`.
   - **The subject is `chore(release): prepare v$MAIN_VERSION (#…)`:** that release PR's release is queued, running or failed, with or without its tag yet. Open no pull request: say to watch its **Release** run, or use **Re-run failed jobs** on it. Only when the maintainer asks for a replacement, prepare one with a version above that one too.
   - **Any other subject:** a pull request bumped it outside a release PR, and the release workflow refuses such a bump, so it never ships. Prepare the release PR as usual, with a version above that one too. Turn that version's What's new entry into the new version's, so the changelog lists no version that never shipped.
4. Pick the bump with the table above, unless the maintainer gave a version. A given version must be above the last published stable and must have no tag yet (`git ls-remote --tags origin "v$VERSION"` prints nothing); if not, stop and say so.
5. Set `version` in `apps/desktop/package.json` to the new `X.Y.Z`. Change nothing else in that file, and no other package's version.
6. Add the entry for that version at the top of `changelog` in `apps/desktop/src/main/changelog.ts`, in the shape the entries below it have. Pull requests don't add changelog lines, so go through every pull request the release includes (Dependabot's too) and write the entry from them. Keep each line to a title of two to four words and one short sentence. What's new lists the titles alone and opens a change's sentence only when it is clicked, so each title must make sense without its sentence. Write for the person using the app: what they can do now and where, with Mac and Windows wording where the shortcuts or menus differ, and leave out what they would never notice. Lead with what the maintainer's notes asked for. Give each change its kind (`feature`, `improvement`, `fix` or `security`). Add spotlight steps for any new control on the shelf, anchored to a `data-coach` anchor the shelf marks.
7. Run `vp test src/main/changelog` in `apps/desktop`, then `vp check` from the root, and fix what they report.
8. Commit on a branch named `release/vX.Y.Z` with the message `chore(release): prepare vX.Y.Z`, push it, and open a **draft** pull request against `main` with that title. Its body lists the pull requests the release includes, each linked, and explains why the bump is MAJOR, MINOR or PATCH by the table's row. Then stop.

Before anyone marks it ready, check that CI passed on the pull request, including the macOS and Windows packages, and that no tag for that version exists: `git ls-remote --tags origin "v$VERSION"` prints nothing.

## Publishing the release

A person reviews the release PR, marks it ready and merges it. An agent does either only under the rule above. The merge's push to `main` starts the **Release** workflow, which:

1. checks that the push changed the version, that the version has no published release and is above the newest stable, and that its tag isn't on another commit. Otherwise it releases nothing and says why in a notice. It then checks that the commit is the squash merge, under its own title, of a pull request titled `chore(release): prepare vX.Y.Z` that a person merged by hand, not a bot and not auto-merge: a version bump in any other pull request, a revert that lowers the version, a bot's merge or auto-merge fails the run before anything is tagged;
2. tags the merged commit `vX.Y.Z` through the GitHub API, so of two commits with the same version only one gets it;
3. builds and signs both platforms, publishes the release with its changelog, marks the highest `vX.Y.Z` as Latest and offers it to nightly installs too.

Tell the user to watch that **Release** run, and report its result rather than assuming it passed.

**If a step fails**, use **Re-run failed jobs** on that run. **Re-run all jobs** also finishes a release that already published: it builds nothing and promotes Latest. A re-run builds the same commit, even after `main` moved, and keeps the tag it made. Publish needs the built files, which are kept for three days: if Publish failed and they are gone, use **Re-run all jobs** instead. Never start a new release of the same version another way, and never move its tag; if the commit itself needs a fix, release the next patch.

A **dry run** of the stable channel rehearses a release from any branch: **Actions › Release › Run workflow**, channel `stable`, the version from `package.json`, and **Dry run** checked. It builds without the signing key and publishes nothing, and it only warns where a release would skip.

The release can't be dry-run from a push to `main`, and the tagging step never runs in a dry run.

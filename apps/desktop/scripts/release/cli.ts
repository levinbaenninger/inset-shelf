// The release workflow's git side. Run from anywhere in the repository:
//
//   <published tags> | node apps/desktop/scripts/release/cli.ts nightly-version <run number> <package version>
//   <published tags> | node apps/desktop/scripts/release/cli.ts previous-tag stable|nightly [rev]
//   <published tags> | node apps/desktop/scripts/release/cli.ts last-stable [rev]
//   node apps/desktop/scripts/release/cli.ts app-changed <since tag> [rev]
//   <published tags> | node apps/desktop/scripts/release/cli.ts released-in [rev]
//   <published tags> | node apps/desktop/scripts/release/cli.ts stable-skip <version> [version before the push]
//   <published tags> | node apps/desktop/scripts/release/cli.ts notes stable|nightly --version <x> [--since <tag>] [--rev <rev>]
//
// <published tags> are the published releases' tags, one per line, as
// `gh release list --limit 1000 --exclude-drafts --json tagName --jq '.[].tagName'` prints them.
// Only these count: a tag whose release is still packaging, or failed to, reached no user.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { changelog } from "../../src/main/changelog.ts";
import { releaseNotes } from "./notes.ts";
import type { Commit } from "./notes.ts";
import {
  isReleaseTag,
  newestRelease,
  nightlyVersion,
  stableSkipReason,
} from "./versions.ts";

const REPO_URL = "https://github.com/levinbaenninger/inset-shelf";

/**
 * What ships in the app. Builds, notes and the nightly's "anything new?" all
 * count only commits that touch these paths.
 */
const APP_PATHS = [
  "apps/desktop",
  "packages/ui",
  "pnpm-lock.yaml",
  "package.json",
  "pnpm-workspace.yaml",
  ":(exclude,glob)**/*.md",
  ":(exclude,glob)**/*.test.ts",
  ":(exclude,glob)**/*.test.tsx",
  ":(exclude)apps/desktop/scripts/e2e",
  ":(exclude)apps/desktop/scripts/fixtures",
  ":(exclude)apps/desktop/scripts/release",
  ":(exclude)apps/desktop/scripts/screens.ts",
];

const ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf-8",
}).trim();

/** Git run from the top of the repository, where APP_PATHS start. */
const git = (...args: string[]): string =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf-8" }).trimEnd();

/** The published releases' tags, read from stdin, without the `nightly` feed's and other non-release tags. */
const publishedTags = (): string[] =>
  readFileSync(0, "utf-8").split("\n").filter(isReleaseTag);

/** The nearest of `tags` at `rev` or in its history. Undefined when there is none. */
const nearestTag = (
  tags: readonly string[],
  rev: string
): string | undefined => {
  if (tags.length === 0) {
    return undefined;
  }

  try {
    // Without a --match, describe would take any tag.
    return git(
      "describe",
      "--tags",
      "--abbrev=0",
      ...tags.map((tag) => `--match=${tag}`),
      rev
    );
  } catch {
    return undefined;
  }
};

/** The published stable releases' tags, `vX.Y.Z`. */
const publishedStableTags = (): string[] =>
  publishedTags().filter((tag) => !tag.includes("-"));

/**
 * The tag the release's changes start after: the nearest published stable
 * `vX.Y.Z` before a stable release, or for a nightly the nearest published
 * release of either channel. A tag whose release never published, which no
 * user has, is skipped. Undefined when there is none.
 */
const previousTag = (
  channel: "stable" | "nightly",
  rev: string
): string | undefined =>
  channel === "stable"
    ? nearestTag(publishedStableTags(), `${rev}^`)
    : nearestTag(publishedTags(), rev);

/** Whether `ancestor` is `rev` or in its history. Fails for a name git doesn't know. */
const isAncestor = (ancestor: string, rev: string): boolean => {
  try {
    git("merge-base", "--is-ancestor", ancestor, rev);

    return true;
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 1) {
      return false;
    }

    throw error;
  }
};

const appCommits = (since: string | undefined, rev: string): Commit[] =>
  git(
    "log",
    "--format=%H%x1f%an%x1f%s",
    since === undefined ? rev : `${since}..${rev}`,
    "--",
    ...APP_PATHS
  )
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      const [sha = "", author = "", subject = ""] = line.split("\u001F");

      return { author, sha, subject };
    });

const parseChannel = (value: string | undefined): "stable" | "nightly" => {
  if (value !== "stable" && value !== "nightly") {
    throw new Error(`Expected stable or nightly, not ${value}`);
  }

  return value;
};

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    rev: { default: "HEAD", type: "string" },
    since: { type: "string" },
    version: { type: "string" },
  },
});

const [command = "", first, second] = positionals;

switch (command) {
  case "nightly-version": {
    const run = Number(first);

    if (!Number.isInteger(run) || run < 1) {
      throw new Error(`Expected a run number, not ${first}`);
    }

    console.log(
      nightlyVersion({
        date: new Date(),
        packageVersion: second ?? "",
        run,
        tags: publishedTags(),
      })
    );
    break;
  }

  case "previous-tag": {
    console.log(previousTag(parseChannel(first), second ?? "HEAD") ?? "");
    break;
  }

  // The newest published stable release at `rev` or before it: where the next
  // release pull request's changes start.
  case "last-stable": {
    console.log(nearestTag(publishedStableTags(), first ?? "HEAD") ?? "");
    break;
  }

  case "app-changed": {
    const changed =
      first === undefined ||
      first === "" ||
      git(
        "diff",
        "--name-only",
        first,
        second ?? "HEAD",
        "--",
        ...APP_PATHS
      ) !== "";

    console.log(changed);
    break;
  }

  // A nightly of a commit some release already has would publish old code as
  // the newest, as a re-run of an old run would. Prints that release, or nothing.
  case "released-in": {
    const newest = newestRelease(publishedTags());
    const rev = first ?? "HEAD";

    console.log(newest !== undefined && isAncestor(rev, newest) ? newest : "");
    break;
  }

  // Why a stable release of this version would publish nothing new. Prints
  // that reason, or nothing when the version should be released.
  case "stable-skip": {
    console.log(
      stableSkipReason({
        before: second,
        tags: publishedTags(),
        version: first ?? "",
      }) ?? ""
    );
    break;
  }

  case "notes": {
    const channel = parseChannel(first);
    const { rev, version } = values;

    if (version === undefined) {
      throw new Error("notes needs --version");
    }

    const since = values.since ?? previousTag(channel, rev);

    const common = {
      commits: appCommits(since, rev),
      repoUrl: REPO_URL,
      since,
      version,
    };

    process.stdout.write(
      channel === "stable"
        ? releaseNotes({
            ...common,
            channel,
            downloads: readFileSync(
              path.join(ROOT, ".github/release-notes.md"),
              "utf-8"
            ),
            changelog,
          })
        : releaseNotes({
            ...common,
            channel,
            sha: git("rev-parse", `${rev}^{commit}`),
          })
    );
    break;
  }

  default: {
    throw new Error(`Unknown command ${command}. See the usage at the top.`);
  }
}

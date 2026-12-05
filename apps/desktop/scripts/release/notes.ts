import type { ReleaseNotes } from "@shared/tutorial";

import { compareVersions } from "../../src/main/tutorial/versions.ts";
import { WHATS_NEW_TITLE } from "../../src/main/whats-new.ts";

/** A commit that touched the app, as `git log` gives it. */
export interface Commit {
  readonly sha: string;
  readonly author: string;
  readonly subject: string;
}

interface Common {
  readonly version: string;
  /** The tag the changes start after; none for the first release. */
  readonly since: string | undefined;
  /** Newest first. The caller keeps only commits that touched the app. */
  readonly commits: readonly Commit[];
  /** The repository's page, such as https://github.com/owner/repo. */
  readonly repoUrl: string;
}

export type NotesInput =
  | (Common & {
      readonly channel: "stable";
      /** changelog: the entries for the Mac (true) or Windows (false). */
      readonly changelog: (mac: boolean) => readonly ReleaseNotes[];
      /** The download table, .github/release-notes.md. */
      readonly downloads: string;
    })
  | (Common & {
      readonly channel: "nightly";
      /** The commit the nightly is built from. */
      readonly sha: string;
    });

const GROUPS = ["Features", "Fixes", "Dependencies"] as const;

type Group = (typeof GROUPS)[number];

const CONVENTIONAL =
  /^(?<type>[a-z]+)(?:\((?<scope>[^)]*)\))?!?: (?<description>.+)$/u;

const PULL_REQUEST = /\s*\(#(?<number>\d+)\)$/u;

const DEPENDENCY_SCOPES = new Set(["deps", "deps-dev"]);

const groupOf = (
  author: string,
  type: string | undefined,
  scope: string | undefined
): Group | undefined => {
  if (
    author === "dependabot[bot]" ||
    type === "deps" ||
    (scope !== undefined && DEPENDENCY_SCOPES.has(scope))
  ) {
    return "Dependencies";
  }

  if (type === "feat") {
    return "Features";
  }

  return type === "fix" || type === "perf" ? "Fixes" : undefined;
};

const capitalize = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1);

const item = (commit: Commit, description: string, repoUrl: string): string => {
  const number = PULL_REQUEST.exec(description)?.groups?.number;
  const text = capitalize(description.replace(PULL_REQUEST, ""));

  return number === undefined
    ? `- ${text} ([${commit.sha.slice(0, 7)}](${repoUrl}/commit/${commit.sha}))`
    : `- ${text} ([#${number}](${repoUrl}/pull/${number}))`;
};

/** Features, fixes and dependency updates, from Conventional Commit subjects. */
const changes = ({ commits, repoUrl, since, version }: Common): string => {
  const entries = commits.flatMap((commit) => {
    const parsed = CONVENTIONAL.exec(commit.subject)?.groups;
    const group = groupOf(commit.author, parsed?.type, parsed?.scope);

    return group === undefined
      ? []
      : [
          {
            group,
            line: item(commit, parsed?.description ?? commit.subject, repoUrl),
          },
        ];
  });

  const sections = GROUPS.flatMap((group) => {
    const lines = entries.flatMap((each) =>
      each.group === group ? [each.line] : []
    );

    return lines.length === 0 ? [] : [`### ${group}\n\n${lines.join("\n")}`];
  });

  return [
    since === undefined ? "## Changes" : `## Changes since ${since}`,
    ...(sections.length > 0
      ? sections
      : [
          commits.length === 0
            ? "No changes to the app."
            : "Internal changes only, such as refactors and build changes.",
        ]),
    ...(since === undefined
      ? []
      : [
          `[Compare ${since}…v${version}](${repoUrl}/compare/${since}...v${version})`,
        ]),
  ].join("\n\n");
};

/**
 * What's new since the previous stable, with the Windows text wherever it differs. Every entry after
 * `since` counts, as on the app's card: a version tagged but never published reached no one.
 */
const whatsNew = (
  version: string,
  since: string | undefined,
  notes: (mac: boolean) => readonly ReleaseNotes[]
): string => {
  const included = (each: ReleaseNotes): boolean =>
    compareVersions(each.version, version) <= 0 &&
    (since === undefined
      ? each.version === version
      : compareVersions(each.version, since.replace(/^v/u, "")) > 0);

  const newChanges = (mac: boolean) => {
    const entries = notes(mac);

    if (!entries.some((each) => each.version === version)) {
      throw new Error(`changelog.ts has no entry for ${version}`);
    }

    return entries.filter(included).flatMap((each) => each.changes);
  };

  const windows = newChanges(false);

  const items = newChanges(true).map((change, at) => {
    const other = windows[at]?.text ?? change.text;

    return other === change.text
      ? `- **${change.title}.** ${change.text}`
      : `- **${change.title}**\n  - macOS: ${change.text}\n  - Windows: ${other}`;
  });

  return `## ${WHATS_NEW_TITLE}\n\n${items.join("\n")}`;
};

/** The body of a GitHub release: the changelog for its version. */
export const releaseNotes = (input: NotesInput): string => {
  if (input.channel === "stable") {
    return `${[
      whatsNew(input.version, input.since, input.changelog),
      changes(input),
      `## Download\n\n${input.downloads.trim()}`,
    ].join("\n\n")}\n`;
  }

  const { repoUrl, sha, version } = input;
  const name = `inset-shelf-${version}`;

  return `${[
    `Nightly build of [\`${sha.slice(0, 7)}\`](${repoUrl}/commit/${sha}), for testing. To get nightly builds as updates, switch the update channel to Nightly in Settings.`,
    changes(input),
    `## Download\n\nDownload \`${name}-mac-arm64.dmg\` (Apple silicon), \`${name}-mac-x64.dmg\` (Intel Mac) or \`${name}-win-x64.exe\` (Windows) from the assets below. Check a download against \`SHA256SUMS.txt\` with \`shasum -a 256 -c --ignore-missing SHA256SUMS.txt\`.`,
  ].join("\n\n")}\n`;
};

import type { ReleaseNotes } from "@shared/tutorial";
import { describe, expect, it } from "vite-plus/test";

import { releaseNotes } from "./notes.ts";
import type { Commit } from "./notes.ts";

const repoUrl = "https://github.com/owner/repo";

const commit = (subject: string, author = "Levin"): Commit => ({
  author,
  sha: "0123456789abcdef0123456789abcdef01234567",
  subject,
});

/** Pushed straight to main, so its subject names no PR. */
const direct: Commit = {
  author: "Levin",
  sha: "fedcba9876543210fedcba9876543210fedcba98",
  subject: "perf(search): index captions once",
};

const commits: readonly Commit[] = [
  commit("feat(shelf): faster note capture (#60)"),
  commit("docs: rewrite the release guide (#58)"),
  commit("fix: keep the scroll position (#57)"),
  commit(
    "chore(deps-dev): bump typescript from 5.9.3 to 7.0.2 (#53)",
    "dependabot[bot]"
  ),
  direct,
  commit("chore(deps): pin all dependencies to exact versions (#61)"),
  commit("refactor: split the store (#55)"),
  commit("Merge something by hand"),
  commit("feat!: drop macOS 12 (#54)"),
  commit("build(deps): bump electron (#52)"),
];

const changelog = (mac: boolean): readonly ReleaseNotes[] => [
  {
    changes: [
      {
        kind: "improvement",
        text: "Opens with the note field ready.",
        title: "Faster note capture",
      },
      {
        kind: "feature",
        text: mac
          ? "Press ⌘/ to change a shortcut."
          : "Press Ctrl+/ to change a shortcut.",
        title: "Custom shortcuts",
      },
    ],
    spotlight: [],
    version: "0.3.1",
  },
  {
    changes: [{ kind: "fix", text: "An older change.", title: "Older" }],
    spotlight: [],
    version: "0.3.0",
  },
];

const stable = (version = "0.3.1"): string =>
  releaseNotes({
    channel: "stable",
    commits,
    downloads: "| Platform | File |\n",
    repoUrl,
    since: "v0.3.0",
    version,
    changelog,
  });

describe(releaseNotes, () => {
  it("groups features, fixes and dependency updates, each linked to its PR, and drops the rest", () => {
    expect(stable()).toContain(
      [
        "## Changes since v0.3.0",
        "### Features",
        [
          "- Faster note capture ([#60](https://github.com/owner/repo/pull/60))",
          "- Drop macOS 12 ([#54](https://github.com/owner/repo/pull/54))",
        ].join("\n"),
        "### Fixes",
        [
          "- Keep the scroll position ([#57](https://github.com/owner/repo/pull/57))",
          "- Index captions once ([fedcba9](https://github.com/owner/repo/commit/fedcba9876543210fedcba9876543210fedcba98))",
        ].join("\n"),
        "### Dependencies",
        [
          "- Bump typescript from 5.9.3 to 7.0.2 ([#53](https://github.com/owner/repo/pull/53))",
          "- Pin all dependencies to exact versions ([#61](https://github.com/owner/repo/pull/61))",
          "- Bump electron ([#52](https://github.com/owner/repo/pull/52))",
        ].join("\n"),
        "[Compare v0.3.0…v0.3.1](https://github.com/owner/repo/compare/v0.3.0...v0.3.1)",
      ].join("\n\n")
    );

    for (const dropped of ["release guide", "split the store", "Merge"]) {
      expect(stable()).not.toContain(dropped);
    }
  });

  it("files any dependabot commit under dependencies", () => {
    const notes = releaseNotes({
      channel: "nightly",
      commits: [commit("Bump electron to 45.5.1 (#70)", "dependabot[bot]")],
      repoUrl,
      sha: "4e5d672f9781ea9029efb538c86fdb7a9f10add2",
      since: "v0.3.1",
      version: "0.3.2-nightly.20261130.12",
    });

    expect(notes).toContain(
      "### Dependencies\n\n- Bump electron to 45.5.1 ([#70](https://github.com/owner/repo/pull/70))"
    );
  });

  it("lists only the commits the caller passes, so the app-path filter stays with the caller", () => {
    const notes = releaseNotes({
      channel: "nightly",
      commits: [commit("feat(shelf): faster note capture (#60)")],
      repoUrl,
      sha: "4e5d672f9781ea9029efb538c86fdb7a9f10add2",
      since: "v0.3.1",
      version: "0.3.2-nightly.20261130.12",
    });

    expect(notes.match(/^- /gmu)).toHaveLength(1);
  });

  it.each([
    { range: [], says: "No changes to the app." },
    {
      range: [commit("refactor(shelf): split the store (#62)")],
      says: "Internal changes only, such as refactors and build changes.",
    },
  ])(
    "says $says when no feature, fix or dependency update is in the range",
    ({ range, says }) => {
      const notes = releaseNotes({
        channel: "nightly",
        commits: range,
        repoUrl,
        sha: "4e5d672f9781ea9029efb538c86fdb7a9f10add2",
        since: "v0.3.1",
        version: "0.3.2-nightly.20261130.12",
      });

      expect(notes).toContain(`## Changes since v0.3.1\n\n${says}`);
    }
  );

  it("opens a stable release with its What's new, showing Windows text only where it differs, and ends with the downloads", () => {
    const notes = stable();

    expect(notes).toMatch(
      /^## What’s new\n\n- \*\*Faster note capture\.\*\* Opens with the note field ready\.\n- \*\*Custom shortcuts\*\*\n {2}- macOS: Press ⌘\/ to change a shortcut\.\n {2}- Windows: Press Ctrl\+\/ to change a shortcut\.\n\n## Changes/u
    );
    expect(notes).not.toContain("An older change");
    expect(notes).toMatch(/## Download\n\n\| Platform \| File \|\n$/u);
  });

  it("collects every What's new entry since the previous stable, so a version never published isn't lost", () => {
    const notes = releaseNotes({
      channel: "stable",
      commits,
      downloads: "| Platform | File |\n",
      repoUrl,
      since: "v0.2.0",
      version: "0.3.1",
      changelog,
    });

    expect(notes).toContain(
      "- **Faster note capture.** Opens with the note field ready."
    );
    expect(notes).toContain("- **Older.** An older change.");
  });

  it("refuses a stable release without a What's new entry", () => {
    expect(() => stable("0.3.2")).toThrow("no entry for 0.3.2");
  });

  it("introduces a nightly by its commit and names its versioned installers, not the stable ones", () => {
    const notes = releaseNotes({
      channel: "nightly",
      commits,
      repoUrl,
      sha: "4e5d672f9781ea9029efb538c86fdb7a9f10add2",
      since: "v0.3.2-nightly.20261129.11",
      version: "0.3.2-nightly.20261130.12",
    });

    expect(notes).toMatch(
      /^Nightly build of \[`4e5d672`\]\(https:\/\/github\.com\/owner\/repo\/commit\/4e5d672f9781ea9029efb538c86fdb7a9f10add2\), for testing\..* Settings\.\n\n## Changes since v0\.3\.2-nightly\.20261129\.11\n/u
    );
    expect(notes).toContain(
      "`inset-shelf-0.3.2-nightly.20261130.12-mac-arm64.dmg`"
    );
    expect(notes).not.toContain("Inset-Shelf-mac-arm64.dmg");
    expect(notes).not.toContain("What’s new");
  });

  it("lists every change when there is no earlier tag", () => {
    const notes = releaseNotes({
      channel: "nightly",
      commits,
      repoUrl,
      sha: "4e5d672f9781ea9029efb538c86fdb7a9f10add2",
      since: undefined,
      version: "0.3.2-nightly.20261130.12",
    });

    expect(notes).toContain("## Changes\n\n### Features");
    expect(notes).not.toContain("Compare");
  });
});

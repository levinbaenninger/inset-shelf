import { describe, expect, it } from "vite-plus/test";

import {
  capReleaseChanges,
  countReleaseChanges,
  groupReleaseChanges,
} from "./tutorial";
import type { ReleaseChange, ReleaseChangeKind } from "./tutorial";

const change = (kind: ReleaseChangeKind, title: string): ReleaseChange => ({
  kind,
  text: `${title}, in words.`,
  title,
});

describe(groupReleaseChanges, () => {
  it("leads with what's new and improved, then fixes and security, each in the order written", () => {
    const groups = groupReleaseChanges([
      change("fix", "Fix A"),
      change("security", "Safer B"),
      change("improvement", "Better C"),
      change("feature", "New D"),
      change("fix", "Fix E"),
      change("feature", "New F"),
    ]);

    expect(
      groups.map((group) => ({
        kind: group.kind,
        minor: group.minor,
        titles: group.changes.map((each) => each.title),
      }))
    ).toStrictEqual([
      { kind: "feature", minor: false, titles: ["New D", "New F"] },
      { kind: "improvement", minor: false, titles: ["Better C"] },
      { kind: "fix", minor: true, titles: ["Fix A", "Fix E"] },
      { kind: "security", minor: true, titles: ["Safer B"] },
    ]);
  });

  it("leaves out kinds the release has nothing for", () => {
    expect(
      groupReleaseChanges([change("fix", "Fix A")]).map((group) => group.kind)
    ).toStrictEqual(["fix"]);
    expect(groupReleaseChanges([])).toStrictEqual([]);
  });
});

/** The quieter changes in words, as What's new folds them. */
const minor = (changes: readonly ReleaseChange[]): string =>
  countReleaseChanges(
    groupReleaseChanges(changes).filter((group) => group.minor)
  );

describe(countReleaseChanges, () => {
  it("counts each group in words", () => {
    expect(minor([change("fix", "A")])).toBe("1 fix");
    expect(
      minor([change("fix", "A"), change("fix", "B"), change("security", "C")])
    ).toBe("2 fixes and 1 security change");
    expect(
      countReleaseChanges(
        groupReleaseChanges([
          change("feature", "A"),
          change("improvement", "B"),
          change("improvement", "C"),
          change("security", "D"),
          change("security", "E"),
        ])
      )
    ).toBe("1 new feature, 2 improvements and 2 security changes");
  });
});

describe(capReleaseChanges, () => {
  const groups = groupReleaseChanges([
    change("feature", "A"),
    change("feature", "B"),
    change("improvement", "C"),
    change("improvement", "D"),
  ]);

  it("keeps the first changes in order and counts the rest", () => {
    const { hidden, shown } = capReleaseChanges(groups, 3);

    expect(
      shown.flatMap((group) => group.changes.map((each) => each.title))
    ).toStrictEqual(["A", "B", "C"]);
    expect(hidden).toBe(1);
  });

  it("drops a group the cap leaves empty", () => {
    const { hidden, shown } = capReleaseChanges(groups, 2);

    expect(shown.map((group) => group.kind)).toStrictEqual(["feature"]);
    expect(hidden).toBe(2);
  });

  it("hides nothing under the cap", () => {
    expect(capReleaseChanges(groups, 5).hidden).toBe(0);
  });
});

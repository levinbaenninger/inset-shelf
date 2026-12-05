import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { changelog } from "./changelog";
import { compareVersions } from "./tutorial/versions";

const desktop = path.resolve(import.meta.dirname, "../..");

const { version } = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf-8")));

/** Every `coach("…")` anchor the shelf's page marks. */
const shelfAnchors = (): ReadonlySet<string> => {
  const renderer = path.join(desktop, "src/renderer");

  const files = readdirSync(renderer, {
    recursive: true,
    withFileTypes: true,
  }).flatMap((each) =>
    each.isFile() && each.name.endsWith(".tsx")
      ? [path.join(each.parentPath, each.name)]
      : []
  );

  return new Set(
    files.flatMap((file) =>
      [
        ...readFileSync(file, "utf-8").matchAll(
          /coach\(\s*"(?<anchor>[a-z0-9-]+)"/gu
        ),
      ].map((match) => match.groups?.anchor ?? "")
    )
  );
};

describe(changelog, () => {
  it.each([true, false])(
    "has a changelog entry for the app's version (mac: %s), so every release ships with one",
    (mac) => {
      expect(changelog(mac).map((each) => each.version)).toContain(version);
    }
  );

  it("lists each release once, newest first, with something to say", () => {
    const releases = changelog(true);
    const versions = releases.map((each) => each.version);

    expect(versions).toStrictEqual(
      versions.toSorted((a, b) => compareVersions(b, a))
    );
    expect(new Set(versions).size).toBe(versions.length);

    for (const each of releases) {
      expect(each.version).toMatch(/^\d+\.\d+\.\d+$/u);
      expect(each.changes.length).toBeGreaterThan(0);
    }
  });

  it("says what kind each change is, and names each once per release", () => {
    for (const mac of [true, false]) {
      for (const each of changelog(mac)) {
        const titles = each.changes.map((change) => change.title);

        expect(new Set(titles).size).toBe(titles.length);

        for (const change of each.changes) {
          expect(["feature", "improvement", "fix", "security"]).toContain(
            change.kind
          );
        }
      }
    }
  });

  it("spotlights only controls the shelf marks", () => {
    const anchors = shelfAnchors();

    for (const mac of [true, false]) {
      for (const step of changelog(mac).flatMap((each) => each.spotlight)) {
        expect(anchors).toContain(step.anchor);
      }
    }
  });
});

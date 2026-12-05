import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { resolveShortcuts } from "@shared/keybindings";
import { shelfMenu } from "@shared/menus";
import { emptyShelf, ItemIdSchema, SectionIdSchema } from "@shared/shelf";
import type { ItemId } from "@shared/shelf";
import { shortcutLabels } from "@shared/shortcut";
import { DRAWING_TOOL_KEYS, shortcutSheet } from "@shared/shortcuts";
import { describe, expect, it } from "vite-plus/test";

import { HELP_URL } from "./app-menu";
import { createShelfController } from "./shelf-controller";
import {
  removeShelfExamples,
  SHELF_TASK_IDS,
  shelfExamples,
  shelfHints,
  shelfSpotlight,
  shelfTasks,
  shelfTutorialExamples,
} from "./shelf-tutorial";
import type { TutorialRecord, TutorialStore } from "./tutorial/store";
import { createTutorial } from "./tutorial/tutorial";

/** Every key the app answers, as its Keyboard Shortcuts sheet and labels write them for the system. */
const realKeys = (mac: boolean): ReadonlySet<string> => {
  const labels = shortcutLabels(mac);

  return new Set<string>([
    ...shortcutSheet(mac, resolveShortcuts({}, mac)).flatMap((group) =>
      group.rows.flatMap((row) => row.keys)
    ),
    labels.copy,
    labels.doubleShift,
    labels.screenshot,
    ...Object.values(DRAWING_TOOL_KEYS),
  ]);
};

const RENDERER = path.resolve(import.meta.dirname, "../renderer");

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      return sources(full);
    }

    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx")
      ? [readFileSync(full, "utf-8")]
      : [];
  });

/** The anchors the renderer marks: coach("id"), and the checklist's own task rows. */
const markedAnchors = (): ReadonlySet<string> =>
  new Set([
    ...sources(RENDERER).flatMap((text) =>
      [...text.matchAll(/coach\(\s*"(?<id>[a-z][a-z0-9-]*)"\s*\)/gu)].flatMap(
        (match) => (match.groups?.id === undefined ? [] : [match.groups.id])
      )
    ),
    ...shelfTasks(true).map((task) => `task-${task.id}`),
  ]);

describe("Inset Shelf's tutorial", () => {
  it("shows only keys the app really answers to, on macOS and Windows", () => {
    for (const mac of [true, false]) {
      const keys = realKeys(mac);

      expect(
        shelfTasks(mac)
          .flatMap((task) => (task.keys === null ? [] : [task.keys]))
          .filter((shown) => !keys.has(shown))
      ).toStrictEqual([]);
    }
  });

  it("points only at controls the pages mark", () => {
    const anchors = markedAnchors();

    const pointedAt = [
      ...shelfTasks(true).flatMap((task) =>
        task.anchor === null ? [] : [task.anchor]
      ),
      ...shelfHints(true).map((hint) => hint.anchor),
      ...shelfSpotlight(true).map((step) => step.anchor),
    ];

    expect(pointedAt.filter((anchor) => !anchors.has(anchor))).toStrictEqual(
      []
    );
  });

  it("ties hints to tasks it has, and has between four and six walkthrough stops", () => {
    const tasks = new Set(shelfTasks(true).map((task) => task.id));

    expect({
      hints: shelfHints(true).flatMap((hint) =>
        hint.task === null || tasks.has(hint.task) ? [] : [hint.task]
      ),
      steps: shelfSpotlight(true).length,
      tasks: [...tasks].toSorted(),
    }).toStrictEqual({
      hints: [],
      steps: 6,
      tasks: Object.values(SHELF_TASK_IDS).toSorted(),
    });
  });

  it("names at the ⋯ stop only what that menu holds, Help among them", () => {
    const words = [
      "Float on Top",
      "Help",
      "Keyboard Shortcuts",
      "New Window Link",
      "Settings",
    ];

    const named = (mac: boolean) => {
      const stop = shelfSpotlight(mac).find((step) => step.id === "menu");

      const labels = new Set(
        shelfMenu(mac ? null : { floatOnTop: false }).flatMap((entry) =>
          entry.kind === "choice" ? [entry.label.replace("…", "")] : []
        )
      );

      const said = words.filter((word) => stop?.text.includes(word) === true);

      return {
        missing: said.filter((word) => !labels.has(word)),
        namesHelp: said.includes("Help"),
      };
    };

    for (const mac of [true, false]) {
      expect(named(mac)).toStrictEqual({ missing: [], namesHelp: true });
    }
  });

  it("writes the examples' keys for the system, and gives one a source line", () => {
    const mac = shelfExamples(true).map((example) => example.text);
    const windows = shelfExamples(false).map((example) => example.text);

    expect({
      mac: mac.filter((text) => text.includes("⇧ ⇧") || text.includes("⌘C")),
      source: shelfExamples(true).filter((example) => example.context !== null)
        .length,
      windows: windows.filter(
        (text) => text.includes("Shift Shift") || text.includes("Ctrl+C")
      ),
    }).toMatchObject({ mac: { length: 2 }, source: 1, windows: { length: 2 } });
  });

  it("names the docs on the source line that opens them", () => {
    expect(
      shelfExamples(true).find((example) => example.context !== null)?.context
    ).toMatchObject({ title: "Inset Shelf user guide", url: HELP_URL });
  });
});

describe(removeShelfExamples, () => {
  const ids = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
  ].map((id) => ItemIdSchema.parse(id));

  const shelf = (saves: boolean, stuck: ReadonlySet<string> = new Set()) => {
    const items = new Set<ItemId>(ids);

    return {
      has: (id: ItemId) => items.has(id),
      items,
      remove: (id: ItemId) => {
        if (!stuck.has(id)) {
          items.delete(id);
        }
      },
      saved: async () => await Promise.resolve(saves),
    };
  };

  it("reports the examples removed once the shelf on disk no longer holds them", async () => {
    const saving = shelf(true, new Set([ids[1] ?? ""]));

    await expect(removeShelfExamples(ids, saving)).resolves.toStrictEqual([
      ids[0],
    ]);
  });

  it("reports none removed when the save fails, so they stay examples to remove again", async () => {
    // As on Windows with a read-only shelf.json: gone from the shelf in memory, still on disk.
    const failing = shelf(false);

    await expect(removeShelfExamples(ids, failing)).resolves.toStrictEqual([]);
    expect(failing.items.size).toBe(0);
  });
});

/** A shelf whose saves always land, as the examples' first launch had it. */
const savingShelf = () => {
  let next = 0;

  const id = () =>
    `00000000-0000-4000-8000-${String((next += 1)).padStart(12, "0")}`;

  return createShelfController({
    deleteAttachment: async () => {
      await Promise.resolve();
    },
    env: {
      newItemId: () => ItemIdSchema.parse(id()),
      newSectionId: () => SectionIdSchema.parse(id()),
      now: () => new Date("2026-12-04T10:00:00.000Z"),
    },
    initial: emptyShelf(SectionIdSchema.parse(id())),
    restore: async () => await Promise.resolve(false),
    save: async () => await Promise.resolve({ ok: true }),
    setTimer: () => () => {},
    status: {
      floatOnTop: true,
      keys: "granted",
      problem: null,
      quitPrompt: null,
      readOnly: false,
      saveError: null,
      selectionCapture: true,
    },
  });
};

/** The tutorial on a first run, as the app starts it, with the examples for these keys. */
const firstRunTutorial = (
  controller: ReturnType<typeof savingShelf>,
  store: TutorialStore,
  captureSelection: string
) =>
  createTutorial({
    doneText: "",
    examples: shelfTutorialExamples({
      controller,
      examples: () =>
        shelfExamples(true, resolveShortcuts({ captureSelection }, true)),
    }),
    firstRun: async () => await Promise.resolve(true),
    hints: () => [],
    home: "shelf",
    onChange: () => {},
    pageVisible: () => true,
    spotlight: [],
    store,
    tasks: () => [],
    title: "",
  });

/** A first run whose tutorial record never saved, after it added the examples. */
const failedFirstRun = async (
  controller: ReturnType<typeof savingShelf>
): Promise<void> => {
  const failed = firstRunTutorial(
    controller,
    {
      read: async () => await Promise.resolve(null),
      write: async () => {
        await Promise.reject(new Error("The disk is full."));
      },
    },
    "DoubleShift"
  );

  await failed.load();
  await failed.settled();
};

/** The next launch, still the first run, with other capture keys chosen in setup since. */
const resumedFirstRun = async (
  controller: ReturnType<typeof savingShelf>
): Promise<ReturnType<typeof firstRunTutorial>> => {
  let saved: TutorialRecord | null = null;

  const resumed = firstRunTutorial(
    controller,
    {
      read: async () => await Promise.resolve(saved),
      write: async (next) => {
        saved = next;
        await Promise.resolve();
      },
    },
    "DoubleControl"
  );

  await resumed.load();

  return resumed;
};

const removeExamples = async (
  tutorial: ReturnType<typeof firstRunTutorial>
): Promise<void> => {
  tutorial.act("shelf", { kind: "removeExamples" });
  await tutorial.settled();
};

const texts = (controller: ReturnType<typeof savingShelf>) =>
  controller.snapshot().doc.items.map((item) => item.text);

describe(shelfTutorialExamples, () => {
  it("adds the examples once when the tutorial's record failed to save, and removes them all", async () => {
    const controller = savingShelf();

    await failedFirstRun(controller);

    const added = texts(controller);
    const resumed = await resumedFirstRun(controller);

    expect([added.length, texts(controller)]).toStrictEqual([4, added]);

    await removeExamples(resumed);

    expect(texts(controller)).toStrictEqual([]);
  });

  it("keeps a note the user wrote in an example's words", async () => {
    const controller = savingShelf();

    await failedFirstRun(controller);

    const [, checkMeOff] = texts(controller);

    controller.apply({
      context: null,
      html: null,
      text: checkMeOff ?? "",
      type: "addText",
      via: "typed",
    });

    await removeExamples(await resumedFirstRun(controller));

    expect(texts(controller)).toStrictEqual([checkMeOff]);
  });

  it("removes an example the user edited", async () => {
    const controller = savingShelf();

    await failedFirstRun(controller);

    const [first] = controller.snapshot().doc.items;

    controller.apply({
      id: first?.id ?? ItemIdSchema.parse(randomUUID()),
      text: "My own words now",
      type: "editText",
    });

    const resumed = await resumedFirstRun(controller);

    expect(texts(controller)).toHaveLength(4);

    await removeExamples(resumed);

    expect(texts(controller)).toStrictEqual([]);
  });
});

describe("Inset Shelf's tutorial with the user's own keys", () => {
  it("teaches the keys the user chose", () => {
    const keys = resolveShortcuts(
      { captureSelection: "DoubleControl", newDrawing: null },
      true
    );

    const tasks = shelfTasks(true, keys);
    const save = tasks.find((task) => task.id === SHELF_TASK_IDS.doubleShift);
    const draw = tasks.find((task) => task.id === SHELF_TASK_IDS.pinOrSketch);

    expect(save?.how).toContain("tap Control twice (⌃ ⌃)");
    expect(save?.how).not.toContain("Shift");
    expect(draw?.how.startsWith("+ › New Drawing")).toBeTruthy();
    expect(draw?.keys).toBeNull();
  });
});

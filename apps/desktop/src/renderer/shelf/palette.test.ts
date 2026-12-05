import { CODE_EDITORS } from "@shared/code-editors";
import { textEntry } from "@shared/fixtures/entries";
import { resolveShortcuts } from "@shared/keybindings";
import { emptyShelf, SectionIdSchema } from "@shared/shelf";
import type { ShelfDoc, ShelfItem } from "@shared/shelf";
import { describe, expect, it } from "vite-plus/test";

import {
  matchActions,
  matchItems,
  paletteActions,
  paletteGroups,
} from "./palette";
import type { PaletteActions, PaletteContext, PaletteGroup } from "./palette";

const uuid = (n: number): string =>
  `3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b${String(n).padStart(2, "0")}`;

const INBOX = SectionIdSchema.parse(uuid(1));
const LATER = SectionIdSchema.parse(uuid(2));

const marco = textEntry({ id: uuid(10), sectionId: INBOX, text: "Call Marco" });

const movers = textEntry({
  done: true,
  id: uuid(11),
  sectionId: LATER,
  text: "Book the movers",
});

const doc: ShelfDoc = {
  ...emptyShelf(INBOX),
  items: [marco, movers],
  sections: [
    { id: INBOX, name: "Inbox" },
    { id: LATER, name: "Later" },
  ],
};

const context = (fields: Partial<PaletteContext> = {}): PaletteContext => ({
  chatLookups: false,
  composing: false,
  details: null,
  doc,
  editors: CODE_EDITORS,
  here: [],
  keys: resolveShortcuts({}, true),
  mac: true,
  picked: [],
  selected: null,
  windowMenu: null,
  ...fields,
});

const labels = (group: PaletteGroup | null): readonly string[] =>
  group?.actions.map((action) => action.label) ?? [];

const find = ({ shelf, target }: PaletteActions, label: string) =>
  [...(target?.actions ?? []), ...shelf.actions].find(
    (action) => action.label === label
  );

const runs = (group: PaletteGroup | null) =>
  Object.fromEntries(
    group?.actions.map((action) => [action.label, action.run]) ?? []
  );

describe(paletteActions, () => {
  it("offers only the shelf's actions with nothing selected, never itself", () => {
    const groups = paletteActions(context());

    expect(groups.target).toBeNull();
    expect(labels(groups.shelf)).toStrictEqual([
      "New Note",
      "New Section",
      "New Drawing…",
      "New Window Link…",
      "Attach Files…",
      "Take Screenshot…",
      "Search the Shelf",
      "Keyboard Shortcuts",
      "Archive",
      "Settings",
      "Help",
    ]);
  });

  it("offers Archive Checked Items only where the section new items go to has checked ones", () => {
    expect(
      find(paletteActions(context()), "Archive Checked Items")
    ).toBeUndefined();

    const later = { ...doc, activeSectionId: LATER };

    expect(
      find(paletteActions(context({ doc: later })), "Archive Checked Items")
        ?.run
    ).toStrictEqual({
      choice: { kind: "clearDone", sectionId: LATER },
      kind: "menu",
    });
  });

  it("puts the selected item's actions first, as its menu offers them", () => {
    const groups = paletteActions(context({ selected: marco }));

    expect(groups.target?.heading).toBe("Selected Item");
    expect(labels(groups.target)).toStrictEqual([
      "Copy",
      "Details",
      "Edit",
      "Check Off",
      "Move to Later",
      "Archive",
      "Delete",
      "Add Description",
      "Add Next Steps",
      "Set Due…",
      "Link Window…",
    ]);
    expect(find(groups, "Delete")).toMatchObject({
      destructive: true,
      run: { choice: { id: marco.id, kind: "remove" }, kind: "menu" },
    });
    expect(find(groups, "Add Description")).toMatchObject({
      accelerator: "CommandOrControl+D",
      run: { field: "description", id: marco.id, kind: "field" },
    });
  });

  it("offers what the item's menu does in its details while they show, never Details", () => {
    const groups = paletteActions(context({ details: marco, selected: marco }));

    expect(labels(groups.target)).not.toContain("Details");
    expect(labels(groups.target)).toContain("Delete");
    expect(
      labels(paletteActions(context({ selected: marco })).target)
    ).toContain("Details");
  });

  it("acts on the item whose details show when the search no longer finds it", () => {
    expect(
      find(paletteActions(context({ details: marco })), "Delete")
    ).toMatchObject({
      run: { choice: { id: marco.id, kind: "remove" } },
    });
  });

  it("offers Copy with Link only for an item that came from a page", () => {
    const fromPage: ShelfItem = {
      ...marco,
      context: {
        app: "Safari",
        appLink: null,
        code: null,
        title: "Status",
        url: "https://status.example.com/",
      },
    };

    expect(
      find(paletteActions(context({ selected: marco })), "Copy with Link")
    ).toBeUndefined();
    expect(
      find(paletteActions(context({ selected: fromPage })), "Copy with Link")
        ?.run
    ).toStrictEqual({
      choice: { id: marco.id, kind: "copyWithLink" },
      kind: "menu",
    });
  });

  it("offers one picked item's own actions, as for a selected one", () => {
    const groups = paletteActions(context({ picked: [marco] }));

    expect(groups.target?.heading).toBe("Selected Item");
    expect(find(groups, "Delete")?.run).toStrictEqual({
      choice: { id: marco.id, kind: "remove" },
      kind: "menu",
    });
    expect(runs(groups.target)).toMatchObject({
      "Add Description": { field: "description", id: marco.id, kind: "field" },
      "Add Next Steps": { field: "steps", id: marco.id, kind: "field" },
      "Link Window…": { id: marco.id, kind: "linkWindow" },
      "Set Due…": { field: "due", id: marco.id, kind: "field" },
    });
  });

  it("offers the note's own fields when it opens from the note field", () => {
    expect(paletteActions(context()).draft).toBeNull();

    const { draft } = paletteActions(context({ composing: true }));

    expect(draft?.heading).toBe("New Note");
    expect(runs(draft)).toStrictEqual({
      "Add Description": { field: "description", kind: "draftField" },
      "Add Next Steps": { field: "steps", kind: "draftField" },
      "Set Due…": { field: "due", kind: "draftField" },
    });
  });

  it("acts on every picked item when several are picked", () => {
    const groups = paletteActions(context({ picked: [marco, movers] }));

    expect(groups.target?.heading).toBe("2 Picked Items");
    expect(find(groups, "Delete 2 Items")?.run).toStrictEqual({
      choice: { ids: [marco.id, movers.id], kind: "removeMany" },
      kind: "menu",
    });
    expect(find(groups, "Details")).toBeUndefined();
  });

  it("shows the user's own keys, and none for a removed shortcut", () => {
    const keys = resolveShortcuts(
      { find: "Alt+CommandOrControl+F", newNote: null },
      true
    );

    const groups = paletteActions(context({ keys }));

    expect(find(groups, "Search the Shelf")?.accelerator).toBe(
      "Alt+CommandOrControl+F"
    );
    expect(find(groups, "New Note")?.accelerator).toBeNull();
    expect(find(groups, "Settings")?.accelerator).toBe("CommandOrControl+,");
  });

  it("holds Float on Top and the tutorial where there is no menu bar", () => {
    const windows = paletteActions(
      context({
        keys: resolveShortcuts({}, false),
        mac: false,
        windowMenu: { floatOnTop: false },
      })
    );

    expect(find(windows, "Float on Top")?.run).toStrictEqual({
      choice: { kind: "setFloatOnTop", on: true },
      kind: "menu",
    });
    expect(find(windows, "Getting Started")).toBeDefined();
    expect(find(paletteActions(context()), "Float on Top")).toBeUndefined();
  });

  it("offers Snap Back Beside Window once the shelf is dragged", () => {
    expect(
      find(
        paletteActions(context({ heldInPlace: true })),
        "Snap Back Beside Window"
      )?.run
    ).toStrictEqual({ choice: { kind: "snapBack" }, kind: "menu" });
    expect(
      find(paletteActions(context()), "Snap Back Beside Window")
    ).toBeUndefined();
  });

  it("gives every row its own key, though two say Archive", () => {
    const { draft, shelf, target } = paletteActions(
      context({ composing: true, selected: marco })
    );

    const keys = [
      ...(draft?.actions ?? []),
      ...(target?.actions ?? []),
      ...shelf.actions,
    ].map((action) => action.key);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

const headings = (overrides: Partial<PaletteContext>) =>
  paletteGroups(paletteActions(context(overrides))).map(
    (group) => group.heading
  );

describe(paletteGroups, () => {
  it("lists the items in hand's actions, then the shelf's, then the note field's", () => {
    expect(headings({ selected: marco })).toStrictEqual([
      "Selected Item",
      "Shelf",
    ]);
    expect(headings({ composing: true })).toStrictEqual(["Shelf", "New Note"]);
  });

  it("puts the note field's first when an item is in hand too, as their keys act on the note", () => {
    expect(headings({ composing: true, picked: [marco] })).toStrictEqual([
      "New Note",
      "Selected Item",
      "Shelf",
    ]);
  });
});

const matched = (overrides: Partial<PaletteContext>, query: string) =>
  matchActions(paletteGroups(paletteActions(context(overrides))), query);

const action = (label: string) => ({
  accelerator: null,
  destructive: false,
  key: label,
  label,
  run: { command: { kind: "find" }, kind: "command" } as const,
});

describe(matchActions, () => {
  it("keeps the actions whose labels hold every word typed, in any order", () => {
    expect(
      matched({ selected: marco }, "later move").map(labels)
    ).toStrictEqual([["Move to Later"]]);
  });

  it("leaves nothing when nothing matches", () => {
    expect(matched({}, "zebra")).toStrictEqual([]);
  });

  it("puts the action named exactly what was typed first, so Return opens the Archive", () => {
    const later = { ...doc, activeSectionId: LATER };
    const [first] = matched({ doc: later }, "  ARCHIVE ");

    expect(labels(first ?? null).slice(0, 2)).toStrictEqual([
      "Archive",
      "Archive Checked Items",
    ]);
  });

  it("puts the group holding an exact match first, else keeps the order", () => {
    const near = { actions: [action("Archive Checked Items")], heading: "A" };
    const exact = { actions: [action("Archive")], heading: "B" };

    expect(
      matchActions([near, exact], "archive").map((group) => group.heading)
    ).toStrictEqual(["B", "A"]);
    expect(
      matchActions([near, exact], "arch").map((group) => group.heading)
    ).toStrictEqual(["A", "B"]);
  });
});

describe(matchItems, () => {
  const now = new Date("2026-11-05T12:00:00.000Z");

  it("finds items across sections with the shelf's own search, naming each one's section", () => {
    expect(
      matchItems(context(), "", now, null).map(
        ({ item, section }) => `${item.text} · ${section}`
      )
    ).toStrictEqual(["Call Marco · Inbox", "Book the movers · Later"]);
    expect(
      matchItems(context(), "movers", now, null).map(({ item }) => item.id)
    ).toStrictEqual([movers.id]);
  });

  it("keeps only the items from the window beside the shelf for from:here, as the list does", () => {
    expect(
      matchItems(context({ here: [movers.id] }), "from:here", now, null).map(
        ({ item }) => item.id
      )
    ).toStrictEqual([movers.id]);
    expect(matchItems(context(), "from:here", now, null)).toStrictEqual([]);
  });

  it("leaves archived items in the Archive", () => {
    const archived = {
      ...doc,
      items: [{ ...marco, archivedAt: "2026-11-05T11:00:00.000Z" }, movers],
    };

    expect(
      matchItems(context({ doc: archived }), "marco", now, null).map(
        ({ item }) => item.id
      )
    ).toStrictEqual([]);
  });
});

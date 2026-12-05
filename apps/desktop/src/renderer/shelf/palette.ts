import type { CodeEditor } from "@shared/code-editors";
import type { DetailField, ShelfCommand } from "@shared/contracts";
import { parseSearch } from "@shared/due";
import type { ShortcutId, ShortcutMap } from "@shared/keybindings";
import { itemMenu, pickedMenu, shelfMenu } from "@shared/menus";
import type { MenuChoice, MenuEntry } from "@shared/menus";
import { groupItems, isArchived } from "@shared/shelf";
import type { ItemId, ShelfDoc, ShelfItem } from "@shared/shelf";

/**
 * What a palette action runs: a menu choice or a menu-bar command, as the
 * shelf already carries them out, a window main opens, or a field or window
 * link for the item it names, or a field for the note field.
 */
export type PaletteRun =
  | { readonly kind: "menu"; readonly choice: MenuChoice }
  | { readonly kind: "command"; readonly command: ShelfCommand }
  | { readonly kind: "main"; readonly call: "attachFiles" | "newDrawing" }
  | { readonly kind: "field"; readonly field: DetailField; readonly id: ItemId }
  | { readonly kind: "draftField"; readonly field: DetailField }
  | { readonly kind: "linkWindow"; readonly id: ItemId };

/** What a palette row was chosen for: an item to open, or an action to run. */
export type PaletteChoice =
  | { readonly kind: "item"; readonly id: ItemId }
  | { readonly kind: "action"; readonly run: PaletteRun };

export interface PaletteAction {
  /** Unique among the palette's rows: the same label can do two things, as Archive does. */
  readonly key: string;
  readonly label: string;
  /** The keys that run it without the palette, as the menus show them; null when it has none. */
  readonly accelerator: string | null;
  readonly destructive: boolean;
  readonly run: PaletteRun;
}

export interface PaletteGroup {
  readonly heading: string;
  readonly actions: readonly PaletteAction[];
}

/** The palette's actions, by what they act on; `paletteGroups` orders them. */
export interface PaletteActions {
  /** The note field's when the palette opened from it; else null. */
  readonly draft: PaletteGroup | null;
  /** The picked items' or the selected item's; null with neither. */
  readonly target: PaletteGroup | null;
  readonly shelf: PaletteGroup;
}

/** What the shelf holds when the palette opens: the actions depend on it. */
export interface PaletteContext {
  readonly doc: ShelfDoc;
  readonly mac: boolean;
  readonly keys: ShortcutMap;
  /** The item selected in the list, if any. */
  readonly selected: ShelfItem | null;
  /** Items picked together; with several, the palette acts on them instead. */
  readonly picked: readonly ShelfItem[];
  /** Where there is no menu bar, the shelf's menu holds Float on Top and the tutorial. */
  readonly windowMenu: {
    readonly floatOnTop: boolean;
    readonly feedbackCount?: number;
  } | null;
  /** The user dragged the shelf, so Snap Back Beside Window is on offer. */
  readonly heldInPlace?: boolean;
  readonly editors: readonly CodeEditor[];
  readonly chatLookups: boolean;
  /** The open items from the window the shelf opened beside, which `from:here` keeps. */
  readonly here: readonly ItemId[];
  /** Whether the palette opened from the note field. */
  readonly composing: boolean;
  /** The item whose details show, if any: the palette acts on it, with its menu there, even when the search no longer finds it. */
  readonly details: ShelfItem | null;
}

/** A menu's entries as palette actions: a submenu's entries carry its label, as "Move to Later". */
const fromMenu = (
  entries: readonly MenuEntry[],
  prefix: string,
  scope: string
): readonly PaletteAction[] =>
  entries.flatMap((entry): readonly PaletteAction[] => {
    if (entry.kind === "group") {
      return fromMenu(entry.entries, `${prefix}${entry.label} `, scope);
    }

    if (entry.kind !== "choice" || !entry.enabled) {
      return [];
    }

    const label = `${prefix}${entry.label}`;

    return [
      {
        accelerator: entry.accelerator ?? null,
        destructive: entry.destructive === true,
        key: `${scope}:${label}`,
        label,
        run: { choice: entry.choice, kind: "menu" },
      },
    ];
  });

const FIELDS: readonly (readonly [DetailField, string])[] = [
  ["description", "Add Description"],
  ["steps", "Add Next Steps"],
  ["due", "Set Due…"],
];

/** The field rows, for an item or the note field, each with its shortcut. */
const fieldActions = (
  keys: ShortcutMap,
  scope: string,
  run: (field: DetailField) => PaletteRun
): readonly PaletteAction[] =>
  FIELDS.map(([field, label]) => ({
    accelerator: keys[field],
    destructive: false,
    key: `${scope}:${label}`,
    label,
    run: run(field),
  }));

/** The menu bar's Item entries an item's own menu doesn't hold, for that item. */
const itemExtras = (
  keys: ShortcutMap,
  id: ItemId
): readonly PaletteAction[] => [
  ...fieldActions(keys, "item", (field) => ({ field, id, kind: "field" })),
  {
    accelerator: null,
    destructive: false,
    key: "item:Link Window…",
    label: "Link Window…",
    run: { id, kind: "linkWindow" },
  },
];

/** The menu bar's File and Edit entries the shelf's own menu leaves out. */
const shelfExtras = (context: PaletteContext): readonly PaletteAction[] => {
  const { doc, keys } = context;

  const action = (
    id: ShortcutId,
    label: string,
    run: PaletteRun
  ): PaletteAction => ({
    accelerator: keys[id],
    destructive: false,
    key: `shelf:${label}`,
    label,
    run,
  });

  const checked = doc.items.some(
    (item) =>
      !isArchived(item) && item.sectionId === doc.activeSectionId && item.done
  );

  return [
    action("newNote", "New Note", {
      command: { kind: "newNote" },
      kind: "command",
    }),
    action("newSection", "New Section", {
      choice: { kind: "newSection" },
      kind: "menu",
    }),
    action("newDrawing", "New Drawing…", { call: "newDrawing", kind: "main" }),
    action("newWindowLink", "New Window Link…", {
      choice: { kind: "newWindowLink" },
      kind: "menu",
    }),
    action("attachFiles", "Attach Files…", {
      call: "attachFiles",
      kind: "main",
    }),
    action("takeScreenshot", "Take Screenshot…", {
      command: { kind: "takeScreenshot" },
      kind: "command",
    }),
    action("find", "Search the Shelf", {
      command: { kind: "find" },
      kind: "command",
    }),
    ...(checked
      ? [
          {
            accelerator: null,
            destructive: false,
            key: "shelf:Archive Checked Items",
            label: "Archive Checked Items",
            run: {
              choice: { kind: "clearDone", sectionId: doc.activeSectionId },
              kind: "menu",
            },
          } satisfies PaletteAction,
        ]
      : []),
    action("shortcuts", "Keyboard Shortcuts", {
      choice: { kind: "shortcuts" },
      kind: "menu",
    }),
  ];
};

/** Choices the palette lists once, from its own rows, or never: itself. */
const LISTED_ELSEWHERE = new Set<MenuChoice["kind"]>([
  "commandPalette",
  "newSection",
]);

/** The actions for the item whose details show, else for the picked items when several are picked, else for the one item in hand; null with none. */
const targetGroup = (context: PaletteContext): PaletteGroup | null => {
  const { details, doc, keys, picked } = context;

  if (details === null && picked.length > 1) {
    return {
      actions: fromMenu(pickedMenu(picked, doc, keys), "", "picked"),
      heading: `${picked.length} Picked Items`,
    };
  }

  const item = details ?? context.selected ?? picked[0] ?? null;

  if (item === null) {
    return null;
  }

  const menu = itemMenu(
    item,
    doc,
    context.mac,
    details === null ? "row" : "details",
    keys,
    context.editors,
    context.chatLookups
  );

  return {
    actions: [...fromMenu(menu, "", "item"), ...itemExtras(keys, item.id)],
    heading: "Selected Item",
  };
};

/**
 * The actions that make sense now: the picked items' or the selected item's,
 * as their menus offer them, the shelf's own, and the note field's when the
 * palette opened from it. Each shows the user's keys for it.
 */
export const paletteActions = (context: PaletteContext): PaletteActions => {
  const shelf = [
    ...shelfExtras(context),
    ...fromMenu(
      shelfMenu(context.windowMenu, context.keys, context.heldInPlace),
      "",
      "shelf"
    ).filter(
      (action) =>
        action.run.kind !== "menu" ||
        !LISTED_ELSEWHERE.has(action.run.choice.kind)
    ),
  ];

  return {
    draft: context.composing
      ? {
          actions: fieldActions(context.keys, "draft", (field) => ({
            field,
            kind: "draftField",
          })),
          heading: "New Note",
        }
      : null,
    shelf: { actions: shelf, heading: "Shelf" },
    target: targetGroup(context),
  };
};

/**
 * The groups as the palette lists them: the items in hand's first, then the
 * shelf's, then the note field's. With an item in hand, the note field's come
 * before the item's same-named fields instead, as their keys act on the note.
 */
export const paletteGroups = ({
  draft,
  shelf,
  target,
}: PaletteActions): readonly PaletteGroup[] =>
  (target === null ? [shelf, draft] : [draft, target, shelf]).filter(
    (group): group is PaletteGroup => group !== null
  );

/** Whether every word typed is in the label, in any case and order. */
const labelMatches = (label: string, query: string): boolean => {
  const words = query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const text = label.toLocaleLowerCase();

  return words.every((word) => text.includes(word));
};

/**
 * The groups with only the actions whose labels hold every word typed, and
 * none left empty. An action named exactly what was typed comes first in its
 * group, and its group first, so Return runs it: "archive" opens the Archive,
 * not Archive Checked Items.
 */
export const matchActions = (
  groups: readonly PaletteGroup[],
  query: string
): readonly PaletteGroup[] => {
  const typed = query.trim().toLocaleLowerCase();

  const exact = (action: PaletteAction): boolean =>
    action.label.toLocaleLowerCase() === typed;

  const matched = groups.flatMap((group) => {
    const actions = group.actions.filter((action) =>
      labelMatches(action.label, query)
    );

    return actions.length === 0
      ? []
      : [
          {
            ...group,
            actions: [
              ...actions.filter(exact),
              ...actions.filter((action) => !exact(action)),
            ],
          },
        ];
  });

  return [
    ...matched.filter((group) => group.actions.some(exact)),
    ...matched.filter((group) => !group.actions.some(exact)),
  ];
};

export interface PaletteItem {
  readonly item: ShelfItem;
  readonly section: string;
}

/** The open items the shelf's own search finds for the query, across every section, in shelf order; `from:here` keeps `here`'s. */
export const matchItems = (
  { doc, here }: PaletteContext,
  query: string,
  now: Date,
  home: string | null
): readonly PaletteItem[] => {
  const fromHere = parseSearch(query).here;

  return groupItems(doc, query, now, null, home).flatMap((group) =>
    group.items.flatMap((item) =>
      fromHere && !here.includes(item.id)
        ? []
        : [{ item, section: group.section.name }]
    )
  );
};

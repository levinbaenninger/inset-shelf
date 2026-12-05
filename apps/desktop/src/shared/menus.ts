import {
  CODE_EDITORS,
  codeAction,
  codeWay,
  isCodeCapture,
} from "./code-editors";
import type { CodeEditor } from "./code-editors";
import { tagOf } from "./colors";
import { openTarget } from "./entry";
import { sendFeedbackLabel } from "./feedback";
import { resolveShortcuts } from "./keybindings";
import type { ShortcutId, ShortcutMap } from "./keybindings";
import { hasAttachments, hasDetails, isArchived, sourceLines } from "./shelf";
import type {
  HexColor,
  ItemColor,
  ItemId,
  Section,
  SectionId,
  ShelfDoc,
  ShelfItem,
} from "./shelf";

export type MenuChoice =
  | { readonly kind: "selectSection"; readonly id: SectionId }
  /** Several picked items at once. */
  | { readonly kind: "copyList"; readonly ids: readonly ItemId[] }
  | { readonly kind: "toggleMany"; readonly ids: readonly ItemId[] }
  | { readonly kind: "archiveMany"; readonly ids: readonly ItemId[] }
  | { readonly kind: "removeMany"; readonly ids: readonly ItemId[] }
  | {
      readonly kind: "moveMany";
      readonly ids: readonly ItemId[];
      readonly sectionId: SectionId;
    }
  | { readonly kind: "clearDone"; readonly sectionId: SectionId }
  | { readonly kind: "renameSection"; readonly id: SectionId }
  | { readonly kind: "removeSection"; readonly id: SectionId }
  | { readonly kind: "newSection" }
  | { readonly kind: "commandPalette" }
  | { readonly kind: "newWindowLink" }
  | { readonly kind: "openArchive" }
  | { readonly kind: "shortcuts" }
  | { readonly kind: "openSettings" }
  | { readonly kind: "setFloatOnTop"; readonly on: boolean }
  /** The shelf the user dragged goes back beside the window in front, and opens there again. */
  | { readonly kind: "snapBack" }
  | { readonly kind: "openHelp" }
  /** The tutorial's checklist comes back (Windows, where there is no Help menu). */
  | { readonly kind: "gettingStarted" }
  /** The tutorial's walkthrough (Windows, where there is no Help menu). */
  | { readonly kind: "showMeAround" }
  /** What's new comes back (Windows, where there is no Help menu). */
  | { readonly kind: "whatsNew" }
  /** Every release's changes, in the Changelog window (Windows, where there is no Help menu). */
  | { readonly kind: "changelog" }
  /** The feedback page in the browser, with the app's version filled in (Windows, where there is no Help menu). */
  | { readonly kind: "sendFeedback" }
  | { readonly kind: "copy"; readonly id: ItemId }
  | { readonly kind: "copyWithLink"; readonly id: ItemId }
  /** The window title, app and address an item came from, whole, as text. */
  | { readonly kind: "copySource"; readonly id: ItemId }
  | { readonly kind: "copyDetails"; readonly id: ItemId }
  /** The details view: every field, for editing. */
  | { readonly kind: "details"; readonly id: ItemId }
  /** Opens the entry's picture large, ready to draw on (`openTarget`). */
  | { readonly kind: "open"; readonly id: ItemId }
  /** Opens the page or desktop app an item came from. */
  | { readonly kind: "openSource"; readonly id: ItemId }
  | {
      readonly kind: "setColor";
      readonly id: ItemId;
      readonly color: ItemColor | HexColor | null;
    }
  | { readonly kind: "edit"; readonly id: ItemId }
  | { readonly kind: "toggleDone"; readonly id: ItemId }
  | { readonly kind: "archive"; readonly id: ItemId }
  | { readonly kind: "remove"; readonly id: ItemId }
  | {
      readonly kind: "moveTo";
      readonly id: ItemId;
      readonly sectionId: SectionId;
    };

export type MenuEntry =
  | { readonly kind: "separator" }
  /** Entries in a submenu under this label, such as the sections to move to. */
  | {
      readonly kind: "group";
      readonly label: string;
      readonly entries: readonly MenuEntry[];
    }
  | {
      readonly kind: "choice";
      readonly label: string;
      readonly choice: MenuChoice;
      readonly enabled: boolean;
      /** Deletes something: shown in red. */
      readonly destructive?: boolean;
      /** The shelf's own key for this action, shown at the right edge. */
      readonly accelerator?: string;
      /** A setting that is on, ticked at the right edge. */
      readonly checked?: boolean;
    }
  /** A row of colour swatches, the item's colour marked, and one to clear it. */
  | {
      readonly kind: "colors";
      readonly label: string;
      readonly id: ItemId;
      readonly current: ItemColor | HexColor | null;
    };

const SEPARATOR: MenuEntry = { kind: "separator" };

/** The defaults, for callers that don't pass the user's keys; ⌘ is written the same on every system. */
const DEFAULT_KEYS = resolveShortcuts({}, true);

/** A shortcut's keys on its entry; none once the user removed them. */
const keyOf = (
  keys: ShortcutMap,
  id: ShortcutId
): { readonly accelerator?: string } => {
  const binding = keys[id];

  return binding === null ? {} : { accelerator: binding };
};

/**
 * The ⋯ at the top of the shelf, and a right-click on empty space: start a
 * section, open Settings, open the docs. Without a menu bar (`windowMenu`, on
 * Windows) it also holds what the Window and Help menus would: Float on Top
 * and the tutorial. A window link (+, ⇧⌘L) and Keyboard Shortcuts (⌘/, the
 * Help menu, the tray) have their own ways in. Once the user has dragged the
 * shelf (`heldInPlace`), it offers to snap back beside the window in front.
 */
export const shelfMenu = (
  windowMenu: {
    readonly floatOnTop: boolean;
    /** Feedback notes waiting to go, shown on Send Feedback…. */
    readonly feedbackCount?: number;
  } | null = null,
  keys: ShortcutMap = DEFAULT_KEYS,
  heldInPlace = false
): readonly MenuEntry[] => [
  {
    ...keyOf(keys, "commandPalette"),
    choice: { kind: "commandPalette" },
    enabled: true,
    kind: "choice",
    label: "Command Palette",
  },
  {
    ...keyOf(keys, "newSection"),
    choice: { kind: "newSection" },
    enabled: true,
    kind: "choice",
    label: "New Section",
  },
  SEPARATOR,
  {
    ...keyOf(keys, "openArchive"),
    choice: { kind: "openArchive" },
    enabled: true,
    kind: "choice",
    label: "Archive",
  },
  SEPARATOR,
  ...(heldInPlace
    ? [
        {
          choice: { kind: "snapBack" },
          enabled: true,
          kind: "choice",
          label: "Snap Back Beside Window",
        } as const,
        SEPARATOR,
      ]
    : []),
  ...(windowMenu === null
    ? []
    : [
        {
          checked: windowMenu.floatOnTop,
          choice: { kind: "setFloatOnTop", on: !windowMenu.floatOnTop },
          enabled: true,
          kind: "choice",
          label: "Float on Top",
        } as const,
        SEPARATOR,
      ]),
  {
    ...keyOf(keys, "settings"),
    choice: { kind: "openSettings" },
    enabled: true,
    kind: "choice",
    label: "Settings",
  },
  ...(windowMenu === null
    ? []
    : [
        {
          choice: { kind: "gettingStarted" },
          enabled: true,
          kind: "choice",
          label: "Getting Started",
        } as const,
        {
          choice: { kind: "showMeAround" },
          enabled: true,
          kind: "choice",
          label: "Show Me Around",
        } as const,
        {
          choice: { kind: "whatsNew" },
          enabled: true,
          kind: "choice",
          label: "What’s New",
        } as const,
        {
          choice: { kind: "changelog" },
          enabled: true,
          kind: "choice",
          label: "Changelog",
        } as const,
      ]),
  {
    choice: { kind: "openHelp" },
    enabled: true,
    kind: "choice",
    label: "Help",
  },
  ...(windowMenu === null
    ? []
    : [
        {
          choice: { kind: "sendFeedback" },
          enabled: true,
          kind: "choice",
          label: sendFeedbackLabel(windowMenu.feedbackCount ?? 0),
        } as const,
      ]),
];

/** A section's ⋯ and right-click: new items here, rename, clear checked items, delete. */
export const sectionMenu = (
  section: Section,
  doc: ShelfDoc
): readonly MenuEntry[] => [
  ...(section.id === doc.activeSectionId
    ? []
    : [
        {
          choice: { id: section.id, kind: "selectSection" },
          enabled: true,
          kind: "choice",
          label: "Add Items Here",
        } satisfies MenuEntry,
      ]),
  {
    choice: { id: section.id, kind: "renameSection" },
    enabled: true,
    kind: "choice",
    label: "Rename",
  },
  {
    choice: { kind: "clearDone", sectionId: section.id },
    enabled: doc.items.some(
      (item) => !isArchived(item) && item.sectionId === section.id && item.done
    ),
    kind: "choice",
    label: "Archive Checked",
  },
  SEPARATOR,
  {
    choice: { id: section.id, kind: "removeSection" },
    destructive: true,
    enabled: doc.sections.length > 1,
    kind: "choice",
    label: "Delete Section",
  },
];

const moveTo = (item: ShelfItem, doc: ShelfDoc): readonly MenuEntry[] => {
  const others = doc.sections.filter(
    (section) => section.id !== item.sectionId
  );

  return others.length === 0
    ? []
    : [
        {
          entries: others.map((section): MenuEntry => ({
            choice: { id: item.id, kind: "moveTo", sectionId: section.id },
            enabled: true,
            kind: "choice",
            label: section.name,
          })),
          kind: "group",
          label: "Move to",
        },
      ];
};

export const COLOR_NAMES: Readonly<Record<ItemColor, string>> = {
  blue: "Blue",
  gray: "Grey",
  green: "Green",
  orange: "Orange",
  purple: "Purple",
  red: "Red",
  yellow: "Yellow",
};

const copyWithLink = (item: ShelfItem): readonly MenuEntry[] =>
  item.context?.url === null || item.context === null
    ? []
    : [
        {
          choice: { id: item.id, kind: "copyWithLink" },
          enabled: true,
          kind: "choice",
          label: "Copy with Link",
        },
      ];

/** Shown where the item knows where it came from: its whole window title, app and address. */
const copySource = (item: ShelfItem): readonly MenuEntry[] =>
  sourceLines(item.context).length === 0
    ? []
    : [
        {
          choice: { id: item.id, kind: "copySource" },
          enabled: true,
          kind: "choice",
          label: "Copy Source",
        },
      ];

/** ⌥⌘C in every Inset app; shown only where it copies more than Copy does, as code under its file does. */
const copyDetails = (
  item: ShelfItem,
  keys: ShortcutMap,
  editors: readonly CodeEditor[]
): readonly MenuEntry[] =>
  hasDetails(item) ||
  hasAttachments(item) ||
  (item.context?.url ?? null) !== null ||
  isCodeCapture(item, editors)
    ? [
        {
          ...keyOf(keys, "copyDetails"),
          choice: { id: item.id, kind: "copyDetails" },
          enabled: true,
          kind: "choice",
          label: "Copy with Details",
        },
      ]
    : [];

/** What ⌘O on an item from `app` says it does: a code file opens in its editor or is shown in its folder. */
const openLabel = (
  item: ShelfItem,
  app: string,
  mac: boolean,
  editors: readonly CodeEditor[]
): string => {
  const place = item.context?.code ?? null;
  const way = place === null ? null : codeWay(app, place, editors);

  return way === null ? `Open in ${app}` : codeAction(app, way, mac);
};

/** ⌘O: annotate a picture, or open where the entry came from (`openTarget`). */
const open = (
  item: ShelfItem,
  mac: boolean,
  keys: ShortcutMap,
  editors: readonly CodeEditor[],
  chatLookups: boolean
): readonly MenuEntry[] => {
  const target = openTarget(item, mac, chatLookups, editors);

  if (target === null) {
    return [];
  }

  if (target.kind === "annotate") {
    return [
      {
        ...keyOf(keys, "open"),
        choice: { id: item.id, kind: "open" },
        enabled: true,
        kind: "choice",
        label: "Annotate",
      },
    ];
  }

  return [
    {
      ...keyOf(keys, "open"),
      choice: { id: item.id, kind: "openSource" },
      enabled: true,
      kind: "choice",
      label:
        target.app === null
          ? "Open Page"
          : openLabel(item, target.app, mac, editors),
    },
  ];
};

/** Where an item's menu opens: on its row in the list, or from ⋯ in its details, which have no Details entry. */
export type ItemMenuPlace = "row" | "details";

/**
 * What a right-click on an item offers, with the keys that act on the item
 * while its menu is open. Return and Space choose the highlighted entry
 * there, as in any menu, so no entry shows them.
 */
export const itemMenu = (
  item: ShelfItem,
  doc: ShelfDoc,
  mac = true,
  place: ItemMenuPlace = "row",
  keys: ShortcutMap = DEFAULT_KEYS,
  editors: readonly CodeEditor[] = CODE_EDITORS,
  /** Whether main looks up a ChatGPT thread by its title: the setting, off until the user turns it on. */
  chatLookups = false
): readonly MenuEntry[] => [
  {
    accelerator: "CommandOrControl+C",
    choice: { id: item.id, kind: "copy" },
    enabled: true,
    kind: "choice",
    label: "Copy",
  },
  ...copyDetails(item, keys, editors),
  ...copyWithLink(item),
  ...copySource(item),
  SEPARATOR,
  ...(place === "details"
    ? []
    : [
        {
          accelerator: "Right",
          choice: { id: item.id, kind: "details" },
          enabled: true,
          kind: "choice",
          label: "Details",
        } satisfies MenuEntry,
      ]),
  ...open(item, mac, keys, editors, chatLookups),
  {
    choice: { id: item.id, kind: "edit" },
    enabled: true,
    kind: "choice",
    label: "Edit",
  },
  {
    choice: { id: item.id, kind: "toggleDone" },
    enabled: true,
    kind: "choice",
    label: item.done ? "Uncheck" : "Check Off",
  },
  ...moveTo(item, doc),
  SEPARATOR,
  { current: tagOf(item), id: item.id, kind: "colors", label: "Colour" },
  SEPARATOR,
  {
    accelerator: "A",
    choice: { id: item.id, kind: "archive" },
    enabled: true,
    kind: "choice",
    label: "Archive",
  },
  {
    accelerator: "Backspace",
    choice: { id: item.id, kind: "remove" },
    destructive: true,
    enabled: true,
    kind: "choice",
    label: "Delete",
  },
];

/** The menu for several picked items: copy them as a list, check them off, move or delete them. */
export const pickedMenu = (
  items: readonly ShelfItem[],
  doc: ShelfDoc,
  keys: ShortcutMap = DEFAULT_KEYS
): readonly MenuEntry[] => {
  const ids = items.map((item) => item.id);
  const allDone = items.every((item) => item.done);

  const targets = doc.sections.filter(
    (section) => !items.every((item) => item.sectionId === section.id)
  );

  return [
    {
      ...keyOf(keys, "copyAsList"),
      choice: { ids, kind: "copyList" },
      enabled: true,
      kind: "choice",
      label: "Copy as List",
    },
    SEPARATOR,
    {
      choice: { ids, kind: "toggleMany" },
      enabled: true,
      kind: "choice",
      label: allDone ? "Uncheck All" : "Check Off All",
    },
    ...(targets.length === 0
      ? []
      : [
          {
            entries: targets.map((section): MenuEntry => ({
              choice: { ids, kind: "moveMany", sectionId: section.id },
              enabled: true,
              kind: "choice",
              label: section.name,
            })),
            kind: "group",
            label: "Move to",
          } satisfies MenuEntry,
        ]),
    SEPARATOR,
    {
      accelerator: "A",
      choice: { ids, kind: "archiveMany" },
      enabled: true,
      kind: "choice",
      label: `Archive ${ids.length} Items`,
    },
    {
      accelerator: "Backspace",
      choice: { ids, kind: "removeMany" },
      destructive: true,
      enabled: true,
      kind: "choice",
      label: `Delete ${ids.length} Items`,
    },
  ];
};

/** The parts of a KeyboardEvent a menu reads. */
export interface MenuKeyPress {
  readonly key: string;
  /** The physical key, which macOS keeps when ⌥ turns C into ç. */
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
}

/** The keys an accelerator's last part stands for; ⌫ and Delete both delete, as in the list. */
const NAMED_KEYS = new Map<string, readonly string[]>([
  ["Backspace", ["Backspace", "Delete"]],
  ["Delete", ["Delete"]],
  ["Up", ["ArrowUp"]],
  ["Down", ["ArrowDown"]],
  ["Left", ["ArrowLeft"]],
  ["Right", ["ArrowRight"]],
  ["Space", [" "]],
  ["Home", ["Home"]],
  ["End", ["End"]],
  ["PageUp", ["PageUp"]],
  ["PageDown", ["PageDown"]],
  ["Plus", ["+"]],
  ...Array.from(
    { length: 12 },
    (_, index) => [`F${index + 1}`, [`F${index + 1}`]] as const
  ),
]);

/** Where punctuation sits on a US keyboard, for a press that ⇧ turned into another character (⇧/ is ?). */
const PUNCTUATION_CODES = new Map([
  [",", "Comma"],
  [".", "Period"],
  ["/", "Slash"],
  [";", "Semicolon"],
  ["'", "Quote"],
  ["[", "BracketLeft"],
  ["]", "BracketRight"],
  ["\\", "Backslash"],
  ["-", "Minus"],
  ["=", "Equal"],
  ["`", "Backquote"],
]);

const pressesKey = (press: MenuKeyPress, key: string, mac: boolean): boolean =>
  NAMED_KEYS.get(key)?.includes(press.key) ??
  (key.length === 1 &&
    (press.key.toLowerCase() === key.toLowerCase() ||
      (mac && press.code === `Key${key.toUpperCase()}`) ||
      (mac && press.code === `Digit${key}`) ||
      (press.shiftKey && press.code === PUNCTUATION_CODES.get(key))));

/**
 * Whether a key press is an accelerator, such as "Alt+CommandOrControl+C", on
 * this system. Punctuation in an accelerator without Shift also matches a
 * press that typed it with Shift, as / is Shift+7 on a German layout and as in
 * the app menu, and as + is Shift+= on a US one. One with Shift still needs it.
 */
export const pressesAccelerator = (
  press: MenuKeyPress,
  accelerator: string,
  mac: boolean
): boolean => {
  const parts = accelerator.split("+");
  const key = parts.at(-1) ?? "";
  const command = mac ? press.metaKey : press.ctrlKey;
  const other = mac ? press.ctrlKey : press.metaKey;
  const shift = parts.includes("Shift");

  // "Plus" names "+", which an accelerator's own "+" would split.
  const character = key === "Plus" ? "+" : key;

  const typedWithShift =
    !shift &&
    (character === "+" || PUNCTUATION_CODES.has(key)) &&
    press.key === character;

  return (
    !other &&
    command === parts.includes("CommandOrControl") &&
    press.altKey === parts.includes("Alt") &&
    (press.shiftKey === shift || typedWithShift) &&
    pressesKey(press, key, mac)
  );
};

/** A key a menu answers without an entry that shows it. */
export interface MenuKey {
  readonly accelerator: string;
  readonly choice: MenuChoice;
}

/**
 * The shelf's own keys for what its menu no longer lists: a window link (+,
 * the File menu) and Keyboard Shortcuts (the Help menu, the tray). They still
 * work while the menu is open, unless the user removed them.
 */
export const shelfMenuKeys = (keys: ShortcutMap): readonly MenuKey[] =>
  (
    [
      ["newWindowLink", { kind: "newWindowLink" }],
      ["shortcuts", { kind: "shortcuts" }],
    ] as const
  ).flatMap(([id, choice]) => {
    const accelerator = keys[id];

    return accelerator === null ? [] : [{ accelerator, choice }];
  });

/**
 * The choice a key press runs while a menu is open: the entry that shows
 * that key, for the item the menu belongs to, whichever entry is
 * highlighted, or else one of the menu's unseen `keys`. A held key acts once.
 */
export const menuChoiceForKey = (
  entries: readonly MenuEntry[],
  press: MenuKeyPress,
  mac: boolean,
  keys: readonly MenuKey[] = []
): MenuChoice | null => {
  if (press.repeat) {
    return null;
  }

  const shown = entries.flatMap((entry) =>
    entry.kind === "choice" && entry.enabled && entry.accelerator !== undefined
      ? [{ accelerator: entry.accelerator, choice: entry.choice }]
      : []
  );

  return (
    [...shown, ...keys].find((key) =>
      pressesAccelerator(press, key.accelerator, mac)
    )?.choice ?? null
  );
};

const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift", "AltGraph"]);

/**
 * An app shortcut, which an open menu keeps from the page under it unless
 * the menu shows it: any key held with ⌘ on a Mac, or Ctrl elsewhere.
 */
export const isAppChord = (press: MenuKeyPress, mac: boolean): boolean =>
  (mac ? press.metaKey : press.ctrlKey) && !MODIFIER_KEYS.has(press.key);

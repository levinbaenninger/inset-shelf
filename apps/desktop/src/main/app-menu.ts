import type { DetailField, ItemAction } from "@shared/contracts";
import { sendFeedbackLabel } from "@shared/feedback";
import type { ShortcutId, ShortcutMap } from "@shared/keybindings";
import { isArchived } from "@shared/shelf";
import type { SectionId, ShelfDoc } from "@shared/shelf";
import type { MenuItemConstructorOptions } from "electron";

import { updateMenuItem } from "./update-state";
import type { UpdateState } from "./update-state";

const SITE_URL = "https://inset-shelf.levexis.workers.dev";

/** The docs on the Inset Shelf site (apps/web): Help in the menu bar and in the shelf's ⋯ open them. */
export const HELP_URL = `${SITE_URL}/docs`;

export const PRIVACY_URL = `${SITE_URL}/privacy`;

/** Sections past the ninth have no shortcut. */

export interface AppMenuState {
  readonly doc: ShelfDoc;
  /** The Archive copies one card at a time: Copy with Details, Copy with Link and Copy as List are off there. */
  readonly archiveFocused: boolean;
  /** macOS: Set Up Permissions… opens the onboarding at Allow access. */
  readonly setUpPermissions: boolean;
  readonly floatOnTop: boolean;
  /** The user dragged the shelf: Window › Snap Back Beside Window is on. */
  readonly heldInPlace: boolean;
  readonly update: UpdateState;
  /** The keyboard shortcuts as the user set them in Keyboard Shortcuts. */
  readonly keys: ShortcutMap;
  /** "#feedback" notes waiting for Send Feedback…. */
  readonly feedbackCount?: number;
}

export interface AppMenuActions {
  readonly newNote: () => void;
  readonly newSection: () => void;
  readonly newDrawing: () => void;
  readonly newWindowLink: () => void;
  readonly attachFiles: () => void;
  readonly takeScreenshot: () => void;
  /** ⌘D, ⌘⇧D, ⌘⇧S: details with that field. */
  readonly field: (field: DetailField) => void;
  readonly showShortcuts: () => void;
  readonly closeWindow: () => void;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly copy: () => void;
  readonly copyAsList: () => void;
  readonly selectAll: () => void;
  readonly find: () => void;
  readonly commandPalette: () => void;
  readonly clearDone: () => void;
  /** An action on the item selected in the shelf. */
  readonly item: (action: ItemAction) => void;
  readonly selectSection: (id: SectionId) => void;
  readonly setFloatOnTop: (on: boolean) => void;
  /** Window › Snap Back Beside Window: the dragged shelf docks beside the window again. */
  readonly snapBack: () => void;
  readonly setUpPermissions: () => void;
  /** Help › Getting Started: the checklist comes back on the shelf. */
  readonly gettingStarted: () => void;
  /** Help › Show Me Around: the spotlight walkthrough of the shelf. */
  readonly showMeAround: () => void;
  /** Help › What's New: the latest release's changes come back on the shelf. */
  readonly whatsNew: () => void;
  /** Help › Changelog: every release's changes, in their own window. */
  readonly changelog: () => void;
  readonly openArchive: () => void;
  readonly openSettings: () => void;
  readonly openHelp: () => void;
  /** Help › Send Feedback…: the feedback page, in the browser. */
  readonly sendFeedback: () => void;
  readonly checkForUpdates: () => void;
  readonly downloadUpdate: () => void;
  readonly restartToUpdate: () => void;
}

const SEPARATOR: MenuItemConstructorOptions = { type: "separator" };

/** A shortcut's keys for a menu entry; a removed shortcut leaves the entry without any. */
const keyOf = (
  state: AppMenuState,
  id: ShortcutId
): { accelerator?: string } => {
  const keys = state.keys[id];

  return keys === null ? {} : { accelerator: keys };
};

const updateItem = (
  update: UpdateState,
  actions: AppMenuActions
): MenuItemConstructorOptions => {
  const { action, label } = updateMenuItem(update);

  return action === null
    ? { enabled: false, label }
    : { click: actions[action], label };
};

const appSubmenu = (
  state: AppMenuState,
  actions: AppMenuActions
): MenuItemConstructorOptions[] => [
  { role: "about" },
  updateItem(state.update, actions),
  SEPARATOR,
  {
    ...keyOf(state, "settings"),
    click: actions.openSettings,
    label: "Settings…",
  },
  ...(state.setUpPermissions
    ? [{ click: actions.setUpPermissions, label: "Set Up Permissions…" }]
    : []),
  SEPARATOR,
  { role: "services" },
  SEPARATOR,
  { role: "hide" },
  { role: "hideOthers" },
  { role: "unhide" },
  SEPARATOR,
  { role: "quit" },
];

const sectionItems = (
  state: AppMenuState,
  actions: AppMenuActions
): MenuItemConstructorOptions[] =>
  state.doc.sections.map((section) => ({
    checked: section.id === state.doc.activeSectionId,
    click: () => {
      actions.selectSection(section.id);
    },
    label: section.name,
    type: "radio" as const,
  }));

/**
 * The selected item's actions with their keys, so the shortcuts can be found.
 * Return, →, Space and Backspace belong to the page, where they also type
 * into fields: Windows and Linux show them without taking them. macOS can't,
 * and hands its menu bar every key a page leaves unhandled, so a space typed
 * in a field would check the item off; there they go unshown.
 */
const itemSubmenu = (
  state: AppMenuState,
  actions: AppMenuActions,
  mac: boolean
): MenuItemConstructorOptions[] => {
  const run = (action: ItemAction) => () => {
    actions.item(action);
  };

  const entry = (
    action: ItemAction,
    label: string,
    keys: { accelerator?: string }
  ): MenuItemConstructorOptions => ({
    ...keys,
    click: run(action),
    label,
    registerAccelerator: true,
  });

  const pageKey = (
    action: ItemAction,
    label: string,
    accelerator: string
  ): MenuItemConstructorOptions => {
    const click: MenuItemConstructorOptions["click"] = (
      _item,
      _window,
      event
    ) => {
      // A key the menu doesn't register can still reach it when a field lets it through.
      if (event.triggeredByAccelerator === true) {
        return;
      }

      actions.item(action);
    };

    return mac
      ? { click, label }
      : { accelerator, click, label, registerAccelerator: false };
  };

  const field = (
    which: DetailField,
    label: string
  ): MenuItemConstructorOptions => ({
    ...keyOf(state, which),
    click: () => {
      actions.field(which);
    },
    label,
  });

  return [
    entry("open", "Open", keyOf(state, "open")),
    pageKey("edit", "Edit", "Enter"),
    pageKey("details", "Show Details", "Right"),
    pageKey("toggleDone", "Check Off", "Space"),
    SEPARATOR,
    field("description", "Add Description"),
    field("steps", "Add Next Steps"),
    field("due", "Set Due…"),
    { click: run("linkWindow"), label: "Link Window…" },
    SEPARATOR,
    entry(
      "previousSection",
      "Move to Previous Section",
      keyOf(state, "previousSection")
    ),
    entry("nextSection", "Move to Next Section", keyOf(state, "nextSection")),
    SEPARATOR,
    pageKey("archive", "Archive", "A"),
    pageKey("remove", "Delete", "Backspace"),
  ];
};

const fileSubmenu = (
  state: AppMenuState,
  actions: AppMenuActions,
  mac: boolean
): MenuItemConstructorOptions[] => [
  {
    ...keyOf(state, "newNote"),
    click: actions.newNote,
    label: "New Note",
  },
  {
    ...keyOf(state, "newSection"),
    click: actions.newSection,
    label: "New Section…",
  },
  {
    ...keyOf(state, "newDrawing"),
    click: actions.newDrawing,
    label: "New Drawing…",
  },
  {
    ...keyOf(state, "newWindowLink"),
    click: actions.newWindowLink,
    label: "New Window Link…",
  },
  {
    ...keyOf(state, "attachFiles"),
    click: actions.attachFiles,
    label: "Attach Files…",
  },
  {
    ...keyOf(state, "takeScreenshot"),
    click: actions.takeScreenshot,
    label: "Take Screenshot…",
  },
  SEPARATOR,
  // Without an app menu, Settings and Exit live here.
  ...(mac
    ? []
    : [
        {
          ...keyOf(state, "settings"),
          click: actions.openSettings,
          label: "Settings…",
        },
        SEPARATOR,
      ]),
  {
    accelerator: "CommandOrControl+W",
    click: actions.closeWindow,
    label: "Close",
  },
  ...(mac ? [] : [{ role: "quit" } as const]),
];

/**
 * The menu bar of a regular Mac app. Copy and Undo are the shelf's own: in a
 * text field they behave as usual, on an item they copy it or bring back the
 * last deletion. Elsewhere the same menu has no app menu and is never shown:
 * it is there for its shortcuts.
 */
export const appMenuTemplate = (
  state: AppMenuState,
  actions: AppMenuActions,
  mac = true
): MenuItemConstructorOptions[] => [
  ...(mac
    ? [{ label: "Inset Shelf", submenu: appSubmenu(state, actions) }]
    : []),
  { label: "File", submenu: fileSubmenu(state, actions, mac) },
  {
    label: "Edit",
    submenu: [
      { accelerator: "CommandOrControl+Z", click: actions.undo, label: "Undo" },
      {
        accelerator: mac ? "Shift+CommandOrControl+Z" : "Control+Y",
        click: actions.redo,
        label: "Redo",
      },
      SEPARATOR,
      { role: "cut" },
      { accelerator: "CommandOrControl+C", click: actions.copy, label: "Copy" },
      {
        ...keyOf(state, "copyDetails"),
        click: () => {
          actions.item("copyDetails");
        },
        enabled: !state.archiveFocused,
        label: "Copy with Details",
      },
      {
        click: () => {
          actions.item("copyWithLink");
        },
        enabled: !state.archiveFocused,
        label: "Copy with Link",
      },
      {
        ...keyOf(state, "copyAsList"),
        click: actions.copyAsList,
        enabled: !state.archiveFocused,
        label: "Copy as List",
      },
      { role: "paste" },
      {
        accelerator: "CommandOrControl+A",
        click: actions.selectAll,
        label: "Select All",
      },
      SEPARATOR,
      { ...keyOf(state, "find"), click: actions.find, label: "Find" },
      {
        ...keyOf(state, "commandPalette"),
        click: actions.commandPalette,
        label: "Command Palette…",
      },
      SEPARATOR,
      {
        click: actions.clearDone,
        enabled: state.doc.items.some(
          (item) =>
            !isArchived(item) &&
            item.sectionId === state.doc.activeSectionId &&
            item.done
        ),
        label: "Archive Checked Items",
      },
    ],
  },
  { label: "Item", submenu: itemSubmenu(state, actions, mac) },
  {
    label: "View",
    submenu: [
      ...sectionItems(state, actions),
      SEPARATOR,
      {
        ...keyOf(state, "openArchive"),
        click: actions.openArchive,
        label: "Archive",
      },
    ],
  },
  {
    label: "Window",
    submenu: [
      {
        checked: state.floatOnTop,
        click: (item) => {
          actions.setFloatOnTop(item.checked);
        },
        label: "Float on Top",
        type: "checkbox",
      },
      {
        click: actions.snapBack,
        enabled: state.heldInPlace,
        label: "Snap Back Beside Window",
      },
      ...(mac ? [SEPARATOR, { role: "front" } as const] : []),
    ],
  },
  {
    role: "help",
    submenu: [
      {
        ...keyOf(state, "shortcuts"),
        click: actions.showShortcuts,
        label: "Keyboard Shortcuts",
      },
      { click: actions.gettingStarted, label: "Getting Started" },
      { click: actions.showMeAround, label: "Show Me Around" },
      { click: actions.whatsNew, label: "What’s New" },
      { click: actions.changelog, label: "Changelog" },
      SEPARATOR,
      { click: actions.openHelp, label: "Inset Shelf Help" },
      {
        click: actions.sendFeedback,
        label: sendFeedbackLabel(state.feedbackCount ?? 0),
      },
      // Elsewhere About is part of Settings instead of a system message box.
      ...(mac
        ? []
        : [{ click: actions.openSettings, label: "About Inset Shelf" }]),
    ],
  },
];

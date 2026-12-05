import { bindingText, resolveShortcuts, tapOf } from "@shared/keybindings";
import type { ShortcutId, ShortcutMap } from "@shared/keybindings";
import { ItemIdSchema } from "@shared/shelf";
import type { ItemContext, ItemId } from "@shared/shelf";
import { keyText, shortcutLabels } from "@shared/shortcut";
import { DRAWING_TOOL_KEYS } from "@shared/shortcuts";
import type {
  SpotlightStep,
  TutorialHint,
  TutorialTask,
} from "@shared/tutorial";

import { HELP_URL } from "./app-menu";
import type { ShelfController } from "./shelf-controller";
import type { TutorialExamples } from "./tutorial/tutorial";

/**
 * Inset Shelf's part of the in-app tutorial kit (src/main/tutorial/): its
 * checklist, one-time hints, walkthrough and example items, as plain data.
 * Keys come from the same tables as the menus and the Keyboard Shortcuts
 * sheet, written for the system: ⇧⌘L on a Mac, Ctrl+Shift+L on Windows.
 */

/** The shelf window, which holds the checklist and runs the walkthrough. */
export const HOME_PAGE = "shelf";

export const CHECKLIST_TITLE = "Getting started";

/** What the checklist says once every task is done: where it comes back from, on this system. */
export const checklistDoneText = (mac: boolean): string =>
  mac
    ? "That’s every way in. Help › Getting Started, or the menu bar icon’s menu, brings this back."
    : "That’s every way in. Getting Started in the ⋯ menu, or the notification area icon’s menu, brings this back.";

export const SHELF_TASK_IDS = {
  checkOrCopy: "check-or-copy",
  doubleShift: "double-shift",
  pinOrSketch: "pin-or-sketch",
  screenshot: "screenshot",
  windowLink: "window-link",
} as const;

/** What the user's keys for a shortcut are called in an instruction; null when it has none. */
const keysFor = (mac: boolean, shortcuts: ShortcutMap) => {
  const labels = shortcutLabels(mac);

  const own = (id: ShortcutId): string | null => {
    const binding = shortcuts[id];

    return binding === null ? null : bindingText(binding, mac);
  };

  const capture = shortcuts.captureSelection;
  const tap = capture === null ? null : tapOf(capture);

  // "tap Shift twice" for a double tap, "press ⌃⌥S" for a combination.
  const captureHow = (): string => {
    if (capture === null) {
      return "choose keys for it in Keyboard Shortcuts";
    }

    return tap === null
      ? `press ${bindingText(capture, mac)}`
      : `tap ${tap} twice (${bindingText(capture, mac)})`;
  };

  return {
    capture: own("captureSelection"),
    captureHow: captureHow(),
    copy: labels.copy,
    newDrawing: own("newDrawing"),
    pin: DRAWING_TOOL_KEYS.pin,
    save: keyText("CommandOrControl+Enter", mac),
    screenshot: labels.screenshot,
    windowLink: own("newWindowLink"),
  };
};

/** "⌥⌘N, or " before a menu path, or nothing when the shortcut was removed. */
const orMenu = (keys: string | null): string =>
  keys === null ? "" : `${keys}, or `;

export const shelfTasks = (
  mac: boolean,
  shortcuts: ShortcutMap = resolveShortcuts({}, mac)
): readonly TutorialTask[] => {
  const keys = keysFor(mac, shortcuts);

  return [
    {
      anchor: null,
      how: `Select text in any app, then ${keys.captureHow}, or use ${keys.captureHow} alone to open Quick Capture.`,
      id: SHELF_TASK_IDS.doubleShift,
      keys: keys.capture,
      title:
        keys.capture === null
          ? "Save selected text"
          : `Save selected text with ${keys.capture === bindingText("DoubleShift", mac) ? "Double Shift" : keys.capture}`,
    },
    {
      anchor: null,
      how: `Press ${keys.screenshot} and drag over an area. Add a note or click Save on the card that appears, or drag the card onto an open item.`,
      id: SHELF_TASK_IDS.screenshot,
      keys: keys.screenshot,
      title: "Capture part of the screen",
    },
    {
      anchor: "add-button",
      how: `${orMenu(keys.newDrawing)}+ › New Drawing, opens a page to sketch on. To pin a spot, open an image and press ${keys.pin}. Save puts it on the shelf.`,
      id: SHELF_TASK_IDS.pinOrSketch,
      keys: keys.newDrawing,
      title: "Pin a spot or draw a sketch",
    },
    {
      anchor: "add-button",
      how: `${orMenu(keys.windowLink)}+ › New Window Link, lists your open windows. Click each one to link.`,
      id: SHELF_TASK_IDS.windowLink,
      keys: keys.windowLink,
      title: "Link a window",
    },
    {
      anchor: "item-check",
      how: `Click an item's circle or press Space to check it off. ${keys.copy} copies the selected item back.`,
      id: SHELF_TASK_IDS.checkOrCopy,
      keys: "Space",
      title: "Check off or copy an item back",
    },
  ];
};

export const shelfHints = (
  mac: boolean,
  shortcuts: ShortcutMap = resolveShortcuts({}, mac)
): readonly TutorialHint[] => {
  const keys = keysFor(mac, shortcuts);

  return [
    {
      anchor: "picker-window",
      id: "picker",
      page: "picker",
      placement: "below",
      task: SHELF_TASK_IDS.windowLink,
      text: "Click each window to link. The number on it shows its place in the link.",
      title: "Pick windows",
    },
    {
      anchor: "screenshot-card",
      id: "screenshot-card",
      page: "screenshot",
      placement: "inside",
      task: SHELF_TASK_IDS.screenshot,
      text: "Hover for Copy and Add to Shelf. Drag the card onto an open item to attach it, or into another app as a file.",
      title: null,
    },
    {
      anchor: "pin-tool",
      id: "drawing",
      page: "drawing",
      placement: "below",
      task: null,
      text: `Press ${keys.pin} for the Pin tool, then click to place pin 1, 2, 3… ${keys.save} saves to the shelf.`,
      title: "Drop numbered pins",
    },
    {
      anchor: "details-add",
      id: "details-add",
      page: HOME_PAGE,
      placement: "below",
      task: null,
      text: "Add a description, next steps, a due date, linked windows, or a screenshot or file. None of it is needed when you capture.",
      title: null,
    },
  ];
};

export const shelfSpotlight = (mac: boolean): readonly SpotlightStep[] => {
  const keys = keysFor(mac, resolveShortcuts({}, mac));

  return [
    {
      anchor: "shelf-list",
      id: "list",
      text: "Everything you capture lands here, in sections. Drag an item onto another section to move it.",
      title: "Your shelf",
    },
    {
      anchor: "item-source",
      id: "source",
      text: "The line under an item names the app, window or page it came from. Click it to open the page again.",
      title: "Where it came from",
    },
    {
      anchor: "composer",
      id: "composer",
      text: "Type a note or a prompt and press Return. # and a name starts a section.",
      title: "Notes and prompts",
    },
    {
      anchor: "add-button",
      id: "add",
      text: "Attach files, start a drawing or link open windows.",
      title: "The + menu",
    },
    {
      anchor: "item-check",
      id: "check",
      text: `Click the circle or press Space to check an item off. ${keys.copy} copies the selected item back.`,
      title: "Check off and copy",
    },
    {
      anchor: "shelf-menu",
      id: "menu",
      text: mac
        ? "New sections, Settings and Help are here. Help opens the guide in your browser."
        : "New sections, Settings, Help and Float on Top are here. The notification area icon has its own menu.",
      title: "Settings and more",
    },
  ];
};

export interface ExampleItem {
  /** The same on every install: the shelf file itself marks an example, whatever its words become. */
  readonly id: ItemId;
  readonly text: string;
  readonly context: ItemContext | null;
}

const exampleId = (n: number): ItemId =>
  ItemIdSchema.parse(`e8a30000-0000-4000-8000-00000000000${n}`);

/** The first run's example items, oldest first: each one is itself a thing to try. */
export const shelfExamples = (
  mac: boolean,
  shortcuts: ShortcutMap = resolveShortcuts({}, mac)
): readonly ExampleItem[] => {
  const keys = keysFor(mac, shortcuts);

  return [
    {
      context: null,
      id: exampleId(1),
      text:
        keys.capture === null
          ? "Select any text in another app and save it here with the keys you choose in Keyboard Shortcuts"
          : `Select any text in another app and ${keys.captureHow} to save it here`,
    },
    {
      context: null,
      id: exampleId(2),
      text: "Check me off: click the circle or press Space",
    },
    {
      context: null,
      id: exampleId(3),
      text: `Copy me back with ${keys.copy}, or drag me into another app`,
    },
    {
      context: {
        app: null,
        appLink: null,
        code: null,
        title: "Inset Shelf user guide",
        url: HELP_URL,
      },
      id: exampleId(4),
      text: "Saved from a web page: the line below says where, and opens it again",
    },
  ];
};

/**
 * The tutorial's examples on Inset Shelf. A first run whose tutorial record
 * failed to save comes back to `seed`: the examples it added are found on
 * the shelf by their ids and tracked again, never added twice.
 */
export const shelfTutorialExamples = (deps: {
  readonly controller: Pick<
    ShelfController,
    "apply" | "item" | "persisted" | "snapshot"
  >;
  readonly examples: () => readonly ExampleItem[];
}): TutorialExamples => {
  const { controller } = deps;

  return {
    exists: (id) => {
      const parsed = ItemIdSchema.safeParse(id);

      return parsed.success && controller.item(parsed.data) !== undefined;
    },
    remove: async (ids) =>
      await removeShelfExamples(ids, {
        has: (id) => controller.item(id) !== undefined,
        remove: (id) => {
          controller.apply({ id, type: "remove" });
        },
        saved: async () => {
          const written = await controller.persisted(controller.snapshot().rev);

          return written.ok;
        },
      }),
    seed: () => {
      const examples = deps.examples();

      const added = examples
        .filter((example) => controller.item(example.id) !== undefined)
        .map((example) => example.id);

      if (added.length > 0) {
        return added;
      }

      return examples.flatMap((example) => {
        const id = controller.apply({
          context: example.context,
          html: null,
          id: example.id,
          text: example.text,
          type: "addText",
          via: "typed",
        });

        return id === null ? [] : [id];
      });
    },
  };
};

/** The shelf as removing the examples needs it. */
export interface ExampleShelf {
  readonly remove: (id: ItemId) => void;
  readonly has: (id: ItemId) => boolean;
  /** Resolves once the disk holds every change so far: true, or false when the save failed. */
  readonly saved: () => Promise<boolean>;
}

/**
 * Removes the example items; resolves with the ids gone from the shelf on
 * disk. Until the save holds the removal none counts: when it fails, the
 * items come back from disk at the next launch, still examples, to remove
 * again.
 */
export const removeShelfExamples = async (
  ids: readonly string[],
  shelf: ExampleShelf
): Promise<readonly string[]> => {
  const gone = ids.flatMap((id) => {
    const parsed = ItemIdSchema.safeParse(id);

    if (!parsed.success) {
      return [];
    }

    shelf.remove(parsed.data);

    return shelf.has(parsed.data) ? [] : [parsed.data];
  });

  return gone.length > 0 && (await shelf.saved()) ? gone : [];
};

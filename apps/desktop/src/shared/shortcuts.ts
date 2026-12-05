import { bindingText, SHORTCUTS } from "./keybindings";
import type { ShortcutId, ShortcutMap } from "./keybindings";
import { keyText } from "./shortcut";

/** One line of the Keyboard Shortcuts sheet: what it does and its keys, as this system writes them. */
export interface ShortcutRow {
  readonly label: string;
  /** Alternatives, each shown as its own key cap group; none for a removed shortcut. */
  readonly keys: readonly string[];
  /** The user can change these keys; fixed keys have none. */
  readonly id?: ShortcutId;
}

export interface ShortcutGroup {
  readonly title: string;
  /** Short context shown beside the heading (for example "Works in every app"). */
  readonly note?: string;
  readonly rows: readonly ShortcutRow[];
}

/** Typed in a note field, "#" opens the sections, to pick the one this note goes to. */
const TAG_KEY = "#";
const TAG_LABEL = "Choose this note’s section";

/** Excalidraw's letters; P stays the Pin tool, so the pen takes X, Excalidraw's other pen key. */
export const DRAWING_TOOL_KEYS = {
  arrow: "A",
  ellipse: "O",
  line: "L",
  pen: "X",
  pin: "P",
  rect: "R",
  select: "V",
  text: "T",
} as const;

/**
 * Every key the shelf answers, for the sheet (⌘/). Global shortcuts sit
 * first in their own section because they work in every app and are the
 * ones most often changed; the rest follow Capture, Navigate, Edit,
 * Fields, Pins (drawing tools sit with pins, in the same window) and
 * Window. Accelerators are written as in the menus and shown for the
 * system: ⌥⌘N on a Mac, Ctrl+Alt+N on Windows. Rows with an `id` show the
 * user's own keys.
 */
export const shortcutSheet = (
  mac: boolean,
  keys: ShortcutMap
): readonly ShortcutGroup[] => {
  const k = (accelerator: string): string => keyText(accelerator, mac);

  const own = (id: ShortcutId): ShortcutRow => {
    const binding = keys[id];

    return {
      id,
      keys: binding === null ? [] : [bindingText(binding, mac)],
      label: SHORTCUTS[id].label,
    };
  };

  /** The current keys of a shortcut that is changed elsewhere in the sheet, so no id: it can't be edited twice. */
  const fixed = (id: ShortcutId, label: string): ShortcutRow => {
    const binding = keys[id];

    return { keys: binding === null ? [] : [bindingText(binding, mac)], label };
  };

  const click = mac ? "⌘-click" : "Ctrl+click";
  const rangeClick = mac ? "⇧-click" : "Shift+click";

  return [
    {
      note: "Works in every app",
      rows: [own("captureSelection"), own("toggleShelf")],
      title: "Global",
    },
    {
      rows: [
        own("newNote"),
        own("newSection"),
        own("newDrawing"),
        own("newWindowLink"),
        { keys: [TAG_KEY], label: TAG_LABEL },
      ],
      title: "Capture",
    },
    {
      rows: [
        { keys: [k("Enter")], label: "Save" },
        { keys: [k("Shift+Enter")], label: "New line" },
        { keys: [TAG_KEY], label: TAG_LABEL },
        own("attachFiles"),
        own("takeScreenshot"),
        fixed("description", "Add a description"),
        fixed("steps", "Add next steps"),
        fixed("due", "Set a due date"),
        fixed("toggleShelf", "Open Inset Shelf"),
        { keys: ["Esc"], label: "Clear the text, then close" },
      ],
      title: "Quick Capture",
    },
    {
      rows: [
        { keys: [k("Up"), k("Down")], label: "Select the item above or below" },
        { keys: [k("Right"), k("Enter")], label: "Show details" },
        { keys: [k("Left"), "Esc"], label: "Back to the list" },
        own("find"),
        own("commandPalette"),
        { keys: [k("Down")], label: "From search, select the first result" },
        { keys: [click, rangeClick], label: "Pick several items" },
        { keys: [k("CommandOrControl+A")], label: "Pick every item shown" },
        {
          keys: [k("Enter"), "Space"],
          label: "Choose a menu entry",
        },
      ],
      title: "Navigate",
    },
    {
      rows: [
        { keys: ["Space"], label: "Check off" },
        { keys: [k("CommandOrControl+C")], label: "Copy" },
        own("copyDetails"),
        own("copyAsList"),
        own("open"),
        own("previousSection"),
        own("nextSection"),
        { keys: ["A"], label: "Archive" },
        { keys: [k("Backspace")], label: "Delete" },
        {
          keys: [k("CommandOrControl+Z")],
          label: "Undo check off, archive or delete",
        },
      ],
      title: "Edit",
    },
    {
      rows: [
        own("description"),
        own("steps"),
        own("due"),
        { keys: [k("Enter")], label: "Edit the words, in details" },
        { keys: [k("Enter")], label: "Add a step, in a step" },
        { keys: ["Esc"], label: "Leave a field; Return types in it again" },
        { keys: [k("Backspace")], label: "Remove an empty step" },
        {
          keys: [k("CommandOrControl+Z")],
          label: "Bring back a removed step or window",
        },
      ],
      title: "Fields",
    },
    {
      rows: [
        {
          keys: [DRAWING_TOOL_KEYS.pin],
          label: "Pin tool: click to place pin 1, 2, 3…",
        },
        { keys: [k("Shift+P")], label: "Drop a pin at the pointer" },
        { keys: ["1–9"], label: "Select a pin" },
        {
          keys: [DRAWING_TOOL_KEYS.select],
          label: `Select: click, ${rangeClick} to add, drag a box`,
        },
        {
          keys: ["Double-click"],
          label: "Edit text, or add text",
        },
        {
          keys: [k("Up"), k("Down"), k("Left"), k("Right")],
          label: `Nudge 1 px (${k("Shift")} for 10 px)`,
        },
        // Duplicate is ⌘D in the drawing whatever Description's keys are, as in Excalidraw.
        {
          keys: [k("CommandOrControl+D")],
          label: "Duplicate the selection",
        },
        {
          keys: [k("Backspace")],
          label: "Remove the selection or pin",
        },
        { keys: ["Esc"], label: "Deselect" },
        { keys: [DRAWING_TOOL_KEYS.pen], label: "Pen" },
        {
          keys: [DRAWING_TOOL_KEYS.line, DRAWING_TOOL_KEYS.arrow],
          label: "Line, arrow",
        },
        {
          keys: [DRAWING_TOOL_KEYS.rect, DRAWING_TOOL_KEYS.ellipse],
          label: "Rectangle, ellipse",
        },
        { keys: [DRAWING_TOOL_KEYS.text], label: "Text" },
        {
          keys: [k("Shift+CommandOrControl+<"), k("Shift+CommandOrControl+>")],
          label: "Shrink, grow the selected text",
        },
        {
          keys: [mac ? "Space-drag" : "Space+drag", "Scroll"],
          label: "Move around the page",
        },
        {
          keys: ["Pinch", mac ? "⌘-scroll" : "Ctrl+scroll"],
          label: "Zoom at the pointer",
        },
        {
          keys: [k("CommandOrControl+Plus"), k("CommandOrControl+-")],
          label: "Zoom in, out",
        },
        { keys: [k("CommandOrControl+0")], label: "Reset the zoom" },
        { keys: [k("Shift+1")], label: "Zoom to fit everything drawn" },
        {
          keys: [k("CommandOrControl+Z"), mac ? "⇧⌘Z" : "Ctrl+Y"],
          label: "Undo, redo",
        },
        { keys: [k("CommandOrControl+Enter")], label: "Save to the shelf" },
      ],
      note: "Built-in",
      title: "Pins",
    },
    {
      rows: [
        { keys: ["Esc"], label: "Close a menu, then details, then the shelf" },
        own("openArchive"),
        own("settings"),
        { keys: ["Esc"], label: "Close Settings" },
        own("shortcuts"),
      ],
      title: "Window",
    },
  ];
};

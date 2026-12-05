import { textEntry } from "@shared/fixtures/entries";
import { resolveShortcuts } from "@shared/keybindings";
import { emptyShelf, SectionIdSchema } from "@shared/shelf";
import type { ShelfDoc } from "@shared/shelf";
import type { MenuItem } from "electron";
import { describe, expect, it, vi } from "vite-plus/test";

import { appMenuTemplate } from "./app-menu";
import type { AppMenuActions, AppMenuState } from "./app-menu";

const uuid = (n: number) =>
  `3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b${String(n).padStart(2, "0")}`;

const INBOX = SectionIdSchema.parse(uuid(1));
const LATER = SectionIdSchema.parse(uuid(2));

const doc: ShelfDoc = {
  ...emptyShelf(INBOX),
  sections: [
    { id: INBOX, name: "Inbox" },
    { id: LATER, name: "Later" },
  ],
};

const actions: AppMenuActions = {
  checkForUpdates: vi.fn<() => void>(),
  downloadUpdate: vi.fn<() => void>(),
  clearDone: vi.fn<() => void>(),
  closeWindow: vi.fn<() => void>(),
  copy: vi.fn<() => void>(),
  copyAsList: vi.fn<() => void>(),
  field: vi.fn<(field: string) => void>(),
  newWindowLink: vi.fn<() => void>(),
  attachFiles: vi.fn<() => void>(),
  takeScreenshot: vi.fn<() => void>(),
  showShortcuts: vi.fn<() => void>(),
  selectAll: vi.fn<() => void>(),
  find: vi.fn<() => void>(),
  commandPalette: vi.fn<() => void>(),
  item: vi.fn<(action: string) => void>(),
  newNote: vi.fn<() => void>(),
  newDrawing: vi.fn<() => void>(),
  newSection: vi.fn<() => void>(),
  openArchive: vi.fn<() => void>(),
  openHelp: vi.fn<() => void>(),
  sendFeedback: vi.fn<() => void>(),
  openSettings: vi.fn<() => void>(),
  selectSection: vi.fn<(id: string) => void>(),
  setFloatOnTop: vi.fn<(on: boolean) => void>(),
  snapBack: vi.fn<() => void>(),
  setUpPermissions: vi.fn<() => void>(),
  gettingStarted: vi.fn<() => void>(),
  showMeAround: vi.fn<() => void>(),
  whatsNew: vi.fn<() => void>(),
  changelog: vi.fn<() => void>(),
  redo: vi.fn<() => void>(),
  restartToUpdate: vi.fn<() => void>(),
  undo: vi.fn<() => void>(),
};

const state: AppMenuState = {
  archiveFocused: false,
  doc,
  floatOnTop: true,
  heldInPlace: false,
  keys: resolveShortcuts({}, true),
  setUpPermissions: true,
  update: { kind: "idle" },
};

const submenu = (
  template: ReturnType<typeof appMenuTemplate>,
  label: string
) => {
  const menu = template.find(
    (item) => item.label === label || item.role === label
  )?.submenu;

  return Array.isArray(menu) ? menu : [];
};

const appMenuLabels = (setUpPermissions: boolean) =>
  submenu(
    appMenuTemplate({ ...state, setUpPermissions }, actions),
    "Inset Shelf"
  ).map((item) => item.label);

const clearItem = (current: ShelfDoc) =>
  submenu(appMenuTemplate({ ...state, doc: current }, actions), "Edit").find(
    (item) => item.label === "Archive Checked Items"
  );

/** Whether Copy with Details, Copy with Link and Copy as List are on. */
const copyVariants = (archiveFocused: boolean) =>
  submenu(appMenuTemplate({ ...state, archiveFocused }, actions), "Edit")
    .filter((item) =>
      ["Copy with Details", "Copy with Link", "Copy as List"].includes(
        item.label ?? ""
      )
    )
    .map((item) => item.enabled ?? true);

describe(appMenuTemplate, () => {
  it("has the menus of a regular Mac app", () => {
    expect(
      appMenuTemplate(state, actions).map((item) => item.label ?? item.role)
    ).toStrictEqual([
      "Inset Shelf",
      "File",
      "Edit",
      "Item",
      "View",
      "Window",
      "help",
    ]);
  });

  it("lists the sections, without shortcuts, and checks the current one", () => {
    expect(submenu(appMenuTemplate(state, actions), "View")).toMatchObject([
      {
        checked: true,
        label: "Inbox",
        type: "radio",
      },
      {
        checked: false,
        label: "Later",
        type: "radio",
      },
      { type: "separator" },
      {
        accelerator: "Shift+CommandOrControl+A",
        label: "Archive",
      },
    ]);
    expect(
      submenu(appMenuTemplate(state, actions), "View")
        .slice(0, 2)
        .map((item) => item.accelerator)
    ).toStrictEqual([undefined, undefined]);
  });

  it("offers Set Up Permissions… after Settings… on macOS only", () => {
    const labels = appMenuLabels(true);

    expect(labels.indexOf("Set Up Permissions…")).toBe(
      labels.indexOf("Settings…") + 1
    );
    expect(appMenuLabels(false)).not.toContain("Set Up Permissions…");
  });

  it("lists the tutorial in Help: Getting Started and Show Me Around", () => {
    const help = submenu(appMenuTemplate(state, actions), "help").map(
      (item) => item.label ?? "---"
    );

    expect(help.slice(0, 3)).toStrictEqual([
      "Keyboard Shortcuts",
      "Getting Started",
      "Show Me Around",
    ]);
  });

  it("lists the Changelog in Help, after What's New", () => {
    const help = submenu(appMenuTemplate(state, actions), "help");
    const at = help.findIndex((item) => item.label === "What’s New");

    expect(help[at + 1]).toStrictEqual({
      click: actions.changelog,
      label: "Changelog",
    });
  });

  it("puts the update after About: check, then download, then restart", () => {
    const appMenu = (update: AppMenuState["update"]) =>
      submenu(appMenuTemplate({ ...state, update }, actions), "Inset Shelf");

    expect(appMenu({ kind: "idle" })[1]).toStrictEqual({
      click: actions.checkForUpdates,
      label: "Check for Updates…",
    });
    expect(appMenu({ kind: "checking" })[1]).toStrictEqual({
      enabled: false,
      label: "Checking for Updates…",
    });
    expect(appMenu({ kind: "available", version: "0.1.901" })[1]).toStrictEqual(
      {
        click: actions.downloadUpdate,
        label: "Download Update to v0.1.901…",
      }
    );
    expect(
      appMenu({ kind: "downloading", percent: 42, version: "0.1.901" })[1]
    ).toStrictEqual({
      enabled: false,
      label: "Downloading v0.1.901… 42%",
    });
    expect(appMenu({ kind: "ready", version: "0.1.901" })[1]).toStrictEqual({
      click: actions.restartToUpdate,
      label: "Restart to Update to v0.1.901",
    });
  });

  it("enables clearing only when the current section has checked items", () => {
    expect(clearItem(doc)).toMatchObject({ enabled: false });
    expect(
      clearItem({
        ...doc,
        items: [
          textEntry({
            createdAt: "2026-10-22T10:00:00.000Z",
            done: true,
            id: uuid(10),
            sectionId: INBOX,
            text: "x",
          }),
        ],
      })
    ).toMatchObject({ enabled: true });
  });

  it("turns off the shelf's copy variants while the Archive has the keyboard", () => {
    expect(copyVariants(false)).toStrictEqual([true, true, true]);
    expect(copyVariants(true)).toStrictEqual([false, false, false]);
  });

  it("puts Attach Files in File with its keys", () => {
    expect(
      submenu(appMenuTemplate(state, actions, true), "File")
    ).toContainEqual(
      expect.objectContaining({
        accelerator: "Shift+CommandOrControl+U",
        click: actions.attachFiles,
        label: "Attach Files…",
      })
    );
  });

  it("puts Take Screenshot in File with its keys", () => {
    expect(
      submenu(appMenuTemplate(state, actions, true), "File")
    ).toContainEqual(
      expect.objectContaining({
        accelerator: "Shift+CommandOrControl+P",
        click: actions.takeScreenshot,
        label: "Take Screenshot…",
      })
    );
  });

  it("puts Settings and Exit in File and uses Ctrl+Y for Redo without an app menu", () => {
    const template = appMenuTemplate(state, actions, false);

    expect(template.map((item) => item.label ?? item.role)).toStrictEqual([
      "File",
      "Edit",
      "Item",
      "View",
      "Window",
      "help",
    ]);
    expect(submenu(template, "File")).toContainEqual(
      expect.objectContaining({
        accelerator: "CommandOrControl+,",
        label: "Settings…",
      })
    );
    expect(submenu(template, "File").at(-1)).toStrictEqual({ role: "quit" });
    expect(submenu(template, "Edit")[1]).toMatchObject({
      accelerator: "Control+Y",
      label: "Redo",
    });
    expect(submenu(template, "help")).toContainEqual(
      expect.objectContaining({ label: "About Inset Shelf" })
    );
  });

  it("lists the item shortcuts, leaving plain keys to the page", () => {
    const items = submenu(appMenuTemplate(state, actions, false), "Item");

    expect(items[0]).toMatchObject({
      accelerator: "CommandOrControl+O",
      label: "Open",
      registerAccelerator: true,
    });
    expect(items.find((item) => item.label === "Check Off")).toMatchObject({
      accelerator: "Space",
      registerAccelerator: false,
    });
  });

  it("keeps Check Off in the macOS Item menu, without Space", () => {
    const items = submenu(appMenuTemplate(state, actions), "Item");
    const checkOff = items.find((item) => item.label === "Check Off");

    expect(checkOff).toBeDefined();
    expect(checkOff?.accelerator).toBeUndefined();
    expect(items[0]).toMatchObject({ accelerator: "CommandOrControl+O" });
  });

  // On macOS every key a page leaves unhandled goes to the menu bar, and registerAccelerator is ignored there: a plain key would act instead of typing.
  it("claims no key on macOS that a field types or edits with", () => {
    const accelerators = (
      items: ReturnType<typeof appMenuTemplate>
    ): string[] =>
      items.flatMap((item) => [
        ...(item.accelerator === undefined ? [] : [item.accelerator]),
        ...(Array.isArray(item.submenu) ? accelerators(item.submenu) : []),
      ]);

    expect(
      accelerators(appMenuTemplate(state, actions)).filter(
        (accelerator) =>
          !/\b(?:Command|Cmd|Control|Ctrl|CommandOrControl|CmdOrCtrl)\+/u.test(
            accelerator
          )
      )
    ).toStrictEqual([]);
  });

  it("runs Check Off when chosen, but not for a Space the page let through", () => {
    const item = vi.fn<(action: string) => void>();
    const items = submenu(appMenuTemplate(state, { ...actions, item }), "Item");
    const checkOff = items.find((entry) => entry.label === "Check Off");
    const open = items.find((entry) => entry.label === "Open");

    const click = (
      entry: (typeof items)[number] | undefined,
      triggeredByAccelerator: boolean
    ): void => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: the Item menu's clicks never read their menu item.
      const menuItem = {} as MenuItem;

      entry?.click?.(menuItem, undefined, { triggeredByAccelerator });
    };

    click(checkOff, true);
    expect(item).not.toHaveBeenCalled();

    click(checkOff, false);
    click(open, true);
    expect(item.mock.calls).toStrictEqual([["toggleDone"], ["open"]]);
  });

  it("shows Float on Top as a checkbox in the Window menu", () => {
    expect(
      submenu(
        appMenuTemplate({ ...state, floatOnTop: false }, actions),
        "Window"
      )[0]
    ).toMatchObject({
      checked: false,
      label: "Float on Top",
      type: "checkbox",
    });
  });

  it.each([false, true])(
    "turns Window › Snap Back Beside Window on only for a dragged shelf (%s)",
    (heldInPlace) => {
      const [, entry] = submenu(
        appMenuTemplate({ ...state, heldInPlace }, actions),
        "Window"
      );

      expect(entry).toMatchObject({
        enabled: heldInPlace,
        label: "Snap Back Beside Window",
      });
    }
  );
});

import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { CAPTURE_KEYS_STEP } from "@shared/contracts";
import type { ActionResult, SetupCaptureKeys } from "@shared/contracts";
import type { TapModifier } from "@shared/double-tap";
import { changeShortcut, resolveShortcuts } from "@shared/keybindings";
import type { ShortcutOverrides } from "@shared/keybindings";
import { SectionIdSchema } from "@shared/shelf";
import type { Settings } from "electron";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createGlobalShortcuts } from "./global-shortcuts";
import { createLoginItem } from "./login-item";
import type { LoginItemApp } from "./login-item";
import { record, WELCOME } from "./permissions/flow";
import type { OnboardingRecord } from "./permissions/flow";
import { createOnboarding } from "./permissions/onboarding";
import { createOnboardingStore } from "./permissions/store";
import type { OnboardingStore } from "./permissions/store";
import { openSettingsStore } from "./settings-store";
import {
  createShelfSetup,
  firstRun,
  SHELF_HANDOFF,
  SHELF_PERMISSIONS,
  SHELF_STEPS,
  SHELF_TAGLINE,
  shelfOnboardingHandlers,
} from "./shelf-onboarding";
import type { KeyMonitorState, ShelfSetup } from "./shelf-onboarding";
import { nodeStoreFs, openShelfStore } from "./shelf-store";

type Platform = "darwin" | "win32";

const PLATFORMS = ["darwin", "win32"] as const;

/**
 * The system's login item as Electron reports it. On Windows that is the
 * Run entry, and Startup apps' own on/off for it.
 */
const fakeSystem = (initial: {
  readonly registered: boolean;
  readonly approved?: boolean;
}) => {
  let { registered } = initial;
  let approved = initial.approved ?? true;
  const written: Settings[] = [];

  const app: LoginItemApp = {
    getLoginItemSettings: () => ({
      executableWillLaunchAtLogin: registered && approved,
      launchItems: [],
      openAtLogin: registered,
      status: registered ? "enabled" : "not-registered",
      wasOpenedAtLogin: false,
    }),
    setLoginItemSettings: (change) => {
      written.push(change);
      registered = change.openAtLogin ?? registered;

      // Electron's `enabled` defaults to true: turning it on clears Startup apps' off.
      if (change.openAtLogin === true) {
        approved = change.enabled ?? true;
      }
    },
  };

  return { app, written };
};

/** Setup as the app wires it: Settings' reading of the login item, and Keyboard Shortcuts' saved keys and checks. */
const setUp = (
  platform: Platform,
  options: {
    readonly system?: ReturnType<typeof fakeSystem>;
    readonly shortcuts?: ShortcutOverrides;
    readonly keyMonitor?: KeyMonitorState;
    readonly registered?: boolean;
  } = {}
) => {
  const system = options.system ?? fakeSystem({ registered: false });
  const mac = platform === "darwin";
  let shortcuts = options.shortcuts ?? {};
  const keyMonitor = options.keyMonitor ?? "running";
  let onPage = true;
  let changes = 0;
  const leave: (() => void)[] = [];

  const setup = createShelfSetup({
    captureKeys: () => resolveShortcuts(shortcuts, mac).captureSelection,
    shortcutsKeys: () => resolveShortcuts(shortcuts, mac).shortcuts,
    keyMonitor: () => keyMonitor,
    loginItem: createLoginItem(system.app, platform),
    onCaptureKeysPage: () => onPage,
    onChange: () => {
      changes += 1;
    },
    onLeave: (listener) => {
      leave.push(listener);
    },
    registered: () => options.registered ?? true,
    saveCaptureKeys: async (keys: SetupCaptureKeys): Promise<ActionResult> => {
      const change = changeShortcut(shortcuts, "captureSelection", keys, mac);

      if (!change.ok) {
        return { message: change.message, ok: false };
      }

      ({ overrides: shortcuts } = change);
      // oxlint-disable-next-line no-use-before-define -- as the app does once the save lands.
      setup.shortcutsChanged();

      return await Promise.resolve({ ok: true });
    },
  });

  const settings = createLoginItem(system.app, platform);

  return {
    changes: () => changes,
    /** Keyboard Shortcuts saves other keys while setup is open. */
    changeShortcuts: (next: ShortcutOverrides) => {
      shortcuts = next;
      setup.shortcutsChanged();
    },
    /** The setup window lost the keyboard, or its page went away. */
    leave: () => {
      for (const listener of leave) {
        listener();
      }
    },
    /** The setup window is in front on the capture keys page (true), or not. */
    onPage: (on: boolean) => {
      onPage = on;
    },
    settingsShows: () => settings.opensAtLogin(),
    setup,
    shortcuts: () => shortcuts,
    written: system.written,
  };
};

const memoryStore = (initial: OnboardingRecord | null = null) => {
  let saved = initial;

  return {
    read: async () => await Promise.resolve(saved),
    saved: () => saved,
    write: async (next: OnboardingRecord) => {
      saved = next;
      await Promise.resolve();
    },
  };
};

/** The flow on this platform as the app sets it up, with nothing left to allow. */
const flow = (
  platform: Platform,
  store: OnboardingStore,
  installedBefore = false
) =>
  createOnboarding({
    appName: "Inset Shelf",
    checks: {
      granted: () => true,
      openPane: () => {},
      prompt: () => {},
    },
    handOff: SHELF_HANDOFF,
    mac: platform === "darwin",
    onClosed: () => {},
    onEnded: () => {},
    onView: () => {},
    osMajor: 26,
    appSteps: SHELF_STEPS,
    outsideMac: true,
    permissions: SHELF_PERMISSIONS,
    pollFast: () => {},
    quit: () => {},
    ranBefore: async () => await Promise.resolve(installedBefore),
    relaunch: () => {},
    setTimer: () => () => {},
    store,
    tagline: SHELF_TAGLINE,
    tile: () => null,
    window: { hide: () => {}, present: () => {} },
  });

/** The setup window's handlers as the app serves them, over the flow and setup's choices. */
const served = (
  platform: Platform,
  setup: ShelfSetup,
  store: OnboardingStore
) => {
  const onboarding = flow(platform, store);

  const handlers = shelfOnboardingHandlers({
    fitHeight: () => {},
    onboarding,
    setup,
    startDrag: () => {},
  });

  return { handlers, onboarding };
};

describe("Inset Shelf's permissions", () => {
  it("asks for Accessibility for double taps and for saving selected text", () => {
    const accessibility = SHELF_PERMISSIONS.find(
      (entry) => entry.id === "accessibility"
    );

    expect([
      accessibility?.features,
      accessibility?.purpose.includes("double taps"),
    ]).toStrictEqual([
      ["double-tap shortcuts", "saving the text you select"],
      true,
    ]);
  });
});

describe(createShelfSetup, () => {
  it.each(PLATFORMS)(
    "turns Open at Login on and off on %s, as Settings then shows it",
    (platform) => {
      const { changes, settingsShows, setup } = setUp(platform);

      expect(setup.view().openAtLogin).toBeFalsy();

      setup.setOpenAtLogin(true);

      expect([setup.view().openAtLogin, settingsShows()]).toStrictEqual([
        true,
        true,
      ]);

      setup.setOpenAtLogin(false);

      expect([
        setup.view().openAtLogin,
        settingsShows(),
        changes(),
      ]).toStrictEqual([false, false, 2]);
    }
  );

  it("shows Off on Windows for an entry Startup apps turned off, and On once turned on again", () => {
    const { settingsShows, setup } = setUp("win32", {
      system: fakeSystem({ approved: false, registered: true }),
    });

    expect(setup.view().openAtLogin).toBeFalsy();

    setup.setOpenAtLogin(true);

    expect([setup.view().openAtLogin, settingsShows()]).toStrictEqual([
      true,
      true,
    ]);
  });

  it.each(PLATFORMS)(
    "keeps earlier choices on %s when setup is skipped, resumed, finished or opened again",
    async (platform) => {
      const earlier = { captureSelection: "DoubleAlt" };

      const { setup, shortcuts, written } = setUp(platform, {
        shortcuts: earlier,
        system: fakeSystem({ registered: true }),
      });

      const store = memoryStore();

      // A first run, skipped on the capture keys page.
      const skipped = served(platform, setup, store);

      await expect(skipped.onboarding.launch()).resolves.toBeTruthy();
      expect(skipped.handlers.getSetup()).toMatchObject({
        captureKeys: "DoubleAlt",
        openAtLogin: true,
      });
      skipped.handlers.next();
      expect(skipped.onboarding.view().step).toStrictEqual({
        id: CAPTURE_KEYS_STEP,
        kind: "app",
      });
      skipped.handlers.skip();

      // A quit partway, then the next launch goes on where it was, through Done.
      await store.write(record("active", WELCOME));
      const resumed = served(platform, setup, store);

      await resumed.onboarding.launch();
      resumed.handlers.next();
      resumed.handlers.next();
      expect(resumed.onboarding.view().step).toStrictEqual({ kind: "done" });
      resumed.handlers.finish("start");

      // Set Up Permissions… on macOS opens it again; elsewhere it stays closed.
      resumed.onboarding.open();
      resumed.handlers.next();
      resumed.handlers.next();
      resumed.handlers.finish("showAround");

      expect({
        saved: store.saved()?.status,
        setup: resumed.handlers.getSetup(),
        shortcuts: shortcuts(),
        written,
      }).toStrictEqual({
        saved: "finished",
        setup: {
          capture: "ready",
          captureKeys: "DoubleAlt",
          openAtLogin: true,
          practiced: 0,
          shortcutsKeys: "CommandOrControl+/",
        },
        shortcuts: earlier,
        written: [],
      });
    }
  );

  it.each(PLATFORMS)(
    "shows a choice made in Settings, as the system has it, on %s",
    (platform) => {
      const system = fakeSystem({ registered: false });
      const { setup } = setUp(platform, { system });

      // Settings' switch, through its own reading of the login item.
      createLoginItem(system.app, platform).setOpensAtLogin(true);

      expect(setup.view().openAtLogin).toBeTruthy();
    }
  );

  it.each(PLATFORMS)(
    "keeps Double Shift until other keys are chosen, and saves them as Keyboard Shortcuts does on %s",
    async (platform) => {
      const { setup, shortcuts } = setUp(platform);

      expect(setup.view().captureKeys).toBe("DoubleShift");

      await expect(
        setup.chooseCaptureKeys("DoubleControl")
      ).resolves.toStrictEqual({
        ok: true,
      });
      expect([setup.view().captureKeys, shortcuts()]).toStrictEqual([
        "DoubleControl",
        { captureSelection: "DoubleControl" },
      ]);

      await setup.chooseCaptureKeys("DoubleAlt");
      await setup.chooseCaptureKeys("DoubleShift");

      // The default is kept as no change at all.
      expect([setup.view().captureKeys, shortcuts()]).toStrictEqual([
        "DoubleShift",
        {},
      ]);
    }
  );

  it.each([
    ["darwin", "⌃ ⌃ is already used by Show or hide the shelf."],
    ["win32", "Ctrl Ctrl is already used by Show or hide the shelf."],
  ] as const)(
    "refuses keys another shortcut has on %s, and keeps the ones before",
    async (platform, message) => {
      const earlier = { toggleShelf: "DoubleControl" };
      const { setup, shortcuts } = setUp(platform, { shortcuts: earlier });

      await expect(
        setup.chooseCaptureKeys("DoubleControl")
      ).resolves.toStrictEqual({
        message,
        ok: false,
      });
      expect([setup.view().captureKeys, shortcuts()]).toStrictEqual([
        "DoubleShift",
        earlier,
      ]);
    }
  );

  it("catches the capture keys while the practice field has focus on the page, and nothing else", () => {
    const { onPage, setup } = setUp("win32");

    // Before practice, as in setup opened again after a quit: capture as usual.
    expect(setup.catchCapture("DoubleShift")).toBeFalsy();

    setup.practice(true);

    expect([
      setup.catchCapture("DoubleShift"),
      setup.catchCapture("DoubleShift"),
    ]).toStrictEqual([true, true]);
    expect(setup.view().practiced).toBe(2);

    // Another window in front, or setup closed or on another page: capture works again at once.
    onPage(false);

    expect(setup.catchCapture("DoubleShift")).toBeFalsy();

    onPage(true);
    setup.practice(false);

    expect([
      setup.catchCapture("DoubleShift"),
      setup.view().practiced,
    ]).toStrictEqual([false, 2]);
  });

  it("starts practice over when other keys are chosen, and not when they are refused", async () => {
    const { setup } = setUp("darwin", {
      shortcuts: { toggleShelf: "DoubleAlt" },
    });

    setup.practice(true);
    setup.catchCapture("DoubleShift");
    await setup.chooseCaptureKeys("DoubleAlt");

    expect(setup.view().practiced).toBe(1);

    await setup.chooseCaptureKeys("DoubleControl");

    expect(setup.view().practiced).toBe(0);
  });

  it("ends practice when the page loses the keyboard or goes away, or setup shows another page", () => {
    const { leave, onPage, setup } = setUp("win32");

    setup.practice(true);
    leave();

    // Back in front on the page, before the field has focus again.
    expect(setup.catchCapture("DoubleShift")).toBeFalsy();

    setup.practice(true);
    setup.pageShown({ kind: "done" });
    setup.pageShown({ id: CAPTURE_KEYS_STEP, kind: "app" });

    expect(setup.catchCapture("DoubleShift")).toBeFalsy();

    // A focus that arrives once the window or page was left doesn't start practice.
    onPage(false);
    setup.practice(true);
    onPage(true);

    expect(setup.catchCapture("DoubleShift")).toBeFalsy();
  });

  it("says it noticed only the keys that fired, not keys saved since in Keyboard Shortcuts", () => {
    const { changeShortcuts, setup } = setUp("win32");

    setup.practice(true);
    setup.catchCapture("DoubleShift");

    expect(setup.view()).toMatchObject({
      captureKeys: "DoubleShift",
      practiced: 1,
    });

    changeShortcuts({ captureSelection: "DoubleControl" });

    expect(setup.view()).toMatchObject({
      captureKeys: "DoubleControl",
      practiced: 0,
    });

    setup.catchCapture("DoubleControl");

    expect(setup.view().practiced).toBe(1);
  });

  it.each([
    [{}, "CommandOrControl+/"],
    [{ shortcuts: "Alt+CommandOrControl+K" }, "Alt+CommandOrControl+K"],
    [{ shortcuts: null }, null],
  ] as const)(
    "names Keyboard Shortcuts' own keys as the user has them: %j",
    (shortcuts, keys) => {
      expect(setUp("win32", { shortcuts }).setup.view().shortcutsKeys).toBe(
        keys
      );
    }
  );

  it("forgets the keys it noticed once Keyboard Shortcuts changes them, even back again", () => {
    const { changeShortcuts, setup } = setUp("win32");

    setup.practice(true);
    setup.catchCapture("DoubleShift");
    changeShortcuts({ captureSelection: "DoubleControl" });
    changeShortcuts({});

    expect(setup.view()).toMatchObject({
      captureKeys: "DoubleShift",
      practiced: 0,
    });
  });

  it("catches old keys that fire while new ones are saved, without saying it noticed the new ones", async () => {
    // The settings write waits until released, as a slow disk would.
    const writeDone = new EventTarget();
    const written = once(writeDone, "done");

    const settings = await openSettingsStore("/data", {
      readFile: async () =>
        await Promise.reject(
          Object.assign(new Error("ENOENT"), { code: "ENOENT" })
        ),
      writeAtomic: async () => {
        await written;
      },
    });

    const current = () => resolveShortcuts(settings.current().shortcuts, false);
    let taps: ReadonlyMap<TapModifier, () => void> = new Map();

    const setup = createShelfSetup({
      captureKeys: () => current().captureSelection,
      shortcutsKeys: () => current().shortcuts,
      keyMonitor: () => "running",
      loginItem: createLoginItem(
        fakeSystem({ registered: false }).app,
        "win32"
      ),
      onCaptureKeysPage: () => true,
      onChange: () => {},
      onLeave: () => {},
      registered: () => true,
      // As the app saves them: settings first, then the global keys.
      saveCaptureKeys: async (keys) => {
        const change = changeShortcut(
          settings.current().shortcuts,
          "captureSelection",
          keys,
          false
        );

        if (!change.ok) {
          return { message: change.message, ok: false };
        }

        await settings.update({ shortcuts: change.overrides });
        // oxlint-disable-next-line no-use-before-define -- made below, with the setup's own catch.
        globalKeys.apply(current());
        setup.shortcutsChanged();

        return { ok: true };
      },
    });

    const globalKeys = createGlobalShortcuts(
      {
        register: () => true,
        setTaps: (next) => {
          taps = next ?? new Map();
        },
        unregister: () => {},
      },
      {
        captureSelection: (fired) => {
          setup.catchCapture(fired);
        },
      }
    );

    globalKeys.apply(current());
    setup.practice(true);

    const choosing = setup.chooseCaptureKeys("DoubleControl");

    // Double Shift is still the registered tap while the new keys are written.
    taps.get("Shift")?.();

    expect(setup.view()).toMatchObject({
      captureKeys: "DoubleControl",
      practiced: 0,
    });

    writeDone.dispatchEvent(new Event("done"));
    await choosing;
    taps.get("Control")?.();

    expect(setup.view().practiced).toBe(1);
  });

  it.each([
    ["darwin", "waiting", "needsAccessibility"],
    ["darwin", "running", "ready"],
    ["darwin", "failed", "unavailable"],
    ["win32", "running", "ready"],
    ["win32", "failed", "unavailable"],
  ] as const)(
    "on %s, a double tap with the key monitor %s is %s",
    (platform, keyMonitor, capture) => {
      expect(setUp(platform, { keyMonitor }).setup.view().capture).toBe(
        capture
      );
    }
  );

  it.each([
    [true, "ready"],
    [false, "unavailable"],
  ] as const)(
    "own keys the system registered (%s) are %s, whatever the key monitor",
    (registered, capture) => {
      const { setup } = setUp("darwin", {
        keyMonitor: "waiting",
        registered,
        shortcuts: { captureSelection: "Control+Alt+Space" },
      });

      expect(setup.view()).toMatchObject({
        capture,
        captureKeys: "Control+Alt+Space",
      });
    }
  );
});

/** Setup's record in this data folder. */
const recordIn = (dir: string): string => path.join(dir, "onboarding.json");

/** Setup's record on disk. Setup saves a page without waiting, so `settled` waits for the last save before the folder goes. */
const diskStore = (dir: string) => {
  const store = createOnboardingStore(recordIn(dir), nodeStoreFs);
  let last = Promise.resolve();

  return {
    read: store.read,
    settled: async () => {
      await last;
    },
    write: async (next: OnboardingRecord) => {
      last = store.write(next);
      await last;
    },
  };
};

describe(firstRun, () => {
  const folders: string[] = [];

  /** A data folder holding these files, and these folders when a name ends in /. */
  const dataFolder = (names: readonly string[]): string => {
    const dir = mkdtempSync(path.join(tmpdir(), "inset-setup-"));

    folders.push(dir);

    for (const name of names) {
      if (name.endsWith("/")) {
        mkdirSync(path.join(dir, name));
      } else {
        writeFileSync(path.join(dir, name), "");
      }
    }

    return dir;
  };

  afterEach(() => {
    for (const dir of folders.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it.each([
    [[], true],
    // Electron's own files appear on any launch, a first one included.
    [["Local State", "Preferences", "Cache/"], true],
    // A build from before setup made attachments at launch and wrote the rest only on a change.
    [["attachments/"], false],
    [["shelf.json.prev"], false],
    [["updater.log"], false],
    [["shelf.json"], false],
    [["settings.json"], false],
  ] as const)(
    "takes a data folder holding %j, and no setup record, as a first run: %s",
    async (names, first) => {
      const dir = dataFolder(names);

      await expect(
        firstRun(dir, createOnboardingStore(recordIn(dir), nodeStoreFs))
      ).resolves.toBe(first);
    }
  );

  it("doesn't show setup on Windows to a profile from before setup existed", async () => {
    const dir = dataFolder(["attachments/"]);
    const store = createOnboardingStore(recordIn(dir), nodeStoreFs);
    const onboarding = flow("win32", store, !(await firstRun(dir, store)));

    await expect(onboarding.launch()).resolves.toBeFalsy();
    expect(JSON.parse(readFileSync(recordIn(dir), "utf-8"))).toStrictEqual(
      record("finished", { kind: "done" })
    );
  });

  it.each(PLATFORMS)(
    "opens on Welcome on %s after a first launch that stopped once the shelf's files were made, before setup showed",
    async (platform) => {
      const dir = dataFolder([]);

      // The first launch: the shelf store makes attachments/, then the app stops.
      await expect(
        firstRun(dir, createOnboardingStore(recordIn(dir), nodeStoreFs))
      ).resolves.toBeTruthy();
      await openShelfStore(dir, {
        fs: nodeStoreFs,
        newSectionId: () => SectionIdSchema.parse(randomUUID()),
        now: () => new Date(),
      });

      const store = diskStore(dir);
      const first = await firstRun(dir, store);
      const onboarding = flow(platform, store, !first);

      await expect(onboarding.launch()).resolves.toBeTruthy();
      await store.settled();
      expect([first, onboarding.view().step]).toStrictEqual([
        true,
        { kind: "welcome" },
      ]);
    }
  );

  it.each(PLATFORMS)(
    "opens on Welcome on %s after a first launch whose first save of setup's record failed, then stopped",
    async (platform) => {
      const dir = dataFolder([]);
      let failures = 1;

      // The first launch: setup's first save fails once, the shelf store makes attachments/, then the app stops.
      await expect(
        firstRun(
          dir,
          createOnboardingStore(recordIn(dir), {
            ...nodeStoreFs,
            writeAtomic: async (file, data) => {
              if (failures > 0) {
                failures -= 1;
                throw new Error("EPERM: operation not permitted, rename");
              }

              await nodeStoreFs.writeAtomic(file, data);
            },
          })
        )
      ).resolves.toBeTruthy();
      await openShelfStore(dir, {
        fs: nodeStoreFs,
        newSectionId: () => SectionIdSchema.parse(randomUUID()),
        now: () => new Date(),
      });

      const store = diskStore(dir);
      const first = await firstRun(dir, store);
      const onboarding = flow(platform, store, !first);

      await expect(onboarding.launch()).resolves.toBeTruthy();
      await store.settled();
      expect([first, onboarding.view().step]).toStrictEqual([
        true,
        { kind: "welcome" },
      ]);
    }
  );

  it.each(PLATFORMS)(
    "leaves a newer build's record as it is on %s, and isn't a first run",
    async (platform) => {
      const dir = dataFolder(["attachments/"]);

      const newer = `${JSON.stringify(
        {
          status: "active",
          step: { id: "notYetHere", kind: "app" },
          version: 2,
        },
        null,
        2
      )}\n`;

      writeFileSync(recordIn(dir), newer);

      const store = diskStore(dir);
      const first = await firstRun(dir, store);
      const onboarding = flow(platform, store, !first);

      await expect(onboarding.launch()).resolves.toBeFalsy();
      await store.settled();
      expect([first, readFileSync(recordIn(dir), "utf-8")]).toStrictEqual([
        false,
        newer,
      ]);
    }
  );
});

import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { SectionIdSchema } from "@shared/shelf";
import type { Settings } from "electron";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { createLoginItem } from "./login-item";
import type { LoginItemApp } from "./login-item";
import { record, WELCOME } from "./permissions/flow";
import type { OnboardingRecord } from "./permissions/flow";
import { createOnboarding } from "./permissions/onboarding";
import { createOnboardingStore } from "./permissions/store";
import type { OnboardingStore } from "./permissions/store";
import {
  createShelfSetup,
  firstRun,
  SHELF_HANDOFF,
  SHELF_PERMISSIONS,
  SHELF_TAGLINE,
  shelfOnboardingHandlers,
} from "./shelf-onboarding";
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

/** Setup as the app wires it, beside the Settings window's own reading of the login item. */
const setUp = (
  platform: Platform,
  system = fakeSystem({ registered: false })
) => {
  let changes = 0;

  const setup = createShelfSetup({
    loginItem: createLoginItem(system.app, platform),
    onChange: () => {
      changes += 1;
    },
  });

  const settings = createLoginItem(system.app, platform);

  return {
    changes: () => changes,
    settingsShows: () => settings.opensAtLogin(),
    setup,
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

/** The setup window's handlers as the app serves them, over the flow and the system's login item. */
const served = (
  platform: Platform,
  system: ReturnType<typeof fakeSystem>,
  store: OnboardingStore
) => {
  const onboarding = flow(platform, store);

  const handlers = shelfOnboardingHandlers({
    fitHeight: () => {},
    onboarding,
    setup: createShelfSetup({
      loginItem: createLoginItem(system.app, platform),
      onChange: () => {},
    }),
    startDrag: () => {},
  });

  return { handlers, onboarding };
};

describe(createShelfSetup, () => {
  it.each(PLATFORMS)(
    "turns Open at Login on and off on %s, as Settings then shows it",
    (platform) => {
      const { changes, settingsShows, setup } = setUp(platform);

      expect(setup.view()).toStrictEqual({ openAtLogin: false });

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
    const { settingsShows, setup } = setUp(
      "win32",
      fakeSystem({ approved: false, registered: true })
    );

    expect(setup.view()).toStrictEqual({ openAtLogin: false });

    setup.setOpenAtLogin(true);

    expect([setup.view().openAtLogin, settingsShows()]).toStrictEqual([
      true,
      true,
    ]);
  });

  it.each(PLATFORMS)(
    "keeps an earlier choice on %s when setup is skipped, resumed, finished or opened again",
    async (platform) => {
      const system = fakeSystem({ registered: true });
      const store = memoryStore();

      // A first run, skipped on Welcome.
      const skipped = served(platform, system, store);

      await expect(skipped.onboarding.launch()).resolves.toBeTruthy();
      expect(skipped.handlers.getSetup()).toStrictEqual({ openAtLogin: true });
      skipped.handlers.skip();

      // A quit partway, then the next launch goes on where it was, through Done.
      await store.write(record("active", WELCOME));
      const resumed = served(platform, system, store);

      await expect(resumed.onboarding.launch()).resolves.toBeTruthy();
      resumed.handlers.next();
      expect(resumed.onboarding.view().step).toStrictEqual({ kind: "done" });
      resumed.handlers.finish("start");

      // Set Up Permissions… on macOS opens it again; elsewhere it stays closed.
      resumed.onboarding.open();
      resumed.handlers.next();
      resumed.handlers.finish("showAround");

      expect({
        saved: store.saved()?.status,
        setup: resumed.handlers.getSetup(),
        written: system.written,
      }).toStrictEqual({
        saved: "finished",
        setup: { openAtLogin: true },
        written: [],
      });
    }
  );

  it.each(PLATFORMS)(
    "shows a choice made in Settings, as the system has it, on %s",
    (platform) => {
      const system = fakeSystem({ registered: false });
      const { setup } = setUp(platform, system);

      // Settings' switch, through its own reading of the login item.
      createLoginItem(system.app, platform).setOpensAtLogin(true);

      expect(setup.view()).toStrictEqual({ openAtLogin: true });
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
          step: { id: "capture-keys", kind: "app" },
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

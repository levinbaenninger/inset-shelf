import { access } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { CAPTURE_KEYS_STEP } from "@shared/contracts";
import type {
  ActionResult,
  OnboardingContract,
  SetupCapture,
  SetupCaptureKeys,
  SetupView,
} from "@shared/contracts";
import type { Handlers } from "@shared/ipc";
import { tapOf } from "@shared/keybindings";
import type { HandOff, OnboardingStep } from "@shared/onboarding";

import type { LoginItem } from "./login-item";
import { record, WELCOME } from "./permissions/flow";
import type { Onboarding, PermissionEntry } from "./permissions/onboarding";
import type { OnboardingStore } from "./permissions/store";

/**
 * Inset Shelf's words for the permission onboarding (src/main/permissions/):
 * what it is, what it asks for and why, and how Done hands over. Another
 * app passes its own.
 */
export const SHELF_TAGLINE =
  "Inset Shelf keeps what you capture in a list beside your work.";

export const SHELF_HANDOFF: HandOff = {
  later:
    "Inset Shelf works without the permissions you skipped. Set Up Permissions… in the Inset Shelf menu or the menu bar icon’s menu asks again.",
  ready:
    "Inset Shelf is ready. A short Getting started list on the shelf shows the rest.",
  showAround: "Show Me Around",
  start: "Start Using Inset Shelf",
};

/** What Inset Shelf asks for, why, and the features each one turns on. */
export const SHELF_PERMISSIONS: readonly PermissionEntry[] = [
  {
    features: ["double-tap shortcuts", "saving the text you select"],
    id: "accessibility",
    purpose:
      "Notices double taps of Shift, Control, Option or Command, copies the text you select when you save it, and reads the page address of what you save.",
  },
  {
    features: ["window links"],
    id: "screen",
    purpose: "Shows window titles and lets you link windows.",
  },
];

/**
 * What Inset Shelf keeps in its data folder. Builds from before setup
 * existed made `attachments` at every launch, but wrote the JSON files
 * only on a change, so a folder with `attachments` alone ran before.
 */
const EARLIER_DATA = [
  "attachments",
  "settings.json",
  "shelf.json",
  "shelf.json.prev",
  "updater.log",
];

const ranBefore = async (dataDir: string): Promise<boolean> => {
  const found = await Promise.all(
    EARLIER_DATA.map(async (name) => {
      try {
        await access(path.join(dataDir, name));

        return true;
      } catch {
        return false;
      }
    })
  );

  return found.includes(true);
};

const WELCOME_SAVE_TRIES = 3;

const WELCOME_SAVE_WAIT_MS = 100;

/**
 * Saves Welcome as setup's place, trying again a moment later when a save
 * fails: until one holds, the files the shelf makes next would count as an
 * earlier install at the next launch. Setup saves again when it shows.
 */
const keepWelcome = async (
  store: OnboardingStore,
  tries = WELCOME_SAVE_TRIES
): Promise<void> => {
  try {
    await store.write(record("active", WELCOME));
  } catch {
    if (tries > 1) {
      await sleep(WELCOME_SAVE_WAIT_MS);
      await keepWelcome(store, tries - 1);
    }
  }
};

/**
 * Whether this is Inset Shelf's first run in this data folder. Decided
 * before any store makes its files, and kept in setup's record at once, so
 * a first launch that stops before setup shows still opens on Welcome next
 * time. A first run lasts until setup moves past Welcome. A record this
 * build can't read means setup ran here before, in another build.
 */
export const firstRun = async (
  dataDir: string,
  store: OnboardingStore
): Promise<boolean> => {
  const saved = await store.read();

  if (saved === "unreadable") {
    return false;
  }

  if (saved !== null) {
    return saved.status === "active" && saved.step.kind === "welcome";
  }

  if (await ranBefore(dataDir)) {
    return false;
  }

  await keepWelcome(store);

  return true;
};

/** The macOS major version, for list names macOS 27 changed. */
export const osMajor = (version: string): number => {
  const major = Math.trunc(Number(version.split(".")[0] ?? ""));

  return Number.isFinite(major) ? major : 0;
};

/** Setup's own pages, after Allow access: the capture keys, and a field to practice them. */
export const SHELF_STEPS = [CAPTURE_KEYS_STEP];

export interface ShelfSetup {
  readonly view: () => SetupView;
  readonly setOpenAtLogin: (on: boolean) => void;
  readonly chooseCaptureKeys: (keys: SetupCaptureKeys) => Promise<ActionResult>;
  /** The practice field gained (true) or lost focus. */
  readonly practice: (on: boolean) => void;
  /**
   * These capture keys fired. True when the practice field caught them, so
   * nothing is copied or saved. Read as they fire: once setup leaves the
   * page or the window, capture works again. Only the current keys count as
   * noticed: old ones still registered while new ones are saved don't.
   */
  readonly catchCapture: (fired: string) => boolean;
  /** The shortcuts may have changed, here or in Keyboard Shortcuts: practice with other capture keys starts over. */
  readonly shortcutsChanged: () => void;
  /** Setup shows this page: practice ends on any other. */
  readonly pageShown: (step: OnboardingStep) => void;
}

/** The key monitor that hears double taps: running, waiting for macOS Accessibility, or failed to start. */
export type KeyMonitorState = "running" | "waiting" | "failed";

/**
 * Inset Shelf's own choices in setup, on macOS and Windows. Each shows the
 * setting as the system has it and changes it only when the user does, so
 * skipping setup or coming back to it leaves an earlier choice alone.
 */
export const createShelfSetup = (deps: {
  /** The login item Settings › Open at Login reads and changes. */
  readonly loginItem: LoginItem;
  /** Save the selection's keys, as Keyboard Shortcuts has them now. */
  readonly captureKeys: () => string | null;
  /** The keys that open Keyboard Shortcuts, as the user has them now. */
  readonly shortcutsKeys: () => string | null;
  /** Keyboard Shortcuts' own save, with its checks: the keys may be refused. */
  readonly saveCaptureKeys: (keys: SetupCaptureKeys) => Promise<ActionResult>;
  readonly keyMonitor: () => KeyMonitorState;
  /** The system took the selection's key combination; false when another app holds it. */
  readonly registered: () => boolean;
  /** The setup window is in front, on the capture keys page. */
  readonly onCaptureKeysPage: () => boolean;
  /** The page lost the keyboard or went away: the window's blur or hide, a reload, or a crashed renderer. */
  readonly onLeave: (listener: () => void) => void;
  /** A choice changed: setup and Settings show it. */
  readonly onChange: () => void;
}): ShelfSetup => {
  let practicing = false;
  // The keys the practice field caught, and how often: a change of keys elsewhere doesn't count as noticed.
  let caught: { readonly keys: string; readonly count: number } | null = null;

  deps.onLeave(() => {
    practicing = false;
  });

  const capture = (keys: string | null): SetupCapture => {
    if (keys === null) {
      return "unavailable";
    }

    if (tapOf(keys) === null) {
      return deps.registered() ? "ready" : "unavailable";
    }

    const monitor = deps.keyMonitor();

    if (monitor === "running") {
      return "ready";
    }

    return monitor === "waiting" ? "needsAccessibility" : "unavailable";
  };

  return {
    catchCapture: (fired) => {
      if (!practicing || !deps.onCaptureKeysPage()) {
        return false;
      }

      if (fired === deps.captureKeys()) {
        caught = {
          count: caught?.keys === fired ? caught.count + 1 : 1,
          keys: fired,
        };
        deps.onChange();
      }

      return true;
    },
    chooseCaptureKeys: async (keys) => {
      const result = await deps.saveCaptureKeys(keys);

      if (result.ok) {
        deps.onChange();
      }

      return result;
    },
    pageShown: (step) => {
      if (step.kind !== "app" || step.id !== CAPTURE_KEYS_STEP) {
        practicing = false;
      }
    },
    practice: (on) => {
      // A focus that arrives after the page or window was left doesn't count.
      practicing = on && deps.onCaptureKeysPage();
    },
    setOpenAtLogin: (on) => {
      deps.loginItem.setOpensAtLogin(on);
      deps.onChange();
    },
    shortcutsChanged: () => {
      if (caught?.keys !== deps.captureKeys()) {
        caught = null;
      }
    },
    view: () => {
      const captureKeys = deps.captureKeys();

      return {
        capture: capture(captureKeys),
        captureKeys,
        openAtLogin: deps.loginItem.opensAtLogin(),
        practiced: caught?.keys === captureKeys ? caught.count : 0,
        shortcutsKeys: deps.shortcutsKeys(),
      };
    },
  };
};

/** What the setup window may ask main for: the flow's own buttons, and Inset Shelf's choices. */
export const shelfOnboardingHandlers = (deps: {
  readonly onboarding: Onboarding;
  readonly setup: ShelfSetup;
  readonly fitHeight: (height: number) => void;
  readonly startDrag: () => void;
}): Handlers<OnboardingContract> => ({
  allow: deps.onboarding.allow,
  back: deps.onboarding.back,
  chooseCaptureKeys: deps.setup.chooseCaptureKeys,
  finish: deps.onboarding.finish,
  fitHeight: deps.fitHeight,
  getSetup: deps.setup.view,
  getView: deps.onboarding.view,
  next: deps.onboarding.next,
  practice: deps.setup.practice,
  reopen: () => {
    void deps.onboarding.reopen();
  },
  setOpenAtLogin: deps.setup.setOpenAtLogin,
  skip: deps.onboarding.skip,
  startDrag: deps.startDrag,
});

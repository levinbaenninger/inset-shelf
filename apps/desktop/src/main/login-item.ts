import type { LoginItemSettings, Settings } from "electron";

/** The part of Electron's `app` that reads and writes the login item. */
export interface LoginItemApp {
  readonly getLoginItemSettings: () => LoginItemSettings;
  readonly setLoginItemSettings: (settings: Settings) => void;
}

export interface LoginItem {
  /** Whether the app opens when the user logs in. */
  readonly opensAtLogin: () => boolean;
  readonly setOpensAtLogin: (on: boolean) => void;
}

/**
 * Open at Login on macOS and Windows.
 *
 * On Windows, `openAtLogin` says only that the Run registry entry names this
 * executable. Task Manager and Settings › Startup apps turn an entry off in a
 * separate StartupApproved value, so the switch could read On while Windows
 * skipped the app at every login, and turning it on again changed nothing.
 * There, `executableWillLaunchAtLogin` is what happens at the next login.
 * Turning the switch on then clears StartupApproved's off, as Electron's
 * `enabled` defaults to true.
 */
export const createLoginItem = (
  app: LoginItemApp,
  platform: NodeJS.Platform
): LoginItem => {
  const isWindows = platform === "win32";

  return {
    opensAtLogin: () => {
      const settings = app.getLoginItemSettings();

      return isWindows
        ? settings.executableWillLaunchAtLogin
        : settings.openAtLogin;
    },
    setOpensAtLogin: (on) => {
      app.setLoginItemSettings({ openAtLogin: on });
    },
  };
};

/** Remembers, beside the app's data, that the one-time question below was settled. */
export interface RepairMark {
  readonly done: () => Promise<boolean>;
  readonly markDone: () => Promise<void>;
}

/** The text of the one-time question, Turn On first. */
export const LOGIN_ITEM_QUESTION = {
  buttons: ["Turn On", "Keep Off"],
  detail:
    "Startup apps in Windows has Inset Shelf turned off, so it doesn't open when you sign in. Earlier versions showed Open at Login as on anyway. You can change this later in Settings.",
  message: "Open Inset Shelf when you sign in?",
} as const;

/**
 * Once per install, on Windows, asks whether to turn back on a login item that
 * this executable registered but Startup apps turned off. Before the switch
 * read `executableWillLaunchAtLogin`, it showed On for such an item, so a user
 * who chose Open at Login had no way to see that Windows skipped the app.
 *
 * The registry can't tell that user from one who turned the app off in Startup
 * apps on purpose, so it asks rather than turning the item on: nothing changes
 * unless the user answers Turn On. It asks once: the mark is written first, so
 * a failed write skips the question rather than repeating it at every start.
 * True when it turned the item on.
 */
export const offerLoginItemRepairOnce = async (
  app: LoginItemApp,
  platform: NodeJS.Platform,
  mark: RepairMark,
  ask: () => Promise<boolean>
): Promise<boolean> => {
  if (platform !== "win32" || (await mark.done())) {
    return false;
  }

  try {
    await mark.markDone();
  } catch {
    return false;
  }

  const settings = app.getLoginItemSettings();

  if (!settings.openAtLogin || settings.executableWillLaunchAtLogin) {
    return false;
  }

  if (!(await ask())) {
    return false;
  }

  // Electron's `enabled` defaults to true: this clears StartupApproved's off.
  app.setLoginItemSettings({ openAtLogin: true });

  return true;
};

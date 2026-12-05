import type { LoginItemSettings, Settings } from "electron";
import { describe, expect, it } from "vite-plus/test";

import { createLoginItem, offerLoginItemRepairOnce } from "./login-item";

const settings = (
  change: Partial<LoginItemSettings> = {}
): LoginItemSettings => ({
  executableWillLaunchAtLogin: false,
  launchItems: [],
  openAtLogin: false,
  status: "not-registered",
  wasOpenedAtLogin: false,
  ...change,
});

const fakeApp = (current: LoginItemSettings) => {
  const written: Settings[] = [];

  return {
    app: {
      getLoginItemSettings: () => current,
      setLoginItemSettings: (change: Settings) => {
        written.push(change);
      },
    },
    written,
  };
};

describe(createLoginItem, () => {
  it("reads Off on Windows when Startup apps turned the registered entry off", () => {
    const { app } = fakeApp(
      settings({ executableWillLaunchAtLogin: false, openAtLogin: true })
    );

    expect(createLoginItem(app, "win32").opensAtLogin()).toBeFalsy();
  });

  it("reads On on Windows when the entry will launch the app", () => {
    const { app } = fakeApp(
      settings({ executableWillLaunchAtLogin: true, openAtLogin: true })
    );

    expect(createLoginItem(app, "win32").opensAtLogin()).toBeTruthy();
  });

  it("reads openAtLogin on macOS", () => {
    const { app } = fakeApp(settings({ openAtLogin: true }));

    expect(createLoginItem(app, "darwin").opensAtLogin()).toBeTruthy();
  });

  it.each(["win32", "darwin"] as const)(
    "registers the login item on %s",
    (platform) => {
      const { app, written } = fakeApp(settings());

      createLoginItem(app, platform).setOpensAtLogin(true);

      expect(written).toStrictEqual([{ openAtLogin: true }]);
    }
  );
});

const fakeMark = (options: { done?: boolean; failWrite?: boolean } = {}) => {
  const state = { done: options.done ?? false, writes: 0 };

  return {
    mark: {
      done: async () => {
        await Promise.resolve();

        return state.done;
      },
      markDone: async () => {
        await Promise.resolve();
        state.writes += 1;

        if (options.failWrite === true) {
          throw new Error("EACCES");
        }

        state.done = true;
      },
    },
    state,
  };
};

const turnedOff = settings({
  executableWillLaunchAtLogin: false,
  openAtLogin: true,
});

const fakeAsk = (answer: boolean) => {
  const state = { asked: 0 };

  return {
    ask: async () => {
      await Promise.resolve();
      state.asked += 1;

      return answer;
    },
    state,
  };
};

describe(offerLoginItemRepairOnce, () => {
  it("turns a registered item Startup apps turned off back on when the user agrees, once", async () => {
    const { app, written } = fakeApp(turnedOff);
    const { mark, state } = fakeMark();
    const { ask, state: asked } = fakeAsk(true);

    await expect(
      offerLoginItemRepairOnce(app, "win32", mark, ask)
    ).resolves.toBeTruthy();
    await expect(
      offerLoginItemRepairOnce(app, "win32", mark, ask)
    ).resolves.toBeFalsy();

    expect(written).toStrictEqual([{ openAtLogin: true }]);
    expect(state.writes).toBe(1);
    expect(asked.asked).toBe(1);
  });

  it("leaves the item off when the user keeps it off, and doesn't ask again", async () => {
    const { app, written } = fakeApp(turnedOff);
    const { mark } = fakeMark();
    const { ask, state: asked } = fakeAsk(false);

    await expect(
      offerLoginItemRepairOnce(app, "win32", mark, ask)
    ).resolves.toBeFalsy();
    await expect(
      offerLoginItemRepairOnce(app, "win32", mark, ask)
    ).resolves.toBeFalsy();

    expect(written).toStrictEqual([]);
    expect(asked.asked).toBe(1);
  });

  it("doesn't ask once marked", async () => {
    const { app, written } = fakeApp(turnedOff);
    const { ask, state: asked } = fakeAsk(true);

    await expect(
      offerLoginItemRepairOnce(app, "win32", fakeMark({ done: true }).mark, ask)
    ).resolves.toBeFalsy();
    expect(written).toStrictEqual([]);
    expect(asked.asked).toBe(0);
  });

  it("doesn't ask when the mark can't be written", async () => {
    const { app, written } = fakeApp(turnedOff);
    const { ask, state: asked } = fakeAsk(true);

    await expect(
      offerLoginItemRepairOnce(
        app,
        "win32",
        fakeMark({ failWrite: true }).mark,
        ask
      )
    ).resolves.toBeFalsy();
    expect(written).toStrictEqual([]);
    expect(asked.asked).toBe(0);
  });

  it.each([
    ["no item", settings()],
    [
      "an enabled item",
      settings({ executableWillLaunchAtLogin: true, openAtLogin: true }),
    ],
  ])("doesn't ask for %s, and marks it done", async (_name, current) => {
    const { app, written } = fakeApp(current);
    const { mark, state } = fakeMark();
    const { ask, state: asked } = fakeAsk(true);

    await expect(
      offerLoginItemRepairOnce(app, "win32", mark, ask)
    ).resolves.toBeFalsy();
    expect(written).toStrictEqual([]);
    expect(asked.asked).toBe(0);
    expect(state.done).toBeTruthy();
  });

  it("does nothing on macOS", async () => {
    const { app, written } = fakeApp(turnedOff);
    const { mark, state } = fakeMark();
    const { ask, state: asked } = fakeAsk(true);

    await expect(
      offerLoginItemRepairOnce(app, "darwin", mark, ask)
    ).resolves.toBeFalsy();
    expect(written).toStrictEqual([]);
    expect(state.writes).toBe(0);
    expect(asked.asked).toBe(0);
  });
});

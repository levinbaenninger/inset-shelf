import { CAPTURE_KEYS_STEP } from "@shared/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createLoginItem } from "./login-item";
import { createOnboardingWindow } from "./onboarding-window";
import { createShelfSetup } from "./shelf-onboarding";

const electronState = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  const emitter = () => {
    const listeners = new Map<string, Listener[]>();

    return {
      emit: (name: string, ...args: unknown[]): void => {
        for (const listener of listeners.get(name) ?? []) {
          listener(...args);
        }
      },
      on: (name: string, listener: Listener): void => {
        listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      },
    };
  };

  const windows: FakeWindow[] = [];

  class FakeWindow {
    readonly events = emitter();
    readonly webContents = {
      ...emitter(),
      setWindowOpenHandler: (): void => undefined,
    };

    focused = false;
    visible = false;

    constructor() {
      windows.push(this);
    }

    on(name: string, listener: Listener): void {
      this.events.on(name, listener);
    }

    focus(): void {
      this.focused = true;
      this.events.emit("focus");
    }

    blur(): void {
      this.focused = false;
      this.events.emit("blur");
    }

    hide(): void {
      this.visible = false;
      this.focused = false;
      this.events.emit("hide");
    }

    show(): void {
      this.visible = true;
    }

    isFocused(): boolean {
      return this.focused;
    }

    isVisible(): boolean {
      return this.visible;
    }

    bounds = { height: 320, width: 460, x: 0, y: 0 };
    floating = false;

    getContentBounds() {
      return { ...this.bounds };
    }

    setAlwaysOnTop(on: boolean): void {
      this.floating = on;
    }

    setContentBounds(next: typeof this.bounds): void {
      this.bounds = { ...next };
    }

    setVisibleOnAllWorkspaces(on: boolean): void {
      this.floating = on;
    }
  }

  return { FakeWindow, windows };
});

// oxlint-disable-next-line anti-slop/no-module-mocking, vitest/prefer-import-in-mock -- createOnboardingWindow builds its own BrowserWindow, and the fake only implements the surface it uses.
vi.mock("electron", () => ({
  app: { focus: () => {}, isPackaged: true, show: () => {} },
  BrowserWindow: electronState.FakeWindow,
  nativeTheme: { on: () => {}, shouldUseDarkColors: false },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({
      workArea: { height: 900, width: 1440, x: 0, y: 0 },
    }),
  },
  session: {},
}));

/** Setup practicing in the real setup window, on the capture keys page, until something takes it away. */
const practicing = () => {
  const handle = createOnboardingWindow({ preload: "", url: "" });
  const window = electronState.windows.at(-1);

  if (window === undefined) {
    throw new Error("no window");
  }

  const setup = createShelfSetup({
    captureKeys: () => "DoubleShift",
    shortcutsKeys: () => "CommandOrControl+/",
    keyMonitor: () => "running",
    loginItem: createLoginItem(
      {
        getLoginItemSettings: () => ({
          executableWillLaunchAtLogin: false,
          launchItems: [],
          openAtLogin: false,
          status: "not-registered",
          wasOpenedAtLogin: false,
        }),
        setLoginItemSettings: () => {},
      },
      "win32"
    ),
    onCaptureKeysPage: () => handle.isFocused(),
    onChange: () => {},
    onLeave: handle.onLeave,
    registered: () => true,
    saveCaptureKeys: async () => await Promise.resolve({ ok: true }),
  });

  handle.present({ floating: false, focus: true, place: "center" });
  setup.pageShown({ id: CAPTURE_KEYS_STEP, kind: "app" });
  setup.practice(true);

  return { setup, window };
};

describe(createOnboardingWindow, () => {
  beforeEach(() => {
    electronState.windows.length = 0;
  });

  it("lets practice catch the keys while its page is in front", () => {
    const { setup } = practicing();

    expect(setup.catchCapture("DoubleShift")).toBeTruthy();
  });

  it.each([
    [
      "the renderer crashes",
      (window: InstanceType<typeof electronState.FakeWindow>) => {
        window.webContents.emit(
          "render-process-gone",
          {},
          { reason: "crashed" }
        );
      },
    ],
    [
      "the page reloads",
      (window: InstanceType<typeof electronState.FakeWindow>) => {
        window.webContents.emit("did-start-navigation", {
          isMainFrame: true,
          isSameDocument: false,
        });
      },
    ],
  ])(
    "ends practice when %s, though the window keeps focus",
    (_name, loseRenderer) => {
      const { setup, window } = practicing();

      loseRenderer(window);

      expect([
        window.isFocused(),
        setup.catchCapture("DoubleShift"),
      ]).toStrictEqual([true, false]);
    }
  );

  it.each([
    [
      "blurs",
      (window: InstanceType<typeof electronState.FakeWindow>) => {
        window.blur();
        window.focus();
      },
    ],
    [
      "hides",
      (window: InstanceType<typeof electronState.FakeWindow>) => {
        window.hide();
        window.show();
        window.focus();
      },
    ],
  ])(
    "ends practice when the window %s, until the field has focus again",
    (_name, leaveAndReturn) => {
      const { setup, window } = practicing();

      leaveAndReturn(window);

      expect(setup.catchCapture("DoubleShift")).toBeFalsy();

      setup.practice(true);

      expect(setup.catchCapture("DoubleShift")).toBeTruthy();
    }
  );

  it("keeps practice through a navigation inside the page", () => {
    const { setup, window } = practicing();

    window.webContents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: true,
    });

    expect(setup.catchCapture("DoubleShift")).toBeTruthy();
  });
});

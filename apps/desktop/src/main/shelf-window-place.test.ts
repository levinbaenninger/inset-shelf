import { rect } from "@shared/geometry";
import type { Rect } from "@shared/geometry";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ShelfWindow } from "./shelf-window";

interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The fake's state, shared with the mocked module: where the window is, the screens, and how Windows rounds. */
interface FakeState {
  bounds: Bounds;
  /** Windows can land a placed window a pixel off where it was asked to go. */
  rounding: number;
  workArea: Bounds;
  window: { readonly emit: (name: string) => void } | null;
}

const fake = vi.hoisted(() => {
  const state: FakeState = {
    bounds: { height: 600, width: 360, x: 0, y: 0 },
    rounding: 0,
    window: null,
    workArea: { height: 875, width: 1440, x: 0, y: 25 },
  };

  return state;
});

// Electron's native side doesn't load under Node. Only it is faked: a window that keeps its bounds and says it moved, as Electron's does.
// oxlint-disable-next-line anti-slop/no-module-mocking, vitest/prefer-import-in-mock -- createShelfWindow builds its own BrowserWindow, and the fake has only what it calls, not Electron's full types.
vi.mock("electron", () => {
  class FakeWindow extends EventTarget {
    readonly webContents = {
      on: (): void => undefined,
      setWindowOpenHandler: (): void => undefined,
    };

    private visible = false;

    constructor(options: Partial<Bounds>) {
      super();
      fake.window = this;
      const { height, width, x, y } = options;

      if (
        height !== undefined &&
        width !== undefined &&
        x !== undefined &&
        y !== undefined
      ) {
        this.state.bounds = { height, width, x, y };
      }
    }

    emit(name: string): void {
      this.dispatchEvent(new Event(name));
    }

    /** What else the shelf asked of its window, in order. */
    readonly calls: string[] = [];

    private readonly state = fake;

    focus(): void {
      this.calls.push("focus");
    }

    isDestroyed(): boolean {
      return this.calls.includes("destroy");
    }

    setAlwaysOnTop(): void {
      this.calls.push("setAlwaysOnTop");
    }

    setVisibleOnAllWorkspaces(): void {
      this.calls.push("setVisibleOnAllWorkspaces");
    }

    getBounds(): Bounds {
      return this.state.bounds;
    }

    hide(): void {
      this.visible = false;
    }

    isVisible(): boolean {
      return this.visible;
    }

    on(name: string, listener: () => void): void {
      this.addEventListener(name, listener);
    }

    setBounds(bounds: Bounds): void {
      this.state.bounds = { ...bounds, x: bounds.x + this.state.rounding };
      this.emit("moved");
    }

    show(): void {
      this.visible = true;
    }
  }

  return {
    app: {
      hide: (): void => undefined,
      isPackaged: true,
      show: (): void => undefined,
    },
    BrowserWindow: FakeWindow,
    screen: {
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayMatching: () => ({ workArea: fake.workArea }),
      getDisplayNearestPoint: () => ({ workArea: fake.workArea }),
    },
    session: {},
  };
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- hideWindow animates and hands focus back through native calls.
vi.mock(import("./hide-window"), () => ({
  hideWindow: (window: { hide: () => void }) => {
    window.hide();
  },
}));

const PLATFORMS = [
  ["macOS", "darwin", 0],
  ["Windows", "win32", 1],
] as const;

const realPlatform = process.platform;

/** A shelf window as it runs on `platform`, whose module reads the platform when it loads. */
const shelfOn = async (
  platform: NodeJS.Platform,
  rounding: number,
  heldPlace: Rect<"screen"> | null = null
): Promise<{
  shelf: ShelfWindow;
  held: boolean[];
  places: (Rect<"screen"> | null)[];
}> => {
  Object.defineProperty(process, "platform", { value: platform });
  fake.rounding = rounding;
  fake.bounds = { height: 600, width: 360, x: 0, y: 0 };
  fake.workArea = { height: 875, width: 1440, x: 0, y: 25 };
  vi.resetModules();

  const { createShelfWindow } = await import("./shelf-window");

  const shelf = createShelfWindow({
    heldPlace,
    preload: "",
    url: "inset://app/shelf.html",
  });

  const held: boolean[] = [];
  const places: (Rect<"screen"> | null)[] = [];

  shelf.onHeldChanged((place) => {
    places.push(place);

    if (held.at(-1) !== (place !== null)) {
      held.push(place !== null);
    }
  });

  return { held, places, shelf };
};

/** The user drags the shelf's top edge to put it at (x, y). */
const drag = (x: number, y: number): void => {
  fake.bounds = { ...fake.bounds, x, y };
  fake.window?.emit("moved");
};

const editor: Rect<"screen"> = rect(100, 100, 800, 600);
const browser: Rect<"screen"> = rect(300, 200, 700, 500);

describe.each(PLATFORMS)("the shelf on %s", (_name, platform, rounding) => {
  afterEach(() => {
    Object.defineProperty(process, "platform", { value: realPlatform });
  });

  it("docks beside each window it opens for until it is dragged", async () => {
    const { held, shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    const first = shelf.bounds();
    shelf.hide();
    shelf.show(browser);

    expect(shelf.bounds()).not.toStrictEqual(first);
    expect(shelf.isHeld()).toBeFalsy();
    expect(held).toStrictEqual([]);
  });

  it("opens where the user dragged it, beside whichever window is in front", async () => {
    const { held, shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    drag(40, 60);
    shelf.hide();
    shelf.show(browser);

    expect(shelf.bounds()).toMatchObject({ x: 40, y: 60 });
    expect(shelf.isHeld()).toBeTruthy();
    expect(held).toStrictEqual([true]);

    shelf.hide();
    shelf.show(null);

    expect(shelf.bounds()).toMatchObject({ x: 40, y: 60 });
  });

  it("does not take a move while it is hidden for a drag", async () => {
    const { shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    shelf.hide();
    drag(40, 60);

    expect(shelf.isHeld()).toBeFalsy();
  });

  it("brings a shelf left on a screen that is gone back onto the one there is", async () => {
    const { shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    drag(1800, 60);
    shelf.hide();
    fake.workArea = { height: 875, width: 1440, x: 0, y: 25 };
    shelf.show(editor);

    const bounds = shelf.bounds();

    expect(bounds).not.toBeNull();
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(
      1440 + rounding
    );
  });

  it("goes back to where it was left once a screen it was moved off for returns", async () => {
    const { places, shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    drag(1000, 60);
    shelf.hide();
    fake.workArea = { height: 875, width: 1200, x: 0, y: 25 };
    shelf.show(editor);

    expect(shelf.bounds()).toMatchObject({ x: 1200 - 340 + rounding });

    shelf.hide();
    fake.workArea = { height: 875, width: 1440, x: 0, y: 25 };
    shelf.show(editor);

    expect(shelf.bounds()).toMatchObject({ x: 1000 + rounding, y: 60 });
    expect(places).toStrictEqual([rect(1000, 60, 340, 620)]);
  });

  it("keeps a small nudge of a shelf already dragged", async () => {
    const { places, shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    drag(40, 60);
    drag(41, 60);

    expect(places).toStrictEqual([
      rect(40, 60, 340, 620),
      rect(41, 60, 340, 620),
    ]);
  });

  it("does not take a late report of its own placing for a drag", async () => {
    const { places, shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    drag(1000, 60);
    shelf.hide();
    fake.workArea = { height: 875, width: 1200, x: 0, y: 25 };
    shelf.show(editor);
    // Electron says the window moved only after setBounds returned.
    fake.window?.emit("moved");

    expect(places).toStrictEqual([rect(1000, 60, 340, 620)]);
  });

  it("tells where the shelf was left after each drag, and lets go on snap back", async () => {
    const { places, shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    drag(40, 60);
    drag(80, 90);
    shelf.snapBack(editor);

    expect(places).toStrictEqual([
      rect(40, 60, 340, 620),
      rect(80, 90, 340, 620),
      null,
    ]);
  });

  it("opens where it was left when the app last ran", async () => {
    const { shelf } = await shelfOn(platform, rounding, rect(40, 60, 360, 500));

    expect(shelf.isHeld()).toBeTruthy();

    shelf.show(editor);

    expect(shelf.bounds()).toStrictEqual(rect(40, 60, 360, 500));
  });

  it("snaps back beside the window and docks again on the next show", async () => {
    const { held, shelf } = await shelfOn(platform, rounding);

    shelf.show(editor);
    const docked = shelf.bounds();
    drag(40, 60);
    shelf.snapBack(editor);

    expect(shelf.bounds()).toStrictEqual(docked);
    expect(shelf.isHeld()).toBeFalsy();

    shelf.hide();
    shelf.show(browser);

    expect(shelf.bounds()).not.toMatchObject({ x: 40, y: 60 });
    expect(held).toStrictEqual([true, false]);
  });
});

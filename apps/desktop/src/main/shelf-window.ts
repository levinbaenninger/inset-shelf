import {
  dockShelf,
  draggedFrom,
  keepInside,
  rect,
  SHELF_MIN_HEIGHT_DIP,
  SHELF_MIN_WIDTH_DIP,
  WINDOWS_FRAME_INSET_DIP,
} from "@shared/geometry";
import type { Rect } from "@shared/geometry";
import { app, BrowserWindow, screen } from "electron";
import type { Rectangle, WebContents } from "electron";

import { hideWindow } from "./hide-window";
import { keepOnTop } from "./keep-on-top";
import { harden, secureWebPreferences } from "./window-security";

const isMac = process.platform === "darwin";

/**
 * Windows rounds a window by 8 px at most. The shelf's window is
 * transparent there, so the page can draw a panel whose corners match the
 * fields inside it.
 */
const ownsCorners = isMac || process.platform === "win32";

export interface ShelfWindow {
  readonly webContents: WebContents;
  readonly load: () => Promise<void>;
  readonly isVisible: () => boolean;
  readonly isFocused: () => boolean;
  /** Where the shelf is on screen, or null while it is hidden. */
  readonly bounds: () => Rectangle | null;
  /**
   * Docks to the given window, or opens at the right, centred, without one.
   * Once the user has dragged the shelf, it opens where they left it instead.
   */
  readonly show: (target: Rect<"screen"> | null) => void;
  /** The user dragged the shelf, so it opens where they left it until Snap Back Beside Window. */
  readonly isHeld: () => boolean;
  /** Where the user left the shelf, after each drag or resize of it; null once it snaps back. */
  readonly onHeldChanged: (
    listener: (place: Rect<"screen"> | null) => void
  ) => void;
  /** Lets go of the place the user dragged the shelf to and, while it shows, docks it to `target` again. */
  readonly snapBack: (target: Rect<"screen"> | null) => void;
  /** Hides and hands focus back to the app that was in front. */
  readonly hide: () => void;
  readonly onShown: (listener: (bounds: Rectangle) => void) => void;
  readonly onHidden: (listener: () => void) => void;
  /** The shelf lost the keyboard, to another window or by hiding. */
  readonly onBlur: (listener: () => void) => void;
  /** Gives the shelf the keyboard: when another Inset window closes over it, or a screenshot is added to it. */
  readonly focus: () => void;
  /** The window a file dialog belongs to, so it opens above the shelf. */
  readonly dialogParent: BrowserWindow;
  /** While the quit prompt shows, the shelf floats above every Inset window. */
  readonly raiseForPrompt: (on: boolean) => void;
  readonly allowClose: () => void;
  /** On by default; the Window menu turns it off. */
  readonly setFloatOnTop: (on: boolean) => void;
}

export interface ShelfWindowOptions {
  readonly preload: string;
  readonly url: string;
  /** Where the user left the shelf when the app last ran: it opens there, not beside the window. */
  readonly heldPlace?: Rect<"screen"> | null;
}

const ignore = (): void => undefined;

const toRect = (bounds: Rectangle): Rect<"screen"> =>
  rect(bounds.x, bounds.y, bounds.width, bounds.height);

const placement = (target: Rect<"screen"> | null): Rectangle => {
  const display =
    target === null
      ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      : screen.getDisplayMatching(target);

  return dockShelf(
    target,
    toRect(display.workArea),
    process.platform === "win32" ? WINDOWS_FRAME_INSET_DIP : 0
  );
};

/**
 * A window beside the window in front. It stays above other windows,
 * on every Space, until it is hidden on purpose; macOS draws its translucent
 * sidebar material behind the content, and on Windows the page draws its own
 * rounded panel.
 */
export const createShelfWindow = (options: ShelfWindowOptions): ShelfWindow => {
  let closable = false;
  let floating = true;
  let onShown: (bounds: Rectangle) => void = ignore;
  let onHidden: () => void = ignore;
  let onHeldChanged: (place: Rect<"screen"> | null) => void = ignore;
  /** Where Inset last put the window; a move away from it is the user's drag. */
  let placed: Rect<"screen"> | null = null;
  /** Inset is moving the window itself. */
  let placing = false;
  /** Where and how large the user left the shelf; each show fits this, not a fitted copy, to the screens there are. */
  let heldRect: Rect<"screen"> | null = options.heldPlace ?? null;
  /** The user dragged the shelf: it opens where they left it, at the size they left it. */
  let held = heldRect !== null;

  const window = new BrowserWindow({
    backgroundColor: ownsCorners ? "#00000000" : undefined,
    frame: false,
    fullscreenable: false,
    hasShadow: true,
    maximizable: false,
    minHeight: SHELF_MIN_HEIGHT_DIP,
    minWidth: SHELF_MIN_WIDTH_DIP,
    minimizable: false,
    show: false,
    skipTaskbar: true,
    title: "Inset Shelf",
    transparent: ownsCorners,
    vibrancy: isMac ? "sidebar" : undefined,
    visualEffectState: isMac ? "active" : undefined,
    webPreferences: secureWebPreferences(options.preload),
    ...(options.heldPlace === undefined || options.heldPlace === null
      ? placement(null)
      : keepInside(
          options.heldPlace,
          toRect(screen.getDisplayMatching(options.heldPlace).workArea)
        )),
  });

  // "floating" sits above normal windows and below menus and the Dock.
  const raise = (): void => {
    window.setAlwaysOnTop(true, "floating");
  };

  raise();
  keepOnTop(window, { raise, wanted: () => floating });
  window.setVisibleOnAllWorkspaces(true, {
    skipTransformProcessType: true,
    visibleOnFullScreen: true,
  });
  harden(window.webContents, "shelf");

  const place = (bounds: Rectangle): void => {
    const now = window.getBounds();

    // Placing a window where it is already can still nudge it by a rounded pixel on Windows.
    if (
      bounds.x !== now.x ||
      bounds.y !== now.y ||
      bounds.width !== now.width ||
      bounds.height !== now.height
    ) {
      // Where macOS says it moved at once, the move is Inset's own.
      placing = true;
      window.setBounds(bounds);
      placing = false;
    }

    placed = toRect(window.getBounds());
  };

  const hold = (bounds: Rect<"screen">): void => {
    held = true;
    heldRect = bounds;
    placed = bounds;
    onHeldChanged(bounds);
  };

  const letGo = (): void => {
    heldRect = null;

    if (held) {
      held = false;
      onHeldChanged(null);
    }
  };

  // Inset's own placing moves the window too: only a move away from where it put it is a drag.
  window.on("moved", () => {
    if (placing || !window.isVisible() || placed === null) {
      return;
    }

    const now = toRect(window.getBounds());

    // Electron can report Inset's own placing after it returns: that lands where Inset put the window. Once held, every move away from there is the user's, however small.
    const moved = held
      ? now.x !== placed.x || now.y !== placed.y
      : draggedFrom(placed, now);

    if (moved) {
      hold(now);
    }
  });

  // A shelf left where the user dragged it keeps the size they give it too.
  window.on("resized", () => {
    if (!held || placing || !window.isVisible() || placed === null) {
      return;
    }

    const now = toRect(window.getBounds());

    if (now.width !== placed.width || now.height !== placed.height) {
      hold(now);
    }
  });

  /** Where the shelf left by the user shows again: there, whole on a screen that is still connected. */
  const heldPlace = (): Rectangle => {
    const bounds = heldRect ?? toRect(window.getBounds());

    return keepInside(
      bounds,
      toRect(screen.getDisplayMatching(bounds).workArea)
    );
  };

  const hide = (): void => {
    if (!window.isVisible()) {
      return;
    }

    hideWindow(window, { raise });

    if (isMac) {
      app.hide();
    }

    onHidden();
  };

  window.on("close", (event) => {
    if (!closable) {
      event.preventDefault();
      hide();
    }
  });

  window.webContents.on("render-process-gone", () => {
    if (!window.isDestroyed()) {
      window.reload();
    }
  });

  return {
    allowClose: () => {
      closable = true;
    },
    hide,
    dialogParent: window,
    focus: () => {
      // From another app's window in front, macOS brings Inset forward first.
      if (isMac) {
        app.focus({ steal: true });
      }

      window.focus();
    },
    bounds: () => (window.isVisible() ? window.getBounds() : null),
    isFocused: () => window.isVisible() && window.isFocused(),
    isVisible: () => !window.isDestroyed() && window.isVisible(),
    load: async () => {
      await window.loadURL(options.url);
    },
    onBlur: (listener) => {
      window.on("blur", listener);
    },
    onHidden: (listener) => {
      onHidden = listener;
    },
    onShown: (listener) => {
      onShown = listener;
    },
    setFloatOnTop: (on) => {
      floating = on;
      window.setAlwaysOnTop(on, "floating");
    },
    raiseForPrompt: (on) => {
      if (window.isDestroyed()) {
        return;
      }

      // One level above the drawing window, which floats one above the shelf.
      if (on) {
        window.setAlwaysOnTop(true, "floating", 2);
      } else {
        window.setAlwaysOnTop(floating, "floating");
      }
    },
    show: (target) => {
      if (window.isDestroyed()) {
        return;
      }

      place(held ? heldPlace() : placement(target));

      if (isMac) {
        app.show();
      }

      window.show();
      window.focus();
      onShown(window.getBounds());
    },
    isHeld: () => held,
    onHeldChanged: (listener) => {
      onHeldChanged = listener;
    },
    snapBack: (target) => {
      letGo();

      if (!window.isDestroyed() && window.isVisible()) {
        place(placement(target));
      }
    },
    webContents: window.webContents,
  };
};

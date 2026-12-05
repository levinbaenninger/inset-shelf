import {
  dockShelf,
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
  /** Minimized to the taskbar or the Dock. */
  readonly isMinimized: () => boolean;
  /** Un-minimizes the shelf where it was, without docking it again; reported as `restored`. */
  readonly restore: () => void;
  readonly isFocused: () => boolean;
  /** Where the shelf is on screen, or null while it is hidden or minimized. */
  readonly bounds: () => Rectangle | null;
  /** Docks to the given window, or opens at the right, centred, without one. */
  readonly show: (target: Rect<"screen"> | null) => void;
  /** Hides and hands focus back to the app that was in front. */
  readonly hide: () => void;
  /**
   * `opened`: a shortcut, the tray or a notice showed it, and the note field
   * may take the keyboard. `restored`: un-minimized from the taskbar or the
   * Dock, where the keyboard stays where it was.
   */
  readonly onShown: (
    listener: (bounds: Rectangle, how: ShownHow) => void
  ) => void;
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
  /** Off by default, so the shelf stacks like any window; the Window menu turns it on. */
  readonly setFloatOnTop: (on: boolean) => void;
}

export type ShownHow = "opened" | "restored";

export interface ShelfWindowOptions {
  readonly preload: string;
  readonly url: string;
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
 * A window beside the window in front. It stacks, switches, minimizes and
 * restores like any other window, with its own taskbar entry on Windows,
 * and stays above other windows only with Float on Top. It is on every
 * Space, so it opens beside the window in front; macOS draws its translucent
 * sidebar material behind the content, and on Windows the page draws its own
 * rounded panel.
 */
export const createShelfWindow = (options: ShelfWindowOptions): ShelfWindow => {
  let closable = false;
  let floating = false;
  // While the quit prompt shows, the shelf floats above the drawing window.
  let prompting = false;
  // show() restores a minimized shelf itself, and says it is shown once.
  let showing = false;
  let onShown: (bounds: Rectangle, how: ShownHow) => void = ignore;
  let onHidden: () => void = ignore;

  const window = new BrowserWindow({
    backgroundColor: ownsCorners ? "#00000000" : undefined,
    frame: false,
    fullscreenable: false,
    hasShadow: true,
    maximizable: false,
    minHeight: SHELF_MIN_HEIGHT_DIP,
    minWidth: SHELF_MIN_WIDTH_DIP,
    minimizable: true,
    show: false,
    skipTaskbar: false,
    title: "Inset Shelf",
    transparent: ownsCorners,
    vibrancy: isMac ? "sidebar" : undefined,
    visualEffectState: isMac ? "active" : undefined,
    webPreferences: secureWebPreferences(options.preload),
    ...placement(null),
  });

  // "floating" sits above normal windows and below menus and the Dock.
  const raise = (): void => {
    window.setAlwaysOnTop(true, "floating");
  };

  /** Puts the shelf at the level it should have now: the quit prompt's, Float on Top's, or normal. */
  const applyLevel = (): void => {
    if (prompting) {
      // One level above the drawing window, which floats one above the shelf.
      window.setAlwaysOnTop(true, "floating", 2);
    } else {
      window.setAlwaysOnTop(floating, "floating");
    }
  };

  keepOnTop(window, { raise, wanted: () => floating });
  window.setVisibleOnAllWorkspaces(true, {
    skipTransformProcessType: true,
    visibleOnFullScreen: true,
  });
  harden(window.webContents, "shelf");

  /** Hidden and minimized both count as closed: a shortcut or the tray opens it again. */
  const shown = (): boolean => window.isVisible() && !window.isMinimized();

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

  // Minimized from the taskbar, the Dock or Window › Minimize, the shelf is out of sight like a hidden one.
  window.on("minimize", () => {
    onHidden();
  });

  window.on("restore", () => {
    // macOS puts back the level the shelf had when it was minimized; Float on Top or the quit prompt may have changed it since.
    applyLevel();

    if (!showing && window.isVisible()) {
      onShown(window.getBounds(), "restored");
    }
  });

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
    bounds: () => (shown() ? window.getBounds() : null),
    isFocused: () => shown() && window.isFocused(),
    isVisible: () => !window.isDestroyed() && shown(),
    isMinimized: () => !window.isDestroyed() && window.isMinimized(),
    restore: () => {
      if (!window.isDestroyed() && window.isMinimized()) {
        window.restore();
      }
    },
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

      if (on) {
        raise();
      } else {
        window.setAlwaysOnTop(false);
      }
    },
    raiseForPrompt: (on) => {
      if (window.isDestroyed()) {
        return;
      }

      prompting = on;
      applyLevel();
    },
    show: (target) => {
      if (window.isDestroyed()) {
        return;
      }

      // A shortcut or the tray brings a minimized shelf back where it opens.
      if (window.isMinimized()) {
        showing = true;
        window.restore();
        showing = false;
      }

      window.setBounds(placement(target));

      if (isMac) {
        app.show();
      }

      window.show();
      window.focus();
      onShown(window.getBounds(), "opened");
    },
    webContents: window.webContents,
  };
};

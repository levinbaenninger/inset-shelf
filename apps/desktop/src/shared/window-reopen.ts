import type { WindowRef } from "./shelf";

/**
 * What reopening a linked window does when it is no longer open, as its
 * button says: its page, its file in Finder or Explorer, else its app. On
 * Windows the app's file is shown, never run, so a window with no path has
 * no action at all and its button is left out (null). A window that is
 * still open is brought to the front first, on Windows (reopenWindow in
 * src/main/index.ts).
 */
export const reopenLabel = (
  window: Pick<WindowRef, "appPath" | "document" | "url">,
  mac: boolean
): string | null => {
  if (window.url !== null) {
    return "Open page";
  }

  if (window.document !== null) {
    return mac ? "Show in Finder" : "Show in Explorer";
  }

  if (mac) {
    return "Bring app forward";
  }

  return window.appPath === null ? null : "Show in Explorer";
};

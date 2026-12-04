import { describe, expect, it } from "vite-plus/test";

import { reopenLabel } from "./window-reopen";

const none = { appPath: null, document: null, url: null };

describe(reopenLabel, () => {
  it("opens a page before showing a file", () => {
    expect(
      reopenLabel(
        { ...none, document: "C:\\notes.txt", url: "https://example.com/" },
        false
      )
    ).toBe("Open page");
  });

  it("shows a file in the system's file manager", () => {
    expect(reopenLabel({ ...none, document: "/a/b.txt" }, true)).toBe(
      "Show in Finder"
    );
    expect(reopenLabel({ ...none, document: "C:\\b.txt" }, false)).toBe(
      "Show in Explorer"
    );
  });

  it("shows the app's file on Windows", () => {
    expect(reopenLabel({ ...none, appPath: "C:\\Apps\\Code.exe" }, false)).toBe(
      "Show in Explorer"
    );
  });

  it("offers nothing on Windows where nothing could be done", () => {
    expect(reopenLabel(none, false)).toBeNull();
  });

  it("brings the app forward on macOS", () => {
    expect(reopenLabel(none, true)).toBe("Bring app forward");
  });
});

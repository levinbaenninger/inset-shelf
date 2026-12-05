import { describe, expect, it } from "vite-plus/test";

import { pinKey, textSizeKey, viewKey } from "./drawing-keys";
import type { DrawingKeyPress } from "./drawing-keys";
import { resolveShortcuts } from "./keybindings";
import { DRAWING_TOOL_KEYS, shortcutSheet } from "./shortcuts";

const toolKeys = Object.values(DRAWING_TOOL_KEYS);

describe("drawing tool keys", () => {
  it("gives every tool its own letter and leaves the digits to the pins", () => {
    expect([
      new Set(toolKeys).size === toolKeys.length,
      toolKeys.filter((key) => /^[0-9]$/u.test(key)),
    ]).toStrictEqual([true, []]);
  });

  it("lists every tool's letter on the Keyboard Shortcuts sheet", () => {
    const listed = new Set(
      shortcutSheet(true, resolveShortcuts({}, true))
        .flatMap((group) => group.rows)
        .flatMap((row) => row.keys)
    );

    expect(toolKeys.filter((key) => !listed.has(key))).toStrictEqual([]);
  });
});

const press = (
  key: string,
  code: string,
  modifiers: Partial<DrawingKeyPress> = {}
): DrawingKeyPress => ({
  altKey: false,
  code,
  ctrlKey: false,
  key,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
});

describe(viewKey, () => {
  it("zooms with ⌘ and the character typed, on a US and a Swiss German layout", () => {
    const meta = { metaKey: true };
    const shifted = { metaKey: true, shiftKey: true };

    expect([
      viewKey(press("=", "Equal", meta), true),
      viewKey(press("+", "Equal", shifted), true),
      // Swiss German: + is ⇧1 and = is ⇧0.
      viewKey(press("+", "Digit1", shifted), true),
      viewKey(press("=", "Digit0", shifted), true),
      viewKey(press("-", "Minus", meta), true),
      viewKey(press("0", "Digit0", meta), true),
    ]).toStrictEqual([
      "zoomIn",
      "zoomIn",
      "zoomIn",
      "zoomIn",
      "zoomOut",
      "resetZoom",
    ]);
  });

  it("uses Ctrl on Windows, and leaves ⌘ there and Ctrl on a Mac alone", () => {
    expect([
      viewKey(press("=", "Equal", { ctrlKey: true }), false),
      viewKey(press("=", "Equal", { metaKey: true }), false),
      viewKey(press("=", "Equal", { ctrlKey: true }), true),
    ]).toStrictEqual(["zoomIn", null, null]);
  });

  it("fits everything on ⇧1 by the key's place, whatever it types", () => {
    const shift = { shiftKey: true };

    expect([
      viewKey(press("!", "Digit1", shift), true),
      viewKey(press("+", "Digit1", shift), true),
      viewKey(press("1", "Digit1", shift), false),
      viewKey(press("1", "Digit1"), true),
    ]).toStrictEqual(["zoomToFit", "zoomToFit", "zoomToFit", null]);
  });
});

describe(pinKey, () => {
  it("selects pins 1–9 by the digit typed, never on ⇧1, and with Shift where digits need it (AZERTY)", () => {
    const shift = { shiftKey: true };

    expect([
      pinKey(press("1", "Digit1"), true),
      pinKey(press("9", "Digit9"), true),
      pinKey(press("1", "Digit1", shift), true),
      pinKey(press("2", "Digit2", shift), false),
      pinKey(press("2", "Digit2", { metaKey: true }), true),
      pinKey(press("0", "Digit0"), true),
    ]).toStrictEqual([0, 8, null, 1, null, null]);
  });
});

describe(textSizeKey, () => {
  const mac = { metaKey: true, shiftKey: true };

  it("grows text on ⌘⇧> and shrinks it on ⌘⇧<, also as the . and , a Mac reports with ⌘", () => {
    expect([
      textSizeKey(press(">", "Period", mac), true),
      textSizeKey(press("<", "Comma", mac), true),
      textSizeKey(press(".", "Period", mac), true),
      textSizeKey(press(",", "Comma", mac), true),
    ]).toStrictEqual(["grow", "shrink", "grow", "shrink"]);
  });

  it("goes by the US keys' places where the layout types something else there (Swiss German)", () => {
    expect([
      textSizeKey(press(":", "Period", mac), true),
      textSizeKey(press(";", "Comma", mac), true),
      // Swiss German types > with Shift on the key beside the left Shift.
      textSizeKey(press(">", "IntlBackslash", mac), true),
    ]).toStrictEqual(["grow", "shrink", "grow"]);
  });

  it("still shrinks on AZERTY, which types . with Shift on the US , key and / on its . key", () => {
    expect([
      textSizeKey(press(".", "Comma", mac), true),
      textSizeKey(press("/", "Period", mac), true),
    ]).toStrictEqual(["shrink", "grow"]);
  });

  it("leaves a letter on the US keys' places alone (Dvorak types V and W there)", () => {
    expect([
      textSizeKey(press("V", "Period", mac), true),
      textSizeKey(press("W", "Comma", mac), true),
      textSizeKey(press("v", "Period", mac), true),
      textSizeKey(
        press("V", "Period", { ctrlKey: true, shiftKey: true }),
        false
      ),
    ]).toStrictEqual([null, null, null, null]);
  });

  it("uses Ctrl+Shift on Windows, and needs Shift, so ⌘, stays Settings", () => {
    expect([
      textSizeKey(
        press(">", "Period", { ctrlKey: true, shiftKey: true }),
        false
      ),
      textSizeKey(press(">", "Period", mac), false),
      textSizeKey(
        press(">", "Period", { ctrlKey: true, shiftKey: true }),
        true
      ),
      textSizeKey(press(",", "Comma", { metaKey: true }), true),
      textSizeKey(press(">", "Period", { ...mac, altKey: true }), true),
      textSizeKey(press(">", "Period", { shiftKey: true }), true),
    ]).toStrictEqual(["grow", null, null, null, null, null]);
  });

  it("is never a view or pin key", () => {
    const presses = [
      press(">", "Period", mac),
      press("<", "Comma", mac),
      press(":", "Period", mac),
    ];

    expect(
      presses.flatMap((key) => [viewKey(key, true), pinKey(key, true)])
    ).toStrictEqual([null, null, null, null, null, null]);
  });
});

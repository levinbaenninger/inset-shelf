/** The drawing window's view keys, as Excalidraw has them, read from a key press on any keyboard layout. */

export interface DrawingKeyPress {
  readonly key: string;
  readonly code: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

export type ViewKey = "zoomIn" | "zoomOut" | "resetZoom" | "zoomToFit";

/**
 * ⌘+ (or ⌘=) zooms in, ⌘- out, ⌘0 back to 100%, Ctrl on Windows; ⇧1 fits
 * everything drawn. The zoom keys go by the character typed, Shift or not,
 * since Swiss German types + with ⇧1 and = with ⇧0; ⇧1 goes by the key's
 * place, so it is the same key on every layout and never one of them.
 */
export const viewKey = (
  press: DrawingKeyPress,
  mac: boolean
): ViewKey | null => {
  const command = mac ? press.metaKey : press.ctrlKey;
  const other = mac ? press.ctrlKey : press.metaKey;

  if (press.altKey || other) {
    return null;
  }

  if (command) {
    if (press.key === "+" || press.key === "=") {
      return "zoomIn";
    }

    if (press.key === "-") {
      return "zoomOut";
    }

    return press.key === "0" ? "resetZoom" : null;
  }

  return press.shiftKey && press.code === "Digit1" ? "zoomToFit" : null;
};

export type TextSizeKey = "grow" | "shrink";

/**
 * ⌘⇧> grows the selected text and ⌘⇧< shrinks it, Ctrl+Shift elsewhere, as
 * in Excalidraw. Where a layout types neither, the US keyboard's . and ,
 * keys count by their place, and last the . and , a Mac may report with ⌘
 * held. The place comes before those, so AZERTY, which types . with Shift
 * on the US , key, still shrinks there. A letter there is never one: Dvorak
 * types V and W on those keys.
 */
export const textSizeKey = (
  press: DrawingKeyPress,
  mac: boolean
): TextSizeKey | null => {
  const command = mac ? press.metaKey : press.ctrlKey;
  const other = mac ? press.ctrlKey : press.metaKey;

  if (!command || !press.shiftKey || press.altKey || other) {
    return null;
  }

  const byPlace = !/^\p{L}$/u.test(press.key);

  if (press.key === ">" || (byPlace && press.code === "Period")) {
    return "grow";
  }

  if (press.key === "<" || (byPlace && press.code === "Comma")) {
    return "shrink";
  }

  if (press.key === ".") {
    return "grow";
  }

  return press.key === "," ? "shrink" : null;
};

/**
 * 1–9 selects that pin, by its place among the pins. ⇧1 is never one: it
 * fits the view, also where 1 is typed with Shift (AZERTY), whose other
 * digits still pick pins.
 */
export const pinKey = (press: DrawingKeyPress, mac: boolean): number | null =>
  !press.altKey &&
  !press.ctrlKey &&
  !press.metaKey &&
  viewKey(press, mac) === null &&
  /^[1-9]$/u.test(press.key)
    ? Number(press.key) - 1
    : null;

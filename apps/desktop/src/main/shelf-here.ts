import type { ShelfHere } from "@shared/contracts";
import type { Rect } from "@shared/geometry";
import {
  hereOf,
  hereWith,
  holdsPagesFrom,
  openingAt,
  openingOf,
  typedNote,
} from "@shared/recall";
import type { Opening } from "@shared/recall";
import type { ItemContext, MainOp, ShelfDoc, ShelfOp } from "@shared/shelf";

import { createFrontWatch } from "./front-watch";
import type { FrontWatchDeps } from "./front-watch";

/**
 * Open decision 3: the shelf shows a "from here" chip whenever it opens
 * beside a window open items came from. False keeps the filter for the
 * recall pill's click only.
 */
const HERE_CHIP = true;

/**
 * Recall in main: the window the shelf shows beside and the open items from
 * it, sent with the shelf's view. Not shelf data. The shelf stays up when
 * another window takes the focus, so while it shows, the window in front is
 * read after each switch the key hook sees, and here follows it.
 */
export const createShelfHere = (deps: {
  readonly doc: () => ShelfDoc;
  /** Reads the window in front; null when it is Inset's own or none. */
  readonly probe: FrontWatchDeps["probe"];
  readonly setTimer: FrontWatchDeps["setTimer"];
  readonly idleSeconds: () => number;
  /** The shelf shows, so the window in front is the one it floats over. */
  readonly visible: () => boolean;
  /** What is from here changed while the shelf shows. */
  readonly changed: () => void;
  /** Where the window in front is, read while the shelf shows, after each switch and on the slow poll: Snap Back Beside Window docks beside it. */
  readonly arrived?: (bounds: Rect<"screen">) => void;
}) => {
  let opening: Opening | null = null;
  let seq = 0;

  const open = (
    context: ItemContext | null,
    here: Omit<ShelfHere, "seq"> | null
  ): void => {
    seq += 1;
    opening =
      context === null || here === null
        ? null
        : openingOf(deps.doc(), context, { ...here, seq });
  };

  const beside = (context: ItemContext | null): void => {
    const found = HERE_CHIP ? hereOf(deps.doc(), context) : null;

    open(context, found === null ? null : { ...found, filter: false });
  };

  const watch = createFrontWatch({
    allowed: deps.visible,
    idleSeconds: deps.idleSeconds,
    onArrived: ({ source }) => {
      const before = opening;

      // Still the window the opening names: it keeps its chip, and a note typed under it.
      opening = before === null ? null : openingAt(before, deps.doc(), source);

      if (opening === null) {
        beside(source);
      }

      if (opening !== before) {
        deps.changed();
      }
    },
    // A window that moved or changed size keeps its title: each read says where it is now.
    onSeen: ({ bounds }) => {
      if (bounds !== null) {
        deps.arrived?.(bounds);
      }
    },
    probe: deps.probe,
    setTimer: deps.setTimer,
    wantsAddress: (app) => holdsPagesFrom(deps.doc(), app),
  });

  /** Each showing compares against the window it opened beside, not one read before it. */
  const watchFromNow = (): void => {
    watch.stop();
    watch.start();
  };

  return {
    activity: watch.activity,
    /**
     * The shelf lost the keyboard to another window, which is read now: back
     * in the shelf before the watch settles, only Inset would be seen in front.
     */
    left: watch.look,
    /** The shelf opens beside `context`, or beside no window when it is null. */
    opened: (context: ItemContext | null): void => {
      beside(context);
      watchFromNow();
    },
    /** The recall pill shown for `context` opens the shelf filtered to its items. */
    recalled: (
      context: ItemContext | null,
      found: { readonly ids: ShelfHere["ids"]; readonly label: string }
    ): void => {
      open(context, { ...found, filter: true });
      watchFromNow();
    },
    /** What the shelf is told is from here. */
    here: (): ShelfHere | null =>
      opening === null ? null : hereWith(opening, deps.doc()),
    /** The source a note typed under the chip shown for `here` goes with; null once that chip is gone. */
    contextFor: (here: number | undefined): ItemContext | null =>
      opening !== null && here === opening.here.seq ? opening.context : null,
    /** A composer request as main carries it out under this opening. */
    typed: (
      op: Extract<ShelfOp, { readonly type: "compose" }>
    ): ShelfOp | MainOp => typedNote(op, opening),
  };
};

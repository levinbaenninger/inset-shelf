import { cn } from "@inset/ui/lib/utils";
import type {
  DrawingImage,
  DrawingOnShelf,
  DrawingOpened,
  DrawingView,
} from "@shared/contracts";
import { drawingTitle } from "@shared/drawing-scene";
import type { Pin } from "@shared/shelf";
import { keyText } from "@shared/shortcut";
import type { TutorialAction, TutorialView } from "@shared/tutorial";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SetStateAction } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { onMenusOpen } from "@/lib/menu-keys";
import { drawingBridge } from "@/shared/bridge";
import { Clamp } from "@/shared/clamp";
import { useLocalKeys } from "@/shared/keys";
import { isMac } from "@/shared/platform";
import { useExpiringState } from "@/shared/use-expiring-state";
import { usePushedView } from "@/shared/use-pushed-view";
import { WindowHeader, WindowTitle } from "@/shared/window-header";
import { PageHints } from "@/tutorial/hint-layer";

import {
  fitTo,
  HOME,
  rebase,
  resetZoom,
  viewOf,
  ZOOM_STEP,
  zoomAt,
} from "./camera";
import type { Camera, Layout } from "./camera";
import { Page } from "./page";
import type { PageImage } from "./page";
import { nudgeStep, pinIndexOf, pinMarkIndex, pinsOf } from "./pins";
import { exportAnnotated, exportPng, measureText } from "./render";
import { fromScene, toScene } from "./scene-marks";
import {
  draftEdit,
  duplicateMarks,
  gestureMarks,
  gestureSelection,
  moveMarks,
  NOTHING,
  onlySelected,
  releaseGesture,
  removeMarks,
  restyle,
  shownStyle,
  steppedTextSize,
  stepTextSize,
  withDraft,
  withText,
} from "./selection";
import type { Gesture, Selection, Style, TextDraft } from "./selection";
import {
  amend,
  canRedo,
  canUndo,
  clearMarks,
  commit,
  EXPORT_SCALE,
  isOnImage,
  PLAIN_VIEW,
  redo,
  boxUnion,
  sketchBounds,
  TEXT_SIZE,
  toDrawing,
  undo,
} from "./sketch";
import type {
  Ink,
  History,
  Mark,
  PinMark,
  Point,
  Size,
  Stroke,
  Tool,
} from "./sketch";
import { KEEPS_SELECTION, OVERLAY, Toolbar, ZoomControl } from "./toolbar";
import { useDark, useDrawingKeys } from "./use-drawing-keys";

const api = drawingBridge();

onMenusOpen((open) => {
  api.menuOpen(open);
});

const tutorialSource = {
  load: async () => await api.getTutorial(),
  subscribe: (listener: (view: TutorialView) => void) =>
    api.on("tutorial", listener),
};

const actTutorial = (action: TutorialAction): void => {
  api.tutorial(action);
};

const load = async (): Promise<DrawingView> => await api.getView();

const subscribe = (listener: (view: DrawingView | null) => void) =>
  api.on("view", listener);

/** The pins, in the saved image's pixels, labels kept. */
const pinsInPixels = (
  marks: readonly Mark[],
  toPixels: (point: Point) => Point
): Pin[] =>
  pinsOf(marks).map((pin) => {
    const at = toPixels(pin.at);

    const point = {
      x: Math.max(0, Math.round(at.x)),
      y: Math.max(0, Math.round(at.y)),
    };

    return pin.label === undefined ? point : { ...point, label: pin.label };
  });

type DrawnMark = Exclude<Mark, PinMark>;

const isDrawn = (mark: Mark): mark is DrawnMark => mark.kind !== "pin";

interface Saved {
  readonly png: Uint8Array<ArrayBuffer> | null;
  /** The marks drawn into `png`, in its DIP, kept beside it to edit again. */
  readonly marks: readonly DrawnMark[];
  readonly pins: Pin[];
}

/**
 * What a save sends: on an image, the marks drawn into it (none when only
 * the pins changed) and the pins in its pixels; on a blank page, the
 * drawing trimmed to everything on it and the pins in that picture.
 */
const exportMarks = async (
  marks: readonly Mark[],
  image: DrawingImage | null,
  dark: boolean
): Promise<Saved | null> => {
  if (image === null) {
    // The marks come with the picture as it draws them, its corner their origin, measured once the font has loaded: kept, they and the pins open again as the picture has them.
    const exported = await exportPng(marks, dark);

    if (exported === null) {
      return null;
    }

    const placed = exported.marks;

    return {
      marks: placed.filter(isDrawn),
      pins: pinsInPixels(placed, (point) => ({
        x: point.x * EXPORT_SCALE,
        y: point.y * EXPORT_SCALE,
      })),
      png: exported.png,
    };
  }

  const strokes = marks.filter(isDrawn);

  const pins = pinsInPixels(marks, (point) => ({
    x: Math.min(point.x * image.pixelsPerDip, image.widthPx - 1),
    y: Math.min(point.y * image.pixelsPerDip, image.heightPx - 1),
  }));

  if (strokes.length === 0) {
    return { marks: [], pins, png: null };
  }

  const png = await api.getImage();

  if (png === null) {
    throw new Error("The image is no longer on the shelf.");
  }

  return {
    marks: strokes,
    pins,
    png: await exportAnnotated(strokes, {
      heightPx: image.heightPx,
      pixelsPerDip: image.pixelsPerDip,
      png: new Uint8Array(png),
      widthPx: image.widthPx,
    }),
  };
};

/** Resolves to a problem to show, or null once main has the drawing. */
const saveDrawing = async (
  copy: boolean,
  forQuit: boolean,
  marks: readonly Mark[],
  image: DrawingImage | null,
  dark: boolean
): Promise<string | null> => {
  try {
    const saved = await exportMarks(marks, image, dark);

    // Only a drawing opened again can be left with nothing on it: the shelf keeps it as it was.
    if (saved === null) {
      return "There is nothing to save.";
    }

    const result = await api.save({
      copy,
      forQuit,
      marks: saved.marks.map(toScene),
      pins: saved.pins,
      png: saved.png,
    });

    return result.ok ? null : result.message;
  } catch {
    return "The drawing could not be saved.";
  }
};

/** The image under the marks; its pins are drawn by the page, where they can be moved. */
const ImageUnderlay = ({ image }: { readonly image: DrawingImage }) => (
  <div className="relative size-full">
    <img
      alt=""
      className="block size-full select-none"
      draggable={false}
      src={image.url}
    />
    <div className="ring-foreground/15 pointer-events-none absolute inset-0 ring-1" />
  </div>
);

const pageImage = (image: DrawingImage | null): PageImage | null =>
  image === null
    ? null
    : {
        height: image.heightPx / image.pixelsPerDip,
        underlay: <ImageUnderlay image={image} />,
        width: image.widthPx / image.pixelsPerDip,
      };

/** Something to save: the marks (words still being typed among them) differ from those the page opened with. */
const hasChanges = (
  marks: readonly Mark[],
  initial: readonly Mark[]
): boolean =>
  marks !== initial && JSON.stringify(marks) !== JSON.stringify(initial);

/** Pins from details start with the Pin tool, marks kept from a save with Select, so they read as editable; else the pen. */
const firstTool = (opened: DrawingOpened): Tool => {
  if (opened.pinMode) {
    return "pin";
  }

  return opened.marks.some(isDrawn) ? "select" : "pen";
};

/** How far from the window's edges ⇧1 keeps what it fits, clear of the toolbar. */
const FIT_PADDING = 64;

/** The narrowest page with room for the zoom buttons at the bottom left, beside the centred toolbar at its widest (725 px: three saved colours, and both the stroke and the text size buttons). */
const ZOOM_BESIDE_TOOLBAR_MIN = 1040;

/** How long the page says why New Drawing or Annotate brought it forward instead. */
const REFUSED_MS = 4000;

/** What the page announces over everything else: why it is locked during a quit, or why another drawing didn't open. */
const pageNotice = (quitting: boolean, refused: boolean): string | null => {
  if (quitting) {
    return "Locked while Inset asks about quitting";
  }

  return refused ? "Save or discard this drawing to open another" : null;
};

const pinHint = (selectedPin: number | null, pinCount: number): string =>
  selectedPin === null
    ? `Click to place pin ${pinCount + 1}`
    : `Pin ${selectedPin + 1}: drag or use the arrow keys to move, ${keyText("Backspace", isMac)} removes it`;

/** The pill over the page: the page's notice, otherwise the Pin tool's hint; it wraps rather than run under the zoom buttons beside it. */
const PagePill = ({
  hint,
  notice,
}: {
  readonly hint: string | null;
  readonly notice: string | null;
}) => {
  const text = notice ?? hint;

  return text === null ? null : (
    <p
      className="bg-foreground/85 text-background col-start-2 rounded-full px-3 py-1 text-center text-xs text-balance shadow-sm"
      role={notice === null ? undefined : "status"}
    >
      {text}
    </p>
  );
};

/** What closing a new drawing keeps, from what the shelf holds of it. */
const BLANK_CLOSING: Readonly<Record<DrawingOnShelf, string>> = {
  asIs: "It is already on the shelf.",
  earlier: "The shelf keeps it without your latest changes.",
  none: "It is not on the shelf yet.",
};

/** What the close confirm says closing keeps or loses. */
const closingText = (
  image: DrawingImage | null,
  onShelf: DrawingOnShelf
): string => {
  if (image === null) {
    return BLANK_CLOSING[onShelf];
  }

  return onShelf === "asIs"
    ? "The image on the shelf already has these marks."
    : "The image on the shelf stays as it was.";
};

/** One drawing, on a blank page or over an image; the app remounts it for every opening. */
const Editor = ({
  opened,
  quitting,
}: {
  readonly opened: DrawingOpened;
  /** A quit is under way: the marks wait, untouched, until it is answered. */
  readonly quitting: boolean;
}) => {
  const { image } = opened;
  const initial = useMemo(() => opened.marks.map(fromScene), [opened.marks]);

  const [history, setHistory] = useState<History>(() => ({
    future: [],
    past: [],
    present: initial,
  }));

  const [tool, setTool] = useState<Tool>(() => firstTool(opened));

  const [lastTool, setLastTool] = useState<Tool>("pen");
  // What Select or the pin keys picked, pins included, by place among the marks.
  const [selection, setSelection] = useState<Selection>(NOTHING);
  const pointerRef = useRef<Point | null>(null);
  // The page, image and pins: a selection brings focus here, so its keys reach it.
  const pageRef = useRef<HTMLElement>(null);
  // The page and its toolbar: focus may move between them and keep the selection, so the toolbar restyles it from the keyboard too.
  const areaRef = useRef<HTMLDivElement>(null);

  // The step a held arrow or size key last made, the key and what it changed, so its repeats change the same selection within that step.
  const heldStep = useRef<{
    readonly history: History;
    readonly key: string;
    readonly selection: Selection;
  } | null>(null);

  // Removing a focused field can also blur it; its words must only be added once.
  const textOpen = useRef(false);

  /** Picks marks; a selection takes focus to the page, so its keys reach it. The same marks picked again keep the selection as it was, so a key held under it still changes the same step. */
  const select = (next: Selection): void => {
    setSelection((now) =>
      now.size === next.size && [...next].every((index) => now.has(index))
        ? now
        : next
    );

    if (next.size > 0) {
      pageRef.current?.focus({ preventScroll: true });
    }
  };

  // The custom colour picker, or a saved colour's menu, has focus while it is open; the selection it colours stays.
  const overlayOpen = useRef(false);

  // Focus leaving the page, its toolbar and its pickers, or the window, lets go of the selection, so digits and ⌫ typed elsewhere never touch it.
  useEffect(() => {
    const area = areaRef.current;

    const letGo = (): void => {
      if (!overlayOpen.current) {
        setSelection(NOTHING);
      }
    };

    // The stroke and text size pickers float outside the area, and the selection they restyle stays.
    const keeps = (node: EventTarget | null): boolean =>
      node instanceof Element &&
      (area?.contains(node) === true || node.closest(KEEPS_SELECTION) !== null);

    // A control a lock disables under focus sends it nowhere, which is no leaving.
    const disabled = (node: EventTarget | null): boolean =>
      node instanceof Element && node.matches(":disabled");

    const onFocusOut = (event: FocusEvent): void => {
      const to = event.relatedTarget;

      if (
        keeps(event.target) &&
        !keeps(to) &&
        !(to === null && disabled(event.target))
      ) {
        letGo();
      }
    };

    window.addEventListener("blur", letGo);
    document.addEventListener("focusout", onFocusOut);

    return () => {
      window.removeEventListener("blur", letGo);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, [areaRef]);
  // Marks on a picture stand out in red; a blank page starts in ink.
  const [color, setColor] = useState<Ink>(image === null ? "ink" : "red");
  const [stroke, setStroke] = useState<Stroke>("bold");
  const [size, setSize] = useState<Size>("m");

  // The page's size and base view (the image's fit, or 100%), as the page last measured them.
  const [layout, setLayout] = useState<Layout>(() => ({
    base: PLAIN_VIEW,
    height: window.innerHeight,
    width: window.innerWidth,
  }));

  // Where the window looks at the drawing: panned and zoomed over the base view, never saved or undone.
  const [camera, setCamera] = useState<Camera>(HOME);
  // Space held: a drag pans.
  const [hand, setHand] = useState(false);
  // Screen pixels per drawing unit at the base view: restyled marks get the size new ones would, however far it is zoomed.
  const { scale } = layout.base;
  const view = viewOf(layout.base, camera);
  const middle = { x: layout.width / 2, y: layout.height / 2 };
  const zoomBesideToolbar = layout.width >= ZOOM_BESIDE_TOOLBAR_MIN;
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [closing, setClosing] = useState<DrawingOnShelf>("none");
  // Each time New Drawing or Annotate brought this drawing forward instead: the pill says why for a while.
  const [refused, setRefused] = useExpiringState<number>(REFUSED_MS);
  // Words in the open text field, not yet a mark in the history.
  const [text, setText] = useState<TextDraft | null>(null);
  // A stroke being drawn or a selection being moved, resized or picked, not yet a step in the history.
  const [gesture, setGesture] = useState<Gesture | null>(null);
  // On an image the marks keep the colours they are saved in, whatever the theme.
  const dark = useDark() && image === null;
  const marks = history.present;
  const pins = pinsOf(marks);

  const bounds =
    image === null
      ? undefined
      : {
          height: image.heightPx / image.pixelsPerDip,
          width: image.widthPx / image.pixelsPerDip,
        };

  // The marks and the selection as the gesture shows them; a gesture that shows counts and is saved before it is let go (red-team round 8).
  const shown = gestureMarks(marks, selection, gesture, measureText, bounds);

  const shownSelection = gestureSelection(
    marks,
    selection,
    gesture,
    measureText
  );

  const moving = shown !== marks;
  // Kept between renders, so the page reports a change of the words, not every render while they are open.
  const typed = useMemo(() => withDraft(marks, text), [marks, text]);
  const changed = useMemo(() => hasChanges(typed, initial), [typed, initial]);
  const dirty = changed || moving;
  // What a save sends: the marks, the words still being typed and a gesture still under way.
  const toSave = withDraft(shown, text);
  // While its save, a quit or the Discard confirm is under way nothing changes the marks, so none is made that main would not get or that the prompt doesn't show (Round 8).
  const locked = saving || quitting || confirming;

  /** One step of the history, when the marks changed. */
  const change = (next: readonly Mark[]): void => {
    if (next !== marks) {
      setHistory(commit(history, next));
    }
  };

  /**
   * A held key's change: its repeats amend the step its first press made,
   * so one Undo takes the whole hold back. Another key, or another
   * selection under it, starts a new step.
   */
  const changeHeld = (
    next: readonly Mark[],
    key: string,
    held: boolean
  ): void => {
    if (next === marks) {
      return;
    }

    const step = heldStep.current;

    const after =
      held &&
      step?.history === history &&
      step.key === key &&
      step.selection === selection
        ? amend(history, next)
        : commit(history, next);

    heldStep.current = { history: after, key, selection };
    setHistory(after);
  };

  // A lock ends a gesture where it is, as letting go would: the marks then stay as they are until it lifts.
  if (locked && gesture !== null) {
    setGesture(null);
    change(shown);
  }

  /** P toggles the Pin tool; any other key picks its tool. Only Select and Pin keep what is selected. */
  /**
   * A toolbar button clicked with the pointer gives focus back to the page,
   * so Space pans rather than pressing it again. A key's click has no
   * detail: a button reached with Tab keeps focus. Swatches never take
   * focus, so open words keep theirs. It runs before the click does, so a
   * picker the click opens never sees focus leave it.
   */
  useEffect(() => {
    const giveKeysBack = (event: globalThis.MouseEvent): void => {
      const focused = document.activeElement;

      if (
        event.detail > 0 &&
        focused instanceof HTMLButtonElement &&
        focused.closest('[role="toolbar"]') !== null
      ) {
        pageRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener("click", giveKeysBack, true);

    return () => {
      document.removeEventListener("click", giveKeysBack, true);
    };
  }, [pageRef]);

  const pickTool = (next: Tool): void => {
    const picked = next === "pin" && tool === "pin" ? lastTool : next;

    if (picked === "pin") {
      setLastTool(tool);
    }

    setTool(picked);

    if (picked !== "select" && picked !== "pin") {
      setSelection(NOTHING);
    }
  };

  // Takes the marks to save, so ⌘↩ in the text field can include the text it just added.
  const save = async (
    copy: boolean,
    list: readonly Mark[],
    forQuit = false
  ): Promise<void> => {
    if (saving || !hasChanges(list, initial)) {
      return;
    }

    setSaving(true);
    setProblem(null);
    setProblem(await saveDrawing(copy, forQuit, list, image, dark));
    setSaving(false);
  };

  // The layout the camera was last placed over, so a new fit keeps the zoomed view where it was.
  const placedOver = useRef(layout);

  const onLayout = useCallback(
    (next: Layout) => {
      const before = placedOver.current;

      placedOver.current = next;
      setLayout(next);
      setCamera((now) => rebase(now, before, next));
    },
    [setCamera]
  );

  /**
   * Moves the view, unless a gesture is held: the gesture maps the pointer
   * through the view, so moved under it, what it holds would jump. Drag-pan
   * is no gesture: it moves by the pointer's own steps, so it still pans.
   */
  const steer = (update: SetStateAction<Camera>): void => {
    if (gesture === null) {
      setCamera(update);
    }
  };

  const zoomBy = (factor: number): void => {
    steer((now) => zoomAt(layout.base, now, middle, factor));
  };

  /** ⇧1: everything drawn, and the image, in the middle of the window; 100% when there is nothing. */
  const zoomToFit = (): void => {
    const drawn = sketchBounds(marks, measureText);

    const content =
      bounds === undefined ? drawn : boxUnion(drawn, { ...bounds, x: 0, y: 0 });

    steer(
      content === null ? HOME : fitTo(layout.base, content, layout, FIT_PADDING)
    );
  };

  const addPin = (at: Point): void => {
    change([...marks, { at, kind: "pin" }]);
    select(new Set([marks.length]));
  };

  /**
   * Letting go of `last`, the gesture as the page last had it: it becomes
   * one step, and a shape just drawn is selected with Select picked, as in
   * Excalidraw. A gesture a lock already ended is over.
   */
  const release = (last: Gesture): void => {
    if (gesture === null || locked) {
      return;
    }

    const result = releaseGesture(marks, selection, last, measureText, bounds);

    setGesture(null);
    change(result.marks);
    select(result.selection);

    if (
      last.kind === "draw" &&
      last.mark.kind !== "pen" &&
      result.marks !== marks
    ) {
      setTool("select");
    }
  };

  const openText = (draft: TextDraft): void => {
    textOpen.current = true;
    setSelection(NOTHING);
    setText(draft);
  };

  /**
   * Closes the text field: kept, the words become one step and are
   * selected, with Select picked; dropped, an edited text stays as it was.
   * The page takes focus back, unless focus left for something else.
   */
  const closeText = (keep: boolean, blurred = false): History => {
    if (text === null || !textOpen.current) {
      return history;
    }

    textOpen.current = false;
    setText(null);

    if (tool === "text") {
      setTool("select");
    }

    const edit = draftEdit(text);
    const next = keep ? withText(marks, edit) : marks;
    const after = next === marks ? history : commit(history, next);
    let { index } = edit;

    if (keep && edit.mark === null) {
      index = null;
    } else if (keep && edit.index === null) {
      index = next.length - 1;
    }

    setHistory(after);

    if (blurred) {
      return after;
    }

    if (index === null) {
      pageRef.current?.focus({ preventScroll: true });
    } else {
      select(new Set([index]));
    }

    return after;
  };

  /** An ink, stroke or text size picked: the words being typed or the selection take it, and so does the next mark of its kind. Nothing while the marks are locked. */
  const applyStyle = (style: Style): void => {
    if (locked) {
      return;
    }

    if (style.color !== undefined) {
      setColor(style.color);
    }

    if (style.stroke !== undefined) {
      setStroke(style.stroke);
    }

    if (style.size !== undefined) {
      setSize(style.size);
    }

    if (text === null) {
      change(restyle(marks, selection, style, scale));
    } else {
      setText({
        ...text,
        color: style.color ?? text.color,
        size:
          style.size === undefined ? text.size : TEXT_SIZE[style.size] / scale,
      });
    }
  };

  const style = shownStyle(shown, shownSelection, text, scale, tool, {
    color,
    size,
    stroke,
  });

  const duplicate = (): void => {
    if (selection.size === 0) {
      return;
    }

    const copies = duplicateMarks(marks, selection, bounds);

    change(copies.marks);
    select(copies.selection);
  };

  /**
   * Undo and Redo, from a key, the toolbar or the menu bar. With the text
   * field open they are the field's, as in any text field, so the drawing's
   * steps never move under the words being typed (review 4501523118).
   */
  const historyStep = (kind: "undo" | "redo"): void => {
    if (text !== null) {
      // oxlint-disable-next-line typescript/no-deprecated -- the field's own undo, as the menu's role would run it; there is no other API for it.
      document.execCommand(kind);

      return;
    }

    setHistory(kind === "undo" ? undo(history) : redo(history));
    setSelection(NOTHING);
  };

  useLocalKeys(
    locked
      ? {}
      : {
          // Esc lets go of the selection first; only an untouched page closes on it, so a stray key never throws work away.
          onEscape: () => {
            if (selection.size > 0) {
              setSelection(NOTHING);
            } else if (!dirty) {
              api.cancel();
            }
          },
          onSave: () => {
            void save(false, toSave);
          },
        }
  );

  // Every change, not only the first: main then knows the marks a held quit put on the shelf have changed since.
  useEffect(() => {
    api.setDirty(hasChanges(typed, initial) || moving);
  }, [typed, initial, moving]);

  // Retry in a held quit saves the marks to the shelf, as Save does; a save already running finishes on its own.
  const saveForQuit = useEffectEvent(() => {
    void save(false, toSave, true);
  });

  useEffect(
    () =>
      api.on("saveForQuit", () => {
        saveForQuit();
      }),
    []
  );

  // Closing the window with marks asks here, in the page's own dialog; not while a quit or a save is under way.
  const confirmClose = useEffectEvent((onShelf: DrawingOnShelf) => {
    if (!locked) {
      setClosing(onShelf);
      setConfirming(true);
    }
  });

  useEffect(
    () =>
      api.on("confirmClose", (onShelf) => {
        confirmClose(onShelf);
      }),
    []
  );

  useEffect(
    () =>
      api.on("openRefused", () => {
        setRefused((count) => (count ?? 0) + 1);
      }),
    [setRefused]
  );

  // The menu bar's Undo, Redo and Duplicate (⌘D, which the menu takes for Description) arrive here instead of as keys; a picker or menu in the toolbar keeps them, as it keeps the keys.
  const menuEdit = useEffectEvent((kind: "undo" | "redo" | "duplicate") => {
    if (locked || document.activeElement?.closest(OVERLAY) instanceof Element) {
      return;
    }

    if (kind === "duplicate") {
      duplicate();
    } else {
      historyStep(kind);
    }
  });

  useEffect(
    () =>
      api.on("edit", (kind) => {
        menuEdit(kind);
      }),
    []
  );

  useDrawingKeys({
    dropPin: () => {
      const pointer = pointerRef.current;

      if (bounds === undefined) {
        addPin(toDrawing(view, pointer ?? middle));
      } else {
        // Under the pointer when it is on the image; in the image's middle when it is off it or off the page.
        const at = pointer === null ? null : toDrawing(view, pointer);

        addPin(
          at !== null && isOnImage(bounds, at)
            ? at
            : { x: bounds.width / 2, y: bounds.height / 2 }
        );
      }
    },
    duplicate,
    enabled: !locked,
    hand: setHand,
    nudge: (dx, dy, held) => {
      if (selection.size === 0) {
        return false;
      }

      // Pins move in pixels of the saved image, whatever the screen's scale; marks in the drawing's own units.
      const onlyPins = [...selection].every(
        (index) => marks[index]?.kind === "pin"
      );

      const step = onlyPins
        ? nudgeStep(1, image?.pixelsPerDip ?? EXPORT_SCALE)
        : 1;

      changeHeld(
        moveMarks(marks, selection, { x: dx * step, y: dy * step }, bounds),
        `nudge ${dx} ${dy}`,
        held
      );

      return true;
    },
    pickTool,
    redo: () => {
      historyStep("redo");
    },
    remove: () => {
      if (selection.size === 0) {
        return false;
      }

      change(removeMarks(marks, selection));
      setSelection(NOTHING);

      return true;
    },
    selectPin: (index) => {
      const at = pinMarkIndex(marks, index);

      if (at !== null) {
        select(new Set([at]));
      }
    },
    textSize: (key, held) => {
      if (text !== null) {
        setText({ ...text, size: steppedTextSize(text.size, key) });

        return true;
      }

      if (![...selection].some((index) => marks[index]?.kind === "text")) {
        return false;
      }

      changeHeld(stepTextSize(marks, selection, key), key, held);

      return true;
    },
    undo: () => {
      historyStep("undo");
    },
    view: (key) => {
      if (key === "zoomIn") {
        zoomBy(ZOOM_STEP);
      } else if (key === "zoomOut") {
        zoomBy(1 / ZOOM_STEP);
      } else if (key === "resetZoom") {
        steer((now) => resetZoom(now, middle));
      } else {
        zoomToFit();
      }
    },
  });

  const selectedPin = pinIndexOf(marks, onlySelected(selection));

  return (
    <main className="bg-background flex h-svh flex-col overflow-hidden select-none">
      <WindowHeader>
        <WindowTitle>{drawingTitle(opened)}</WindowTitle>
      </WindowHeader>
      {/* A problem saving, under the header, across the whole window; saving itself is in the toolbar. */}
      {problem === null ? null : (
        <div
          className="bg-destructive/10 text-destructive flex shrink-0 flex-col gap-1 border-b px-4 py-2 text-xs select-text"
          role="alert"
        >
          <Clamp
            className="break-words"
            lines={2}
            more="Show full message"
            spare
          >
            {problem}
          </Clamp>
        </div>
      )}
      <div className="relative min-h-0 flex-1" ref={areaRef}>
        <section
          aria-label="Pins"
          className="absolute inset-0 outline-none"
          ref={pageRef}
          tabIndex={-1}
        >
          <Page
            camera={camera}
            color={color}
            dark={dark}
            gesture={gesture}
            hand={hand}
            image={pageImage(image)}
            locked={locked}
            marks={shown}
            onAddPin={addPin}
            onCamera={steer}
            onCloseText={(keep, blurred) => {
              closeText(keep, blurred);
            }}
            onGesture={setGesture}
            onLayout={onLayout}
            onOpenText={openText}
            onRelease={release}
            onSelect={select}
            onSubmitText={() => {
              void save(false, closeText(true).present);
            }}
            onTypeText={(value) => {
              if (text !== null) {
                setText({ ...text, value });
              }
            }}
            pointerRef={pointerRef}
            selection={shownSelection}
            size={size}
            stroke={stroke}
            text={text}
            tool={tool}
          />
        </section>
        {/* The pill in the middle of the page's top; the zoom buttons bottom-left as in Excalidraw, or in the top-right corner when the window is too narrow for them beside the toolbar. They are one element either way, so a resize across keeps their focus. */}
        <div className="pointer-events-none absolute inset-x-3 top-3 grid grid-cols-[1fr_auto_1fr] items-start gap-2">
          <PagePill
            hint={tool === "pin" ? pinHint(selectedPin, pins.length) : null}
            notice={pageNotice(quitting, refused !== null)}
          />
          <div
            className={cn(
              "pointer-events-auto",
              zoomBesideToolbar
                ? "fixed bottom-3 left-3"
                : "col-start-3 justify-self-end"
            )}
          >
            <ZoomControl
              onReset={() => {
                steer((now) => resetZoom(now, middle));
              }}
              onZoomIn={() => {
                zoomBy(ZOOM_STEP);
              }}
              onZoomOut={() => {
                zoomBy(1 / ZOOM_STEP);
              }}
              percent={Math.round(view.scale * 100)}
              tipSide={zoomBesideToolbar ? "top" : "bottom"}
            />
          </div>
        </div>
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2">
          <Toolbar
            canClear={marks.length > 0}
            canRedo={canRedo(history)}
            canSave={dirty && !saving}
            canUndo={canUndo(history)}
            color={style.color}
            dark={dark}
            locked={locked}
            onClear={() => {
              setHistory(clearMarks(history));
              setSelection(NOTHING);
            }}
            onColor={(next) => {
              applyStyle({ color: next });
            }}
            onCopyAndSave={() => {
              void save(true, toSave);
            }}
            onOverlayClose={() => {
              overlayOpen.current = false;
            }}
            onOverlayOpen={() => {
              overlayOpen.current = true;
              closeText(true);
            }}
            onRedo={() => {
              historyStep("redo");
            }}
            onSave={() => {
              void save(false, toSave);
            }}
            onSize={(next) => {
              applyStyle({ size: next });
            }}
            onStroke={(next) => {
              applyStyle({ stroke: next });
            }}
            onTool={pickTool}
            onUndo={() => {
              historyStep("undo");
            }}
            size={style.size}
            stroke={style.stroke}
            tool={tool}
          />
        </div>
      </div>
      <AlertDialog onOpenChange={setConfirming} open={confirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {image === null
                ? "Discard this drawing?"
                : "Discard what you drew on this image?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {closingText(image, closing)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Drawing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                api.cancel();
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
};

/** Every opening pushes a new view, which starts over with no history: a blank page or the image. */
export const DrawingApp = () => {
  const view = usePushedView<DrawingView | null>(load, subscribe, null);
  // The opening as it first arrived: a later push of it (a quit locking the page) brings a new copy of the same image, which must not count as a change.
  const [opened, setOpened] = useState<DrawingView | null>(null);

  if (view !== null && view.seq !== opened?.seq) {
    setOpened(view);
  }

  return view === null || opened?.seq !== view.seq ? null : (
    <>
      <Editor key={opened.seq} opened={opened} quitting={view.quitting} />
      <PageHints act={actTutorial} source={tutorialSource} />
    </>
  );
};

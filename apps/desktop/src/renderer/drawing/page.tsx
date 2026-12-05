import { COORDINATE_MAX } from "@shared/drawing-scene";
import { viewerImageRect } from "@shared/geometry";
import { PIN_HEAD_RADIUS, PIN_HEAD_Y, PIN_HEIGHT } from "@shared/pin-shape";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  Dispatch,
  KeyboardEvent,
  MouseEvent,
  PointerEvent,
  ReactNode,
  RefObject,
  SetStateAction,
} from "react";

import { PinMarker } from "@/shared/pin-marker";
import { isMac } from "@/shared/platform";

import { panBy, viewOf, wheelZoom, zoomAt } from "./camera";
import type { Camera, Layout } from "./camera";
import { pinAt, pinMarkIndex } from "./pins";
import { inkColor, measureText, paletteFor, renderSketch } from "./render";
import {
  boxBetween,
  handleAt,
  handlesOf,
  insideSelection,
  markAt,
  NOTHING,
  onlySelected,
  selectionBounds,
} from "./selection";
import type {
  DragMark,
  Gesture,
  Grips,
  Handle,
  Reach,
  Selection,
  TextDraft,
} from "./selection";
import {
  fontFor,
  isOnImage,
  markBounds,
  PLAIN_VIEW,
  SIZES,
  STROKE_WIDTH,
  TEXT_FONT,
  TEXT_LEADING,
  TEXT_SIZE,
  toDrawing,
  toPage,
} from "./sketch";
import type {
  Bounds,
  Ink,
  Mark,
  PageView,
  Point,
  Size,
  Stroke,
  Tool,
} from "./sketch";
import { KEEPS_SELECTION } from "./toolbar";

/** An image under the page, in DIP; the marks are drawn over it, in its coordinates. */
export interface PageImage {
  readonly width: number;
  readonly height: number;
  /** The picture itself, laid out over the image's place on the page. */
  readonly underlay: ReactNode;
}

export interface PageProps {
  /** The marks as they show: a gesture's changes are in them. */
  readonly marks: readonly Mark[];
  /** What is selected as it shows: a marquee's picks are in it. */
  readonly selection: Selection;
  readonly tool: Tool;
  /** The ink, stroke width and text size the next mark gets. */
  readonly color: Ink;
  readonly stroke: Stroke;
  readonly size: Size;
  readonly dark: boolean;
  readonly image: PageImage | null;
  /** Its save or a quit is under way: clicks, drags and typing change nothing (Round 8). */
  readonly locked: boolean;
  /** What a held pointer is doing. The editor holds it, so a save or a quit includes it and a lock ends it (Round 8). */
  readonly gesture: Gesture | null;
  readonly onGesture: Dispatch<SetStateAction<Gesture | null>>;
  /** The pointer let go of this gesture, as it last was: it becomes a step of the history. */
  readonly onRelease: (gesture: Gesture) => void;
  readonly onSelect: (selection: Selection) => void;
  /** A click with the Pin tool away from the pins. */
  readonly onAddPin: (at: Point) => void;
  /** The open text field; it counts as marks before it is closed. */
  readonly text: TextDraft | null;
  readonly onOpenText: (draft: TextDraft) => void;
  readonly onTypeText: (value: string) => void;
  /** Return, a click away or focus leaving keeps the words; Esc drops them. `blurred` when focus went elsewhere. */
  readonly onCloseText: (keep: boolean, blurred?: boolean) => void;
  /** ⌘↩ in the text field: keep the words and save. */
  readonly onSubmitText: () => void;
  /** Where the window looks at the drawing; never saved or undone. */
  readonly camera: Camera;
  readonly onCamera: Dispatch<SetStateAction<Camera>>;
  /** The page's base view and size, whenever they change: the editor zooms and sizes new marks with them. */
  readonly onLayout: (layout: Layout) => void;
  /** Space is held: a drag pans instead. */
  readonly hand: boolean;
  /** Where the pointer is on the page, in page pixels, for ⇧P; null when it is off the page. */
  readonly pointerRef: RefObject<Point | null>;
}

/** On screen a pin is as tall as in the export, scaled with the image, but never too small to grab. */
const pinHeight = (scale: number): number =>
  Math.min(Math.max(PIN_HEIGHT * scale, 16), PIN_HEIGHT);

/** How far past a stroke the pointer still picks it, in screen pixels. */
const HIT_SLOP = 6;

/** The gap between a selected mark and its outline, where a box's handles sit, in screen pixels. */
const OUTLINE_GAP = 6;

const HANDLE_SIZE = 9;

/** How far from a handle's middle, each way, the pointer grabs it, in screen pixels: a 24 px square, however small it looks. */
const HANDLE_REACH = 12;

/** Where a selected mark's handles sit and how far they reach at a view, in drawing units. */
const gripsAt = (view: PageView): Grips => ({
  padding: OUTLINE_GAP / view.scale,
  reach: HANDLE_REACH / view.scale,
});

interface CanvasSize {
  readonly width: number;
  readonly height: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

/** A pointer position on the page, in page pixels. */
const onCanvas = (
  event: { readonly clientX: number; readonly clientY: number },
  box: DOMRect
): Point => ({ x: event.clientX - box.left, y: event.clientY - box.top });

/** Clamped to the page, so a drag that leaves the window cannot make a huge export. */
const pagePoint = (
  event: { readonly clientX: number; readonly clientY: number },
  box: DOMRect
): Point => {
  const at = onCanvas(event, box);

  return { x: clamp(at.x, 0, box.width), y: clamp(at.y, 0, box.height) };
};

/** A wheel's turn in page pixels, whether it counts pixels, lines or pages. */
const wheelDelta = (event: WheelEvent, pageHeight: number): Point => {
  const unit = [1, 16, pageHeight][event.deltaMode] ?? 1;

  return { x: event.deltaX * unit, y: event.deltaY * unit };
};

/** Follows the canvas's size in CSS and device pixels, which also changes when the window moves to another display. */
const useCanvasSize = (
  ref: RefObject<HTMLCanvasElement | null>
): CanvasSize | null => {
  const [size, setSize] = useState<CanvasSize | null>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const device = entry?.devicePixelContentBoxSize[0];

      if (entry === undefined || device === undefined) {
        return;
      }

      setSize({
        height: entry.contentRect.height,
        pixelHeight: device.blockSize,
        pixelWidth: device.inlineSize,
        width: entry.contentRect.width,
      });
    });

    if (ref.current !== null) {
      observer.observe(ref.current, { box: "device-pixel-content-box" });
    }

    return () => {
      observer.disconnect();
    };
  }, [ref]);

  return size;
};

/**
 * Counts the fonts loaded: 0 until the hand-drawn face is in, so text never
 * shows in a fallback face, and once more whenever another of its files
 * (Cyrillic, Greek…) arrives for words just typed, so the page repaints.
 */
const useFontsLoaded = (): number => {
  const [loaded, setLoaded] = useState(0);

  useEffect(() => {
    const more = (): void => {
      setLoaded((count) => count + 1);
    };

    const load = async (): Promise<void> => {
      await Promise.all(
        SIZES.map(
          async (each) =>
            await document.fonts.load(fontFor(TEXT_SIZE[each]), "Aa")
        )
      );
      more();
    };

    void load();
    document.fonts.addEventListener("loadingdone", more);

    return () => {
      document.fonts.removeEventListener("loadingdone", more);
    };
  }, []);

  return loaded;
};

const startDrag = (
  tool: Exclude<Tool, "select" | "text" | "pin">,
  at: Point,
  color: Ink,
  width: number
): DragMark =>
  tool === "pen"
    ? { color, kind: "pen", points: [at], width }
    : { color, from: at, kind: tool, to: at, width };

const extendDrag = (drag: DragMark, points: readonly Point[]): DragMark => {
  const last = points.at(-1);

  if (last === undefined) {
    return drag;
  }

  return drag.kind === "pen"
    ? { ...drag, points: [...drag.points, ...points] }
    : { ...drag, to: last };
};

const TOOL_CURSOR: Readonly<Record<Tool, string>> = {
  arrow: "crosshair",
  ellipse: "crosshair",
  line: "crosshair",
  pen: "crosshair",
  pin: "copy",
  rect: "crosshair",
  select: "default",
  text: "text",
};

const handleCursor = (handle: Handle): string => {
  if (handle.kind === "end") {
    return "pointer";
  }

  if (handle.x === 0) {
    return "ns-resize";
  }

  if (handle.y === 0) {
    return "ew-resize";
  }

  return handle.x === handle.y ? "nwse-resize" : "nesw-resize";
};

const gestureCursor = (gesture: Gesture, tool: Tool): string => {
  if (gesture.kind === "move") {
    return "move";
  }

  return gesture.kind === "resize"
    ? handleCursor(gesture.handle)
    : TOOL_CURSOR[tool];
};

/** The Text tool's field is never narrower than this, near the page's right edge too: a few words stay readable. */
const TEXT_MIN_WIDTH = 160;

const TextField = ({
  dark,
  draft,
  locked,
  onCancel,
  onChange,
  onCommit,
  onSubmit,
  view,
}: {
  readonly draft: TextDraft;
  readonly dark: boolean;
  readonly locked: boolean;
  readonly view: PageView;
  readonly onChange: (value: string) => void;
  readonly onCommit: (blurred: boolean) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) => {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) {
      return;
    }

    // Locked, the words stay as they are, open, and are saved with the marks.
    if (locked) {
      if (event.key === "Escape" || event.key === "Enter") {
        event.preventDefault();
      }

      return;
    }

    // Handled here, so the window's Escape and ⌘↩ do not also run.
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    } else if (event.key === "Enter") {
      event.preventDefault();

      if (isMac ? event.metaKey : event.ctrlKey) {
        onSubmit();
      } else {
        onCommit(false);
      }
    }
  };

  const at = toPage(view, draft.at);
  const [scrolled, setScrolled] = useState({ end: false, start: false });

  // Which of the field's ends hide words: those fade out, rather than end on half a letter.
  const measure = (field: HTMLInputElement): void => {
    const start = field.scrollLeft > 0;
    const end = field.scrollLeft + field.clientWidth < field.scrollWidth - 1;

    if (start !== scrolled.start || end !== scrolled.end) {
      setScrolled({ end, start });
    }
  };

  return (
    <input
      aria-label="Text"
      // Never closer than 12 px to the page's right edge: longer words scroll inside the field instead of the window.
      // Near that edge the field moves left to stay at least --min wide; the words are still drawn where you clicked.
      className="absolute top-(--y) left-[min(var(--x),calc(100%-12px-var(--min)))] field-sizing-content max-w-[max(calc(100%-var(--x)-12px),var(--min))] min-w-(--min) bg-transparent [mask-image:linear-gradient(to_right,transparent,#000_var(--fade-in),#000_calc(100%-var(--fade-out)),transparent)] p-0 font-(family-name:--font) text-(length:--size) leading-tight font-normal text-(color:--ink) outline-none"
      onBlur={(event) => {
        // Typed, the field follows the caret; done, it shows the line from its start.
        event.currentTarget.scrollLeft = 0;

        const field = event.currentTarget;
        const to = event.relatedTarget;

        const picker =
          to instanceof Element
            ? to.closest<HTMLElement>(KEEPS_SELECTION)
            : null;

        if (picker === null) {
          onCommit(true);

          return;
        }

        // Tab into the text sizes keeps the words open: focus leaving the sizes for anything but them leaves the words.
        const leave = (out: globalThis.FocusEvent): void => {
          if (
            out.relatedTarget instanceof Node &&
            picker.contains(out.relatedTarget)
          ) {
            return;
          }

          picker.removeEventListener("focusout", leave);

          if (out.relatedTarget !== field) {
            onCommit(true);
          }
        };

        picker.addEventListener("focusout", leave);
      }}
      onChange={(event) => {
        onChange(event.target.value);
        measure(event.currentTarget);
      }}
      onScroll={(event) => {
        measure(event.currentTarget);
      }}
      onSelect={(event) => {
        measure(event.currentTarget);
      }}
      onKeyDown={onKeyDown}
      readOnly={locked}
      ref={(node) => {
        node?.focus();
      }}
      spellCheck={false}
      style={{
        "--fade-in": scrolled.start ? "1.5em" : "0px",
        "--fade-out": scrolled.end ? "1.5em" : "0px",
        "--font": TEXT_FONT,
        "--ink": inkColor(draft.color, dark),
        "--min": `min(${TEXT_MIN_WIDTH}px, calc(100% - 24px))`,
        "--size": `${draft.size * view.scale}px`,
        "--x": `${at.x}px`,
        "--y": `${at.y}px`,
      }}
      value={draft.value}
    />
  );
};

/** A box of the drawing as page pixels, grown by `gap` screen pixels. */
const onPage = (view: PageView, box: Bounds, gap = 0) => {
  const corner = toPage(view, { x: box.x, y: box.y });

  return {
    height: box.height * view.scale + 2 * gap,
    width: box.width * view.scale + 2 * gap,
    x: corner.x - gap,
    y: corner.y - gap,
  };
};

/**
 * What Select shows over the page, never in exports: an outline around
 * each selected mark (and around them all when there are several), the
 * one selected shape's handles, and the marquee being dragged.
 */
const SelectionLayer = ({
  gesture,
  marks,
  selection,
  view,
}: {
  readonly marks: readonly Mark[];
  readonly selection: Selection;
  readonly gesture: Gesture | null;
  readonly view: PageView;
}) => {
  const picked = [...selection].filter((index) => {
    const mark = marks[index];

    return mark !== undefined && mark.kind !== "pin";
  });

  const single = onlySelected(selection);
  const singleMark = single === null ? undefined : marks[single];

  const handles =
    singleMark === undefined || singleMark.kind === "pin"
      ? []
      : handlesOf(singleMark, gripsAt(view), measureText);

  // A line shows its ends; one too short for them shows an outline instead.
  const showsEnds =
    (singleMark?.kind === "line" || singleMark?.kind === "arrow") &&
    handles.length > 0;

  const group =
    picked.length > 1 ? selectionBounds(marks, selection, measureText) : null;

  const marquee =
    gesture?.kind === "marquee" ? boxBetween(gesture.from, gesture.to) : null;

  const outlines = showsEnds
    ? []
    : picked.flatMap((index) => {
        const mark = marks[index];
        const box = mark === undefined ? null : markBounds(mark, measureText);

        return box === null
          ? []
          : [{ box: onPage(view, box, OUTLINE_GAP), index }];
      });

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
    >
      {outlines.map(({ box, index }) => (
        <rect
          className="stroke-pin fill-none"
          data-selected-mark={index}
          height={box.height}
          key={index}
          rx={3}
          strokeDasharray={picked.length > 1 ? "4 3" : undefined}
          strokeWidth={1}
          width={box.width}
          x={box.x}
          y={box.y}
        />
      ))}
      {group === null ? null : (
        <rect
          className="stroke-pin fill-none"
          data-selection-group=""
          {...onPage(view, group, OUTLINE_GAP * 2)}
          rx={4}
          strokeWidth={1}
        />
      )}
      {handles.map(({ at, handle }) => {
        const point = toPage(view, at);

        const key =
          handle.kind === "end" ? handle.end : `${handle.x},${handle.y}`;

        return handle.kind === "end" ? (
          <circle
            className="stroke-pin fill-white"
            cx={point.x}
            cy={point.y}
            data-handle={key}
            key={key}
            r={HANDLE_SIZE / 2}
            strokeWidth={1.5}
          />
        ) : (
          <rect
            className="stroke-pin fill-white"
            data-handle={key}
            height={HANDLE_SIZE}
            key={key}
            rx={2}
            strokeWidth={1.5}
            width={HANDLE_SIZE}
            x={point.x - HANDLE_SIZE / 2}
            y={point.y - HANDLE_SIZE / 2}
          />
        );
      })}
      {marquee === null ? null : (
        <rect
          className="fill-pin/10 stroke-pin"
          data-marquee=""
          {...onPage(view, marquee)}
          strokeWidth={1}
        />
      )}
    </svg>
  );
};

/**
 * The drawing surface. Select picks, moves and resizes marks; the drawing
 * tools draw with a drag; Text opens a field where it is clicked (or edits
 * the text clicked); Pin places and moves the numbered pins.
 */
export const Page = ({
  camera,
  color,
  dark,
  gesture,
  hand,
  image,
  locked,
  marks,
  onAddPin,
  onCamera,
  onCloseText,
  onGesture,
  onLayout,
  onOpenText,
  onRelease,
  onSelect,
  onSubmitText,
  onTypeText,
  pointerRef,
  selection,
  size,
  stroke,
  text,
  tool,
}: PageProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvasSize = useCanvasSize(canvasRef);
  const fontsLoaded = useFontsLoaded();
  // On a selection, where the cursor shows a move or a resize; null elsewhere.
  const [hover, setHover] = useState<string | null>(null);

  const placed =
    image === null || canvasSize === null
      ? null
      : viewerImageRect(canvasSize, image);

  const base: PageView =
    placed === null
      ? PLAIN_VIEW
      : { origin: { x: placed.x, y: placed.y }, scale: placed.scale };

  // What the page shows: the base view, panned and zoomed. Screen sizes (reach, outlines, the text field) follow it; new marks follow the base.
  const view = viewOf(base, camera);

  // Before paint, so a resize never shows a frame of the old camera over the new fit.
  useLayoutEffect(() => {
    if (canvasSize !== null) {
      onLayout({
        base: {
          origin: { x: base.origin.x, y: base.origin.y },
          scale: base.scale,
        },
        height: canvasSize.height,
        width: canvasSize.width,
      });
    }
  }, [onLayout, base.origin.x, base.origin.y, base.scale, canvasSize]);

  /** A pointer position as a point of the drawing, within what a saved drawing can hold: what it picks, moves and resizes. */
  const drawingPoint = (
    event: { readonly clientX: number; readonly clientY: number },
    box: DOMRect
  ): Point => {
    const point = toDrawing(view, pagePoint(event, box));

    return {
      x: clamp(point.x, -COORDINATE_MAX, COORDINATE_MAX),
      y: clamp(point.y, -COORDINATE_MAX, COORDINATE_MAX),
    };
  };

  /** On an image, only a point on it starts a new mark, words or a pin; a click off it adds nothing. */
  const startsHere = (point: Point): boolean =>
    image === null || isOnImage(image, point);

  /** How far a drag takes what it holds: on an image, kept on the image. */
  const onImage = (point: Point): Point =>
    image === null
      ? point
      : {
          x: clamp(point.x, 0, image.width),
          y: clamp(point.y, 0, image.height),
        };

  // The text being edited shows in its field, not on the canvas.
  const painted =
    text === null || text.index === null
      ? marks
      : marks.toSpliced(text.index, 1);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");

    if (
      canvas === null ||
      context === null ||
      context === undefined ||
      canvasSize === null ||
      fontsLoaded === 0
    ) {
      return;
    }

    if (canvas.width !== canvasSize.pixelWidth) {
      canvas.width = canvasSize.pixelWidth;
    }

    if (canvas.height !== canvasSize.pixelHeight) {
      canvas.height = canvasSize.pixelHeight;
    }

    const deviceScale =
      canvasSize.width > 0 ? canvasSize.pixelWidth / canvasSize.width : 1;

    renderSketch(context, painted, deviceScale * view.scale, {
      origin: {
        x: -view.origin.x / view.scale,
        y: -view.origin.y / view.scale,
      },
      palette: paletteFor(dark),
    });
  }, [
    dark,
    fontsLoaded,
    painted,
    canvasSize,
    view.origin.x,
    view.origin.y,
    view.scale,
  ]);

  const rootRef = useRef<HTMLDivElement>(null);

  // A two-finger scroll or a wheel pans, sideways with Shift; a pinch, or a wheel with ⌘ or Ctrl, zooms at the pointer.
  const onWheel = useEffectEvent((event: WheelEvent) => {
    const root = rootRef.current;

    event.preventDefault();

    if (root === null) {
      return;
    }

    const box = root.getBoundingClientRect();
    const delta = wheelDelta(event, box.height);

    if (event.ctrlKey || event.metaKey) {
      const at = onCanvas(event, box);

      onCamera((now) => zoomAt(base, now, at, wheelZoom(delta.y)));
    } else if (event.shiftKey) {
      onCamera((now) => panBy(now, -(delta.y || delta.x), 0));
    } else {
      onCamera((now) => panBy(now, -delta.x, -delta.y));
    }
  });

  useEffect(() => {
    const root = rootRef.current;

    // React's wheel listeners are passive, so they could not keep the window from scrolling or zooming.
    const listen = (event: WheelEvent): void => {
      onWheel(event);
    };

    // A pinch or Ctrl+wheel anywhere in the window never zooms the whole window.
    const keepSize = (event: WheelEvent): void => {
      if (event.ctrlKey) {
        event.preventDefault();
      }
    };

    root?.addEventListener("wheel", listen, { passive: false });
    window.addEventListener("wheel", keepSize, { passive: false });

    return () => {
      root?.removeEventListener("wheel", listen);
      window.removeEventListener("wheel", keepSize);
    };
  }, []);

  const height = pinHeight(view.scale);
  const pinScale = height / PIN_HEIGHT;

  const reach: Reach = {
    pinHeadY: (PIN_HEAD_Y * pinScale) / view.scale,
    pinRadius: (PIN_HEAD_RADIUS * pinScale + 3) / view.scale,
    tolerance: HIT_SLOP / view.scale,
  };

  const gap = OUTLINE_GAP / view.scale;
  const single = onlySelected(selection);
  const singleMark = single === null ? undefined : marks[single];

  const handleUnder = (at: Point): Handle | null =>
    singleMark === undefined || singleMark.kind === "pin"
      ? null
      : handleAt(singleMark, at, gripsAt(view), measureText);

  /** Opens a field for new words, centred on the click, in the text size of the size picked. */
  const openNewText = (at: Point): void => {
    // Sizes are in the drawing's units, so text looks the same size however large the image shows; zoomed, it is as large as at the fit.
    const textSize = TEXT_SIZE[size] / base.scale;

    onOpenText({
      at: { x: at.x, y: at.y - (textSize * TEXT_LEADING) / 2 },
      color,
      index: null,
      size: textSize,
      value: "",
    });
  };

  /** Opens the text mark at `index` in a field, or new words at `at` when it is none. */
  const editTextAt = (at: Point): void => {
    const hit = markAt(marks, at, reach, measureText);
    const mark = hit === null ? undefined : marks[hit];

    if (hit !== null && mark?.kind === "text") {
      onOpenText({
        at: mark.at,
        color: mark.color,
        index: hit,
        size: mark.size,
        value: mark.text,
      });
    } else if (hit === null && startsHere(at)) {
      openNewText(at);
    }
  };

  // The gesture as of the last pointer event, ahead of the render that shows it, so letting go ends exactly that one, once.
  const live = useRef<Gesture | null>(null);

  const follow = (next: Gesture): void => {
    live.current = next;
    onGesture(next);
  };

  const begin = (
    event: PointerEvent<HTMLCanvasElement>,
    next: Gesture
  ): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    follow(next);
  };

  /** Pointer up, or capture lost (a cancel): whichever comes first ends the gesture, or the pan. */
  const letGo = (): void => {
    if (panning.current !== null) {
      stopPan();

      return;
    }

    const last = live.current;

    live.current = null;

    if (last !== null) {
      onRelease(last);
    }
  };

  /** Pin mode: a click on a pin's head grabs it, anywhere else on the image (or a blank page) places the next pin. */
  const pinPointerDown = (
    event: PointerEvent<HTMLCanvasElement>,
    at: Point
  ): void => {
    const hit = pinAt(marks, at, reach.pinRadius, reach.pinHeadY);
    const index = hit === null ? null : pinMarkIndex(marks, hit);

    if (index === null) {
      if (startsHere(at)) {
        onAddPin(at);
      }
    } else {
      onSelect(new Set([index]));
      begin(event, {
        from: onImage(at),
        kind: "move",
        narrow: null,
        to: onImage(at),
      });
    }
  };

  /**
   * Select, as in Excalidraw: a handle of the one selected shape resizes it;
   * a mark picks it (Shift adds or takes it out) and drags what is
   * selected; inside the selection's box drags it too; anywhere else starts
   * a marquee.
   */
  const selectPointerDown = (
    event: PointerEvent<HTMLCanvasElement>,
    at: Point
  ): void => {
    const handle = handleUnder(at);

    // Picked where the pointer is, past the image's edge too; dragged only as far as the image, so what the editor shows is what the image saves.
    const held = onImage(at);

    if (handle !== null && single !== null) {
      begin(event, {
        from: held,
        handle,
        index: single,
        keepAspect: event.shiftKey,
        kind: "resize",
        to: held,
      });

      return;
    }

    const hit = markAt(marks, at, reach, measureText);
    const move: Gesture = { from: held, kind: "move", narrow: null, to: held };

    if (event.shiftKey) {
      if (hit === null) {
        begin(event, { base: selection, from: at, kind: "marquee", to: at });

        return;
      }

      const next = new Set(selection);

      if (next.has(hit)) {
        next.delete(hit);
      } else {
        next.add(hit);
        begin(event, move);
      }

      onSelect(next);

      return;
    }

    if (hit === null) {
      if (insideSelection(marks, selection, at, gap, measureText)) {
        begin(event, move);
      } else {
        onSelect(NOTHING);
        begin(event, { base: NOTHING, from: at, kind: "marquee", to: at });
      }

      return;
    }

    if (selection.has(hit)) {
      begin(event, { ...move, narrow: selection.size > 1 ? hit : null });
    } else {
      onSelect(new Set([hit]));
      begin(event, move);
    }
  };

  // A drag with the middle button, or with Space held, pans the page; it is never a step of the history.
  const panning = useRef<{ readonly id: number; at: Point } | null>(null);
  const [grabbing, setGrabbing] = useState(false);

  const startPan = (event: PointerEvent<HTMLCanvasElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    panning.current = {
      at: { x: event.clientX, y: event.clientY },
      id: event.pointerId,
    };
    setGrabbing(true);
  };

  const stopPan = (): void => {
    panning.current = null;
    setGrabbing(false);
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (event.button === 1 || (event.button === 0 && hand)) {
      startPan(event);

      return;
    }

    if (event.button !== 0) {
      return;
    }

    const at = drawingPoint(event, event.currentTarget.getBoundingClientRect());

    // A click away from open text finishes it, and that is all it does: the marks it picks from change with the words.
    if (text !== null) {
      onCloseText(true);

      return;
    }

    if (tool === "pin") {
      pinPointerDown(event, at);
    } else if (tool === "text") {
      editTextAt(at);
    } else if (tool === "select") {
      selectPointerDown(event, at);
    } else {
      // The page never takes focus, so a toolbar button clicked earlier would otherwise answer Space and Enter.
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      if (startsHere(at)) {
        begin(event, {
          kind: "draw",
          mark: startDrag(tool, at, color, STROKE_WIDTH[stroke] / base.scale),
          scale: view.scale,
        });
      }
    }
  };

  /** Double-click with Select edits the text under it, or opens new text on empty space. */
  const onDoubleClick = (event: MouseEvent<HTMLCanvasElement>): void => {
    if (locked || tool !== "select") {
      return;
    }

    onSelect(NOTHING);
    editTextAt(
      drawingPoint(event, event.currentTarget.getBoundingClientRect())
    );
  };

  const hoverAt = (at: Point): string | null => {
    const handle = handleUnder(at);

    if (handle !== null) {
      return handleCursor(handle);
    }

    return markAt(marks, at, reach, measureText) !== null ||
      insideSelection(marks, selection, at, gap, measureText)
      ? "move"
      : null;
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    const here = drawingPoint(event, box);
    const pan = panning.current;

    pointerRef.current = onCanvas(event, box);

    if (pan !== null && pan.id === event.pointerId) {
      const dx = event.clientX - pan.at.x;
      const dy = event.clientY - pan.at.y;

      pan.at = { x: event.clientX, y: event.clientY };
      onCamera((now) => panBy(now, dx, dy));

      return;
    }

    // A lock ends a gesture without the pointer letting go; once it lifts, that gesture is over.
    if (gesture === null) {
      live.current = null;
    }

    const { current } = live;

    if (current === null) {
      setHover(tool === "select" ? hoverAt(here) : null);

      return;
    }

    if (current.kind === "resize") {
      follow({ ...current, keepAspect: event.shiftKey, to: onImage(here) });

      return;
    }

    if (current.kind !== "draw") {
      follow({
        ...current,
        to: current.kind === "marquee" ? here : onImage(here),
      });

      return;
    }

    const samples = event.nativeEvent.getCoalescedEvents();

    const points = (samples.length > 0 ? samples : [event]).map((sample) =>
      onImage(drawingPoint(sample, box))
    );

    follow({ ...current, mark: extendDrag(current.mark, points) });
  };

  let cursor = TOOL_CURSOR[tool];

  if (grabbing) {
    cursor = "grabbing";
  } else if (hand) {
    cursor = "grab";
  } else if (locked) {
    cursor = "default";
  } else if (gesture !== null) {
    cursor = gestureCursor(gesture, tool);
  } else if (tool === "select") {
    cursor = hover ?? "default";
  }

  const pins = [...marks.entries()].flatMap(([index, mark]) =>
    mark.kind === "pin" ? [{ at: mark.at, index }] : []
  );

  return (
    <div className="absolute inset-0 overflow-hidden" ref={rootRef}>
      {placed === null || image === null ? null : (
        <div
          className="absolute top-(--y) left-(--x) h-(--h) w-(--w)"
          style={{
            "--h": `${image.height * view.scale}px`,
            "--w": `${image.width * view.scale}px`,
            "--x": `${view.origin.x}px`,
            "--y": `${view.origin.y}px`,
          }}
        >
          {image.underlay}
        </div>
      )}
      <canvas
        aria-disabled={locked}
        aria-label="Drawing"
        className="absolute inset-0 size-full cursor-(--cursor) touch-none"
        data-tool={tool}
        onDoubleClick={onDoubleClick}
        // Every gesture captures the pointer, so this ends it on a cancel too.
        onLostPointerCapture={letGo}
        // Stops a click from moving focus, which would blur a text field the click just opened.
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onPointerDown={locked ? undefined : onPointerDown}
        onPointerLeave={() => {
          pointerRef.current = null;
        }}
        onPointerMove={locked ? undefined : onPointerMove}
        // A discrete event, so the page has caught up with the gesture's end before the next click.
        onPointerUp={letGo}
        ref={canvasRef}
        style={{ "--cursor": cursor }}
      />
      {fontsLoaded === 0 ? null : (
        <SelectionLayer
          gesture={gesture}
          marks={marks}
          selection={selection}
          view={view}
        />
      )}
      {pins.map((pin, number) => {
        const at = toPage(view, pin.at);

        return (
          <PinMarker
            height={height}
            // oxlint-disable-next-line react/no-array-index-key -- a pin's place is its number.
            key={number}
            left={`${at.x}px`}
            number={number + 1}
            selected={selection.has(pin.index)}
            top={`${at.y}px`}
          />
        );
      })}
      {text === null ? null : (
        <TextField
          dark={dark}
          draft={text}
          locked={locked}
          onCancel={() => {
            onCloseText(false);
          }}
          onChange={onTypeText}
          onCommit={(blurred) => {
            onCloseText(true, blurred);
          }}
          onSubmit={onSubmitText}
          view={view}
        />
      )}
    </div>
  );
};

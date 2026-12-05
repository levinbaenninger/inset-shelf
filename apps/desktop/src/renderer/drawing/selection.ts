/**
 * Picking marks and changing them, as Select does: what is under the
 * pointer, the handles of the one selected shape, the edits (move, resize,
 * duplicate, delete, restyle, text), and the pointer gestures that make them.
 * Every function returns new marks and leaves the old ones as they were, so
 * the editor can make each edit one step of the history.
 */
import type { TextSizeKey } from "@shared/drawing-keys";
import { SIZE_MAX } from "@shared/drawing-scene";

import {
  arrowhead,
  isVisible,
  markBounds,
  SIZES,
  sketchBounds,
  STROKE_WIDTH,
  STROKES,
  TEXT_SIZE,
} from "./sketch";
import type {
  Bounds,
  Ink,
  Mark,
  MeasureText,
  PenMark,
  PinMark,
  Point,
  SegmentMark,
  Size,
  Stroke,
  TextMark,
  Tool,
} from "./sketch";

/** The marks picked, by their place among the marks; pins included. */
export type Selection = ReadonlySet<number>;

export const NOTHING: Selection = new Set();

/** How near the pointer must come, in drawing units. */
export interface Reach {
  /** Past a stroke's edge, so a thin line can still be picked. */
  readonly tolerance: number;
  /** A pin's head, a circle this wide, `pinHeadY` above its tip. */
  readonly pinRadius: number;
  readonly pinHeadY: number;
}

/** The area pins may sit in: the image under the drawing. Marks may go past it. */
export interface Area {
  readonly width: number;
  readonly height: number;
}

// Geometry

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

const distanceToSegment = (point: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;

  const t =
    lengthSquared === 0
      ? 0
      : clamp(
          ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared,
          0,
          1
        );

  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
};

const distanceToPath = (point: Point, path: readonly Point[]): number => {
  const [first, ...rest] = path;

  if (first === undefined) {
    return Number.POSITIVE_INFINITY;
  }

  let nearest = Math.hypot(point.x - first.x, point.y - first.y);
  let previous = first;

  for (const next of rest) {
    nearest = Math.min(nearest, distanceToSegment(point, previous, next));
    previous = next;
  }

  return nearest;
};

/** The box two corners span, whichever way they were dragged. */
export const boxBetween = (a: Point, b: Point): Bounds => ({
  height: Math.abs(b.y - a.y),
  width: Math.abs(b.x - a.x),
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
});

const contains = (box: Bounds, point: Point): boolean =>
  point.x >= box.x &&
  point.x <= box.x + box.width &&
  point.y >= box.y &&
  point.y <= box.y + box.height;

const within = (inner: Bounds, outer: Bounds): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

const grow = (box: Bounds, by: number): Bounds => ({
  height: box.height + 2 * by,
  width: box.width + 2 * by,
  x: box.x - by,
  y: box.y - by,
});

const ELLIPSE_STEPS = 72;

const ellipseOutline = (mark: SegmentMark): readonly Point[] => {
  const box = boxBetween(mark.from, mark.to);
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  return Array.from({ length: ELLIPSE_STEPS + 1 }, (_, step) => {
    const angle = (step / ELLIPSE_STEPS) * Math.PI * 2;

    return {
      x: center.x + (Math.cos(angle) * box.width) / 2,
      y: center.y + (Math.sin(angle) * box.height) / 2,
    };
  });
};

const boxOutline = (box: Bounds): readonly Point[] => {
  const right = box.x + box.width;
  const bottom = box.y + box.height;

  return [
    { x: box.x, y: box.y },
    { x: right, y: box.y },
    { x: right, y: bottom },
    { x: box.x, y: bottom },
    { x: box.x, y: box.y },
  ];
};

/** The lines a mark's ink follows, for hit-testing. */
const inkPaths = (
  mark: PenMark | SegmentMark
): readonly (readonly Point[])[] => {
  if (mark.kind === "pen") {
    return [mark.points];
  }

  if (mark.kind === "rect") {
    return [boxOutline(boxBetween(mark.from, mark.to))];
  }

  if (mark.kind === "ellipse") {
    return [ellipseOutline(mark)];
  }

  const head =
    mark.kind === "arrow" ? arrowhead(mark.from, mark.to, mark.width) : null;

  return head === null
    ? [[mark.from, mark.to]]
    : [
        [mark.from, mark.to],
        [head.left, head.tip, head.right, head.left],
      ];
};

const touches = (
  mark: Mark,
  point: Point,
  reach: Reach,
  measure: MeasureText
): boolean => {
  if (mark.kind === "pin") {
    return (
      Math.hypot(point.x - mark.at.x, point.y - (mark.at.y + reach.pinHeadY)) <=
      reach.pinRadius
    );
  }

  if (mark.kind === "text") {
    const box = markBounds(mark, measure);

    return box !== null && contains(grow(box, reach.tolerance), point);
  }

  const near = mark.width / 2 + reach.tolerance;

  return inkPaths(mark).some((path) => distanceToPath(point, path) <= near);
};

/**
 * The mark under a point, the topmost first: pins stand over everything
 * (the highest number on top), then the marks from the last drawn. Shapes
 * are picked by their outline, so a box drawn around something leaves what
 * is inside it to be picked.
 */
export const markAt = (
  marks: readonly Mark[],
  point: Point,
  reach: Reach,
  measure: MeasureText
): number | null => {
  const order = [...marks.keys()].toReversed();

  const hit =
    order.find((index) => {
      const mark = marks[index];

      return mark?.kind === "pin" && touches(mark, point, reach, measure);
    }) ??
    order.find((index) => {
      const mark = marks[index];

      return (
        mark !== undefined &&
        mark.kind !== "pin" &&
        touches(mark, point, reach, measure)
      );
    });

  return hit ?? null;
};

/** The marks a marquee holds entirely; a pin counts when its tip is inside. */
export const marksWithin = (
  marks: readonly Mark[],
  box: Bounds,
  measure: MeasureText
): Selection =>
  new Set(
    [...marks.entries()].flatMap(([index, mark]) => {
      if (mark.kind === "pin") {
        return contains(box, mark.at) ? [index] : [];
      }

      const bounds = markBounds(mark, measure);

      return bounds !== null && within(bounds, box) ? [index] : [];
    })
  );

/** The area the selected marks paint, pins left out: their markers show selection themselves. */
export const selectionBounds = (
  marks: readonly Mark[],
  selection: Selection,
  measure: MeasureText
): Bounds | null =>
  sketchBounds(
    marks.filter((mark, index) => selection.has(index) && mark.kind !== "pin"),
    measure
  );

/** Whether a point is inside the selection's box, padded: a drag from there moves the selection. */
export const insideSelection = (
  marks: readonly Mark[],
  selection: Selection,
  point: Point,
  padding: number,
  measure: MeasureText
): boolean => {
  const box = selectionBounds(marks, selection, measure);

  return box !== null && contains(grow(box, padding), point);
};

/** The one mark selected, or null when none or several are. */
export const onlySelected = (selection: Selection): number | null => {
  const [first, ...rest] = selection;

  return first !== undefined && rest.length === 0 ? first : null;
};

// Handles

/** Every mark Select can resize; pins only move. */
export type ResizableMark = Exclude<Mark, PinMark>;

/**
 * A grip on the one selected mark: a line's or an arrow's end, or a side or
 * corner of the box around any other mark, -1 for the left or top edge, 1
 * for the right or bottom, 0 for neither.
 */
export type Handle =
  | { readonly kind: "end"; readonly end: "from" | "to" }
  | { readonly kind: "side"; readonly x: -1 | 0 | 1; readonly y: -1 | 0 | 1 };

type Side = -1 | 0 | 1;

export interface PlacedHandle {
  readonly handle: Handle;
  readonly at: Point;
}

/** Where handles sit and how far they reach, in drawing units: `padding` off the mark's box, grabbed within `reach` of their middle each way. */
export interface Grips {
  readonly padding: number;
  readonly reach: number;
}

const CORNERS: readonly (readonly [Side, Side])[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

const SIDES: readonly (readonly [Side, Side])[] = [
  ...CORNERS,
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** The smallest text a corner drag leaves, in drawing units: still a few legible pixels at the fit. */
export const MIN_TEXT_SIZE = 4;

const pointsBox = (points: readonly Point[]): Bounds | null => {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);

  return points.length === 0
    ? null
    : boxBetween(
        { x: Math.min(...xs), y: Math.min(...ys) },
        { x: Math.max(...xs), y: Math.max(...ys) }
      );
};

/** The box a mark's side and corner handles sit around: a shape's, a pen's points', or the text's. */
const gripBox = (
  mark: Exclude<ResizableMark, { kind: "line" | "arrow" }>,
  measure: MeasureText
): Bounds | null => {
  if (mark.kind === "pen") {
    return pointsBox(mark.points);
  }

  return mark.kind === "text"
    ? markBounds(mark, measure)
    : boxBetween(mark.from, mark.to);
};

/**
 * Where a mark's handles are, corners first: a line's two ends, eight
 * around a box, an ellipse or a pen stroke, and four corners around text,
 * which only scales as a whole. A mark too small on screen for its handles
 * to leave its middle free goes without those that would cover it, so a
 * drag there still moves it: a line shorter than two handles' reach has no
 * ends, and a box that narrow (or flat, as a pen dot) no handles that would
 * stretch it that way.
 */
export const handlesOf = (
  mark: ResizableMark,
  grips: Grips,
  measure: MeasureText
): readonly PlacedHandle[] => {
  if (mark.kind === "line" || mark.kind === "arrow") {
    const span = Math.max(
      Math.abs(mark.to.x - mark.from.x),
      Math.abs(mark.to.y - mark.from.y)
    );

    return span <= 2 * grips.reach
      ? []
      : [
          { at: mark.from, handle: { end: "from", kind: "end" } },
          { at: mark.to, handle: { end: "to", kind: "end" } },
        ];
  }

  const box = gripBox(mark, measure);

  if (box === null) {
    return [];
  }

  // A side's handle reaches `reach - padding` into the box: one this short is covered across.
  const tooSmall = (length: number): boolean =>
    length === 0 || length <= 2 * (grips.reach - grips.padding);

  const around = grow(box, grips.padding);

  return (mark.kind === "text" ? CORNERS : SIDES)
    .filter(
      ([x, y]) =>
        (x === 0 || !tooSmall(box.width)) && (y === 0 || !tooSmall(box.height))
    )
    .map(([x, y]) => ({
      at: {
        x: around.x + ((x + 1) / 2) * around.width,
        y: around.y + ((y + 1) / 2) * around.height,
      },
      handle: { kind: "side", x, y },
    }));
};

/** The handle nearest a point among those whose square, `reach` from its middle each way, holds it. */
export const handleAt = (
  mark: ResizableMark,
  point: Point,
  grips: Grips,
  measure: MeasureText
): Handle | null => {
  let nearest: { readonly handle: Handle; readonly distance: number } | null =
    null;

  for (const { at, handle } of handlesOf(mark, grips, measure)) {
    const dx = Math.abs(point.x - at.x);
    const dy = Math.abs(point.y - at.y);
    const distance = Math.hypot(dx, dy);

    if (
      dx <= grips.reach &&
      dy <= grips.reach &&
      (nearest === null || distance < nearest.distance)
    ) {
      nearest = { distance, handle };
    }
  }

  return nearest?.handle ?? null;
};

/** Where a box's left, top, right and bottom edges went; dragged past each other, left is right of right. */
interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * A box with one handle dragged `by`: a side moves one edge, a corner two.
 * With `keepAspect`, a corner scales the box from the opposite one, by how
 * far it went along the box's diagonal.
 */
const dragEdges = (
  box: Bounds,
  handle: { readonly x: Side; readonly y: Side },
  by: Point,
  keepAspect: boolean
): Edges => {
  const edges = {
    bottom: box.y + box.height,
    left: box.x,
    right: box.x + box.width,
    top: box.y,
  };

  if (!keepAspect || handle.x === 0 || handle.y === 0) {
    return {
      bottom: edges.bottom + (handle.y === 1 ? by.y : 0),
      left: edges.left + (handle.x === -1 ? by.x : 0),
      right: edges.right + (handle.x === 1 ? by.x : 0),
      top: edges.top + (handle.y === -1 ? by.y : 0),
    };
  }

  // From the opposite corner to the one dragged.
  const span = { x: handle.x * box.width, y: handle.y * box.height };
  const length = span.x * span.x + span.y * span.y;

  const scale = length === 0 ? 1 : 1 + (by.x * span.x + by.y * span.y) / length;

  return {
    bottom: handle.y === 1 ? edges.top + scale * box.height : edges.bottom,
    left: handle.x === -1 ? edges.right - scale * box.width : edges.left,
    right: handle.x === 1 ? edges.left + scale * box.width : edges.right,
    top: handle.y === -1 ? edges.bottom - scale * box.height : edges.top,
  };
};

/** A coordinate from one span to another, edge to edge; a span with no length, or one that did not move, keeps it exactly where it is. */
const remap = (
  value: number,
  from: number,
  length: number,
  to: number,
  toEnd: number
): number =>
  length === 0 || (to === from && toEnd === from + length)
    ? value
    : to + ((value - from) / length) * (toEnd - to);

/** A pen stroke stretched or squashed to the edges, its points with it; dragged past the opposite edge, it flips. */
const resizePen = (mark: PenMark, box: Bounds, edges: Edges): PenMark => ({
  ...mark,
  points: mark.points.map((point) => ({
    x: remap(point.x, box.x, box.width, edges.left, edges.right),
    y: remap(point.y, box.y, box.height, edges.top, edges.bottom),
  })),
});

/** Text scaled from the corner opposite the handle: its size follows the box's height; dragged past that corner, it moves to the other side of it. */
const resizeText = (
  mark: TextMark,
  box: Bounds,
  handle: { readonly x: Side; readonly y: Side },
  edges: Edges,
  measure: MeasureText
): TextMark => {
  const scale = box.height === 0 ? 1 : (edges.bottom - edges.top) / box.height;

  // Text already smaller than the floor (a capped save shrank it) never grows by being shrunk.
  const size = clamp(
    Math.abs(scale) * mark.size,
    Math.min(MIN_TEXT_SIZE, mark.size),
    SIZE_MAX
  );

  const resized = markBounds({ ...mark, size }, measure) ?? box;
  // Which way the dragged corner now lies from the opposite one.
  const towardX = Math.sign(scale) * handle.x;
  const towardY = Math.sign(scale) * handle.y;

  const anchor = {
    x: handle.x === 1 ? box.x : box.x + box.width,
    y: handle.y === 1 ? box.y : box.y + box.height,
  };

  return {
    ...mark,
    at: {
      x: towardX === 1 ? anchor.x : anchor.x - resized.width,
      y: towardY === 1 ? anchor.y : anchor.y - resized.height,
    },
    size,
  };
};

const samePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** Whether a resize left a mark where and as large as it was. */
const unresized = (mark: ResizableMark, next: ResizableMark): boolean => {
  if (mark.kind === "pen" && next.kind === "pen") {
    return mark.points.every((point, index) => {
      const moved = next.points[index];

      return moved !== undefined && samePoint(point, moved);
    });
  }

  if (mark.kind === "text" && next.kind === "text") {
    return mark.size === next.size && samePoint(mark.at, next.at);
  }

  return (
    mark.kind !== "pen" &&
    mark.kind !== "text" &&
    next.kind !== "pen" &&
    next.kind !== "text" &&
    samePoint(mark.from, next.from) &&
    samePoint(mark.to, next.to)
  );
};

const resizedMark = (
  mark: ResizableMark,
  handle: Handle,
  by: Point,
  measure: MeasureText,
  keepAspect: boolean
): ResizableMark => {
  if (mark.kind === "line" || mark.kind === "arrow") {
    if (handle.kind !== "end") {
      return mark;
    }

    const end = mark[handle.end];
    const moved = { x: end.x + by.x, y: end.y + by.y };
    const other = mark[handle.end === "from" ? "to" : "from"];

    // An end dropped on the other would leave nothing to see or grab.
    return samePoint(moved, other) ? mark : { ...mark, [handle.end]: moved };
  }

  const box = gripBox(mark, measure);

  if (handle.kind === "end" || box === null) {
    return mark;
  }

  const edges = dragEdges(box, handle, by, keepAspect || mark.kind === "text");

  if (mark.kind === "pen") {
    return resizePen(mark, box, edges);
  }

  if (mark.kind === "text") {
    return resizeText(mark, box, handle, edges, measure);
  }

  return {
    ...mark,
    from: { x: edges.left, y: edges.top },
    to: { x: edges.right, y: edges.bottom },
  };
};

/**
 * A mark with one handle dragged `by`: a line's end moves; a box's or a
 * pen stroke's sides follow, its stroke as wide as it was; text scales
 * from its opposite corner. `keepAspect` (Shift) keeps a box's or a pen's
 * proportions on a corner. The same mark when the drag changes nothing, as
 * text already at its smallest, so no step is made.
 */
export const resize = (
  mark: ResizableMark,
  handle: Handle,
  by: Point,
  measure: MeasureText,
  keepAspect = false
): ResizableMark => {
  const next = resizedMark(mark, handle, by, measure, keepAspect);

  return unresized(mark, next) ? mark : next;
};

// Edits

const shift = (mark: Mark, by: Point, area: Area | undefined): Mark => {
  const moved = (point: Point): Point => ({
    x: point.x + by.x,
    y: point.y + by.y,
  });

  if (mark.kind === "pen") {
    return { ...mark, points: mark.points.map(moved) };
  }

  if (mark.kind === "text") {
    return { ...mark, at: moved(mark.at) };
  }

  // A pin stays on the image, whatever moves with it.
  if (mark.kind === "pin") {
    const at = moved(mark.at);

    return {
      ...mark,
      at:
        area === undefined
          ? at
          : { x: clamp(at.x, 0, area.width), y: clamp(at.y, 0, area.height) },
    };
  }

  return { ...mark, from: moved(mark.from), to: moved(mark.to) };
};

/** The selected marks moved `by`; pins stay inside `area`. The same marks when nothing moves, so no step is made. */
export const moveMarks = (
  marks: readonly Mark[],
  selection: Selection,
  by: Point,
  area?: Area
): readonly Mark[] => {
  let changed = false;

  const next = marks.map((mark, index) => {
    if (!selection.has(index)) {
      return mark;
    }

    const moved = shift(mark, by, area);

    const stuck =
      (by.x === 0 && by.y === 0) ||
      (mark.kind === "pin" &&
        moved.kind === "pin" &&
        moved.at.x === mark.at.x &&
        moved.at.y === mark.at.y);

    changed ||= !stuck;

    return stuck ? mark : moved;
  });

  return changed ? next : marks;
};

/** The marks without the selected ones; the pins after a removed pin move up one number. */
export const removeMarks = (
  marks: readonly Mark[],
  selection: Selection
): readonly Mark[] => marks.filter((_, index) => !selection.has(index));

/** How far a duplicate lands from its original, in drawing units, as in Excalidraw. */
export const DUPLICATE_OFFSET = 10;

/** Marks after an edit, and what is selected after it. */
export interface Edited {
  readonly marks: readonly Mark[];
  readonly selection: Selection;
}

/** Copies of the selected marks, offset and added last (so copied pins take the next numbers), and the copies selected. */
export const duplicateMarks = (
  marks: readonly Mark[],
  selection: Selection,
  area?: Area
): Edited => {
  const by = { x: DUPLICATE_OFFSET, y: DUPLICATE_OFFSET };

  const copies = [...marks.entries()].flatMap(([index, mark]) =>
    selection.has(index) ? [shift(mark, by, area)] : []
  );

  return {
    marks: [...marks, ...copies],
    selection: new Set(copies.map((_, offset) => marks.length + offset)),
  };
};

/** How much ⌘⇧> grows text and ⌘⇧< shrinks it: 10%, by a factor one undoes the other. */
export const TEXT_STEP = 1.1;

/** A text size a step larger or smaller, kept within what a corner drag keeps: text already under MIN_TEXT_SIZE never grows by being shrunk. */
export const steppedTextSize = (size: number, key: TextSizeKey): number =>
  clamp(
    key === "grow" ? size * TEXT_STEP : size / TEXT_STEP,
    Math.min(MIN_TEXT_SIZE, size),
    SIZE_MAX
  );

/**
 * ⌘⇧> and ⌘⇧<: each selected text a step larger or smaller about its
 * top-left, where its words start. The same marks come back when no text is
 * selected or none can change, so no step is made.
 */
export const stepTextSize = (
  marks: readonly Mark[],
  selection: Selection,
  key: TextSizeKey
): readonly Mark[] => {
  let changed = false;

  const next = marks.map((mark, index) => {
    if (!selection.has(index) || mark.kind !== "text") {
      return mark;
    }

    const size = steppedTextSize(mark.size, key);

    if (size === mark.size) {
      return mark;
    }

    changed = true;

    return { ...mark, size };
  });

  return changed ? next : marks;
};

/** What restyling sets: an ink, a stroke width for lines and shapes, a size for text, or several. */
export interface Style {
  readonly color?: Ink;
  readonly stroke?: Stroke;
  readonly size?: Size;
}

/**
 * The selected marks in another ink, stroke or size: a stroke restyles only
 * lines, pen strokes and shapes, a size only text. Widths and text sizes
 * are in drawing units, so `scale` (screen pixels per unit) makes them the
 * size a new mark gets. Pins keep their own look. The same marks come back
 * when nothing changes, so a click on the current ink makes no step.
 */
export const restyle = (
  marks: readonly Mark[],
  selection: Selection,
  style: Style,
  scale: number
): readonly Mark[] => {
  let changed = false;

  const next = marks.map((mark, index) => {
    if (!selection.has(index) || mark.kind === "pin") {
      return mark;
    }

    const color = style.color ?? mark.color;

    const restyled: Mark =
      mark.kind === "text"
        ? {
            ...mark,
            color,
            size:
              style.size === undefined
                ? mark.size
                : TEXT_SIZE[style.size] / scale,
          }
        : {
            ...mark,
            color,
            width:
              style.stroke === undefined
                ? mark.width
                : STROKE_WIDTH[style.stroke] / scale,
          };

    const same =
      restyled.color === mark.color &&
      (restyled.kind === "text" && mark.kind === "text"
        ? restyled.size === mark.size
        : restyled.kind !== "text" &&
          mark.kind !== "text" &&
          restyled.width === mark.width);

    if (same) {
      return mark;
    }

    changed = true;

    return restyled;
  });

  return changed ? next : marks;
};

/**
 * How far a mark's width or text size may be from a preset's and still be
 * it: 1%, for rounding, well inside the 10% a step key makes.
 */
const PRESET_MATCH = 0.01;

/** The preset a width or text size, in screen pixels at the base view, was drawn or restyled in; null when it is in between, as after a corner drag or a step key. */
const presetOf = <T extends string>(
  shown: number,
  presets: readonly T[],
  pixels: Readonly<Record<T, number>>
): T | null =>
  presets.find(
    (each) => Math.abs(shown - pixels[each]) <= pixels[each] * PRESET_MATCH
  ) ?? null;

/** A picker the toolbar shows, and the preset it shows as chosen. */
export interface Shown<T> {
  /** The preset every mark it restyles is in; null when they differ or any is in between. */
  readonly value: T | null;
}

/** The one preset all of `presets` share, or none; no picker when there are no marks it restyles. */
const sharedPreset = <T>(presets: readonly (T | null)[]): Shown<T> | null => {
  if (presets.length === 0) {
    return null;
  }

  const [first = null] = presets;

  return { value: presets.every((each) => each === first) ? first : null };
};

/** What the toolbar shows: the ink, and the stroke and text size pickers, each null when it is hidden. */
export interface ShownStyle {
  /** The ink the marks share; null when they differ. */
  readonly color: Ink | null;
  /** The stroke width picker, for lines, pen strokes and shapes. */
  readonly stroke: Shown<Stroke> | null;
  /** The text size picker, for text. */
  readonly size: Shown<Size> | null;
}

/** The ink and presets the marks share, with a picker for each kind among them; null when there are none to show. */
const sharedStyle = (
  marks: readonly Mark[],
  scale: number
): ShownStyle | null => {
  const styled = marks.filter((mark) => mark.kind !== "pin");
  const [first] = styled;

  if (first === undefined) {
    return null;
  }

  return {
    color: styled.every((mark) => mark.color === first.color)
      ? first.color
      : null,
    size: sharedPreset(
      styled.flatMap((mark) =>
        mark.kind === "text"
          ? [presetOf(mark.size * scale, SIZES, TEXT_SIZE)]
          : []
      )
    ),
    stroke: sharedPreset(
      styled.flatMap((mark) =>
        mark.kind === "text"
          ? []
          : [presetOf(mark.width * scale, STROKES, STROKE_WIDTH)]
      )
    ),
  };
};

/** The ink, stroke and text size the next mark gets. */
export interface NextStyle {
  readonly color: Ink;
  readonly stroke: Stroke;
  readonly size: Size;
}

// Text

/** Words being typed: a new text (`index` null) or the text mark at `index` edited in place; `mark` is null while they are blank. */
export interface TextEdit {
  readonly index: number | null;
  readonly mark: TextMark | null;
}

/** The words in the open text field: where, in which ink and size, and the text mark they edit (`index`), if any. */
export interface TextDraft {
  readonly index: number | null;
  readonly at: Point;
  readonly value: string;
  readonly color: Ink;
  readonly size: number;
}

/** The draft as a text mark, blank or not. */
export const draftMark = (draft: TextDraft): TextMark => ({
  at: draft.at,
  color: draft.color,
  kind: "text",
  size: draft.size,
  text: draft.value,
});

export const draftEdit = (draft: TextDraft): TextEdit => {
  const mark = draftMark(draft);

  return { index: draft.index, mark: isVisible(mark) ? mark : null };
};

/**
 * What the toolbar shows: the words being typed, or else what is selected,
 * with a stroke picker when it holds a line or shape and a text size picker
 * when it holds text, both for a mix. With neither, the next mark's, for
 * the tool: the text size for Text, the stroke width for every other tool,
 * Select and Pin too, so the toolbar keeps one picker and never shifts.
 */
export const shownStyle = (
  marks: readonly Mark[],
  selection: Selection,
  text: TextDraft | null,
  scale: number,
  tool: Tool,
  next: NextStyle
): ShownStyle => {
  const styled =
    text === null
      ? marks.filter((_, index) => selection.has(index))
      : [draftMark(text)];

  return (
    sharedStyle(styled, scale) ?? {
      color: next.color,
      size: tool === "text" ? { value: next.size } : null,
      stroke: tool === "text" ? null : { value: next.stroke },
    }
  );
};

/** The marks with the words in: added, put in place of the edited mark, or, left blank, the edited mark taken out. */
export const withText = (
  marks: readonly Mark[],
  edit: TextEdit
): readonly Mark[] => {
  if (edit.index === null) {
    return edit.mark === null ? marks : [...marks, edit.mark];
  }

  const old = marks[edit.index];

  if (edit.mark === null) {
    return marks.toSpliced(edit.index, 1);
  }

  return old?.kind === "text" &&
    old.text === edit.mark.text &&
    old.color === edit.mark.color &&
    old.size === edit.mark.size &&
    old.at.x === edit.mark.at.x &&
    old.at.y === edit.mark.at.y
    ? marks
    : marks.with(edit.index, edit.mark);
};

/** The marks with the words of an open text field in, when there is one. */
export const withDraft = (
  marks: readonly Mark[],
  text: TextDraft | null
): readonly Mark[] =>
  text === null ? marks : withText(marks, draftEdit(text));

// Gestures

/** A pen stroke, line or shape still being drawn. */
export type DragMark = PenMark | SegmentMark;

/**
 * What a held pointer is doing. Each shows its result while it lasts and
 * becomes one step of the history when it is let go.
 */
export type Gesture =
  /** `scale`: screen pixels per drawing unit as it was drawn, so a click draws nothing however far it is zoomed. */
  | { readonly kind: "draw"; readonly mark: DragMark; readonly scale: number }
  /** Drags the selection; let go without moving, the selection narrows to `narrow`, the mark clicked in it. */
  | {
      readonly kind: "move";
      readonly from: Point;
      readonly to: Point;
      readonly narrow: number | null;
    }
  | {
      readonly kind: "resize";
      readonly index: number;
      readonly handle: Handle;
      readonly from: Point;
      readonly to: Point;
      /** Shift is held: a corner keeps the shape's proportions. */
      readonly keepAspect: boolean;
    }
  /** Picks what it spans, added to `base` (the selection when Shift began it). */
  | {
      readonly kind: "marquee";
      readonly from: Point;
      readonly to: Point;
      readonly base: Selection;
    };

const offset = (gesture: {
  readonly from: Point;
  readonly to: Point;
}): Point => ({
  x: gesture.to.x - gesture.from.x,
  y: gesture.to.y - gesture.from.y,
});

const isStill = (by: Point): boolean => by.x === 0 && by.y === 0;

/** The marks as the gesture shows them; the same marks when it changes nothing (yet). */
export const gestureMarks = (
  marks: readonly Mark[],
  selection: Selection,
  gesture: Gesture | null,
  measure: MeasureText,
  area?: Area
): readonly Mark[] => {
  if (gesture === null || gesture.kind === "marquee") {
    return marks;
  }

  if (gesture.kind === "draw") {
    return isVisible(gesture.mark, gesture.scale)
      ? [...marks, gesture.mark]
      : marks;
  }

  const by = offset(gesture);

  if (isStill(by)) {
    return marks;
  }

  if (gesture.kind === "move") {
    return moveMarks(marks, selection, by, area);
  }

  const mark = marks[gesture.index];

  if (mark === undefined || mark.kind === "pin") {
    return marks;
  }

  const resized = resize(mark, gesture.handle, by, measure, gesture.keepAspect);

  return resized === mark ? marks : marks.with(gesture.index, resized);
};

/** The selection as the gesture shows it: a marquee picks what it spans. */
export const gestureSelection = (
  marks: readonly Mark[],
  selection: Selection,
  gesture: Gesture | null,
  measure: MeasureText
): Selection => {
  if (gesture?.kind === "marquee") {
    const inside = marksWithin(
      marks,
      boxBetween(gesture.from, gesture.to),
      measure
    );

    return new Set([...gesture.base, ...inside]);
  }

  return selection;
};

/** What letting go leaves: the marks (the same ones when nothing changed) and the selection. */
export const releaseGesture = (
  marks: readonly Mark[],
  selection: Selection,
  gesture: Gesture,
  measure: MeasureText,
  area?: Area
): Edited => {
  const next = gestureMarks(marks, selection, gesture, measure, area);

  if (gesture.kind === "marquee") {
    return {
      marks,
      selection: gestureSelection(marks, selection, gesture, measure),
    };
  }

  // A shape drawn is selected, as in Excalidraw; a pen stroke is not, so the next one can follow.
  if (gesture.kind === "draw") {
    return {
      marks: next,
      selection:
        next !== marks && gesture.mark.kind !== "pen"
          ? new Set([next.length - 1])
          : selection,
    };
  }

  return {
    marks: next,
    selection:
      gesture.kind === "move" && next === marks && gesture.narrow !== null
        ? new Set([gesture.narrow])
        : selection,
  };
};

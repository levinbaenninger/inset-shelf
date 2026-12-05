/** The drawing as data: marks (pen strokes, lines, arrows, boxes, ellipses, text) in page coordinates, with undo history. */
import { DRAWING_COLORS } from "@shared/drawing-scene";
import type { HexColor } from "@shared/shelf";

/** A point on the drawing page, in CSS pixels from its top-left corner. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The inks, the same list a saved drawing's marks are checked against. */
export const COLORS = DRAWING_COLORS;

export type Color = (typeof COLORS)[number];

/** What a mark is drawn in: a preset ink, which follows the theme, or any colour, which doesn't. */
export type Ink = Color | HexColor;

/** The stroke widths the toolbar offers for lines, pen strokes and shapes, thinnest first, as in Excalidraw. */
export const STROKES = ["thin", "bold", "extra"] as const;

export type Stroke = (typeof STROKES)[number];

/** The text sizes the toolbar offers, smallest first, as in Excalidraw. */
export const SIZES = ["s", "m", "l", "xl"] as const;

export type Size = (typeof SIZES)[number];

export interface PenMark {
  readonly kind: "pen";
  readonly points: readonly Point[];
  readonly color: Ink;
  readonly width: number;
}

export interface SegmentMark {
  readonly kind: "line" | "arrow" | "rect" | "ellipse";
  readonly from: Point;
  readonly to: Point;
  readonly color: Ink;
  readonly width: number;
}

export interface TextMark {
  readonly kind: "text";
  /** The top-left corner of the first line. */
  readonly at: Point;
  readonly text: string;
  readonly color: Ink;
  readonly size: number;
}

/**
 * A numbered map pin, kept with the marks so undo covers it, but never drawn
 * into the saved picture: the shelf keeps pins beside the image and draws
 * them over it. Its number is its place among the pins.
 */
export interface PinMark {
  readonly kind: "pin";
  readonly at: Point;
  readonly label?: string;
}

export type Mark = PenMark | SegmentMark | TextMark | PinMark;

/** In Excalidraw's order: Select, the shapes, the pen, text, then the shelf's own Pin. */
export const TOOLS = [
  "select",
  "rect",
  "ellipse",
  "arrow",
  "line",
  "pen",
  "text",
  "pin",
] as const;

export type Tool = (typeof TOOLS)[number];

/** A line's, pen stroke's or shape's width at each stroke, in screen pixels at the base view: Excalidraw's 1 : 2 : 4. */
export const STROKE_WIDTH: Readonly<Record<Stroke, number>> = {
  bold: 3,
  extra: 6,
  thin: 1.5,
};

/** Text's font size at each size, in screen pixels at the base view. */
export const TEXT_SIZE: Readonly<Record<Size, number>> = {
  l: 28,
  m: 20,
  s: 16,
  xl: 36,
};

/** Line height as a multiple of the font size, shared by the canvas and the text field. */
export const TEXT_LEADING = 1.25;

/**
 * Excalidraw's hand-drawn face (fonts/excalifont), the same on the page and
 * in every export; Inter only for letters it has no glyph for.
 */
export const TEXT_FONT = '"Excalifont", "Inter Variable", sans-serif';

export const fontFor = (size: number): string => `400 ${size}px ${TEXT_FONT}`;

/** Drags shorter than this many screen pixels are clicks, which draw nothing with the drag tools. */
const MIN_DRAG = 2;

/** Whether a mark shows anything: a line or a shape drawn at `scale` screen pixels per drawing unit only once dragged MIN_DRAG pixels. */
export const isVisible = (mark: Mark, scale = 1): boolean => {
  if (mark.kind === "pin") {
    return true;
  }

  if (mark.kind === "pen") {
    return mark.points.length > 0;
  }

  if (mark.kind === "text") {
    return mark.text.trim() !== "";
  }

  return (
    Math.abs(mark.to.x - mark.from.x) * scale >= MIN_DRAG ||
    Math.abs(mark.to.y - mark.from.y) * scale >= MIN_DRAG
  );
};

// History

const HISTORY_LIMIT = 200;

export interface History {
  readonly past: readonly (readonly Mark[])[];
  readonly present: readonly Mark[];
  readonly future: readonly (readonly Mark[])[];
}

export const emptyHistory: History = { future: [], past: [], present: [] };

/** Records a new state; it drops whatever had been undone. */
export const commit = (
  history: History,
  present: readonly Mark[]
): History => ({
  future: [],
  past: [...history.past, history.present].slice(-HISTORY_LIMIT),
  present,
});

/** Changes the latest step in place, so a key held down undoes as one step. */
export const amend = (history: History, present: readonly Mark[]): History => ({
  ...history,
  future: [],
  present,
});

export const addMark = (history: History, mark: Mark): History =>
  commit(history, [...history.present, mark]);

/** Clearing is one more step, so it can be undone. */
export const clearMarks = (history: History): History =>
  history.present.length === 0 ? history : commit(history, []);

export const canUndo = (history: History): boolean => history.past.length > 0;

export const canRedo = (history: History): boolean => history.future.length > 0;

export const undo = (history: History): History => {
  const previous = history.past.at(-1);

  if (previous === undefined) {
    return history;
  }

  return {
    future: [history.present, ...history.future],
    past: history.past.slice(0, -1),
    present: previous,
  };
};

export const redo = (history: History): History => {
  const [next, ...rest] = history.future;

  if (next === undefined) {
    return history;
  }

  return {
    future: rest,
    past: [...history.past, history.present],
    present: next,
  };
};

// Geometry

export interface Arrowhead {
  readonly tip: Point;
  /** Where the shaft stops, so a thick line does not poke through the tip. */
  readonly base: Point;
  readonly left: Point;
  readonly right: Point;
}

/**
 * A head four line widths long, never longer than the arrow itself; null
 * for a zero-length arrow. It is in proportion to the arrow alone, with no
 * fixed size, so an arrow a capped save shrank keeps its shape.
 */
export const arrowhead = (
  from: Point,
  to: Point,
  width: number
): Arrowhead | null => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);

  if (length === 0) {
    return null;
  }

  const ux = dx / length;
  const uy = dy / length;
  const headLength = Math.min(length, width * 4);
  const halfWidth = headLength * 0.6;
  const base = { x: to.x - ux * headLength, y: to.y - uy * headLength };

  return {
    base,
    left: { x: base.x - uy * halfWidth, y: base.y + ux * halfWidth },
    right: { x: base.x + uy * halfWidth, y: base.y - ux * halfWidth },
    tip: to,
  };
};

/** Width of a line of text in CSS pixels at a font size; the page measures with the canvas. */
export type MeasureText = (text: string, size: number) => number;

/** The room a pin takes above and around its tip, in drawing units. */
const PIN_REACH = 26;

const boxAround = (points: readonly Point[], margin: number): Bounds | null => {
  if (points.length === 0) {
    return null;
  }

  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs) - margin;
  const top = Math.min(...ys) - margin;

  return {
    height: Math.max(...ys) + margin - top,
    width: Math.max(...xs) + margin - left,
    x: left,
    y: top,
  };
};

const segmentPoints = (mark: SegmentMark): readonly Point[] => {
  const head =
    mark.kind === "arrow" ? arrowhead(mark.from, mark.to, mark.width) : null;

  return head === null
    ? [mark.from, mark.to]
    : [mark.from, mark.to, head.left, head.right];
};

/** The area a mark paints, including half its stroke. */
export const markBounds = (mark: Mark, measure: MeasureText): Bounds | null => {
  // A pin's head stands above its tip; a blank drawing keeps room for it.
  if (mark.kind === "pin") {
    return {
      height: PIN_REACH,
      width: PIN_REACH,
      x: mark.at.x - PIN_REACH / 2,
      y: mark.at.y - PIN_REACH,
    };
  }

  if (mark.kind === "text") {
    const lines = mark.text.split("\n");
    const widest = Math.max(...lines.map((line) => measure(line, mark.size)));

    return {
      height: lines.length * mark.size * TEXT_LEADING,
      width: widest,
      x: mark.at.x,
      y: mark.at.y,
    };
  }

  const points = mark.kind === "pen" ? mark.points : segmentPoints(mark);

  return boxAround(points, mark.width / 2);
};

/** The box around both, or `b` alone when there is no `a`. */
export const boxUnion = (a: Bounds | null, b: Bounds): Bounds => {
  if (a === null) {
    return b;
  }

  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);

  return {
    height: Math.max(a.y + a.height, b.y + b.height) - y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    x,
    y,
  };
};

export const sketchBounds = (
  marks: readonly Mark[],
  measure: MeasureText
): Bounds | null => {
  let total: Bounds | null = null;

  for (const mark of marks) {
    const box = markBounds(mark, measure);

    if (box !== null) {
      total = boxUnion(total, box);
    }
  }

  return total;
};

export const EXPORT_PADDING = 24;

/** Pixels per drawing unit in a blank page's saved picture; main keeps the picture at this many pixels per DIP. */
export const EXPORT_SCALE = 2;

/**
 * The largest picture a drawing saves: Chromium can't make a canvas past
 * 32,767 pixels a side or about 268 million pixels, and marks drawn far apart
 * on an endless page could ask for one.
 */
export const EXPORT_MAX_SIDE = 16_384;

export const EXPORT_MAX_AREA = 8192 * 8192;

/** The page area to export, the image's size in pixels, and how many pixels a drawing unit takes in it. */
export interface ExportFrame {
  readonly origin: Point;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  /** EXPORT_SCALE, or less for a drawing too large to save at it. */
  readonly scale: number;
}

/**
 * The room a picture saved smaller keeps around its marks, in its pixels:
 * the padding as at full size, and a pin's full height, since main draws
 * the pins at their own size however small the marks were saved.
 */
export const EXPORT_SHRUNK_MARGIN = (EXPORT_PADDING + PIN_REACH) * EXPORT_SCALE;

/**
 * The frame for marks too far apart to save at EXPORT_SCALE: the largest
 * scale at which they, with EXPORT_SHRUNK_MARGIN pixels all round, fit a
 * side and the area a picture may have.
 */
const shrunkFrame = (bounds: Bounds): ExportFrame => {
  const margin = EXPORT_SHRUNK_MARGIN;
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);
  const sum = width + height;
  const product = width * height;

  // (width × scale + 2 margin) × (height × scale + 2 margin) = EXPORT_MAX_AREA, solved for the scale.
  const byArea =
    (Math.sqrt(
      margin * margin * sum * sum -
        product * (4 * margin * margin - EXPORT_MAX_AREA)
    ) -
      margin * sum) /
    product;

  const scale = Math.min(
    (EXPORT_MAX_SIDE - 2 * margin) / width,
    (EXPORT_MAX_SIDE - 2 * margin) / height,
    byArea
  );

  return {
    origin: { x: bounds.x - margin / scale, y: bounds.y - margin / scale },
    pixelHeight: Math.floor(height * scale + 2 * margin),
    pixelWidth: Math.floor(width * scale + 2 * margin),
    scale,
  };
};

/** Trims to every mark plus padding, rounded out to whole page pixels; null when nothing is drawn. */
export const exportFrame = (
  marks: readonly Mark[],
  measure: MeasureText
): ExportFrame | null => {
  const bounds = sketchBounds(marks, measure);

  if (bounds === null) {
    return null;
  }

  const left = Math.floor(bounds.x - EXPORT_PADDING);
  const top = Math.floor(bounds.y - EXPORT_PADDING);
  const width = Math.ceil(bounds.x + bounds.width + EXPORT_PADDING) - left;
  const height = Math.ceil(bounds.y + bounds.height + EXPORT_PADDING) - top;

  const fits =
    width * EXPORT_SCALE <= EXPORT_MAX_SIDE &&
    height * EXPORT_SCALE <= EXPORT_MAX_SIDE &&
    width * height * EXPORT_SCALE * EXPORT_SCALE <= EXPORT_MAX_AREA;

  if (!fits) {
    return shrunkFrame(bounds);
  }

  return {
    origin: { x: left, y: top },
    pixelHeight: height * EXPORT_SCALE,
    pixelWidth: width * EXPORT_SCALE,
    scale: EXPORT_SCALE,
  };
};

/** A mark with every point taken `about` a point and scaled by `factor`, its stroke or size too. */
const scaleMark = (mark: Mark, about: Point, factor: number): Mark => {
  const to = (point: Point): Point => ({
    x: (point.x - about.x) * factor,
    y: (point.y - about.y) * factor,
  });

  if (mark.kind === "pin") {
    return { ...mark, at: to(mark.at) };
  }

  if (mark.kind === "text") {
    return { ...mark, at: to(mark.at), size: mark.size * factor };
  }

  if (mark.kind === "pen") {
    return { ...mark, points: mark.points.map(to), width: mark.width * factor };
  }

  return {
    ...mark,
    from: to(mark.from),
    to: to(mark.to),
    width: mark.width * factor,
  };
};

/**
 * The marks as a blank page's saved picture holds them, in its DIP
 * (pixels / EXPORT_SCALE): its corner is their origin, and a picture saved
 * smaller than EXPORT_SCALE has them shrunk to match, so they open again
 * where the picture has them.
 */
export const framedMarks = (
  marks: readonly Mark[],
  frame: ExportFrame
): readonly Mark[] =>
  marks.map((mark) =>
    scaleMark(mark, frame.origin, frame.scale / EXPORT_SCALE)
  );

// The page's view

/**
 * Where the page shows the drawing: a drawing point p appears at
 * origin + p × scale. A blank page shows it as is; an image is drawn on in
 * its own DIP, so the marks stay on it when the window changes size.
 */
export interface PageView {
  readonly origin: Point;
  readonly scale: number;
}

export const PLAIN_VIEW: PageView = { origin: { x: 0, y: 0 }, scale: 1 };

export const toDrawing = (view: PageView, point: Point): Point => ({
  x: (point.x - view.origin.x) / view.scale,
  y: (point.y - view.origin.y) / view.scale,
});

export const toPage = (view: PageView, point: Point): Point => ({
  x: view.origin.x + point.x * view.scale,
  y: view.origin.y + point.y * view.scale,
});

/** Whether a point of the drawing is on an image of this size, its edges included: only there does a new mark, words or a pin start. */
export const isOnImage = (
  image: { readonly width: number; readonly height: number },
  point: Point
): boolean =>
  point.x >= 0 &&
  point.x <= image.width &&
  point.y >= 0 &&
  point.y <= image.height;

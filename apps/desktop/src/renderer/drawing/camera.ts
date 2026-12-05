/**
 * Where the window looks at the drawing, as in Excalidraw: panned and zoomed
 * over the page's base view (the image's fit, or 100% on a blank page). It is
 * never saved and never a step of the history.
 */
import { toDrawing } from "./sketch";
import type { Bounds, PageView, Point } from "./sketch";

/** A page pixel p of the base view shows at pan + zoom × p. */
export interface Camera {
  readonly pan: Point;
  readonly zoom: number;
}

/** The base view as it is: the image fitted, or a blank page at 100%. */
export const HOME: Camera = { pan: { x: 0, y: 0 }, zoom: 1 };

/** Excalidraw's range, as screen pixels per drawing unit: 10% to 3000%. */
export const MIN_SCALE = 0.1;

export const MAX_SCALE = 30;

/** How far ⇧1 may zoom out past 10% to fit a drawing that wide: 1%, the least the percentage can show. */
export const FIT_MIN_SCALE = 0.01;

/** One step of ⌘+, ⌘- and the zoom buttons. */
export const ZOOM_STEP = 1.1;

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/**
 * The page's size and its base view: the image fitted, or a blank page at
 * 100%. New and restyled marks are sized by the base view's scale, so a
 * stroke drawn zoomed in is as wide in the drawing as one drawn at 100%.
 */
export interface Layout extends Viewport {
  readonly base: PageView;
}

export const viewOf = (base: PageView, camera: Camera): PageView => ({
  origin: {
    x: camera.pan.x + camera.zoom * base.origin.x,
    y: camera.pan.y + camera.zoom * base.origin.y,
  },
  scale: camera.zoom * base.scale,
});

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

/** A scale kept between 10% and 3000%, or at `now` when ⇧1 left it below 10%, so the next step goes on from there. */
const keptScale = (scale: number, now: number): number =>
  clamp(scale, Math.min(MIN_SCALE, now), MAX_SCALE);

/** The zoom `factor` times this one, kept between 10% and 3000% of the drawing's size, with the drawing under `at` (a page pixel) staying under it. */
export const zoomAt = (
  base: PageView,
  camera: Camera,
  at: Point,
  factor: number
): Camera => {
  const now = camera.zoom * base.scale;
  const zoom = keptScale(now * factor, now) / base.scale;

  const kept = zoom / camera.zoom;

  return {
    pan: {
      x: at.x - (at.x - camera.pan.x) * kept,
      y: at.y - (at.y - camera.pan.y) * kept,
    },
    zoom,
  };
};

/** Back to the base view's size, the image's fit or 100%, about `at`. */
export const resetZoom = (camera: Camera, at: Point): Camera => ({
  pan: {
    x: at.x - (at.x - camera.pan.x) / camera.zoom,
    y: at.y - (at.y - camera.pan.y) / camera.zoom,
  },
  zoom: 1,
});

export const panBy = (camera: Camera, dx: number, dy: number): Camera => ({
  pan: { x: camera.pan.x + dx, y: camera.pan.y + dy },
  zoom: camera.zoom,
});

/** How much a wheel turn with ⌘ or Ctrl, or a pinch, zooms: a notch of a mouse wheel about 10%, a pinch a little at a time. */
export const wheelZoom = (deltaY: number): number =>
  Math.exp(-clamp(deltaY, -10, 10) / 100);

/** The camera that shows the drawing at `scale`, its point `point` at the page pixel `at`. */
const showAt = (
  base: PageView,
  scale: number,
  point: Point,
  at: Point
): Camera => {
  const zoom = scale / base.scale;

  return {
    pan: {
      x: at.x - scale * point.x - zoom * base.origin.x,
      y: at.y - scale * point.y - zoom * base.origin.y,
    },
    zoom,
  };
};

/**
 * Everything in `content` (drawing units) in the middle of the viewport,
 * `padding` page pixels from its edges, as Excalidraw's Shift+1 does: never
 * larger than 100%, and below 10% only as far as the drawing needs, down to 1%.
 */
export const fitTo = (
  base: PageView,
  content: Bounds,
  viewport: Viewport,
  padding: number
): Camera => {
  const room = {
    height: Math.max(1, viewport.height - 2 * padding),
    width: Math.max(1, viewport.width - 2 * padding),
  };

  const scale = clamp(
    Math.min(
      content.width > 0 ? room.width / content.width : MAX_SCALE,
      content.height > 0 ? room.height / content.height : MAX_SCALE
    ),
    FIT_MIN_SCALE,
    1
  );

  return showAt(
    base,
    scale,
    { x: content.x + content.width / 2, y: content.y + content.height / 2 },
    { x: viewport.width / 2, y: viewport.height / 2 }
  );
};

const sameView = (a: PageView, b: PageView): boolean =>
  a.scale === b.scale && a.origin.x === b.origin.x && a.origin.y === b.origin.y;

/**
 * The camera after the base view changed from `before` to `after`, as when
 * the window resizes and the image fits it anew: zoomed or panned, the
 * drawing keeps its size on screen and the point in the middle of the
 * window stays in the middle. At home it stays home, so the image keeps
 * fitting the window.
 */
export const rebase = (
  camera: Camera,
  before: Layout,
  after: Layout
): Camera => {
  const home =
    camera.zoom === HOME.zoom &&
    camera.pan.x === HOME.pan.x &&
    camera.pan.y === HOME.pan.y;

  if (home || sameView(before.base, after.base)) {
    return camera;
  }

  const view = viewOf(before.base, camera);

  return showAt(
    after.base,
    keptScale(view.scale, view.scale),
    toDrawing(view, { x: before.width / 2, y: before.height / 2 }),
    { x: after.width / 2, y: after.height / 2 }
  );
};

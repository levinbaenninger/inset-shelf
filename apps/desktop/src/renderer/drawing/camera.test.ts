import { describe, expect, it } from "vite-plus/test";

import {
  FIT_MIN_SCALE,
  fitTo,
  HOME,
  MAX_SCALE,
  MIN_SCALE,
  panBy,
  rebase,
  resetZoom,
  viewOf,
  wheelZoom,
  ZOOM_STEP,
  zoomAt,
} from "./camera";
import { PLAIN_VIEW, toDrawing, toPage } from "./sketch";
import type { PageView } from "./sketch";

/** An image fitted at half its size, 40 px in and 24 px down. */
const fitted: PageView = { origin: { x: 40, y: 24 }, scale: 0.5 };

const near = (actual: { x: number; y: number }) => ({
  x: Math.round(actual.x * 1000) / 1000 + 0,
  y: Math.round(actual.y * 1000) / 1000 + 0,
});

describe(viewOf, () => {
  it("shows the base view as it is at home", () => {
    expect(viewOf(fitted, HOME)).toStrictEqual(fitted);
    expect(viewOf(PLAIN_VIEW, HOME)).toStrictEqual(PLAIN_VIEW);
  });

  it("moves the drawing with a pan, by the page pixels panned", () => {
    const view = viewOf(fitted, panBy(HOME, 30, -10));

    expect(toPage(view, { x: 0, y: 0 })).toStrictEqual({ x: 70, y: 14 });
  });
});

describe(zoomAt, () => {
  it("keeps the drawing under the pointer where it is", () => {
    const at = { x: 300, y: 200 };
    const before = toDrawing(viewOf(fitted, HOME), at);
    const zoomed = zoomAt(fitted, panBy(HOME, 15, 5), at, 2.5);

    expect(viewOf(fitted, zoomed).scale).toBe(1.25);
    expect(near(toDrawing(viewOf(fitted, zoomed), at))).toStrictEqual(
      near(toDrawing(viewOf(fitted, panBy(HOME, 15, 5)), at))
    );
    expect(before).not.toStrictEqual(toDrawing(viewOf(fitted, zoomed), at));
  });

  it("stops at 10% and 3000% of the drawing's own size, whatever the fit", () => {
    const at = { x: 0, y: 0 };

    expect([
      viewOf(fitted, zoomAt(fitted, HOME, at, 1000)).scale,
      viewOf(fitted, zoomAt(fitted, HOME, at, 0.001)).scale,
      viewOf(PLAIN_VIEW, zoomAt(PLAIN_VIEW, HOME, at, 1000)).scale,
    ]).toStrictEqual([MAX_SCALE, MIN_SCALE, MAX_SCALE]);
  });
});

describe(resetZoom, () => {
  it("restores the fit, back where it was, after zooming about the same point", () => {
    const at = { x: 220, y: 140 };
    const zoomed = zoomAt(fitted, zoomAt(fitted, HOME, at, 3), at, 1.7);

    const reset = resetZoom(zoomed, at);

    expect({ pan: near(reset.pan), zoom: reset.zoom }).toStrictEqual(HOME);
  });

  it("keeps the drawing under the point it zooms about", () => {
    const at = { x: 400, y: 300 };
    const camera = zoomAt(fitted, panBy(HOME, -500, 80), { x: 10, y: 10 }, 4);
    const reset = resetZoom(camera, at);

    expect(reset.zoom).toBe(1);
    expect(near(toDrawing(viewOf(fitted, reset), at))).toStrictEqual(
      near(toDrawing(viewOf(fitted, camera), at))
    );
  });
});

describe(fitTo, () => {
  const viewport = { height: 600, width: 800 };

  it("centres the content inside the padding, at the largest size that fits", () => {
    const content = { height: 1000, width: 4000, x: -2000, y: 300 };
    const view = viewOf(PLAIN_VIEW, fitTo(PLAIN_VIEW, content, viewport, 50));

    expect([
      view.scale,
      near(toPage(view, { x: -2000, y: 300 })),
      near(toPage(view, { x: 2000, y: 1300 })),
    ]).toStrictEqual([0.175, { x: 50, y: 212.5 }, { x: 750, y: 387.5 }]);
  });

  it("zooms out past 10% for a drawing too wide for the window at 10%, as far as 1%", () => {
    const wide = { height: 100, width: 70_000, x: 0, y: 0 };
    const huge = { height: 100, width: 10_000_000, x: 0, y: 0 };

    const view = viewOf(PLAIN_VIEW, fitTo(PLAIN_VIEW, wide, viewport, 50));

    expect([
      view.scale,
      near(toPage(view, { x: 0, y: 0 })).x,
      near(toPage(view, { x: 70_000, y: 0 })).x,
      viewOf(PLAIN_VIEW, fitTo(PLAIN_VIEW, huge, viewport, 50)).scale,
    ]).toStrictEqual([0.01, 50, 750, FIT_MIN_SCALE]);
  });

  it("zooms on from a fit below 10% a step at a time, never jumping to 10%", () => {
    const at = { x: 400, y: 300 };
    const wide = { height: 100, width: 35_000, x: 0, y: 0 };
    const fit = fitTo(PLAIN_VIEW, wide, viewport, 50);

    expect([
      viewOf(PLAIN_VIEW, zoomAt(PLAIN_VIEW, fit, at, ZOOM_STEP)).scale,
      viewOf(PLAIN_VIEW, zoomAt(PLAIN_VIEW, fit, at, 1 / ZOOM_STEP)).scale,
    ]).toStrictEqual([0.02 * ZOOM_STEP, 0.02]);
  });

  it("never zooms past 100%, so a small sketch shows at its own size, in the middle", () => {
    const view = viewOf(
      fitted,
      fitTo(fitted, { height: 0, width: 20, x: 10, y: 10 }, viewport, 50)
    );

    expect([view.scale, near(toPage(view, { x: 20, y: 10 }))]).toStrictEqual([
      1,
      { x: 400, y: 300 },
    ]);
  });
});

describe(rebase, () => {
  const before = { base: fitted, height: 600, width: 800 };

  /** The window made smaller: the image fits at a third of its size now. */
  const after = {
    base: { origin: { x: 20, y: 30 }, scale: 1 / 3 },
    height: 400,
    width: 500,
  };

  it("keeps a zoomed drawing's size on screen and the middle of the window on the same point", () => {
    const camera = zoomAt(fitted, panBy(HOME, -40, 25), { x: 300, y: 200 }, 6);
    const moved = rebase(camera, before, after);

    expect([
      viewOf(after.base, moved).scale,
      near(toDrawing(viewOf(after.base, moved), { x: 250, y: 200 })),
    ]).toStrictEqual([
      viewOf(fitted, camera).scale,
      near(toDrawing(viewOf(fitted, camera), { x: 400, y: 300 })),
    ]);
  });

  it("stays at 3000% when zoomed as far in as it goes, rather than growing with the new fit", () => {
    const camera = zoomAt(fitted, HOME, { x: 400, y: 300 }, 1000);

    expect(viewOf(after.base, rebase(camera, before, after)).scale).toBe(
      MAX_SCALE
    );
  });

  it("stays home, so an image that is not zoomed keeps fitting the window", () => {
    expect(rebase(HOME, before, after)).toBe(HOME);
  });

  it("changes nothing when the base view stays, as on a blank page", () => {
    const camera = panBy(HOME, 30, 40);

    expect(rebase(camera, before, { ...before, height: 300, width: 300 })).toBe(
      camera
    );
  });
});

describe(wheelZoom, () => {
  it("zooms in for a wheel turned up and out for one turned down, a mouse notch by about 10%", () => {
    expect([
      wheelZoom(-100) > 1,
      wheelZoom(100) < 1,
      Math.round(wheelZoom(-100) * 100),
      wheelZoom(0),
    ]).toStrictEqual([true, true, 111, 1]);
  });
});

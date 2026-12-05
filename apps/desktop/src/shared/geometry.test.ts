import { describe, expect, it } from "vite-plus/test";

import {
  CAPTURE_SHADOW_PAD_DIP,
  CAPTURE_WIDTH_DIP,
  captureWindowBounds,
  dockedBeside,
  dockShelf,
  draggedFrom,
  keepInside,
  noticeBesidePointer,
  noticeInWindowCorner,
  placeShotCard,
  pt,
  rect,
  SCREENSHOT_CARD_WIDTH_DIP,
  SCREENSHOT_COMPOSER_WIDTH_DIP,
  SCREENSHOT_GAP_DIP,
  SCREENSHOT_MAX_HEIGHT_DIP,
  SCREENSHOT_MIN_HEIGHT_DIP,
  SCREENSHOT_PAD_DIP,
  SCREENSHOT_PANE_GAP_DIP,
  screenshotCardHeight,
  screenshotWindowBounds,
  size,
  viewerImageRect,
  viewerWindowSize,
  WINDOWS_FRAME_INSET_DIP,
  workAreaOf,
} from "./geometry";
import type { Rect } from "./geometry";

const within = (inner: Rect<"screen">, outer: Rect<"screen">): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

describe(dockShelf, () => {
  const work = rect<"screen">(0, 25, 1440, 850);

  it("docks beside the right edge of the window, centred on its height, 620 tall", () => {
    expect(dockShelf(rect<"screen">(100, 100, 800, 600), work)).toStrictEqual(
      rect(908, 90, 340, 620)
    );
  });

  it("centres the shelf on a taller window", () => {
    expect(dockShelf(rect<"screen">(100, 25, 800, 850), work)).toStrictEqual(
      rect(908, 140, 340, 620)
    );
  });

  it("docks to the left when there is no room on the right", () => {
    expect(dockShelf(rect<"screen">(500, 100, 900, 600), work)).toStrictEqual(
      rect(152, 90, 340, 620)
    );
  });

  it("sits inside the right edge of a window that fills the screen, centred, 620 tall", () => {
    expect(dockShelf(rect<"screen">(0, 25, 1440, 850), work)).toStrictEqual(
      rect(1092, 140, 340, 620)
    );
  });

  it("keeps a gap at the top and bottom inside a short full-screen window", () => {
    expect(
      dockShelf(
        rect<"screen">(0, 25, 1440, 500),
        rect<"screen">(0, 25, 1440, 500)
      )
    ).toStrictEqual(rect(1092, 33, 340, 484));
  });

  describe("with the invisible frame of a Windows window", () => {
    const desktop = rect<"screen">(0, 0, 1920, 1032);

    it("leaves the gap beside the visible edge", () => {
      expect(
        dockShelf(
          rect<"screen">(200, 120, 900, 640),
          desktop,
          WINDOWS_FRAME_INSET_DIP
        )
      ).toStrictEqual(rect(1101, 127, 340, 620));
    });

    it("leaves the gap before the visible edge", () => {
      expect(
        dockShelf(
          rect<"screen">(1000, 100, 800, 600),
          desktop,
          WINDOWS_FRAME_INSET_DIP
        )
      ).toStrictEqual(rect(659, 87, 340, 620));
    });

    it("sits inside a maximized window, whose bounds overhang the screen", () => {
      expect(
        dockShelf(
          rect<"screen">(-8, -8, 1936, 1048),
          desktop,
          WINDOWS_FRAME_INSET_DIP
        )
      ).toStrictEqual(rect(1572, 206, 340, 620));
    });
  });

  it("keeps a short window's shelf at the one height, on screen", () => {
    expect(dockShelf(rect<"screen">(100, 700, 400, 120), work)).toStrictEqual(
      rect(508, 255, 340, 620)
    );
  });

  it("opens at the right without a window, centred on the screen's height", () => {
    expect(dockShelf(null, work)).toStrictEqual(rect(1092, 140, 340, 620));
  });

  it("docks beside a window half off the left edge", () => {
    expect(dockShelf(rect<"screen">(-400, 100, 800, 600), work)).toStrictEqual(
      rect(408, 90, 340, 620)
    );
  });

  it("docks beside a window on a display left of the main one", () => {
    expect(
      dockShelf(
        rect<"screen">(-1800, 100, 800, 600),
        rect<"screen">(-1920, 0, 1920, 1040)
      )
    ).toStrictEqual(rect(-992, 90, 340, 620));
  });

  it.each([
    [
      "a minimized Windows window, parked off every display",
      rect<"screen">(-32_000, -32_000, 160, 28),
    ],
    ["a window left of the work area", rect<"screen">(-2000, 100, 800, 600)],
    ["a window right of the work area", rect<"screen">(33_000, 100, 800, 600)],
    ["a window above the work area", rect<"screen">(100, -5000, 800, 600)],
    ["a window below the work area", rect<"screen">(100, 5000, 800, 600)],
  ])("stays inside the work area beside %s", (_name, target) => {
    const desktop = rect<"screen">(0, 0, 1920, 1032);

    expect(
      within(dockShelf(target, desktop, WINDOWS_FRAME_INSET_DIP), desktop)
    ).toBeTruthy();
    expect(within(dockShelf(target, work), work)).toBeTruthy();
  });

  it("opens at one height however it was opened", () => {
    const heights = [
      null,
      rect<"screen">(100, 100, 800, 600),
      rect<"screen">(100, 25, 800, 850),
      rect<"screen">(300, 200, 500, 420),
      rect<"screen">(0, 25, 1440, 850),
    ].map((target) => dockShelf(target, work).height);

    expect(new Set(heights)).toStrictEqual(new Set([620]));
  });
});

describe(draggedFrom, () => {
  const placed = rect<"screen">(1000, 140, 340, 620);

  it("ignores the pixel or two Windows rounds a placed window by", () => {
    expect(draggedFrom(placed, rect(1002, 139, 340, 620))).toBeFalsy();
  });

  it("counts a move further than that as a drag", () => {
    expect(draggedFrom(placed, rect(600, 140, 340, 620))).toBeTruthy();
    expect(draggedFrom(placed, rect(1000, 300, 340, 620))).toBeTruthy();
  });

  it("does not count a resize from the bottom right as a drag", () => {
    expect(draggedFrom(placed, rect(1000, 140, 420, 700))).toBeFalsy();
  });
});

describe(keepInside, () => {
  const work = rect<"screen">(0, 25, 1440, 850);

  it("keeps a shelf that is whole on the screen where it was left", () => {
    const left = rect<"screen">(200, 100, 360, 500);

    expect(keepInside(left, work)).toStrictEqual(left);
  });

  it("moves a shelf that hangs off an edge back inside, at its size", () => {
    expect(keepInside(rect(1300, 600, 340, 620), work)).toStrictEqual(
      rect(1100, 255, 340, 620)
    );
  });

  it("brings a shelf left on a screen that is gone onto this one", () => {
    const placed = keepInside(rect(-2000, 100, 340, 620), work);

    expect(placed).toStrictEqual(rect(0, 100, 340, 620));
    expect(within(placed, work)).toBeTruthy();
  });

  it("shrinks a shelf taller than a smaller screen", () => {
    const small = rect<"screen">(0, 0, 1280, 500);

    expect(keepInside(rect(10, 10, 340, 620), small)).toStrictEqual(
      rect(10, 0, 340, 500)
    );
  });
});

describe(dockedBeside, () => {
  const work = rect<"screen">(0, 25, 1440, 850);
  const target = rect<"screen">(100, 100, 800, 600);

  it("accepts the shelf centred on the window, 620 tall", () => {
    expect(dockedBeside(rect(908, 90, 340, 620), target, work)).toBeTruthy();
  });

  it("rejects a shelf lower than the centre when the centre fits the screen", () => {
    expect(dockedBeside(rect(908, 500, 340, 620), target, work)).toBeFalsy();
  });

  it("rejects a shelf higher than the centre", () => {
    expect(dockedBeside(rect(908, 30, 340, 620), target, work)).toBeFalsy();
  });

  it("accepts the shelf held at the top edge of the work area when the centre would leave it", () => {
    expect(
      dockedBeside(
        rect(908, 25, 340, 620),
        rect<"screen">(100, 25, 800, 300),
        work
      )
    ).toBeTruthy();
  });

  it("accepts the shelf held at the bottom edge of the work area", () => {
    expect(
      dockedBeside(
        rect(908, 255, 340, 620),
        rect<"screen">(100, 700, 800, 175),
        work
      )
    ).toBeTruthy();
  });

  it("takes the shelf's height from the work area on a screen too short for 620", () => {
    const short = rect<"screen">(0, 25, 1280, 575);

    expect(
      dockedBeside(
        rect(908, 25, 340, 559),
        rect<"screen">(100, 100, 800, 400),
        short
      )
    ).toBeTruthy();
    expect(
      dockedBeside(
        rect(908, 25, 340, 620),
        rect<"screen">(100, 100, 800, 400),
        short
      )
    ).toBeFalsy();
  });

  it("rejects a shelf that isn't beside the window", () => {
    expect(dockedBeside(rect(950, 90, 340, 620), target, work)).toBeFalsy();
  });
});

describe(workAreaOf, () => {
  const main = rect<"screen">(0, 0, 1920, 1032);
  const left = rect<"screen">(-1920, 0, 1920, 1080);

  it("is none for a minimized Windows window, parked off every display", () => {
    expect(
      workAreaOf(rect(-32_000, -32_000, 160, 28), [main, left])
    ).toBeNull();
  });

  it("is none for a window that only touches a display's edge", () => {
    expect(workAreaOf(rect(1920, 100, 800, 600), [main])).toBeNull();
  });

  it("is none for a window without a size", () => {
    expect(workAreaOf(rect(100, 100, 0, 0), [main])).toBeNull();
  });

  it("is the display a window half off its left edge shows on", () => {
    expect(workAreaOf(rect(-400, 100, 800, 600), [main])).toStrictEqual(main);
  });

  it("is the display left of the main one for a window there", () => {
    expect(workAreaOf(rect(-1800, 100, 800, 600), [main, left])).toStrictEqual(
      left
    );
  });

  it("is the display that holds most of a window across two", () => {
    expect(workAreaOf(rect(-600, 100, 800, 600), [main, left])).toStrictEqual(
      left
    );
    expect(workAreaOf(rect(-200, 100, 800, 600), [main, left])).toStrictEqual(
      main
    );
  });

  it("is the display a maximized window fills, though its border overhangs the next", () => {
    expect(workAreaOf(rect(-8, -8, 1936, 1048), [left, main])).toStrictEqual(
      main
    );
  });
});

describe(placeShotCard, () => {
  // The card's window, composer included, is 626 wide and 216 tall for a card 200 tall.
  const card = 200;
  const main = rect<"screen">(0, 0, 1920, 1032);
  const left = rect<"screen">(-1920, 0, 1920, 1080);

  it("sits left of the shelf, its bottom on the shelf's", () => {
    expect(
      placeShotCard(card, rect(1101, 127, 340, 620), [main], main)
    ).toStrictEqual(rect(463, 531, 626, 216));
  });

  it("sits right of a shelf with no room on its left", () => {
    expect(
      placeShotCard(card, rect(0, 127, 340, 620), [main], main)
    ).toStrictEqual(rect(352, 531, 626, 216));
  });

  it("sits beside a shelf on a display left of the main one", () => {
    expect(
      placeShotCard(card, rect(-992, 90, 340, 620), [main, left], main)
    ).toStrictEqual(rect(-1630, 494, 626, 216));
  });

  it("sits in the bottom right corner under the pointer without a shelf", () => {
    expect(placeShotCard(card, null, [main, left], left)).toStrictEqual(
      rect(-638, 852, 626, 216)
    );
  });

  it("sits under the pointer when the shelf is off every display", () => {
    expect(
      placeShotCard(card, rect(-31_983, 206, 340, 620), [main, left], main)
    ).toStrictEqual(rect(1282, 804, 626, 216));
  });

  it.each([
    ["flush with the right edge", rect<"screen">(260, 100, 340, 620)],
    ["flush with the left edge", rect<"screen">(0, 100, 340, 620)],
    ["partly off the right edge", rect<"screen">(400, 100, 340, 620)],
    ["partly below the bottom edge", rect<"screen">(260, 400, 340, 620)],
    ["partly above the top edge", rect<"screen">(260, -500, 340, 620)],
  ])("stays on a narrow display beside a shelf %s", (_name, shelf) => {
    const narrow = rect<"screen">(0, 0, 600, 800);

    expect(
      within(placeShotCard(card, shelf, [narrow], narrow), narrow)
    ).toBeTruthy();
  });
});

describe(noticeBesidePointer, () => {
  const notice = size<"screen">(320, 64);
  const ultrawide = rect<"screen">(0, 25, 5120, 1415);

  it("shows below and to the right of the pointer, anywhere on a wide screen", () => {
    expect(noticeBesidePointer(pt(900, 700), notice, ultrawide)).toStrictEqual(
      rect(912, 712, 320, 64)
    );
  });

  it("flips to the left and above near the screen's right and bottom edges", () => {
    expect(
      noticeBesidePointer(pt(5000, 1400), notice, ultrawide)
    ).toStrictEqual(rect(4668, 1324, 320, 64));
  });

  it("stays on a display left of the main one", () => {
    const left = rect<"screen">(-1920, 0, 1920, 1080);

    expect(noticeBesidePointer(pt(-1910, 5), notice, left)).toStrictEqual(
      rect(-1898, 17, 320, 64)
    );
  });
});

describe(viewerImageRect, () => {
  it("shows a small image at its own size, centred above the toolbar", () => {
    expect(viewerImageRect(size(800, 600), size(400, 200))).toStrictEqual({
      height: 200,
      scale: 1,
      width: 400,
      x: 200,
      y: 24 + (600 - 24 - 76 - 200) / 2,
    });
  });

  it("scales a large image down to the room it has", () => {
    const placed = viewerImageRect(size(548, 600), size(1000, 500));

    expect(placed.scale).toBeCloseTo(0.5);
    expect(placed.width).toBeCloseTo(500);
    expect(placed.x).toBeCloseTo(24);
  });
});

describe(viewerWindowSize, () => {
  const work = rect<"screen">(0, 0, 1920, 1032);

  it("fits the image at its own size with the header and margins", () => {
    expect(viewerWindowSize(size(1000, 500), work)).toStrictEqual({
      height: 500 + 48 + 24 + 76,
      width: 1048,
    });
  });

  it("stays between the smallest window and 90% of the work area", () => {
    expect(viewerWindowSize(size(100, 50), work)).toStrictEqual({
      height: 360,
      width: 680,
    });
    expect(viewerWindowSize(size(4000, 3000), work)).toStrictEqual({
      height: 929,
      width: 1728,
    });
  });
});

describe(noticeInWindowCorner, () => {
  const workArea = rect<"screen">(0, 25, 1440, 875);
  const pill = size<"screen">(260, 44);

  it("sits 12 in from the window's bottom-right corner", () => {
    expect(
      noticeInWindowCorner(rect(100, 100, 800, 600), pill, workArea)
    ).toStrictEqual(rect(628, 644, 260, 44));
  });

  it("stays inside the work area when the window reaches past it", () => {
    expect(
      noticeInWindowCorner(rect(900, 500, 800, 600), pill, workArea)
    ).toStrictEqual(rect(1180, 856, 260, 44));
  });

  it("takes the work area's corner without a window", () => {
    expect(noticeInWindowCorner(null, pill, workArea)).toStrictEqual(
      rect(1168, 844, 260, 44)
    );
  });
});

describe(captureWindowBounds, () => {
  const work = rect<"screen">(0, 25, 1440, 850);

  it("centres horizontally in the upper third of the work area", () => {
    const totalWidth = CAPTURE_WIDTH_DIP + 2 * CAPTURE_SHADOW_PAD_DIP;

    expect(captureWindowBounds(180, work)).toStrictEqual(
      rect(
        Math.round((1440 - totalWidth) / 2),
        Math.round(25 + (850 - 260) * 0.28),
        totalWidth,
        180
      )
    );
  });

  it("clamps width and vertical placement inside a small work area", () => {
    const small = rect<"screen">(10, 20, 360, 220);

    expect(captureWindowBounds(200, small)).toStrictEqual(
      rect(10, 40, 360, 200)
    );
  });
});

describe(screenshotCardHeight, () => {
  it("clamps the card height between min and max bounds", () => {
    expect(screenshotCardHeight(1000, 100)).toBe(SCREENSHOT_MIN_HEIGHT_DIP);
    expect(screenshotCardHeight(100, 1000)).toBe(SCREENSHOT_MAX_HEIGHT_DIP);
    expect(screenshotCardHeight(280, 230)).toBe(230);
  });
});

describe(screenshotWindowBounds, () => {
  const work = rect<"screen">(0, 25, 1440, 850);

  const totalWidth =
    SCREENSHOT_CARD_WIDTH_DIP +
    SCREENSHOT_PANE_GAP_DIP +
    SCREENSHOT_COMPOSER_WIDTH_DIP +
    2 * SCREENSHOT_PAD_DIP;

  it("places to the left of the shelf when there is room, bottom-aligned", () => {
    const shelf = rect<"screen">(1092, 140, 340, 620);

    expect(screenshotWindowBounds(220, shelf, work)).toStrictEqual(
      rect(
        1092 - totalWidth - SCREENSHOT_GAP_DIP,
        140 + 620 - (220 + 2 * SCREENSHOT_PAD_DIP),
        totalWidth,
        220 + 2 * SCREENSHOT_PAD_DIP
      )
    );
  });

  it("flips to the right of the shelf when the left edge has no room", () => {
    const shelf = rect<"screen">(100, 140, 340, 620);

    expect(screenshotWindowBounds(220, shelf, work)).toStrictEqual(
      rect(
        100 + 340 + SCREENSHOT_GAP_DIP,
        140 + 620 - (220 + 2 * SCREENSHOT_PAD_DIP),
        totalWidth,
        220 + 2 * SCREENSHOT_PAD_DIP
      )
    );
  });

  it("places at the bottom-right of the work area when the shelf is hidden", () => {
    expect(screenshotWindowBounds(220, null, work)).toStrictEqual(
      rect(
        1440 - totalWidth - SCREENSHOT_GAP_DIP,
        25 + 850 - (220 + 2 * SCREENSHOT_PAD_DIP) - SCREENSHOT_GAP_DIP,
        totalWidth,
        220 + 2 * SCREENSHOT_PAD_DIP
      )
    );
  });
});

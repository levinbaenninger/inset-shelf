import { parseSceneFile, sceneFileText } from "@shared/drawing-scene";
import type { StrokeMark } from "@shared/drawing-scene";
import { PIN_BOX } from "@shared/pin-shape";
import { describe, expect, it } from "vite-plus/test";

import {
  addMark,
  amend,
  arrowhead,
  commit,
  canRedo,
  canUndo,
  clearMarks,
  emptyHistory,
  EXPORT_PADDING,
  EXPORT_MAX_AREA,
  EXPORT_MAX_SIDE,
  EXPORT_SCALE,
  EXPORT_SHRUNK_MARGIN,
  exportFrame,
  framedMarks,
  isVisible,
  PLAIN_VIEW,
  redo,
  markBounds,
  sketchBounds,
  TEXT_LEADING,
  toDrawing,
  toPage,
  undo,
} from "./sketch";
import type { Mark, Point, SegmentMark } from "./sketch";

const line = (x: number): SegmentMark => ({
  color: "ink",
  from: { x, y: 0 },
  kind: "line",
  to: { x: x + 10, y: 0 },
  width: 2,
});

const tenths = (point: Point | undefined): Point | undefined =>
  point && {
    x: Math.round(point.x * 10) / 10,
    y: Math.round(point.y * 10) / 10,
  };

/** Every character is half the font size wide. */
const measure = (text: string, size: number): number =>
  (text.length * size) / 2;

describe("history", () => {
  it("adds marks and undoes them in order", () => {
    const one = addMark(emptyHistory, line(0));
    const two = addMark(one, line(20));

    expect(two.present).toStrictEqual([line(0), line(20)]);
    expect(canUndo(two)).toBeTruthy();
    expect(canRedo(two)).toBeFalsy();
    expect(undo(two).present).toStrictEqual([line(0)]);
    expect(undo(undo(two)).present).toStrictEqual([]);
  });

  it("redoes what was undone, and a new mark drops the redo", () => {
    const two = addMark(addMark(emptyHistory, line(0)), line(20));
    const back = undo(two);

    expect(canRedo(back)).toBeTruthy();
    expect(redo(back)).toStrictEqual(two);
    expect(canRedo(addMark(back, line(40)))).toBeFalsy();
  });

  it("leaves the history alone when there is nothing to undo or redo", () => {
    expect(undo(emptyHistory)).toBe(emptyHistory);
    expect(redo(emptyHistory)).toBe(emptyHistory);
  });

  it("makes clearing undoable, and skips clearing an empty page", () => {
    const drawn = addMark(addMark(emptyHistory, line(0)), line(20));
    const cleared = clearMarks(drawn);

    expect(cleared.present).toStrictEqual([]);
    expect(undo(cleared).present).toStrictEqual(drawn.present);
    expect(clearMarks(emptyHistory)).toBe(emptyHistory);
  });

  it("undoes a step changed in place in one go, back to before it began", () => {
    const start = addMark(emptyHistory, line(0));
    const first = commit(start, [line(1)]);
    const held = amend(amend(first, [line(2)]), [line(3)]);

    expect(held.present).toStrictEqual([line(3)]);
    expect(undo(held).present).toStrictEqual([line(0)]);
    expect(redo(undo(held)).present).toStrictEqual([line(3)]);
  });

  it("drops the redo when a step is changed in place", () => {
    const back = undo(addMark(addMark(emptyHistory, line(0)), line(20)));

    expect(canRedo(amend(back, [line(5)]))).toBeFalsy();
  });

  it("does not change the history it was given", () => {
    const one = addMark(emptyHistory, line(0));

    addMark(one, line(20));
    undo(one);

    expect(one.present).toStrictEqual([line(0)]);
    expect(emptyHistory.present).toStrictEqual([]);
  });
});

describe(arrowhead, () => {
  it("puts the tip on the end and spreads the barbs evenly", () => {
    const head = arrowhead({ x: 0, y: 0 }, { x: 100, y: 0 }, 3);

    expect(head?.tip).toStrictEqual({ x: 100, y: 0 });
    expect(head?.base).toStrictEqual({ x: 88, y: 0 });
    expect([head?.left, head?.right].map(tenths)).toStrictEqual([
      { x: 88, y: 7.2 },
      { x: 88, y: -7.2 },
    ]);
  });

  it("grows with the line width", () => {
    const head = arrowhead({ x: 0, y: 0 }, { x: 0, y: 100 }, 7);

    expect(head?.base.y).toBeCloseTo(72);
    expect(head?.base.x).toBeCloseTo(0);
  });

  it("is never longer than a short arrow", () => {
    const head = arrowhead({ x: 0, y: 0 }, { x: 5, y: 0 }, 7);

    expect(head?.base.x).toBeCloseTo(0);
  });

  it("is null for a zero-length arrow", () => {
    expect(arrowhead({ x: 4, y: 4 }, { x: 4, y: 4 }, 3)).toBeNull();
  });

  it("scales with its arrow, so an arrow saved smaller keeps its shape", () => {
    const factor = 0.05;

    const scaled = (point: Point | undefined) =>
      point === undefined
        ? undefined
        : { x: point.x * factor, y: point.y * factor };

    const head = arrowhead({ x: 0, y: 0 }, { x: 100, y: 0 }, 3);

    const small = arrowhead(
      { x: 0, y: 0 },
      { x: 100 * factor, y: 0 },
      3 * factor
    );

    expect([small?.base, small?.left, small?.right].map(tenths)).toStrictEqual(
      [head?.base, head?.left, head?.right].map(scaled).map(tenths)
    );
  });
});

describe(isVisible, () => {
  it("counts a drag in screen pixels: a tenth of a unit at 3000% draws, ten units at 10% do not", () => {
    expect([
      isVisible({ ...line(0), to: { x: 0.1, y: 0 } }, 30),
      isVisible({ ...line(0), to: { x: 10, y: 0 } }, 0.1),
    ]).toStrictEqual([true, false]);
  });

  it("drops clicks with the mark tools and blank text, but keeps a pen dot", () => {
    expect(isVisible({ ...line(0), to: { x: 1, y: 1 } })).toBeFalsy();
    expect(isVisible(line(0))).toBeTruthy();
    expect(
      isVisible({
        at: { x: 0, y: 0 },
        color: "ink",
        kind: "text",
        size: 20,
        text: "  ",
      })
    ).toBeFalsy();
    expect(
      isVisible({
        color: "ink",
        kind: "pen",
        points: [{ x: 3, y: 3 }],
        width: 3,
      })
    ).toBeTruthy();
  });
});

describe(markBounds, () => {
  it("includes half the stroke", () => {
    expect(
      markBounds(
        {
          color: "red",
          kind: "rect",
          from: { x: 50, y: 40 },
          to: { x: 10, y: 20 },
          width: 4,
        },
        measure
      )
    ).toStrictEqual({ height: 24, width: 44, x: 8, y: 18 });
  });

  it("includes an arrow's barbs", () => {
    const box = markBounds(
      {
        color: "ink",
        from: { x: 0, y: 0 },
        kind: "arrow",
        to: { x: 100, y: 0 },
        width: 3,
      },
      measure
    );

    expect(box?.y).toBeCloseTo(-7.2 - 1.5);
    expect(box?.height).toBeCloseTo(14.4 + 3);
  });

  it("measures text from its top-left corner", () => {
    expect(
      markBounds(
        {
          at: { x: 5, y: 6 },
          color: "ink",
          kind: "text",
          size: 20,
          text: "abcd",
        },
        measure
      )
    ).toStrictEqual({ height: 20 * TEXT_LEADING, width: 40, x: 5, y: 6 });
  });
});

/** Two dots far apart on the endless page. */
const farApart = (gap: number): Mark[] => [
  { color: "ink", kind: "pen", points: [{ x: -gap, y: 0 }], width: 3 },
  {
    at: { x: gap, y: gap / 4 },
    color: "red",
    kind: "text",
    size: 20,
    text: "far",
  },
];

describe(exportFrame, () => {
  it("is null for an empty page", () => {
    expect(exportFrame([], measure)).toBeNull();
    expect(sketchBounds([], measure)).toBeNull();
  });

  it("trims to every mark plus padding, at the export scale", () => {
    const marks: Mark[] = [
      {
        color: "ink",
        kind: "pen",
        points: [
          { x: 100, y: 100 },
          { x: 140, y: 120 },
        ],
        width: 4,
      },
      line(200),
    ];

    expect(sketchBounds(marks, measure)).toStrictEqual({
      height: 122 - -1,
      width: 211 - 98,
      x: 98,
      y: -1,
    });
    expect(exportFrame(marks, measure)).toStrictEqual({
      origin: { x: 98 - EXPORT_PADDING, y: -1 - EXPORT_PADDING },
      pixelHeight: (123 + 2 * EXPORT_PADDING) * EXPORT_SCALE,
      pixelWidth: (113 + 2 * EXPORT_PADDING) * EXPORT_SCALE,
      scale: EXPORT_SCALE,
    });
  });

  it("rounds outwards to whole page pixels", () => {
    const frame = exportFrame(
      [{ color: "ink", kind: "pen", points: [{ x: 10.3, y: 10.3 }], width: 3 }],
      measure
    );

    // The dot covers 8.8 to 11.8, so the frame spans 8 to 12 plus the padding.
    expect(frame).toStrictEqual({
      origin: { x: 8 - EXPORT_PADDING, y: 8 - EXPORT_PADDING },
      pixelHeight: (4 + 2 * EXPORT_PADDING) * EXPORT_SCALE,
      pixelWidth: (4 + 2 * EXPORT_PADDING) * EXPORT_SCALE,
      scale: EXPORT_SCALE,
    });
  });

  it("saves marks drawn far apart smaller, within what a canvas can hold", () => {
    const frame = exportFrame(farApart(900_000), measure);

    expect(
      frame && [
        frame.scale < EXPORT_SCALE,
        frame.pixelWidth <= EXPORT_MAX_SIDE,
        frame.pixelHeight <= EXPORT_MAX_SIDE,
        frame.pixelWidth * frame.pixelHeight <= EXPORT_MAX_AREA,
      ]
    ).toStrictEqual([true, true, true, true]);
  });

  it("keeps the marks of a picture saved smaller in its DIP, so the scene file opens again where the picture has them", () => {
    const frame = exportFrame(farApart(900_000), measure);
    const saved = frame === null ? [] : framedMarks(farApart(900_000), frame);

    const drawn = saved.filter(
      (mark): mark is StrokeMark => mark.kind !== "pin"
    );

    const opened = parseSceneFile(
      new TextEncoder().encode(sceneFileText(drawn))
    );

    const text = opened?.find((mark) => mark.kind === "text");

    // In the picture's pixels: its DIP × EXPORT_SCALE.
    const textRight =
      text?.kind === "text"
        ? (text.at.x + measure(text.text, text.size)) * EXPORT_SCALE
        : 0;

    expect(opened).toHaveLength(2);
    // The text's right edge is the shrunk picture's margin from the picture's, within a pixel of rounding.
    expect(
      Math.abs((frame?.pixelWidth ?? 0) - textRight - EXPORT_SHRUNK_MARGIN)
    ).toBeLessThan(1);
  });

  it("keeps room for pins at the size main draws them, on a picture saved smaller", () => {
    const marks: Mark[] = [
      ...farApart(900_000),
      { at: { x: -900_000, y: -10 }, kind: "pin" },
      { at: { x: 900_000, y: 225_030 }, kind: "pin" },
    ];

    const frame = exportFrame(marks, measure);
    const saved = frame === null ? [] : framedMarks(marks, frame);

    // Where main draws each pin, in the picture's pixels: PIN_BOX around the tip, at EXPORT_SCALE pixels per DIP.
    const room = saved.flatMap((mark) => {
      if (mark.kind !== "pin" || frame === null) {
        return [];
      }

      const tip = {
        x: Math.round(mark.at.x * EXPORT_SCALE),
        y: Math.round(mark.at.y * EXPORT_SCALE),
      };

      return [
        tip.x + PIN_BOX.x * EXPORT_SCALE >= 0 &&
          tip.y + PIN_BOX.y * EXPORT_SCALE >= 0 &&
          tip.x + (PIN_BOX.x + PIN_BOX.width) * EXPORT_SCALE <=
            frame.pixelWidth &&
          tip.y + (PIN_BOX.y + PIN_BOX.height) * EXPORT_SCALE <=
            frame.pixelHeight,
      ];
    });

    expect([
      frame !== null && frame.scale < EXPORT_SCALE / 10,
      frame !== null &&
        frame.pixelWidth <= EXPORT_MAX_SIDE &&
        frame.pixelHeight <= EXPORT_MAX_SIDE &&
        frame.pixelWidth * frame.pixelHeight <= EXPORT_MAX_AREA,
      room,
    ]).toStrictEqual([true, true, [true, true]]);
  });

  it("keeps a short arrow's shaft in a picture saved smaller, and in its scene file", () => {
    const marks: Mark[] = [
      ...farApart(900_000),
      {
        color: "ink",
        from: { x: 0, y: 0 },
        kind: "arrow",
        to: { x: 100, y: 0 },
        width: 3,
      },
    ];

    const frame = exportFrame(marks, measure);
    const saved = frame === null ? [] : framedMarks(marks, frame);

    const drawn = saved.filter(
      (mark): mark is StrokeMark => mark.kind !== "pin"
    );

    const arrow = parseSceneFile(
      new TextEncoder().encode(sceneFileText(drawn))
    )?.find((mark) => mark.kind === "arrow");

    const head =
      arrow?.kind === "arrow"
        ? arrowhead(arrow.from, arrow.to, arrow.width)
        : null;

    // As drawn, the head is 12 of the arrow's 100 units: the shaft keeps the other 88.
    const shaft =
      arrow?.kind === "arrow" && head !== null
        ? Math.hypot(head.base.x - arrow.from.x, head.base.y - arrow.from.y) /
          Math.hypot(arrow.to.x - arrow.from.x, arrow.to.y - arrow.from.y)
        : 0;

    expect([
      frame !== null && frame.scale < EXPORT_SCALE / 10,
      shaft,
    ]).toStrictEqual([true, expect.closeTo(0.88, 6)]);
  });

  it("leaves a picture saved at the export scale as it was, its corner the marks' origin", () => {
    const marks = farApart(100);
    const frame = exportFrame(marks, measure);

    expect(frame === null ? [] : framedMarks(marks, frame)).toStrictEqual([
      {
        color: "ink",
        kind: "pen",
        // The dot's edge, 1.5 out, rounds out to 2.
        points: [{ x: 2 + EXPORT_PADDING, y: 2 + EXPORT_PADDING }],
        width: 3,
      },
      {
        at: { x: 202 + EXPORT_PADDING, y: 27 + EXPORT_PADDING },
        color: "red",
        kind: "text",
        size: 20,
        text: "far",
      },
    ]);
  });
});

describe(toDrawing, () => {
  const view = { origin: { x: 40, y: 24 }, scale: 0.5 };

  it("maps a page point onto an image shown at half size, and back", () => {
    expect(toDrawing(view, { x: 140, y: 74 })).toStrictEqual({
      x: 200,
      y: 100,
    });
    expect(toPage(view, { x: 200, y: 100 })).toStrictEqual({ x: 140, y: 74 });
  });

  it("leaves a blank page as it is", () => {
    expect(toDrawing(PLAIN_VIEW, { x: 3, y: 4 })).toStrictEqual({ x: 3, y: 4 });
  });
});

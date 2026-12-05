import { SIZE_MAX } from "@shared/drawing-scene";
import { describe, expect, it } from "vite-plus/test";

import { pinsOf } from "./pins";
import {
  draftEdit,
  duplicateMarks,
  gestureMarks,
  gestureSelection,
  handleAt,
  handlesOf,
  insideSelection,
  markAt,
  MIN_TEXT_SIZE,
  marksWithin,
  moveMarks,
  NOTHING,
  releaseGesture,
  removeMarks,
  resize,
  restyle,
  shownStyle,
  stepTextSize,
  TEXT_STEP,
  withText,
} from "./selection";
import type { Reach } from "./selection";
import { commit, emptyHistory, redo, undo } from "./sketch";
import type { Mark, PenMark, SegmentMark, TextMark } from "./sketch";

/** Every character is half the font size wide. */
const measure = (text: string, size: number): number =>
  (text.length * size) / 2;

const REACH: Reach = { pinHeadY: -13, pinRadius: 9, tolerance: 6 };

const box: SegmentMark = {
  color: "ink",
  from: { x: 100, y: 100 },
  kind: "rect",
  to: { x: 200, y: 160 },
  width: 3,
};

const line: SegmentMark = {
  color: "red",
  from: { x: 0, y: 300 },
  kind: "line",
  to: { x: 100, y: 300 },
  width: 3,
};

const arrow: SegmentMark = {
  color: "blue",
  from: { x: 300, y: 0 },
  kind: "arrow",
  to: { x: 300, y: 100 },
  width: 3,
};

const ring: SegmentMark = {
  color: "green",
  from: { x: 400, y: 400 },
  kind: "ellipse",
  to: { x: 500, y: 450 },
  width: 3,
};

const label: TextMark = {
  at: { x: 10, y: 10 },
  color: "ink",
  kind: "text",
  size: 20,
  text: "Hi there",
};

/** A pen stroke whose points span 0–200 across and 0–100 down. */
const scribble: PenMark = {
  color: "ink",
  kind: "pen",
  points: [
    { x: 0, y: 0 },
    { x: 100, y: 50 },
    { x: 200, y: 100 },
  ],
  width: 3,
};

const pin = (x: number, y: number): Mark => ({ at: { x, y }, kind: "pin" });

const summary = (mark: Mark): string =>
  mark.kind === "text" ? mark.text : mark.kind;

describe(markAt, () => {
  it("picks a thin line within the tolerance past its edge, and not beyond", () => {
    const marks = [line];

    expect([
      markAt(marks, { x: 50, y: 300 }, REACH, measure),
      markAt(marks, { x: 50, y: 307 }, REACH, measure),
      markAt(marks, { x: 50, y: 308 }, REACH, measure),
    ]).toStrictEqual([0, 0, null]);
  });

  it("picks a box by its outline, leaving its inside to what is under it", () => {
    const marks = [box];

    expect([
      markAt(marks, { x: 150, y: 101 }, REACH, measure),
      markAt(marks, { x: 199, y: 130 }, REACH, measure),
      markAt(marks, { x: 150, y: 130 }, REACH, measure),
    ]).toStrictEqual([0, 0, null]);
  });

  it("picks an ellipse on its curve and an arrow by its head", () => {
    const marks = [ring, arrow];

    expect([
      markAt(marks, { x: 450, y: 401 }, REACH, measure),
      markAt(marks, { x: 450, y: 425 }, REACH, measure),
      markAt(marks, { x: 309, y: 88 }, REACH, measure),
    ]).toStrictEqual([0, null, 1]);
  });

  it("picks text anywhere in its box", () => {
    expect(markAt([label], { x: 60, y: 22 }, REACH, measure)).toBe(0);
    expect(markAt([label], { x: 120, y: 22 }, REACH, measure)).toBeNull();
  });

  it("prefers the last drawn mark, and a pin's head over any stroke", () => {
    const over = { ...line, color: "blue" as const };
    const marks = [line, over, pin(50, 313)];

    expect(markAt(marks, { x: 50, y: 300 }, REACH, measure)).toBe(2);
    expect(markAt(marks, { x: 20, y: 300 }, REACH, measure)).toBe(1);
  });
});

describe(marksWithin, () => {
  it("picks the marks a marquee holds whole, and pins by their tip", () => {
    const marks = [box, line, pin(150, 130), label];

    const picked = marksWithin(
      marks,
      { height: 100, width: 150, x: 90, y: 90 },
      measure
    );

    expect([...picked]).toStrictEqual([0, 2]);
  });
});

describe(insideSelection, () => {
  it("lets a drag inside a selected box move it, and not one beside it", () => {
    const selected = new Set([0]);

    expect(
      insideSelection([box], selected, { x: 150, y: 130 }, 4, measure)
    ).toBeTruthy();
    expect(
      insideSelection([box], selected, { x: 250, y: 130 }, 4, measure)
    ).toBeFalsy();
  });
});

describe(resize, () => {
  it("drags a box's corner and leaves the opposite corner in place", () => {
    const corner = handleAt(
      box,
      { x: 204, y: 164 },
      { padding: 4, reach: 6 },
      measure
    );

    expect(corner).toStrictEqual({ kind: "side", x: 1, y: 1 });
    expect(
      corner === null ? null : resize(box, corner, { x: 30, y: -20 }, measure)
    ).toStrictEqual({
      ...box,
      from: { x: 100, y: 100 },
      to: { x: 230, y: 140 },
    });
  });

  it("grabs a handle anywhere in the square its reach spans, corners included, and not past it", () => {
    expect([
      handleAt(box, { x: 214, y: 174 }, { padding: 4, reach: 12 }, measure),
      handleAt(box, { x: 217, y: 164 }, { padding: 4, reach: 12 }, measure),
    ]).toStrictEqual([{ kind: "side", x: 1, y: 1 }, null]);
  });

  it("drags a box's top side only up and down", () => {
    expect(
      resize(box, { kind: "side", x: 0, y: -1 }, { x: 40, y: -30 }, measure)
    ).toStrictEqual({
      ...box,
      from: { x: 100, y: 70 },
      to: { x: 200, y: 160 },
    });
  });

  it("moves one end of a line or arrow", () => {
    const end = handleAt(
      arrow,
      { x: 302, y: 98 },
      { padding: 4, reach: 6 },
      measure
    );

    expect(end).toStrictEqual({ end: "to", kind: "end" });
    expect(
      end === null ? null : resize(arrow, end, { x: 50, y: 0 }, measure)
    ).toStrictEqual({ ...arrow, to: { x: 350, y: 100 } });
  });

  it("gives boxes and pen strokes eight handles, text its four corners, and lines their two ends", () => {
    expect(
      [box, ring, scribble, label, line].map(
        (mark) => handlesOf(mark, { padding: 4, reach: 6 }, measure).length
      )
    ).toStrictEqual([8, 8, 8, 4, 2]);
  });

  it("stretches a pen stroke one way from a side, its stroke as wide as it was", () => {
    expect(
      resize(scribble, { kind: "side", x: 1, y: 0 }, { x: 200, y: 30 }, measure)
    ).toStrictEqual({
      ...scribble,
      points: [
        { x: 0, y: 0 },
        { x: 200, y: 50 },
        { x: 400, y: 100 },
      ],
    });
  });

  it("scales a pen stroke both ways from a corner, keeping its shape with Shift", () => {
    const corner = handleAt(
      scribble,
      { x: 204, y: 104 },
      { padding: 4, reach: 6 },
      measure
    );

    const by = { x: 200, y: 0 };

    expect(corner).toStrictEqual({ kind: "side", x: 1, y: 1 });
    expect(
      corner === null
        ? []
        : [
            resize(scribble, corner, by, measure),
            resize(scribble, corner, by, measure, true),
          ].map((mark) => (mark.kind === "pen" ? mark.points.at(-1) : null))
    ).toStrictEqual([
      { x: 400, y: 100 },
      { x: 360, y: 180 },
    ]);
  });

  it("flips a pen stroke dragged past its opposite side, as a box does", () => {
    expect(
      resize(scribble, { kind: "side", x: 1, y: 0 }, { x: -300, y: 0 }, measure)
    ).toStrictEqual({
      ...scribble,
      points: [
        { x: 0, y: 0 },
        { x: -50, y: 50 },
        { x: -100, y: 100 },
      ],
    });
  });

  it("leaves a flat pen stroke flat, rather than spread it by nothing", () => {
    const flat: PenMark = {
      ...scribble,
      points: [
        { x: 0, y: 10 },
        { x: 50, y: 10 },
      ],
    };

    expect(
      resize(flat, { kind: "side", x: 0, y: 1 }, { x: 0, y: 40 }, measure)
    ).toStrictEqual(flat);
  });

  it("scales text from the corner opposite the one dragged", () => {
    const grown = resize(
      label,
      { kind: "side", x: 1, y: 1 },
      { x: 80, y: 25 },
      measure
    );

    const fromTopLeft = resize(
      label,
      { kind: "side", x: -1, y: -1 },
      { x: -80, y: -25 },
      measure
    );

    // "Hi there" at 20 is 80 × 25, from (10, 10); twice as large, the bottom-right corner stays at (90, 35).
    expect([grown, fromTopLeft]).toStrictEqual([
      { ...label, size: 40 },
      { ...label, at: { x: -70, y: -15 }, size: 40 },
    ]);
  });

  it("keeps text at least a few units tall, and puts it the other side of its corner when dragged past it", () => {
    const corner = { kind: "side", x: 1, y: 1 } as const;

    expect([
      resize(label, corner, { x: -79, y: -24.7 }, measure),
      resize(label, corner, { x: -160, y: -50 }, measure),
    ]).toStrictEqual([
      { ...label, size: MIN_TEXT_SIZE },
      { ...label, at: { x: -70, y: -15 } },
    ]);
  });
});

describe(handlesOf, () => {
  /** Handles 6 units off the mark, grabbed 12 units from their middle: the page's at 100%. */
  const grips = { padding: 6, reach: 12 };
  const dot: PenMark = { ...scribble, points: [{ x: 50, y: 50 }] };

  const dash: PenMark = {
    ...scribble,
    points: [
      { x: 0, y: 50 },
      { x: 80, y: 50 },
    ],
  };

  it("leaves a pen dot without handles, and a flat stroke only those that stretch it along", () => {
    expect([
      handlesOf(dot, grips, measure),
      handlesOf(dash, grips, measure).map(({ handle }) => handle),
    ]).toStrictEqual([
      [],
      [
        { kind: "side", x: 1, y: 0 },
        { kind: "side", x: -1, y: 0 },
      ],
    ]);
  });

  it("offers no handle on a mark too small on screen for its middle to stay free to move", () => {
    const small = { ...box, to: { x: 110, y: 110 } };
    const short = { ...line, to: { x: 20, y: 300 } };

    expect([
      handlesOf(small, grips, measure).length,
      handlesOf(short, grips, measure).length,
      handlesOf(box, grips, measure).length,
      handlesOf(line, grips, measure).length,
    ]).toStrictEqual([0, 0, 8, 2]);
  });

  it("picks the nearest handle where two reach over the same point", () => {
    // A box 30 units tall: its right side's handle and bottom-right corner's both reach y = 124.
    const flat = { ...box, to: { x: 200, y: 130 } };

    expect([
      handleAt(flat, { x: 204, y: 124 }, { padding: 4, reach: 12 }, measure),
      handleAt(flat, { x: 204, y: 128 }, { padding: 4, reach: 12 }, measure),
    ]).toStrictEqual([
      { kind: "side", x: 1, y: 0 },
      { kind: "side", x: 1, y: 1 },
    ]);
  });
});

describe("a resize that changes nothing", () => {
  it("leaves the same marks, so it makes no step and keeps Redo", () => {
    const smallest = { ...label, size: MIN_TEXT_SIZE };
    const dot: PenMark = { ...scribble, points: [{ x: 50, y: 50 }] };
    const marks = [smallest, dot];

    const shrink = (index: number) =>
      releaseGesture(
        marks,
        new Set([index]),
        {
          from: { x: 0, y: 0 },
          handle: { kind: "side", x: 1, y: 1 },
          index,
          keepAspect: false,
          kind: "resize",
          to: { x: -1, y: -1 },
        },
        measure
      ).marks;

    expect([shrink(0), shrink(1)]).toStrictEqual([marks, marks]);
    expect(shrink(0)).toBe(marks);
    expect(shrink(1)).toBe(marks);
  });

  it("leaves a pen stroke exactly as it was when a side's handle moves only along it", () => {
    const stroke: PenMark = {
      ...scribble,
      points: [
        { x: -0.1, y: 0 },
        { x: 0.3, y: 0.7 },
        { x: 1.2, y: 1 },
      ],
    };

    const marks = [stroke];

    const along = releaseGesture(
      marks,
      new Set([0]),
      {
        from: { x: 1, y: 0.5 },
        handle: { kind: "side", x: 1, y: 0 },
        index: 0,
        keepAspect: false,
        kind: "resize",
        to: { x: 1, y: 5.5 },
      },
      measure
    ).marks;

    expect(along).toBe(marks);
  });
});

describe("a resize that would leave nothing to grab", () => {
  it("keeps an arrow's end off the other end", () => {
    const pointer: SegmentMark = {
      color: "ink",
      from: { x: 0, y: 0 },
      kind: "arrow",
      to: { x: 100, y: 0 },
      width: 2,
    };

    expect(
      resize(pointer, { end: "to", kind: "end" }, { x: -100, y: 0 }, measure)
    ).toBe(pointer);
  });

  it("never grows text that is already below the smallest size by shrinking it", () => {
    const tiny = { ...label, size: 2 };

    const shrunk = resize(
      tiny,
      { kind: "side", x: 1, y: 1 },
      { x: -1, y: -0.5 },
      measure
    );

    expect(shrunk.kind === "text" ? shrunk.size : null).toBe(2);
  });
});

describe(moveMarks, () => {
  it("moves only the selected marks, every kind, and keeps pins on the image", () => {
    const pen: Mark = {
      color: "ink",
      kind: "pen",
      points: [
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ],
      width: 3,
    };

    const moved = moveMarks(
      [box, pen, label, pin(195, 10), line],
      new Set([0, 1, 2, 3]),
      { x: 10, y: -20 },
      { height: 100, width: 200 }
    );

    expect(moved).toStrictEqual([
      { ...box, from: { x: 110, y: 80 }, to: { x: 210, y: 140 } },
      {
        ...pen,
        points: [
          { x: 11, y: -19 },
          { x: 12, y: -18 },
        ],
      },
      { ...label, at: { x: 20, y: -10 } },
      pin(200, 0),
      line,
    ]);
  });
});

describe("moveMarks against the edge", () => {
  it("gives back the same marks when the pins can't go further, so no step is made", () => {
    const marks = [pin(200, 0)];

    expect(
      moveMarks(
        marks,
        new Set([0]),
        { x: 5, y: -5 },
        { height: 100, width: 200 }
      )
    ).toBe(marks);
  });
});

describe(removeMarks, () => {
  it("deletes the selection, and the pins after a removed pin take its number", () => {
    const left = removeMarks(
      [pin(10, 10), box, pin(20, 20), pin(30, 30)],
      new Set([0, 1])
    );

    expect(pinsOf(left).map((each) => each.at.x)).toStrictEqual([20, 30]);
    expect(left).toHaveLength(2);
  });
});

describe(duplicateMarks, () => {
  it("adds offset copies last, selects them, and numbers copied pins next", () => {
    const marks = [box, pin(10, 10), line];
    const copied = duplicateMarks(marks, new Set([0, 1]));

    expect(copied.marks).toStrictEqual([
      box,
      pin(10, 10),
      line,
      { ...box, from: { x: 110, y: 110 }, to: { x: 210, y: 170 } },
      pin(20, 20),
    ]);
    expect([...copied.selection]).toStrictEqual([3, 4]);
  });
});

describe(restyle, () => {
  it("gives the selection the ink, and the stroke or size a new mark would get at this scale", () => {
    const restyled = restyle(
      [box, label, pin(1, 1), line],
      new Set([0, 1, 2]),
      { color: "red", size: "xl", stroke: "extra" },
      2
    );

    expect(restyled).toStrictEqual([
      { ...box, color: "red", width: 3 },
      { ...label, color: "red", size: 18 },
      pin(1, 1),
      line,
    ]);
  });

  it("restyles only lines and shapes with a stroke, and only text with a size", () => {
    const marks = [box, label, scribble];

    expect(
      restyle(marks, new Set([0, 1, 2]), { stroke: "thin" }, 1)
    ).toStrictEqual([
      { ...box, width: 1.5 },
      label,
      { ...scribble, width: 1.5 },
    ]);
    expect(restyle(marks, new Set([0, 1, 2]), { size: "s" }, 1)).toStrictEqual([
      box,
      { ...label, size: 16 },
      scribble,
    ]);
  });

  it("returns the same marks when nothing changes, so no step is made", () => {
    const marks = [line, label];

    expect(restyle(marks, new Set([0]), { color: "red" }, 1)).toBe(marks);
    expect(restyle(marks, new Set([0, 1]), { stroke: "bold" }, 1)).toBe(marks);
    expect(restyle(marks, new Set([0, 1]), { size: "m" }, 1)).toBe(marks);
    expect(restyle(marks, new Set([0]), { size: "xl" }, 1)).toBe(marks);
  });
});

describe(shownStyle, () => {
  const next = { color: "orange", size: "l", stroke: "thin" } as const;

  /** What the toolbar shows with every one of the marks selected, under Select. */
  const shownFor = (marks: readonly Mark[], scale = 1) =>
    shownStyle(marks, new Set(marks.keys()), null, scale, "select", next);

  it("shows what the selection shares, and nothing where it differs", () => {
    expect(
      shownStyle([box, line], new Set([0, 1]), null, 1, "select", next)
    ).toStrictEqual({ color: null, size: null, stroke: { value: "bold" } });
  });

  it("shows the stroke picker for lines and shapes, the text size picker for text, and both for a mix", () => {
    expect(
      [[box], [label], [box, label, pin(1, 1)]].map((marks) => {
        const { size, stroke } = shownFor(marks);

        return [stroke, size];
      })
    ).toStrictEqual([
      [{ value: "bold" }, null],
      [null, { value: "m" }],
      [{ value: "bold" }, { value: "m" }],
    ]);
  });

  it("shows a preset for lines and text drawn in it, at the scale they were drawn at", () => {
    const large = [
      { ...box, width: 3 },
      { ...label, size: 14 },
    ];

    expect([
      shownFor(large, 2).stroke,
      shownFor(large, 2).size,
      shownFor([{ ...label, size: 36 }]).size,
      shownFor([{ ...box, width: 1.5 }]).stroke,
      shownFor([box, { ...label, size: 16 }, { ...label, size: 20 }]).size,
    ]).toStrictEqual([
      { value: "extra" },
      { value: "l" },
      { value: "xl" },
      { value: "thin" },
      { value: null },
    ]);
  });

  it("shows no preset for marks in between, as after a corner drag, a step key or the sizes before strokes", () => {
    const stepped = stepTextSize([label], new Set([0]), "grow");

    expect([
      shownFor(stepped).size,
      shownFor([{ ...box, width: 4 }]).stroke,
      shownFor([{ ...box, width: 3.02 }]).stroke,
      ...[2, 5, 8].map((width) => shownFor([{ ...box, width }]).stroke),
    ]).toStrictEqual([
      { value: null },
      { value: null },
      { value: "bold" },
      { value: null },
      { value: null },
      { value: null },
    ]);
  });

  it("shows only the size of the words being typed, over the selection", () => {
    const draft = {
      at: { x: 0, y: 0 },
      color: "ink",
      index: null,
      size: 28,
      value: "",
    } as const;

    expect(
      shownStyle([box], new Set([0]), draft, 1, "select", next)
    ).toStrictEqual({ color: "ink", size: { value: "l" }, stroke: null });
  });

  it("shows the next mark's style for the tool when only pins or nothing is selected", () => {
    const strokes = {
      color: "orange",
      size: null,
      stroke: { value: "thin" },
    };

    expect([
      shownStyle([pin(1, 1)], new Set([0]), null, 1, "pin", next),
      shownStyle([box], NOTHING, null, 1, "select", next),
      shownStyle([box], NOTHING, null, 1, "pen", next),
      shownStyle([pin(1, 1)], new Set([0]), null, 1, "text", next),
    ]).toStrictEqual([
      strokes,
      strokes,
      strokes,
      { color: "orange", size: { value: "l" }, stroke: null },
    ]);
  });
});

/** Each mark's text size, null for others. */
const sizes = (marks: readonly Mark[]) =>
  marks.map((mark) => (mark.kind === "text" ? mark.size : null));

describe(stepTextSize, () => {
  it("grows the selected text 10% about its top-left and leaves the rest", () => {
    const other = { ...label, at: { x: 0, y: 200 } };
    const grown = stepTextSize([label, box, other], new Set([0, 1]), "grow");

    expect(grown).toStrictEqual([
      { ...label, size: 20 * TEXT_STEP },
      box,
      other,
    ]);
  });

  it("shrinks by as much as it grows, so one undoes the other", () => {
    const grown = stepTextSize([label], new Set([0]), "grow");
    const [back] = sizes(stepTextSize(grown, new Set([0]), "shrink"));

    expect(back).toBeCloseTo(20, 9);
  });

  it("returns the same marks when no text is selected, so no step is made", () => {
    const marks = [label, box];

    expect([
      stepTextSize(marks, new Set([1]), "grow"),
      stepTextSize(marks, NOTHING, "shrink"),
    ]).toStrictEqual([marks, marks]);
    expect(stepTextSize(marks, new Set([1]), "grow")).toBe(marks);
  });

  it("stops at the sizes a corner drag keeps, with no step there", () => {
    const smallest = [{ ...label, size: MIN_TEXT_SIZE }];
    const largest = [{ ...label, size: SIZE_MAX }];
    const nearSmallest = [{ ...label, size: MIN_TEXT_SIZE * 1.05 }];

    expect(stepTextSize(smallest, new Set([0]), "shrink")).toBe(smallest);
    expect(stepTextSize(largest, new Set([0]), "grow")).toBe(largest);
    expect(
      sizes(stepTextSize(nearSmallest, new Set([0]), "shrink"))
    ).toStrictEqual([MIN_TEXT_SIZE]);
  });

  it("never grows text written zoomed in, under the least size, by shrinking it, and still grows it", () => {
    const tiny = [{ ...label, size: 0.5 }];

    expect(stepTextSize(tiny, new Set([0]), "shrink")).toBe(tiny);
    expect(sizes(stepTextSize(tiny, new Set([0]), "grow"))).toStrictEqual([
      0.5 * TEXT_STEP,
    ]);
  });
});

describe(withText, () => {
  it("adds new words, edits a text in place, and drops it when emptied", () => {
    const marks = [box, label];
    const edited = { ...label, text: "Hello" };

    expect(withText(marks, { index: null, mark: edited })).toStrictEqual([
      box,
      label,
      edited,
    ]);
    expect(withText(marks, { index: 1, mark: edited })).toStrictEqual([
      box,
      edited,
    ]);
    expect(withText(marks, { index: 1, mark: null })).toStrictEqual([box]);
  });

  it("changes nothing when the words are as they were", () => {
    const marks = [label];

    const same = draftEdit({
      at: label.at,
      color: label.color,
      index: 0,
      size: label.size,
      value: label.text,
    });

    expect(withText(marks, same)).toBe(marks);
  });
});

describe(releaseGesture, () => {
  it("draws a drag of a few screen pixels zoomed in, where it spans less than a drawing unit, but not a click", () => {
    const short = {
      ...line,
      from: { x: 10, y: 10 },
      kind: "arrow" as const,
      to: { x: 11, y: 10 },
    };

    const drag = (scale: number) =>
      releaseGesture([], NOTHING, { kind: "draw", mark: short, scale }, measure)
        .marks;

    expect([drag(30), drag(1)]).toStrictEqual([[short], []]);
  });

  it("selects a shape just drawn, but not a pen stroke", () => {
    const drawnBox = releaseGesture(
      [line],
      NOTHING,
      { kind: "draw", mark: box, scale: 1 },
      measure
    );

    const stroke = releaseGesture(
      [line],
      NOTHING,
      {
        kind: "draw",
        mark: {
          color: "ink",
          kind: "pen",
          points: [{ x: 1, y: 1 }],
          width: 3,
        },
        scale: 1,
      },
      measure
    );

    expect([[...drawnBox.selection], drawnBox.marks]).toStrictEqual([
      [1],
      [line, box],
    ]);
    expect([...stroke.selection]).toStrictEqual([]);
  });

  it("narrows a group to the mark clicked when it was let go without moving", () => {
    const still = releaseGesture(
      [box, line],
      new Set([0, 1]),
      { from: { x: 0, y: 0 }, kind: "move", narrow: 1, to: { x: 0, y: 0 } },
      measure
    );

    expect([...still.selection]).toStrictEqual([1]);
  });

  it("moves the whole selection when it was dragged", () => {
    const moved = releaseGesture(
      [box, line],
      new Set([0, 1]),
      { from: { x: 0, y: 0 }, kind: "move", narrow: 1, to: { x: 5, y: 0 } },
      measure
    );

    expect([[...moved.selection], moved.marks]).toStrictEqual([
      [0, 1],
      [
        { ...box, from: { x: 105, y: 100 }, to: { x: 205, y: 160 } },
        { ...line, from: { x: 5, y: 300 }, to: { x: 105, y: 300 } },
      ],
    ]);
  });

  it("adds a Shift marquee's picks to what was selected", () => {
    const marquee = {
      base: new Set([1]),
      from: { x: 90, y: 90 },
      kind: "marquee",
      to: { x: 210, y: 170 },
    } as const;

    expect([
      ...gestureSelection([box, line], new Set([1]), marquee, measure),
    ]).toStrictEqual([1, 0]);
    expect(
      releaseGesture([box, line], new Set([1]), marquee, measure).marks
    ).toStrictEqual([box, line]);
  });
});

describe("history of edits", () => {
  it("takes back a text edit, a move, a resize, a duplicate and a delete one step each", () => {
    const start = commit(emptyHistory, [box, label]);

    const edited = commit(
      start,
      withText(start.present, { index: 1, mark: { ...label, text: "Edited" } })
    );

    const moved = commit(
      edited,
      moveMarks(edited.present, new Set([0, 1]), { x: 5, y: 5 })
    );

    const resized = commit(
      moved,
      gestureMarks(
        moved.present,
        new Set([0]),
        {
          from: { x: 0, y: 0 },
          handle: { kind: "side", x: 1, y: 0 },
          index: 0,
          keepAspect: false,
          kind: "resize",
          to: { x: 20, y: 0 },
        },
        measure
      )
    );

    const duplicated = commit(
      resized,
      duplicateMarks(resized.present, new Set([0])).marks
    );

    const deleted = commit(
      duplicated,
      removeMarks(duplicated.present, new Set([1]))
    );

    const steps = [deleted];

    for (let step = 0; step < 5; step += 1) {
      steps.push(undo(steps.at(-1) ?? deleted));
    }

    expect(
      steps.map((history) =>
        history.present.map((mark) =>
          mark.kind === "rect" ? `rect ${mark.to.x}` : summary(mark)
        )
      )
    ).toStrictEqual([
      ["rect 225", "rect 235"],
      ["rect 225", "Edited", "rect 235"],
      ["rect 225", "Edited"],
      ["rect 205", "Edited"],
      ["rect 200", "Edited"],
      ["rect 200", "Hi there"],
    ]);
    expect(redo(steps.at(-1) ?? deleted).present).toStrictEqual([
      box,
      { ...label, text: "Edited" },
    ]);
  });
});

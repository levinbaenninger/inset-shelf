import { describe, expect, it } from "vite-plus/test";

import {
  feedbackBatch,
  isFeedbackQuery,
  newFeedbackCode,
  NO_BATCH,
  sendFeedbackLabel,
} from "./feedback";
import type { BatchNote } from "./feedback";

const note = (id: string, text: string) => ({
  code: `FB-${id.toUpperCase().repeat(4)}`,
  createdAt: "2026-12-05T15:00:00.000Z",
  id,
  text,
});

describe(isFeedbackQuery, () => {
  it("matches what is on its way to feedback", () => {
    expect(["f", "Fe", "feedb", "FEEDBACK"].map(isFeedbackQuery)).toStrictEqual(
      [true, true, true, true]
    );
  });

  it("leaves other words, an empty #, spaces and longer words alone", () => {
    expect(
      ["", "work", "feedbacks", "fe edback", "feedback "].map(isFeedbackQuery)
    ).toStrictEqual([false, false, false, false, true]);
  });
});

describe(sendFeedbackLabel, () => {
  it("counts the notes waiting to go", () => {
    expect([sendFeedbackLabel(0), sendFeedbackLabel(4)]).toStrictEqual([
      "Send Feedback…",
      "Send Feedback… (4)",
    ]);
  });
});

/** The notes' text, joined, stays within `limit` characters. */
const upTo =
  (limit: number) =>
  (notes: readonly BatchNote[]): boolean =>
    notes.map((each) => each.text).join("").length <= limit;

/** Each note's text and code, joined, stays within 15 characters. */
const withCodes = (notes: readonly BatchNote[]): boolean =>
  notes.map((each) => `${each.text}${each.code}`).join("").length <= 15;

describe(newFeedbackCode, () => {
  it("makes a new code the feedback page accepts, without look-alike characters", () => {
    const codes = Array.from({ length: 200 }, newFeedbackCode);

    expect(
      codes.every((code) => /^FB-[2-9A-HJ-NP-Z]{6}$/u.test(code))
    ).toBeTruthy();
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe(feedbackBatch, () => {
  it("takes the notes that fit, oldest first, each with its own code", () => {
    expect(
      feedbackBatch(
        [note("a", " one "), note("b", "two"), note("c", "three")],
        upTo(6)
      )
    ).toStrictEqual({
      notes: [
        { code: "FB-AAAA", id: "a", text: "one" },
        { code: "FB-BBBB", id: "b", text: "two" },
      ],
      rest: "",
    });
  });

  it("counts the codes toward what fits", () => {
    expect(
      feedbackBatch([note("a", "one"), note("b", "two")], withCodes)
    ).toStrictEqual({
      notes: [{ code: "FB-AAAA", id: "a", text: "one" }],
      rest: "",
    });
  });

  it("cuts a single note that is too long and keeps the rest under its code", () => {
    expect(feedbackBatch([note("a", "abc def")], upTo(4))).toStrictEqual({
      notes: [{ code: "FB-AAAA", id: "a", text: "abc " }],
      rest: "def",
    });
  });

  it("never cuts an emoji in half", () => {
    expect(feedbackBatch([note("a", "ab😀cd")], upTo(3))).toStrictEqual({
      notes: [{ code: "FB-AAAA", id: "a", text: "ab" }],
      rest: "😀cd",
    });
  });

  it("sends nothing when nothing waits or nothing fits", () => {
    expect([
      feedbackBatch([], upTo(10)),
      feedbackBatch([note("a", "abc")], upTo(0)),
    ]).toStrictEqual([NO_BATCH, NO_BATCH]);
  });
});

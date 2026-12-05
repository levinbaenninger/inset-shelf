import { feedbackBatch, newFeedbackCode } from "@shared/feedback";
import { describe, expect, it } from "vite-plus/test";

import {
  FEEDBACK_URL_LIMIT,
  feedbackUrl,
  fitsFeedbackUrl,
} from "./feedback-link";

describe(feedbackUrl, () => {
  it("fills in the version, the OS and the channel", () => {
    expect(
      feedbackUrl({
        channel: "nightly",
        platform: "darwin",
        systemVersion: "15.2",
        version: "0.5.0-nightly.20261205.1",
      })
    ).toBe(
      "https://inset-shelf.levexis.workers.dev/feedback?v=0.5.0-nightly.20261205.1&os=macOS+15.2&channel=nightly"
    );
  });

  it("puts each note and its code after #, in pairs, where no server sees them", () => {
    const url = new URL(
      feedbackUrl({
        channel: "stable",
        notes: [
          { code: "FB-7K3Q9M", text: "Slow capture" },
          { code: "FB-X2C4VB", text: "Love it & more" },
        ],
        platform: "darwin",
        systemVersion: "15.2",
        version: "0.5.0",
      })
    );

    expect(url.search).not.toContain("FB-");
    expect(url.search).not.toContain("Slow");
    expect([...new URLSearchParams(url.hash.slice(1))]).toStrictEqual([
      ["note", "Slow capture"],
      ["code", "FB-7K3Q9M"],
      ["note", "Love it & more"],
      ["code", "FB-X2C4VB"],
    ]);
    expect(
      new URL(
        feedbackUrl({
          channel: "stable",
          notes: [],
          platform: "darwin",
          systemVersion: "15.2",
          version: "0.5.0",
        })
      ).hash
    ).toBe("");
  });

  it("fits a full batch of short notes and their codes in the link", () => {
    const context = {
      channel: "nightly",
      platform: "win32",
      systemVersion: "10.0.26100",
      version: "0.5.0-nightly.20261205.1",
    } as const;

    const pending = Array.from({ length: 300 }, (_, index) => ({
      code: newFeedbackCode(),
      createdAt: "2026-12-05T15:00:00.000Z",
      id: String(index),
      text: "ok",
    }));

    const batch = feedbackBatch(pending, fitsFeedbackUrl(context));

    expect(batch.notes.length).toBeGreaterThan(10);
    expect(
      feedbackUrl({ ...context, notes: batch.notes }).length
    ).toBeLessThanOrEqual(FEEDBACK_URL_LIMIT);
    expect(
      feedbackUrl({
        ...context,
        notes: [...batch.notes, { code: "FB-7K3Q9M", text: "ok" }],
      }).length
    ).toBeGreaterThan(FEEDBACK_URL_LIMIT);
  });

  it("keeps the link short enough for Windows", () => {
    const fits = fitsFeedbackUrl({
      channel: "stable",
      platform: "win32",
      systemVersion: "10.0.26100",
      version: "0.5.0",
    });

    expect([
      fits([{ code: "FB-7K3Q9M", text: "short" }]),
      fits([{ code: "FB-7K3Q9M", text: "ä".repeat(400) }]),
      fits([{ code: "FB-7K3Q9M", text: "x".repeat(2000) }]),
    ]).toStrictEqual([true, false, false]);
  });

  it("names Windows", () => {
    expect(
      new URL(
        feedbackUrl({
          channel: "stable",
          platform: "win32",
          systemVersion: "10.0.26100",
          version: "0.5.0",
        })
      ).searchParams.get("os")
    ).toBe("Windows 10.0.26100");
  });
});

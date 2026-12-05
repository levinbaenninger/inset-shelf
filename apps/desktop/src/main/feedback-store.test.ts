import { FeedbackFileSchema } from "@shared/feedback";
import { showReleases } from "@shared/tutorial";
import { describe, expect, it } from "vite-plus/test";

import { openFeedbackStore } from "./feedback-store";

const memoryFs = (initial: string | null = null) => {
  const files = new Map<string, string>();

  if (initial !== null) {
    files.set("/data/feedback.json", initial);
  }

  return {
    files,
    fs: {
      readFile: async (file: string) => {
        const text = files.get(file);

        if (text === undefined) {
          throw new Error("missing");
        }

        return await Promise.resolve(text);
      },
      writeAtomic: async (file: string, data: string | Uint8Array) => {
        files.set(file, String(data));
        await Promise.resolve();
      },
    },
  };
};

const NOW = () => new Date("2026-12-05T15:00:00.000Z");

const ANY = (): boolean => true;

describe(openFeedbackStore, () => {
  it("keeps notes until a send takes them, and keeps the sent ones", async () => {
    const { files, fs } = memoryFs();
    const store = await openFeedbackStore("/data", fs, NOW);

    await store.add("Quick Capture is slow");
    await store.add("Love the shelf");

    expect(store.pending().map((note) => note.text)).toStrictEqual([
      "Quick Capture is slow",
      "Love the shelf",
    ]);
    const batch = store.nextBatch(ANY);

    expect(batch.notes.map((note) => note.text)).toStrictEqual([
      "Quick Capture is slow",
      "Love the shelf",
    ]);
    // Nothing counts as sent until the form has opened with it.
    expect(store.pending()).toHaveLength(2);
    await store.markSent(batch);
    expect(store.pending()).toStrictEqual([]);

    const saved = FeedbackFileSchema.parse(
      JSON.parse(files.get("/data/feedback.json") ?? "{}")
    );

    expect(
      saved.sent.map(({ sentAt, text }) => ({ sentAt, text }))
    ).toStrictEqual([
      { sentAt: "2026-12-05T15:00:00.000Z", text: "Quick Capture is slow" },
      { sentAt: "2026-12-05T15:00:00.000Z", text: "Love the shelf" },
    ]);
  });

  it("starts empty from a missing or damaged file", async () => {
    const missing = await openFeedbackStore("/data", memoryFs().fs, NOW);
    const damaged = await openFeedbackStore("/data", memoryFs("{oops").fs, NOW);

    expect([missing.pending(), damaged.pending()]).toStrictEqual([[], []]);
    expect(missing.nextBatch(ANY).notes).toStrictEqual([]);
  });

  it("reads the notes a previous run left", async () => {
    const store = await openFeedbackStore(
      "/data",
      memoryFs(
        JSON.stringify({
          pending: [{ createdAt: "x", id: "a", text: "left over" }],
          sent: [],
        })
      ).fs,
      NOW
    );

    expect(store.pending().map((note) => note.text)).toStrictEqual([
      "left over",
    ]);
  });

  it("keeps what didn't fit of a long note for the next send, under the same code", async () => {
    const store = await openFeedbackStore("/data", memoryFs().fs, NOW);

    await store.add("first part second part");

    const first = store.nextBatch(
      ([note]) => (note?.text.length ?? 0) <= "first part".length
    );

    await store.markSent(first);

    expect(store.pending().map((note) => note.text)).toStrictEqual([
      "second part",
    ]);
    expect(store.nextBatch(ANY).notes.map((note) => note.code)).toStrictEqual(
      first.notes.map((note) => note.code)
    );
  });

  it("gives every note its own code, and knows what it sent with each", async () => {
    const store = await openFeedbackStore("/data", memoryFs().fs, NOW);

    await store.add("Quick Capture is slow");
    await store.add("Love the shelf");
    const [slow, love] = store.pending().map((note) => note.code);

    await store.markSent(
      store.nextBatch((notes) =>
        notes.every((note) => note.text !== "Love the shelf")
      )
    );

    expect(slow).toMatch(/^FB-[A-Z0-9]{6}$/u);
    expect(love).not.toBe(slow);
    expect([
      store.sentWith(slow ?? ""),
      store.sentWith(love ?? ""),
      store.sentWith("FB-AAAAAA"),
    ]).toStrictEqual(["Quick Capture is slow", undefined, undefined]);
  });

  it("quotes only the note a shipped change was asked for, when two went in one Send", async () => {
    const store = await openFeedbackStore("/data", memoryFs().fs, NOW);

    await store.add("Capture is slow");
    await store.add("Add a dark theme");
    const batch = store.nextBatch(ANY);

    await store.markSent(batch);

    const theme = batch.notes.find((note) => note.text === "Add a dark theme");

    const [release] = showReleases(
      [
        {
          changes: [
            {
              kind: "feature",
              requestedBy: [theme?.code ?? ""],
              text: "Inset follows your system's dark mode.",
              title: "Dark theme",
            },
          ],
          version: "0.6.0",
        },
      ],
      store.sentWith
    );

    expect(batch.notes).toHaveLength(2);
    expect(release?.changes[0]?.ask).toStrictEqual({
      by: "you",
      notes: ["Add a dark theme"],
    });
  });

  it("gives notes saved before codes a code once, and keeps it", async () => {
    const { files, fs } = memoryFs(
      JSON.stringify({
        pending: [{ createdAt: "x", id: "a", text: "left over" }],
        sent: [{ createdAt: "x", id: "b", sentAt: "y", text: "sent" }],
      })
    );

    const first = await openFeedbackStore("/data", fs, NOW);
    const saved = files.get("/data/feedback.json");
    const again = await openFeedbackStore("/data", fs, NOW);

    expect(first.pending()[0]?.code).toMatch(/^FB-[A-Z0-9]{6}$/u);
    expect(again.pending()).toStrictEqual(first.pending());
    expect(files.get("/data/feedback.json")).toBe(saved);
  });

  it("changes nothing when the file can't be written", async () => {
    const { fs } = memoryFs();
    const store = await openFeedbackStore("/data", fs, NOW);

    await store.add("kept");

    const failing = {
      ...fs,
      writeAtomic: async () => {
        await Promise.reject(new Error("disk full"));
      },
    };

    const broken = await openFeedbackStore("/data", failing, NOW);

    await expect(broken.add("lost")).rejects.toThrow("disk full");
    await expect(broken.markSent(broken.nextBatch(ANY))).rejects.toThrow(
      "disk full"
    );
    expect(broken.pending().map((note) => note.text)).toStrictEqual(["kept"]);
    expect(store.pending()).toHaveLength(1);
  });
});

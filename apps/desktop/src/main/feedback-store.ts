import { randomUUID } from "node:crypto";
import path from "node:path";

import {
  EMPTY_FEEDBACK,
  feedbackBatch,
  FeedbackFileSchema,
  newFeedbackCode,
} from "@shared/feedback";
import type {
  BatchNote,
  FeedbackBatch,
  FeedbackFile,
  FeedbackNote,
} from "@shared/feedback";

import type { StoreFs } from "./shelf-store";

export interface FeedbackStore {
  /** Notes waiting for Send Feedback…, oldest first. */
  readonly pending: () => readonly FeedbackNote[];
  /** Keeps a "#feedback" note until it is sent; rejects when the file can't be written. */
  readonly add: (text: string) => Promise<void>;
  /** The waiting notes that fit in one link; nothing changes until markSent. */
  readonly nextBatch: (
    fits: (notes: readonly BatchNote[]) => boolean
  ) => FeedbackBatch;
  /**
   * Moves a batch to sent once the form has opened with it. Sent notes stay in
   * the file, so nothing written is lost; what didn't fit of a cut note keeps
   * waiting.
   */
  readonly markSent: (batch: FeedbackBatch) => Promise<void>;
  /** What this person sent with a feedback code; undefined when the code isn't theirs. */
  readonly sentWith: (code: string) => string | undefined;
}

const serialize = (feedback: FeedbackFile): string =>
  `${JSON.stringify(feedback, null, 2)}\n`;

const readFeedback = (text: string | null): FeedbackFile => {
  if (text === null) {
    return EMPTY_FEEDBACK;
  }

  try {
    const parsed = FeedbackFileSchema.safeParse(JSON.parse(text));

    return parsed.success ? parsed.data : EMPTY_FEEDBACK;
  } catch {
    return EMPTY_FEEDBACK;
  }
};

/** Feedback for the Inset team, kept in feedback.json beside the shelf and never in it. */
export const openFeedbackStore = async (
  dataDir: string,
  fs: Pick<StoreFs, "readFile" | "writeAtomic">,
  now: () => Date = () => new Date()
): Promise<FeedbackStore> => {
  const file = path.join(dataDir, "feedback.json");

  const stored = await fs.readFile(file).catch((): null => null);
  let feedback = readFeedback(stored);

  // A note saved before feedback codes existed got its code as it was read.
  // Saving it now keeps that code the same on every launch.
  if (
    stored !== null &&
    feedback !== EMPTY_FEEDBACK &&
    serialize(feedback) !== stored
  ) {
    await fs
      .writeAtomic(file, serialize(feedback))
      .catch((): void => undefined);
  }

  // Changes run one after another, and each one counts only once its file is
  // written: a failed write leaves the notes as they were.
  let queue: Promise<unknown> = Promise.resolve();

  const change = async (
    update: (current: FeedbackFile) => FeedbackFile
  ): Promise<void> => {
    const before = queue;

    const run = (async () => {
      await before;

      const changed = update(feedback);

      await fs.writeAtomic(file, serialize(changed));
      feedback = changed;
    })();

    queue = run.catch((): void => undefined);
    await run;
  };

  return {
    add: async (text) => {
      const note = {
        code: newFeedbackCode(),
        createdAt: now().toISOString(),
        id: randomUUID(),
        text,
      };

      await change((current) => ({
        ...current,
        pending: [...current.pending, note],
      }));
    },
    markSent: async (batch) => {
      if (batch.notes.length === 0) {
        return;
      }

      const sentAt = now().toISOString();
      const taken = new Map(batch.notes.map((note) => [note.id, note.text]));
      const cut = batch.rest === "" ? null : batch.notes.at(-1)?.id;

      await change((current) => ({
        pending: current.pending.flatMap((note) => {
          if (note.id === cut) {
            return [{ ...note, text: batch.rest }];
          }

          return taken.has(note.id) ? [] : [note];
        }),
        sent: [
          ...current.sent,
          ...current.pending.flatMap((note) => {
            const text = taken.get(note.id);

            return text === undefined ? [] : [{ ...note, sentAt, text }];
          }),
        ],
      }));
    },
    nextBatch: (fits) => feedbackBatch(feedback.pending, fits),
    pending: () => feedback.pending,
    sentWith: (code) => feedback.sent.find((note) => note.code === code)?.text,
  };
};

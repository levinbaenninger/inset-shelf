import { z } from "zod";

import { OnboardingRecordSchema } from "./flow";
import type { OnboardingRecord, SavedRecord } from "./flow";

export interface OnboardingStore {
  readonly read: () => Promise<SavedRecord>;
  readonly write: (saved: OnboardingRecord) => Promise<void>;
}

/** An earlier write that failed doesn't stop the next: its caller heard about it. */
const failedEarlier = (): null => null;

const OlderRecordSchema = z.object({
  version: z.number().lt(OnboardingRecordSchema.shape.version.value),
});

/** The error a read of a file that isn't there fails with. */
const MissingFileSchema = z.object({ code: z.literal("ENOENT") });

/** Reads and writes text files; the app's own atomic write fits. */
export interface OnboardingFs {
  readonly readFile: (file: string) => Promise<string>;
  readonly writeAtomic: (file: string, data: string) => Promise<void>;
}

/** The flow's state in a file of its own (onboarding.json beside the app's data), apart from the app's settings. */
export const createOnboardingStore = (
  file: string,
  fs: OnboardingFs
): OnboardingStore => {
  // One write at a time, in the order asked: an atomic write ends in a rename, and the last rename wins, newest or not.
  let last: Promise<void> = Promise.resolve();

  return {
    read: async () => {
      let text: string;

      try {
        text = await fs.readFile(file);
      } catch (error) {
        return MissingFileSchema.safeParse(error).success ? null : "unreadable";
      }

      try {
        const json: unknown = JSON.parse(text);
        const parsed = OnboardingRecordSchema.safeParse(json);

        if (parsed.success) {
          return parsed.data;
        }

        // An older build's record is this one's to replace.
        return OlderRecordSchema.safeParse(json).success ? null : "unreadable";
      } catch {
        return "unreadable";
      }
    },
    write: async (saved) => {
      const previous = last;

      const run = (async () => {
        // A failed write is its caller's to hear about; the next one still goes ahead.
        await previous.catch(failedEarlier);
        await fs.writeAtomic(file, `${JSON.stringify(saved, null, 2)}\n`);
      })();

      last = run;
      await run;
    },
  };
};

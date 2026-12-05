// What a feedback submission may hold. The /feedback page and the Worker that
// stores it (worker/feedback.ts) both check against these rules.
import { z } from "zod";

export const FACES = ["good", "okay", "bad"] as const;

export type Face = (typeof FACES)[number];

export const FACE_LABELS: Readonly<
  Record<Face, { readonly emoji: string; readonly label: string }>
> = {
  bad: { emoji: "🙁", label: "Not great" },
  good: { emoji: "🙂", label: "Good" },
  okay: { emoji: "😐", label: "Okay" },
};

export const CHANNELS = ["stable", "nightly"] as const;

export type Channel = (typeof CHANNELS)[number];

/** The most text one Send may carry, all its notes together. */
export const MAX_NOTES = 8000;

/** The most notes one Send may carry. */
export const MAX_NOTE_COUNT = 50;

const MAX_CODES = 50;

/** A feedback code the app makes for each note it sends, e.g. FB-7K3Q9M. */
const CODE = /^FB-[A-Z0-9]{4,8}$/u;

/** A note's feedback code, or null when it has none or it doesn't look like one. */
export const CodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(CODE)
  .nullable()
  .catch(null);

/** The codes that look like feedback codes, at most 50, each once; anything else is dropped. */
export const CodesSchema = z
  .union([z.string().transform((list) => list.split(",")), z.array(z.string())])
  .catch([])
  .transform((list) =>
    [
      ...new Set(
        list
          .map((code) => code.trim().toUpperCase())
          .filter((code) => CODE.test(code))
      ),
    ].slice(0, MAX_CODES)
  );

/** A note's code goes with it only once: a later note with the same code keeps none. */
const firstUseOfCodes = <T extends { readonly code: string | null }>(
  notes: readonly T[]
): T[] =>
  notes.map((note, index) =>
    note.code !== null &&
    notes.findIndex((other) => other.code === note.code) < index
      ? { ...note, code: null }
      : note
  );

/** The app's details: dropped, not refused, when they don't look like what the app sends. */
const VersionSchema = z
  .string()
  .regex(/^[\w.+-]{1,64}$/u)
  .nullable()
  .catch(null);

const OsSchema = z
  .string()
  .regex(/^[\w .()+-]{1,64}$/u)
  .nullable()
  .catch(null);

export const FaceSchema = z.enum(FACES).nullable().catch(null);

export const ChannelSchema = z.enum(CHANNELS).nullable().catch(null);

const TOO_LONG = `Please keep it under ${MAX_NOTES.toLocaleString("en")} characters.`;

/**
 * A submission: a face or some text is required. Each note keeps its own
 * code, and a note left empty isn't sent.
 */
export const FeedbackSchema = z
  .object({
    channel: ChannelSchema,
    face: FaceSchema,
    notes: z
      .array(
        z.object({
          code: CodeSchema.default(null),
          text: z.string().trim().max(MAX_NOTES, TOO_LONG),
        })
      )
      .max(
        MAX_NOTE_COUNT,
        `Please send at most ${MAX_NOTE_COUNT} notes at once.`
      )
      .default([])
      .transform((notes) =>
        firstUseOfCodes(notes.filter((note) => note.text !== ""))
      )
      .refine(
        (notes) =>
          notes.reduce((total, note) => total + note.text.length, 0) <=
          MAX_NOTES,
        TOO_LONG
      ),
    os: OsSchema,
    version: VersionSchema,
  })
  .refine((feedback) => feedback.notes.length > 0 || feedback.face !== null, {
    message: "Pick a face or write a few words.",
  });

export type Feedback = z.infer<typeof FeedbackSchema>;

/**
 * The notes Send Feedback's link carried, in order, or a kept draft of them;
 * anything that doesn't fit is cut or dropped.
 */
export const LinkNotesSchema = z
  .array(
    z.object({
      code: CodeSchema.default(null),
      text: z
        .string()
        .catch("")
        .transform((text) => text.slice(0, MAX_NOTES)),
    })
  )
  .catch([])
  .transform((notes) => firstUseOfCodes(notes.slice(0, MAX_NOTE_COUNT)));

/** One note in the form: its text, and the code the app gave it, if any. */
export type LinkNote = z.infer<typeof LinkNotesSchema>[number];

/** What the app put in Send Feedback's link: /feedback?v=…&os=…&channel=…#note=…&code=…&note=…&code=… */
export const FeedbackLinkSchema = z.object({
  channel: ChannelSchema,
  face: FaceSchema,
  notes: LinkNotesSchema,
  os: OsSchema,
  v: VersionSchema,
});

export type FeedbackLink = z.infer<typeof FeedbackLinkSchema>;

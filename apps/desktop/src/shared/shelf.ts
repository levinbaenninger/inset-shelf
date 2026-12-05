import { z } from "zod";

import { codeLanguage, isCodeCapture } from "./code-editors";
import {
  atLine,
  CodePlaceSchema,
  fileName as codeFileName,
  PATH_MAX,
  pathInProject,
  textMark,
} from "./code-place";
import { COLOR_HEX, isHexColor, nearestHue } from "./colors";
import { dateText, isoDay, isValidDay, matchesDue, parseSearch } from "./due";
import { attachmentName, entryName, firstPicture, hasWords } from "./entry";
import { OriginSchema, shownFolder } from "./file-origin";
import { safeFileName } from "./local-path";
import { copiedCode, copiedWords, fencedCode, noteTree } from "./shown-note";
import type { Copied } from "./shown-note";
import {
  isAppLink,
  isPageAddress,
  LINK_TEXT_MAX,
  LINK_URL_MAX,
  LINKS_MAX,
  linksInHtml,
  sourceLabel,
} from "./web-source";
import { appName, shownTitle, windowName } from "./window-title";

const LOWER_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Attachments are named after a UUID the app generated, keeping a short lower-case extension. */
const ATTACHMENT_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/u;

/** Captures and pasted images are always stored as PNG. */
const IMAGE_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/u;

const SCENE_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/u;

/** Room for a caption (20,000), a newline and a title (300): shelves before version 5 kept them apart, and they merge into the words. */
export const TEXT_MAX = 20_301;
export const SECTION_NAME_MAX = 60;
export const DEFAULT_SECTION_NAME = "Inbox";

export const ItemIdSchema = z.string().regex(LOWER_UUID).brand<"ItemId">();

export type ItemId = z.output<typeof ItemIdSchema>;

export const SectionIdSchema = z
  .string()
  .regex(LOWER_UUID)
  .brand<"SectionId">();

export type SectionId = z.output<typeof SectionIdSchema>;

export const AttachmentFileSchema = z.string().regex(ATTACHMENT_FILE);

const Pixel = z.number().int().min(0).max(100_000);
const Extent = z.number().int().min(1).max(100_000);

export const PIN_LABEL_MAX = 120;
export const PINS_MAX = 99;

/** A numbered map pin on an image, in image pixels; its place in the list is its number. */
export const PinSchema = z.object({
  label: z.string().max(PIN_LABEL_MAX).optional(),
  x: Pixel,
  y: Pixel,
});

export type Pin = z.output<typeof PinSchema>;

export const PinsSchema = z.array(PinSchema).max(PINS_MAX);

/** The pins with one pin's label changed; the store drops a label left empty. */
export const withPinLabel = (
  pins: readonly Pin[],
  index: number,
  label: string
): Pin[] => pins.map((pin, at) => (at === index ? { ...pin, label } : pin));

export const ImageFileSchema = z.string().regex(IMAGE_FILE);

export const ImageSchema = z.object({
  file: ImageFileSchema,
  heightPx: Extent,
  pixelsPerDip: z.number().positive().max(8),
  widthPx: Extent,
});

export type ShelfImage = z.output<typeof ImageSchema>;

/**
 * The marks a drawing was saved with, kept beside its picture so Annotate
 * can open them again to edit; the picture stays what is shown and copied.
 */
export const DrawingSceneSchema = z.object({
  /** The picture under the marks, without them; null when they were drawn on a blank page. */
  base: ImageSchema.nullable(),
  /** The marks, as JSON (drawing-scene.ts). */
  file: z.string().regex(SCENE_FILE),
});

export type DrawingScene = z.output<typeof DrawingSceneSchema>;

export const DESCRIPTION_MAX = 20_000;
export const STEP_TEXT_MAX = 500;
export const STEPS_MAX = 100;
export const WINDOWS_MAX = 20;

export const StepIdSchema = z.string().regex(LOWER_UUID);

/** One of an item's next steps. */
export const StepSchema = z.object({
  done: z.boolean(),
  id: StepIdSchema,
  text: z.string().max(STEP_TEXT_MAX),
});

export type Step = z.output<typeof StepSchema>;

export const StepsSchema = z.array(StepSchema).max(STEPS_MAX);

/**
 * A removed step back where it was, in the list as it is now: ticks and
 * edits made since the removal stay.
 */
export const withStepBack = (
  steps: readonly Step[],
  removed: { readonly step: Step; readonly index: number }
): readonly Step[] =>
  steps.some((step) => step.id === removed.step.id)
    ? steps
    : steps.toSpliced(Math.min(removed.index, steps.length), 0, removed.step);

/** A due day, `YYYY-MM-DD` in local time (due.ts). */
export const DueSchema = z.string().refine(isValidDay, "Not a calendar day.");

export const WindowIdSchema = z.string().regex(LOWER_UUID).brand<"WindowId">();

export const WINDOW_TITLE_MAX = 500;
export const APP_NAME_MAX = 200;
export const PAGE_URL_MAX = 2000;

/** Text the system reported, cut to what the saved shelf keeps, ending in "…" when cut. */
export const fitText = (text: string, max: number): string => {
  if (text.length <= max) {
    return text;
  }

  const cut = text.slice(0, max - 1);
  const last = cut.codePointAt(cut.length - 1) ?? 0;
  // Never leave half of a character that takes two code units.
  const whole = last >= 0xd8_00 && last <= 0xdb_ff ? cut.slice(0, -1) : cut;

  return `${whole}…`;
};

export type WindowId = z.output<typeof WindowIdSchema>;

/**
 * A window linked to an item: what it showed, and how to reopen it. Only the
 * main process makes these; the shelf window refers to them by id.
 */
export const WindowRefSchema = z.object({
  app: z.string().max(APP_NAME_MAX).nullable(),
  /** The app's bundle or executable, to bring it forward. */
  appPath: z.string().max(PATH_MAX).nullable(),
  capturedAt: z.iso.datetime(),
  description: z.string().max(DESCRIPTION_MAX),
  /** The file the window showed, read from the system, never from the page. */
  document: z.string().max(PATH_MAX).nullable(),
  id: WindowIdSchema,
  thumb: ImageSchema.nullable(),
  title: z.string().max(WINDOW_TITLE_MAX).nullable(),
  url: z
    .url({ protocol: /^https?$/u })
    .max(PAGE_URL_MAX)
    .nullable(),
});

export type WindowRef = z.output<typeof WindowRefSchema>;

/** What every item could hold besides its content in version 3. */
const MetaFieldsV3 = {
  description: z.string().max(DESCRIPTION_MAX),
  due: DueSchema.nullable(),
  steps: StepsSchema,
  windows: z.array(WindowRefSchema).max(WINDOWS_MAX),
};

const ItemBaseV1 = {
  createdAt: z.iso.datetime(),
  done: z.boolean(),
  id: ItemIdSchema,
  sectionId: SectionIdSchema,
};

/** Where an item came from: the app in front, its window title and, for a browser, the page. */
export const ContextSchema = z.object({
  app: z.string().max(APP_NAME_MAX).nullable(),
  /**
   * Opens the item where it was in its desktop app: a ChatGPT or T3 Code
   * thread, a Claude chat, a Notion page. Only known app schemes.
   */
  // A link that is no longer an allowed shape (or t3code-dev outside development) is dropped, so the item itself still loads.
  appLink: z
    .string()
    .nullable()
    .transform((link) => (link !== null && isAppLink(link) ? link : null))
    .default(null),
  /** The file and project a code editor showed (src/shared/code-editors.ts). One that reads odd is left out: it never costs the item or the shelf. */
  code: CodePlaceSchema.nullable().default(null).catch(null),
  title: z.string().max(WINDOW_TITLE_MAX).nullable(),
  // Items saved with a file: page address (older versions) still load; only the address is dropped, because pages open in the browser as http(s) alone.
  url: z
    .url({ protocol: /^(?:https?|file)$/u })
    .max(PAGE_URL_MAX)
    .nullable()
    .transform((url) => (url !== null && isPageAddress(url) ? url : null)),
});

export type ItemContext = z.output<typeof ContextSchema>;

export const COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "gray",
] as const;

export const ColorSchema = z.enum(COLORS);

export type ItemColor = z.output<typeof ColorSchema>;

/** A colour picked freely, kept as lowercase `#rrggbb`. */
export const HexColorSchema = z
  .string()
  .regex(/^#[\da-f]{6}$/iu)
  .transform((hex) => hex.toLowerCase())
  .brand<"HexColor">();

export type HexColor = z.output<typeof HexColorSchema>;

/** The preset shown for a custom colour where only presets are known: grey for one with little colour in it, else the nearest hue. */
export const nearestPreset = (hex: HexColor): ItemColor =>
  nearestHue(
    hex,
    COLORS.filter((color) => color !== "gray"),
    (color) => COLOR_HEX[color],
    "gray"
  );

const ItemBase = {
  ...ItemBaseV1,
  color: ColorSchema.nullable(),
  /** Set with `color` as its nearest preset, which builds without custom colours keep and show. */
  customColor: HexColorSchema.optional(),
  context: ContextSchema.nullable(),
};

/** Copied HTML larger than this is not kept; its links still are. */
export const HTML_MAX = 200_000;

export const LinkSchema = z.object({
  text: z.string().max(LINK_TEXT_MAX),
  url: z.url({ protocol: /^https?$/u }).max(LINK_URL_MAX),
});

/** How an entry came to the shelf. */
export const ViaSchema = z.enum([
  "typed",
  "selection",
  "file",
  "screenshot",
  "paste",
  "drawing",
  "area",
  "pin",
]);

export type Via = z.output<typeof ViaSchema>;

/** A picture with its pins and the marks kept beside it. */
const PictureFields = {
  image: ImageSchema,
  /** Numbered pins, in image pixels; none by default. */
  pins: PinsSchema,
  /** Set by a save in Annotate or New Drawing; shelves from before it have none. */
  scene: DrawingSceneSchema.optional(),
};

export type Picture = z.output<z.ZodObject<typeof PictureFields>>;

export const ATTACHMENT_NAME_MAX = 255;

const PNG_EXTENSION = z.string().regex(/^\.png$/iu);

export const StoredFileSchema = z.object({
  bytes: z.number().int().min(0),
  /**
   * The name the file had, used again when it is dragged or copied out. Separators, NUL and dot
   * names are replaced on load, so a shelf saved before this check still opens.
   */
  name: z.string().min(1).max(ATTACHMENT_NAME_MAX).transform(safeFileName),
  stored: AttachmentFileSchema,
});

export type StoredFile = z.output<typeof StoredFileSchema>;

/** How many attachments adding allows. */
export const ATTACHMENTS_MAX = 12;

/** How many a stored entry may hold: an older image or file that had 12 attachments keeps its own picture or file as the 13th, and Undo may put one back on a full entry. */
export const ATTACHMENTS_KEPT_MAX = ATTACHMENTS_MAX + 1;

export const AttachmentIdSchema = z
  .string()
  .regex(LOWER_UUID)
  .brand<"AttachmentId">();

export type AttachmentId = z.output<typeof AttachmentIdSchema>;

const AttachmentBase = {
  addedAt: z.iso.datetime(),
  id: AttachmentIdSchema,
  /** Where it was on disk when it was added, absolute (file-origin.ts). Captured and pasted pictures, and shelves from before it, have none. */
  origin: OriginSchema.optional().catch(undefined),
};

/** A picture an entry holds; a drawing is one whose marks have no picture under them. */
export const AttachedImageSchema = z.object({
  ...AttachmentBase,
  ...PictureFields,
  kind: z.literal("image"),
  /** Shown in tooltips, used as the file name when dragged out and in plain-text copies. No extension. */
  name: z.string().min(1).max(ATTACHMENT_NAME_MAX),
  /** How the PNG it was added from spelled its extension (.PNG), where that isn't .png: it drags out with it. */
  extension: PNG_EXTENSION.optional(),
  /** The display an area or pin was captured on. Only pictures from shelves before version 5 have one. */
  display: z.string().max(200).optional(),
});

export type AttachedImage = z.output<typeof AttachedImageSchema>;

export const AttachedFileSchema = z.object({
  ...AttachmentBase,
  file: StoredFileSchema,
  kind: z.literal("file"),
});

export type AttachedFile = z.output<typeof AttachedFileSchema>;

export const AttachmentSchema = z.discriminatedUnion("kind", [
  AttachedImageSchema,
  AttachedFileSchema,
]);

export type Attachment = z.output<typeof AttachmentSchema>;

const uniqueIds = (list: readonly { readonly id: string }[]): boolean =>
  new Set(list.map((entry) => entry.id)).size === list.length;

export const AttachmentsSchema = z
  .array(AttachmentSchema)
  .max(ATTACHMENTS_KEPT_MAX)
  .refine(uniqueIds, "Attachment ids must differ.");

/** What every item can hold besides its content: all optional, all empty by default. */
const MetaFields = { ...MetaFieldsV3, attachments: AttachmentsSchema };

export interface ItemMeta {
  readonly description: string;
  readonly due: string | null;
  // Mutable like the schema's output, so an item can be built from it.
  readonly steps: Step[];
  readonly windows: WindowRef[];
  readonly attachments: Attachment[];
}

export const NO_META: Readonly<ItemMeta> = {
  attachments: [],
  description: "",
  due: null,
  steps: [],
  windows: [],
};

/** Archive fields kept only on archived items; omitted on active ones. */
const ArchiveFields = {
  /** When the item was archived; absent on active items. */
  archivedAt: z.iso.datetime().optional(),
  /** Snapshot of the section name it came from, kept if that section is later deleted. */
  archivedFrom: z.string().max(SECTION_NAME_MAX).optional(),
  /**
   * Its section was deleted while it was archived. Its sectionId then names a
   * section that still exists, so earlier versions of the app (which need every
   * item's section to exist) can still read the shelf, and Restore puts it in
   * whichever section is active at the time.
   */
  archivedSectionGone: z.literal(true).optional(),
};

/** The words a selection was captured with; a typed note has none. */
const capturedOf = (item: {
  readonly text: string;
  readonly via: Via;
}): string | null => (item.via === "selection" ? item.text : null);

/** Raw, not trimmed: a note from an older shelf whose words are only spaces stays legal. */
const holdsSomething = (item: {
  readonly text: string;
  readonly attachments: readonly unknown[];
}): boolean => item.text !== "" || item.attachments.length > 0;

/** An entry: its words and the pictures and files it holds, at least one of the two. */
export const ItemSchema = z
  .object({
    ...ItemBase,
    ...MetaFields,
    ...ArchiveFields,
    /**
     * The HTML the app copied beside a selection's words, put back next to
     * them on Copy while the text is still those words. Never shown.
     */
    html: z.string().max(HTML_MAX).nullable(),
    /** The web links in a copied selection, which the entry lists when it is open. */
    links: z.array(LinkSchema).max(LINKS_MAX),
    text: z.string().max(TEXT_MAX),
    /**
     * The words as they came, never changed after: a selection's, or an
     * older image's or file's title and caption. Copy gives them back unread
     * while the text is still these words.
     */
    captured: z.string().max(TEXT_MAX).nullable(),
    /**
     * The HTML a selection was copied with, set aside while its words differ
     * from `captured`. `html` is then null, so a build that knows only
     * `html` never copies the captured HTML beside other words.
     */
    capturedHtml: z.string().max(HTML_MAX).optional(),
    via: ViaSchema,
  })
  .refine(holdsSomething, "An entry holds words or an attachment.");

export type ShelfItem = z.output<typeof ItemSchema>;

export const SectionSchema = z.object({
  id: SectionIdSchema,
  name: z.string().min(1).max(SECTION_NAME_MAX),
});

export type Section = z.output<typeof SectionSchema>;

interface ShelfReferences {
  readonly activeSectionId: SectionId;
  readonly sections: readonly { readonly id: SectionId }[];
  readonly items: readonly {
    readonly sectionId: SectionId;
    readonly archivedAt?: string;
  }[];
}

export const activeExists = (doc: ShelfReferences): boolean =>
  doc.sections.some((section) => section.id === doc.activeSectionId);

export const itemsBelong = (doc: ShelfReferences): boolean => {
  const ids = new Set(doc.sections.map((section) => section.id));

  return doc.items.every(
    (item) => item.archivedAt !== undefined || ids.has(item.sectionId)
  );
};

export const ShelfDocSchema = z
  .object({
    activeSectionId: SectionIdSchema,
    items: z.array(ItemSchema),
    schemaVersion: z.literal(5),
    sections: z.array(SectionSchema).min(1),
  })
  .refine(activeExists, "The active section must exist.")
  .refine(itemsBelong, "Every item must belong to a section.");

export type ShelfDoc = z.output<typeof ShelfDocSchema>;

/** A picture's file, then its marks' file and the picture under them, when kept. */
const pictureFiles = ({ image, scene }: Picture): readonly string[] => {
  if (scene === undefined) {
    return [image.file];
  }

  return scene.base === null
    ? [image.file, scene.file]
    : [image.file, scene.file, scene.base.file];
};

/** The stored files an attachment keeps: a file's own, or a picture's with its marks. */
export const attachmentFiles = (attachment: Attachment): readonly string[] =>
  attachment.kind === "file"
    ? [attachment.file.stored]
    : pictureFiles(attachment);

/** A linked window's stored picture, when it has one. */
export const windowFiles = (window: WindowRef): readonly string[] =>
  window.thumb === null ? [] : [window.thumb.file];

/**
 * Every stored file an entry keeps next to the shelf: its windows' pictures,
 * and its attachments' pictures, marks and files.
 */
export const storedFilesOf = (item: ShelfItem): readonly string[] => [
  ...item.windows.flatMap(windowFiles),
  ...item.attachments.flatMap(attachmentFiles),
];

export const emptyShelf = (sectionId: SectionId): ShelfDoc => ({
  activeSectionId: sectionId,
  items: [],
  schemaVersion: 5,
  sections: [{ id: sectionId, name: DEFAULT_SECTION_NAME }],
});

const RemoveOpSchema = z.object({
  id: ItemIdSchema,
  type: z.literal("remove"),
});

/** Puts back a deleted item: the one asked for, else the last one deleted. */
const UndoRemoveOpSchema = z.object({
  id: ItemIdSchema.optional(),
  type: z.literal("undoRemove"),
});

/** The most item ids one operation carries; a longer list goes in batches (idBatches). */
export const ITEM_IDS_MAX = 1000;

/** Splits a list of items into operations main accepts: a shelf can hold more than ITEM_IDS_MAX. */
export const idBatches = <T>(list: readonly T[]): readonly T[][] => {
  const batches: T[][] = [];

  for (let start = 0; start < list.length; start += ITEM_IDS_MAX) {
    batches.push(list.slice(start, start + ITEM_IDS_MAX));
  }

  return batches;
};

/** Moves one or more active items out of the shelf and into the archive. */
const ArchiveItemsOpSchema = z.object({
  ids: z.array(ItemIdSchema).min(1).max(ITEM_IDS_MAX),
  type: z.literal("archive"),
});

/** Restores one or more archived items back to their original section (or the active section if deleted). */
const UnarchiveItemsOpSchema = z.object({
  ids: z.array(ItemIdSchema).min(1).max(ITEM_IDS_MAX),
  type: z.literal("unarchive"),
});

/** An archived item's archive details, as they were before a restore. */
const ArchivedStateSchema = z.object({
  archivedAt: z.iso.datetime(),
  archivedFrom: z.string().max(SECTION_NAME_MAX).optional(),
  archivedSectionGone: z.literal(true).optional(),
  id: ItemIdSchema,
  sectionId: SectionIdSchema,
});

export type ArchivedState = z.output<typeof ArchivedStateSchema>;

/** Undoes a restore: the items go back to the archive as they were, with their date and section. */
const RearchiveOpSchema = z.object({
  items: z.array(ArchivedStateSchema).min(1).max(ITEM_IDS_MAX),
  type: z.literal("rearchive"),
});

/** Permanently deletes every archived item and its attachments. */
const EmptyArchiveOpSchema = z.object({ type: z.literal("emptyArchive") });

/** The narrow subset of shelf operations the read-only Archive window may request. */
export const ArchiveWindowOpSchema = z.discriminatedUnion("type", [
  ArchiveItemsOpSchema,
  UnarchiveItemsOpSchema,
  RearchiveOpSchema,
  RemoveOpSchema,
  UndoRemoveOpSchema,
  EmptyArchiveOpSchema,
]);

export type ArchiveWindowOp = z.output<typeof ArchiveWindowOpSchema>;

/** Operations the shelf window may request. Images are only added by the main process. */
export const ShelfOpSchema = z.discriminatedUnion("type", [
  z.object({
    /** Typed under the from-here chip: the opening it showed for (ShelfHere.seq). Main gives the note that window's source. */
    here: z.number().int().optional(),
    text: z.string().max(TEXT_MAX),
    type: z.literal("compose"),
  }),
  /** An entry's words; ones that say nothing clear them on an entry with an attachment, and leave them as they were on one without. */
  z.object({
    id: ItemIdSchema,
    text: z.string().max(TEXT_MAX),
    type: z.literal("editText"),
  }),
  z.object({ id: ItemIdSchema, type: z.literal("toggleDone") }),
  RemoveOpSchema,
  UndoRemoveOpSchema,
  z.object({ id: SectionIdSchema, type: z.literal("selectSection") }),
  /**
   * Makes a section, or finds the one with that name, and makes it where new items go, unless
   * `select` is false: a note filed in a new section leaves the default as it was.
   */
  z.object({
    name: z.string().min(1).max(SECTION_NAME_MAX),
    select: z.boolean().optional(),
    type: z.literal("addSection"),
  }),
  z.object({
    id: SectionIdSchema,
    name: z.string().min(1).max(SECTION_NAME_MAX),
    type: z.literal("renameSection"),
  }),
  /** Deletes a section with its items; the last section stays. */
  z.object({ id: SectionIdSchema, type: z.literal("removeSection") }),
  z.object({
    id: ItemIdSchema,
    sectionId: SectionIdSchema,
    type: z.literal("moveItem"),
  }),
  z.object({
    color: z.union([ColorSchema, HexColorSchema]).nullable(),
    id: ItemIdSchema,
    type: z.literal("setColor"),
  }),
  /** Archives the checked items of a section, the active one when none is given. */
  z.object({
    sectionId: SectionIdSchema.optional(),
    type: z.literal("clearDone"),
  }),
  ArchiveItemsOpSchema,
  UnarchiveItemsOpSchema,
  RearchiveOpSchema,
  EmptyArchiveOpSchema,
  z.object({
    description: z.string().max(DESCRIPTION_MAX),
    id: ItemIdSchema,
    type: z.literal("setDescription"),
  }),
  z.object({
    id: ItemIdSchema,
    steps: StepsSchema,
    type: z.literal("setSteps"),
  }),
  z.object({
    id: ItemIdSchema,
    stepId: StepIdSchema,
    type: z.literal("toggleStep"),
  }),
  z.object({
    due: DueSchema.nullable(),
    id: ItemIdSchema,
    type: z.literal("setDue"),
  }),
  z.object({
    description: z.string().max(DESCRIPTION_MAX),
    id: ItemIdSchema,
    type: z.literal("describeWindow"),
    windowId: WindowIdSchema,
  }),
  /** Moves a linked window to another place in the item's list. */
  z.object({
    id: ItemIdSchema,
    index: z.number().int().min(0).max(WINDOWS_MAX),
    type: z.literal("moveWindow"),
    windowId: WindowIdSchema,
  }),
  z.object({
    id: ItemIdSchema,
    type: z.literal("removeWindow"),
    windowId: WindowIdSchema,
  }),
  /** Puts back a window removed from an item; main remembers it (shelf-controller.ts). */
  z.object({
    id: ItemIdSchema,
    type: z.literal("restoreWindow"),
    windowId: WindowIdSchema,
  }),
  z.object({
    attachmentId: AttachmentIdSchema,
    id: ItemIdSchema,
    type: z.literal("removeAttachment"),
  }),
  /** Puts back an attachment removed from an item; main remembers it (shelf-controller.ts). */
  z.object({
    attachmentId: AttachmentIdSchema,
    id: ItemIdSchema,
    type: z.literal("restoreAttachment"),
  }),
  /** An attached picture's pins, kept on that picture; numbers follow the order. */
  z.object({
    attachmentId: AttachmentIdSchema,
    id: ItemIdSchema,
    pins: PinsSchema,
    type: z.literal("setAttachmentPins"),
  }),
]);

export type ShelfOp = z.output<typeof ShelfOpSchema>;

export type MainOp =
  | {
      readonly type: "addText";
      readonly text: string;
      /** The HTML copied with a selection, if the app put any on the clipboard. */
      readonly html: string | null;
      readonly via: "typed" | "selection";
      readonly context: ItemContext | null;
      /** Windows linked from the start, for a new window link. */
      readonly windows?: readonly WindowRef[];
      /** Thought or caption added alongside a captured selection. */
      readonly description?: string;
      /** Target section; falls back to the active section when omitted or unknown. */
      readonly sectionId?: SectionId;
      /** The new item's id, when main picks it; an id already on the shelf adds nothing. */
      readonly id?: ItemId;
    }
  /** A new entry holding these pictures or files: at least one, at most ATTACHMENTS_MAX. */
  | {
      readonly type: "addAttached";
      readonly via: Exclude<Via, "typed" | "selection">;
      readonly context: ItemContext | null;
      readonly attachments: readonly Attachment[];
      /** Words typed alongside, such as a screenshot's note; none when omitted. */
      readonly text?: string;
      /** Target section; falls back to the active section when omitted or unknown. */
      readonly sectionId?: SectionId;
    }
  /** Windows linked to an item afterwards, at the end of its list. */
  | {
      readonly type: "attachWindows";
      readonly id: ItemId;
      readonly windows: readonly WindowRef[];
    }
  /** A removed window back in its place (restoreWindow, in the controller). */
  | {
      readonly type: "insertWindow";
      readonly id: ItemId;
      readonly window: WindowRef;
      readonly index: number;
    }
  /** Pictures and files added to an item, at the end of its list: ids it already has are skipped, and only what fits is taken. */
  | {
      readonly type: "attach";
      readonly id: ItemId;
      readonly attachments: readonly Attachment[];
    }
  /** A removed attachment back in its place (restoreAttachment, in the controller). */
  | {
      readonly type: "insertAttachment";
      readonly id: ItemId;
      readonly attachment: Attachment;
      readonly index: number;
    }
  /** An annotated attached picture takes the place of the old one; the old files go once this is saved. */
  | {
      readonly type: "replaceAttachmentImage";
      readonly id: ItemId;
      readonly attachmentId: AttachmentId;
      readonly image: ShelfImage;
      readonly scene?: DrawingScene;
    };

export interface OpEnv {
  readonly newItemId: () => ItemId;
  readonly newSectionId: () => SectionId;
  readonly now: () => Date;
}

/** How many deleted items can still be put back; the oldest beyond it goes for good. */
export const UNDO_MAX = 10;

/** A removed item and where it stood, so an undo can put it back. */
export interface Removed {
  readonly item: ShelfItem;
  readonly index: number;
}

export interface OpResult {
  readonly doc: ShelfDoc;
  /** The item this operation created, if any. */
  readonly addedId: ItemId | null;
  /** Items gone for good: their attachments can be deleted. */
  readonly discarded: readonly ShelfItem[];
  readonly removed: Removed | null;
}

const unchanged = (doc: ShelfDoc): OpResult => ({
  addedId: null,
  discarded: [],
  doc,
  removed: null,
});

const changed = (doc: ShelfDoc): OpResult => ({ ...unchanged(doc) });

/**
 * An entry with new words. The HTML it was copied with sits beside them
 * only while they are the captured words, and is set aside otherwise, so
 * going back to them copies it again.
 */
const withWords = (item: ShelfItem, text: string): ShelfItem => {
  const { capturedHtml, ...rest } = item;
  const copiedHtml = capturedHtml ?? item.html;

  if (text === item.captured) {
    return { ...rest, html: copiedHtml, text };
  }

  return copiedHtml === null
    ? { ...rest, html: null, text }
    : { ...rest, capturedHtml: copiedHtml, html: null, text };
};

/**
 * An entry with new words. Words that say nothing are stored as none on an
 * entry that holds an attachment, and change nothing on one that holds
 * nothing else, which would then hold nothing.
 */
const withEdit = (item: ShelfItem, text: string): ShelfItem | null => {
  if (text.trim() !== "") {
    return withWords(item, text);
  }

  return item.attachments.length === 0 ? null : withWords(item, "");
};

const mapItem = (
  doc: ShelfDoc,
  id: ItemId,
  update: (item: ShelfItem) => ShelfItem | null
): ShelfDoc => ({
  ...doc,
  items: doc.items.map((item) =>
    item.id === id ? (update(item) ?? item) : item
  ),
});

const editText = (doc: ShelfDoc, id: ItemId, text: string): OpResult => {
  const item = doc.items.find((candidate) => candidate.id === id);
  const edited = item === undefined ? null : withEdit(item, text);

  return edited === null
    ? unchanged(doc)
    : changed(mapItem(doc, id, () => edited));
};

const withColor = (
  item: ShelfItem,
  color: ItemColor | HexColor | null
): ShelfItem => {
  const { customColor: _replaced, ...rest } = item;

  return color !== null && isHexColor(color)
    ? { ...rest, color: nearestPreset(color), customColor: color }
    : { ...rest, color };
};

const addItem = (doc: ShelfDoc, item: ShelfItem): OpResult => ({
  addedId: item.id,
  discarded: [],
  doc: { ...doc, items: [...doc.items, item] },
  removed: null,
});

export const sectionNamed = (
  doc: ShelfDoc,
  name: string
): Section | undefined =>
  doc.sections.find(
    (section) => section.name.toLowerCase() === name.toLowerCase()
  );

/** Returns `requested` if that section exists in `doc`, otherwise `doc.activeSectionId`. */
export const resolveSectionId = (
  doc: ShelfDoc,
  requested?: SectionId
): SectionId =>
  requested !== undefined &&
  doc.sections.some((section) => section.id === requested)
    ? requested
    : doc.activeSectionId;

/** New items go to the section with this name, made at the end if there is none. */
const addSection = (
  doc: ShelfDoc,
  raw: string,
  env: OpEnv,
  select: boolean
): OpResult => {
  const name = raw.trim().slice(0, SECTION_NAME_MAX);

  if (name === "") {
    return unchanged(doc);
  }

  const existing = sectionNamed(doc, name);

  if (existing !== undefined) {
    return select
      ? changed({ ...doc, activeSectionId: existing.id })
      : unchanged(doc);
  }

  const section: Section = { id: env.newSectionId(), name };

  return changed({
    ...doc,
    activeSectionId: select ? section.id : doc.activeSectionId,
    sections: [...doc.sections, section],
  });
};

/** A section takes a new name, unless another section already has it. */
const renameSection = (doc: ShelfDoc, id: SectionId, raw: string): OpResult => {
  const name = raw.trim().slice(0, SECTION_NAME_MAX);
  const taken = sectionNamed(doc, name);

  if (name === "" || (taken !== undefined && taken.id !== id)) {
    return unchanged(doc);
  }

  return changed({
    ...doc,
    sections: doc.sections.map((section) =>
      section.id === id ? { ...section, name } : section
    ),
  });
};

export const isArchived = (item: ShelfItem): boolean =>
  item.archivedAt !== undefined;

export const activeItems = (doc: ShelfDoc): readonly ShelfItem[] =>
  doc.items.filter((item) => !isArchived(item));

export const archivedItems = (doc: ShelfDoc): readonly ShelfItem[] =>
  doc.items.filter(isArchived);

/** The section name shown for an archived item: its live section name if still around, else the snapshot kept on archive. */
export const archivedSectionName = (
  item: ShelfItem,
  sections: readonly Section[]
): string =>
  (item.archivedSectionGone === true
    ? undefined
    : sections.find((section) => section.id === item.sectionId)?.name) ??
  item.archivedFrom ??
  DEFAULT_SECTION_NAME;

/** Deletes a section and its active items for good; archived items survive with their section name kept. */
const removeSection = (doc: ShelfDoc, id: SectionId): OpResult => {
  const removed = doc.sections.find((section) => section.id === id);
  const sections = doc.sections.filter((section) => section.id !== id);
  const [first] = sections;

  if (
    removed === undefined ||
    first === undefined ||
    sections.length === doc.sections.length
  ) {
    return unchanged(doc);
  }

  const discarded = doc.items.filter(
    (item) => item.sectionId === id && !isArchived(item)
  );

  const activeSectionId =
    doc.activeSectionId === id ? first.id : doc.activeSectionId;

  // Archived items keep the deleted section's name but point at one that exists (see archivedSectionGone).
  const items = doc.items.flatMap((item): ShelfItem[] => {
    if (item.sectionId !== id) {
      return [item];
    }

    return isArchived(item)
      ? [
          {
            ...item,
            // Already moved here from a deleted section: it keeps that section's name.
            archivedFrom:
              item.archivedSectionGone === true
                ? (item.archivedFrom ?? removed.name)
                : removed.name,
            archivedSectionGone: true,
            sectionId: activeSectionId,
          },
        ]
      : [];
  });

  return {
    addedId: null,
    discarded,
    doc: {
      ...doc,
      activeSectionId,
      items,
      sections,
    },
    removed: null,
  };
};

const compose = (doc: ShelfDoc, raw: string, env: OpEnv): OpResult => {
  const text = raw.trim();

  // A note is a note whatever it starts with: "# Name" no longer makes a section.
  if (text === "") {
    return unchanged(doc);
  }

  return addItem(doc, {
    ...NO_META,
    captured: null,
    color: null,
    context: null,
    createdAt: env.now().toISOString(),
    done: false,
    html: null,
    id: env.newItemId(),
    links: [],
    sectionId: doc.activeSectionId,
    text: text.slice(0, TEXT_MAX),
    via: "typed",
  });
};

const remove = (doc: ShelfDoc, id: ItemId): OpResult => {
  const index = doc.items.findIndex((item) => item.id === id);
  const item = doc.items[index];

  if (item === undefined) {
    return unchanged(doc);
  }

  return {
    addedId: null,
    discarded: [],
    doc: { ...doc, items: doc.items.filter((other) => other.id !== id) },
    removed: { index, item },
  };
};

const restore = (doc: ShelfDoc, removed: Removed | null): OpResult => {
  if (
    removed === null ||
    (!isArchived(removed.item) &&
      !doc.sections.some((section) => section.id === removed.item.sectionId))
  ) {
    return unchanged(doc);
  }

  const items = [...doc.items];

  items.splice(Math.min(removed.index, items.length), 0, removed.item);

  return changed({ ...doc, items });
};

const moveItem = (
  doc: ShelfDoc,
  id: ItemId,
  sectionId: SectionId
): OpResult => {
  if (!doc.sections.some((section) => section.id === sectionId)) {
    return unchanged(doc);
  }

  // Moved to the end of its new section, as if it had just been added there.
  const item = doc.items.find((candidate) => candidate.id === id);

  return item === undefined || item.sectionId === sectionId
    ? unchanged(doc)
    : changed({
        ...doc,
        items: [
          ...doc.items.filter((candidate) => candidate.id !== id),
          { ...item, sectionId },
        ],
      });
};

/**
 * The context of a capture whose kept text is `text`: its place in the code
 * knows that text for its own. Not when the shelf kept only the selection's
 * start (`clipped`): the whole of it may be nowhere in the file, so a click
 * looks for no line.
 */
const withTextMark = (
  context: ItemContext | null,
  text: string,
  clipped: boolean
): ItemContext | null =>
  context === null || context.code === null || clipped
    ? context
    : { ...context, code: { ...context.code, mark: textMark(text) } };

/** A selection or other text from main; text that says nothing once clipped adds nothing. */
const addText = (
  doc: ShelfDoc,
  op: Extract<MainOp, { readonly type: "addText" }>,
  env: OpEnv
): OpResult => {
  const text = op.text.slice(0, TEXT_MAX);

  if (text.trim() === "" || doc.items.some((item) => item.id === op.id)) {
    return unchanged(doc);
  }

  return addItem(doc, {
    ...NO_META,
    captured: capturedOf({ text, via: op.via }),
    color: null,
    context: withTextMark(op.context, text, op.text.length > TEXT_MAX),
    createdAt: env.now().toISOString(),
    description: (op.description ?? "").trim().slice(0, DESCRIPTION_MAX),
    done: false,
    html: op.html !== null && op.html.length <= HTML_MAX ? op.html : null,
    id: op.id ?? env.newItemId(),
    // Only links the stored shelf accepts, so one odd link never makes it unreadable.
    links:
      op.html === null
        ? []
        : linksInHtml(op.html).filter(
            (link) => LinkSchema.safeParse(link).success
          ),
    sectionId: resolveSectionId(doc, op.sectionId),
    text,
    via: op.via,
    windows: (op.windows ?? []).slice(0, WINDOWS_MAX),
  });
};

const sectionNamesById = (doc: ShelfDoc): ReadonlyMap<SectionId, string> =>
  new Map(doc.sections.map((section) => [section.id, section.name]));

/** Archives one or more active items, keeping a snapshot of each section name. */
const archiveItems = (
  doc: ShelfDoc,
  ids: readonly ItemId[],
  env: OpEnv
): OpResult => {
  const targets = new Set(ids);

  const matching = doc.items.some(
    (item) => targets.has(item.id) && !isArchived(item)
  );

  if (!matching) {
    return unchanged(doc);
  }

  const archivedAt = env.now().toISOString();
  const names = sectionNamesById(doc);

  return changed({
    ...doc,
    items: doc.items.map((item) =>
      targets.has(item.id) && !isArchived(item)
        ? {
            ...item,
            archivedAt,
            archivedFrom: names.get(item.sectionId) ?? DEFAULT_SECTION_NAME,
          }
        : item
    ),
  });
};

/** Restores archived items back to their original section (or the active section if deleted). */
const unarchiveItems = (doc: ShelfDoc, ids: readonly ItemId[]): OpResult => {
  const targets = new Set(ids);

  const matching = doc.items.some(
    (item) => targets.has(item.id) && isArchived(item)
  );

  if (!matching) {
    return unchanged(doc);
  }

  const sectionIds = new Set(doc.sections.map((section) => section.id));

  return changed({
    ...doc,
    items: doc.items.map((item) => {
      if (!targets.has(item.id) || !isArchived(item)) {
        return item;
      }

      const {
        archivedAt: _at,
        archivedFrom: _from,
        archivedSectionGone: gone,
        ...rest
      } = item;

      return {
        ...rest,
        sectionId:
          gone !== true && sectionIds.has(item.sectionId)
            ? item.sectionId
            : doc.activeSectionId,
      };
    }),
  });
};

/** The archive details of archived items, so a restore can be undone with rearchive. */
export const archivedStates = (
  doc: ShelfDoc,
  ids: readonly ItemId[]
): readonly ArchivedState[] => {
  const targets = new Set(ids);

  return doc.items.flatMap((item): ArchivedState[] => {
    if (!targets.has(item.id) || item.archivedAt === undefined) {
      return [];
    }

    const kept: ArchivedState = {
      archivedAt: item.archivedAt,
      id: item.id,
      sectionId: item.sectionId,
    };

    const named: ArchivedState =
      item.archivedFrom === undefined
        ? kept
        : { ...kept, archivedFrom: item.archivedFrom };

    return [
      item.archivedSectionGone === true
        ? { ...named, archivedSectionGone: true }
        : named,
    ];
  });
};

/**
 * Undoes a restore: each active item goes back to the archive with the date
 * and section it had. When that section was deleted meanwhile, it stays in
 * the one it was restored to and keeps the old section's name.
 */
const rearchiveItems = (
  doc: ShelfDoc,
  states: readonly ArchivedState[]
): OpResult => {
  const byId = new Map(states.map((state) => [state.id, state]));
  const names = sectionNamesById(doc);

  const matching = doc.items.some(
    (item) => byId.has(item.id) && !isArchived(item)
  );

  if (!matching) {
    return unchanged(doc);
  }

  return changed({
    ...doc,
    items: doc.items.map((item) => {
      const state = byId.get(item.id);

      if (state === undefined || isArchived(item)) {
        return item;
      }

      const sectionKept = names.has(state.sectionId);

      const rearchived: ShelfItem = {
        ...item,
        archivedAt: state.archivedAt,
        archivedFrom:
          state.archivedFrom ??
          names.get(state.sectionId) ??
          DEFAULT_SECTION_NAME,
        sectionId: sectionKept ? state.sectionId : item.sectionId,
      };

      return state.archivedSectionGone === true || !sectionKept
        ? { ...rearchived, archivedSectionGone: true }
        : rearchived;
    }),
  });
};

/** Archives a section's checked active items instead of deleting them. */
const clearDone = (
  doc: ShelfDoc,
  sectionId: SectionId,
  env: OpEnv
): OpResult => {
  const ids = doc.items
    .filter(
      (item) => !isArchived(item) && item.done && item.sectionId === sectionId
    )
    .map((item) => item.id);

  return ids.length === 0 ? unchanged(doc) : archiveItems(doc, ids, env);
};

/** Permanently deletes every archived item and discards its attachments. */
const emptyArchive = (doc: ShelfDoc): OpResult => {
  const discarded = doc.items.filter(isArchived);

  if (discarded.length === 0) {
    return unchanged(doc);
  }

  return {
    addedId: null,
    discarded,
    doc: {
      ...doc,
      items: doc.items.filter((item) => !isArchived(item)),
    },
    removed: null,
  };
};

/** A delete that can be undone; past UNDO_MAX the oldest pending one goes for good. */
const removeUndoably = (
  doc: ShelfDoc,
  id: ItemId,
  pending: readonly Removed[]
): OpResult => {
  const result = remove(doc, id);
  const [oldest] = pending;

  return oldest === undefined ||
    pending.length < UNDO_MAX ||
    result.removed === null
    ? result
    : { ...result, discarded: [oldest.item] };
};

/** The deletion an undo puts back: the one asked for, else the last. */
const pendingFor = (
  pending: readonly Removed[],
  id: ItemId | undefined
): Removed | null =>
  (id === undefined
    ? pending.at(-1)
    : pending.find((removed) => removed.item.id === id)) ?? null;

type RemovalOp = Extract<
  ShelfOp | MainOp,
  { readonly type: "remove" | "undoRemove" }
>;

const REMOVAL_OPS: ReadonlySet<string> = new Set(["remove", "undoRemove"]);

const isRemovalOp = (op: ShelfOp | MainOp): op is RemovalOp =>
  REMOVAL_OPS.has(op.type);

/** Items deleted or put back. */
const applyRemovalOp = (
  doc: ShelfDoc,
  op: RemovalOp,
  pending: readonly Removed[]
): OpResult => {
  switch (op.type) {
    case "remove": {
      return removeUndoably(doc, op.id, pending);
    }

    case "undoRemove": {
      return restore(doc, pendingFor(pending, op.id));
    }

    default: {
      return unchanged(doc);
    }
  }
};

type SectionOp = Extract<
  ShelfOp,
  {
    readonly type:
      | "selectSection"
      | "addSection"
      | "renameSection"
      | "removeSection";
  }
>;

const SECTION_OPS: ReadonlySet<string> = new Set([
  "selectSection",
  "addSection",
  "renameSection",
  "removeSection",
]);

const isSectionOp = (op: ShelfOp | MainOp): op is SectionOp =>
  SECTION_OPS.has(op.type);

/** The operations on sections themselves: which takes new items, their names, deleting one. */
const applySectionOp = (doc: ShelfDoc, op: SectionOp, env: OpEnv): OpResult => {
  switch (op.type) {
    case "selectSection": {
      return doc.sections.some((section) => section.id === op.id)
        ? changed({ ...doc, activeSectionId: op.id })
        : unchanged(doc);
    }

    case "addSection": {
      return addSection(doc, op.name, env, op.select !== false);
    }

    case "renameSection": {
      return renameSection(doc, op.id, op.name);
    }

    case "removeSection": {
      return removeSection(doc, op.id);
    }

    default: {
      return unchanged(doc);
    }
  }
};

/** Pins kept on the image, at most PINS_MAX, labels trimmed and empty ones dropped. */
export const clampPins = (pins: readonly Pin[], image: ShelfImage): Pin[] =>
  pins.slice(0, PINS_MAX).map((pin) => {
    const label = pin.label?.trim().slice(0, PIN_LABEL_MAX) ?? "";

    const at = {
      x: Math.min(Math.max(Math.round(pin.x), 0), image.widthPx - 1),
      y: Math.min(Math.max(Math.round(pin.y), 0), image.heightPx - 1),
    };

    return label === "" ? at : { ...at, label };
  });

const mapWindows = (
  doc: ShelfDoc,
  id: ItemId,
  update: (windows: readonly WindowRef[]) => readonly WindowRef[]
): ShelfDoc =>
  mapItem(doc, id, (item) => ({
    ...item,
    windows: [...update(item.windows)],
  }));

const moveWindow = (
  windows: readonly WindowRef[],
  windowId: WindowId,
  index: number
): readonly WindowRef[] => {
  const moving = windows.find((window) => window.id === windowId);

  if (moving === undefined) {
    return windows;
  }

  const rest = windows.filter((window) => window.id !== windowId);

  return rest.toSpliced(Math.min(index, rest.length), 0, moving);
};

type MetaOp = Extract<
  ShelfOp | MainOp,
  {
    readonly type:
      | "setDescription"
      | "setSteps"
      | "toggleStep"
      | "setDue"
      | "describeWindow"
      | "moveWindow"
      | "removeWindow"
      | "attachWindows"
      | "insertWindow"
      | "restoreWindow";
  }
>;

const META_OPS: ReadonlySet<string> = new Set([
  "setDescription",
  "setSteps",
  "toggleStep",
  "setDue",
  "describeWindow",
  "moveWindow",
  "removeWindow",
  "attachWindows",
  "insertWindow",
  "restoreWindow",
]);

const isMetaOp = (op: ShelfOp | MainOp): op is MetaOp => META_OPS.has(op.type);

/** Description, steps, due and linked windows: all optional, all edited after capture. */
const applyMetaOp = (doc: ShelfDoc, op: MetaOp): OpResult => {
  switch (op.type) {
    case "restoreWindow": {
      // The controller turns it into insertWindow, since only main remembers removed windows.
      return unchanged(doc);
    }

    case "setDescription": {
      return changed(
        mapItem(doc, op.id, (item) => ({
          ...item,
          description: op.description,
        }))
      );
    }

    case "setSteps": {
      return changed(
        mapItem(doc, op.id, (item) => ({ ...item, steps: [...op.steps] }))
      );
    }

    case "toggleStep": {
      return changed(
        mapItem(doc, op.id, (item) => ({
          ...item,
          steps: item.steps.map((step) =>
            step.id === op.stepId ? { ...step, done: !step.done } : step
          ),
        }))
      );
    }

    case "setDue": {
      return changed(mapItem(doc, op.id, (item) => ({ ...item, due: op.due })));
    }

    case "describeWindow": {
      return changed(
        mapWindows(doc, op.id, (windows) =>
          windows.map((window) =>
            window.id === op.windowId
              ? { ...window, description: op.description }
              : window
          )
        )
      );
    }

    case "moveWindow": {
      return changed(
        mapWindows(doc, op.id, (windows) =>
          moveWindow(windows, op.windowId, op.index)
        )
      );
    }

    case "removeWindow": {
      return changed(
        mapWindows(doc, op.id, (windows) =>
          windows.filter((window) => window.id !== op.windowId)
        )
      );
    }

    case "attachWindows": {
      return changed(
        mapWindows(doc, op.id, (windows) =>
          [...windows, ...op.windows].slice(0, WINDOWS_MAX)
        )
      );
    }

    case "insertWindow": {
      return changed(
        mapWindows(doc, op.id, (windows) =>
          windows.some((window) => window.id === op.window.id)
            ? windows
            : windows
                .toSpliced(Math.min(op.index, windows.length), 0, op.window)
                .slice(0, WINDOWS_MAX)
        )
      );
    }

    default: {
      return unchanged(doc);
    }
  }
};

type AttachmentOp = Extract<
  ShelfOp | MainOp,
  {
    readonly type:
      | "attach"
      | "insertAttachment"
      | "removeAttachment"
      | "restoreAttachment"
      | "replaceAttachmentImage"
      | "setAttachmentPins";
  }
>;

const ATTACHMENT_OPS: ReadonlySet<string> = new Set([
  "attach",
  "insertAttachment",
  "removeAttachment",
  "restoreAttachment",
  "replaceAttachmentImage",
  "setAttachmentPins",
]);

const isAttachmentOp = (op: ShelfOp | MainOp): op is AttachmentOp =>
  ATTACHMENT_OPS.has(op.type);

/** The item with its attachments changed; unchanged when the list comes back as it was. */
const mapAttachments = (
  doc: ShelfDoc,
  id: ItemId,
  update: (attachments: readonly Attachment[]) => readonly Attachment[]
): OpResult => {
  const item = doc.items.find((candidate) => candidate.id === id);
  const attachments = item === undefined ? [] : update(item.attachments);

  return item === undefined || attachments === item.attachments
    ? unchanged(doc)
    : changed(
        mapItem(doc, id, () => ({ ...item, attachments: [...attachments] }))
      );
};

/** New attachments at the end, in order, each id once, as many as fit. */
const attach = (
  attachments: readonly Attachment[],
  adding: readonly Attachment[]
): readonly Attachment[] => {
  const known = new Set<string>(attachments.map((attachment) => attachment.id));

  const fresh = adding.filter((attachment) => {
    const isNew = !known.has(attachment.id);

    known.add(attachment.id);

    return isNew;
  });

  // An older entry may already hold more than adding allows.
  const fitting = fresh.slice(
    0,
    Math.max(0, ATTACHMENTS_MAX - attachments.length)
  );

  return fitting.length === 0 ? attachments : [...attachments, ...fitting];
};

/** A removed attachment back in its place, up to what an entry may keep. */
const insertAttachment = (
  attachments: readonly Attachment[],
  attachment: Attachment,
  index: number
): readonly Attachment[] =>
  attachments.length >= ATTACHMENTS_KEPT_MAX ||
  attachments.some((other) => other.id === attachment.id)
    ? attachments
    : attachments.toSpliced(Math.min(index, attachments.length), 0, attachment);

const removeAttachment = (
  attachments: readonly Attachment[],
  attachmentId: AttachmentId
): readonly Attachment[] =>
  attachments.some((attachment) => attachment.id === attachmentId)
    ? attachments.filter((attachment) => attachment.id !== attachmentId)
    : attachments;

/** An attached picture's pins, clamped to it; files and unknown ids stay as they are. */
const setAttachmentPins = (
  attachments: readonly Attachment[],
  attachmentId: AttachmentId,
  pins: readonly Pin[]
): readonly Attachment[] =>
  attachments.some(
    (attachment) =>
      attachment.id === attachmentId && attachment.kind === "image"
  )
    ? attachments.map((attachment) =>
        attachment.id === attachmentId && attachment.kind === "image"
          ? { ...attachment, pins: clampPins(pins, attachment.image) }
          : attachment
      )
    : attachments;

/** The attachment keeps its id, name and pins; only its picture and the marks kept with it change. */
const replaceAttachmentImage = (
  doc: ShelfDoc,
  op: Extract<MainOp, { readonly type: "replaceAttachmentImage" }>
): OpResult => {
  const item = doc.items.find((candidate) => candidate.id === op.id);

  const old = item?.attachments.find(
    (attachment) => attachment.id === op.attachmentId
  );

  if (
    item === undefined ||
    old?.kind !== "image" ||
    old.image.file === op.image.file
  ) {
    return unchanged(doc);
  }

  // A picture with no marks kept has no scene at all.
  const { scene: _kept, ...rest } = old;

  const replaced: Attachment =
    op.scene === undefined
      ? { ...rest, image: op.image }
      : { ...rest, image: op.image, scene: op.scene };

  return {
    ...mapAttachments(doc, op.id, (attachments) =>
      attachments.map((attachment) =>
        attachment.id === op.attachmentId ? replaced : attachment
      )
    ),
    // Only files nothing names any more go: the old picture and marks.
    discarded: [item],
  };
};

/** Whether removing this attachment would leave an entry holding nothing: no words, and nothing else attached. */
const leavesNothing = (item: ShelfItem, attachmentId: AttachmentId): boolean =>
  !hasWords(item) &&
  item.attachments.every((attachment) => attachment.id === attachmentId);

/** The pictures and files an entry holds. */
const applyAttachmentOp = (doc: ShelfDoc, op: AttachmentOp): OpResult => {
  const item = doc.items.find((candidate) => candidate.id === op.id);

  switch (op.type) {
    case "attach": {
      return mapAttachments(doc, op.id, (attachments) =>
        attach(attachments, op.attachments)
      );
    }

    case "insertAttachment": {
      return mapAttachments(doc, op.id, (attachments) =>
        insertAttachment(attachments, op.attachment, op.index)
      );
    }

    case "removeAttachment": {
      return item !== undefined && leavesNothing(item, op.attachmentId)
        ? unchanged(doc)
        : mapAttachments(doc, op.id, (attachments) =>
            removeAttachment(attachments, op.attachmentId)
          );
    }

    case "restoreAttachment": {
      // The controller turns it into insertAttachment, since only main remembers removed attachments.
      return unchanged(doc);
    }

    case "replaceAttachmentImage": {
      return replaceAttachmentImage(doc, op);
    }

    case "setAttachmentPins": {
      return mapAttachments(doc, op.id, (attachments) =>
        setAttachmentPins(attachments, op.attachmentId, op.pins)
      );
    }

    default: {
      return unchanged(doc);
    }
  }
};

/** A new entry holding pictures or files and no words; refused with none, too many, or two with one id. */
const addAttached = (
  doc: ShelfDoc,
  op: Extract<MainOp, { readonly type: "addAttached" }>,
  env: OpEnv
): OpResult => {
  if (
    op.attachments.length === 0 ||
    op.attachments.length > ATTACHMENTS_MAX ||
    !uniqueIds(op.attachments)
  ) {
    return unchanged(doc);
  }

  return addItem(doc, {
    ...NO_META,
    attachments: op.attachments.map((attachment) =>
      attachment.kind === "image"
        ? { ...attachment, pins: clampPins(attachment.pins, attachment.image) }
        : attachment
    ),
    captured: null,
    color: null,
    context: op.context,
    createdAt: env.now().toISOString(),
    done: false,
    html: null,
    id: env.newItemId(),
    links: [],
    sectionId: resolveSectionId(doc, op.sectionId),
    text: (op.text ?? "").trim().slice(0, TEXT_MAX),
    via: op.via,
  });
};

type ArchiveOp = Extract<
  ShelfOp,
  {
    readonly type:
      | "archive"
      | "unarchive"
      | "rearchive"
      | "clearDone"
      | "emptyArchive";
  }
>;

const ARCHIVE_OPS: ReadonlySet<string> = new Set([
  "archive",
  "unarchive",
  "rearchive",
  "clearDone",
  "emptyArchive",
]);

const isArchiveOp = (op: ShelfOp | MainOp): op is ArchiveOp =>
  ARCHIVE_OPS.has(op.type);

const applyArchiveOp = (doc: ShelfDoc, op: ArchiveOp, env: OpEnv): OpResult => {
  switch (op.type) {
    case "archive": {
      return archiveItems(doc, op.ids, env);
    }

    case "unarchive": {
      return unarchiveItems(doc, op.ids);
    }

    case "rearchive": {
      return rearchiveItems(doc, op.items);
    }

    case "clearDone": {
      return clearDone(doc, op.sectionId ?? doc.activeSectionId, env);
    }

    case "emptyArchive": {
      return emptyArchive(doc);
    }

    default: {
      return unchanged(doc);
    }
  }
};

/**
 * Applies one operation. `pending` holds the deleted items that can still be
 * put back, oldest first; a delete past UNDO_MAX discards the oldest for good.
 */
export const applyOp = (
  doc: ShelfDoc,
  op: ShelfOp | MainOp,
  env: OpEnv,
  pending: readonly Removed[]
): OpResult => {
  if (isSectionOp(op)) {
    return applySectionOp(doc, op, env);
  }

  if (isMetaOp(op)) {
    return applyMetaOp(doc, op);
  }

  if (isAttachmentOp(op)) {
    return applyAttachmentOp(doc, op);
  }

  if (isRemovalOp(op)) {
    return applyRemovalOp(doc, op, pending);
  }

  if (isArchiveOp(op)) {
    return applyArchiveOp(doc, op, env);
  }

  switch (op.type) {
    case "compose": {
      return compose(doc, op.text, env);
    }

    case "addText": {
      return addText(doc, op, env);
    }

    case "addAttached": {
      return addAttached(doc, op, env);
    }

    case "editText": {
      return editText(doc, op.id, op.text);
    }

    case "toggleDone": {
      return changed(
        mapItem(doc, op.id, (item) => ({ ...item, done: !item.done }))
      );
    }

    case "setColor": {
      return changed(mapItem(doc, op.id, (item) => withColor(item, op.color)));
    }

    case "moveItem": {
      return moveItem(doc, op.id, op.sectionId);
    }

    default: {
      return unchanged(doc);
    }
  }
};

export const itemsInSection = (
  doc: ShelfDoc,
  sectionId: SectionId
): readonly ShelfItem[] =>
  doc.items.filter((item) => !isArchived(item) && item.sectionId === sectionId);

export interface ItemGroup {
  readonly section: Section;
  readonly active: boolean;
  readonly items: readonly ShelfItem[];
}

/** Everything a search looks at: the entry's words, its metadata, where it and its windows came from, and each picture's or file's name, pin labels, display and folder. */
const searchableText = (item: ShelfItem, home: string | null): string =>
  [
    item.text,
    item.description,
    ...item.steps.map((step) => step.text),
    ...item.windows.flatMap((window) => [
      window.title ?? "",
      window.app ?? "",
      window.url ?? "",
      window.description,
    ]),
    item.context?.app ?? "",
    item.context?.title ?? "",
    item.context?.url ?? "",
    // The file's path inside its project, its name among it; never the whole path.
    item.context?.code ? pathInProject(item.context.code) : "",
    ...item.attachments.flatMap((attachment) => [
      attachmentName(attachment),
      // The folder it came from as its row writes it, from home: never the home folder's own parts.
      attachment.origin === undefined
        ? ""
        : shownFolder(attachment.origin, home),
      ...(attachment.kind === "image"
        ? [
            attachment.display ?? "",
            ...attachment.pins.map((pin) => pin.label ?? ""),
          ]
        : []),
    ]),
  ].join(" ");

/**
 * The shelf as one list grouped by section, in section order. Without a query
 * every section shows, empty ones too. With a query only matching items show,
 * and sections without a match are left out. `due:today`, `due:overdue`,
 * `due:week`, `due:any` and `due:none` filter by due day (due.ts).
 */
export const groupItems = (
  doc: ShelfDoc,
  query: string,
  now: Date = new Date(),
  /** An item shown whatever the search: the one being typed in, whose words may stop matching. */
  keep: ItemId | null = null,
  /** The user's home folder, which a file's folder is searched from as "~". */
  home: string | null = null
): readonly ItemGroup[] => {
  const { due, terms } = parseSearch(query);
  const filtering = terms.length > 0 || due !== null;

  const matches = (item: ShelfItem): boolean => {
    if (item.id === keep) {
      return true;
    }

    if (due !== null && !matchesDue(item.due, due, now)) {
      return false;
    }

    const text = searchableText(item, home).toLocaleLowerCase();

    return terms.every((term) => text.includes(term));
  };

  return doc.sections.flatMap((section) => {
    const active = section.id === doc.activeSectionId;

    const items = doc.items.filter(
      (item) =>
        !isArchived(item) && item.sectionId === section.id && matches(item)
    );

    const shown = items.length > 0 || !filtering;

    return shown ? [{ active, items, section }] : [];
  });
};

export interface ArchiveDateGroup {
  readonly day: string | null;
  readonly label: string;
  readonly items: readonly ShelfItem[];
}

/** Archived items matching a query, newest archived first; the section an item came from counts as its words. */
export const filterArchivedItems = (
  doc: ShelfDoc,
  query: string,
  now: Date = new Date(),
  /** The user's home folder, which a file's folder is searched from as "~". */
  home: string | null = null
): readonly ShelfItem[] => {
  const { due, terms } = parseSearch(query);

  return doc.items
    .filter((item) => {
      if (!isArchived(item)) {
        return false;
      }

      if (due !== null && !matchesDue(item.due, due, now)) {
        return false;
      }

      if (terms.length === 0) {
        return true;
      }

      const text =
        `${searchableText(item, home)} ${archivedSectionName(item, doc.sections)}`.toLocaleLowerCase();

      return terms.every((term) => text.includes(term));
    })
    .toSorted((left, right) =>
      (right.archivedAt ?? "").localeCompare(left.archivedAt ?? "")
    );
};

/** How many archived items match a search query, for the Shelf's search hint. */
export const countArchivedMatches = (
  doc: ShelfDoc,
  query: string,
  now: Date = new Date(),
  home: string | null = null
): number => {
  const { due, terms } = parseSearch(query);

  if (terms.length === 0 && due === null) {
    return 0;
  }

  return filterArchivedItems(doc, query, now, home).length;
};

/** Groups newest-first archive results by their local calendar day. */
export const groupArchivedByDate = (
  items: readonly ShelfItem[],
  now: Date = new Date()
): readonly ArchiveDateGroup[] => {
  const today = isoDay(now);

  const yesterday = isoDay(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  );

  const groups = new Map<
    string | null,
    { day: string | null; label: string; items: ShelfItem[] }
  >();

  for (const item of items) {
    const date = new Date(item.archivedAt ?? "");
    const day = Number.isNaN(date.getTime()) ? null : isoDay(date);
    const group = groups.get(day);

    if (group === undefined) {
      let label = "Unknown date";

      if (day === today) {
        label = "Today";
      } else if (day === yesterday) {
        label = "Yesterday";
      } else if (day !== null) {
        label = dateText(date, now, { weekday: true });
      }

      groups.set(day, { day, items: [item], label });
    } else {
      group.items.push(item);
    }
  }

  return [...groups.values()];
};

/**
 * The shelf's rendering of words typed or edited in it, which Copy gives as
 * the shelf shows them, and of a code capture, which always copies as the
 * one block of code the shelf shows, named by its language, the editor's own
 * HTML left behind. Null for any other words still as they came, which Copy
 * gives back unread, and for words the shelf shows as nothing.
 */
const shownNote = (item: ShelfItem): Copied | null => {
  if (isCodeCapture(item)) {
    return item.text.trim() === ""
      ? null
      : copiedCode(item.text, codeLanguage(item));
  }

  const { captured, text } = item;

  if (text === captured) {
    return null;
  }

  const shown = copiedWords(noteTree(text));

  return shown.text.trim() === "" ? null : shown;
};

/**
 * The file and project a code capture came from, for Copy with Details: the
 * file's path inside the project in place of the row's short name and line,
 * else, with no code place, what the registry knows. Null for any other entry.
 */
const codeSource = (item: ShelfItem): string | null => {
  if (item.context === null || !isCodeCapture(item)) {
    return null;
  }

  // The file and project, not a page the window also showed, which follows the block.
  const { label } = sourceLabel({ ...item.context, url: null });
  const { code } = item.context;

  if (code === null) {
    return label;
  }

  const short = atLine(codeFileName(code), code);

  return label.startsWith(short)
    ? `${pathInProject(code)}${label.slice(short.length)}`
    : label;
};

/** Whether Copy gives an item's words as the shelf renders them. */
export const copiesAsShown = (item: ShelfItem): boolean =>
  shownNote(item) !== null;

/**
 * An entry's words as Copy and drag-out give them: a note or code as the
 * shelf shows it, else the words as they stand, with the HTML the app copied
 * beside them while they are still the words it came with and that HTML
 * holds any.
 */
export const copiedNote = (
  item: ShelfItem
): { readonly text: string; readonly html: string | null } => {
  const { captured, html, text } = item;

  return (
    shownNote(item) ?? {
      html:
        text !== captured || html === null || html.trim() === "" ? null : html,
      text,
    }
  );
};

/** The words an entry stands for when it is copied as text: its words as Copy gives them, else its name. */
export const itemText = (item: ShelfItem): string =>
  hasWords(item) ? copiedNote(item).text : entryName(item);

/** Whether an entry holds pictures or files. */
export const hasAttachments = (item: ShelfItem): boolean =>
  item.attachments.length > 0;

const attachmentNames = (item: ShelfItem): readonly string[] =>
  item.attachments.map(attachmentName);

/** The folders an entry's files came from, from `home`, each once, in their order. */
const fileFolders = (item: ShelfItem, home: string): readonly string[] => [
  ...new Set(
    item.attachments.flatMap((attachment) =>
      attachment.kind === "file" && attachment.origin !== undefined
        ? [shownFolder(attachment.origin, home)]
        : []
    )
  ),
];

/** A linked window as one line: its title, then where it reopens. */
const windowLine = (window: WindowRef): string => {
  const title = windowName(window);
  const where = window.url ?? window.document;

  return where === null ? title : `${title} — ${where}`;
};

/**
 * An entry's metadata as plain-text lines, in the order details shows them:
 * its first picture's labelled pins, description, steps as a Markdown
 * checklist, the due day and the linked windows. `full` (Copy with Details)
 * adds each window's own description and where the entry came from, its
 * files' folders from `home` as "~". Empty when there is none.
 */
export const detailLines = (
  item: ShelfItem,
  full: { readonly home: string } | null = null
): readonly string[] => {
  const steps = item.steps.filter((step) => step.text.trim() !== "");
  const pins = firstPicture(item)?.pins ?? [];
  const source = item.context;

  return [
    ...pins.flatMap((pin, index) =>
      pin.label === undefined ? [] : [`${index + 1} · ${pin.label}`]
    ),
    ...(item.description.trim() === "" ? [] : [item.description.trim()]),
    ...steps.map((step) => `- [${step.done ? "x" : " "}] ${step.text.trim()}`),
    ...(item.due === null ? [] : [`Due: ${item.due}`]),
    ...(item.windows.length === 0 ? [] : ["Windows:"]),
    ...item.windows.flatMap((window) => [
      `- ${windowLine(window)}`,
      ...(full !== null && window.description.trim() !== ""
        ? [`  ${window.description.trim()}`]
        : []),
    ]),
    // A code capture's details open with where it came from (codeSource).
    ...(full !== null &&
    source !== null &&
    (source.app ?? source.title) !== null &&
    codeSource(item) === null
      ? [
          `From: ${[
            appName(source.app),
            // Where in the project, never the whole path, which can name the user.
            source.code === null
              ? shownTitle(source.title, source.app)
              : atLine(pathInProject(source.code), source.code),
          ]
            .filter((part) => part !== null && part !== "")
            .join(" · ")}`,
        ]
      : []),
    // The folder from home, never the whole path: the text leaves the app.
    ...(full === null
      ? []
      : fileFolders(item, full.home).map((folder) => `From: ${folder}`)),
  ];
};

/** Whether an entry holds any metadata worth copying with it. */
export const hasDetails = (item: ShelfItem): boolean =>
  detailLines(item).length > 0;

const withUrl = (text: string, item: ShelfItem): string =>
  item.context?.url === null || item.context === null
    ? text
    : `${text}\n${item.context.url}`;

const withDetails = (head: string, details: readonly string[]): string =>
  details.length === 0 ? head : `${head}\n\n${details.join("\n")}`;

/** An entry's words, else its name, the page it came from and its metadata, for pasting where the link matters. */
export const itemTextWithLink = (item: ShelfItem): string =>
  withDetails(withUrl(itemText(item), item), detailLines(item));

/** The words Copy with Details opens with: code under the file and project it came from, fenced with its language, else the entry's words or name. */
const detailsWords = (item: ShelfItem): string => {
  const source = codeSource(item);

  return source === null || !isCodeCapture(item)
    ? itemText(item)
    : `${source}\n\n${fencedCode(item.text, codeLanguage(item))}`;
};

/**
 * Where an item came from, unabridged: the window's whole title, the app and
 * the page's address, one per line, as Copy Source copies them. Empty when the
 * item has no source.
 */
export const sourceLines = (context: ItemContext | null): readonly string[] =>
  context === null
    ? []
    : [
        ...new Set(
          [context.title, context.app, context.url].flatMap((part) =>
            part === null || part.trim() === "" ? [] : [part.trim()]
          )
        ),
      ];

/** Copy Source: the item's source, one part per line. */
export const itemSourceText = (item: ShelfItem): string =>
  sourceLines(item.context).join("\n");

/** Copy with Details: the words, the page, every piece of metadata, and the pictures and files by name. `home` is the user's home folder. */
export const itemDetailsText = (item: ShelfItem, home: string): string => {
  const names = attachmentNames(item);

  return withDetails(withUrl(detailsWords(item), item), [
    ...detailLines(item, { home }),
    ...(names.length === 0
      ? []
      : ["Attachments:", ...names.map((name) => `- ${name}`)]),
  ]);
};

/**
 * The picture an entry is and nothing more: no words, no details, and one
 * attachment, a picture. A list copies it after its lines, or alone.
 */
export const lonePicture = (item: ShelfItem): AttachedImage | null => {
  const [only, ...more] = item.attachments;

  return only?.kind === "image" &&
    more.length === 0 &&
    !hasWords(item) &&
    !hasDetails(item)
    ? only
    : null;
};

/** The line an entry adds to a list: its words, else its name; none for a lone picture. */
const listText = (item: ShelfItem): string | null =>
  lonePicture(item) === null ? itemText(item).trim() : null;

/** An entry's pictures and files as one list line; empty when it has none. */
const attachmentsLine = (item: ShelfItem): readonly string[] => {
  const names = attachmentNames(item);

  return names.length === 0 ? [] : [`Attachments: ${names.join(", ")}`];
};

const HTML_ESCAPES = {
  '"': "&quot;",
  "&": "&amp;",
  "'": "&#39;",
  "<": "&lt;",
  ">": "&gt;",
} as const;

const isEscaped = (char: string): char is keyof typeof HTML_ESCAPES =>
  Object.hasOwn(HTML_ESCAPES, char);

const escapeHtml = (text: string): string =>
  text.replaceAll(/["&'<>]/gu, (char) =>
    isEscaped(char) ? HTML_ESCAPES[char] : char
  );

/** A picture inside copied HTML, as PNG. `width` is in points, so a Retina capture pastes at its size on screen. */
export interface InlinePicture {
  readonly base64: string;
  readonly width: number;
  readonly alt: string;
}

/** Where a copy keeps an entry's picture for its HTML: attachment ids differ only within one entry. */
export const inlineKey = (item: ShelfItem, attachment: Attachment): string =>
  `${item.id}/${attachment.id}`;

/**
 * The pictures a copy puts inside its HTML, by `inlineKey`. One that is
 * absent goes by name alone; "missing" when its file can't be read.
 */
export type InlinePictures = ReadonlyMap<string, InlinePicture | "missing">;

const pictureHtml = (picture: InlinePicture): string =>
  `<img src="data:image/png;base64,${picture.base64}" width="${Math.round(picture.width)}" alt="${escapeHtml(picture.alt)}">`;

const linesHtml = (text: string): string =>
  escapeHtml(text).replaceAll("\n", "<br>");

const MISSING_PICTURE = " (picture not found)";

const namedPictureHtml = (
  name: string,
  picture: InlinePicture | "missing" | undefined
): string => {
  if (picture === undefined) {
    return `<p>${escapeHtml(name)}</p>`;
  }

  return picture === "missing"
    ? `<p>${escapeHtml(name)}${MISSING_PICTURE}</p>`
    : `<p>${escapeHtml(name)}<br>${pictureHtml(picture)}</p>`;
};

/** Copy with Details' words and metadata as HTML: a note's words as the shelf renders them, code under where it came from, then its page and metadata. */
const detailsHeadHtml = (item: ShelfItem, home: string): string => {
  const details = detailLines(item, { home });
  const shown = shownNote(item);
  const source = codeSource(item);

  if (shown === null) {
    return `<p>${linesHtml(withDetails(withUrl(itemText(item), item), details))}</p>`;
  }

  const rest = [
    item.context?.url ?? null,
    details.length === 0 ? null : details.join("\n"),
  ]
    .filter((part) => part !== null)
    .join("\n\n");

  return `${source === null ? "" : `<p>${linesHtml(source)}</p>`}${shown.html}${rest === "" ? "" : `<p>${linesHtml(rest)}</p>`}`;
};

/**
 * Copy with Details as HTML, for words the shelf renders or an entry with
 * pictures or files: the same words, rendered where the shelf renders them,
 * then each picture and file by name, a picture inline under its name.
 */
export const itemDetailsHtml = (
  item: ShelfItem,
  pictures: InlinePictures,
  home: string
): string => {
  const { attachments } = item;

  return [
    detailsHeadHtml(item, home),
    ...(attachments.length === 0 ? [] : ["<p>Attachments:</p>"]),
    ...attachments.map((attachment) =>
      namedPictureHtml(
        attachmentName(attachment),
        pictures.get(inlineKey(item, attachment))
      )
    ),
  ].join("");
};

export interface ItemList {
  /** "1. First" with following lines indented under the number, and each page link in brackets. */
  readonly text: string;
  /** The same as an ordered list, for apps that paste formatting. */
  readonly html: string;
  /** How many items the list holds. */
  readonly count: number;
}

/**
 * Entries as a numbered list, in the order given, each with its page link.
 * A lone picture adds no line; it travels as the picture itself. `pictures`
 * are put in the HTML under the entry that holds them.
 */
export const itemsAsList = (
  items: readonly ShelfItem[],
  pictures: InlinePictures = new Map()
): ItemList => {
  const entries = items.flatMap((item) => {
    const text = listText(item);

    return text === null || text === ""
      ? []
      : [
          {
            details: [...detailLines(item), ...attachmentsLine(item)],
            inline: item.attachments.flatMap((attachment) => {
              const picture = pictures.get(inlineKey(item, attachment));

              return picture === undefined || picture === "missing"
                ? []
                : [picture];
            }),
            text,
            url: item.context?.url ?? null,
          },
        ];
  });

  const lines = entries.map(({ details, text, url }, index) => {
    const marker = `${index + 1}. `;
    const [first = "", ...rest] = text.split("\n");
    const indent = " ".repeat(marker.length);
    const link = url === null ? "" : ` (${url})`;

    return [
      `${marker}${first}${link}`,
      ...rest.map((line) => `${indent}${line}`),
      ...details.flatMap((detail) =>
        detail.split("\n").map((line) => `${indent}${line}`)
      ),
    ].join("\n");
  });

  const html = entries
    .map(({ details, inline, text, url }) => {
      const body = escapeHtml(text).replaceAll("\n", "<br>");

      const link =
        url === null
          ? ""
          : ` (<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>)`;

      const more = details
        .map((detail) => `<br>${escapeHtml(detail).replaceAll("\n", "<br>")}`)
        .join("");

      const attached = inline
        .map((picture) => `<br>${pictureHtml(picture)}`)
        .join("");

      return `<li>${body}${link}${more}${attached}</li>`;
    })
    .join("");

  return {
    count: entries.length,
    html: entries.length === 0 ? "" : `<ol>${html}</ol>`,
    text: lines.join("\n"),
  };
};

/** HTML with a picture after it, inside the HTML itself, so apps that paste formatting (Mail, Notes, Teams, Outlook) show both. */
export const htmlWithPicture = (html: string, picture: InlinePicture): string =>
  `${html}<p>${pictureHtml(picture)}</p>`;

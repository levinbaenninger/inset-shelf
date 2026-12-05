import { z } from "zod";

import type { CaptureDetails } from "./capture-details";
import type { CodeEditor } from "./code-editors";
import { StrokeMarksSchema } from "./drawing-scene";
import type { DrawingMark } from "./drawing-scene";
import { defineContract, event, invoke, out, send } from "./ipc";
import { ShortcutIdSchema } from "./keybindings";
import type { ShortcutsView } from "./keybindings";
import { isLocalAbsolutePath } from "./local-path";
import { HandOffChoiceSchema, PermissionIdSchema } from "./onboarding";
import type { OnboardingView } from "./onboarding";
import type { PillView } from "./pill";
import { PRIVACY_PANES, SettingsSchema } from "./settings";
import type { SettingsView } from "./settings";
import {
  AttachmentIdSchema,
  DESCRIPTION_MAX,
  DueSchema,
  ArchiveWindowOpSchema,
  ATTACHMENTS_MAX,
  ItemIdSchema,
  PinsSchema,
  SECTION_NAME_MAX,
  SectionIdSchema,
  ShelfOpSchema,
  STEP_TEXT_MAX,
  STEPS_MAX,
  TEXT_MAX,
  WindowIdSchema,
  WINDOWS_MAX,
} from "./shelf";
import type {
  AttachmentId,
  ItemContext,
  ItemId,
  SectionId,
  ShelfDoc,
  WindowId,
} from "./shelf";
import { TutorialActionSchema } from "./tutorial";
import type { ReleaseNotes, TutorialView } from "./tutorial";

export type Permission = "granted" | "missing" | "notNeeded";

export interface ShelfStatus {
  /** Double Shift needs Accessibility on macOS; elsewhere it works without a grant. */
  readonly keys: Permission;
  /** Copying the selection works on macOS and Windows; elsewhere double Shift only toggles the shelf. */
  readonly selectionCapture: boolean;
  /** The last write failed; the shelf keeps every change in memory and saves it on the next change, copy or Retry. */
  readonly saveError: string | null;
  /** The shelf file could not be read or set aside at launch, so this session saves nothing and there is nothing to retry. */
  readonly readOnly: boolean;
  /** A capture or paste could not be completed. */
  readonly problem: string | null;
  /** The shelf floats above other windows; Window › Float on Top, or the shelf's ⋯ on Windows. */
  readonly floatOnTop: boolean;
  /** The user dragged the shelf, so it opens where they left it; Snap Back Beside Window lets go. */
  readonly heldInPlace: boolean;
  /** A quit is held because changes couldn't reach the disk; the shelf asks what to do. */
  readonly quitPrompt: QuitPrompt | null;
  /** Feedback notes waiting for Send Feedback…; the ⋯ shows the count (Windows). */
  readonly feedbackCount?: number;
}

/** "retrying" while Retry saves; "stillFailing" once a Retry has failed. */
export type QuitPromptState = "asking" | "retrying" | "stillFailing";

export interface QuitPrompt {
  /** Items that differ from what the disk holds, at least 1. */
  readonly count: number;
  readonly message: string;
  readonly state: QuitPromptState;
}

/** The prompt's title, in the shelf and in main's own dialog. */
export const quitTitle = (count: number): string =>
  count === 1
    ? "1 change couldn’t be saved"
    : `${count} changes couldn’t be saved`;

export const QuitAnswerSchema = z.enum(["retry", "discard", "cancel"]);

export type QuitAnswer = z.output<typeof QuitAnswerSchema>;

/** An item a failed save left unwritten: it shows "Not saved", with Retry and Discard changes. */
export interface NotSavedItem {
  readonly id: ItemId;
  /**
   * What sits next to Retry. `delete` for an item the disk has never held,
   * which has no saved version; null when the item already shows its saved
   * version and only the disk is behind.
   */
  readonly undo: "discard" | "delete" | null;
}

export interface ShelfView {
  readonly doc: ShelfDoc;
  readonly status: ShelfStatus;
  /** Items whose changes a failed save left unwritten, in shelf order. */
  readonly notSaved: readonly NotSavedItem[];
  /** The last Discard changes; open details put their own fields back when it changes. */
  readonly discarded: { readonly id: ItemId; readonly seq: number } | null;
  /**
   * The item to select and scroll to, set by a capture. Changes with every
   * capture. `edit` opens its text for typing, as after a new window link.
   */
  readonly focus: {
    readonly id: ItemId;
    readonly seq: number;
    readonly edit?: boolean;
    /** A screenshot's item: open details stay open, and the notice main sends offers Show. */
    readonly keepDetails?: true;
  } | null;
  /** An item can be restored with undoRemove. */
  readonly canUndo: boolean;
  /** Recall: the open items from the window the shelf opened beside; absent or null when there are none. */
  readonly here?: ShelfHere | null;
  /** The user's home folder, so a file's path shows from "~"; absent where it is not known. */
  readonly home?: string;
  /** The code editors main knows, whose items open their file on a click; absent, the registry's own. */
  readonly editors?: readonly CodeEditor[];
  /** Whether main looks up chat titles and links (the setting): only then does a ChatGPT item kept by its title alone offer its thread. Absent, it does not. */
  readonly chatLookups?: boolean;
}

/** The open items from the window the shelf opened beside (src/shared/recall.ts). */
export interface ShelfHere {
  readonly ids: readonly ItemId[];
  /** The window's place in a few words: "GitHub · acme/app #12". */
  readonly label: string;
  /** Changes with every opening, and when another window comes to the front of the open shelf. */
  readonly seq: number;
  /** Opened from the recall pill: the list starts filtered to these items. */
  readonly filter: boolean;
}

/** The fields the field shortcuts (⌘D, ⌘⇧D, ⌘⇧S) open in details. */
export type DetailField = "description" | "due" | "steps";

/** App-menu choices the shelf window carries out itself, so its own state (editing, undo) stays in one place. */
/** What the menu bar's Item menu asks of the selected item. */
export type ItemAction =
  | "copyList"
  | "copyWithLink"
  | "copyDetails"
  | "open"
  | "edit"
  | "details"
  | "linkWindow"
  | "toggleDone"
  | "previousSection"
  | "nextSection"
  | "archive"
  | "remove";

export type ShelfCommand =
  | { readonly kind: "newSection" }
  /** ⌘D, ⌘⇧D, ⌘⇧S: details open with that field focused or added. */
  | { readonly kind: "field"; readonly field: DetailField }
  /** ⌘/ and Help › Keyboard Shortcuts. */
  | { readonly kind: "shortcuts" }
  | { readonly kind: "item"; readonly action: ItemAction }
  /** Edit › Redo, which a note field takes from its own history. */
  | { readonly kind: "redo" }
  /** Edit › Select All: a text field selects its text, the list all its items. */
  | { readonly kind: "selectAll" }
  /** Edit › Clear Checked Items: the shelf asks first. */
  | { readonly kind: "clearDone" }
  /** `text` is a draft handed over from Quick Capture: it goes in the composer after what is there. */
  | { readonly kind: "newNote"; readonly text?: string }
  | { readonly kind: "find" }
  /** ⌘K: the command palette opens, or closes when it is open. */
  | { readonly kind: "palette" }
  /** Take Screenshot's keys with the shelf in front: into the note field when it has focus, else straight to the shelf. */
  | { readonly kind: "takeScreenshot" }
  /** Edit › Copy and Undo: a text field keeps its own, otherwise they act on items. */
  | { readonly kind: "copy" }
  | { readonly kind: "undo" };

export type ActionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      /** A copy refused because its items aren't saved: Retry saves them, then it can be copied. */
      readonly retrySave?: true;
    };

/**
 * How a copy of shelf items ended. `completed`: the items Mark as done when
 * copied checked off, for Copy and Copy as List; left out when it checked
 * none. `superseded`: a copy started after it reached the clipboard first,
 * so this one put nothing there. It is no copy, and no failure to tell the
 * user of: the clipboard holds what they copied last.
 */
export type CopyResult =
  | ActionResult
  | { readonly ok: true; readonly completed: readonly ItemId[] }
  | { readonly ok: false; readonly superseded: true };

/** What attaching to an item did: the attachments it put there, and why any or all weren't, or null when all were. */
export interface AttachResult {
  readonly attached: readonly AttachmentId[];
  readonly message: string | null;
}

const PASTE_MAX_BYTES = 30 * 1024 * 1024;

/** The most files one drop or paste hands main by path: the page says so for more, and main refuses them. */
export const DROPPED_PATHS_MAX = 50;

/** Paths of files the user dropped, pasted or picked; each must be an absolute local path. */
const LocalPathsInput = z
  .array(
    z
      .string()
      .min(1)
      .max(4096)
      .refine(isLocalAbsolutePath, "Not an absolute local path")
  )
  .min(1)
  .max(DROPPED_PATHS_MAX);

/**
 * The in-app tutorial (src/main/tutorial/, src/renderer/tutorial/), in
 * every window that shows a hint: its view, and what the page asks or reports.
 */
const tutorialEvents = { tutorial: event<TutorialView>() } as const;

const tutorialMethods = {
  getTutorial: invoke(z.void(), out<TutorialView>()),
  tutorial: send(TutorialActionSchema),
} as const;

/** The Description, Next Steps and Due a new note can carry. */
const CaptureDetailsFields = {
  description: z.string().max(DESCRIPTION_MAX).optional(),
  due: DueSchema.nullable().optional(),
  keepBullets: z.boolean().optional(),
  steps: z
    .array(z.string().max(STEP_TEXT_MAX))
    .max(STEPS_MAX)
    .readonly()
    .optional(),
};

const AttachmentIds = z
  .array(z.string().min(1).max(64))
  .max(ATTACHMENTS_MAX)
  .readonly();

/** The windows a Quick Capture note keeps, by id, each with the description typed for it. */
const CaptureWindowsInput = z
  .array(
    z.object({
      description: z.string().max(DESCRIPTION_MAX),
      id: WindowIdSchema,
    })
  )
  .max(WINDOWS_MAX)
  .readonly();

export type CaptureWindowChoice = z.output<typeof CaptureWindowsInput>[number];

/**
 * The section one note goes to, picked with "#" or the section button: one there is, or one to
 * make when the note is saved. Null, where it is allowed, is the section new items go to.
 */
const NoteSectionSchema = z.union([
  z.object({ sectionId: SectionIdSchema }),
  z.object({ newSection: z.string().trim().min(1).max(SECTION_NAME_MAX) }),
  // "#feedback": the note goes to the Inset team's feedback, not the shelf (see shared/feedback.ts).
  z.object({ feedback: z.literal(true) }),
]);

export type NoteSection =
  | { readonly sectionId: SectionId }
  | { readonly newSection: string }
  | { readonly feedback: true };

/** Whether a note's pick is "#feedback" rather than a section. */
export const isFeedbackPick = (
  section: NoteSection | null | undefined
): section is { readonly feedback: true } =>
  section !== null && section !== undefined && "feedback" in section;

/** A note saved from a note field: where it went, so the shelf can offer to show it. */
export type NoteResult =
  | {
      readonly ok: true;
      readonly itemId: ItemId;
      readonly sectionId: SectionId;
      readonly sectionName: string;
    }
  /** A "#feedback" note: kept for Send Feedback…, not on the shelf. */
  | { readonly ok: true; readonly feedback: true }
  | { readonly ok: false; readonly message: string };

/** Pictures and files attached to an item after capture (src/main/attachments.ts). */
const attachmentMethods = {
  /** The file dialog, for files to attach to this item. */
  pickFilesFor: send(ItemIdSchema),
  /** Files dropped on an item's row, by path; main reads them. Hidden from the page like addFiles: it reaches main only through insetFiles.addTo. */
  addFilesTo: invoke(
    z.object({
      id: ItemIdSchema,
      paths: LocalPathsInput,
    }),
    out<AttachResult>()
  ),
  /** A picture pasted with the item open, or with null the clipboard's own: main reads it. */
  pasteImageTo: invoke(
    z.object({
      bytes: z
        .instanceof(Uint8Array)
        .refine((bytes) => bytes.byteLength <= PASTE_MAX_BYTES)
        .nullable(),
      id: ItemIdSchema,
    }),
    out<AttachResult>()
  ),
  /** Drags one attachment out as a file: a picture with its pins drawn in, a file as itself. */
  startAttachmentDrag: send(
    z.object({ attachmentId: AttachmentIdSchema, id: ItemIdSchema })
  ),
  /** New Drawing in details: a blank page in the drawing window, saved as this item's attachment. */
  newDrawingFor: send(ItemIdSchema),
  /**
   * Opens one of an item's attachments: a picture in the drawing window, to
   * look at or draw on, `pinMode` with the Pin tool; a file in its app, from
   * a named copy. `row`: the entry's own picture, opened from its row, so a
   * save brings the row into view.
   */
  openAttachment: send(
    z.object({
      attachmentId: AttachmentIdSchema,
      id: ItemIdSchema,
      pinMode: z.boolean(),
      row: z.literal(true).optional(),
    })
  ),
  /** Show in Finder or File Explorer: main shows one of an item's files at the path it was added from, by its ids alone. */
  showAttachmentFile: send(
    z.object({ attachmentId: AttachmentIdSchema, id: ItemIdSchema })
  ),
} as const;

export const shelfContract = defineContract({
  events: {
    command: event<ShelfCommand>(),
    /** Quitting: the page sends every edit it still holds, then answers with `settled` and this number. */
    settle: event<number>(),
    /** A short note on something main did, shown as a toast: a confirmation, or why it failed. `show`: the item it names, which open details offer to show. */
    notice: event<{
      readonly message: string;
      readonly tone: NoticeTone;
      readonly show?: ItemId;
    }>(),
    view: event<ShelfView>(),
    /** Main showed the shelf: the page puts the caret in the note field unless something is under way. */
    shown: event<null>(),
    /** Items a copy the shelf didn't ask for checked off, the drawing window's Copy and Save: the shelf offers their Undo. */
    checkedOff: event<readonly ItemId[]>(),
    /** The keyboard shortcuts changed, here or by a reset. */
    shortcuts: event<ShortcutsView>(),
    ...tutorialEvents,
  },
  global: "insetShelf",
  methods: {
    ...tutorialMethods,
    ...attachmentMethods,
    /** Getting Started in the ⋯ menu (Windows): the checklist comes back. */
    gettingStarted: send(z.void()),
    /** Show Me Around in the ⋯ menu (Windows): the walkthrough. */
    showMeAround: send(z.void()),
    /** What's New in the ⋯ menu (Windows): the card comes back. */
    whatsNew: send(z.void()),
    /** Changelog in the ⋯ menu (Windows), or What's new's All Releases: every release's changes, in their own window. */
    openChangelog: send(z.void()),
    /** Send Feedback… in the ⋯ menu (Windows): the feedback page, in the browser. */
    sendFeedback: send(z.void()),
    /**
     * A menu in the shelf opened (true) or the last one closed: meanwhile
     * the menu takes every key, so main holds back the menu bar's keys.
     */
    menuOpen: send(z.boolean()),
    /** A notice main sent is on the page, for the trial log; the page says nothing of one that never rendered. */
    noticeShown: send(
      z.object({
        message: z.string().max(2000),
        tone: z.enum(["done", "failed"]),
      })
    ),
    getShortcuts: invoke(z.void(), out<ShortcutsView>()),
    /** New keys for a shortcut, null to remove them; refused when they don't fit or are taken. */
    setShortcut: invoke(
      z.object({
        binding: z.string().min(1).max(80).nullable(),
        id: ShortcutIdSchema,
      }),
      out<ActionResult>()
    ),
    /** Puts a shortcut back to its default, or every shortcut (null). */
    resetShortcut: invoke(ShortcutIdSchema.nullable(), out<ActionResult>()),
    /**
     * Keyboard Shortcuts is recording new keys (true) or stopped: meanwhile
     * the global shortcuts and double taps are let go, so the keys reach the page.
     */
    recordingShortcut: send(z.boolean()),
    /**
     * Files dropped or pasted into the shelf, by path; main reads them, and its
     * notice says how it went once they are on disk. NOT reachable from the
     * page: the shelf preload hides this method (HIDDEN_METHODS in
     * src/preload/shelf.ts) and exposes insetFiles.add(files: File[]) instead,
     * which turns each File into its path with webUtils.getPathForFile (only
     * a file the user dropped or picked has one). The path strings exist only
     * between the preload and main; main re-checks each is an absolute local
     * path and a regular file.
     */
    addFiles: invoke(LocalPathsInput, out<ActionResult>()),
    apply: send(ShelfOpSchema),
    /** The file dialog, from the "+" in the note field. */
    attachFiles: send(z.void()),
    copy: invoke(ItemIdSchema, out<CopyResult>()),
    /** Items as one numbered list, in the order given, with the first image beside it. */
    copyList: invoke(z.array(ItemIdSchema).min(1).max(1000), out<CopyResult>()),
    /** The item's words and the page it came from, as text, with its metadata when it has any. */
    copyWithLink: invoke(ItemIdSchema, out<CopyResult>()),
    /** The window title, app and address the item came from, whole, as text. */
    copySource: invoke(ItemIdSchema, out<CopyResult>()),
    /** The item's title, words, page and every piece of metadata, as text. */
    copyDetails: invoke(ItemIdSchema, out<CopyResult>()),
    /** File › New Window Link…: the picker, in its own window; picking makes a note. */
    newWindowLink: send(z.void()),
    /** Link Window… in details: the picker, adding to this item. */
    linkWindows: send(ItemIdSchema),
    /** Opens a linked window's page or file, else brings its app forward. */
    reopenWindow: send(
      z.object({ id: ItemIdSchema, windowId: WindowIdSchema.optional() })
    ),
    dismissProblem: send(z.void()),
    /** Retry in the "Not saved to disk" banner: writes every change the disk doesn't hold yet. */
    retrySave: invoke(z.void(), out<ActionResult>()),
    /** The held quit's prompt: Retry, Quit without saving, or Cancel. */
    answerQuit: send(QuitAnswerSchema),
    /** Discard changes on an item a failed save left unwritten: it goes back to what the disk holds. */
    discardChanges: send(ItemIdSchema),
    /** The page has sent every edit it held when `settle` asked, up to this number. */
    settled: send(z.number().int().min(0)),
    /** How many edits the page holds that it hasn't sent yet; it says so whenever the number changes. */
    drafts: send(z.number().int().min(0).max(1000)),
    getView: invoke(z.void(), out<ShelfView>()),
    hide: send(z.void()),
    /** Copy and Undo inside a text field, done by the window's own edit commands. */
    nativeEdit: send(z.enum(["copy", "undo", "redo", "selectAll"])),
    newDrawing: send(z.void()),
    /** The user guide, in the browser: Help in the shelf's ⋯, and Help › Inset Shelf Help. */
    openHelp: send(z.void()),
    /** Double Shift is off: the onboarding opens at Accessibility. */
    setUpDoubleShift: send(z.void()),
    /**
     * Opens the page an item was captured from, or one of the links in it;
     * main opens only an address the item holds, over http or https.
     */
    openLink: send(
      z.object({ id: ItemIdSchema, url: z.string().max(2000).optional() })
    ),
    /** Opens the Archive window, optionally pre-filtered to a search query. */
    openArchive: send(z.string().max(500).optional()),
    openSettings: send(z.void()),
    /** Window › Float on Top. */
    setFloatOnTop: send(z.boolean()),
    /** Snap Back Beside Window, in the shelf's ⋯. */
    snapBack: send(z.void()),
    pasteImage: send(
      z
        .instanceof(Uint8Array)
        .refine((bytes) => bytes.byteLength <= PASTE_MAX_BYTES)
    ),
    /** Take Screenshot in the note field's "+": the shelf hides for the selection, and the picture waits beside the note. */
    takeScreenshot: invoke(z.void(), out<ComposerAttachResult>()),
    /** Take Screenshot's keys away from the note field: the picture goes straight to the shelf. */
    saveScreenshot: send(z.void()),
    /** Pictures removed from the note field before it was saved. */
    discardAttachments: send(AttachmentIds),
    /**
     * A note from the field at the foot of the shelf that carries details, pictures or its own
     * section; a plain note goes by `compose`. `reveal`: the shelf shows it, else the page says where it went.
     */
    submitNote: invoke(
      z.object({
        ...CaptureDetailsFields,
        attachments: AttachmentIds,
        /** Typed under the from-here chip: the opening it showed for (ShelfHere.seq). Main gives the note that window's source. */
        here: z.number().int().optional(),
        reveal: z.boolean(),
        section: NoteSectionSchema.nullable(),
        text: z.string().max(TEXT_MAX),
      }),
      out<NoteResult>()
    ),
  },
  name: "shelf",
});

/** A done thing gets a tick; a failed one says so. */
export type NoticeTone = "done" | "failed";

/** The notice window's corner nearest the pointer, where the notice is drawn. */
export type NoticeCorner =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

/** What the pill shows (src/shared/pill.ts). */
export type ToastView = PillView;

export type { PillView } from "./pill";

export interface SectionSummary {
  readonly id: SectionId;
  readonly name: string;
}

/** Raw accelerators (toggleShelf may be a double tap), formatted where shown; null when unset. */
export interface AddMenuShortcuts {
  readonly attachFiles: string | null;
  readonly description: string | null;
  readonly due: string | null;
  readonly steps: string | null;
  readonly takeScreenshot: string | null;
  readonly toggleShelf: string | null;
  readonly newDrawing: string | null;
  readonly newWindowLink: string | null;
}

export interface CaptureSelection {
  readonly text: string;
  readonly context: ItemContext | null;
}

/**
 * A picture waiting in a composer until its note is saved: main holds the image,
 * the page shows the thumbnail and names it by `id` when it saves or lets it go.
 */
export interface ComposerAttachment {
  readonly id: string;
  /** A small `data:` PNG for the strip above the note. */
  readonly thumbUrl: string;
  readonly widthPx: number;
  readonly heightPx: number;
}

export type ComposerAttachResult =
  | { readonly ok: true; readonly attachment: ComposerAttachment }
  | { readonly ok: false; readonly message: string };

/** A window linked to the note in Quick Capture, waiting to be saved with it. */
export interface CaptureLinkedWindow {
  readonly id: WindowId;
  /** As details names it: the page or document, else the app. */
  readonly name: string;
  readonly app: string | null;
  /** A small `data:` PNG for the row under the note; empty when none was taken. */
  readonly thumbUrl: string;
  readonly description: string;
}

/** A Quick Capture draft put aside by an action that hid the window, put back when it opens. */
export interface CaptureDraft {
  readonly text: string;
  readonly details: CaptureDetails | null;
  /** False when the source chip was removed. */
  readonly keepSource?: boolean;
  /** Screenshots and pasted pictures waiting to be saved with the note. */
  readonly attachments?: readonly ComposerAttachment[];
  /** The section picked for this note; none for the section new items go to. */
  readonly section?: NoteSection | null;
}

/** What the floating Quick Capture window shows. */
export interface CaptureView {
  readonly seq: number;
  readonly selection: CaptureSelection | null;
  /**
   * Where Quick Capture was opened from: the app, window, page and code file in
   * front, read with or without a selection. Saved as the note's source unless removed.
   */
  readonly source?: ItemContext | null;
  /** Windows linked to the note with Link Window…, saved with it. */
  readonly windows?: readonly CaptureLinkedWindow[];
  readonly sections: readonly SectionSummary[];
  readonly activeSectionId: SectionId;
  readonly shortcuts: AddMenuShortcuts;
  /** The draft put aside before an attach, drawing, link, or screenshot, put back in the fields. */
  readonly draft?: CaptureDraft;
  /** Why the window came back, as after a screenshot that could not be saved. */
  readonly error?: string;
}

export type CaptureSubmitResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/** A new screenshot on its card beside the shelf. */
export interface ScreenshotView {
  /** Changes with every screenshot; actions name it, so they never reach a newer one. */
  readonly seq: number;
  readonly imageUrl: string;
  readonly widthPx: number;
  readonly heightPx: number;
  /** Where its save stands. */
  readonly save: ShotSave;
  readonly sections: readonly SectionSummary[];
  readonly activeSectionId: SectionId;
  readonly shortcuts: AddMenuShortcuts;
  /** The window in front when the screenshot was taken, read just after: saved as its source unless removed. */
  readonly source?: ItemContext | null;
}

/** Which add saves the screenshot: Add to Shelf, or a drop on an item. */
export type ShotSaveTo = "shelf" | "item";

/**
 * Where the shelf shows the card's screenshot right now, not saved: as a row
 * of its own, or attached to an item, with the name the card shows for it.
 * The shelf owns it there. Retry for that place is the card's only add,
 * until the user takes the screenshot off the shelf.
 */
export type ShotPlaced =
  | { readonly to: "shelf" }
  | { readonly to: "item"; readonly id: ItemId; readonly label: string };

/**
 * A screenshot card's save: none yet, writing (its button reads Saving…, a
 * drop's save too), or failed (the card says why). `placed` is read from the
 * shelf each time the view is sent. While it is null, nothing holds the
 * screenshot and the card offers Add to Shelf, and a drop on an item.
 */
export type ShotSave =
  | { readonly state: "idle" }
  | { readonly state: "saving"; readonly placed: ShotPlaced | null }
  | {
      readonly state: "failed";
      readonly message: string;
      readonly placed: ShotPlaced;
    }
  | {
      readonly state: "failed";
      readonly message: string;
      readonly placed: null;
      /** "shelf" when Add to Shelf reads Retry; null when it reads Add to Shelf (a failed drop's retry is another drag). */
      readonly to: "shelf" | null;
    }
  | {
      /** A write landed the screenshot on its item while the card's composer holds words. An attachment keeps no caption, so the card stays for them. */
      readonly state: "saved";
      readonly placed: Extract<ShotPlaced, { readonly to: "item" }>;
    };

const Seq = z.number().int().min(0);

const ScreenshotSaveInput = z.object({
  /** False once the source chip was removed: the screenshot is saved without where it was taken. */
  keepSource: z.boolean().optional(),
  note: z.string().max(TEXT_MAX).optional(),
  /** The section picked for this screenshot; none for where new items go. */
  section: NoteSectionSchema.nullable().optional(),
  seq: Seq,
});

/** What the page holds when an action hides it; main keeps it aside for the next open. */
const CaptureDraftInput = z.object({
  attachments: AttachmentIds.optional(),
  details: z.object(CaptureDetailsFields).nullable(),
  keepSelection: z.boolean(),
  keepSource: z.boolean().optional(),
  section: NoteSectionSchema.nullable().optional(),
  text: z.string().max(TEXT_MAX),
  windows: CaptureWindowsInput.optional(),
});

const CaptureActionInput = z.object({ draft: CaptureDraftInput, seq: Seq });

interface OpenShelfCommand {
  readonly kind: "openShelf";
}

/** The menu's Attach Files, New Drawing and New Window Link, run through the page's seq guard. */
interface CaptureMenuCommand {
  readonly kind:
    | "attachFiles"
    | "description"
    | "due"
    | "newDrawing"
    | "newWindowLink"
    | "steps"
    | "takeScreenshot";
}

/** Main asks for the page's draft; the reply names `request`, so a late answer to an earlier ask is not taken for this one. */
interface StashDraftCommand {
  readonly kind: "stashDraft";
  readonly request: number;
}

/** A line for the open page to show under what it holds, as why Double Shift read no selection. */
interface SayCommand {
  readonly kind: "say";
  readonly line: string;
}

/** Takes back `line` once a later Double Shift read the selection; a line the page shows for another reason stays. */
interface UnsayCommand {
  readonly kind: "unsay";
  readonly line: string;
}

/** Something main asks the capture page to do; a new kind is one more `|` member. */
export type CaptureCommand =
  | OpenShelfCommand
  | SayCommand
  | UnsayCommand
  | StashDraftCommand
  | CaptureMenuCommand;

export const captureContract = defineContract({
  events: {
    command: event<CaptureCommand>(),
    view: event<CaptureView | null>(),
  },
  global: "insetCapture",
  methods: {
    /** Hidden from the page in preload/capture.ts and exposed only via insetFiles.add. */
    addFiles: invoke(LocalPathsInput, out<ActionResult>()),
    attachFiles: send(CaptureActionInput),
    dismiss: send(Seq),
    /** Esc with pictures waiting: the window hides and the draft waits for the next open, so no screenshot is lost to a stray key. */
    putAside: send(CaptureActionInput),
    fitHeight: send(z.number().int().min(80).max(700)),
    getView: invoke(z.void(), out<CaptureView | null>()),
    menuOpen: send(z.boolean()),
    newDrawing: send(CaptureActionInput),
    /** Link Window…: the picker opens over Quick Capture, which keeps its draft; the windows chosen join the note. */
    newWindowLink: send(CaptureActionInput),
    /** The draft goes with it: plain text moves to the shelf, anything more keeps the window open. */
    openShelf: send(CaptureActionInput),
    /** A picture pasted or dropped in: it waits beside the note and is saved with it. */
    pasteImage: invoke(
      z.object({
        bytes: z
          .instanceof(Uint8Array)
          .refine((bytes) => bytes.byteLength <= PASTE_MAX_BYTES),
        seq: Seq,
      }),
      out<ComposerAttachResult>()
    ),
    setHasDraft: send(z.boolean()),
    /** The page's answer to the `stashDraft` command: its draft, for main to keep aside before a new selection replaces it. */
    stashDraft: send(
      z.object({
        draft: CaptureDraftInput,
        request: z.number().int(),
        seq: Seq,
      })
    ),
    /** Hides the window for the selection; Quick Capture comes back with the draft, and the screenshot beside it when one was taken. */
    takeScreenshot: invoke(CaptureActionInput, out<ActionResult>()),
    submit: invoke(
      z.object({
        ...CaptureDetailsFields,
        attachments: AttachmentIds.optional(),
        keepSelection: z.boolean(),
        keepSource: z.boolean().optional(),
        section: NoteSectionSchema.nullable(),
        seq: Seq,
        text: z.string().max(TEXT_MAX),
        windows: CaptureWindowsInput.optional(),
      }),
      out<CaptureSubmitResult>()
    ),
  },
  name: "capture",
});

export type CaptureContract = typeof captureContract;

export const toastContract = defineContract({
  events: { view: event<ToastView>() },
  global: "insetToast",
  methods: {
    getView: invoke(z.void(), out<ToastView | null>()),
    /** The pointer is on the notice: it takes the click and stays until the pointer leaves. */
    hover: send(z.boolean()),
    /** Opens the shelf at what the notice named; `seq` keeps a late click from reaching a newer notice. */
    open: send(Seq),
    /** The recall pill's close button: this place stays quiet from now on. */
    dismiss: send(Seq),
  },
  name: "toast",
});

export const screenshotContract = defineContract({
  events: {
    view: event<ScreenshotView | null>(),
    ...tutorialEvents,
  },
  global: "insetScreenshot",
  methods: {
    ...tutorialMethods,
    addToShelf: send(ScreenshotSaveInput),
    /** The only Retry adding to “…”: main refuses it once the shelf shows the screenshot on another item, or on none. */
    addToItem: send(z.object({ id: ItemIdSchema, seq: Seq })),
    /** Adds it to the shelf and opens it to draw on. */
    annotate: send(ScreenshotSaveInput),
    attachFiles: send(Seq),
    copy: send(Seq),
    dismiss: send(Seq),
    /** The composer's words and section as they stand, sent as they change: main never closes the card over words only the composer holds. */
    draft: send(ScreenshotSaveInput),
    getView: invoke(z.void(), out<ScreenshotView | null>()),
    /** Keeps the card on screen until it is used or dismissed. */
    hold: send(Seq),
    /** The pointer is on the card, which then stays. */
    hover: send(z.boolean()),
    menuOpen: send(z.boolean()),
    newDrawing: send(Seq),
    newWindowLink: send(Seq),
    openShelf: send(Seq),
    /** Saves it as a PNG in the Downloads folder. */
    saveToDownloads: send(Seq),
    /** Drags the screenshot out as a file: onto an item in the shelf, or into another app. Dropped on the shelf off any item, it takes the composer's caption. */
    startDrag: send(ScreenshotSaveInput),
    /** Whether the caption holds text: a newer screenshot must not replace a card with one. */
    captioned: send(z.boolean()),
    typing: send(z.boolean()),
  },
  name: "screenshot",
});

const DRAWING_MAX_BYTES = 30 * 1024 * 1024;

/** The picture under the marks in the drawing window: an item's, without the marks a save kept beside it. */
export interface DrawingImage {
  /** For showing it; the pixels for the saved copy come from getImage. */
  readonly url: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly pixelsPerDip: number;
}

/** What the drawing window opens: the picture, the marks to edit on it, and the tool to start with. */
export interface DrawingOpened {
  /** Null for a blank page: a new drawing, or one saved before, opened again. */
  readonly image: DrawingImage | null;
  /**
   * The marks a save kept and the item's numbered pins, in the picture's
   * DIP, all editable again; pins are drawn into copies, never into the
   * saved picture.
   */
  readonly marks: readonly DrawingMark[];
  /** Opened from Add Pins… in details: the Pin tool is picked at once. */
  readonly pinMode: boolean;
}

export interface DrawingView extends DrawingOpened {
  /** Changes with every opening, so the page starts over. */
  readonly seq: number;
  /** A quit is under way: the marks can't change until it is answered (Round 8). Keeps `seq`, so the page keeps its marks. */
  readonly quitting: boolean;
}

/**
 * What the shelf holds of the drawing being closed, so its confirm says
 * what closing loses: nothing of it, the drawing as it is (a held quit's
 * save put it there), or an earlier version of it.
 */
export type DrawingOnShelf = "none" | "asIs" | "earlier";

/** The drawing window: a blank canvas that saves one PNG to the shelf, or an item's picture drawn on. */
export const drawingContract = defineContract({
  events: {
    /** The window is closing with marks on the page: the page asks before throwing them away. */
    confirmClose: event<DrawingOnShelf>(),
    /** Undo, Redo and Duplicate from the menu bar, which takes ⌘Z, and ⌘D for Add Description, before the page sees them. */
    edit: event<"undo" | "redo" | "duplicate">(),
    /** New Drawing or Annotate asked for another drawing: this one, with its unsaved marks, came forward instead. */
    openRefused: event<null>(),
    /** Retry in a held quit: the page saves its marks to the shelf, as Save does. */
    saveForQuit: event<null>(),
    view: event<DrawingView>(),
    ...tutorialEvents,
  },
  global: "insetDrawing",
  methods: {
    ...tutorialMethods,
    cancel: send(z.void()),
    /** The open image's PNG, so the page can draw the marks into it without a cross-origin canvas. */
    getImage: invoke(z.void(), out<Uint8Array | null>()),
    getView: invoke(z.void(), out<DrawingView>()),
    /** A menu opened, or the last one closed: main holds back the menu bar's keys meanwhile. */
    menuOpen: send(z.boolean()),
    /** Whether the page has marks, so closing it asks before throwing them away. */
    setDirty: send(z.boolean()),
    save: invoke(
      z.object({
        /** Also put the drawing on the clipboard, for pasting into a prompt. */
        copy: z.boolean(),
        /** Retry in a held quit asked for it: Cancel or Quit without saving stops it. */
        forQuit: z.boolean(),
        /** The marks drawn into `png`, kept beside it to edit again. */
        marks: StrokeMarksSchema,
        /** Null when only the pins changed, or no mark is left: the picture the window opened on stays. */
        png: z
          .instanceof(Uint8Array)
          .refine((bytes) => bytes.byteLength <= DRAWING_MAX_BYTES)
          .nullable(),
        /** In the saved image's pixels. */
        pins: PinsSchema,
      }),
      out<ActionResult>()
    ),
  },
  name: "drawing",
});

export type DrawingContract = typeof drawingContract;

export const settingsContract = defineContract({
  events: { view: event<SettingsView>() },
  global: "insetSettings",
  methods: {
    /** Esc: the window closes, as its × does. */
    close: send(z.void()),
    getView: invoke(z.void(), out<SettingsView>()),
    /** The page's height, so the window fits it without empty space. */
    fitHeight: send(z.number().int().min(120).max(4000)),
    /** Opens one of the privacy panes in System Settings (macOS). */
    openPane: send(z.enum(PRIVACY_PANES)),
    /** Reset Tutorial: the checklist and hints start over. */
    resetTutorial: send(z.void()),
    /** Shows the folder holding the shelf, its attachments and the settings. */
    showDataFolder: send(z.void()),
    /** The website's privacy page, in the browser. */
    openPrivacyPolicy: send(z.void()),
    setOpenAtLogin: send(z.boolean()),
    /** Show tips: the tutorial's one-time hints. */
    setTips: send(z.boolean()),
    /** Shortcuts are changed in the shelf's Keyboard Shortcuts, where they are checked first. */
    update: send(SettingsSchema.omit({ shortcuts: true }).partial()),
  },
  name: "settings",
});

export type SettingsContract = typeof settingsContract;

/** An open window the picker offers, with a small picture of it. */
export interface WindowCandidate {
  readonly id: string;
  readonly app: string | null;
  readonly title: string | null;
  /** A small PNG as a data URL. */
  readonly thumb: string;
  /** The window that was in front when Quick Capture opened: listed first, and picked to start with. */
  readonly front?: boolean;
}

export interface PickerView {
  /** Changes with every opening, so the page starts over. */
  readonly seq: number;
  /** A new note from the windows, or windows added to an item (its words, for the header). */
  readonly target:
    | { readonly kind: "new" }
    | { readonly kind: "item"; readonly label: string }
    /** Windows for the note open in Quick Capture, which stays open under the picker. */
    | { readonly kind: "capture" };
  readonly state:
    | { readonly kind: "loading" }
    | {
        readonly kind: "ready";
        readonly candidates: readonly WindowCandidate[];
      }
    | { readonly kind: "failed"; readonly message: string }
    /** macOS: Screen Recording is off, so windows can't be listed. */
    | { readonly kind: "permission" };
  /** Linking is under way: the chosen windows are being captured. */
  readonly linking: boolean;
}

/** The window-link picker: a window of its own, like New Drawing. */
export const pickerContract = defineContract({
  events: { view: event<PickerView>(), ...tutorialEvents },
  global: "insetPicker",
  methods: {
    ...tutorialMethods,
    cancel: send(z.void()),
    choose: invoke(
      z.array(z.string().min(1).max(100)).min(1).max(20),
      out<ActionResult>()
    ),
    getView: invoke(z.void(), out<PickerView>()),
    /** Screen Recording is off: the onboarding opens at it, in place of the picker. */
    setUpScreenRecording: send(z.void()),
    refresh: send(z.void()),
  },
  name: "picker",
});

export type PickerContract = typeof pickerContract;

/** The first-run permission onboarding (src/main/permissions/, src/renderer/onboarding/). */
export const onboardingContract = defineContract({
  events: { view: event<OnboardingView>() },
  global: "insetOnboarding",
  methods: {
    /** A row's Allow, or Waiting…, which asks again. */
    allow: send(PermissionIdSchema),
    /** Back, or ←. */
    back: send(z.void()),
    /** Done's buttons: start using the app, or start with the walkthrough. */
    finish: send(HandOffChoiceSchema),
    /** The page's height, so the window fits it without empty space. */
    fitHeight: send(z.number().int().min(120).max(1200)),
    getView: invoke(z.void(), out<OnboardingView>()),
    /** Get Started, Continue, →, or Not now on Allow access. */
    next: send(z.void()),
    /** Reopen to finish, for Screen Recording. */
    reopen: send(z.void()),
    /** Not now on Welcome: the whole flow. */
    skip: send(z.void()),
    /** The app's tile, dragged into System Settings' list as the app bundle. */
    startDrag: send(z.void()),
  },
  name: "onboarding",
});

export type OnboardingContract = typeof onboardingContract;

export interface ArchiveView {
  readonly doc: ShelfDoc;
  /** The code editors main knows, so a capture reads as code as it does on the shelf; absent, the registry's own. */
  readonly editors?: readonly CodeEditor[];
  /** The user's home folder, so a file's folder is searched from "~"; absent where it is not known. */
  readonly home?: string;
  /** Initial search query pushed when opening Archive from a Shelf search hint. */
  readonly initialQuery: {
    readonly query: string;
    readonly seq: number;
  } | null;
}

export type ArchiveCommand =
  | { readonly kind: "copy" }
  | { readonly kind: "find" }
  | { readonly kind: "undo" };

/** The Archive window: archived items to read, restore or delete. */
export const archiveContract = defineContract({
  events: {
    command: event<ArchiveCommand>(),
    view: event<ArchiveView>(),
  },
  global: "insetArchive",
  methods: {
    apply: send(ArchiveWindowOpSchema),
    close: send(z.void()),
    copy: invoke(ItemIdSchema, out<CopyResult>()),
    getView: invoke(z.void(), out<ArchiveView>()),
    menuOpen: send(z.boolean()),
    nativeEdit: send(z.enum(["copy", "undo"])),
    openLink: send(
      z.object({ id: ItemIdSchema, url: z.string().max(2000).optional() })
    ),
    reopenWindow: send(
      z.object({ id: ItemIdSchema, windowId: WindowIdSchema.optional() })
    ),
  },
  name: "archive",
});

export type ArchiveContract = typeof archiveContract;

/** The Changelog window: every release up to the installed one, newest first. */
export interface ChangelogView {
  /** The version installed, as package.json writes it. */
  readonly current: string;
  readonly releases: readonly Pick<ReleaseNotes, "version" | "changes">[];
}

export const changelogContract = defineContract({
  events: {},
  global: "insetChangelog",
  methods: {
    close: send(z.void()),
    getView: invoke(z.void(), out<ChangelogView>()),
  },
  name: "changelog",
});

export type ChangelogContract = typeof changelogContract;

export type ShelfContract = typeof shelfContract;

export type ToastContract = typeof toastContract;

export type ScreenshotContract = typeof screenshotContract;

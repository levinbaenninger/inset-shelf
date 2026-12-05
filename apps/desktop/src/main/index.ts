import { randomUUID } from "node:crypto";
import { access, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  captureText,
  detailOps,
  hasDetails,
  mergeDescription,
  noteSteps,
} from "@shared/capture-details";
import type { CaptureDetails } from "@shared/capture-details";
import type { CodePlace } from "@shared/code-place";
import {
  archiveContract,
  captureContract,
  changelogContract,
  drawingContract,
  isFeedbackPick,
  onboardingContract,
  pickerContract,
  screenshotContract,
  settingsContract,
  shelfContract,
  toastContract,
} from "@shared/contracts";
import type {
  ActionResult,
  AttachResult,
  CopyResult,
  AddMenuShortcuts,
  ComposerAttachResult,
  ComposerAttachment,
  NoteResult,
  NoteSection,
  CaptureCommand,
  CaptureDraft,
  CaptureSubmitResult,
  CaptureView,
  CaptureWindowChoice,
  ArchiveView,
  ChangelogView,
  NoticeTone,
  Permission,
  PickerView,
  SectionSummary,
  ShelfCommand,
  ShotSaveTo,
} from "@shared/contracts";
import { openedMarks } from "@shared/drawing-scene";
import { attachmentIn, ENTRY_KIND } from "@shared/entry";
import { sendFeedbackLabel } from "@shared/feedback";
import type { Rect } from "@shared/geometry";
import { insetUrl } from "@shared/inset-url";
import {
  bindingText,
  changeShortcut,
  GLOBAL_SHORTCUT_IDS,
  resetShortcut,
  resolveShortcuts,
  SHORTCUTS,
  tapOf,
} from "@shared/keybindings";
import type {
  ShortcutChange,
  ShortcutId,
  ShortcutMap,
  ShortcutsView,
} from "@shared/keybindings";
import { isLocalAbsolutePath } from "@shared/local-path";
import type { OnboardingView } from "@shared/onboarding";
import { effectiveUpdateChannel } from "@shared/settings";
import type { IconPlace, SettingsView, UpdateChannel } from "@shared/settings";
import {
  ATTACHMENTS_MAX,
  AttachmentIdSchema,
  archivedItems,
  isArchived,
  ItemIdSchema,
  resolveSectionId,
  SectionIdSchema,
  sectionNamed,
  TEXT_MAX,
  itemText,
  WINDOWS_MAX,
} from "@shared/shelf";
import type {
  AttachedFile,
  AttachedImage,
  Attachment,
  AttachmentId,
  ItemContext,
  ItemId,
  Picture,
  Pin,
  SectionId,
  ShelfImage,
  ShelfItem,
  WindowRef,
} from "@shared/shelf";
import {
  allowDevAppLinks,
  chatGptTitleToFind,
  desktopLink,
  isAppLink,
  isPageAddress,
  openingApp,
} from "@shared/web-source";
import { windowName } from "@shared/window-title";
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  screen,
  shell,
  systemPreferences,
  webContents,
} from "electron";
import type {
  MenuItemConstructorOptions,
  NativeImage,
  OpenDialogOptions,
  WebContents,
} from "electron";

import { addedNotice, noticeText } from "./added-file";
import type { AddedNotice } from "./added-file";
import { appMenuTemplate, HELP_URL, PRIVACY_URL } from "./app-menu";
import { createArchiveWindow } from "./archive-window";
import { attachResult, createAttachments, PASTED_NAME } from "./attachments";
import type { AttachOutcome, DecodedImage } from "./attachments";
import {
  createAutomaticUpdateCheck,
  createHeldUpdateOffer,
  UPDATE_CHECK_INTERVAL_MS,
  updatePromptText,
} from "./automatic-update-check";
import { askInFront, boxDesk } from "./box-owner";
import { nextStash, stashedDraft } from "./capture-stash";
import type { CaptureStash, PageDraft } from "./capture-stash";
import { createCaptureWindow } from "./capture-window";
import { createChangelogWindow } from "./changelog-window";
import { gatedLookups } from "./chat-lookups";
import { ClipboardChangedError } from "./clipboard-changed";
import {
  clipboardContent,
  datalessClipboard,
  holdsAgainIn,
  readableClipboard,
  sameClipboard,
} from "./clipboard-match";
import { readUnconcealed } from "./clipboard-privacy";
import { createSequenceReader, sequenceCommand } from "./clipboard-sequence";
import { lineInFile } from "./code-line";
import { chatGptThreadLink } from "./codex-threads";
import { contained } from "./contained";
import { createContextRecall } from "./context-recall";
import { COPIED_FILE_TYPES, copiedFilePaths } from "./copied-files";
import { createCopyCommands } from "./copy-commands";
import { createCopyGate } from "./copy-gate";
import type { ClipboardContents } from "./copy-gate";
import { copySource } from "./copy-source";
import { createDrawingSaves, sameTarget } from "./drawing-save";
import type { DrawingTarget } from "./drawing-save";
import { createDrawingWindow } from "./drawing-window";
import { e2eEnv, e2eLog } from "./e2e-log";
import { attachedFileName } from "./export-name";
import {
  createClipboardStaging,
  createDragStaging,
  createOpenedStaging,
  createShotStaging,
  exportImage,
} from "./exports";
import { feedbackUrl, fitsFeedbackUrl } from "./feedback-link";
import { openFeedbackStore } from "./feedback-store";
import type { FrontRead } from "./front-watch";
import { EDITORS, frontKind, frontWindow, frontWindowId } from "./front-window";
import { createGlobalShortcuts } from "./global-shortcuts";
import { serveContract } from "./ipc-kit";
import { createKeyMonitor } from "./key-monitor";
import {
  answerMenuKeys,
  createMenuOpenTracker,
  holdMenuBarKeys,
} from "./menu-open";
import { onNetworkMount } from "./network-mounts";
import { createOnboardingWindow } from "./onboarding-window";
import { openApp, openAppAt } from "./open-app";
import { fileIsThere, openCode } from "./open-code";
import { openThreadByTitle } from "./open-thread";
import { createPageSettle, followPage } from "./page-settle";
import { createPendingShots } from "./pending-shots";
import type { PendingShot } from "./pending-shots";
import { appBundlePath, createAppTile } from "./permissions/bundle";
import { createOnboarding } from "./permissions/onboarding";
import { createPoller } from "./permissions/poller";
import { createOnboardingStore } from "./permissions/store";
import {
  createPermissionChecks,
  PRIVACY_PANE_URLS,
} from "./permissions/system";
import { createPickerWindow } from "./picker-window";
import { handleInsetProtocol, registerInsetScheme } from "./protocol";
import { quietDisk } from "./quiet-disk";
import {
  createQuitHold,
  drawingMarks,
  NATIVE_ANSWERS,
  nativeDialog,
  withinWait,
} from "./quit-hold";
import { errorMessage, reportSaveError } from "./save-error";
import { savedNotice } from "./saved-notice";
import { createShotSaves } from "./screenshot-saves";
import type { Shot, ShotCaption } from "./screenshot-saves";
import { createScreenshotWatcher } from "./screenshot-watcher";
import { createScreenshotWindow } from "./screenshot-window";
import { captureSelection } from "./selection";
import type { CopiedSelection, SelectionResult } from "./selection";
import {
  bannerAfter,
  captureLine,
  selectionBanner,
  selectionProblem,
  selectionUnread,
  warningToUser,
} from "./selection-problem";
import { openSettingsStore } from "./settings-store";
import { updateSettings } from "./settings-update";
import { createSettingsWindow } from "./settings-window";
import { createShelfController } from "./shelf-controller";
import { createShelfHere } from "./shelf-here";
import {
  osMajor,
  SHELF_PERMISSIONS,
  SHELF_HANDOFF,
  SHELF_TAGLINE,
} from "./shelf-onboarding";
import { openShelfPlaceStore } from "./shelf-place-store";
import { failNextWrite, nodeStoreFs, openShelfStore } from "./shelf-store";
import type { WriteResult } from "./shelf-store";
import {
  removeShelfExamples,
  CHECKLIST_TITLE,
  checklistDoneText,
  HOME_PAGE,
  SHELF_TASK_IDS,
  shelfExamples,
  shelfHints,
  shelfSpotlight,
  shelfTasks,
} from "./shelf-tutorial";
import { shelfReleaseNotes, WHATS_NEW_TITLE } from "./shelf-whats-new";
import { createShelfWindow } from "./shelf-window";
import { createShotDrop } from "./shot-drop";
import { shotFromFront } from "./shot-taken";
import { foundAt, showFile } from "./show-file";
import { t3ThreadTitle } from "./t3-threads";
import { keepUndoubted, screenshotTaker } from "./take-screenshot";
import { createToastWindow } from "./toast-window";
import { createTray } from "./tray";
import type { ShelfTray } from "./tray";
import { followFocus, iconClick } from "./tray-menu";
import type { ShelfLeft, TrayAction } from "./tray-menu";
import { createTutorialStore } from "./tutorial/store";
import { createTutorial } from "./tutorial/tutorial";
import { releasesBetween } from "./tutorial/versions";
import { channelToKeep } from "./update-feed";
import {
  channelCanChange,
  checkStarts,
  promptStillOffers,
  restartChoice,
  updateNotice,
} from "./update-state";
import { createUpdater } from "./updater";
import { createWindowLinker } from "./window-links";
import {
  appOrigin,
  pageUrl,
  preloadPath,
  rendererRoot,
  hardenEveryWebContents,
  secureSession,
} from "./window-security";

const PRODUCT_NAME = "Inset Shelf";

const ignore = (): void => undefined;

/** Until the windows exist, no page can show a hint. */
const hiddenPage = (_page: string): boolean => false;

const APP_ID = "ch.inset.prototype.shelf";

const TOAST_EXCERPT = 80;

/** A waiting picture's thumbnail is this tall, twice the strip's height for sharp Retina pixels. */
const THUMB_HEIGHT_PX = 112;

const isMac = process.platform === "darwin";

const openHelp = (): void => {
  void shell.openExternal(HELP_URL);
};

/** What Send Feedback… tells the page about the app, and nothing from the shelf. */
const feedbackContext = (channel: UpdateChannel) => ({
  channel,
  platform: process.platform,
  systemVersion: process.getSystemVersion(),
  version: app.getVersion(),
});

/** Why Save Feedback refuses a note with pictures: the form takes words only. */
const PICTURES_NOT_FEEDBACK =
  "Pictures can’t go with feedback. Remove them, or save the note to a section.";

const delay = async (ms: number): Promise<void> => {
  await sleep(ms);
};

/** What the trials' log hears of a Double Shift's copy. */
const selectionEvent = (result: SelectionResult) => ({
  busy: result.kind === "busy",
  count: result.kind === "files" ? result.paths.length : 0,
  restored: result.restored,
  text: result.kind === "text" ? result.text : "",
  unchecked: result.unchecked,
  unreadable: result.kind === "unreadable",
});

/** Double Shift needs Accessibility on macOS only. */
const keyPermission = (running: boolean, trusted: boolean): Permission => {
  if (!isMac) {
    return "notNeeded";
  }

  return running && trusted ? "granted" : "missing";
};

const logRejected = (channel: string, reason: string): void => {
  console.warn(`Rejected IPC on ${channel}: ${reason}`);
};

const trayIconPath = (): string => {
  const base = app.isPackaged
    ? path.join(process.resourcesPath, "resources")
    : path.join(app.getAppPath(), "resources");

  if (isMac) {
    return path.join(base, "trayTemplate.png");
  }

  return path.join(
    base,
    nativeTheme.shouldUseDarkColorsForSystemIntegratedUI
      ? "tray-on-dark.png"
      : "tray.png"
  );
};

const excerpt = (text: string, max = TOAST_EXCERPT): string => {
  const line = text.replaceAll(/\s+/gu, " ").trim();

  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** Electron reads an empty clipboard (or one it can't open) as one item with no formats: that is nothing to keep. */
const withFormats = (
  items: readonly ClipboardItem[]
): readonly ClipboardItem[] => items.filter((item) => item.types.length > 0);

const readClipboard = async (): Promise<readonly ClipboardItem[]> =>
  withFormats(await clipboard.read());

/** The clipboard's change counter, so a read's private-mark check and its data are known to be one copy. */
const clipboardSequence = createSequenceReader(
  sequenceCommand(process.platform, process.env.SystemRoot)
);

/** The change counter each snapshot was read at. */
const snapshotSequences = new WeakMap<object, number>();

/**
 * The clipboard as it is, to be put back. A clipboard a password manager marked private (concealed or
 * transient) is not copied: the capture ends here, and the clipboard is left untouched. Rewriting it would
 * be the only way to keep it, and a rewrite without the marks would let clipboard managers record the
 * password. A clipboard that changed while it was read is no snapshot: ClipboardChangedError tells the
 * restore that a newer copy is there, so it is left alone.
 */
const snapshotClipboard = async (): Promise<readonly ClipboardContents[]> => {
  const read = await readUnconcealed(readClipboard, clipboardSequence.read);

  if (read === null) {
    throw new ClipboardChangedError();
  }

  snapshotSequences.set(read.contents, read.sequence);

  return read.contents;
};

/** A picture as PNG with its size; null when it is empty, as an unreadable one is. */
const decoded = (image: NativeImage): DecodedImage | null => {
  if (image.isEmpty()) {
    return null;
  }

  const { height, width } = image.getSize();

  return { heightPx: height, png: image.toPNG(), widthPx: width };
};

/**
 * The picture on the clipboard as PNG, else the path of a file copied in Finder or Explorer; null for
 * neither. One read checked for the private marks: a clipboard marked private, or one that changed while
 * it was read, gives nothing.
 */
const readClipboardUpload = async (): Promise<
  | { readonly kind: "png"; readonly png: Uint8Array }
  | { readonly kind: "file"; readonly path: string }
  | null
> => {
  const read = await readUnconcealed(
    readClipboard,
    clipboardSequence.read
  ).catch(() => null);

  if (read === null) {
    return null;
  }

  const picture = read.contents
    .map((entry) => entry["image/png"])
    .find((value) => value instanceof Blob);

  if (picture instanceof Blob) {
    return { kind: "png", png: new Uint8Array(await picture.arrayBuffer()) };
  }

  for (const entry of read.contents) {
    const type = COPIED_FILE_TYPES.find((known) => known in entry);
    const blob = type === undefined ? undefined : entry[type];

    if (blob instanceof Blob) {
      // oxlint-disable-next-line no-await-in-loop -- the first item holding a file.
      const text = await blob.text();
      const [url = ""] = text.split(/\r?\n/u);

      try {
        return { kind: "file", path: fileURLToPath(url.trim()) };
      } catch {
        return null;
      }
    }
  }

  return null;
};

/** Whether the clipboard still holds `snapshot`: its change counter hasn't moved since it was read. */
const stillHolds = async (
  snapshot: readonly ClipboardContents[]
): Promise<boolean> => {
  const at = snapshotSequences.get(snapshot);

  return at !== undefined && (await clipboardSequence.read()) === at;
};

/** The copied selection, from one read checked for the private marks (selection.ts). */
const readSelection = async (): Promise<CopiedSelection> => {
  const read = await readUnconcealed(readClipboard, clipboardSequence.read);

  if (read === null) {
    return { files: [], html: "", source: "", text: "" };
  }

  const { contents } = read;

  const { html, text } = await clipboardContent(contents);

  const entries = contents.map((entry) => ({
    getType: async (type: string) =>
      await Promise.resolve(entry[type] ?? new Blob([])),
    types: Object.keys(entry),
  }));

  const source = await copySource(entries).catch(() => "");
  const files = await copiedFilePaths(entries).catch(() => []);

  return { files, html, source, text };
};

/** Opens the chat or page an item came from in its desktop app, else (macOS only) just brings the app forward. */
const openInApp = async (
  name: string,
  context: ItemContext | null,
  chatLookups: boolean
): Promise<void> => {
  const stored = context?.appLink ?? null;

  // Reads ChatGPT's session index in ~/.codex only when the user allowed chat lookups.
  const lookups = gatedLookups(chatLookups, {
    // The title is a saved one, not a caption: an older build's names the thread as it is.
    chatGptLink: async (title) => await chatGptThreadLink(title, false),
    t3Title: t3ThreadTitle,
  });

  const found =
    (stored !== null && isAppLink(stored) ? stored : null) ??
    desktopLink(name, context?.url ?? null) ??
    (name === "ChatGPT"
      ? await lookups.chatGptLink(context?.title ?? null)
      : null);

  // Whatever its source, only a link of a shape the shelf makes is handed to the system.
  const link = found !== null && isAppLink(found) ? found : null;

  if (link !== null) {
    await shell.openExternal(link);
  } else if (isMac) {
    openApp(name);
  }
};

/** The note a new window link starts as: the windows' names, as details shows them, which the user can then edit. */
const linkText = (windows: readonly WindowRef[]): string =>
  windows.map(windowName).join(" · ");

/** Pages with a menu open, which then take every key themselves (src/renderer/lib/menu-keys.ts). */
const menus = createMenuOpenTracker<WebContents>();

/** The app menu, whose keys do nothing while the focused page has a menu open. */
const heldMenuTemplate = (
  ...args: Parameters<typeof appMenuTemplate>
): MenuItemConstructorOptions[] =>
  holdMenuBarKeys(appMenuTemplate(...args), () =>
    menus.isOpen(webContents.getFocusedWebContents())
  );

/**
 * Reopens a linked window: its page in the browser, its file revealed in
 * Finder or Explorer (never opened, so a script or app document cannot run),
 * else its app brought forward. Every target was read by main when the
 * window was linked, never sent by a page, and is checked again here.
 */
const reopenWindow = (window: WindowRef): void => {
  if (window.url !== null && /^https?:\/\//u.test(window.url)) {
    void shell.openExternal(window.url);

    return;
  }

  if (window.document !== null && isLocalAbsolutePath(window.document)) {
    shell.showItemInFolder(window.document);

    return;
  }

  if (window.appPath !== null) {
    if (isMac) {
      // Only an absolute *.app bundle is opened; anything else falls back to the app's name.
      if (openAppAt(window.appPath)) {
        return;
      }
    } else if (isLocalAbsolutePath(window.appPath)) {
      // Never executed: the app's file is only shown.
      shell.showItemInFolder(window.appPath);

      return;
    }
  }

  if (window.app !== null && isMac) {
    openApp(window.app);
  }
};

/**
 * The addresses an item may open: the page it came from, the links copied
 * with it, and, for a link written in a Markdown note, any address that
 * appears in its own words.
 */
const itemAddresses = (
  item: ShelfItem | undefined,
  asked?: string
): readonly string[] => {
  if (item === undefined) {
    return [];
  }

  const page = item.context?.url ?? null;

  const written =
    asked !== undefined && item.text.includes(asked) ? [asked] : [];

  return [
    ...(page === null ? [] : [page]),
    ...item.links.map((link) => link.url),
    ...written,
  ];
};

const pad = (value: number): string => String(value).padStart(2, "0");

/** Named like the system names its own: "Screenshot 2026-10-23 at 21.03.46.png" on macOS, "Screenshot 2026-10-23 210346.png" on Windows. */
/** The newest screenshot on its card, with what dragging it out needs. */
interface CardShot extends Shot {
  /** The name the system saved the screenshot under, else Screenshot.png: the card's drag hands out a PNG named after it. A Windows snip can get its file after its card. */
  name: string;
  readonly image: NativeImage;
  /** Names its picture for the card's page, and for no other. */
  readonly token: string;
}

const screenshotFileName = (when: Date): string => {
  const day = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
  const time = [when.getHours(), when.getMinutes(), when.getSeconds()].map(pad);

  return isMac
    ? `Screenshot ${day} at ${time.join(".")}.png`
    : `Screenshot ${day} ${time.join("")}.png`;
};

/** What an attached screenshot is called: as the system names a screenshot's file now, without its extension. */
const shotName = (): string => path.parse(screenshotFileName(new Date())).name;

/** A path in the folder that no file has yet: " 2", " 3"… before the extension when the name is taken. */
const freePath = async (folder: string, name: string): Promise<string> => {
  const { ext, name: stem } = path.parse(name);

  for (let attempt = 1; attempt < 100; attempt += 1) {
    const candidate = path.join(
      folder,
      attempt === 1 ? name : `${stem} ${attempt}${ext}`
    );

    try {
      // oxlint-disable-next-line no-await-in-loop -- each name is only tried once the one before it is taken.
      await access(candidate);
    } catch {
      return candidate;
    }
  }

  return path.join(folder, `${stem} ${Date.now()}${ext}`);
};

const setTimer = (run: () => void, ms: number): (() => void) => {
  const timer = setTimeout(run, ms);

  return () => {
    clearTimeout(timer);
  };
};

/** The window in front as a watch reads it, null when it is Inset's own or none; with `address`, its page too. */
const probeFront = async (
  address: boolean,
  chatLookups: boolean
): Promise<FrontRead | null> => {
  const front = await frontWindow(
    address ? { chatLookups, page: true } : { address: false, chatLookups }
  );

  return front.own || front.context === null
    ? null
    : { bounds: front.bounds, source: front.context };
};

const exists = async (file: string): Promise<boolean> => {
  try {
    await access(file);

    return true;
  } catch {
    return false;
  }
};

/**
 * Shows the picture the clipboard gave for a Windows snip and asks whether
 * it is the one just taken, in a box that has the keyboard (`askInFront`).
 */
const confirmSnip = async (
  png: Uint8Array,
  nudge: () => void
): Promise<boolean> => {
  const picture = nativeImage.createFromBuffer(Buffer.from(png));

  if (picture.isEmpty()) {
    return false;
  }

  const { width } = picture.getSize();

  const { response } = await askInFront(
    boxDesk(nudge),
    async (owner) =>
      await dialog.showMessageBox(owner, {
        buttons: ["Save", "Discard"],
        cancelId: 1,
        defaultId: 0,
        detail:
          "The clipboard changed while the snip was open. Save this picture only if it is the one you just snipped.",
        icon: width > 400 ? picture.resize({ width: 400 }) : picture,
        message: "Save this screenshot?",
        noLink: true,
        type: "question",
      })
  );

  return response === 0;
};

/** A picture to wait beside a note, with a thumbnail small enough to send to the page. */
const pendingShot = (
  image: NativeImage,
  via: PendingShot<NativeImage>["via"]
): PendingShot<NativeImage> => {
  const { height, width } = image.getSize();

  const thumb =
    height > THUMB_HEIGHT_PX
      ? image.resize({ height: THUMB_HEIGHT_PX, quality: "good" })
      : image;

  return {
    attachment: {
      heightPx: height,
      id: randomUUID(),
      thumbUrl: thumb.toDataURL(),
      widthPx: width,
    },
    image,
    via,
  };
};

const start = async (): Promise<void> => {
  await app.whenReady();

  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: app.getVersion(),
  });
  secureSession();
  hardenEveryWebContents();
  // T3 Code's development scheme is an app link only in a development run.
  allowDevAppLinks(!app.isPackaged);

  // Item 8: Windows has no menu bar for the frameless shelf to take the menu's
  // keys from, so every window reads them itself and runs the entry.
  if (!isMac) {
    app.on("browser-window-created", (_event, window) => {
      const contents = window.webContents;

      answerMenuKeys({
        held: () => menus.isOpen(contents),
        menu: () => Menu.getApplicationMenu()?.items ?? [],
        onKey: (listener) => {
          contents.on("before-input-event", listener);
        },
        run: (entry) => {
          // Electron types click as Function. It is an arrow function taking (event, focusedWindow, focusedWebContents).
          entry.click.call(undefined, undefined, window, contents);
        },
      });
    });
  }

  const dataDir = app.getPath("userData");

  // Read before the stores below create their files: an install from before the onboarding existed.
  const ranBefore =
    (await exists(path.join(dataDir, "shelf.json"))) ||
    (await exists(path.join(dataDir, "settings.json")));

  const failWrite = Number(e2eEnv("INSET_FAIL_NEXT_WRITE") ?? "0");

  const store = await openShelfStore(dataDir, {
    fs: failWrite > 0 ? failNextWrite(nodeStoreFs, failWrite) : nodeStoreFs,
    newSectionId: () => SectionIdSchema.parse(randomUUID()),
    now: () => new Date(),
  });

  const settings = await openSettingsStore(dataDir, nodeStoreFs);
  const shelfPlace = await openShelfPlaceStore(dataDir, nodeStoreFs);
  const feedback = await openFeedbackStore(dataDir, nodeStoreFs);

  /** The keyboard shortcuts as the user set them, the rest at their defaults. */
  const currentShortcuts = (): ShortcutMap =>
    resolveShortcuts(settings.current().shortcuts, isMac);

  // Not on Linux, where the synthetic copy has never been tried.
  const selectionCapture = isMac || process.platform === "win32";

  // Started now, so the first Double Shift finds the clipboard's change counter ready.
  if (selectionCapture) {
    clipboardSequence.start();
  }

  // macOS 27 renamed the Accessibility list the onboarding names.
  const macVersion = osMajor(process.getSystemVersion());

  const permissions = createPermissionChecks({
    desktopCapturer,
    osMajor: macVersion,
    platform: process.platform,
    setTimer,
    shell,
    systemPreferences,
  });

  const controller = createShelfController({
    deleteAttachment: store.deleteAttachment,
    env: {
      newItemId: () => ItemIdSchema.parse(randomUUID()),
      newSectionId: () => SectionIdSchema.parse(randomUUID()),
      now: () => new Date(),
    },
    initial: store.initial,
    restore: store.restorePrevious,
    save: store.save,
    setTimer,
    status: {
      feedbackCount: feedback.pending().length,
      floatOnTop: true,
      heldInPlace: shelfPlace.initial !== null,
      keys: keyPermission(true, permissions.granted("accessibility")),
      problem: store.recovered,
      quitPrompt: null,
      readOnly: store.readOnly,
      saveError: null,
      selectionCapture,
    },
  });

  // Set once the windows the tutorial hints in, and their IPC servers, exist.
  let pageVisible: (page: string) => boolean = hiddenPage;
  let emitTutorial: () => void = ignore;
  let holdScreenshotCard: () => void = ignore;

  /**
   * The in-app tutorial (src/main/tutorial/): the Getting started checklist,
   * one-time hints and the walkthrough, on macOS and Windows alike.
   */
  const tutorial = createTutorial({
    examples: {
      exists: (id) => {
        const parsed = ItemIdSchema.safeParse(id);

        return parsed.success && controller.item(parsed.data) !== undefined;
      },
      remove: async (ids) =>
        await removeShelfExamples(ids, {
          has: (id) => controller.item(id) !== undefined,
          remove: (id) => {
            controller.apply({ id, type: "remove" });
          },
          saved: async () => {
            const written = await controller.persisted(
              controller.snapshot().rev
            );

            return written.ok;
          },
        }),
      seed: () =>
        shelfExamples(isMac, currentShortcuts()).flatMap((example) => {
          const id = controller.apply({
            context: example.context,
            html: null,
            text: example.text,
            type: "addText",
            via: "typed",
          });

          return id === null ? [] : [id];
        }),
    },
    firstRun: async () => await Promise.resolve(!ranBefore),
    hints: () => shelfHints(isMac, currentShortcuts()),
    home: HOME_PAGE,
    onChange: () => {
      emitTutorial();
    },
    onHintShown: (hint) => {
      // The card goes on its own after a few seconds: it stays while its hint is read.
      if (hint.page === "screenshot") {
        holdScreenshotCard();
      }
    },
    pageVisible: (page) => pageVisible(page),
    spotlight: shelfSpotlight(isMac),
    store: createTutorialStore(
      path.join(dataDir, "tutorial.json"),
      nodeStoreFs
    ),
    doneText: checklistDoneText(isMac),
    tasks: () => shelfTasks(isMac, currentShortcuts()),
    title: CHECKLIST_TITLE,
    whatsNew: {
      current: app.getVersion(),
      releases: shelfReleaseNotes(isMac),
      title: WHATS_NEW_TITLE,
    },
    warn: (message) => {
      console.warn(message);
    },
  });

  await tutorial.load();

  const staging = createDragStaging(app.getPath("temp"));
  const clipboardStaging = createClipboardStaging(app.getPath("temp"));
  const shotStaging = createShotStaging(app.getPath("temp"));
  const opened = createOpenedStaging(app.getPath("temp"));

  /** An entry that goes takes its dragged and its opened copies with it. */
  const clearCopies = (id: ItemId): void => {
    staging.clear(id);
    opened.clear(id);
  };

  staging.clear();
  opened.clear();

  let tray: ShelfTray | null = null;

  const refreshTray = (): void => {
    tray?.refresh();
  };

  const shelf = createShelfWindow({
    heldPlace: shelfPlace.initial,
    preload: preloadPath("shelf"),
    url: pageUrl("shelf"),
  });

  menus.watch(shelf.webContents, shelf.dialogParent);

  const updateChannel = () =>
    effectiveUpdateChannel(settings.current(), app.getVersion());

  const updater = createUpdater(updateChannel);

  const automaticCheck = createAutomaticUpdateCheck();
  // An update the hourly check found waits here for the shelf to open.
  const heldOffer = createHeldUpdateOffer();

  /** The version the user chose, in the update prompt, to restart into once downloaded. */
  let installAfterDownload: string | null = null;

  const offerUpdate = async (version: string): Promise<void> => {
    const text = updatePromptText(app.getVersion(), version);

    if (isMac) {
      app.focus({ steal: true });
    }

    const { response } = await dialog.showMessageBox({
      buttons: [...text.buttons],
      cancelId: 1,
      defaultId: 0,
      detail: text.detail,
      message: text.message,
      noLink: true,
      type: "info",
    });

    // On Windows an old prompt can stay open while a newer one offers another channel's update.
    if (!promptStillOffers(version, updater.state())) {
      return;
    }

    if (response === 0) {
      updater.download();
      installAfterDownload = restartChoice(version, updater.state());
    } else {
      // Asleep until the next hourly check, which offers the latest version at the next opening.
      updater.dismiss();
    }
  };

  // The shelf opened while a refresh was looking: its offer is made once the refresh is done.
  let openedDuringRefresh = false;

  const offerHeldUpdate = (): void => {
    // A refresh may name a newer release: the offer stays held until it has finished.
    if (updater.refreshing()) {
      openedDuringRefresh = true;

      return;
    }

    openedDuringRefresh = false;

    const version = heldOffer.take(updater.state());

    if (version !== null) {
      void offerUpdate(version);
    }
  };

  // The window the shelf last docked to, kept for when Inset itself is in front.
  let lastTarget: Rect<"screen"> | null = null;

  // The window the recall pill showing now was shown for, so a click on it opens the shelf there.
  let recalledFrom: ItemContext | null = null;
  // Set once the shelf's IPC server exists.
  let emitShelfView: () => void = ignore;
  let emitCheckedOff: (ids: readonly ItemId[]) => void = ignore;

  const shelfHere = createShelfHere({
    arrived: (bounds) => {
      lastTarget = bounds;
    },
    changed: () => {
      emitShelfView();
    },
    doc: () => controller.view().doc,
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    probe: async (address) =>
      await probeFront(address, settings.current().chatLookups),
    setTimer,
    visible: () => shelf.isVisible(),
  });

  const home = app.getPath("home");

  /** What the shelf's page is shown: the shelf, what is from the window beside it, the home folder paths show from, the editors whose items open, and whether a chat is looked up by its title. */
  const pageView = () => {
    const view = controller.view();

    return {
      ...view,
      chatLookups: settings.current().chatLookups,
      editors: EDITORS,
      here: shelfHere.here(),
      home,
    };
  };

  /**
   * Docks to the window in front, read before the shelf takes any focus.
   * After a capture or a drawing, Inset's own window is in front: the shelf
   * goes back beside the window it was docked to.
   */
  const showShelf = async (
    options: { readonly dock?: boolean; readonly offerUpdate?: boolean } = {}
  ): Promise<void> => {
    const offersUpdate = options.offerUpdate ?? true;

    // From the notification area, the window in front is a part of the taskbar.
    if (options.dock === false) {
      // No window to be from: the last opening's window must not name a note typed now.
      shelfHere.opened(null);
      emitShelfView();
      shelf.show(null);

      if (offersUpdate) {
        offerHeldUpdate();
      }

      return;
    }

    const front = await frontWindow({
      chatLookups: settings.current().chatLookups,
    });

    shelfHere.opened(front.own ? null : front.context);
    emitShelfView();

    if (front.bounds !== null) {
      lastTarget = front.bounds;
    }

    shelf.show(front.own ? lastTarget : front.bounds);

    if (offersUpdate) {
      offerHeldUpdate();
    }
  };

  const toggleShelf = async (): Promise<void> => {
    if (shelf.isFocused()) {
      shelf.hide();
    } else {
      await showShelf();
    }
  };

  /** A window closing over the open shelf gives it the keyboard back. */
  const focusShelf = (): boolean => {
    if (!shelf.isVisible()) {
      return false;
    }

    shelf.focus();

    return true;
  };

  const drawing = createDrawingWindow({
    handOff: focusShelf,
    preload: preloadPath("drawing"),
    url: pageUrl("drawing"),
  });

  menus.watch(drawing.webContents, drawing.dialogParent);

  // Set once the IPC servers exist; nothing can quit before then.
  let askPageToSettle: (seq: number) => void = ignore;
  // Set once the onboarding exists.
  let onQuitCancelled: () => void = ignore;
  // Whether the update channel can change follows the updater and the quit guard, both made first.
  let updateRestChanged: () => void = ignore;
  let askDrawingToSave: () => void = ignore;

  // Quitting first asks the shelf page for an edit still being typed; it answers once it has sent it.
  const pageSettle = createPageSettle((seq) => {
    askPageToSettle(seq);
  });

  const toast = createToastWindow({
    openShelf: (item) => {
      void (async () => {
        await showShelf();

        if (item !== null) {
          controller.focus(item);
        }
      })();
    },
    // The click made the pill, or nothing, the window in front: the shelf opens at the place the pill was shown for.
    openRecall: ({ ids, label, window }) => {
      shelfHere.recalled(recalledFrom, { ids, label });
      emitShelfView();

      if (window !== null) {
        lastTarget = window;
      }

      shelf.show(lastTarget);
    },
    preload: preloadPath("toast"),
    recallEnded: (place, how) => {
      // oxlint-disable-next-line no-use-before-define -- recall watches input, so it is made with the key monitor.
      recall.ended(place, how);
    },
    url: pageUrl("toast"),
  });

  /**
   * Send Feedback…: the waiting "#feedback" notes that fit in one link go into
   * the form, which the person sends. They count as sent only once the browser
   * has opened; the rest wait for the next Send.
   */
  const handOffFeedback = async (): Promise<void> => {
    const context = feedbackContext(updateChannel());
    const batch = feedback.nextBatch(fitsFeedbackUrl(context));

    try {
      await shell.openExternal(feedbackUrl({ ...context, notes: batch.text }));
    } catch (error) {
      logRejected("sendFeedback", String(error));
      toast.send({
        title:
          "The feedback page could not open. Your notes are still waiting.",
        tone: "failed",
        type: "notified",
      });

      return;
    }

    try {
      await feedback.markSent(batch);
    } catch (error) {
      // The form has them; at worst they show again at the next Send.
      logRejected("sendFeedback", String(error));
    }

    controller.setStatus({ feedbackCount: feedback.pending().length });
  };

  let feedbackSending = false;

  const sendFeedback = (): void => {
    // One handoff at a time, so two quick Sends can't put the same notes in two forms.
    if (feedbackSending) {
      return;
    }

    feedbackSending = true;
    void (async () => {
      try {
        await handOffFeedback();
      } finally {
        feedbackSending = false;
      }
    })();
  };

  /**
   * Keeps a "#feedback" note out of the shelf, for Send Feedback…. Returns why
   * it couldn't, or null once it is kept.
   */
  const saveFeedback = async (text: string): Promise<string | null> => {
    const note = text.trim();

    if (note === "") {
      return "Write a few words to send as feedback.";
    }

    try {
      await feedback.add(note.slice(0, 10_000));
    } catch (error) {
      logRejected("saveFeedback", String(error));

      return "The feedback could not be saved. Try again.";
    }

    controller.setStatus({ feedbackCount: feedback.pending().length });
    toast.send({
      item: null,
      title: `Saved as feedback · ${sendFeedbackLabel(feedback.pending().length)}`,
      tone: "done",
      type: "notified",
    });

    return null;
  };

  // Bound once the settings server exists.
  let settingsFocused: () => void = ignore;

  const settingsWindow = createSettingsWindow({
    handOff: focusShelf,
    onFocus: () => {
      settingsFocused();
    },
    preload: preloadPath("settings"),
    url: pageUrl("settings"),
  });

  const hasOtherVisibleWindow = (except?: WebContents): boolean =>
    BrowserWindow.getAllWindows().some(
      (window) =>
        !window.isDestroyed() &&
        window.isVisible() &&
        window.webContents !== except &&
        window.webContents !== toast.webContents
    );

  const captureSections = () => {
    const { doc } = controller.view();

    const sections: readonly SectionSummary[] = doc.sections.map(
      ({ id, name }) => ({ id, name })
    );

    return {
      activeSectionId: doc.activeSectionId,
      sections,
    };
  };

  // The global keys are made further down; this reads their state once they are.
  const globalKeyState = {
    unavailable: (): readonly ShortcutId[] => [],
  };

  // Raw accelerators: the menus format them, and match them against a key pressed while open.
  const addMenuShortcuts = (): AddMenuShortcuts => {
    const keys = currentShortcuts();

    return {
      attachFiles: keys.attachFiles,
      description: keys.description,
      due: keys.due,
      newDrawing: keys.newDrawing,
      newWindowLink: keys.newWindowLink,
      steps: keys.steps,
      takeScreenshot: keys.takeScreenshot,
      // Unavailable when another app holds the global key: nothing to show.
      toggleShelf: globalKeyState.unavailable().includes("toggleShelf")
        ? null
        : keys.toggleShelf,
    };
  };

  const sectionNameFor = (sectionId?: SectionId): string => {
    const { doc } = controller.view();
    const target = resolveSectionId(doc, sectionId);

    return (
      doc.sections.find((section) => section.id === target)?.name ?? "the shelf"
    );
  };

  /**
   * Says where something was saved while the shelf is hidden, once the disk
   * holds it; says why not when it doesn't. A click on it opens the shelf at
   * that item.
   */
  const noticeSaved = (
    sectionId: SectionId | undefined,
    item: ItemId | null
  ): void => {
    const saved = savedNotice({
      item,
      title: `Saved to ${sectionNameFor(sectionId)}`,
      written: withinWait(
        controller.persisted(controller.snapshot().rev),
        setTimer
      ),
    });

    void (async () => {
      const notice = await saved;

      e2eLog("noticeSent", {
        text: notice.title,
        tone: notice.tone,
        via: "toast",
      });

      toast.send(notice);
    })();
  };

  let screenshotContents: WebContents | null = null;

  const archiveWindow = createArchiveWindow({
    handOff: focusShelf,
    preload: preloadPath("archive"),
    url: pageUrl("archive"),
  });

  const changelogWindow = createChangelogWindow({
    handOff: focusShelf,
    preload: preloadPath("changelog"),
    url: pageUrl("changelog"),
  });

  // Every release up to the installed one: notes written ahead of a release stay out until it ships.
  const changelogView = (): ChangelogView => ({
    current: app.getVersion(),
    releases: releasesBetween(
      shelfReleaseNotes(isMac),
      "0.0.0",
      app.getVersion()
    ).map(({ changes, version }) => ({ changes, version })),
  });

  serveContract(
    changelogContract,
    {
      close: () => {
        changelogWindow.close();
      },
      getView: changelogView,
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => changelogWindow.webContents,
    }
  );

  let archiveQuerySeq = 0;
  let archiveQuery: ArchiveView["initialQuery"] = null;

  const archiveView = (): ArchiveView => ({
    doc: controller.view().doc,
    editors: EDITORS,
    home,
    initialQuery: archiveQuery,
  });

  const screenshotCard = createScreenshotWindow({
    hasOtherVisibleWindow: () =>
      hasOtherVisibleWindow(screenshotContents ?? undefined),
    preload: preloadPath("screenshot"),
    url: pageUrl("screenshot"),
  });

  screenshotContents = screenshotCard.webContents;
  menus.watch(screenshotCard.webContents, screenshotCard.dialogParent);

  let captureContents: WebContents | null = null;
  const keyMonitor = createKeyMonitor();

  // The Quick Capture page (by seq) the window-link picker now links windows for, while it is open; set with the picker.
  let pickerCapture: number | null = null;
  // Whether the picker is up; set once it exists.
  let pickerVisible: (() => boolean) | null = null;

  const captureWindow = createCaptureWindow({
    // Link Window…'s picker takes the focus from Quick Capture, which waits under it with its draft.
    heldOpen: () => pickerCapture !== null && pickerVisible?.() === true,
    hasOtherVisibleWindow: () =>
      hasOtherVisibleWindow(captureContents ?? undefined),
    // Only Windows ties the keyboard to the last input.
    nudge: isMac ? ignore : keyMonitor.nudge,
    preload: preloadPath("capture"),
    url: pageUrl("capture"),
  });

  captureContents = captureWindow.webContents;
  menus.watch(captureWindow.webContents, captureWindow.dialogParent);

  // Set once the shelf's IPC server exists; a toast in the shelf, or the native one while it is hidden. `show`: the item the shelf's toast offers to show from open details.
  let notify: (message: string, tone?: NoticeTone, show?: ItemId) => void = (
    message,
    tone = "done"
  ) => {
    e2eLog("noticeSent", { text: message, tone, via: "toast" });
    toast.send({ title: message, tone, type: "notified" });
  };

  /** Where main may look for a code item's file with no chance of a system prompt (src/main/quiet-disk.ts). */
  const codeDisk = quietDisk({ home });

  /** Opens a code item's file in the editor it came from (src/main/open-code.ts), at the line its words are on now. */
  const openCodeItem = async (
    name: string | null,
    place: CodePlace,
    text: string | null
  ): Promise<void> => {
    await openCode(name, place, text, EDITORS, {
      bringForward: async (address) => {
        const editor = await app.getApplicationInfoForProtocol(address);

        openAppAt(editor.path);
      },
      fileIsThere: async (file) => await fileIsThere(file, codeDisk),
      lineOf: async (file, captured) =>
        await lineInFile(file, captured, codeDisk),
      notify: (message) => {
        notify(message, "failed");
      },
      onNetwork: async (file) => isMac && (await onNetworkMount(file)),
      open: async (address) => {
        await shell.openExternal(address);
      },
      registered: (address) =>
        app.getApplicationNameForProtocol(address) !== "",
      reveal: (file) => {
        shell.showItemInFolder(file);
      },
    });
  };

  /**
   * Opens where an item came from, or a link in it. Run only through
   * `contained`: a step here may throw or reject.
   */
  const openSource = async (id: ItemId, url?: string): Promise<void> => {
    const item = controller.item(id);
    const context = item?.context ?? null;

    // An item from a code editor opens its file there again, by an address only main builds.
    if (url === undefined && context !== null && context.code !== null) {
      await openCodeItem(context.app, context.code, item?.text ?? null);

      return;
    }

    const fromApp = openingApp(context, isMac, EDITORS);

    // With chat lookups off no thread is looked up: the item's page opens below, when it has one.
    const threadTitle =
      url === undefined
        ? chatGptTitleToFind(
            context,
            isMac,
            settings.current().chatLookups,
            EDITORS
          )
        : null;

    if (threadTitle !== null) {
      await openThreadByTitle(threadTitle, context?.url ?? null, {
        // Strict, as for a caption: a title that names two threads opens neither. ChatGPT's session index is read only when the user allowed chat lookups.
        find: async (title) =>
          await gatedLookups(settings.current().chatLookups, {
            chatGptLink: async (caption) =>
              await chatGptThreadLink(caption, true),
            t3Title: t3ThreadTitle,
          }).chatGptLink(title),
        open: async (address) => {
          await shell.openExternal(address);
        },
        registered: (address) =>
          isAppLink(address) &&
          app.getApplicationNameForProtocol(address) !== "",
      });

      return;
    }

    // An item from a desktop app (ChatGPT, Claude…) opens there again, at its chat or page when the app has a link for it.
    if (url === undefined && fromApp !== null) {
      await openInApp(fromApp, context, settings.current().chatLookups);

      return;
    }

    // Only the item's own page or a link in it opens, and only as a web page (http or https).
    const target =
      url === undefined
        ? (context?.url ?? null)
        : itemAddresses(item, url).find((known) => known === url);

    if (target !== undefined && target !== null && isPageAddress(target)) {
      await shell.openExternal(target);
    }
  };

  // Pictures and files attached to an item after capture (attachments.ts).
  const attachments = createAttachments({
    apply: (op) => controller.apply(op),
    clipboard: async () => {
      const upload = await readClipboardUpload();

      if (upload?.kind !== "png") {
        return upload;
      }

      const image = decoded(
        nativeImage.createFromBuffer(Buffer.from(upload.png))
      );

      return image === null ? null : { image, kind: "image" };
    },
    copyAttachment: store.copyAttachment,
    decodeImage: (bytes) =>
      decoded(nativeImage.createFromBuffer(Buffer.from(bytes))),
    deleteAttachment: store.deleteAttachment,
    isCopied: (file) =>
      clipboardStaging.contains(file) || opened.contains(file),
    isStaged: staging.contains,
    item: controller.item,
    newAttachmentId: () => AttachmentIdSchema.parse(randomUUID()),
    now: () => new Date(),
    readImage: (file) => decoded(nativeImage.createFromPath(file)),
    stat: async (file) => {
      const info = await stat(file);

      return { isFile: info.isFile(), size: info.size };
    },
    writeAttachment: async (png) => await store.writeAttachment(png),
  });

  /** Makes the card's screenshot an entry with the composer's words, in its section or the one new entries go to, its picture named "Screenshot"; the trials' log and the tutorial's screenshot step hear of it. */
  const addShotItem = (image: ShelfImage, caption: ShotCaption) => {
    const attachment: AttachedImage = {
      addedAt: new Date().toISOString(),
      id: AttachmentIdSchema.parse(randomUUID()),
      image,
      kind: "image",
      name: ENTRY_KIND.screenshot,
      pins: [],
    };

    const id = controller.apply({
      attachments: [attachment],
      context: caption.context ?? null,
      sectionId: caption.sectionId,
      text: caption.note,
      type: "addAttached",
      via: "screenshot",
    });

    if (id === null) {
      return null;
    }

    e2eLog("itemAdded", { attachments: 1, itemId: id, via: "screenshot" });
    tutorial.complete(SHELF_TASK_IDS.screenshot);

    return { attachment: attachment.id, item: id };
  };

  /** The screenshot attached to an item, named as the system names a screenshot. */
  const attachShotTo = (image: ShelfImage, id: ItemId) =>
    attachResult(
      attachments.attachTo(id, [{ image, kind: "image", name: shotName() }])
    );

  /** The section an item is in, as a notice names it. */
  const sectionName = (id: ItemId): string => {
    const { doc } = controller.view();
    const sectionId = controller.item(id)?.sectionId ?? doc.activeSectionId;

    return (
      doc.sections.find((section) => section.id === sectionId)?.name ??
      "the shelf"
    );
  };

  /**
   * The card's screenshot is saved to `to`: a notice says where it is, by
   * the section's name or the item's words, and offers to show a new item
   * from open details. A drop on an item also ends the tutorial's
   * screenshot step here; Add to Shelf ended it when its row was made.
   */
  const shotAdded = (to: ShotSaveTo, id: ItemId): void => {
    if (to === "shelf") {
      notify(`Added to ${sectionName(id)}`, "done", id);

      return;
    }

    const item = controller.item(id);

    tutorial.complete(SHELF_TASK_IDS.screenshot);
    notify(
      item === undefined
        ? "Added to the item"
        : `Added to “${excerpt(itemText(item))}”`
    );
  };

  /** The card's own add saved its screenshot: the visible shelf shows a new row, or keeps open details, and a notice says where it is. */
  const shotLanded = (to: ShotSaveTo, id: ItemId): void => {
    if (to === "shelf" && shelf.isVisible()) {
      controller.focus(id, { keepDetails: true });
    }

    shotAdded(to, id);
  };

  const shotSaves = createShotSaves<CardShot>({
    addItem: addShotItem,
    apply: (op) => {
      controller.apply(op);
    },
    attach: attachShotTo,
    card: {
      hide: screenshotCard.hide,
      holdForSave: screenshotCard.holdForSave,
      isVisible: screenshotCard.isVisible,
      show: (view) => {
        screenshotCard.show(
          { ...view, ...captureSections(), shortcuts: addMenuShortcuts() },
          shelf.bounds()
        );
      },
      update: screenshotCard.update,
      view: screenshotCard.view,
    },
    doc: () => controller.snapshot().doc,
    dropPicture: (file) => {
      void store.deleteAttachment(file);
    },
    imageUrl: (current) => insetUrl.shot(current.token),
    item: controller.item,
    notify: (message, tone) => {
      notify(message, tone);
    },
    comesBack: controller.comesBack,
    onWrite: controller.onWrite,
    persisted: async () =>
      await controller.persisted(controller.snapshot().rev),
    refusal: (id) => {
      const state = controller.copyState([id], controller.snapshot().doc);

      return state.kind === "failed" ? state.message : null;
    },
    saved: shotAdded,
    scale: () =>
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).scaleFactor,
    setTimer,
    stored: controller.stored,
    writePicture: async (png) => await store.writeAttachment(png),
  });

  let shotSeq = 0;

  // The window in front as the newest screenshot came: its card's source chip, saved with it unless removed.
  let shotSource: {
    readonly seq: number;
    /** The read, which a save made before it ends waits for. */
    readonly read: Promise<ItemContext | null>;
    /** What it read, once it has. */
    context: ItemContext | null;
    /** The card's last draft, given its source again once the read ends. */
    draft: {
      readonly keepSource: boolean | undefined;
      readonly note: string | undefined;
      readonly sectionId: SectionId | undefined;
    } | null;
  } | null = null;

  /** The source a save of screenshot `seq` keeps, read already: none once its chip was removed, or for an older card. */
  const shotContextNow = (
    seq: number,
    keepSource: boolean | undefined
  ): ItemContext | null =>
    keepSource !== false && shotSource?.seq === seq ? shotSource.context : null;

  /** As shotContextNow, once the read of where the screenshot was taken has ended. */
  const shotContext = async (
    seq: number,
    keepSource: boolean | undefined
  ): Promise<ItemContext | null> => {
    if (keepSource === false || shotSource?.seq !== seq) {
      return null;
    }

    return await shotSource.read;
  };

  // Until when a screenshot taken from Quick Capture is still being saved: its snip, on Windows, is no card.
  let cardsHeldUntil = 0;

  const screenshots = createScreenshotWatcher({
    onSaved: (image, file) => {
      const shot = shotSaves.shot();

      // The card stays as it is, with whatever the user did with it; only a drag out of it is named anew.
      if (shot?.image === image) {
        shot.name = path.basename(file);
      }
    },
    onScreenshot: (image, file) => {
      if (
        !settings.current().screenshotCards ||
        Date.now() < cardsHeldUntil ||
        screenshotCard.isCaptioned()
      ) {
        return;
      }

      shotSeq += 1;

      const seq = shotSeq;

      // Read before the card shows, while the app it was taken in is still in front; a macOS file
      // the floating thumbnail held back may come after the user moved on, and gets no source.
      const read = shotFromFront(file, Date.now(), process.platform)
        ? (async () => {
            const { context } = await frontWindow({
              chatLookups: settings.current().chatLookups,
              page: true,
            });

            return context;
          })()
        : Promise.resolve(null);

      shotSource = { context: null, draft: null, read, seq };

      const { height, width } = image.getSize();

      shotSaves.show({
        heightPx: height,
        image,
        name: file === null ? "Screenshot.png" : path.basename(file),
        png: image.toPNG(),
        seq,
        token: randomUUID().replaceAll("-", ""),
        widthPx: width,
      });

      void (async () => {
        const context = await read;

        // A newer screenshot replaced this card meanwhile.
        if (shotSource?.seq === seq) {
          shotSource.context = context;

          // A drop on the shelf takes the draft's caption: now with where the screenshot was taken.
          const { draft } = shotSource;

          if (draft !== null) {
            shotSaves.draft(seq, {
              context: shotContextNow(seq, draft.keepSource),
              note: draft.note,
              sectionId: draft.sectionId,
            });
          }

          if (screenshotCard.view()?.seq === seq) {
            screenshotCard.update({ source: context });
          }
        }
      })();

      const bounds = screenshotCard.bounds();

      e2eLog("screenshotShown", {
        bounds,
        workArea: screen.getDisplayMatching(bounds).workArea,
      });
    },
    sequence: clipboardSequence.read,
  });

  handleInsetProtocol({
    // Only images are shown in the shelf; other attached files are never served to a page.
    attachmentFile: (file) =>
      file.endsWith(".png") ? store.attachmentPath(file) : null,
    shot: (token) => {
      const shot = shotSaves.shot();

      return shot !== null && shot.token === token ? shot.png : null;
    },
    rendererRoot: rendererRoot(),
  });

  // Every copy goes through this gate: a copy of items waits for the disk, and copies nothing when the save failed.
  const gate = createCopyGate({
    clipboard,
    copyState: controller.copyState,
    discards: controller.discards,
    onWrite: screenshots.ignoreClipboard,
    persisted: async (rev) =>
      await withinWait(controller.persisted(rev), setTimer),
    readOnly: store.readOnly,
    snapshot: controller.snapshot,
    toItem: (data) => new ClipboardItem(data),
  });

  /**
   * Says how adding went, as Double Shift does: once the disk holds what was
   * added, and naming each file that couldn't be added and why.
   */
  const noticeAdded = async (
    added: number,
    tried: number,
    problems: readonly string[],
    noun: "file" | "picture" = "file"
  ): Promise<AddedNotice> => {
    if (added > 0) {
      const written = await withinWait(
        controller.persisted(controller.snapshot().rev),
        setTimer
      );

      if (!written.ok) {
        notify(written.message, "failed");

        return { headline: written.message, reasons: [], tone: "failed" };
      }
    }

    const notice = addedNotice(added, tried, problems, noun);

    notify(noticeText(notice), notice.tone);

    return notice;
  };

  /**
   * Adds files in the order given, as entries of up to 12 each; the last
   * entry made is shown, and a notice says how it went. Fails, naming each
   * file that couldn't be added, when any couldn't. `added` counts the files
   * the shelf took, and `notice` is what the user was told, null when there
   * was nothing to add.
   */
  const addFiles = async (
    paths: readonly string[]
  ): Promise<
    ActionResult & {
      readonly added: number;
      readonly notice: AddedNotice | null;
    }
  > => {
    const { added, entries, problems, tried } =
      await attachments.newEntries(paths);

    const last = entries.at(-1);

    if (last !== undefined) {
      e2eLog("itemAdded", {
        attachments: controller.item(last)?.attachments.length ?? 0,
        itemId: last,
        via: "added",
      });
      controller.focus(last);
    }

    const notice = tried > 0 ? await noticeAdded(added, tried, problems) : null;

    return problems.length === 0
      ? { added, notice, ok: true }
      : { added, message: problems.join(" "), notice, ok: false };
  };

  /** Files selected in Explorer or Finder are saved as dropping them on the shelf would; resolves to the notice the user was told. */
  const saveSelectedFiles = async (
    paths: readonly string[]
  ): Promise<AddedNotice | null> => {
    const { added, notice } = await addFiles(paths);

    if (added > 0) {
      tutorial.complete(SHELF_TASK_IDS.doubleShift);
    }

    return notice;
  };

  let capturingSelection = false;
  // The banner the last Double Shift set: a later tap clears only that one.
  let selectionBannerSet: string | null = null;
  // The line the last unread Double Shift showed in Quick Capture: a later tap that reads the selection takes it back.
  let captureLineSaid: string | null = null;

  // Set once the shelf's IPC server exists; menus built before then only reach it later.
  let sendCommand: ((command: ShelfCommand) => void) | null = null;

  // Likewise for the capture page's server.
  let sendCaptureCommand: ((command: CaptureCommand) => void) | null = null;

  interface CapturedSelection {
    readonly context: ItemContext | null;
    readonly html: string | null;
    readonly text: string;
  }

  /** A window linked in Quick Capture, waiting for its note, with the picker's picture of it for the page. */
  interface LinkedWindow {
    readonly window: WindowRef;
    readonly thumbUrl: string;
  }

  /** Where Quick Capture opened from: the window in front, read as it opened. */
  interface CaptureOrigin {
    readonly source: ItemContext | null;
    /** Its system id, to preselect it in Link Window…'s picker. */
    readonly frontId: number | null;
  }

  const NO_ORIGIN: CaptureOrigin = { frontId: null, source: null };

  let pendingCapture: {
    readonly seq: number;
    readonly selection: CapturedSelection | null;
    /** Saved as the note's source unless its chip is removed; the selection's own source when there is one. */
    readonly source: ItemContext | null;
    readonly frontId: number | null;
    /** Windows linked to the note so far, in the order linked. */
    readonly windows: readonly LinkedWindow[];
    /** Opened from the stash: its Save or Dismiss ends the stash, and its next action replaces it. */
    readonly fromStash: boolean;
    readonly draft: CaptureDraft | undefined;
    readonly error: string | undefined;
  } | null = null;

  let captureSeq = 0;

  // The draft an attach, drawing, link or screenshot hid; the next open with no new selection brings it back.
  let captureStash: CaptureStash<
    CapturedSelection,
    ItemContext,
    LinkedWindow
  > | null = null;

  // Screenshots and pasted pictures waiting beside a note, in Quick Capture and in the shelf's note field.
  const captureShots = createPendingShots<NativeImage>();
  const shelfShots = createPendingShots<NativeImage>();

  /** The pictures a page names, as main holds them; ones it no longer has are left out. */
  const captureAttachments = (
    ids: readonly string[] | undefined
  ): readonly ComposerAttachment[] =>
    (ids ?? []).flatMap((id) => {
      const waiting = captureShots.get(id);

      return waiting === undefined ? [] : [waiting.attachment];
    });

  /** The linked windows the page still shows, in its order, each with the description typed for it. */
  const keptWindows = (
    linked: readonly LinkedWindow[],
    kept: readonly CaptureWindowChoice[] | undefined
  ): readonly LinkedWindow[] =>
    (kept ?? []).flatMap(({ description, id }) => {
      const found = linked.find(({ window }) => window.id === id);

      return found === undefined
        ? []
        : [{ ...found, window: { ...found.window, description } }];
    });

  const captureViewFor = (
    state: NonNullable<typeof pendingCapture>
  ): CaptureView => ({
    ...captureSections(),
    draft: state.draft,
    error: state.error,
    selection:
      state.selection === null
        ? null
        : { context: state.selection.context, text: state.selection.text },
    seq: state.seq,
    shortcuts: addMenuShortcuts(),
    source: state.source,
    windows: state.windows.map(({ thumbUrl, window }) => ({
      app: window.app,
      description: window.description,
      id: window.id,
      name: windowName(window),
      thumbUrl,
    })),
  });

  /** A new selection opens on its own; with none, the stashed draft comes back (and its section with it). */
  const openCapture = (
    selection: CapturedSelection | null,
    error?: string,
    origin: CaptureOrigin = NO_ORIGIN
  ): void => {
    // Nothing new to show: the open capture, with whatever it holds, comes forward instead of an empty one.
    if (
      selection === null &&
      error === undefined &&
      captureWindow.isVisible()
    ) {
      captureWindow.focus();

      return;
    }

    captureSeq += 1;

    const stash = selection === null ? captureStash : null;
    pendingCapture = {
      draft: stash === null ? undefined : stashedDraft(stash),
      error,
      fromStash: stash !== null,
      frontId: origin.frontId,
      selection: stash?.selection ?? selection,
      seq: captureSeq,
      // A stashed draft keeps where it was written, or that its chip was removed.
      source: stash?.source === undefined ? origin.source : stash.source,
      windows: stash?.windows ?? [],
    };

    captureWindow.show(captureViewFor(pendingCapture));
    e2eLog("captureShown", { line: error });
  };

  /** Puts the page's draft aside before an action hides it; true when the stash now holds it. */
  const stashDraft = (draft: PageDraft): boolean => {
    if (pendingCapture === null) {
      return false;
    }

    const before = captureStash;

    captureStash = nextStash(captureStash, {
      attachments: captureAttachments(draft.attachments),
      draft,
      fromStash: pendingCapture.fromStash,
      selection: pendingCapture.selection,
      source: pendingCapture.source,
      windows: keptWindows(pendingCapture.windows, draft.windows),
    });

    return captureStash !== null && captureStash !== before;
  };

  // Waiting for the open capture's page to hand over its draft (see `stashOpenDraft`).
  // The ask now waiting, numbered: an answer to an earlier one that came late must not release it.
  let draftRequest = 0;

  let draftReply: ((reply: { readonly draft: PageDraft }) => void) | null =
    null;

  /**
   * A new selection is about to replace an open capture that holds a draft: the page hands the draft over and
   * it waits in the stash, behind the selection, for the next empty open. False when the page didn't answer in
   * time: the open capture, with its draft, stays as it is and the selection does not replace it.
   */
  const stashOpenDraft = async (): Promise<boolean> => {
    if (
      pendingCapture === null ||
      !captureWindow.isVisible() ||
      !captureWindow.hasDraft()
    ) {
      return true;
    }

    const { seq } = pendingCapture;

    // oxlint-disable-next-line promise/avoid-new -- the answer comes by an IPC event, not a promise.
    const reply = await new Promise<{ readonly draft: PageDraft } | null>(
      (resolve) => {
        const timer = setTimeout(() => {
          resolve(null);
        }, 500);

        draftRequest += 1;
        draftReply = (answer) => {
          clearTimeout(timer);
          resolve(answer);
        };

        sendCaptureCommand?.({ kind: "stashDraft", request: draftRequest });
      }
    );

    draftReply = null;

    if (reply === null || pendingCapture?.seq !== seq) {
      return false;
    }

    stashDraft(reply.draft);

    return true;
  };

  /** A save or dismiss of the capture holding the stash ends it; a stash waiting behind a selection stays. */
  const endCapture = (): void => {
    if (pendingCapture?.fromStash === true) {
      captureStash = null;
    }

    pendingCapture = null;
    // Pictures only a closed capture held are let go; a stash still waiting keeps its own.
    captureShots.retain(
      (captureStash?.attachments ?? []).map((attachment) => attachment.id)
    );
  };

  /** Saves a picture as an entry that holds it, with the note as its words: pasted into Quick Capture, or taken from it. */
  const saveImageItem = async ({
    image,
    note,
    sectionId,
    via,
  }: {
    readonly image: NativeImage;
    readonly note: string | undefined;
    readonly sectionId: SectionId | undefined;
    readonly via: "paste" | "screenshot";
  }): Promise<ItemId | null> => {
    const { height, width } = image.getSize();
    const file = await store.writeAttachment(image.toPNG());

    const id = controller.apply({
      attachments: [
        {
          addedAt: new Date().toISOString(),
          id: AttachmentIdSchema.parse(randomUUID()),
          image: { file, heightPx: height, pixelsPerDip: 1, widthPx: width },
          kind: "image",
          name: via === "paste" ? PASTED_NAME : ENTRY_KIND.screenshot,
          pins: [],
        },
      ],
      context: null,
      sectionId,
      text: note,
      type: "addAttached",
      via,
    });

    if (id !== null) {
      e2eLog("itemAdded", { attachments: 1, itemId: id, via });
    }

    return id;
  };

  const takeScreenshots = screenshotTaker(clipboardSequence);
  let screenshotInFlight = false;

  /** The draft is never lost: it waits in the stash, and comes back now unless a capture is already open. */
  const reopenAfterShot = (
    stash: typeof captureStash,
    message: string
  ): void => {
    if ((stash !== null || message !== "") && !captureWindow.isVisible()) {
      openCapture(null, message === "" ? undefined : message);
    }
  };

  /**
   * Without Screen Recording, macOS's selection tool exits at once and nothing would show why: ask for it first.
   * The notice is a toast, which outlives the capture panel when System Settings takes the focus.
   */
  const refuseWithoutScreenAccess = (): {
    readonly message: string;
    readonly ok: false;
  } | null => {
    if (permissions.granted("screen")) {
      return null;
    }

    permissions.prompt("screen");
    permissions.openPane("screen");

    const message =
      "Screenshots need Screen Recording access. Allow Inset Shelf in System Settings, then reopen the app.";

    toast.send({ title: message, tone: "failed", type: "notified" });

    return { message, ok: false };
  };

  /**
   * Hides Quick Capture and the shelf for the system's selection tool and hands back the picture, or why
   * there is none ("" for a cancel). The shelf comes back if it was open; Quick Capture is left to the caller.
   */
  const shootPicture = async (): Promise<
    | { readonly image: NativeImage; readonly problem: "" }
    | { readonly image: null; readonly problem: string }
  > => {
    screenshotInFlight = true;
    cardsHeldUntil = Number.POSITIVE_INFINITY;

    const shelfWasVisible = shelf.isVisible();

    try {
      // Hidden here, not left to the blur rule, so the two never race.
      pendingCapture = null;
      captureWindow.hide({ returnFocus: false });
      shelf.hide();

      const { png, problem } = await keepUndoubted(
        await takeScreenshots.take(),
        async (doubted) => await confirmSnip(doubted, keyMonitor.nudge)
      );

      const image =
        png === null ? null : nativeImage.createFromBuffer(Buffer.from(png));

      if (shelfWasVisible) {
        try {
          await showShelf();
        } catch (error) {
          logRejected("takeScreenshot", String(error));
        }
      }

      if (image === null || image.isEmpty()) {
        return {
          image: null,
          problem:
            png === null ? problem : "That screenshot could not be saved.",
        };
      }

      return { image, problem: "" };
    } finally {
      screenshotInFlight = false;
      cardsHeldUntil = Date.now() + 3000;
    }
  };

  /** Take Screenshot from the menu bar or its shortcut: the picture goes straight to the shelf. */
  const takeScreenshot = async (): Promise<ActionResult> => {
    if (screenshotInFlight) {
      return { message: "", ok: false };
    }

    const refused = refuseWithoutScreenAccess();

    if (refused !== null) {
      return refused;
    }

    const shelfWasVisible = shelf.isVisible();
    const { image, problem } = await shootPicture();

    if (image === null) {
      if (problem !== "") {
        // Nothing on screen to carry it: the shortcut alone started this.
        toast.send({ title: problem, tone: "failed", type: "notified" });
      }

      return { message: problem, ok: false };
    }

    let saved: ItemId | null = null;

    try {
      saved = await saveImageItem({
        image,
        note: undefined,
        sectionId: undefined,
        via: "screenshot",
      });
    } catch (error) {
      logRejected("takeScreenshot", String(error));
    }

    if (saved === null) {
      const message = "That screenshot could not be saved.";

      toast.send({ title: message, tone: "failed", type: "notified" });

      return { message, ok: false };
    }

    if (shelfWasVisible) {
      controller.focus(saved);
    } else {
      noticeSaved(undefined, saved);
    }

    return { ok: true };
  };

  /**
   * Take Screenshot in Quick Capture: the draft is put aside while the selection tool runs, and Quick
   * Capture comes back with it and the picture beside the note, so the user can add words, details or more
   * pictures before one Save. A cancel or failure brings the draft back alone.
   */
  const shootIntoCapture = async (draft: PageDraft): Promise<ActionResult> => {
    const asking = pendingCapture;

    if (asking === null) {
      return { message: "This capture is no longer active.", ok: false };
    }

    const waiting = captureAttachments(draft.attachments);

    if (waiting.length >= ATTACHMENTS_MAX) {
      return {
        message: `A note holds at most ${ATTACHMENTS_MAX} pictures.`,
        ok: false,
      };
    }

    const stash = stashDraft(draft) ? captureStash : null;
    const { image, problem } = await shootPicture();

    if (image === null) {
      reopenAfterShot(stash, problem);

      return { message: problem, ok: false };
    }

    const taken = pendingShot(image, "screenshot");

    captureShots.add(taken);
    // Put aside again, now with the picture.
    captureStash = nextStash(captureStash, {
      attachments: [...waiting, taken.attachment],
      draft,
      fromStash: asking.fromStash,
      selection: asking.selection,
      source: asking.source,
      windows: keptWindows(asking.windows, draft.windows),
    });

    // A capture someone opened meanwhile stays; the picture waits in the stash for the next open.
    if (!captureWindow.isVisible()) {
      openCapture(null);
    }

    return { ok: true };
  };

  /** Take Screenshot in the shelf's note field: the picture waits beside the note in the field. */
  const shootIntoShelf = async (): Promise<ComposerAttachResult> => {
    if (screenshotInFlight) {
      return { message: "", ok: false };
    }

    const refused = refuseWithoutScreenAccess();

    if (refused !== null) {
      return refused;
    }

    // An unsaved note open in Quick Capture is put aside before the snip hides it, and waits in the stash.
    if (!(await stashOpenDraft())) {
      return {
        message: "Quick Capture did not answer. Try the screenshot again.",
        ok: false,
      };
    }

    if (screenshotInFlight) {
      return { message: "", ok: false };
    }

    const { image, problem } = await shootPicture();

    if (image === null) {
      return { message: problem, ok: false };
    }

    const taken = pendingShot(image, "screenshot");

    shelfShots.add(taken);

    return { attachment: taken.attachment, ok: true };
  };

  /**
   * Where a note goes: the section picked for it, made now if it was a new name, else the section
   * new items go to. A new section leaves that default as it was: the pick was for this note only.
   */
  const noteSectionId = (
    section: NoteSection | null | undefined
  ): SectionId => {
    const { doc } = controller.view();

    // Feedback never reaches the shelf; where it can't be kept apart (a screenshot), it lands as a note would.
    if (section === null || section === undefined || isFeedbackPick(section)) {
      return doc.activeSectionId;
    }

    if ("sectionId" in section) {
      return resolveSectionId(doc, section.sectionId);
    }

    controller.apply({
      name: section.newSection,
      select: false,
      type: "addSection",
    });

    const after = controller.view().doc;

    return sectionNamed(after, section.newSection)?.id ?? after.activeSectionId;
  };

  /**
   * The section a note's pick names without making one: a new name not made yet reads as the section
   * new items go to. For the card's caption while it is only told or dragged, not saved.
   */
  const pickedSectionId = (
    section: NoteSection | null | undefined
  ): SectionId | undefined => {
    if (section === null || section === undefined || isFeedbackPick(section)) {
      return undefined;
    }

    const { doc } = controller.view();

    return "sectionId" in section
      ? resolveSectionId(doc, section.sectionId)
      : sectionNamed(doc, section.newSection)?.id;
  };

  /** Writes a waiting picture to disk as an attachment, named as main names a pasted picture or a screenshot. */
  const storeShot = async (
    shot: PendingShot<NativeImage>
  ): Promise<Attachment> => {
    const { height, width } = shot.image.getSize();
    const file = await store.writeAttachment(shot.image.toPNG());

    return {
      addedAt: new Date().toISOString(),
      id: AttachmentIdSchema.parse(randomUUID()),
      image: { file, heightPx: height, pixelsPerDip: 1, widthPx: width },
      kind: "image",
      name: shot.via === "paste" ? PASTED_NAME : ENTRY_KIND.screenshot,
      pins: [],
    };
  };

  /**
   * Saves a typed note as one entry: its words with the pictures that waited beside them as its
   * attachments, and the details on it. Null when nothing was added.
   */
  const saveComposed = async ({
    context = null,
    named = "",
    details,
    shots,
    sectionId,
    text,
  }: {
    /** Where the note was written beside: the from-here chip's window, else none. */
    readonly context?: ItemContext | null;
    /** The item's words when nothing was typed, as a page or window name: kept as written, never read for steps. */
    readonly named?: string;
    readonly details: CaptureDetails;
    readonly shots: readonly PendingShot<NativeImage>[];
    readonly sectionId: SectionId | undefined;
    readonly text: string;
  }): Promise<ItemId | null> => {
    // Checklist lines in the note become its Next Steps; with no pictures, the note keeps some words.
    const typed = noteSteps(text.trim(), details, {
      needsWords: shots.length === 0,
    });

    const note = (typed.text === "" ? named : typed.text).slice(0, TEXT_MAX);
    const stored: Attachment[] = [];

    for (const shot of shots.slice(0, ATTACHMENTS_MAX)) {
      // oxlint-disable-next-line no-await-in-loop -- one write at a time, so the pictures keep the order they were taken in.
      stored.push(await storeShot(shot));
    }

    const [first] = shots;

    // With pictures, the entry reads as the first one's kind, as a screenshot card's caption does.
    const id =
      first === undefined
        ? controller.apply({
            context,
            html: null,
            sectionId,
            text: note,
            type: "addText",
            via: "typed",
          })
        : controller.apply({
            attachments: stored,
            context,
            sectionId,
            text: note,
            type: "addAttached",
            via: first.via,
          });

    if (id === null) {
      return null;
    }

    for (const op of detailOps(id, details, randomUUID, typed.steps)) {
      controller.apply(op);
    }

    e2eLog("itemAdded", {
      attachments: stored.length,
      itemId: id,
      via: first?.via ?? "typed",
    });

    return id;
  };

  /** Double Shift over one of Inset's own windows: Quick Capture or the shelf hides, the screenshot card ignores it. True when it was. */
  const tapOverOwnWindow = (): boolean => {
    if (captureWindow.isFocused()) {
      pendingCapture = null;
      captureWindow.hide({ returnFocus: true });

      return true;
    }

    // Inside the shelf, double Shift only hides it: copying would capture Inset's own text.
    if (shelf.isFocused()) {
      shelf.hide();

      return true;
    }

    return screenshotCard.isFocused();
  };

  /** Quick Capture says why the selection wasn't read: in the page it shows, keeping what it holds, or opening empty. */
  const sayInCapture = (
    said: ReturnType<typeof captureLine>,
    origin?: CaptureOrigin
  ): void => {
    captureLineSaid = said?.line ?? null;

    if (said?.shown === "inPlace") {
      captureWindow.focus();
      sendCaptureCommand?.({ kind: "say", line: said.line });
      e2eLog("captureSaid", { line: said.line });
    } else {
      openCapture(null, said?.line, origin);
    }
  };

  /** A tap that read the selection: an open Quick Capture keeping its draft would still say the last tap's line, as if this one failed too. */
  const takeBackCaptureLine = (): void => {
    if (captureLineSaid !== null) {
      sendCaptureCommand?.({ kind: "unsay", line: captureLineSaid });
      captureLineSaid = null;
    }
  };

  const onDoubleTap = async (): Promise<void> => {
    e2eLog("doubleTap");

    if (capturingSelection || tapOverOwnWindow()) {
      return;
    }

    if (!selectionCapture) {
      openCapture(null);

      return;
    }

    capturingSelection = true;

    try {
      const capture = captureSelection({
        copy: keyMonitor.copy,
        content: clipboardContent,
        dataless: datalessClipboard,
        front: frontWindowId,
        unchanged: stillHolds,
        holds: holdsAgainIn,
        readSelection,
        snapshot: snapshotClipboard,
        now: () => performance.now(),
        readable: readableClipboard,
        same: sameClipboard,
        turn: gate.selectionTurn,
        wait: delay,
      });

      const copiedFrom = async (): Promise<string | null> => {
        try {
          const copied = await capture;

          return copied.kind === "text" ? copied.source : null;
        } catch {
          return null;
        }
      };

      // Sampled alongside the copy, while the app with the selection is in front.
      const front = frontWindow({
        chatLookups: settings.current().chatLookups,
        copiedFrom: copiedFrom(),
        page: true,
      });

      const result = await capture;

      e2eLog("selection", selectionEvent(result));

      /** The window in front, kept as the note's source with or without a selection. */
      const origin = async (): Promise<CaptureOrigin> => {
        const read = await front;

        return { frontId: read.id, source: read.context };
      };

      const problem = selectionProblem(result);

      // A toast or notice, as the shelf is usually hidden; no banner to go stale in it.
      const toldByNotice =
        result.kind === "concealed" ||
        result.kind === "unverified" ||
        result.kind === "moved";

      const ownBanner = toldByNotice
        ? null
        : selectionBanner(result, shelf.isVisible());

      controller.setStatus({
        problem: bannerAfter(
          ownBanner,
          controller.view().status.problem,
          selectionBannerSet
        ),
      });
      selectionBannerSet = ownBanner;

      if (toldByNotice) {
        if (problem !== null) {
          notify(problem, "failed");
        }

        return;
      }

      /** With the shelf hidden its banner is out of sight, so the warning goes to the user as a notice, sent last so it stays showing. */
      const warn = (shown: AddedNotice | null): void => {
        const warning = warningToUser(result, shelf.isVisible(), shown);

        if (warning !== null) {
          notify(warning.message, warning.tone);
        }
      };

      if (selectionUnread(result)) {
        // Never a dead shortcut: Quick Capture says the selection wasn't read, opening empty or keeping what it holds.
        const said = captureLine(result, captureWindow.isVisible());

        sayInCapture(said, await origin());

        return;
      }

      if (result.kind === "superseded") {
        return;
      }

      takeBackCaptureLine();

      if (result.kind === "none") {
        // Nothing was copied, yet the clipboard may not be back: said now, as Quick Capture opens over a hidden shelf.
        warn(null);
        // Nothing selected: the note still keeps the page or window it was written beside.
        openCapture(null, undefined, await origin());

        return;
      }

      if (result.kind === "files") {
        warn(await saveSelectedFiles(result.paths));

        return;
      }

      // Quick Capture saves it later: with the shelf hidden, a clipboard problem is told now, not left in the banner.
      warn(null);

      const tapOrigin = await origin();

      if (!(await stashOpenDraft())) {
        // The open capture keeps its draft; it comes forward instead of being replaced.
        captureWindow.focus();

        return;
      }

      openCapture(
        {
          context: tapOrigin.source,
          html: result.html,
          text: result.text,
        },
        undefined,
        tapOrigin
      );
    } finally {
      capturingSelection = false;
    }
  };

  /**
   * The global shortcuts: Show or hide the shelf, and Save the selection,
   * which is Double Shift unless the user chose other keys. A key
   * combination fires while its keys are down, so the copy waits for them.
   */
  const globalKeys = createGlobalShortcuts(
    {
      register: (accelerator, run) => {
        try {
          return globalShortcut.register(accelerator, run);
        } catch {
          return false;
        }
      },
      setTaps: keyMonitor.setTaps,
      unregister: (accelerator) => {
        globalShortcut.unregister(accelerator);
      },
    },
    {
      captureSelection: () => {
        e2eLog("captureKeys");
        void (async () => {
          await keyMonitor.released(1000);
          await onDoubleTap();
        })();
      },
      toggleShelf: () => {
        e2eLog("toggleKeys");

        // Over Quick Capture the key opens the shelf with the draft, which only the page has.
        if (captureWindow.isFocused()) {
          sendCaptureCommand?.({ kind: "openShelf" });

          return;
        }

        void toggleShelf();
      },
    }
  );

  globalKeyState.unavailable = globalKeys.unavailable;

  globalKeys.apply(currentShortcuts());

  const shortcutsView = (): ShortcutsView => ({
    keys: currentShortcuts(),
    unavailable: globalKeys.unavailable(),
  });

  // Set once the menu and the shelf's IPC server exist: they show the keys too.
  let shortcutsChanged = (): void => {
    refreshTray();
  };

  // Recording in Keyboard Shortcuts ends with the window: the global keys come back.
  shelf.dialogParent.on("blur", () => {
    if (globalKeys.paused()) {
      globalKeys.pause(false);
      shortcutsChanged();
    }
  });

  /**
   * Keeps a change from Keyboard Shortcuts: saved, then every menu, the
   * tray and the global keys take it. A new global key combination is
   * tried first, since another app may hold it.
   */
  const saveShortcuts = async (
    change: ShortcutChange
  ): Promise<ActionResult> => {
    if (!change.ok) {
      return { message: change.message, ok: false };
    }

    const before = currentShortcuts();

    const taken = GLOBAL_SHORTCUT_IDS.flatMap((id) => {
      const keys = change.keys[id];

      return keys !== null &&
        keys !== before[id] &&
        tapOf(keys) === null &&
        !globalKeys.available(keys)
        ? [keys]
        : [];
    }).at(0);

    if (taken !== undefined) {
      return {
        message: `Another app already uses ${bindingText(taken, isMac)}. Choose other keys.`,
        ok: false,
      };
    }

    try {
      await settings.update({ shortcuts: change.overrides });
    } catch (error) {
      // The store keeps the change for this run.
      console.warn(`Shortcuts not saved: ${errorMessage(error)}`);
    }

    globalKeys.apply(currentShortcuts());
    shortcutsChanged();
    e2eLog("shortcutsChanged", { keys: currentShortcuts() });

    return { ok: true };
  };

  // Context recall: the front window, read after a click or shortcut settles, and a pill when open items came from it.
  const recall = createContextRecall({
    // Any Inset window showing, the pill included, or a capture running.
    busy: () =>
      capturingSelection ||
      BrowserWindow.getAllWindows().some((window) => window.isVisible()),
    doc: () => controller.view().doc,
    // Without Screen Recording or Accessibility nothing in front can be read.
    enabled: () =>
      settings.current().recall &&
      (process.platform !== "darwin" ||
        systemPreferences.getMediaAccessStatus("screen") === "granted" ||
        systemPreferences.isTrustedAccessibilityClient(false)),
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    now: () => Date.now(),
    probe: async (address) =>
      await probeFront(address, settings.current().chatLookups),
    setTimer,
    show: ({ source, ...recalled }) => {
      const before = toast.view()?.seq;

      toast.send({ ...recalled, type: "recalled" });

      if (toast.view()?.seq !== before) {
        recalledFrom = source;
        e2eLog("recallShown", { count: recalled.ids.length });
      }
    },
  });

  keyMonitor.onActivity((kind) => {
    // Typing hides a recall pill.
    if (kind !== "pointer") {
      toast.send({ type: "keyDown" });
    }

    recall.activity(kind);
    shelfHere.activity(kind);
  });
  recall.sync();

  let keysRunning = false;

  /** Double Shift starts once Accessibility is granted. */
  const startKeys = (): void => {
    if (keysRunning || !permissions.granted("accessibility")) {
      return;
    }

    keysRunning = keyMonitor.start();
    controller.setStatus({ keys: keyPermission(keysRunning, true) });

    if (keysRunning) {
      e2eLog("keysReady");
    }
  };

  /** A picture pasted or dropped in without a file (copied from a page) becomes an entry that holds it. */
  const pasteImage = async (bytes: Uint8Array): Promise<void> => {
    const image = nativeImage.createFromBuffer(Buffer.from(bytes));

    if (image.isEmpty()) {
      await noticeAdded(0, 1, [
        "The pasted data is not an image Inset can read.",
      ]);

      return;
    }

    const { height, width } = image.getSize();

    const written = await reportSaveError(async () => ({
      file: await store.writeAttachment(image.toPNG()),
      ok: true as const,
    }));

    if (!written.ok) {
      notify(written.message, "failed");

      return;
    }

    const id = controller.apply({
      attachments: [
        {
          addedAt: new Date().toISOString(),
          id: AttachmentIdSchema.parse(randomUUID()),
          image: {
            file: written.file,
            heightPx: height,
            pixelsPerDip: 1,
            widthPx: width,
          },
          kind: "image",
          name: PASTED_NAME,
          pins: [],
        },
      ],
      context: null,
      type: "addAttached",
      via: "paste",
    });

    if (id !== null) {
      e2eLog("itemAdded", { attachments: 1, itemId: id, via: "paste" });
      controller.focus(id);
    }

    await noticeAdded(id === null ? 0 : 1, 1, [], "picture");
  };

  /** True when files were chosen, false on a cancel. The added files' notice says how it went. */
  const pickFiles = async (): Promise<boolean> => {
    const openOptions: OpenDialogOptions = {
      properties: ["openFile", "multiSelections"],
      title: "Attach Files",
    };

    const picked = await (shelf.isVisible()
      ? dialog.showOpenDialog(shelf.dialogParent, openOptions)
      : dialog.showOpenDialog(openOptions));

    if (picked.canceled || picked.filePaths.length === 0) {
      return false;
    }

    await addFiles(picked.filePaths);

    return true;
  };

  /** A named copy of an item's attachment, staged under the item so deleting the item clears it: a file as itself, a picture as a PNG with its pins drawn in, and that picture small, to drag. */
  const stageAttachment = (
    id: ItemId,
    attachment: Attachment
  ): { readonly file: string; readonly icon: NativeImage | null } | null => {
    const folder = path.join(id, attachment.id);
    const name = attachedFileName(attachment, staging.room(folder));

    if (attachment.kind === "file") {
      const stored = store.attachmentPath(attachment.file.stored);

      return stored === null
        ? null
        : { file: staging.copy(folder, name, stored), icon: null };
    }

    const file = store.attachmentPath(attachment.image.file);
    const exported = file === null ? null : exportImage(attachment, file);

    return exported === null
      ? null
      : {
          file: staging.write(folder, name, exported.png),
          icon: exported.image.resize({ width: 128 }),
        };
  };

  const copies = createCopyCommands({
    exportImage: (picture, longSideMax) => {
      const file = store.attachmentPath(picture.image.file);

      const exported =
        file === null ? null : exportImage(picture, file, longSideMax);

      return exported === null
        ? null
        : { png: exported.png, widthPx: exported.image.getSize().width };
    },
    gate,
    home,
    mac: isMac,
    onCopied: (ids, kind) => {
      tutorial.complete(SHELF_TASK_IDS.checkOrCopy);

      // Checked off as the items are now: one checked off while the copy waited stays checked. Archived items stay untouched.
      const completed: ItemId[] = [];

      if (settings.current().markDoneOnCopy) {
        for (const id of ids) {
          const item = controller.item(id);

          if (item !== undefined && !isArchived(item) && !item.done) {
            controller.apply({ id, type: "toggleDone" });
            completed.push(id);
          }
        }
      }

      const [firstId] = ids;

      const first =
        kind === "list" || firstId === undefined
          ? undefined
          : controller.item(firstId);

      e2eLog(
        "copied",
        first === undefined
          ? { kind: "list" }
          : {
              attachments: first.attachments.length,
              itemId: first.id,
              via: first.via,
            }
      );

      return completed;
    },
    staging: {
      open: clipboardStaging.open,
      room: clipboardStaging.room,
      settle: clipboardStaging.settle,
      stage: async (folder, attachment, name) => {
        if (attachment.kind === "file") {
          const stored = store.attachmentPath(attachment.file.stored);

          return stored === null
            ? null
            : await clipboardStaging.copy(folder, name, stored);
        }

        const file = store.attachmentPath(attachment.image.file);
        const exported = file === null ? null : exportImage(attachment, file);

        return exported === null
          ? null
          : await clipboardStaging.write(folder, name, exported.png);
      },
    },
  });

  // The window-link picker: New Window Link… makes a note, Link Window… adds to an item.
  const picker = createPickerWindow({
    // Back to Quick Capture when the picker linked windows for it, else to the shelf.
    handOff: () => {
      if (pickerCapture !== null && pendingCapture?.seq === pickerCapture) {
        captureWindow.focus();

        return captureWindow.isVisible();
      }

      return focusShelf();
    },
    preload: preloadPath("picker"),
    url: pageUrl("picker"),
  });

  const linker = createWindowLinker({
    now: () => new Date(),
    ownSourceIds: () =>
      new Set(
        BrowserWindow.getAllWindows().map((window) => window.getMediaSourceId())
      ),
    writeAttachment: store.writeAttachment,
  });

  pickerVisible = () => picker.isVisible();

  let pickerTarget: ItemId | null = null;

  // The window in front when Quick Capture opened, listed first and picked to start with.
  let pickerFront: number | null = null;

  let pickerView: PickerView = {
    linking: false,
    seq: 0,
    state: { kind: "loading" },
    target: { kind: "new" },
  };

  // Set once the picker's IPC server exists.
  let showPickerView: ((view: PickerView) => void) | null = null;

  const setPickerView = (patch: Partial<PickerView>): void => {
    pickerView = { ...pickerView, ...patch };
    showPickerView?.(pickerView);
  };

  const listWindows = async (): Promise<void> => {
    const { seq } = pickerView;

    if (!permissions.granted("screen")) {
      setPickerView({ state: { kind: "permission" } });

      return;
    }

    setPickerView({ state: { kind: "loading" } });

    try {
      const candidates = await linker.list(pickerFront);

      // A newer opening started over meanwhile.
      if (pickerView.seq === seq) {
        setPickerView({ state: { candidates, kind: "ready" } });
      }
    } catch (error) {
      setPickerView({
        state: {
          kind: "failed",
          message: `The open windows couldn’t be listed: ${errorMessage(error)}`,
        },
      });
    }
  };

  /** `capture`: Link Window… in Quick Capture, whose page (by seq) the windows join. */
  const openPicker = (
    target: ItemId | null,
    capture?: { readonly seq: number; readonly frontId: number | null }
  ): void => {
    const item = target === null ? undefined : controller.item(target);

    pickerTarget = item === undefined ? null : item.id;
    pickerCapture = capture?.seq ?? null;
    pickerFront = capture?.frontId ?? null;

    let pickerFor: PickerView["target"] = { kind: "new" };

    if (capture !== undefined) {
      pickerFor = { kind: "capture" };
    } else if (item !== undefined) {
      pickerFor = { kind: "item", label: excerpt(itemText(item)) };
    }

    setPickerView({
      linking: false,
      seq: pickerView.seq + 1,
      state: { kind: "loading" },
      target: pickerFor,
    });
    picker.open();
    void listWindows();
  };

  const chooseWindows = async (
    ids: readonly string[]
  ): Promise<ActionResult> => {
    setPickerView({ linking: true });

    // What this Link is for, as the picker was opened: a Cancel or a newer opening meanwhile leaves the result unused.
    const opening = pickerView.seq;
    const forCapture = pickerCapture;
    const forItem = pickerTarget;

    try {
      const captured = await linker.capture(ids);
      const windows = captured.map(({ window }) => window);

      if (pickerView.seq !== opening || !picker.isVisible()) {
        return { message: "", ok: false };
      }

      if (windows.length === 0) {
        setPickerView({ linking: false });

        return {
          message: "Those windows are gone. Refresh the list and pick again.",
          ok: false,
        };
      }

      const target = forItem === null ? undefined : controller.item(forItem);

      if (forCapture !== null) {
        const capture = pendingCapture;

        if (capture?.seq !== forCapture) {
          picker.close();

          return {
            message: "Quick Capture closed meanwhile.",
            ok: false,
          };
        }

        // Each with the picker's own picture of it, for the row under the note.
        const thumbs = new Map(
          pickerView.state.kind === "ready"
            ? pickerView.state.candidates.map((each) => [each.id, each.thumb])
            : []
        );

        const room = WINDOWS_MAX - capture.windows.length;

        if (captured.length > room) {
          setPickerView({ linking: false });

          return {
            message:
              room <= 0
                ? `A note links at most ${WINDOWS_MAX} windows.`
                : `A note links at most ${WINDOWS_MAX} windows: pick ${room} or fewer.`,
            ok: false,
          };
        }

        pendingCapture = {
          ...capture,
          windows: [
            ...capture.windows,
            ...captured.map(({ candidate, window }) => ({
              thumbUrl: thumbs.get(candidate) ?? "",
              window,
            })),
          ],
        };
        captureWindow.update(captureViewFor(pendingCapture));
        picker.close();
        tutorial.complete(SHELF_TASK_IDS.windowLink);

        return { ok: true };
      }

      picker.close();

      if (target === undefined) {
        const id = controller.apply({
          context: null,
          html: null,
          text: linkText(windows),
          type: "addText",
          via: "typed",
          windows: [...windows],
        });

        await showShelf();

        if (id !== null) {
          e2eLog("itemAdded", {
            attachments: 0,
            itemId: id,
            via: "windowLink",
          });
          controller.focus(id, { edit: true });
        }
      } else {
        controller.apply({
          id: target.id,
          type: "attachWindows",
          windows: [...windows],
        });
        notify(
          windows.length === 1
            ? "Linked 1 window"
            : `Linked ${windows.length} windows`
        );
      }

      tutorial.complete(SHELF_TASK_IDS.windowLink);

      return { ok: true };
    } catch (error) {
      // A newer opening's Link may be running: only this opening's picker is told.
      if (pickerView.seq !== opening || !picker.isVisible()) {
        return { message: "", ok: false };
      }

      setPickerView({ linking: false });

      return {
        message: `The windows couldn’t be linked: ${errorMessage(error)}`,
        ok: false,
      };
    }
  };

  const pickerServer = serveContract(
    pickerContract,
    {
      cancel: () => {
        picker.close();
      },
      choose: chooseWindows,
      getTutorial: () => tutorial.view("picker"),
      getView: () => pickerView,
      setUpScreenRecording: () => {
        picker.close();
        // oxlint-disable-next-line no-use-before-define -- the onboarding is made once the quit path it reopens through exists.
        onboarding.open("screen");
      },
      refresh: () => {
        void listWindows();
      },
      tutorial: (action) => {
        tutorial.act("picker", action);
      },
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => picker.webContents,
    }
  );

  showPickerView = (view) => {
    pickerServer.emit("view", view);
  };

  /** Window › Float on Top; the menu bar and the shelf's ⋯ show the status. */
  const setFloatOnTop = (on: boolean): void => {
    shelf.setFloatOnTop(on);
    controller.setStatus({ floatOnTop: on });
  };

  /** Snap Back Beside Window: the shelf the user dragged docks beside the last window in front of it, other than Inset's own. */
  const snapBack = (): void => {
    shelf.snapBack(lastTarget);
  };

  // The shelf's ⋯ and the Window menu offer Snap Back Beside Window once it is dragged; the next launch opens it there too.
  shelf.onHeldChanged((place) => {
    if (controller.view().status.heldInPlace !== (place !== null)) {
      controller.setStatus({ heldInPlace: place !== null });
    }

    shelfPlace.save(place).catch(ignore);
  });

  /**
   * Shows the shelf with the saved image, where it is when it shows already;
   * when Copy and Save could not copy, it says why there, and nothing for a
   * copy a newer one took the place of. `saving`: a new drawing copied before
   * it reached the disk, which says so if it never does.
   */
  const showSaved = async (
    copied: CopyResult | null,
    saving: Promise<WriteResult> | null = null
  ): Promise<void> => {
    if (!focusShelf()) {
      await showShelf();
    }

    if (copied !== null && !copied.ok) {
      if (!("superseded" in copied)) {
        notify(copied.message, "failed");
      }

      return;
    }

    const saved = await saving;

    if (saved !== null && !saved.ok) {
      notify(`Copied, but not saved to disk. ${saved.message}`, "failed");
    }
  };

  const drawingSaves = createDrawingSaves({
    added: (id, via) => {
      e2eLog("itemAdded", { attachments: 1, itemId: id, via });
    },
    clearStaging: (id) => {
      staging.clear(id);
    },
    close: () => {
      drawing.close();
    },
    controller,
    copies,
    decode: (png) => {
      const image = nativeImage.createFromBuffer(Buffer.from(png));

      if (image.isEmpty()) {
        return null;
      }

      const { height, width } = image.getSize();

      return { heightPx: height, png: image.toPNG(), widthPx: width };
    },
    ended: () => {
      drawing.saveEnded();
    },
    focus: (id) => {
      controller.focus(id);
    },
    // The shelf hidden, Save shows it at the item as after any Annotate.
    shotSaved: (id) => {
      if (shelf.isVisible()) {
        shotLanded("shelf", id);
      } else {
        controller.focus(id);
      }
    },
    // Nothing shows the shelf then: as after Add to Shelf, the notice is the native one while it is hidden.
    shotClosed: (id) => {
      shotLanded("shelf", id);
    },
    readFile: async (file) => {
      try {
        return new Uint8Array(await readFile(file));
      } catch {
        return null;
      }
    },
    show: (copied, saving) => {
      void showSaved(copied, saving);
    },
    checkedOff: (ids) => {
      emitCheckedOff(ids);
    },
    store,
    // A new drawing attached to an item.
    newAttachmentId: () => AttachmentIdSchema.parse(randomUUID()),
    notify: (message) => {
      notify(message);
    },
    now: () => new Date(),
  });

  /**
   * Quitting and the update restart wait here for the page, the drawing
   * window and the disk. Changes they still don't hold keep the app open
   * and the shelf asks what to do, or main does when the page can't.
   */
  const quitHold = createQuitHold({
    ask: async (question) => {
      const text = nativeDialog(question, PRODUCT_NAME);

      if (isMac) {
        app.focus({ steal: true });
      }

      const { response } = await dialog.showMessageBox({
        buttons: [...text.buttons],
        cancelId: 2,
        defaultId: 0,
        detail: text.detail,
        message: text.message,
        noLink: true,
        type: "warning",
      });

      return NATIVE_ANSWERS[response] ?? "cancel";
    },
    // The shelf's place goes to disk before the quit too, so a Snap Back just chosen holds on the next launch.
    flush: async () => {
      await shelfPlace.settled();

      return await controller.flush();
    },
    pageDrafts: pageSettle.drafts,
    prompt: (quitPrompt) => {
      controller.setStatus({ quitPrompt });
      // Above the drawing window, which floats over the shelf.
      shelf.raiseForPrompt(quitPrompt !== null);

      if (quitPrompt === null) {
        return;
      }

      // From the notification area, the window in front is a part of the taskbar.
      if (shelf.isVisible()) {
        shelf.focus();
      } else {
        // The held update waits for a normal opening, not the quit prompt.
        void showShelf({ dock: isMac, offerUpdate: false });
      }
    },
    quitting: (busy) => {
      drawing.setQuitting(busy);
      updateRestChanged();

      // Only a cancelled quit goes back to idle: a reopen it carried is no longer armed.
      if (!busy) {
        onQuitCancelled();
      }
    },
    saveDrawing: async (stop) => {
      const saved = drawing.whenSaved();

      drawingSaves.forQuit(stop);
      askDrawingToSave();
      await saved;
    },
    settlePage: pageSettle.request,
    setTimer,
    state: () => {
      const { status } = controller.view();
      const marks = drawingSaves.state();

      return {
        drawing: drawingMarks(drawing.isDirty(), marks.onShelf),
        drawingError: marks.error,
        readOnly: status.readOnly,
        saveError: status.saveError,
        unsaved: controller.unsaved(),
      };
    },
  });

  // A crash, reload or navigation of the shelf page: its settle gets no answer, and a prompt it showed is asked in main's dialog.
  followPage(shelf.webContents, () => {
    pageSettle.reset();
    quitHold.pageEnded();
  });

  /**
   * A second app.quit() after a held-back quit closes the windows but does
   * not end the app on macOS when the quit came from the Quit menu item, so
   * the app exits itself.
   */
  const exitNow = (): void => {
    keyMonitor.stop();
    screenshots.stop();
    clipboardSequence.stop();
    staging.clear();
    opened.clear();
    // oxlint-disable-next-line no-use-before-define -- the app quits only after the card's drags are wired.
    shotDrop.sweep();
    globalShortcut.unregisterAll();
    app.exit(0);
  };

  // The first-run onboarding: the permission kit (src/main/permissions/) wired to Inset Shelf's window, quit path and poll.
  const onboardingWindow = createOnboardingWindow({
    preload: preloadPath("onboarding"),
    url: pageUrl("onboarding"),
  });

  const appTile = createAppTile({
    bundlePath: appBundlePath(app.getPath("exe"), { packaged: app.isPackaged }),
    loadIcon: async (bundle) =>
      await app.getFileIcon(bundle, { size: "normal" }),
    startDrag: ({ file, icon }) => {
      onboardingWindow.webContents.startDrag({ file, icon });
    },
  });

  // Set once the onboarding's IPC server exists.
  let showOnboardingView: (view: OnboardingView) => void = ignore;

  const onboarding = createOnboarding({
    appName: PRODUCT_NAME,
    checks: permissions,
    mac: isMac,
    handOff: SHELF_HANDOFF,
    onClosed: (how) => {
      // Done hands over to the shelf; the first run's Not now brings it up too, as it opened in its place.
      if (how !== "skipped" || !shelf.isVisible()) {
        void (async () => {
          await showShelf();

          if (how === "showAround") {
            // oxlint-disable-next-line no-use-before-define -- the tutorial is made after the windows it hints in.
            tutorial.showMeAround();
          }
        })();
      }
    },
    onEnded: () => {
      // oxlint-disable-next-line no-use-before-define -- it reads whether the onboarding is over.
      startScreenshots();
    },
    onView: (view) => {
      showOnboardingView(view);
    },
    osMajor: macVersion,
    permissions: SHELF_PERMISSIONS,
    pollFast: (on) => {
      // oxlint-disable-next-line no-use-before-define -- the poll reads the onboarding in turn.
      accessibilityPoll.setFast(on);
    },
    // The reopen goes through the normal quit: it relaunches only if the quit really ends the app.
    quit: (atExit) => {
      quitHold.request(() => {
        atExit();
        exitNow();
      });
    },
    ranBefore: async () => await Promise.resolve(ranBefore),
    relaunch: () => {
      app.relaunch();
    },
    setTimer,
    store: createOnboardingStore(
      path.join(dataDir, "onboarding.json"),
      nodeStoreFs
    ),
    tagline: SHELF_TAGLINE,
    tile: appTile.view,
    warn: (message) => {
      console.warn(message);
    },
    window: onboardingWindow,
  });

  onQuitCancelled = onboarding.quitCancelled;
  onboardingWindow.onClose(onboarding.close);

  /**
   * One poll for Accessibility: Double Shift starts once it is granted, and
   * the onboarding's row turns green. Every 3 s until then, every 500 ms
   * while the onboarding shows that row.
   */
  const accessibilityPoll = createPoller({
    check: () => {
      startKeys();
      onboarding.observe();

      return !keysRunning;
    },
    setTimer,
  });

  accessibilityPoll.start();

  /** Watching the Desktop and Documents folders can raise macOS's folder prompts: not while the first-run onboarding is under way. */
  const startScreenshots = (): void => {
    if (onboarding.settled() && settings.current().screenshotCards) {
      screenshots.start();
    }
  };

  const onboardingServer = serveContract(
    onboardingContract,
    {
      allow: onboarding.allow,
      back: onboarding.back,
      finish: onboarding.finish,
      fitHeight: onboardingWindow.fitHeight,
      getView: onboarding.view,
      next: onboarding.next,
      reopen: () => {
        void onboarding.reopen();
      },
      skip: onboarding.skip,
      startDrag: appTile.drag,
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => onboardingWindow.webContents,
    }
  );

  showOnboardingView = (view) => {
    onboardingServer.emit("view", view);
  };

  const drawingServer = serveContract(
    drawingContract,
    {
      cancel: () => {
        drawing.close();
      },
      // The image the window opened on, whatever a save during a held quit has put on the shelf since.
      getImage: async () => await drawingSaves.image(),
      getTutorial: () => tutorial.view("drawing"),
      getView: () => drawing.view(),
      menuOpen: (open) => {
        menus.set(drawing.webContents, open);
      },
      setDirty: (dirty) => {
        drawing.setDirty(dirty);
        drawingSaves.changed();
      },
      tutorial: (action) => {
        tutorial.act("drawing", action);
      },
      save: async (drawn) => {
        const result = await drawingSaves.save(drawn);

        if (result.ok) {
          tutorial.complete(SHELF_TASK_IDS.pinOrSketch);
        }

        return result;
      },
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => drawing.webContents,
    }
  );

  // Unsaved marks are never replaced by another drawing: their window comes forward instead, and says why.
  const keepDrawing = (): void => {
    drawing.bringForward();
    drawingServer.emit("openRefused", null);
  };

  const newDrawing = (): void => {
    if (drawing.isDirty()) {
      keepDrawing();

      return;
    }

    drawingSaves.open({ kind: "new" });
    drawing.open({ image: null, marks: [], pinMode: false });
  };

  /** Annotate on the picture the window already shows only brings it forward; other unsaved marks keep the window. True when the window is taken. */
  const drawingTaken = (target: DrawingTarget): boolean => {
    if (!drawing.isDirty()) {
      return false;
    }

    if (sameTarget(drawingSaves.target(), target)) {
      drawing.bringForward();
    } else {
      keepDrawing();
    }

    return true;
  };

  /** An item's picture as the shelf holds it now. */
  const pictureAt = (
    target: Extract<DrawingTarget, { readonly kind: "attachment" }>
  ): { readonly picture: Picture; readonly pins: readonly Pin[] } | null => {
    const attachment = attachmentIn(
      controller.item(target.id),
      target.attachmentId
    );

    return attachment?.kind === "image"
      ? { picture: attachment, pins: attachment.pins }
      : null;
  };

  /** Opens an item's picture to draw on, with the marks a save kept beside it to edit again. False when the window stays as it was. */
  const openPicture = async (
    target: Extract<DrawingTarget, { readonly kind: "attachment" }>,
    pinMode = false
  ): Promise<boolean> => {
    const before = pictureAt(target);

    if (before === null || drawingTaken(target)) {
      return false;
    }

    const opening = await drawingSaves.opening(before.picture);
    const now = pictureAt(target);

    // Anything can happen while the marks are read: the window and the picture are checked again, as they are now.
    if (now === null || drawingTaken(target)) {
      return false;
    }

    if (
      now.picture.image.file !== before.picture.image.file ||
      now.picture.scene?.file !== before.picture.scene?.file
    ) {
      return await openPicture(target, pinMode);
    }

    const { picture } = opening;

    drawingSaves.open(target, opening);
    e2eLog("drawingShown", { itemId: target.id });
    drawing.open({
      image:
        picture === null
          ? null
          : {
              heightPx: picture.heightPx,
              pixelsPerDip: picture.pixelsPerDip,
              url: insetUrl.attachment(picture.file),
              widthPx: picture.widthPx,
            },
      marks: openedMarks(
        opening.marks,
        now.pins,
        now.picture.image.pixelsPerDip
      ),
      pinMode,
    });

    return true;
  };

  /** Opens an attached file in the app the system gives its kind, from a named copy in a place of its own (exports.ts createOpenedStaging): the shelf's own stays as it was added. */
  const openAttachedFile = async (
    id: ItemId,
    attachment: AttachedFile
  ): Promise<void> => {
    const { name } = attachment.file;

    const failed = (): void => {
      notify(`Couldn’t open ${name}`, "failed");
    };

    await contained(async () => {
      const stored = store.attachmentPath(attachment.file.stored);

      const copy =
        stored === null
          ? null
          : opened.copy(id, attachedFileName(attachment), stored);

      // openPath says what went wrong in its answer, and throws nothing.
      if (copy === null || (await shell.openPath(copy)) !== "") {
        failed();
      }
    }, failed);
  };

  // Attachments: what the shelf page asks for an item's pictures and files (attachments.ts).

  /** What attaching did, once the disk holds what landed: a failed write is said with the rest. */
  const attachedOnDisk = async (
    outcome: AttachOutcome
  ): Promise<AttachResult> => {
    const result = attachResult(outcome);

    if (result.attached.length === 0) {
      return result;
    }

    const written = await withinWait(
      controller.persisted(controller.snapshot().rev),
      setTimer
    );

    return written.ok
      ? result
      : {
          ...result,
          message: [result.message, written.message]
            .filter((each) => each !== null)
            .join(" "),
        };
  };

  /** Says what attaching to an item did: how many landed, or why not. */
  const noticeAttached = async (
    id: ItemId,
    outcome: AttachOutcome
  ): Promise<void> => {
    const { attached, message } = await attachedOnDisk(outcome);

    if (message !== null) {
      notify(message, "failed");

      return;
    }

    const item = controller.item(id);

    if (attached.length > 0 && item !== undefined) {
      const count =
        attached.length === 1 ? "1 file" : `${attached.length} files`;

      notify(`Attached ${count} to “${excerpt(itemText(item))}”`);
    }
  };

  /** Drags one of an item's pictures or files out as a named file. */
  const dragAttachmentOut = async (
    id: ItemId,
    attachmentId: AttachmentId
  ): Promise<void> => {
    const attachment = attachmentIn(controller.item(id), attachmentId);
    let staged: ReturnType<typeof stageAttachment> = null;

    try {
      staged = attachment === null ? null : stageAttachment(id, attachment);
    } catch (error) {
      console.warn("Could not stage the dragged file.", error);
    }

    if (staged !== null) {
      shelf.webContents.startDrag({
        file: staged.file,
        icon:
          staged.icon ??
          (await app.getFileIcon(staged.file, { size: "normal" })),
      });
    }
  };

  // The card's own file dropped back on the shelf goes through the card's add, so a screenshot keeps one place.
  const shotDrop = createShotDrop({
    addFiles,
    added: shotLanded,
    attachFiles: async (id, paths) =>
      await attachedOnDisk(await attachments.attachFilesTo(id, paths)),
    dragFailed: (why) => {
      notify(`The screenshot couldn’t be dragged: ${why}`, "failed");
    },
    dropFailed: (why) => {
      console.warn(`A drop on the shelf failed: ${why}`);
      notify(`The drop couldn’t be finished: ${why}`, "failed");
    },
    dropped: (to) => {
      e2eLog("shotDropped", { to });
    },
    saves: shotSaves,
    stage: (shot, folder, name) => shotStaging.write(folder, name, shot.png),
    unstage: (file) => {
      try {
        shotStaging.remove(file);
      } catch (error) {
        // Windows keeps a file another app has open: the router keeps its record, and the sweep at quit tries again.
        console.warn(
          `A dragged screenshot's copy couldn't be removed: ${errorMessage(error)}`
        );
      }
    },
  });

  const attachmentHandlers = {
    newDrawingFor: (id: ItemId): void => {
      if (drawing.isDirty()) {
        keepDrawing();

        return;
      }

      if (controller.item(id) !== undefined) {
        drawingSaves.open({ id, kind: "newAttachment" });
        drawing.open({ image: null, marks: [], pinMode: false });
      }
    },
    openAttachment: ({
      attachmentId,
      id,
      pinMode,
      row,
    }: {
      readonly attachmentId: AttachmentId;
      readonly id: ItemId;
      readonly pinMode: boolean;
      readonly row?: true | undefined;
    }): void => {
      const attachment = attachmentIn(controller.item(id), attachmentId);

      if (attachment?.kind === "file") {
        void openAttachedFile(id, attachment);

        return;
      }

      void openPicture(
        row === true
          ? { attachmentId, id, kind: "attachment", row }
          : { attachmentId, id, kind: "attachment" },
        pinMode
      );
    },
    showAttachmentFile: ({
      attachmentId,
      id,
    }: {
      readonly attachmentId: AttachmentId;
      readonly id: ItemId;
    }): void => {
      void contained(
        async () => {
          const origin = attachmentIn(
            controller.item(id),
            attachmentId
          )?.origin;

          if (origin === undefined) {
            return;
          }

          await showFile(origin, {
            foundAt,
            notify: (message) => {
              notify(message, "failed");
            },
            openFolder: async (folder) => await shell.openPath(folder),
            reveal: (file) => {
              shell.showItemInFolder(file);
            },
          });
        },
        () => {
          notify("Couldn’t show this file in its folder", "failed");
        }
      );
    },
    addFilesTo: async ({
      id,
      paths,
    }: {
      readonly id: ItemId;
      readonly paths: readonly string[];
    }): Promise<AttachResult> => await shotDrop.onItem(id, paths),
    pasteImageTo: async ({
      bytes,
      id,
    }: {
      readonly bytes: Uint8Array | null;
      readonly id: ItemId;
    }): Promise<AttachResult> =>
      await attachedOnDisk(await attachments.pasteImageTo(id, bytes)),
    pickFilesFor: (id: ItemId): void => {
      void (async () => {
        const picked = await dialog.showOpenDialog(shelf.dialogParent, {
          properties: ["openFile", "multiSelections"],
          title: "Attach Files",
        });

        if (!picked.canceled && picked.filePaths.length > 0) {
          await noticeAttached(
            id,
            await attachments.attachFilesTo(id, picked.filePaths)
          );
        }
      })();
    },
    startAttachmentDrag: ({
      attachmentId,
      id,
    }: {
      readonly attachmentId: AttachmentId;
      readonly id: ItemId;
    }): void => {
      void dragAttachmentOut(id, attachmentId);
    },
  };

  const openItemLink = ({
    id,
    url,
  }: {
    readonly id: ItemId;
    readonly url?: string;
  }): void => {
    void contained(
      async () => {
        await openSource(id, url);
      },
      () => {
        notify("Couldn’t open where this item came from", "failed");
      }
    );
  };

  const reopenItemWindows = ({
    id,
    windowId,
  }: {
    readonly id: ItemId;
    readonly windowId?: WindowRef["id"];
  }): void => {
    const windows = controller.item(id)?.windows ?? [];

    for (const window of windows) {
      if (windowId === undefined || window.id === windowId) {
        reopenWindow(window);
      }
    }
  };

  const runNativeEdit = (
    contents: WebContents,
    action: "copy" | "undo" | "redo" | "selectAll"
  ): void => {
    if (action === "copy") {
      gate.copySelection(contents);
    } else if (action === "selectAll") {
      contents.selectAll();
    } else if (action === "redo") {
      contents.redo();
    } else {
      contents.undo();
    }
  };

  const archiveServer = serveContract(
    archiveContract,
    {
      apply: (op) => {
        // Only the emptied items' staged copies go: a file copied from the shelf may still be on the clipboard.
        const emptied =
          op.type === "emptyArchive"
            ? archivedItems(controller.view().doc).map((item) => item.id)
            : [];

        controller.apply(op);

        if (op.type === "remove") {
          clearCopies(op.id);
        }

        for (const id of emptied) {
          clearCopies(id);
        }
      },
      close: () => {
        archiveWindow.close();
      },
      copy: copies.copy,
      getView: archiveView,
      menuOpen: (open) => {
        menus.set(archiveWindow.webContents, open);
      },
      nativeEdit: (action) => {
        runNativeEdit(archiveWindow.webContents, action);
      },
      openLink: openItemLink,
      reopenWindow: reopenItemWindows,
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => archiveWindow.webContents,
    }
  );

  const openArchive = (query?: string): void => {
    if (query !== undefined) {
      archiveQuerySeq += 1;
      archiveQuery = { query, seq: archiveQuerySeq };
      archiveServer.emit("view", archiveView());
    }

    archiveWindow.open();
  };

  const shelfServer = serveContract(
    shelfContract,
    {
      ...attachmentHandlers,
      addFiles: shotDrop.onShelf,
      apply: (op) => {
        controller.apply(op.type === "compose" ? shelfHere.typed(op) : op);

        if (op.type === "toggleDone" && controller.item(op.id)?.done === true) {
          tutorial.complete(SHELF_TASK_IDS.checkOrCopy);
        }

        if (op.type === "remove") {
          clearCopies(op.id);
        }
      },
      attachFiles: () => {
        void pickFiles();
      },
      copy: copies.copy,
      copyDetails: copies.copyDetails,
      copyList: copies.copyList,
      copySource: copies.copySource,
      copyWithLink: copies.copyWithLink,
      // An item deleted since the shelf asked links nothing: the picker would offer a new link instead.
      linkWindows: (id) => {
        if (controller.item(id) !== undefined) {
          openPicker(id);
        }
      },
      newWindowLink: () => {
        openPicker(null);
      },
      reopenWindow: reopenItemWindows,
      dismissProblem: () => {
        controller.setStatus({ problem: null });
      },
      retrySave: async () => await withinWait(controller.flush(), setTimer),
      answerQuit: quitHold.answer,
      discardChanges: (id) => {
        controller.discard(id);
      },
      drafts: pageSettle.setDrafts,
      settled: pageSettle.answered,
      getTutorial: () => tutorial.view(HOME_PAGE),
      getView: () => pageView(),
      gettingStarted: () => {
        tutorial.showChecklist();
      },
      hide: () => {
        shelf.hide();
      },
      menuOpen: (open) => {
        menus.set(shelf.webContents, open);
      },
      noticeShown: ({ message, tone }) => {
        e2eLog("noticeShown", { text: message, tone, via: "shelf" });
      },
      getShortcuts: shortcutsView,
      recordingShortcut: (on) => {
        globalKeys.pause(on);

        if (!on) {
          // The keys are tried again: the sheet and the tray learn which ones work.
          shortcutsChanged();
        }

        e2eLog("recordingShortcut", { on });
      },
      setShortcut: async ({ binding, id }) =>
        await saveShortcuts(
          changeShortcut(settings.current().shortcuts, id, binding, isMac)
        ),
      resetShortcut: async (id) =>
        await saveShortcuts(
          resetShortcut(settings.current().shortcuts, id, isMac)
        ),
      nativeEdit: (action) => {
        runNativeEdit(shelf.webContents, action);
      },
      newDrawing,
      openHelp,
      setUpDoubleShift: () => {
        // oxlint-disable-next-line no-use-before-define -- the onboarding is made once the quit path it reopens through exists.
        onboarding.open("accessibility");
      },
      openLink: openItemLink,
      openArchive: (query) => {
        openArchive(query);
      },
      openSettings: () => {
        settingsWindow.open();
      },
      takeScreenshot: shootIntoShelf,
      saveScreenshot: () => {
        void takeScreenshot();
      },
      discardAttachments: (ids) => {
        shelfShots.drop(ids);
      },
      submitNote: async ({
        attachments: waiting,
        description,
        due,
        here,
        keepBullets,
        reveal,
        section,
        steps,
        text,
      }): Promise<NoteResult> => {
        if (isFeedbackPick(section)) {
          if (waiting.length > 0) {
            return { message: PICTURES_NOT_FEEDBACK, ok: false };
          }

          const problem = await saveFeedback(text);

          return problem === null
            ? { feedback: true, ok: true }
            : { message: problem, ok: false };
        }

        const shots = shelfShots.take(waiting);

        const sectionId = noteSectionId(section);

        const id = await saveComposed({
          context: shelfHere.contextFor(here),
          details: { description, due, keepBullets, steps },
          sectionId,
          shots,
          text,
        });

        if (id === null) {
          return { message: "Nothing to add.", ok: false };
        }

        // Elsewhere, the shelf stays where it is and its notice offers to show the note.
        if (reveal) {
          controller.focus(id);
        }

        return {
          itemId: id,
          ok: true,
          sectionId,
          sectionName: sectionNameFor(sectionId),
        };
      },

      pasteImage: (bytes) => {
        void pasteImage(bytes);
      },
      setFloatOnTop,
      snapBack,
      showMeAround: () => {
        tutorial.showMeAround();
      },
      whatsNew: () => {
        tutorial.showWhatsNew();
      },
      openChangelog: () => {
        changelogWindow.open();
      },
      sendFeedback: () => {
        sendFeedback();
      },
      tutorial: (action) => {
        tutorial.act(HOME_PAGE, action);
      },
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => shelf.webContents,
    }
  );

  drawing.onView((view) => {
    drawingServer.emit("view", view);
  });
  askDrawingToSave = () => {
    drawingServer.emit("saveForQuit", null);
  };

  drawing.onCloseRequest(() => {
    drawingServer.emit("confirmClose", drawingSaves.kept());
  });

  drawing.onHidden(drawingSaves.hidden);

  /** The card is done with its screenshot because the user went on from it in another window: it goes without taking the keyboard back. */
  const leaveShot = (seq: number): boolean => {
    const current = shotSaves.current(seq);

    if (current === null) {
      return false;
    }

    shotSaves.done(current, { returnFocus: false });

    return true;
  };

  /** The card and its screenshot go, by a menu choice made while the card has the keyboard. */
  const closeShot = (returnFocus: boolean): void => {
    const current = shotSaves.shot();

    if (current === null) {
      screenshotCard.hide({ returnFocus });
    } else {
      shotSaves.done(current, { returnFocus });
    }
  };

  const screenshotServer = serveContract(
    screenshotContract,
    {
      addToItem: ({ id: named, seq }) => {
        void (async () => {
          const id = await shotSaves.addToItem(seq, named);

          if (id !== null) {
            shotLanded("item", id);
          }
        })();
      },
      addToShelf: ({ keepSource, note, section, seq }) => {
        void (async () => {
          const placed = await shotSaves.addToShelf(seq, {
            context: await shotContext(seq, keepSource),
            note,
            sectionId: noteSectionId(section),
          });

          if (placed !== null) {
            shotLanded("shelf", placed.item);
          }
        })();
      },
      annotate: ({ keepSource, note, section, seq }) => {
        void (async () => {
          const placed = await shotSaves.addToShelf(seq, {
            context: await shotContext(seq, keepSource),
            note,
            sectionId: noteSectionId(section),
          });

          // Not saved: the card says why and offers Retry.
          if (placed === null) {
            return;
          }

          const { item: id } = placed;

          // An open drawing keeps its marks; the screenshot is only saved then.
          if (drawing.isVisible()) {
            shotAdded("shelf", id);

            return;
          }

          controller.focus(id, { keepDetails: true });

          // Unsaved marks that took the window meanwhile keep it; the screenshot is only saved then.
          if (
            !(await openPicture({
              attachmentId: placed.attachment,
              id,
              kind: "attachment",
              row: true,
              screenshot: true,
            })) &&
            controller.item(id) !== undefined
          ) {
            shotAdded("shelf", id);
          }
        })();
      },
      attachFiles: (seq) => {
        if (leaveShot(seq)) {
          void pickFiles();
        }
      },
      copy: (seq) => {
        const current = shotSaves.current(seq);

        if (current === null) {
          return;
        }

        void (async () => {
          const copied = await copies.copyScreenshot(current.png);

          if (!copied.ok) {
            // The card stays, so the screenshot isn't lost. A copy a newer one took the place of says nothing.
            if (!("superseded" in copied)) {
              notify(copied.message, "failed");
            }

            return;
          }

          shotSaves.done(current);
          notify("Copied screenshot");
        })();
      },
      dismiss: (seq) => {
        const current = shotSaves.current(seq);

        if (current !== null) {
          shotSaves.done(current);
        }
      },
      draft: ({ keepSource, note, section, seq }) => {
        const sectionId = pickedSectionId(section);

        if (shotSource?.seq === seq) {
          shotSource.draft = { keepSource, note, sectionId };
        }

        shotSaves.draft(seq, {
          context: shotContextNow(seq, keepSource),
          note,
          sectionId,
        });
      },
      getTutorial: () => tutorial.view("screenshot"),
      getView: () => screenshotCard.view(),
      hold: (seq) => {
        if (shotSaves.current(seq) !== null) {
          screenshotCard.hold();
        }
      },
      hover: screenshotCard.hover,
      menuOpen: (open) => {
        menus.set(screenshotCard.webContents, open);
      },
      newDrawing: (seq) => {
        if (leaveShot(seq)) {
          newDrawing();
        }
      },
      newWindowLink: (seq) => {
        if (leaveShot(seq)) {
          openPicker(null);
        }
      },
      openShelf: (seq) => {
        if (leaveShot(seq)) {
          void showShelf();
        }
      },
      tutorial: (action) => {
        tutorial.act("screenshot", action);
      },
      saveToDownloads: (seq) => {
        const current = shotSaves.current(seq);

        if (current === null) {
          return;
        }

        shotSaves.done(current);
        void (async () => {
          try {
            await writeFile(
              await freePath(
                app.getPath("downloads"),
                screenshotFileName(new Date())
              ),
              current.png
            );
            notify("Saved to Downloads");
          } catch (error) {
            controller.setStatus({
              problem: `The screenshot couldn’t be saved: ${errorMessage(error)}`,
            });
          }
        })();
      },
      startDrag: ({ keepSource, note, section, seq }) => {
        // A copy of the drag's own: dropped back on the shelf, it goes the card's way, with the composer's caption.
        const drag = shotDrop.drag(seq, {
          context: shotContextNow(seq, keepSource),
          note,
          sectionId: pickedSectionId(section),
        });

        if (drag === null) {
          return;
        }

        screenshotCard.webContents.startDrag({
          file: drag.file,
          icon: drag.shot.image.resize({ width: 128 }),
        });
      },
      captioned: (on) => {
        screenshotCard.captioned(on);
      },
      typing: (active) => {
        screenshotCard.typing(active);
      },
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => screenshotCard.webContents,
    }
  );

  screenshotCard.onView((view) => {
    screenshotServer.emit("view", view);
  });

  /**
   * The saved notice for a selection Quick Capture kept, once the disk holds
   * it; it says why not when the disk doesn't hold it.
   */
  const noticeCaptured = (id: ItemId, title: string): void => {
    void (async () => {
      const written = await withinWait(
        controller.persisted(controller.snapshot().rev),
        setTimer
      );

      if (!written.ok) {
        toast.send({
          title: written.message,
          tone: "failed",
          type: "notified",
        });

        return;
      }

      toast.send({ item: id, title, tone: "done", type: "notified" });
    })();
  };

  /** The shelf shows what was just added, or a notice names where it went. */
  const showAdded = (id: ItemId | null, sectionId: SectionId): void => {
    if (shelf.isVisible()) {
      if (id !== null) {
        controller.focus(id);
      }
    } else {
      noticeSaved(sectionId, id);
    }
  };

  /** The windows linked in Quick Capture, at the end of the new item's list. */
  const attachLinked = (
    id: ItemId | null,
    linked: readonly WindowRef[]
  ): void => {
    if (id !== null && linked.length > 0) {
      controller.apply({ id, type: "attachWindows", windows: [...linked] });
    }
  };

  /** Quick Capture's note without a kept selection: what was typed, with its source, windows and pictures. */
  const saveTypedCapture = async ({
    details,
    linked,
    section,
    source,
    text,
    waiting,
  }: {
    readonly details: CaptureDetails;
    readonly linked: readonly WindowRef[];
    readonly section: NoteSection | null;
    readonly source: ItemContext | null;
    readonly text: string;
    readonly waiting: readonly string[];
  }): Promise<CaptureSubmitResult> => {
    // Words are saved as typed: "# Name" is a note like any other. With none, a note with
    // windows or a source is named after them; with pictures it needs no words.
    const typed = text.trim();
    const note = captureText(typed, source, linked);

    if (note === "" && waiting.length === 0) {
      return { message: "", ok: false };
    }

    const shots = captureShots.take(waiting);

    if (note === "" && shots.length === 0) {
      return { message: "Those pictures are no longer here.", ok: false };
    }

    endCapture();
    captureWindow.hide({ returnFocus: true });

    const sectionId = noteSectionId(section);

    const id = await saveComposed({
      context: source,
      details,
      sectionId,
      shots,
      named: shots.length > 0 || typed !== "" ? "" : note,
      // Pictures alone keep no words: the entry reads as the picture.
      text: typed,
    });

    attachLinked(id, linked);
    showAdded(id, sectionId);

    return { ok: true };
  };

  /** "#feedback" in Quick Capture: the typed words, or else the selection, wait for Send Feedback…; nothing reaches the shelf. */
  const submitCaptureFeedback = async ({
    attachments: waiting = [],
    keepSelection,
    seq,
    text,
  }: {
    readonly attachments?: readonly string[];
    readonly keepSelection: boolean;
    readonly seq: number;
    readonly text: string;
  }): Promise<CaptureSubmitResult> => {
    if (pendingCapture?.seq !== seq) {
      return { message: "This capture is no longer active.", ok: false };
    }

    const selection = pendingCapture.selection?.text ?? "";
    const words = text.trim() === "" && keepSelection ? selection : text;

    if (waiting.length > 0) {
      return { message: PICTURES_NOT_FEEDBACK, ok: false };
    }

    const problem = await saveFeedback(words);

    if (problem !== null) {
      return { message: problem, ok: false };
    }

    // A new capture may have opened while this one was saving; leave that one be.
    if (pendingCapture?.seq === seq) {
      endCapture();
      captureWindow.hide({ returnFocus: true });
    }

    return { ok: true };
  };

  const submitCapture = async ({
    attachments: waiting = [],
    description,
    due,
    keepBullets,
    keepSelection,
    keepSource = true,
    section,
    seq,
    steps,
    text,
    windows: keptIds,
  }: CaptureDetails & {
    readonly attachments?: readonly string[];
    readonly keepSelection: boolean;
    readonly keepSource?: boolean | undefined;
    readonly section: NoteSection | null;
    readonly seq: number;
    readonly text: string;
    readonly windows?: readonly CaptureWindowChoice[] | undefined;
  }): Promise<CaptureSubmitResult> => {
    if (pendingCapture?.seq !== seq) {
      return { message: "This capture is no longer active.", ok: false };
    }

    const linked = keptWindows(pendingCapture.windows, keptIds).map(
      ({ window }) => window
    );

    if (pendingCapture.selection !== null && keepSelection) {
      const { selection } = pendingCapture;
      const sectionId = noteSectionId(section);

      // The typed note is the description here; its checklist lines still become steps.
      const typed = noteSteps(
        text,
        { keepBullets, steps },
        { needsWords: false }
      );

      const id = controller.apply({
        // The chip's ✕ saves the selection without where it came from, also when it was removed before a screenshot.
        context: keepSource ? pendingCapture.source : null,
        description: mergeDescription(typed.text, description ?? ""),
        html: selection.html,
        sectionId,
        text: selection.text,
        type: "addText",
        via: "selection",
      });

      attachLinked(id, linked);

      // The explicit Description already went into the merged one.
      if (id !== null) {
        for (const op of detailOps(
          id,
          { due, steps },
          randomUUID,
          typed.steps
        )) {
          controller.apply(op);
        }
      }

      const shots = captureShots.take(waiting);

      endCapture();
      captureWindow.hide({ returnFocus: true });
      tutorial.complete(SHELF_TASK_IDS.doubleShift);

      // Pictures taken beside a selection are attached to its entry, in the order taken.
      const attached: Attachment[] = [];

      if (id !== null) {
        for (const shot of shots.slice(0, ATTACHMENTS_MAX)) {
          // oxlint-disable-next-line no-await-in-loop -- one write at a time, in the order taken.
          attached.push(await storeShot(shot));
        }

        if (attached.length > 0) {
          controller.apply({ attachments: attached, id, type: "attach" });
        }

        e2eLog("itemAdded", {
          attachments: attached.length,
          itemId: id,
          via: "selection",
        });
      }

      if (shelf.isVisible()) {
        if (id !== null) {
          controller.focus(id);
        }
      } else if (id !== null) {
        noticeCaptured(id, `Saved to ${sectionNameFor(sectionId)}`);
      }

      return { ok: true };
    }

    return await saveTypedCapture({
      details: { description, due, keepBullets, steps },
      linked,
      section,
      source: keepSource ? pendingCapture.source : null,
      text,
      waiting,
    });
  };

  /** Sends a menu choice to the shelf, showing it first, since it acts on the shelf's own state. */
  const commandShelf = async (command: ShelfCommand): Promise<void> => {
    if (!shelf.isFocused()) {
      await showShelf();
    }

    sendCommand?.(command);
  };

  const captureServer = serveContract(
    captureContract,
    {
      // Quick Capture stays open: what was typed, selected or detailed is not part of a dropped file. The card's own file goes the card's way, so a screenshot keeps one place.
      addFiles: shotDrop.onShelf,
      attachFiles: ({ draft, seq }) => {
        if (pendingCapture?.seq !== seq) {
          return;
        }

        const stashed = stashDraft(draft);

        pendingCapture = null;
        captureWindow.hide({ returnFocus: false });
        void (async () => {
          // A cancel goes straight back to the draft; added files leave it for the next open.
          if (!(await pickFiles()) && stashed && !captureWindow.isVisible()) {
            openCapture(null);
          }
        })();
      },
      dismiss: (seq) => {
        if (pendingCapture?.seq === seq) {
          endCapture();
          captureWindow.hide({ returnFocus: true });
        }
      },
      putAside: ({ draft, seq }) => {
        if (pendingCapture?.seq === seq) {
          stashDraft(draft);
          pendingCapture = null;
          captureWindow.hide({ returnFocus: true });
        }
      },
      fitHeight: captureWindow.fitHeight,
      getView: () => captureWindow.view(),
      menuOpen: (open) => {
        menus.set(captureWindow.webContents, open);
      },
      newDrawing: ({ draft, seq }) => {
        if (pendingCapture?.seq === seq) {
          stashDraft(draft);
          pendingCapture = null;
          captureWindow.hide({ returnFocus: false });
          newDrawing();
        }
      },
      // Link Window…: the picker opens over Quick Capture, which keeps its draft; the windows join this note.
      newWindowLink: ({ draft, seq }) => {
        if (pendingCapture?.seq === seq) {
          // Windows removed in the page free their places before more are picked.
          pendingCapture = {
            ...pendingCapture,
            windows: keptWindows(pendingCapture.windows, draft.windows),
          };
          openPicker(null, { frontId: pendingCapture.frontId, seq });
        }
      },
      openShelf: ({ draft, seq }) => {
        if (pendingCapture?.seq !== seq) {
          return;
        }

        // The shelf takes the words alone: with details, pictures, a section or a kept selection, Capture stays up beside it.
        if (
          (draft.details !== null && hasDetails(draft.details)) ||
          (draft.attachments ?? []).length > 0 ||
          (draft.section ?? null) !== null ||
          (draft.windows ?? []).length > 0 ||
          (draft.keepSelection && pendingCapture.selection !== null) ||
          // Words written beside a kept source stay with it: the shelf's note field would save them without.
          (draft.keepSource !== false &&
            pendingCapture.source !== null &&
            draft.text.trim() !== "")
        ) {
          void showShelf();

          return;
        }

        const { text } = draft;
        const hasDraft = text.trim() !== "";

        // The walkthrough swallows shelf commands: capture stays, keeping the draft.
        if (hasDraft && tutorial.walking()) {
          return;
        }

        // Capture hides only once the shelf has the draft; a failure leaves it open with the draft.
        void (async () => {
          try {
            await commandShelf(
              hasDraft ? { kind: "newNote", text } : { kind: "newNote" }
            );
          } catch (error) {
            logRejected("openShelf", String(error));

            return;
          }

          if (pendingCapture?.seq === seq) {
            endCapture();
            captureWindow.hide({ returnFocus: false });
          }
        })();
      },
      pasteImage: ({ bytes, seq }) => {
        if (pendingCapture?.seq !== seq) {
          return { message: "This capture is no longer active.", ok: false };
        }

        const image = nativeImage.createFromBuffer(Buffer.from(bytes));

        if (image.isEmpty()) {
          return {
            message: "The pasted data is not an image Inset can read.",
            ok: false,
          };
        }

        // It waits beside the note, and is saved with it.
        const pasted = pendingShot(image, "paste");

        captureShots.add(pasted);

        return { attachment: pasted.attachment, ok: true };
      },
      setHasDraft: captureWindow.setHasDraft,
      stashDraft: ({ draft, request, seq }) => {
        // Only the answer to the ask now waiting counts.
        if (pendingCapture?.seq === seq && request === draftRequest) {
          draftReply?.({ draft });
        }
      },
      // `draft` is kept aside while the selection tool runs, and comes back with the picture beside it.
      takeScreenshot: async ({ draft, seq }) => {
        if (pendingCapture?.seq !== seq) {
          return { message: "This capture is no longer active.", ok: false };
        }

        if (screenshotInFlight) {
          return { message: "", ok: false };
        }

        // Before the draft is put aside: a refusal leaves nothing stashed behind.
        const refused = refuseWithoutScreenAccess();

        if (refused !== null) {
          return refused;
        }

        return await shootIntoCapture(draft);
      },
      submit: async (submission) =>
        isFeedbackPick(submission.section)
          ? await submitCaptureFeedback(submission)
          : await submitCapture(submission),
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => captureWindow.webContents,
    }
  );

  sendCaptureCommand = (command) => {
    captureServer.emit("command", command);
  };

  captureWindow.onView((view) => {
    captureServer.emit("view", view);

    if (view === null) {
      pendingCapture = null;
    }
  });

  const toastServer = serveContract(
    toastContract,
    {
      getView: () => toast.view(),
      hover: (on) => {
        toast.send({ on, type: "hover" });
      },
      open: (seq) => {
        toast.send({ seq, type: "opened" });
      },
      dismiss: (seq) => {
        toast.send({ seq, type: "dismissed" });
      },
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => toast.webContents,
    }
  );

  sendCommand = (command) => {
    // The walkthrough covers the shelf: menu keys (macOS accelerators, and answerMenuKeys on Windows, both
    // before the page sees the key) and the tray act on nothing behind it.
    if (tutorial.walking()) {
      return;
    }

    shelfServer.emit("command", command);
  };

  // The tutorial in every window it hints in: each sees its own part.
  const tutorialPages = new Map([
    [
      "drawing",
      {
        emit: () => {
          drawingServer.emit("tutorial", tutorial.view("drawing"));
        },
        visible: () => drawing.isVisible(),
        webContents: drawing.webContents,
      },
    ],
    [
      "picker",
      {
        emit: () => {
          pickerServer.emit("tutorial", tutorial.view("picker"));
        },
        visible: () => picker.isVisible(),
        webContents: picker.webContents,
      },
    ],
    [
      "screenshot",
      {
        emit: () => {
          screenshotServer.emit("tutorial", tutorial.view("screenshot"));
        },
        visible: () => screenshotCard.isVisible(),
        webContents: screenshotCard.webContents,
      },
    ],
    [
      HOME_PAGE,
      {
        emit: () => {
          shelfServer.emit("tutorial", tutorial.view(HOME_PAGE));
        },
        visible: () => shelf.isVisible(),
        webContents: shelf.webContents,
      },
    ],
  ]);

  pageVisible = (page) => tutorialPages.get(page)?.visible() === true;

  emitTutorial = () => {
    for (const page of tutorialPages.values()) {
      page.emit();
    }
  };

  holdScreenshotCard = () => {
    screenshotCard.hold();
  };

  // A hidden window lets go of the bubble it held, so it never blocks the others.
  for (const [page, { webContents: contents }] of tutorialPages) {
    BrowserWindow.fromWebContents(contents)?.on("hide", () => {
      tutorial.pageClosed(page);
    });
  }

  askPageToSettle = (seq) => {
    shelfServer.emit("settle", seq);
  };

  emitShelfView = () => {
    shelfServer.emit("view", pageView());
  };

  emitCheckedOff = (ids) => {
    shelfServer.emit("checkedOff", ids);
  };

  notify = (message, given, show) => {
    const tone = given ?? "done";
    const via = shelf.isVisible() ? "shelf" : "toast";

    e2eLog("noticeSent", { text: message, tone, via });

    if (via === "shelf") {
      shelfServer.emit(
        "notice",
        show === undefined ? { message, tone } : { message, show, tone }
      );
    } else {
      toast.send({ title: message, tone, type: "notified" });
    }
  };

  const restartToUpdate = (): void => {
    if (updater.state().kind === "ready") {
      quitHold.request(() => {
        // A rejected update leaves the app running: the quit guard lets go of the drawing,
        // and the next Restart or quit runs the save checks again.
        updater.restart(quitHold.resume);
      });
    }
  };

  // What the menu shows; a note being typed changes the document but not this.
  let builtMenu = "";

  const refreshAppMenu = (): void => {
    const { doc, status } = controller.view();

    const shown = JSON.stringify([
      doc.sections,
      doc.activeSectionId,
      doc.items.some(
        (item) =>
          !isArchived(item) &&
          item.done &&
          item.sectionId === doc.activeSectionId
      ),
      status.floatOnTop,
      status.heldInPlace,
      status.feedbackCount,
      updater.state(),
      currentShortcuts(),
      archiveWindow.isFocused(),
    ]);

    if (shown === builtMenu) {
      return;
    }

    builtMenu = shown;

    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        heldMenuTemplate(
          {
            archiveFocused: archiveWindow.isFocused(),
            doc,
            feedbackCount: status.feedbackCount,
            floatOnTop: status.floatOnTop,
            heldInPlace: status.heldInPlace,
            keys: currentShortcuts(),
            update: updater.state(),
            setUpPermissions: isMac,
          },
          {
            checkForUpdates: updater.check,
            downloadUpdate: updater.download,
            clearDone: () => {
              void commandShelf({ kind: "clearDone" });
            },
            item: (action) => {
              // The Archive has no copy variants; the shelf would show itself and copy something else.
              const archiveCopy =
                archiveWindow.isFocused() &&
                (action === "copyDetails" ||
                  action === "copyWithLink" ||
                  action === "copyList");

              if (!archiveCopy) {
                void commandShelf({ action, kind: "item" });
              }
            },
            closeWindow: () => {
              if (captureWindow.isFocused()) {
                endCapture();
                captureWindow.hide({ returnFocus: true });
              } else if (screenshotCard.isFocused()) {
                closeShot(true);
              } else if (drawing.isFocused()) {
                drawing.requestClose();
              } else if (onboardingWindow.isFocused()) {
                onboarding.close();
              } else if (picker.isFocused()) {
                picker.close();
              } else if (archiveWindow.isFocused()) {
                archiveWindow.close();
              } else if (changelogWindow.isFocused()) {
                changelogWindow.close();
              } else if (settingsWindow.isFocused()) {
                settingsWindow.close();
              } else {
                shelf.hide();
              }
            },
            copy: () => {
              // Try it: the ⌘C that Double Shift sends copies the onboarding's sample text.
              if (onboardingWindow.isFocused()) {
                onboardingWindow.webContents.copy();
              } else if (captureWindow.isFocused()) {
                captureWindow.webContents.copy();
              } else if (screenshotCard.isFocused()) {
                screenshotCard.webContents.copy();
              } else if (archiveWindow.isFocused()) {
                archiveServer.emit("command", { kind: "copy" });
              } else {
                sendCommand?.({ kind: "copy" });
              }
            },
            // The shelf knows what is picked: the picked items, else the section's open ones. The Archive copies no lists.
            copyAsList: () => {
              if (!archiveWindow.isFocused()) {
                void commandShelf({ action: "copyList", kind: "item" });
              }
            },
            find: () => {
              if (archiveWindow.isFocused()) {
                archiveServer.emit("command", { kind: "find" });
              } else {
                void commandShelf({ kind: "find" });
              }
            },
            commandPalette: () => {
              void commandShelf({ kind: "palette" });
            },
            selectAll: () => {
              if (shelf.isFocused()) {
                sendCommand?.({ kind: "selectAll" });
              } else {
                // Settings, the Archive and the drawing's text field keep their own Select All.
                BrowserWindow.getFocusedWindow()?.webContents.selectAll();
              }
            },
            newDrawing: () => {
              if (captureWindow.isFocused()) {
                sendCaptureCommand?.({ kind: "newDrawing" });
              } else {
                newDrawing();
              }
            },
            newNote: () => {
              // Quick Capture already is a new note.
              if (!captureWindow.isFocused()) {
                void commandShelf({ kind: "newNote" });
              }
            },
            field: (field) => {
              // The drawing window has no fields: its ⌘D duplicates the selection, as in Excalidraw.
              if (drawing.isFocused()) {
                // Only ⌘D duplicates: Description's own keys, once moved, do nothing here.
                if (
                  field === "description" &&
                  currentShortcuts().description ===
                    SHORTCUTS.description.default
                ) {
                  drawingServer.emit("edit", "duplicate");
                }
              } else if (captureWindow.isFocused()) {
                // Quick Capture holds the note: its page adds the field, instead of the shelf popping over it.
                sendCaptureCommand?.({ kind: field });
              } else {
                void commandShelf({ field, kind: "field" });
              }
            },
            newWindowLink: () => {
              if (captureWindow.isFocused()) {
                sendCaptureCommand?.({ kind: "newWindowLink" });
              } else {
                openPicker(null);
              }
            },
            takeScreenshot: () => {
              // A visible capture, focused or not, holds a note: its page supplies it.
              if (captureWindow.isVisible()) {
                // The page answers with its own takeScreenshot, carrying the note.
                sendCaptureCommand?.({ kind: "takeScreenshot" });
              } else if (shelf.isFocused()) {
                // The shelf knows whether its note field has focus: it answers with one of its own two.
                sendCommand?.({ kind: "takeScreenshot" });
              } else {
                void takeScreenshot();
              }
            },
            attachFiles: () => {
              if (captureWindow.isFocused()) {
                // The page answers with its own attachFiles(seq), which hides it.
                sendCaptureCommand?.({ kind: "attachFiles" });

                return;
              }

              if (screenshotCard.isFocused()) {
                closeShot(false);
              }

              void pickFiles();
            },
            showShortcuts: () => {
              void commandShelf({ kind: "shortcuts" });
            },
            newSection: () => {
              void commandShelf({ kind: "newSection" });
            },
            openHelp,
            sendFeedback: () => {
              sendFeedback();
            },
            selectSection: (id) => {
              controller.apply({ id, type: "selectSection" });
            },
            setFloatOnTop,
            snapBack,
            openArchive: () => {
              openArchive();
            },
            openSettings: settingsWindow.open,
            restartToUpdate,
            redo: () => {
              if (drawing.isFocused()) {
                drawingServer.emit("edit", "redo");
              } else if (shelf.isFocused()) {
                sendCommand?.({ kind: "redo" });
              } else {
                BrowserWindow.getFocusedWindow()?.webContents.redo();
              }
            },
            setUpPermissions: () => {
              onboarding.open();
            },
            gettingStarted: () => {
              tutorial.showChecklist();
              void showShelf();
            },
            showMeAround: () => {
              void (async () => {
                await showShelf();
                tutorial.showMeAround();
              })();
            },
            whatsNew: () => {
              tutorial.showWhatsNew();
              void showShelf();
            },
            changelog: () => {
              changelogWindow.open();
            },
            undo: () => {
              if (drawing.isFocused()) {
                drawingServer.emit("edit", "undo");
              } else if (captureWindow.isFocused()) {
                captureWindow.webContents.undo();
              } else if (screenshotCard.isFocused()) {
                screenshotCard.webContents.undo();
              } else if (archiveWindow.isFocused()) {
                archiveServer.emit("command", { kind: "undo" });
              } else {
                sendCommand?.({ kind: "undo" });
              }
            },
          },
          isMac
        )
      )
    );

    // Windows gives every window this menu; its shortcuts work with the bar hidden.
    if (!isMac) {
      for (const window of BrowserWindow.getAllWindows()) {
        window.setMenuBarVisibility(false);
      }
    }
  };

  const refreshFloatingViews = (): void => {
    const captureView = captureWindow.view();

    if (captureView !== null) {
      captureWindow.update({
        ...captureView,
        ...captureSections(),
        shortcuts: addMenuShortcuts(),
      });
    }

    const screenshotView = screenshotCard.view();

    if (screenshotView !== null) {
      screenshotCard.update({
        ...screenshotView,
        ...captureSections(),
        shortcuts: addMenuShortcuts(),
      });
    }
  };

  refreshAppMenu();
  // The menu follows the focused window: the Archive turns off the copies it can't make.
  app.on("browser-window-focus", refreshAppMenu);
  app.on("browser-window-blur", refreshAppMenu);
  shortcutsChanged = () => {
    emitTutorial();
    refreshAppMenu();
    refreshTray();
    refreshFloatingViews();
    shelfServer.emit("shortcuts", shortcutsView());
  };

  updater.subscribe((next, previous) => {
    refreshTray();
    refreshAppMenu();

    const quiet = automaticCheck.active();
    const offered = automaticCheck.observe(next);

    if (next.kind === "downloading" && previous.kind === "available") {
      const keep = channelToKeep(
        settings.current(),
        app.getVersion(),
        next.version
      );

      if (keep !== null) {
        void (async () => {
          try {
            await settings.update({ updateChannel: keep });
          } catch (error) {
            console.warn(`Update channel not saved: ${errorMessage(error)}`);
          }
        })();
      }
    }

    // An update the prompt offers needs no notice as well.
    const notice =
      quiet || offered !== null ? null : updateNotice(previous, next);

    if (notice !== null) {
      notify(notice);
    }

    // A refresh found the latest release while the shelf stayed closed.
    if (previous.kind === "available" && next.kind === "available") {
      heldOffer.hold(next.version);
    }

    if (offered?.timing === "now") {
      void offerUpdate(offered.version);
    } else if (offered !== null) {
      heldOffer.hold(offered.version);
    }

    // The user chose to update: once the download is ready, restart into it.
    // A Quit the user already chose keeps its own outcome: the update then waits for Restart.
    const restartInto = installAfterDownload;

    installAfterDownload = restartChoice(installAfterDownload, next);

    if (
      restartInto !== null &&
      next.kind === "ready" &&
      !quitHold.pending() &&
      !quitHold.exiting()
    ) {
      restartToUpdate();
    }

    updateRestChanged();
  });
  controller.subscribe(() => {
    shelfServer.emit("view", pageView());
    shotSaves.retarget();
    refreshFloatingViews();
    archiveServer.emit("view", archiveView());
    refreshTray();
    refreshAppMenu();
  });
  // A click on the Dock icon brings the shelf back.
  app.on("activate", () => {
    if (!shelf.isVisible()) {
      void showShelf();
    }
  });
  // So does opening the app again from Start or a shortcut while it runs.
  app.on("second-instance", () => {
    void showShelf();
  });
  toast.onView((view) => {
    toastServer.emit("view", view);
  });
  shelf.onShown((bounds) => {
    shelfServer.emit("shown", null);
    toast.send({ type: "shelfShown" });
    e2eLog("shelfShown", {
      bounds,
      workArea: screen.getDisplayMatching(bounds).workArea,
    });
    refreshTray();
  });
  shelf.onHidden(() => {
    // An opening that closed before a refresh finished no longer counts: the offer waits for the next.
    openedDuringRefresh = false;
    e2eLog("shelfHidden");
    refreshTray();
  });

  // How the shelf last lost the keyboard: the click on the notification-area icon takes it before it arrives.
  let shelfLeft: ShelfLeft | null = null;

  shelf.onBlur(() => {
    shelfHere.left();

    const at = performance.now();

    // The shell has it until a window of the user's is seen with it: the press on the icon is the focus going to the taskbar.
    shelfLeft = { at, toShell: true };
    void followFocus({
      at,
      away: () => shelfLeft?.at === at && !shelf.isFocused(),
      leftOther: () => {
        shelfLeft = { at, toShell: false };
      },
      now: () => performance.now(),
      probe: frontKind,
      wait: delay,
    });
  });

  /** A left click on the Windows icon: shows the shelf, brings it forward, or hides it when it was in front. */
  const clickIcon = (): void => {
    const action = iconClick({
      focused: shelf.isFocused(),
      left: shelfLeft,
      now: performance.now(),
      visible: shelf.isVisible(),
    });

    e2eLog("trayClicked", { kind: action });

    switch (action) {
      case "hide": {
        shelf.hide();
        break;
      }

      case "focus": {
        shelf.focus();
        break;
      }

      case "show": {
        void showShelf({ dock: isMac });
        break;
      }

      default: {
        break;
      }
    }
  };

  const run = (action: TrayAction): void => {
    switch (action) {
      // The tray's menu takes the keyboard while it is open, so the shelf is never in front then: Hide goes by what is on screen.
      case "toggleShelf": {
        if (shelf.isVisible()) {
          shelf.hide();
        } else {
          void showShelf({ dock: isMac });
        }

        break;
      }

      case "setUpPermissions": {
        onboarding.open();
        break;
      }

      case "gettingStarted": {
        tutorial.showChecklist();
        void showShelf({ dock: isMac });
        break;
      }

      case "showMeAround": {
        void (async () => {
          await showShelf({ dock: isMac });
          tutorial.showMeAround();
        })();

        break;
      }

      case "whatsNew": {
        tutorial.showWhatsNew();
        void showShelf({ dock: isMac });
        break;
      }

      case "changelog": {
        changelogWindow.open();
        break;
      }

      case "sendFeedback": {
        sendFeedback();
        break;
      }

      case "openArchive": {
        openArchive();
        break;
      }

      case "openSettings": {
        settingsWindow.open();
        break;
      }

      case "showShortcuts": {
        void commandShelf({ kind: "shortcuts" });
        break;
      }

      case "checkForUpdates": {
        updater.check();
        break;
      }

      case "downloadUpdate": {
        updater.download();
        break;
      }

      case "restartToUpdate": {
        restartToUpdate();
        break;
      }

      default: {
        break;
      }
    }
  };

  /**
   * Shows the app's icon in the Dock, the menu bar or both. Without the Dock
   * icon the app is an accessory, so it has no menu bar of its own either.
   * Elsewhere the tray is the only icon, so it always stays.
   */
  const placeIcon = (place: IconPlace): void => {
    const wantsTray = !isMac || place !== "dock";

    if (wantsTray && tray === null) {
      tray = createTray({
        iconPath: trayIconPath,
        model: () => ({
          mac: isMac,
          setUpPermissions: isMac,
          shelfVisible: shelf.isVisible(),
          keys: {
            openArchive: currentShortcuts().openArchive,
            settings: currentShortcuts().settings,
            shortcuts: currentShortcuts().shortcuts,
            toggleShelf: globalKeys.unavailable().includes("toggleShelf")
              ? null
              : currentShortcuts().toggleShelf,
          },
          feedbackCount: controller.view().status.feedbackCount,
          update: updater.state(),
          version: app.getVersion(),
        }),
        click: clickIcon,
        run,
      });
    } else if (!wantsTray && tray !== null) {
      tray.destroy();
      tray = null;
    }

    if (isMac) {
      app.setActivationPolicy(place === "menuBar" ? "accessory" : "regular");
    }
  };

  placeIcon(settings.current().iconIn);

  const settingsView = (): SettingsView => ({
    channelCanChange: channelCanChange(updater.state(), {
      quitting: quitHold.pending() || quitHold.exiting(),
      refreshing: updater.refreshing(),
    }),
    openAtLogin: app.getLoginItemSettings().openAtLogin,
    permissions: {
      accessibility: permissions.granted("accessibility"),
      screen: permissions.granted("screen"),
    },
    settings: settings.current(),
    tips: tutorial.tips(),
    version: app.getVersion(),
  });

  const settingsServer = serveContract(
    settingsContract,
    {
      close: settingsWindow.close,
      fitHeight: settingsWindow.fitHeight,
      getView: settingsView,
      openPane: (pane) => {
        // System Settings' panes exist on macOS only; the page shows no buttons elsewhere.
        if (isMac) {
          shell.openExternal(PRIVACY_PANE_URLS[pane]).catch(ignore);
        }
      },
      resetTutorial: () => {
        tutorial.reset();
        settingsServer.emit("view", settingsView());
        notify("Tutorial reset");
      },
      openPrivacyPolicy: () => {
        void shell.openExternal(PRIVACY_URL);
      },
      showDataFolder: () => {
        // The folder itself, never a file in it: opening a file would hand it to another app.
        shell.openPath(dataDir).catch(ignore);
      },
      setOpenAtLogin: (on) => {
        app.setLoginItemSettings({ openAtLogin: on });
        settingsServer.emit("view", settingsView());
      },
      setTips: (on) => {
        tutorial.setTips(on);
        settingsServer.emit("view", settingsView());
      },
      update: (change) => {
        const channelChanges =
          effectiveUpdateChannel(
            { ...settings.current(), ...change },
            app.getVersion()
          ) !== updateChannel();

        if (channelChanges) {
          // A check, download or restart under way belongs to the channel it started on.
          if (!settingsView().channelCanChange) {
            settingsServer.emit("view", settingsView());

            return;
          }

          // Before the save, so nothing the old channel found can be taken meanwhile.
          updater.reset();
          heldOffer.clear();
        }

        void updateSettings(change, {
          current: settings.current,
          follow: () => {
            if (settings.current().screenshotCards) {
              startScreenshots();
            } else {
              screenshots.stop();
              screenshotCard.hide();
            }

            recall.sync();
            // What an item offers to open follows chat lookups, in a shelf that is open too.
            emitShelfView();

            // The user just chose this channel, so look for its newest version now.
            if (channelChanges && updater.state().kind === "idle") {
              automaticCheck.begin("now", { quiet: false });
              updater.check();
            }
          },
          placeIcon,
          save: async (next) => {
            try {
              await settings.update(next);
            } catch (error) {
              console.warn(`Settings not saved: ${errorMessage(error)}`);
            }
          },
          showView: () => {
            settingsServer.emit("view", settingsView());
          },
          window: settingsWindow,
        });
      },
    },
    {
      appOrigin: appOrigin(),
      ipc: ipcMain,
      onRejected: logRejected,
      target: () => settingsWindow.webContents,
    }
  );

  // The update channel's select turns off and on with the updater and the quit guard.
  updateRestChanged = () => {
    settingsServer.emit("view", settingsView());
  };

  settingsFocused = () => {
    settingsServer.emit("view", settingsView());
  };

  await Promise.all([
    shelf.load(),
    archiveWindow.load(),
    changelogWindow.load(),
    toast.load(),
    captureWindow.load(),
    screenshotCard.load(),
    drawing.load(),
    settingsWindow.load(),
    picker.load(),
    onboardingWindow.load(),
    appTile.load(),
  ]);

  // The Quit items, the OS quitting the app, and the installer's quit after the update restart.
  app.on("before-quit", (event) => {
    event.preventDefault();

    if (quitHold.exiting()) {
      exitNow();
    } else {
      quitHold.request(exitNow);
    }
  });

  // Windows shutting down or signing out asks every window first.
  shelf.dialogParent.on("query-session-end", (event) => {
    if (
      (controller.unsaved() > 0 && !controller.view().status.readOnly) ||
      drawing.isDirty() ||
      pageSettle.drafts() > 0
    ) {
      event.preventDefault();
      quitHold.request(exitNow);
    }
  });

  // On macOS's first run the onboarding opens in place of the shelf.
  const onboardingShown = await onboarding.launch();

  startScreenshots();
  updater.start();

  // The packaged end-to-end build has no business reaching GitHub.
  if (e2eEnv("INSET_USER_DATA_DIR") === undefined) {
    automaticCheck.begin("now");
    updater.check();

    // Then every hour, quietly: an update it finds is offered the next time the shelf opens.
    // A check the updater is busy with skips the hour. An update still waiting for the shelf is
    // looked at again, so the next opening offers the latest release.
    setInterval(() => {
      if (checkStarts(updater.state())) {
        automaticCheck.begin("whenShelfOpens");
        updater.check();
      } else if (heldOffer.holds()) {
        // A refresh is a check: the update channel's select waits for it.
        updater.refresh(() => {
          updateRestChanged();

          if (openedDuringRefresh && shelf.isVisible()) {
            openedDuringRefresh = false;
            offerHeldUpdate();
          }
        });
        updateRestChanged();
      }
    }, UPDATE_CHECK_INTERVAL_MS);
  }

  e2eLog("launch");

  // Like any app's window, the shelf opens when the app starts.
  if (!onboardingShown) {
    await showShelf();
  }
};

const startOrExit = async (): Promise<void> => {
  try {
    await start();
  } catch (error) {
    dialog.showErrorBox(
      `${PRODUCT_NAME} couldn’t start`,
      `${errorMessage(error)}\n\nOpen ${PRODUCT_NAME} again.`
    );
    app.exit(1);
  }
};

// The instance lock is keyed by userData, so the path must be final before it is taken.
app.setPath(
  "userData",
  e2eEnv("INSET_USER_DATA_DIR") ??
    path.join(app.getPath("appData"), PRODUCT_NAME)
);

if (app.requestSingleInstanceLock()) {
  if (process.platform === "win32") {
    app.setAppUserModelId(APP_ID);
  }

  registerInsetScheme();
  app.on("window-all-closed", () => {
    // A tray utility keeps running without windows.
  });
  void startOrExit();
} else {
  app.exit(0);
}

import {
  ArchiveIcon,
  ArrowRight01Icon,
  Cancel01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@inset/ui/components/button";
import { cn } from "@inset/ui/lib/utils";
import { CODE_EDITORS } from "@shared/code-editors";
import type {
  CopyResult,
  DetailField,
  ItemAction,
  NoticeTone,
  NotSavedItem,
  ShelfCommand,
  ShelfStatus,
  ShelfView,
} from "@shared/contracts";
import { parseSearch } from "@shared/due";
import { cameAsPicture, openTarget } from "@shared/entry";
import type { ShortcutMap } from "@shared/keybindings";
import type { MenuChoice } from "@shared/menus";
import {
  countArchivedMatches,
  groupItems,
  idBatches,
  isArchived,
  UNDO_MAX,
} from "@shared/shelf";
import type {
  AttachmentId,
  ItemGroup,
  ItemId,
  SectionId,
  ShelfItem,
  ShelfOp,
  WindowRef,
} from "@shared/shelf";
import { keyText } from "@shared/shortcut";
import type { TutorialAction, TutorialView } from "@shared/tutorial";
import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import type { ComponentProps, PointerEvent, ReactNode } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { onMenusOpen } from "@/lib/menu-keys";
import { shelfBridge } from "@/shared/bridge";
import { isMac } from "@/shared/platform";
import { useExpiringState } from "@/shared/use-expiring-state";
import { useNow } from "@/shared/use-now";
import { usePushedView } from "@/shared/use-pushed-view";
import { coach } from "@/tutorial/anchors";
import { Checklist } from "@/tutorial/checklist";
import { HintLayer } from "@/tutorial/hint-layer";
import { Spotlight } from "@/tutorial/spotlight";
import { useTutorial } from "@/tutorial/use-tutorial";
import { WhatsNew } from "@/tutorial/whats-new";

import { noteFieldTakesKeyboard } from "./arrival";
import type { Arrival, KeyboardPlace } from "./arrival";
import {
  attachDropped,
  dropLook,
  dropRing,
  fullToast,
  pasteClipboardImage,
  useFileDrops,
} from "./attach-files";
import type { AttachmentHandlers } from "./attachment-strip";
import { Banners, NotSavedBanner } from "./banners";
import { CONTROLS } from "./card-click";
import { ChatLookups } from "./chat-lookups";
import { CommandPalette } from "./command-palette";
import { Composer } from "./composer";
import type { ComposerHandle } from "./composer";
import { ConfirmDialog } from "./confirm-dialog";
import type { ConfirmRequest } from "./confirm-dialog";
import { DetailsView } from "./details-view";
import type { DetailsUndo, Undone } from "./details-view";
import {
  sectionRows,
  shownRows,
  useCompletions,
  useDoneMoves,
} from "./done-row";
import type { ListBefore, SectionRows } from "./done-row";
import { leaveWords, liveEdits } from "./drafts";
import { EmptyShelf } from "./empty-shelf";
import { useFromHere } from "./from-here";
import { HomeFolder, ItemRow } from "./item-row";
import { keptItems } from "./kept-items";
import { KnownEditors } from "./known-editors";
import { lookAt } from "./made-items";
import { editorWithFocus, focusKeepingCaret } from "./markdown-field";
import { pressesOpener } from "./menu-opener";
import { PointerMenu, ShelfMenu } from "./menus";
import type { OpenMenu } from "./menus";
import type { PaletteChoice, PaletteContext } from "./palette";
import { PALETTE_CLOSED, paletteStep } from "./palette-state";
import type {
  MenuReturn,
  PaletteEvent,
  PaletteOrigin,
  PaletteState,
} from "./palette-state";
import { QuitPromptDialog } from "./quit-prompt";
import { useRowActions } from "./row-actions";
import { endRowWatch, focusRow, focusRowLater } from "./row-look";
import {
  DueSuggestions,
  NoMatches,
  SearchBar,
  withDueFilter,
} from "./search-bar";
import {
  DoneRow,
  SectionHeader,
  SectionNameField,
  useCollapsedSections,
} from "./section-header";
import {
  rangePick,
  selectionAfterRemoval,
  stepSelection,
  togglePick,
} from "./selection";
import { ShortcutSheet } from "./shortcut-sheet";
import { Excerpt, NOTICE_MS, UNDO_VISIBLE_MS, UndoLine } from "./toast-parts";
import { useAttachDrop } from "./use-attach-drop";
import { nextUndoSeq, useDetails } from "./use-details";
import { useItemDrag } from "./use-item-drag";
import { useSearchHighlight } from "./use-search-highlight";
import { inTextContext, isTextField, useShelfKeys } from "./use-shelf-keys";
import { useShortcuts } from "./use-shortcuts";
import { hasWordsToCopy } from "./words-to-copy";

const api = shelfBridge();

onMenusOpen((open) => {
  api.menuOpen(open);
});

const COPIED_MS = 1400;

// The last shelf the page took, so the next keeps the items that didn't change (kept-items.ts).
let held: ShelfView | null = null;

const keep = (view: ShelfView): ShelfView => {
  held = { ...view, doc: keptItems(held?.doc, view.doc) };

  return held;
};

const load = async (): Promise<ShelfView> => keep(await api.getView());

const subscribe = (listener: (view: ShelfView | null) => void) =>
  api.on("view", (view) => {
    listener(view === null ? null : keep(view));
  });

const apply = (op: ShelfOp): void => {
  api.apply(op);
};

/** The in-app tutorial (src/renderer/tutorial/), over the shelf's contract. */
const tutorialSource = {
  load: async () => await api.getTutorial(),
  subscribe: (listener: (view: TutorialView) => void) =>
    api.on("tutorial", listener),
};

const actTutorial = (action: TutorialAction): void => {
  api.tutorial(action);
};

const endWalk = (): void => {
  api.tutorial({ kind: "spotlightDone" });
};

/** A tutorial card, What's new or Getting started, is at the top of the list. */
const hasTutorialCard = (view: TutorialView): boolean =>
  view.checklist !== null || view.whatsNew !== null;

/** What's new, else Getting started, at the top of the list, out of the way of a search. */
const ShelfChecklist = ({
  hidden,
  view,
}: {
  readonly view: TutorialView;
  readonly hidden: boolean;
}) => {
  if (hidden) {
    return null;
  }

  if (view.whatsNew !== null) {
    return (
      <WhatsNew
        act={actTutorial}
        onAllReleases={() => {
          api.openChangelog();
        }}
        view={view.whatsNew}
      />
    );
  }

  return view.checklist === null ? null : (
    <Checklist act={actTutorial} view={view.checklist} />
  );
};

const reveal = (id: ItemId): void => {
  requestAnimationFrame(() => {
    document
      .querySelector(`[data-item-id="${id}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });
};

/** What the palette's actions depend on: the shelf, the user's keys, and the items in hand. */
const paletteContext = (
  view: ShelfView,
  keys: ShortcutMap,
  picked: readonly ShelfItem[],
  selected: ShelfItem | undefined,
  origin: PaletteOrigin,
  details: ShelfItem | undefined
): PaletteContext => ({
  chatLookups: view.chatLookups ?? false,
  composing: origin.composing,
  details: details ?? null,
  doc: view.doc,
  editors: view.editors ?? CODE_EDITORS,
  heldInPlace: view.status.heldInPlace,
  here: view.here?.ids ?? [],
  keys,
  mac: isMac,
  picked,
  selected: selected ?? null,
  windowMenu: isMac
    ? null
    : {
        feedbackCount: view.status.feedbackCount,
        floatOnTop: view.status.floatOnTop,
      },
});

/** The palette while it is open, on the items in hand; each opening mounts it anew. */
const ShelfPalette = ({
  details,
  keys,
  now,
  onChoose,
  onClose,
  palette,
  picked,
  selected,
  view,
}: {
  readonly details: ShelfItem | undefined;
  readonly keys: ShortcutMap;
  readonly now: Date;
  readonly onChoose: (choice: PaletteChoice) => void;
  readonly onClose: () => void;
  readonly palette: PaletteState;
  readonly picked: readonly ShelfItem[];
  readonly selected: ShelfItem | undefined;
  readonly view: ShelfView;
}) =>
  palette.origin === null ? null : (
    <CommandPalette
      context={paletteContext(
        view,
        keys,
        picked,
        selected,
        palette.origin,
        details
      )}
      home={view.home ?? null}
      key={palette.turn}
      now={now}
      onChoose={onChoose}
      onClose={onClose}
    />
  );

/** The menu choices main carries out alone: Settings, Snap Back Beside Window, and where there is no menu bar, Float on Top, Help and Send Feedback. */
type MainChoice = Extract<
  MenuChoice,
  {
    readonly kind:
      | "openSettings"
      | "setFloatOnTop"
      | "snapBack"
      | "openHelp"
      | "gettingStarted"
      | "showMeAround"
      | "whatsNew"
      | "changelog"
      | "sendFeedback";
  }
>;

const MAIN_CHOICES = new Set<MenuChoice["kind"]>([
  "changelog",
  "gettingStarted",
  "openHelp",
  "openSettings",
  "sendFeedback",
  "setFloatOnTop",
  "showMeAround",
  "snapBack",
  "whatsNew",
]);

const isMainChoice = (choice: MenuChoice): choice is MainChoice =>
  MAIN_CHOICES.has(choice.kind);

const chooseInMain = (choice: MainChoice): void => {
  switch (choice.kind) {
    case "openSettings": {
      api.openSettings();
      break;
    }

    case "setFloatOnTop": {
      api.setFloatOnTop(choice.on);
      break;
    }

    case "snapBack": {
      api.snapBack();
      break;
    }

    case "openHelp": {
      api.openHelp();
      break;
    }

    case "gettingStarted": {
      api.gettingStarted();
      break;
    }

    case "showMeAround": {
      api.showMeAround();
      break;
    }

    case "whatsNew": {
      api.whatsNew();
      break;
    }

    case "changelog": {
      api.openChangelog();
      break;
    }

    case "sendFeedback": {
      api.sendFeedback();
      break;
    }

    default: {
      break;
    }
  }
};

/** A text field, or a text selection anywhere, keeps the normal Copy and Undo. */
const ITEM_CHOICES = new Set<MenuChoice["kind"]>([
  "archive",
  "details",
  "copyDetails",
  "copy",
  "copyWithLink",
  "copySource",
  "open",
  "openSource",
  "setColor",
  "edit",
  "toggleDone",
  "remove",
  "moveTo",
]);

type ItemChoice = Extract<
  MenuChoice,
  {
    readonly kind:
      | "archive"
      | "details"
      | "copyDetails"
      | "copy"
      | "copyWithLink"
      | "copySource"
      | "open"
      | "openSource"
      | "setColor"
      | "edit"
      | "toggleDone"
      | "remove"
      | "moveTo";
  }
>;

const isItemChoice = (choice: MenuChoice): choice is ItemChoice =>
  ITEM_CHOICES.has(choice.kind);

/** The menu bar's edits, which a text field keeps for itself. */
const EDITS = new Set<ShelfCommand["kind"]>([
  "copy",
  "redo",
  "selectAll",
  "undo",
]);

/** The keyboard is in the colour field an item's menu holds (menus.tsx). */
const inMenuField = (): boolean => {
  const active = document.activeElement;

  return (
    active instanceof HTMLInputElement &&
    active.closest("[data-color-page]") !== null
  );
};

const wordsToCopy = (): boolean => {
  const active = document.activeElement;

  return hasWordsToCopy(
    active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
      ? active
      : null,
    window.getSelection()
  );
};

/** Takes the props of a menu trigger wrapped around it. */
const HeaderButton = ({
  icon,
  label,
  ...props
}: {
  readonly label: string;
  readonly icon: typeof Cancel01Icon;
} & ComponentProps<typeof Button>) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button aria-label={label} size="icon" variant="ghost" {...props}>
        <HugeiconsIcon icon={icon} />
      </Button>
    </TooltipTrigger>
    <TooltipContent side="bottom">{label}</TooltipContent>
  </Tooltip>
);

const noticeToast = (message: string): void => {
  toast.success(message, { duration: NOTICE_MS });
};

/** About a second of frames for a notice to render before the page stops looking. */
const NOTICE_RENDER_FRAMES = 60;

let noticeRows = 0;

/** A class of its own for the next notice's row, so that row and no other is found again. */
const nextNoticeRow = (): string => {
  noticeRows += 1;

  return `notice-row-${noticeRows}`;
};

/**
 * Tells main, for the trial log, once the notice's own row is on the page
 * and visible. A row still hidden, one leaving, or another toast with the
 * same words doesn't count, and a notice that never renders is never
 * reported, so the log tells it apart from one the page showed.
 */
const reportNoticeShown = (
  notice: { readonly message: string; readonly tone: NoticeTone },
  row: string,
  frames = NOTICE_RENDER_FRAMES
): void => {
  requestAnimationFrame(() => {
    const shown = document.querySelector(
      `.${row}[data-sonner-toast][data-mounted="true"][data-visible="true"]:not([data-removed="true"])`
    );

    if (shown !== null) {
      api.noticeShown(notice);
    } else if (frames > 1) {
      reportNoticeShown(notice, row, frames - 1);
    }
  });
};

/**
 * Hides the shelf. A control that held the keyboard (an item, the ×) lets
 * go of it first, so the shelf opens again with the caret in the note
 * field; a field being typed in keeps it.
 */
const hideShelf = (): void => {
  const active = document.activeElement;

  if (active instanceof HTMLElement && !isTextField(active)) {
    active.blur();
  }

  api.hide();
};

const deletedToast = (id: string): string => `deleted-${id}`;
const archivedToast = (id: string): string => `archived-${id}`;

let shelfUndoCounter = 0;

const nextShelfToastId = (prefix: string): string => {
  shelfUndoCounter += 1;

  return `${prefix}-${shelfUndoCounter}`;
};

/** An archive or deletion puts back its items; a check-off opens those it still holds (useCompletions). */
type ShelfUndo =
  | {
      readonly kind: "archive" | "delete";
      readonly ids: readonly ItemId[];
      readonly toastId: string;
    }
  | { readonly kind: "done"; readonly toastId: string };

type ShelfUndoEntry = ShelfUndo & {
  /** Where it falls among every Undo the shelf and details offer (nextUndoSeq). */
  readonly seq: number;
};

const ArchiveMatchesLink = ({
  count,
  onOpen,
}: {
  readonly count: number;
  readonly onOpen: () => void;
}) =>
  count === 0 ? null : (
    <div className="px-1 pt-2 pb-1">
      <button
        className="text-muted-foreground hover:text-foreground hover:bg-foreground/5 focus-visible:ring-ring/50 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors outline-none focus-visible:ring-3"
        onClick={onOpen}
        type="button"
      >
        <span className="flex items-center gap-1.5">
          <HugeiconsIcon icon={ArchiveIcon} size={14} />
          <span>
            {count === 1 ? "1 match in Archive" : `${count} matches in Archive`}
          </span>
        </span>
        <HugeiconsIcon icon={ArrowRight01Icon} size={14} />
      </button>
    </div>
  );

const archiveKeyAction = (
  detailsItem: ShelfItem | undefined,
  archiveOne: (id: ItemId) => void,
  fallback: (() => void) | null
): (() => void) | null =>
  detailsItem === undefined
    ? fallback
    : () => {
        archiveOne(detailsItem.id);
      };

/**
 * Ends a text edit still open in a row or in details, so a copy, export or
 * drag that follows takes the words the field shows: the editor saves on
 * blur, before the next message to main.
 */
const flushEdits = (): void => {
  liveEdits.flushAll();

  const active = document.activeElement;

  if (
    active instanceof HTMLElement &&
    active.isContentEditable &&
    active.closest("[data-item-id], [data-details-view]") !== null
  ) {
    active.blur();
  }
};

/** Retry in the banners and on a row; they go once the disk holds every change. True when it did. */
const retrySave = async (): Promise<boolean> => {
  const saved = await api.retrySave();

  if (!saved.ok) {
    toast.error(`Still not saved. ${saved.message}`, { duration: NOTICE_MS });
  }

  return saved.ok;
};

/** How long a refused copy's Retry stays on screen. */
const REFUSED_MS = 8000;

let refusedToast: string | number | undefined;

/**
 * Every copy the shelf asks for goes through here: an edit still open is
 * saved first, main copies only once the disk holds it (src/main/copy-gate.ts),
 * and a copy that couldn't be made says why and shows nothing as copied.
 * One refused because its changes aren't saved offers Retry, which saves;
 * then it can be copied again. One a newer copy took the place of shows
 * nothing at all: the newer copy says what the clipboard holds. A copy made
 * returns the items Mark as done when copied checked off; none made, null.
 */
const requestCopy = async (
  send: () => Promise<CopyResult>
): Promise<readonly ItemId[] | null> => {
  flushEdits();

  const outcome = await send();

  if (outcome.ok) {
    return "completed" in outcome ? outcome.completed : [];
  }

  if ("superseded" in outcome) {
    return null;
  }

  if (outcome.retrySave === true) {
    // A new refusal replaces the last one, so they never pile up and each shows as new.
    toast.dismiss(refusedToast);
    refusedToast = toast.error(outcome.message, {
      action: {
        label: "Retry",
        onClick: () => {
          void (async () => {
            if (await retrySave()) {
              noticeToast("Saved. You can copy it now.");
            }
          })();
        },
      },
      duration: REFUSED_MS,
    });
  } else {
    toast.error(outcome.message, { duration: NOTICE_MS });
  }

  return null;
};

/** Several items as one numbered list; returns those the copy checked off. */
const copyList = async (
  list: readonly ShelfItem[]
): Promise<readonly ItemId[]> => {
  if (list.length === 0) {
    return [];
  }

  const ids = list.map((item) => item.id);
  const completed = await requestCopy(async () => await api.copyList(ids));

  if (completed !== null) {
    noticeToast(
      list.length === 1
        ? "Copied as a list"
        : `Copied ${list.length} items as a list`
    );
  }

  return completed ?? [];
};

/** The shown item whose row has the keyboard, if any. */
const rowWithKeyboard = (shown: readonly ItemId[]): ItemId | null => {
  const row =
    document.activeElement?.closest<HTMLElement>("[data-item-id]")?.dataset
      .itemId;

  return shown.find((id) => id === row) ?? null;
};

/** Whether ⌘Z has a shelf Undo to run: in details, only a check-off that still holds the item they show. */
const shelfUndoReaches = (
  stack: readonly ShelfUndoEntry[],
  canUndo: boolean,
  detailsItem: ShelfItem | undefined,
  holds: (completion: string, id: ItemId) => boolean
): boolean => {
  const last = stack.at(-1);

  return detailsItem === undefined
    ? last !== undefined || canUndo
    : last?.kind === "done" && holds(last.toastId, detailsItem.id);
};

/** What the keys and Copy act on: the picked items, else the open one. */
const chosenItems = (
  pickedItems: readonly ShelfItem[],
  selected: ShelfItem | undefined
): readonly ShelfItem[] => {
  if (pickedItems.length > 0) {
    return pickedItems;
  }

  return selected === undefined ? [] : [selected];
};

const itemCount = (count: number): string =>
  count === 1 ? "1 item" : `${count} items`;

const PICK_ONE = "Pick one item to see its details";

/** Above the note field, inset like the fields; the shelf is narrower than Sonner's usual toast. In details, at the bottom. */
const ShelfToaster = ({ raised }: { readonly raised: boolean }) => {
  const offset = { bottom: raised ? 52 : 8, left: 8, right: 8 };

  return (
    <Toaster mobileOffset={offset} offset={offset} position="bottom-center" />
  );
};

/** A removal in details that Undo or ⌘Z puts back, on one line; ⌘Z is read out after it. */
const undoableToast = (message: ReactNode, undo: () => boolean): void => {
  toast(
    <>
      {message}
      <span className="sr-only">
        {` ${keyText("CommandOrControl+Z", isMac)} puts it back`}
      </span>
    </>,
    {
      action: {
        label: "Undo",
        onClick: () => {
          undo();
        },
      },
      duration: UNDO_VISIBLE_MS,
      id: "details-undo",
    }
  );
};

/** What a removal in details says beside its Undo. */
const removedTitle = (
  entry: Exclude<DetailsUndo, { readonly kind: "pinLabel" }>
): ReactNode => {
  if (entry.kind === "attachment") {
    return (
      <UndoLine said="Removed">
        <span className="line-clamp-1 wrap-anywhere">{entry.name}</span>
      </UndoLine>
    );
  }

  return entry.kind === "step" ? "Step removed" : "Window removed";
};

/** Opens a linked window again, or every window of the item when none is given. */
const reopenWindow = (id: ItemId, window?: WindowRef): void => {
  api.reopenWindow(window === undefined ? { id } : { id, windowId: window.id });
};

/** The picks' menu, once a row it acts on folds away or leaves the picks: it closes, as it acts only on rows shown. */
const outlivesPicks = (
  menu: OpenMenu | null,
  picks: readonly ItemId[]
): boolean =>
  menu?.target.kind === "items" &&
  menu.target.ids.some((id) => !picks.includes(id));

/**
 * Puts focus back after a menu has gone, unless a choice or a click already
 * put it somewhere (an editor, details, the search field). The selected item
 * comes first: after ⌫ it is the one after the deleted owner, which may not
 * have left the list yet.
 */
const returnFocus = ({ opener, owner }: MenuReturn): void => {
  const active = document.activeElement;

  if (active !== null && active !== document.body) {
    return;
  }

  if (opener?.isConnected === true && opener.checkVisibility()) {
    focusKeepingCaret(opener);

    return;
  }

  if (
    !focusRow(document.querySelector('[data-item-id][aria-current="true"]')) &&
    owner !== null
  ) {
    focusRow(document.querySelector(`[data-item-id="${owner}"]`));
  }
};

/** Closes the palette at once, so focus is back where it opened before anything else runs. Only from handlers, never while rendering or opening. */
const closeNow = (paletteEvent: (event: PaletteEvent) => void): void => {
  flushSync(() => {
    paletteEvent({ kind: "close" });
  });
};

/**
 * The palette's state. Closed, it gives focus back where it opened at once.
 * The quit prompt closes it as it comes, and so does the window losing
 * focus, as it does a menu: to the file dialog or the drawing main opens on
 * their keys, or to another app.
 */
const usePalette = (quitAsked: boolean) => {
  const [palette, paletteEvent] = useReducer(paletteStep, PALETTE_CLOSED);
  const shownFrom = useRef<PaletteOrigin | null>(null);

  if (quitAsked && palette.origin !== null) {
    paletteEvent({ kind: "close" });
  }

  useEffect(() => {
    const from = shownFrom.current;

    shownFrom.current = palette.origin;

    if (palette.origin === null && from !== null) {
      returnFocus(from.returnTo);
    }
  }, [palette.origin]);

  useEffect(() => {
    const close = (): void => {
      closeNow(paletteEvent);
    };

    window.addEventListener("blur", close);

    return () => {
      window.removeEventListener("blur", close);
    };
  }, []);

  return {
    closePalette: () => {
      closeNow(paletteEvent);
    },
    palette,
    paletteEvent,
  };
};

/** Discard changes takes back what details could undo. */
const useForgetOnDiscard = (
  discarded: ShelfView["discarded"],
  forget: () => void
): void => {
  const onDiscarded = useEffectEvent(forget);
  const seq = discarded?.seq ?? 0;

  useEffect(() => {
    if (seq > 0) {
      onDiscarded();
    }
  }, [seq]);
};

/** The open item's own "Not saved", when a failed save left its changes unwritten. */
const DetailsNotSaved = ({
  entry,
  onDiscard,
  status,
}: {
  readonly entry: NotSavedItem | undefined;
  readonly status: ShelfStatus;
  readonly onDiscard: () => void;
}) =>
  entry === undefined ? null : (
    <NotSavedBanner
      undo={entry.undo}
      message={status.saveError ?? "The shelf could not be saved to disk."}
      onDiscard={onDiscard}
      onRetry={() => {
        void retrySave();
      }}
    />
  );

/**
 * The item the search shows whatever it finds: the one being typed in,
 * whose words may stop matching, or the one the palette went to as it ended
 * that item's edit, until main's next view brings the words the edit left.
 */
const useKeptItem = (editingId: ItemId | null, items: readonly ShelfItem[]) => {
  // As main showed it when the palette went to it.
  const [landing, setLanding] = useState<ShelfItem | null>(null);

  if (landing !== null && !items.includes(landing)) {
    setLanding(null);
  }

  return { keptId: editingId ?? landing?.id ?? null, setLanding };
};

/** An item main brings into view, and how. */
type Shown = Omit<NonNullable<ShelfView["focus"]>, "seq">;

const Shelf = ({ view }: { readonly view: ShelfView }) => {
  const { canUndo, doc, focus, status } = view;
  const [query, setQuery] = useState("");
  const fromHere = useFromHere(view.here, query, setQuery);
  const now = useNow();
  const [editingId, setEditingId] = useState<ItemId | null>(null);
  const { keptId, setLanding } = useKeptItem(editingId, doc.items);

  const groups = fromHere(
    groupItems(doc, query, now, keptId, view.home ?? null)
  );

  const { collapsed, setOpen } = useCollapsedSections();
  // A search shows its matches in folded sections too.
  const searching = query.trim() !== "";
  const isOpen = (id: SectionId): boolean => searching || !collapsed.has(id);

  // A shelf with nothing on it, and no sections made yet, shows how to start instead.
  const firstRun =
    !searching && doc.items.length === 0 && doc.sections.length === 1;

  const completions = useCompletions(doc.items, apply);

  // Each section's checked items fold under its Done row, which starts folded.
  const [openDone, setOpenDone] = useState<ReadonlySet<SectionId>>(
    () => new Set()
  );

  const setDoneOpen = (id: SectionId, open: boolean): void => {
    setOpenDone((current) => {
      if (current.has(id) === open) {
        return current;
      }

      const next = new Set(current);

      if (open) {
        next.add(id);
      } else {
        next.delete(id);
      }

      return next;
    });
  };

  const rowsOf = (group: ItemGroup): SectionRows =>
    sectionRows(group.items, openDone.has(group.section.id), searching);

  const items = groups.flatMap((group) =>
    isOpen(group.section.id) ? shownRows(rowsOf(group)) : []
  );

  // ↑ and ↓ walk the items in the order they are shown, across sections.
  const ids = items.map((item) => item.id);

  const archivedMatches = countArchivedMatches(
    doc,
    query,
    now,
    view.home ?? null
  );

  const searchRef = useRef<HTMLInputElement>(null);

  // Several items picked together (⌘-click, ⇧-click, ⌘A), apart from the one open item.
  const [picked, setPicked] = useState<readonly ItemId[]>([]);
  // The picks shown, in their order: what the keys, the menus and a drag act on. A pick a Done row or a section folds away is out of their reach.
  const picks = ids.filter((id) => picked.includes(id));
  const [anchorId, setAnchorId] = useState<ItemId | null>(null);

  /** Moves items to the end of a section and says so. */
  const moveItems = (moving: readonly ItemId[], sectionId: SectionId): void => {
    const name = doc.sections.find((section) => section.id === sectionId)?.name;

    const count = moving.filter(
      (id) => doc.items.find((item) => item.id === id)?.sectionId !== sectionId
    ).length;

    for (const id of moving) {
      apply({ id, sectionId, type: "moveItem" });
    }

    if (count > 0 && name !== undefined) {
      noticeToast(
        count === 1 ? `Moved to ${name}` : `Moved ${count} items to ${name}`
      );
    }
  };

  /** Expands a section's Done row, or folds it away with its checked items, which leave the picks. */
  const foldDone = (sectionId: SectionId, rows: SectionRows): void => {
    setDoneOpen(sectionId, !rows.doneShown);

    if (rows.doneShown) {
      setPicked((current) =>
        current.filter((id) => !rows.done.some((item) => item.id === id))
      );
    }
  };

  /** A picked card takes the other picks along. */
  const carriedWith = (id: ItemId): readonly ItemId[] =>
    picks.includes(id) ? picks : [id];

  // A card dropped on a section moves there, to its end.
  const drag = useItemDrag({
    canMove: (id, sectionId) => {
      const dragged = doc.items.find((item) => item.id === id);

      return (
        dragged !== undefined &&
        carriedWith(dragged.id).some(
          (other) =>
            doc.items.find((item) => item.id === other)?.sectionId !== sectionId
        )
      );
    },
    move: (id, sectionId) => {
      const moved = doc.items.find((item) => item.id === id);

      if (moved !== undefined) {
        moveItems(carriedWith(moved.id), sectionId);
      }
    },
  });

  const attachDrop = useAttachDrop({
    onDrop: (item, files) => {
      void attachDropped(item, files);
    },
    onFull: fullToast,
    ownDrag: drag.draggingOut,
  });

  const sectionName =
    doc.sections.find((section) => section.id === doc.activeSectionId)?.name ??
    "";

  const [selectedId, setSelectedId] = useState<ItemId | null>(null);
  const [handledFocus, setHandledFocus] = useState(0);
  const [copiedId, setCopiedId] = useExpiringState<ItemId>(COPIED_MS);
  // Recent archives and deletions shown as toasts, newest last, so ⌘Z undoes the latest action.
  const [undoStack, setUndoStack] = useState<readonly ShelfUndoEntry[]>([]);

  /** An Undo for ⌘Z, at its place among every one here and in details: by default newer than all of them. */
  const rememberUndo = (entry: ShelfUndo, seq = nextUndoSeq()): void => {
    setUndoStack((current) =>
      [...current, { ...entry, seq }]
        .toSorted((a, b) => a.seq - b.seq)
        .slice(-UNDO_MAX)
    );
  };

  const [openMenu, setOpenMenu] = useState<OpenMenu | null>(null);
  // A ref: the menu reports it has closed after its fade, long after the render that opened it.
  const menuReturn = useRef<MenuReturn>({ opener: null, owner: null });

  if (outlivesPicks(openMenu, picks)) {
    setOpenMenu(null);
  }

  const isMenuOpener = (button: Element | null): boolean =>
    pressesOpener(
      { open: openMenu !== null, opener: menuReturn.current.opener },
      button
    );

  /**
   * Opens a menu at an anchor. A button that opened it (⋯) gets focus back
   * when it closes, and closes it when clicked again; a right-click gives
   * focus to the item the menu belongs to.
   */
  const showMenu = (menu: OpenMenu, owner: ItemId | null = null): void => {
    const active = document.activeElement;

    const opener =
      menu.width > 0 && active instanceof HTMLElement ? active : null;

    if (isMenuOpener(opener)) {
      setOpenMenu(null);

      return;
    }

    menuReturn.current = { opener, owner };
    setOpenMenu(menu);
  };

  const [renamingId, setRenamingId] = useState<SectionId | null>(null);
  const [confirming, setConfirming] = useState<ConfirmRequest | null>(null);
  const [namingSection, setNamingSection] = useState(false);
  const composerRef = useRef<ComposerHandle>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Level 2: the item whose details are pushed over the list.
  const details = useDetails({ apply, doc, listRef });
  const tutorial = useTutorial(tutorialSource);
  const examples = new Set<string>(tutorial.examples);
  const detailsItem = details.item;
  const inDetails = detailsItem !== undefined;

  const { listBefore, move } = useDoneMoves({
    inDetails,
    items: doc.items,
    menuOwner: () => (openMenu === null ? null : menuReturn.current.owner),
    select: setSelectedId,
    selected: selectedId,
    setPicked,
    shown: ids,
  });

  const dropping = useFileDrops(
    () => drag.draggingOut() || attachDrop.draggingOut(),
    () => details.item ?? null
  );

  /** What a tile does, in a row or in details. */
  const attachmentHandlers = (id: ItemId): AttachmentHandlers => ({
    dragOut: (attachment) => {
      flushEdits();
      attachDrop.startDragOut();
      api.startAttachmentDrag({ attachmentId: attachment.id, id });
    },
    open: (attachment, pins = false) => {
      api.openAttachment({ attachmentId: attachment.id, id, pinMode: pins });
    },
  });

  const [sheetOpen, setSheetOpen] = useState(false);

  const { closePalette, palette, paletteEvent } = usePalette(
    status.quitPrompt !== null
  );

  const keys = useShortcuts();

  useSearchHighlight(listRef, query);

  const notSaved = new Map(view.notSaved.map((entry) => [entry.id, entry]));

  useForgetOnDiscard(view.discarded, details.forgetUndo);

  const countOf = (sectionId: SectionId, done: boolean | null): number =>
    doc.items.filter(
      (item) =>
        !isArchived(item) &&
        item.sectionId === sectionId &&
        (done === null || item.done === done)
    ).length;

  /** Archives checked items immediately with an Undo toast (non-destructive). */
  const clearDone = (sectionId: SectionId): void => {
    const list = doc.items
      .filter(
        (item) => !isArchived(item) && item.sectionId === sectionId && item.done
      )
      .map((item) => item.id);

    if (list.length === 0) {
      return;
    }

    flushEdits();

    if (selectedId !== null && list.includes(selectedId)) {
      setSelectedId(selectionAfterRemoval(ids, list));
    }

    if (editingId !== null && list.includes(editingId)) {
      setEditingId(null);
    }

    if (detailsItem !== undefined && list.includes(detailsItem.id)) {
      setEditingId(null);
      details.close();
    }

    setPicked([]);
    apply({ sectionId, type: "clearDone" });

    const toastId = archivedToast(nextShelfToastId("clear"));

    rememberUndo({ ids: list, kind: "archive", toastId });

    toast(`Archived ${itemCount(list.length)}`, {
      action: {
        label: "Undo",
        onClick: () => {
          for (const batch of idBatches(list)) {
            apply({ ids: batch, type: "unarchive" });
          }

          setUndoStack((current) =>
            current.filter((entry) => entry.toastId !== toastId)
          );
          toast.dismiss(toastId);
        },
      },
      duration: UNDO_VISIBLE_MS,
      id: toastId,
      onAutoClose: () => {
        setUndoStack((current) =>
          current.filter((entry) => entry.toastId !== toastId)
        );
      },
    });
  };

  /** An empty section goes at once; one with items asks first. */
  const removeSection = (sectionId: SectionId): void => {
    const count = countOf(sectionId, null);
    const name = doc.sections.find((section) => section.id === sectionId)?.name;

    if (count === 0) {
      apply({ id: sectionId, type: "removeSection" });

      return;
    }

    setConfirming({
      action: "Delete",
      description: `Its ${itemCount(count)} will be deleted too. This can’t be undone.`,
      run: () => {
        apply({ id: sectionId, type: "removeSection" });
      },
      title: `Delete “${name ?? "section"}”?`,
    });
  };

  /** Shows an item main named: opens its section, selects it, opens an image's note for typing and closes details. */
  const showItem = (shown: Shown): void => {
    const item = doc.items.find(({ id }) => id === shown.id);

    if (item !== undefined) {
      setOpen(item.sectionId, true);

      if (item.done) {
        setDoneOpen(item.sectionId, true);
      }
    }

    // A search left on from before would hide it.
    if (
      !groups.some((group) => group.items.some(({ id }) => id === shown.id))
    ) {
      setQuery("");
    }

    setSelectedId(shown.id);
    setEditingId(
      (item !== undefined && cameAsPicture(item)) || shown.edit === true
        ? shown.id
        : null
    );
    details.close(shown.id);
  };

  // A capture asks main to show its item. A screenshot's leaves open details as they are: its notice offers Show.
  if (focus !== null && focus.seq !== handledFocus) {
    setHandledFocus(focus.seq);
    // An open palette would cover the item main brings forward.
    paletteEvent({ kind: "close" });

    if (focus.keepDetails !== true || !inDetails) {
      showItem(focus);
    }
  }

  useEffect(() => {
    if (focus !== null) {
      reveal(focus.id);
    }
  }, [focus]);

  const hasChecklist = hasTutorialCard(tutorial);
  // An item made now comes into view. The items the shelf opens with are
  // not new, so the first paint leaves the list where it starts (on the
  // checklist while it shows), and so does deleting or moving the newest
  // item; an item brought forward by main comes into view through `focus`
  // above. So does a new drawing, as main asks only when its Copy and Save
  // didn't check it off.
  const heldItems = useRef<ReadonlySet<ItemId> | null>(null);

  useEffect(() => {
    const looked = lookAt(heldItems.current, doc.items);
    const made = doc.items.find((item) => item.id === looked.made);

    heldItems.current = looked.held;

    if (made !== undefined && made.via !== "drawing") {
      reveal(made.id);
    }
  }, [doc.items]);

  // The checklist coming up, at launch or from Getting Started, brings the list back to it.
  useEffect(() => {
    if (hasChecklist) {
      requestAnimationFrame(() => {
        listRef.current?.scrollTo({ top: 0 });
      });
    }
  }, [hasChecklist]);

  // The item details show, though a folded Done row or a search hides its row: the app's menu and the keys act on it.
  const selected = detailsItem ?? items.find((item) => item.id === selectedId);
  const pickedItems = items.filter((item) => picks.includes(item.id));

  const chosen = chosenItems(pickedItems, selected);

  const openDetails = (id: ItemId, field?: DetailField): void => {
    setPicked([]);
    setSelectedId(id);
    setEditingId(null);
    details.open(id, field);
  };

  const closeDetails = (): void => {
    // Back on a checked item's row, under its Done row.
    if (detailsItem?.done === true) {
      setDoneOpen(detailsItem.sectionId, true);
    }

    setEditingId(null);
    details.close();
  };

  /** Edit, from the item's menu or the app's: its words are typed in details. Details already showing it stay open, with what Undo can still put back. */
  const editInDetails = (id: ItemId): void => {
    if (detailsItem?.id !== id) {
      openDetails(id);
    }

    setEditingId(id);
  };

  // The walkthrough starts on the list as it is: details close, and an open menu or search with it.
  const walked = useRef<number | null>(null);
  // Help › What's New shows the card at once, as the walkthrough does: out of a search or details.
  const askedNotes = useRef(0);

  const onTutorial = useEffectEvent((next: TutorialView) => {
    const seq = next.spotlight?.seq ?? null;
    const request = next.whatsNew?.request ?? 0;
    const walk = seq !== null && seq !== walked.current;
    const notes = request > askedNotes.current;

    walked.current = seq ?? walked.current;
    askedNotes.current = Math.max(askedNotes.current, request);

    if (walk || notes) {
      closeDetails();
      setOpenMenu(null);
      setQuery("");
    }

    // The card may be up already, scrolled past: back to the top, after details closing puts the list back where it was.
    if (notes) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          listRef.current?.scrollTo({ top: 0 });
        });
      });
    }
  });

  useEffect(() => api.on("tutorial", onTutorial), []);

  /** → and the field shortcuts: details for the one selected item; several picked get a hint. */
  const detailsFor = (field?: DetailField): void => {
    if (inDetails) {
      if (field !== undefined) {
        details.requestField(field);
      }
    } else if (pickedItems.length > 1) {
      toast(PICK_ONE, { duration: NOTICE_MS, id: "pick-one" });
    } else if (selected !== undefined) {
      openDetails(selected.id, field);
    } else if (field !== undefined) {
      toast("Select an item first", { duration: NOTICE_MS, id: "pick-one" });
    }
  };

  const unpick = (): void => {
    setPicked([]);
  };

  /** ⇧⌘C: the picked items, else the open items of the section new items go to, leaving out the tutorial's examples. */
  const copyAsList = (): void => {
    void copyItems(
      chosen.length > 0
        ? chosen
        : doc.items.filter(
            (item) =>
              !isArchived(item) &&
              item.sectionId === doc.activeSectionId &&
              !item.done &&
              !examples.has(item.id)
          )
    );
  };

  /** Picks one item with ⌘-click or a range with ⇧-click; the open item closes. */
  const pick = (id: ItemId, mode: "toggle" | "range"): void => {
    const field = document.activeElement;

    if (field instanceof HTMLElement && isTextField(field)) {
      field.blur();
    }

    setEditingId(null);

    if (mode === "range") {
      setPicked(rangePick(ids, anchorId ?? selectedId, id));
    } else {
      setPicked(togglePick(ids, picks, selectedId, id));
      setAnchorId(id);
    }

    setSelectedId(null);
  };

  // Items a copy checks off (Mark as done when copied) fold as a check-off's do, with its Undo and its handoff.
  const copy = async (id: ItemId): Promise<void> => {
    const before = listBefore();

    endRowWatch();
    const completed = await requestCopy(async () => await api.copy(id));

    if (completed !== null) {
      setCopiedId(id);
      checkedOff(completed, before);
    }
  };

  const copyItems = async (list: readonly ShelfItem[]): Promise<void> => {
    const before = listBefore();

    endRowWatch();
    checkedOff(await copyList(list), before);
  };

  /** ⌘O on an item: Annotate on its picture, from its row, or where it came from (entry.ts openTarget). */
  const openItem = (item: ShelfItem): void => {
    const target = openTarget(
      item,
      isMac,
      view.chatLookups ?? false,
      view.editors ?? CODE_EDITORS
    );

    if (target?.kind === "annotate") {
      api.openAttachment({
        attachmentId: target.attachmentId,
        id: item.id,
        pinMode: false,
        row: true,
      });
    } else {
      api.openLink({ id: item.id });
    }
  };

  /** ⌥⌘C, Copy with Link and Copy Source: the item as text, with its link, every detail, or only where it came from. */
  const copyAsText = async (
    id: ItemId,
    kind: "copyDetails" | "copyWithLink" | "copySource"
  ): Promise<void> => {
    if ((await requestCopy(async () => await api[kind](id))) !== null) {
      setCopiedId(id);

      if (kind === "copyDetails") {
        noticeToast("Copied with details");
      } else if (kind === "copySource") {
        noticeToast("Copied source");
      }
    }
  };

  /** Puts back one deleted item and closes its toast. */
  const restore = (id: ItemId): void => {
    const toastId = deletedToast(id);

    apply({ id, type: "undoRemove" });
    setUndoStack((current) =>
      current.filter((entry) => entry.toastId !== toastId)
    );
    toast.dismiss(toastId);
  };

  /** Unarchives one or more items and closes their toast. */
  const undoArchive = (list: readonly ItemId[], toastId: string): void => {
    for (const batch of idBatches(list)) {
      apply({ ids: batch, type: "unarchive" });
    }

    setUndoStack((current) =>
      current.filter((entry) => entry.toastId !== toastId)
    );
    toast.dismiss(toastId);
  };

  /**
   * Selects the next item still shown once `list` leaves. A leaving row that
   * has the keyboard hands it to that item's row, as a row's menu does after
   * ⌫, so Tab goes on from there and not from the top of the page.
   */
  const selectAfterRemoval = (list: readonly ItemId[]): void => {
    const next = selectionAfterRemoval(ids, list);
    const keyboardRow = rowWithKeyboard(ids);

    setSelectedId(next);

    if (next !== null && list.some((id) => id === keyboardRow)) {
      focusRowLater(next);
    }
  };

  /** Archives one item with an Undo toast; if open in details, returns to the list. */
  const archiveItem = (id: ItemId): void => {
    const item = doc.items.find((candidate) => candidate.id === id);

    if (item === undefined || isArchived(item)) {
      return;
    }

    flushEdits();

    if (detailsItem?.id === id) {
      closeDetails();
    }

    selectAfterRemoval([id]);
    setEditingId(null);
    apply({ ids: [id], type: "archive" });

    const toastId = archivedToast(id);

    rememberUndo({ ids: [id], kind: "archive", toastId });

    toast(
      <UndoLine said="Archived">
        <Excerpt item={item} />
      </UndoLine>,
      {
        action: {
          label: "Undo",
          onClick: () => {
            undoArchive([id], toastId);
          },
        },
        duration: UNDO_VISIBLE_MS,
        id: toastId,
        onAutoClose: () => {
          setUndoStack((current) =>
            current.filter((entry) => entry.toastId !== toastId)
          );
        },
      }
    );
  };

  /** Archives several picked items at once with a single Undo toast. */
  const archiveMany = (list: readonly ItemId[]): void => {
    if (list.length === 0) {
      return;
    }

    flushEdits();
    unpick();
    selectAfterRemoval(list);
    setEditingId(null);

    for (const batch of idBatches(list)) {
      apply({ ids: batch, type: "archive" });
    }

    const toastId = archivedToast(nextShelfToastId("many"));

    rememberUndo({ ids: list, kind: "archive", toastId });

    toast(`Archived ${itemCount(list.length)}`, {
      action: {
        label: "Undo",
        onClick: () => {
          undoArchive(list, toastId);
        },
      },
      duration: UNDO_VISIBLE_MS,
      id: toastId,
      onAutoClose: () => {
        setUndoStack((current) =>
          current.filter((entry) => entry.toastId !== toastId)
        );
      },
    });
  };

  /** Undo on a check-off: the items it still holds checked open again, and its notice closes. */
  const undoDone = (completion: string): void => {
    const before = listBefore();
    const reopened = completions.undo(completion);

    move({ ...before, done: false, ids: reopened });
    setUndoStack((current) =>
      current.filter((entry) => entry.toastId !== completion)
    );
    toast.dismiss(completion);
  };

  /** Check-offs left holding no item lose their Undo, from ⌘Z and their notice. */
  const forgetCompletions = (emptied: readonly string[]): void => {
    setUndoStack((current) =>
      current.filter((entry) => !emptied.includes(entry.toastId))
    );

    for (const completion of emptied) {
      toast.dismiss(completion);
    }
  };

  /** Each check-off the shelf now draws checked gets its notice, with Undo, and its place on ⌘Z. */
  const offerDrawn = (): void => {
    for (const { completion, items: list, seq } of completions.drawn()) {
      const [first] = list;

      rememberUndo({ kind: "done", toastId: completion }, seq);

      toast(
        list.length === 1 && first !== undefined ? (
          <UndoLine said="Checked off">
            <Excerpt item={first} />
          </UndoLine>
        ) : (
          `Checked off ${itemCount(list.length)}`
        ),
        {
          action: {
            label: "Undo",
            onClick: () => {
              undoDone(completion);
            },
          },
          duration: UNDO_VISIBLE_MS,
          id: completion,
          onAutoClose: () => {
            setUndoStack((current) =>
              current.filter((entry) => entry.toastId !== completion)
            );
          },
        }
      );
    }
  };

  /** A check-off made, by hand, by a copy or by the drawing window's Copy and Save: its place on ⌘Z now, the handoff once its rows have moved, and its notice once the shelf draws them checked (offerDrawn). */
  const checkedOff = (checked: readonly ItemId[], before: ListBefore): void => {
    if (checked.length === 0) {
      return;
    }

    forgetCompletions(
      completions.checked(nextShelfToastId("done"), checked, nextUndoSeq())
    );
    move({ ...before, done: true, ids: checked });
  };

  /** Checks items off, with Undo, or opens them again by hand, out of an older Undo's reach. */
  const setDone = (list: readonly ShelfItem[], done: boolean): void => {
    const changed = list.filter((item) => item.done !== done);
    const moved = changed.map((item) => item.id);
    const before = listBefore();

    for (const id of moved) {
      apply({ id, type: "toggleDone" });
    }

    if (done) {
      checkedOff(moved, before);
    } else if (moved.length > 0) {
      forgetCompletions(completions.opened(moved));
      move({ ...before, done, ids: moved });
    }
  };

  const toggleDone = (id: ItemId): void => {
    const item = doc.items.find((candidate) => candidate.id === id);

    if (item !== undefined) {
      setDone([item], !item.done);
    }
  };

  /** Checks them all off, or, when all are done, opens them all again. */
  const toggleMany = (list: readonly ShelfItem[]): void => {
    setDone(list, !list.every((item) => item.done));
  };

  /** Each deletion gets its own toast, and its Undo puts back that item. */
  const remove = (id: ItemId): void => {
    const item = doc.items.find((candidate) => candidate.id === id);

    selectAfterRemoval([id]);
    setEditingId(null);
    apply({ id, type: "remove" });

    const toastId = deletedToast(id);

    rememberUndo({ ids: [id], kind: "delete", toastId });

    const said =
      item === undefined ? (
        "Deleted"
      ) : (
        <UndoLine said="Deleted">
          <Excerpt item={item} />
        </UndoLine>
      );

    toast(said, {
      action: {
        label: "Undo",
        onClick: () => {
          restore(id);
        },
      },
      duration: UNDO_VISIBLE_MS,
      id: toastId,
      onAutoClose: () => {
        setUndoStack((current) =>
          current.filter((entry) => entry.toastId !== toastId)
        );
      },
    });
  };

  /** Deletes several at once, with one Undo for all; past the undo limit it asks first, as they go for good. */
  const removeMany = (list: readonly ItemId[]): void => {
    const run = (): void => {
      unpick();
      // The next item still shown takes the selection, and with it the focus a closing menu gives back.
      selectAfterRemoval(list);
      setEditingId(null);

      for (const id of list) {
        apply({ id, type: "remove" });
      }

      if (list.length > UNDO_MAX) {
        return;
      }

      const toastId = deletedToast(nextShelfToastId("many"));

      rememberUndo({ ids: list, kind: "delete", toastId });

      toast(`Deleted ${list.length} items`, {
        action: {
          label: "Undo",
          onClick: () => {
            for (const id of list) {
              apply({ id, type: "undoRemove" });
            }

            setUndoStack((current) =>
              current.filter((entry) => entry.toastId !== toastId)
            );
            toast.dismiss(toastId);
          },
        },
        duration: UNDO_VISIBLE_MS,
        id: toastId,
        onAutoClose: () => {
          setUndoStack((current) =>
            current.filter((entry) => entry.toastId !== toastId)
          );
        },
      });
    };

    if (list.length <= UNDO_MAX) {
      run();

      return;
    }

    setConfirming({
      action: "Delete",
      description: `${itemCount(list.length)} will be deleted. This can’t be undone.`,
      run,
      title: `Delete ${list.length} items?`,
    });
  };

  /** Discard changes on an item a failed save left unwritten; one the disk never held is deleted, with Undo. */
  const discardChanges = (id: ItemId): void => {
    const undo = notSaved.get(id)?.undo;

    if (undo === undefined || undo === null) {
      return;
    }

    // Words still being typed into the item go with the rest of its changes, and its field closes on the saved words.
    liveEdits.drop(id);

    if (undo === "discard") {
      api.discardChanges(id);
      noticeToast("Changes discarded");
    } else {
      remove(id);
    }

    if (editingId === id) {
      setEditingId(null);
    }
  };

  /** ⌘Z: the last archive or deletion comes back. */
  const undo = (): void => {
    const last = undoStack.at(-1);

    if (last === undefined) {
      apply({ type: "undoRemove" });

      return;
    }

    if (last.kind === "archive") {
      undoArchive(last.ids, last.toastId);
    } else if (last.kind === "done") {
      undoDone(last.toastId);
    } else {
      for (const id of last.ids) {
        apply({ id, type: "undoRemove" });
      }

      setUndoStack((current) =>
        current.filter((entry) => entry.toastId !== last.toastId)
      );
      toast.dismiss(last.toastId);
    }
  };

  /** ⌥⌘↑ and ⌥⌘↓: the item goes to the end of the section above or below, which opens to show it. */
  const moveToNeighbour = (id: ItemId, offset: 1 | -1): void => {
    const item = doc.items.find((candidate) => candidate.id === id);

    const index = doc.sections.findIndex(
      (section) => section.id === item?.sectionId
    );

    const target = doc.sections[index + offset];

    if (item === undefined || target === undefined) {
      return;
    }

    setOpen(target.id, true);
    apply({ id, sectionId: target.id, type: "moveItem" });
    reveal(id);
  };

  const focusComposer = (): void => {
    setSelectedId(null);
    composerRef.current?.focus();
  };

  // The keys' way into the list and through it: one item selected and no picks, so plain keys act on it alone, and its row has the keyboard, so Tab goes on from it.
  const selectItem = (id: ItemId): void => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    unpick();
    setSelectedId(id);
    reveal(id);
    focusRowLater(id);
  };

  /** A key acts on all the items chosen when there are several, else on the one: a lone pick, as ⌘A leaves with one item shown, or the open item. */
  const onChosen = (
    one: (id: ItemId) => void,
    many: (list: readonly ShelfItem[]) => void
  ): (() => void) | null => {
    const [only, ...more] = chosen;

    if (only === undefined) {
      return null;
    }

    return more.length > 0
      ? () => {
          many(chosen);
        }
      : () => {
          one(only.id);
        };
  };

  const listKeys = {
    archive: archiveKeyAction(
      detailsItem,
      archiveItem,
      onChosen(archiveItem, (list) => {
        archiveMany(list.map((item) => item.id));
      })
    ),
    // Return opens the details of the row that has the keyboard, which Tab may have moved off the open item; elsewhere, the open item's, as → does.
    enter: () => {
      const row = rowWithKeyboard(ids);

      if (row === null || pickedItems.length > 1) {
        detailsFor();
      } else {
        openDetails(row);
      }
    },
    forward: () => {
      detailsFor();
    },
    // Escape, layered: open menus and fields close themselves first, then details go back, then picks let go, then the shelf hides.
    hide: () => {
      if (inDetails) {
        closeDetails();
      } else if (picks.length > 0) {
        unpick();
      } else {
        hideShelf();
      }
    },
    move: (offset: 1 | -1) => {
      const next = stepSelection(ids, selectedId, offset);

      if (next === null) {
        unpick();
        focusComposer();
      } else {
        selectItem(next);
      }
    },
    remove: onChosen(remove, (list) => {
      removeMany(list.map((item) => item.id));
    }),
    startNote: focusComposer,
    toggleDone: onChosen(toggleDone, toggleMany),
  };

  useShelfKeys(
    {
      ...listKeys,
      back: closeDetails,
      // Return in details edits the item they show, which an edit may have taken out of the search's results.
      enter:
        detailsItem === undefined
          ? listKeys.enter
          : () => {
              setEditingId(detailsItem.id);
            },
    },
    inDetails
  );

  /**
   * A press anywhere in the list view outside the items (search, the note
   * field, empty space, a section, the header's buttons) lets go of the open
   * item, the picks and any item being edited, so nothing there looks active.
   * A press on empty space while a menu is open only closes the menu, which
   * gives focus back to its item (Round 4). ⋯ keeps them, so its Command
   * Palette acts on them as ⌘K's does.
   */
  const onPanelPointerDown = (event: PointerEvent<HTMLElement>): void => {
    const { target } = event;

    if (
      inDetails ||
      !(target instanceof Element) ||
      // Menus and dialogs sit in portals, outside the panel.
      !event.currentTarget.contains(target) ||
      target.closest(
        "[data-item-id], [data-sonner-toaster], [data-keeps-selection]"
      ) !== null
    ) {
      return;
    }

    const onControl = target.closest(CONTROLS) !== null;

    if (!onControl && openMenu !== null) {
      return;
    }

    const active = document.activeElement;

    // A field being typed in finishes first, so its words are saved.
    if (
      active instanceof HTMLElement &&
      isTextField(active) &&
      active !== composerRef.current?.element() &&
      !active.contains(target)
    ) {
      active.blur();
    }

    setSelectedId(null);
    setEditingId(null);
    unpick();

    // Empty space takes no focus, so the item that had it lets go.
    if (
      !onControl &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement.closest("[data-item-id]") !== null
    ) {
      document.activeElement.blur();
    }
  };

  /** A choice in an item's menu. */
  const chooseForItem = (choice: ItemChoice): void => {
    // Edit for the item being edited: its editor has the keyboard back, as the palette leaves it, and the edit goes on.
    if (choice.kind === "edit" && choice.id === editingId) {
      return;
    }

    flushEdits();

    switch (choice.kind) {
      case "details": {
        openDetails(choice.id);
        break;
      }

      case "copyDetails":
      case "copyWithLink":
      case "copySource": {
        void copyAsText(choice.id, choice.kind);
        break;
      }

      case "copy": {
        void copy(choice.id);
        break;
      }

      case "open": {
        const item = doc.items.find((each) => each.id === choice.id);

        if (item !== undefined) {
          openItem(item);
        }

        break;
      }

      case "openSource": {
        api.openLink({ id: choice.id });
        break;
      }

      case "setColor": {
        apply({ color: choice.color, id: choice.id, type: "setColor" });
        break;
      }

      case "edit": {
        editInDetails(choice.id);
        break;
      }

      case "toggleDone": {
        toggleDone(choice.id);
        break;
      }

      case "archive": {
        archiveItem(choice.id);
        break;
      }

      case "remove": {
        remove(choice.id);
        break;
      }

      case "moveTo": {
        moveItems([choice.id], choice.sectionId);
        break;
      }

      default: {
        break;
      }
    }
  };

  /**
   * Where focus goes back when the palette closes. From a menu, it goes where
   * the menu would give it back: an item's ⋯ or row, never the hidden anchor
   * a right-click menu opens at, or the top ⋯.
   */
  const paletteReturn = (): MenuReturn => {
    const active = document.activeElement;

    if (
      active instanceof HTMLElement &&
      active.closest("[role=menu]") === null
    ) {
      return { opener: active, owner: null };
    }

    if (openMenu !== null) {
      return menuReturn.current;
    }

    const topMenu = document.querySelector<HTMLElement>(
      '[aria-haspopup="menu"][aria-expanded="true"]'
    );

    return topMenu === null
      ? menuReturn.current
      : { opener: topMenu, owner: null };
  };

  /** ⌘K or Command Palette in a menu: opens the palette, or closes it, but never over the shortcut sheet, a confirmation or the quit prompt. */
  const togglePalette = (): void => {
    if (sheetOpen || confirming !== null || status.quitPrompt !== null) {
      return;
    }

    if (palette.origin !== null) {
      closePalette();

      return;
    }

    const origin: PaletteOrigin = {
      composing: composerRef.current?.hasFocus() === true,
      returnTo: paletteReturn(),
    };

    // Opening it in a sync flush would move focus before the editor it leaves has kept its caret.
    paletteEvent({ kind: "toggle", origin });
  };

  /** Whether the search shows `item`. */
  const searchShows = (item: ShelfItem): boolean =>
    fromHere(
      groupItems({ ...doc, items: [item] }, query, now, null, view.home ?? null)
    ).some((group) => group.items.length > 0);

  /** An item chosen in the palette: its section opens, a search that hides it clears, and the item opens in the list. */
  const openFromPalette = (id: ItemId): void => {
    const item = doc.items.find((candidate) => candidate.id === id);

    if (item === undefined || isArchived(item)) {
      return;
    }

    // The edit ends here, as ⌘↩ ends it. The chosen item is judged on the words its own edit left, which main may not have yet.
    const left = editingId === null ? undefined : leaveWords(editingId);
    const words = editingId === id ? left : undefined;

    if (!searchShows(words === undefined ? item : { ...item, text: words })) {
      setQuery("");
    }

    if (words !== undefined && words !== item.text) {
      setLanding(item);
    }

    setOpen(item.sectionId, true);

    // A checked item's row is under its Done row.
    if (item.done) {
      setDoneOpen(item.sectionId, true);
    }

    setEditingId(null);
    setPicked([]);
    setSelectedId(id);

    // Closing details hands the keyboard to the chosen row itself: a handoff of its own would yield to theirs.
    if (inDetails) {
      details.close(id);
    } else {
      reveal(id);
      focusRowLater(id);
    }
  };

  /** A field for an item: on its details when they show, else its details open on it. */
  const fieldFor = (id: ItemId, field: DetailField): void => {
    if (detailsItem?.id === id) {
      details.requestField(field);
    } else {
      openDetails(id, field);
    }
  };

  /** Of the items a menu was opened on, those still shown: it acts on nothing folded away since. */
  const shownOf = (list: readonly ItemId[]): readonly ItemId[] =>
    ids.filter((id) => list.includes(id));

  const choose = (choice: MenuChoice): void => {
    if (isMainChoice(choice)) {
      chooseInMain(choice);

      return;
    }

    if (isItemChoice(choice)) {
      chooseForItem(choice);

      return;
    }

    switch (choice.kind) {
      case "selectSection": {
        apply({ id: choice.id, type: "selectSection" });
        break;
      }

      case "clearDone": {
        clearDone(choice.sectionId);
        break;
      }

      case "renameSection": {
        setRenamingId(choice.id);
        break;
      }

      case "removeSection": {
        removeSection(choice.id);
        break;
      }

      case "newSection": {
        closeDetails();
        setNamingSection(true);
        break;
      }

      case "newWindowLink": {
        api.newWindowLink();
        break;
      }

      case "openArchive": {
        api.openArchive(undefined);
        break;
      }

      case "shortcuts": {
        setSheetOpen(true);
        break;
      }

      case "commandPalette": {
        togglePalette();
        break;
      }

      case "copyList": {
        void copyItems(items.filter((item) => choice.ids.includes(item.id)));
        break;
      }

      case "toggleMany": {
        toggleMany(items.filter((item) => choice.ids.includes(item.id)));
        break;
      }

      case "moveMany": {
        moveItems(shownOf(choice.ids), choice.sectionId);
        break;
      }

      case "archiveMany": {
        archiveMany(shownOf(choice.ids));
        break;
      }

      case "removeMany": {
        removeMany(shownOf(choice.ids));
        break;
      }

      default: {
        break;
      }
    }
  };

  /** The menu bar's Item menu, on the selected item; a text field keeps ⌥⌘C to itself. */
  const onItemAction = (action: ItemAction): void => {
    if (action === "copyList") {
      copyAsList();

      return;
    }

    if (
      selected === undefined ||
      ((action === "copyWithLink" || action === "copyDetails") &&
        inTextContext())
    ) {
      if (selected === undefined && pickedItems.length > 1) {
        toast(PICK_ONE, { duration: NOTICE_MS, id: "pick-one" });
      }

      return;
    }

    const { id } = selected;

    flushEdits();

    const handlers: Record<Exclude<ItemAction, "copyList">, () => void> = {
      archive: () => {
        archiveItem(id);
      },
      copyDetails: () => {
        void copyAsText(id, "copyDetails");
      },
      copyWithLink: () => {
        void copyAsText(id, "copyWithLink");
      },
      details: () => {
        detailsFor();
      },
      edit: () => {
        editInDetails(id);
      },
      linkWindow: () => {
        api.linkWindows(id);
      },
      nextSection: () => {
        moveToNeighbour(id, 1);
      },
      open: () => {
        openItem(selected);
      },
      previousSection: () => {
        moveToNeighbour(id, -1);
      },
      remove: () => {
        remove(id);
      },
      toggleDone: () => {
        toggleDone(id);
      },
    };

    handlers[action]();
  };

  /** The newer of a removal in details and the last archive, deletion or check-off ⌘Z reaches; which went, if either. */
  const undoNewest = (): Undone => {
    const shelf = shelfUndoReaches(
      undoStack,
      canUndo,
      detailsItem,
      completions.holds
    )
      ? (undoStack.at(-1)?.seq ?? 0)
      : null;

    const removal = details.lastUndo();

    if (removal !== null && (shelf === null || removal > shelf)) {
      details.undo();

      return "details";
    }

    if (shelf === null) {
      return null;
    }

    undo();

    return "shelf";
  };

  /** ⌘Z: a note field's own history, another field's native one, else the newest removal in details, archive, deletion or check-off. */
  const undoCommand = (): void => {
    const field = editorWithFocus();

    // Right after a step was removed, ⌘Z in the steps brings it back (details-view.tsx), once a newer Undo has gone.
    const stepRemoved =
      document.activeElement?.closest<HTMLElement>("[data-step-removed]") ??
      null;

    if (field !== null) {
      field.commands.undo();
    } else if (stepRemoved === null && inTextContext()) {
      api.nativeEdit("undo");
    } else {
      const undone = undoNewest();

      if (undone === "details") {
        if (stepRemoved !== null) {
          delete stepRemoved.dataset.stepRemoved;
        }

        noticeToast("Put back");
      } else if (undone === null && stepRemoved !== null) {
        api.nativeEdit("undo");
      }
    }
  };

  /** Copy, Redo and Select All: a text field's own, else the shelf's. */
  const editCommand = (kind: "copy" | "redo" | "selectAll"): void => {
    const field = editorWithFocus();

    if (kind === "redo") {
      if (field === null) {
        api.nativeEdit("redo");
      } else {
        field.commands.redo();
      }
    } else if (inTextContext()) {
      if (kind !== "copy" || wordsToCopy()) {
        api.nativeEdit(kind);
      }
    } else if (kind === "selectAll") {
      // Every item shown in the list; details have nothing to pick.
      if (!inDetails) {
        setSelectedId(null);
        setEditingId(null);
        setPicked(ids);
      }
    } else if (pickedItems.length > 1) {
      void copyItems(pickedItems);
    } else if (selected !== undefined) {
      void copy(selected.id);
    }
  };

  const runCommand = (command: ShelfCommand): void => {
    switch (command.kind) {
      case "item": {
        onItemAction(command.action);
        break;
      }

      case "clearDone": {
        clearDone(doc.activeSectionId);
        break;
      }

      case "find": {
        closeDetails();
        requestAnimationFrame(() => {
          searchRef.current?.focus();
          searchRef.current?.select();
        });
        break;
      }

      case "field": {
        // In the note field, the field joins the note being written; elsewhere it opens on the item.
        if (composerRef.current?.hasFocus() === true) {
          composerRef.current.addField(command.field);
        } else {
          detailsFor(command.field);
        }

        break;
      }

      case "takeScreenshot": {
        if (composerRef.current?.hasFocus() === true) {
          composerRef.current.takeScreenshot();
        } else {
          api.saveScreenshot();
        }

        break;
      }

      case "shortcuts": {
        setSheetOpen(true);
        break;
      }

      case "palette": {
        togglePalette();
        break;
      }

      case "newNote": {
        closeDetails();

        if (command.text !== undefined) {
          const { text } = command;

          composerRef.current?.addDraft(text);
        }

        requestAnimationFrame(focusComposer);
        break;
      }

      case "newSection": {
        closeDetails();
        setNamingSection(true);
        break;
      }

      case "undo": {
        undoCommand();
        break;
      }

      case "copy":
      case "redo":
      case "selectAll": {
        editCommand(command.kind);
        break;
      }

      default: {
        break;
      }
    }
  };

  const runPaletteChoice = (choice: PaletteChoice): void => {
    if (choice.kind === "item") {
      openFromPalette(choice.id);

      return;
    }

    // An action is a key that acts on the row focus went back to, as a menu choice is: the row looks after the keyboard itself.
    endRowWatch();

    const { run } = choice;

    switch (run.kind) {
      case "menu": {
        choose(run.choice);
        break;
      }

      case "command": {
        runCommand(run.command);
        break;
      }

      case "main": {
        api[run.call]();
        break;
      }

      case "field": {
        fieldFor(run.id, run.field);
        break;
      }

      case "draftField": {
        composerRef.current?.addField(run.field);
        break;
      }

      case "linkWindow": {
        flushEdits();
        api.linkWindows(run.id);
        break;
      }

      default: {
        break;
      }
    }
  };

  const onCommand = useEffectEvent((command: ShelfCommand) => {
    // Ignore commands from main while the quit prompt holds the shelf.
    if (status.quitPrompt !== null) {
      return;
    }

    // Keep the menu open while an edit command goes to its colour field.
    if (!(EDITS.has(command.kind) && inMenuField())) {
      setOpenMenu(null);
    }

    // ⌘K toggles the palette and the open palette's field keeps its edits; any other command closes it first and runs from where it opened.
    if (
      command.kind !== "palette" &&
      !(palette.origin !== null && EDITS.has(command.kind))
    ) {
      closePalette();
    }

    runCommand(command);
  });

  useEffect(() => api.on("command", onCommand), []);

  // Show is pressed long after its notice came: the item is found as the shelf holds it now, and one deleted or archived since leaves the shelf as it is.
  const onShow = useEffectEvent((id: ItemId) => {
    const shot = doc.items.find((item) => item.id === id);

    if (shot === undefined || isArchived(shot)) {
      toast("That item is no longer on the shelf", { duration: NOTICE_MS });

      return;
    }

    showItem({ id });
    reveal(id);
  });

  const onNotice = useEffectEvent(
    (message: string, tone: NoticeTone, show: ItemId | undefined) => {
      const row = nextNoticeRow();

      if (tone === "failed") {
        toast.error(message, { className: row, duration: NOTICE_MS });
      } else if (show !== undefined && inDetails) {
        // Details stayed open: the notice brings the item it names into view.
        toast.success(message, {
          action: {
            label: "Show",
            onClick: () => {
              onShow(show);
            },
          },
          className: row,
          duration: UNDO_VISIBLE_MS,
        });
      } else {
        toast.success(message, { className: row, duration: NOTICE_MS });
      }

      reportNoticeShown({ message, tone }, row);
    }
  );

  useEffect(
    () =>
      api.on("notice", ({ message, show, tone }) => {
        onNotice(message, tone, show);
      }),
    []
  );

  // The drawing window's Copy and Save checked items off: they fold as any check-off does, with the keyboard left where it is.
  const onCheckedOff = useEffectEvent((checked: readonly ItemId[]) => {
    checkedOff(checked, { ...listBefore(), keyboard: null });
  });

  useEffect(() => api.on("checkedOff", onCheckedOff), []);

  const onDrawn = useEffectEvent(() => {
    offerDrawn();
  });

  // A check-off's Undo waits until main's view has drawn its items checked, which only a committed render shows.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- ⌘Z's entry is added with the notice, once per check-off.
    onDrawn();
  });

  // Coming forward, the shelf is ready for a note unless something else is
  // under way (src/renderer/shelf/arrival.ts). Main says when it showed the
  // shelf; a focus without that is a window closing over the open shelf.
  const onArrival = useEffectEvent((arrival: Arrival) => {
    const active = document.activeElement;

    const on = (): KeyboardPlace["on"] => {
      if (active === null || active === document.body) {
        return "nothing";
      }

      if (active === searchRef.current) {
        return query === "" ? "emptySearch" : "search";
      }

      return isTextField(active) ? "text" : "control";
    };

    if (
      noteFieldTakesKeyboard(arrival, {
        editing: editingId !== null,
        inDetails,
        menuOpen: openMenu !== null,
        on: on(),
      })
    ) {
      composerRef.current?.focus();
    }
  });

  useEffect(() => {
    const onFocus = (): void => {
      onArrival("refocused");
    };

    window.addEventListener("focus", onFocus);

    if (document.hasFocus()) {
      onFocus();
    }

    const stopShown = api.on("shown", () => {
      onArrival("shown");
    });

    return () => {
      window.removeEventListener("focus", onFocus);
      stopShown();
    };
  }, []);

  // Elsewhere than macOS, Chromium takes Ctrl+C and Ctrl+Z as its own edit
  // commands, so the menu never sees them: outside text the page answers them.
  const onEditKey = useEffectEvent((event: KeyboardEvent) => {
    const key = event.key.toLowerCase();

    if (
      isMac ||
      event.defaultPrevented ||
      !event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      (key !== "a" && key !== "c" && key !== "z") ||
      inTextContext()
    ) {
      return;
    }

    event.preventDefault();

    const kinds = { a: "selectAll", c: "copy", z: "undo" } as const;

    onCommand({ kind: kinds[key] });
  });

  useEffect(() => {
    window.addEventListener("keydown", onEditKey);

    return () => {
      window.removeEventListener("keydown", onEditKey);
    };
  }, []);

  // A system drag of one of an item's pictures or files, from its row or its details; dropped on a section, it moves the row.
  const dragAttachment = (id: ItemId, attachmentId: AttachmentId): void => {
    flushEdits();
    drag.startDragOut(id);
    api.startAttachmentDrag({ attachmentId, id });
  };

  // What every row asks of the shelf, by item: one object for the list, so a row re-renders only when its own data changes.
  const rowActions = useRowActions({
    attachments: attachmentHandlers,
    contextMenu: (id, anchor) => {
      // On one of several picked items, the menu acts on all of them.
      const several = picks.length > 1 && picks.includes(id);

      showMenu(
        {
          ...anchor,
          target: several
            ? { ids: picks, kind: "items" }
            : { id, kind: "item", place: "row" },
        },
        id
      );

      // The menu takes the keyboard; a field keeping focus behind it would be hidden from assistive technology.
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      if (!several) {
        unpick();
        setSelectedId(id);
      }
    },
    discardChanges,
    dragAttachment,
    dragProps: drag.itemProps,
    dropProps: attachDrop.rowProps,
    edit: editInDetails,
    editText: (id, text) => {
      apply({ id, text, type: "editText" });
    },
    hide: hideShelf,
    openAttachment: (id, attachmentId) => {
      api.openAttachment({ attachmentId, id, pinMode: false, row: true });
    },
    openLink: (id, url) => {
      api.openLink({ id, url });
    },
    pick,
    reopenWindow,
    retrySave: () => {
      void retrySave();
    },
    select: (id) => {
      // Picking another item ends editing elsewhere, so Copy and the list keys act on the pick.
      if (editingId !== id) {
        setEditingId(null);

        const field = document.activeElement;

        if (field instanceof HTMLElement && isTextField(field)) {
          field.blur();
        }
      }

      unpick();
      setAnchorId(id);
      setSelectedId(id);
    },
    showDetails: openDetails,
    stopEditing: () => {
      setEditingId(null);
    },
    toggle: toggleDone,
    toggleStep: (id, step) => {
      apply({ id, stepId: step.id, type: "toggleStep" });
    },
  });

  return (
    <div
      className={cn(
        "shelf-panel text-foreground flex h-svh flex-col rounded-xl",
        dropRing(dropping, attachDrop.target, detailsItem)
      )}
      onPointerDownCapture={onPanelPointerDown}
    >
      <h1 className="sr-only">Inset Shelf</h1>
      {/* The search field fills the header, so this strip above it moves the window too. */}
      <div
        aria-hidden="true"
        className="drag-region flex h-3 shrink-0 items-end justify-center"
      >
        <span className="bg-foreground/15 h-1 w-9 rounded-full" />
      </div>
      {detailsItem === undefined ? null : (
        <DetailsView
          banner={
            <DetailsNotSaved
              entry={notSaved.get(detailsItem.id)}
              onDiscard={() => {
                discardChanges(detailsItem.id);
              }}
              status={status}
            />
          }
          attachments={{
            ...attachmentHandlers(detailsItem.id),
            attachFiles: () => {
              api.pickFilesFor(detailsItem.id);
            },
            newDrawing: () => {
              api.newDrawingFor(detailsItem.id);
            },
            pasteImage: () => {
              void pasteClipboardImage(detailsItem.id);
            },
          }}
          discarded={view.discarded}
          editing={editingId === detailsItem.id}
          item={detailsItem}
          key={detailsItem.id}
          now={now}
          onApply={apply}
          onBack={closeDetails}
          onEdit={() => {
            setEditingId(detailsItem.id);
          }}
          onHide={() => {
            hideShelf();
          }}
          onLinkWindow={() => {
            api.linkWindows(detailsItem.id);
          }}
          onMenu={(anchor) => {
            showMenu(
              {
                ...anchor,
                target: { id: detailsItem.id, kind: "item", place: "details" },
              },
              detailsItem.id
            );
          }}
          onOpenAttachment={(attachmentId, pinMode) => {
            api.openAttachment({ attachmentId, id: detailsItem.id, pinMode });
          }}
          onOpenLink={(url) => {
            api.openLink({ id: detailsItem.id, url });
          }}
          onShowFile={(attachmentId) => {
            api.showAttachmentFile({ attachmentId, id: detailsItem.id });
          }}
          onReopenWindow={(window) => {
            reopenWindow(detailsItem.id, window);
          }}
          onStopEditing={() => {
            setEditingId(null);
          }}
          onUndo={undoNewest}
          onUndoable={(entry) => {
            details.pushUndo(entry);

            // A label edit shows as it is typed; only removals need a toast to undo them.
            if (entry.kind !== "pinLabel") {
              undoableToast(removedTitle(entry), details.undo);
            }
          }}
          request={details.request}
          stepsReset={details.stepsReset}
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col" hidden={inDetails}>
        <header className="drag-region flex h-11 shrink-0 items-center gap-1 px-2">
          <SearchBar
            here={view.here}
            inputRef={searchRef}
            onChange={setQuery}
            onHide={() => {
              hideShelf();
            }}
            onLeaveDown={() => {
              const [first] = ids;

              if (first !== undefined) {
                selectItem(first);
              }
            }}
            query={query}
          />
          <ShelfMenu
            feedbackCount={status.feedbackCount}
            floatOnTop={status.floatOnTop}
            heldInPlace={status.heldInPlace}
            onChoose={choose}
          >
            <HeaderButton
              data-keeps-selection
              icon={MoreHorizontalIcon}
              label="More"
              {...coach("shelf-menu")}
            />
          </ShelfMenu>
          <HeaderButton
            icon={Cancel01Icon}
            label="Hide Shelf"
            onClick={() => {
              hideShelf();
            }}
          />
        </header>
        <Banners
          onDismissProblem={() => {
            api.dismissProblem();
          }}
          onSetUpDoubleShift={() => {
            api.setUpDoubleShift();
          }}
          onRetrySave={() => {
            void retrySave();
          }}
          status={status}
        />
        <div
          className="shelf-list min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-1 pl-2"
          ref={listRef}
          {...coach("shelf-list")}
          onContextMenu={(event) => {
            // Items and section headings open their own menus.
            if (!event.defaultPrevented) {
              event.preventDefault();
              showMenu({
                align: "start",
                height: 0,
                target: { kind: "shelf" },
                width: 0,
                x: event.clientX,
                y: event.clientY,
              });
            }
          }}
        >
          <DueSuggestions
            onChoose={(filter) => {
              setQuery(withDueFilter(query, filter));
              searchRef.current?.focus();
            }}
            query={query}
          />
          {groups.length === 0 && parseSearch(query).pendingDue === null ? (
            <NoMatches
              onClear={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              query={query}
            />
          ) : null}
          <ShelfChecklist hidden={searching} view={tutorial} />
          {firstRun ? <EmptyShelf /> : null}
          {(firstRun ? [] : groups).map((group) => {
            const open = isOpen(group.section.id);
            const rows = rowsOf(group);

            const row = (item: ShelfItem) => (
              <ItemRow
                actions={rowActions}
                copied={copiedId === item.id}
                dragging={drag.draggingId === item.id}
                dropLook={dropLook(attachDrop.target, item.id)}
                editing={editingId === item.id}
                example={examples.has(item.id)}
                item={item}
                key={item.id}
                notSaved={notSaved.get(item.id)}
                now={now}
                picked={picks.includes(item.id)}
                selected={selectedId === item.id}
              />
            );

            return (
              <section
                aria-label={group.section.name}
                data-section-id={group.section.id}
                className={cn(
                  "rounded-lg pb-1 transition-colors",
                  drag.overSectionId === group.section.id &&
                    "bg-pin/10 ring-pin/60 ring-1 ring-inset"
                )}
                key={group.section.id}
                {...drag.sectionProps(group.section.id)}
              >
                <SectionHeader
                  active={group.active}
                  collapsed={!open}
                  onMakeActive={() => {
                    apply({ id: group.section.id, type: "selectSection" });
                  }}
                  onOpenMenu={(anchor) => {
                    showMenu({
                      ...anchor,
                      target: { id: group.section.id, kind: "section" },
                    });
                  }}
                  onRename={(name) => {
                    apply({
                      id: group.section.id,
                      name,
                      type: "renameSection",
                    });
                  }}
                  onStopRenaming={() => {
                    setRenamingId(null);
                  }}
                  onToggle={() => {
                    setOpen(group.section.id, !open);
                  }}
                  renaming={renamingId === group.section.id}
                  section={group.section}
                  several={doc.sections.length > 1}
                />
                {/* Only where new items go: an empty section otherwise is just its heading. */}
                {open &&
                group.active &&
                !searching &&
                group.items.length === 0 ? (
                  <p className="text-muted-foreground/70 px-7 pb-1 text-xs">
                    New notes and captures land here
                  </p>
                ) : null}
                {open ? (
                  // One list, so a row checked off or opened again moves within it and keeps its place on the page.
                  <ul className="flex flex-col gap-1.5">
                    {[
                      ...rows.open.map(row),
                      ...(rows.done.length === 0
                        ? []
                        : [
                            <li key="done-row">
                              <DoneRow
                                count={rows.done.length}
                                expanded={rows.doneShown}
                                onToggle={
                                  searching
                                    ? null
                                    : () => {
                                        foldDone(group.section.id, rows);
                                      }
                                }
                              />
                            </li>,
                          ]),
                      ...(rows.doneShown ? rows.done.map(row) : []),
                    ]}
                  </ul>
                ) : null}
              </section>
            );
          })}
          {namingSection ? (
            <div className="flex h-9 items-center pt-1">
              <SectionNameField
                initial=""
                label="New section name"
                onCancel={() => {
                  setNamingSection(false);
                }}
                onSave={(name) => {
                  apply({ name, type: "addSection" });
                  setNamingSection(false);
                }}
              />
            </div>
          ) : null}
          <ArchiveMatchesLink
            count={archivedMatches}
            onOpen={() => {
              api.openArchive(query.trim());
            }}
          />
        </div>
      </div>
      <PointerMenu
        doc={doc}
        feedbackCount={status.feedbackCount}
        floatOnTop={status.floatOnTop}
        heldInPlace={status.heldInPlace}
        isOpener={isMenuOpener}
        menu={openMenu}
        onChoose={choose}
        onClose={() => {
          setOpenMenu(null);
        }}
        onClosed={() => {
          returnFocus(menuReturn.current);
        }}
      />
      <ConfirmDialog
        onClose={() => {
          setConfirming(null);
        }}
        request={confirming}
      />
      <QuitPromptDialog
        onAnswer={(answer) => {
          api.answerQuit(answer);
        }}
        prompt={status.quitPrompt}
      />
      <ShortcutSheet onOpenChange={setSheetOpen} open={sheetOpen} />
      <ShelfPalette
        details={detailsItem}
        keys={keys}
        now={now}
        onChoose={(choice) => {
          closePalette();
          runPaletteChoice(choice);
        }}
        onClose={closePalette}
        palette={palette}
        picked={pickedItems}
        selected={selected}
        view={view}
      />
      <HintLayer act={actTutorial} view={tutorial} />
      <Spotlight onDone={endWalk} run={tutorial.spotlight} />
      <ShelfToaster raised={!inDetails} />
      <Composer
        activeSectionId={doc.activeSectionId}
        addActions={{
          attachFiles: () => {
            api.attachFiles();
          },
          newDrawing: () => {
            api.newDrawing();
          },
          newWindowLink: () => {
            api.newWindowLink();
          },
        }}
        filtering={parseSearch(query).here}
        here={view.here}
        hidden={inDetails}
        onEscape={() => {
          hideShelf();
        }}
        onLeaveUp={() => {
          // The item just above the note field: the last one shown, past folded sections.
          const last = ids.at(-1);

          if (last !== undefined) {
            selectItem(last);
          }
        }}
        onProblem={(message) => {
          toast.error(message, { duration: NOTICE_MS });
        }}
        onSaved={({ itemId, revealed, sectionId, sectionName: savedIn }) => {
          if (revealed) {
            setOpen(sectionId, true);

            return;
          }

          // Filed in another section: the shelf stays where it is, and the notice offers the way there.
          toast.success(`Saved to ${savedIn}`, {
            action: {
              label: "Show",
              onClick: () => {
                setOpen(sectionId, true);
                requestAnimationFrame(() => {
                  selectItem(itemId);
                });
              },
            },
            duration: UNDO_VISIBLE_MS,
          });
        }}
        onSubmit={(text, here) => {
          // A note lands in the section new items go to, which opens to show it.
          setOpen(doc.activeSectionId, true);
          apply({ here, text, type: "compose" });
        }}
        ref={composerRef}
        sectionName={sectionName}
        sections={doc.sections}
      />
    </div>
  );
};

export const ShelfApp = () => {
  const view = usePushedView<ShelfView | null>(load, subscribe, null);

  return view === null ? null : (
    <HomeFolder value={view.home ?? null}>
      <KnownEditors value={view.editors ?? CODE_EDITORS}>
        <ChatLookups value={view.chatLookups ?? false}>
          <Shelf view={view} />
        </ChatLookups>
      </KnownEditors>
    </HomeFolder>
  );
};

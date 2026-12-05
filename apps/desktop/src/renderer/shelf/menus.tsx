import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@inset/ui/lib/utils";
import type { CodeEditor } from "@shared/code-editors";
import { COLOR_HEX, hexOfTag, isHexColor } from "@shared/colors";
import type { ShortcutMap } from "@shared/keybindings";
import {
  COLOR_NAMES,
  itemMenu,
  menuChoiceForKey,
  pickedMenu,
  sectionMenu,
  shelfMenuKeys,
  shelfMenu,
} from "@shared/menus";
import type {
  ItemMenuPlace,
  MenuChoice,
  MenuEntry,
  MenuKey,
} from "@shared/menus";
import { COLORS, HexColorSchema } from "@shared/shelf";
import type { HexColor, ItemId, SectionId, ShelfDoc } from "@shared/shelf";
import { use, useEffect, useRef, useState } from "react";
import type { ComponentProps, KeyboardEvent, ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSwatchItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { holdFieldInMenu } from "@/lib/menu-keys";
import {
  ANY_COLOR,
  choosesOnReturn,
  chosenColor,
  ColorChooser,
  HAIRLINE,
  UNTOUCHED,
} from "@/shared/color-popover";
import type { ColorDraft } from "@/shared/color-popover";
import { isMac } from "@/shared/platform";
import { useSavedColors } from "@/shared/saved-colors";

import { ChatLookups } from "./chat-lookups";
import { KnownEditors } from "./known-editors";
import { useShortcuts } from "./use-shortcuts";

type ColorsEntry = Extract<MenuEntry, { readonly kind: "colors" }>;

type GroupEntry = Extract<MenuEntry, { readonly kind: "group" }>;

const RING = "ring-foreground ring-offset-popover ring-2 ring-offset-1";

const SWATCH_GRID =
  "grid grid-cols-[repeat(var(--columns),minmax(0,1fr))] place-items-center gap-y-1 px-1 py-0.5";

/**
 * The presets, No Colour and the picker fill one row. Saved colours would
 * make it wider than the menu, so the swatches split into two rows instead,
 * as even as they go.
 */
const swatchColumns = (saved: number): number => {
  const swatches = COLORS.length + saved + 2;

  return saved === 0 ? swatches : Math.ceil(swatches / 2);
};

/** The colour an item's menu sets: none when it is the item's own already, so choosing it again changes nothing. */
const colorChoice = (
  entry: ColorsEntry,
  color: HexColor | null
): MenuChoice | null =>
  color === null || color === hexOfTag(entry.current)
    ? null
    : { color, id: entry.id, kind: "setColor" };

/**
 * The colours as swatches, without a heading: the presets, the
 * saved colours, No Colour, and last the one that opens the picker, which
 * shows the item's colour when it is one that isn't saved. The item's own is
 * ringed.
 */
const ColorRow = ({
  entry,
  onChoose,
  onPickColor,
}: {
  readonly entry: ColorsEntry;
  readonly onChoose: (choice: MenuChoice) => void;
  readonly onPickColor: (entry: ColorsEntry) => void;
}) => {
  const { saved } = useSavedColors();

  const custom =
    entry.current !== null &&
    isHexColor(entry.current) &&
    !saved.includes(entry.current)
      ? entry.current
      : null;

  return (
    // The swatches speak for themselves; the label is for assistive technology.
    <DropdownMenuGroup
      aria-label={entry.label}
      className={SWATCH_GRID}
      style={{ "--columns": swatchColumns(saved.length) }}
    >
      {COLORS.map((color) => (
        <DropdownMenuSwatchItem
          aria-label={COLOR_NAMES[color]}
          key={color}
          onSelect={() => {
            onChoose({ color, id: entry.id, kind: "setColor" });
          }}
          title={COLOR_NAMES[color]}
        >
          <span
            className={cn(
              "size-3.5 rounded-full bg-(--swatch)",
              entry.current === color && RING
            )}
            style={{ "--swatch": COLOR_HEX[color] }}
          />
        </DropdownMenuSwatchItem>
      ))}
      {saved.map((color) => (
        <DropdownMenuSwatchItem
          aria-label={`Saved Colour ${color.toUpperCase()}`}
          key={color}
          onSelect={() => {
            const choice = colorChoice(entry, color);

            if (choice !== null) {
              onChoose(choice);
            }
          }}
          title={color.toUpperCase()}
        >
          <span
            className={cn(
              "size-3.5 rounded-full bg-(--swatch)",
              HAIRLINE,
              entry.current === color && RING
            )}
            style={{ "--swatch": color }}
          />
        </DropdownMenuSwatchItem>
      ))}
      <DropdownMenuSwatchItem
        aria-label="No Colour"
        onSelect={() => {
          onChoose({ color: null, id: entry.id, kind: "setColor" });
        }}
        title="No Colour"
      >
        <span
          className={cn(
            "border-muted-foreground size-3.5 rounded-full border border-dashed",
            entry.current === null && RING
          )}
        />
      </DropdownMenuSwatchItem>
      <DropdownMenuSwatchItem
        aria-label="Custom Colour…"
        onSelect={(event) => {
          // The menu stays open and shows the picker instead.
          event.preventDefault();
          onPickColor(entry);
        }}
        title="Custom Colour…"
      >
        <span
          className={cn(
            "size-3.5 rounded-full",
            custom === null
              ? "bg-(image:--swatch)"
              : cn("bg-(--swatch)", HAIRLINE, RING)
          )}
          style={{ "--swatch": custom ?? ANY_COLOR }}
        />
      </DropdownMenuSwatchItem>
    </DropdownMenuGroup>
  );
};

/**
 * The picker, in place of the menu's entries. Its keys are its own: typed
 * hex letters never jump to an entry or run one, Tab moves between its
 * controls and Back, and ⌘V pastes. Return chooses, as does a click away; Escape
 * closes the menu without a colour.
 */
/** In Tab order: Back, then the picker's sliders, hex field, saved colours and bookmark. */
const PICKER_CONTROLS =
  "[data-back], [data-color-page] :is(input, button:not(:disabled), [tabindex='0'])";

/** Tab moves to the next of them, Shift+Tab to the one before, round and round; the keyboard never leaves the menu. */
const tabAround = (menu: HTMLElement, event: KeyboardEvent): void => {
  const controls = [...menu.querySelectorAll<HTMLElement>(PICKER_CONTROLS)];

  const at =
    event.target instanceof HTMLElement ? controls.indexOf(event.target) : -1;

  const next = controls.at((at + (event.shiftKey ? -1 : 1)) % controls.length);

  event.preventDefault();
  event.stopPropagation();
  next?.focus();
};

const ColorPage = ({
  draft,
  entry,
  onDraft,
  onReturn,
}: {
  readonly entry: ColorsEntry;
  readonly draft: ColorDraft;
  readonly onDraft: (draft: ColorDraft) => void;
  readonly onReturn: () => void;
}) => {
  const pane = useRef<HTMLDivElement>(null);
  // Main gives the hex field its edit keys only while it has the keyboard; on a swatch or a slider they stay held back.
  const field = useRef<(() => void) | null>(null);

  const letGoOfField = (): void => {
    field.current?.();
    field.current = null;
  };

  useEffect(() => {
    pane.current?.querySelector("input")?.focus();

    return () => {
      field.current?.();
    };
  }, []);

  return (
    // A div, not a fieldset: a fieldset's box never shrinks in the menu's column, and the picker must on a short shelf. Its keys stop here, so the menu's typeahead and entries never see them.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      aria-label="Custom Colour"
      className="flex min-h-0 w-56 flex-col px-2 pt-1 pb-2"
      data-color-page
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="group"
      onBlur={(event) => {
        if (event.target instanceof HTMLInputElement) {
          letGoOfField();
        }
      }}
      onFocus={(event) => {
        if (event.target instanceof HTMLInputElement) {
          field.current ??= holdFieldInMenu();
        }
      }}
      onKeyDown={(event) => {
        event.stopPropagation();

        if (choosesOnReturn(event)) {
          event.preventDefault();

          if (draft.kind !== "invalid") {
            onReturn();
          }
        }
      }}
      ref={pane}
    >
      <ColorChooser
        draft={draft}
        initial={HexColorSchema.parse(
          hexOfTag(entry.current) ?? COLOR_HEX.blue
        )}
        onDraft={onDraft}
      />
    </div>
  );
};

/**
 * A menu's entries. A group (the sections to move to) is one entry that
 * turns the menu into its list, since a submenu has no room beside the shelf.
 */
const Entries = ({
  entries,
  onChoose,
  onOpenGroup,
  onPickColor,
}: {
  readonly entries: readonly MenuEntry[];
  readonly onChoose: (choice: MenuChoice) => void;
  readonly onOpenGroup: (group: GroupEntry) => void;
  readonly onPickColor: (entry: ColorsEntry) => void;
}): ReactNode =>
  entries.map((entry, index) => {
    switch (entry.kind) {
      case "separator": {
        // Separators have no identity of their own; their place is stable.
        // oxlint-disable-next-line react/no-array-index-key
        return <DropdownMenuSeparator key={`separator-${index}`} />;
      }

      case "group": {
        return (
          <DropdownMenuItem
            // → opens it, as it would a submenu (MenuContent).
            data-menu-group={entry.label}
            key={entry.label}
            onSelect={(event) => {
              // The menu stays open and shows the group's entries instead.
              event.preventDefault();
              onOpenGroup(entry);
            }}
          >
            {entry.label}
            <HugeiconsIcon className="ml-auto" icon={ArrowRight01Icon} />
          </DropdownMenuItem>
        );
      }

      case "colors": {
        return (
          <ColorRow
            entry={entry}
            key="colors"
            onChoose={onChoose}
            onPickColor={onPickColor}
          />
        );
      }

      case "choice": {
        return (
          <DropdownMenuItem
            disabled={!entry.enabled}
            key={entry.label}
            onSelect={() => {
              onChoose(entry.choice);
            }}
            shortcut={entry.accelerator}
            variant={entry.destructive === true ? "destructive" : "default"}
          >
            {/* A section to move to may be too long to show whole. */}
            <span
              className="truncate"
              title={
                entry.choice.kind === "moveTo" ||
                entry.choice.kind === "moveMany"
                  ? entry.label
                  : undefined
              }
            >
              {entry.label}
            </span>
            {entry.checked === true ? (
              <HugeiconsIcon className="ml-auto" icon={Tick02Icon} />
            ) : null}
          </DropdownMenuItem>
        );
      }

      default: {
        return null;
      }
    }
  });

/** Focus stays where a choice put it (a note being edited, the note field), never back on the button with its ring. */
const keepFocus = (event: Event): void => {
  event.preventDefault();
};

/** What a menu shows in place of its entries: a group's, or an item's colour picker. */
type Page =
  | { readonly kind: "group"; readonly group: GroupEntry }
  | {
      readonly kind: "color";
      readonly entry: ColorsEntry;
      readonly draft: ColorDraft;
    };

const pageKey = (page: Page | null): string => {
  if (page === null) {
    return "";
  }

  return page.kind === "group" ? page.group.label : "color";
};

const inColorPage = (target: EventTarget): boolean =>
  target instanceof Element && target.closest("[data-color-page]") !== null;

/**
 * A menu's content, showing one group's entries, or the colour picker, in
 * place when it is opened. With `onKey`, the keys its entries show, and its
 * unseen `keys`, run them for the menu's item from any page of the menu,
 * "Move to" included, whichever entry is highlighted. Return and Space
 * choose the highlighted entry, on either page. In the picker, the keys are
 * the picker's.
 */
const MenuContent = ({
  entries,
  keys,
  onChoose,
  onClose,
  onInteractOutside,
  onKey,
  ...props
}: {
  readonly entries: readonly MenuEntry[];
  readonly keys?: readonly MenuKey[];
  readonly onChoose: (choice: MenuChoice) => void;
  /** Closes the menu without a choice, as Return in the picker does when no colour was chosen. */
  readonly onClose: () => void;
  readonly onKey?: (choice: MenuChoice) => void;
} & Omit<ComponentProps<typeof DropdownMenuContent>, "children">) => {
  const [page, setPage] = useState<Page | null>(null);

  // Set while a press on the menu's own button waits for its click.
  const stopWaitingForClick = useRef<() => void>(() => {
    // Nothing waits yet.
  });

  useEffect(
    () => () => {
      stopWaitingForClick.current();
    },
    []
  );

  /** The picker's colour, as a choice: none when it chose nothing new. */
  const picked = (): MenuChoice | null =>
    page?.kind === "color"
      ? colorChoice(page.entry, chosenColor(page.draft))
      : null;

  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Tab" && page?.kind === "color") {
      tabAround(event.currentTarget, event);

      return;
    }

    if (inColorPage(event.target)) {
      return;
    }

    if (event.key === "ArrowLeft" && page !== null) {
      event.preventDefault();
      event.stopPropagation();
      setPage(null);

      return;
    }

    // → belongs to "Move to" while it is highlighted or open: it opens the list.
    const highlighted =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-menu-group]")?.dataset
            .menuGroup
        : undefined;

    if (
      event.key === "ArrowRight" &&
      (page?.kind === "group" || highlighted !== undefined)
    ) {
      event.preventDefault();
      event.stopPropagation();
      setPage((current) => {
        const group = entries.find(
          (entry): entry is GroupEntry =>
            entry.kind === "group" && entry.label === highlighted
        );

        return (
          current ?? (group === undefined ? null : { group, kind: "group" })
        );
      });

      return;
    }

    const choice =
      onKey === undefined
        ? null
        : menuChoiceForKey(entries, event, isMac, keys);

    if (choice !== null) {
      event.preventDefault();
      event.stopPropagation();
      onKey?.(choice);
    }
  };

  const openGroup = (group: GroupEntry): void => {
    setPage({ group, kind: "group" });
  };

  const openColor = (entry: ColorsEntry): void => {
    setPage({ draft: UNTOUCHED, entry, kind: "color" });
  };

  return (
    <DropdownMenuContent
      // Each page places itself again, so a taller page never ends up clipped.
      key={pageKey(page)}
      // The picker's saturation area gives way where the menu has little height.
      className={page?.kind === "color" ? "flex flex-col" : undefined}
      onCloseAutoFocus={keepFocus}
      // A press away from the picker chooses its colour, as Return does. Focus leaving never does, and Escape never reaches here.
      onInteractOutside={(event) => {
        onInteractOutside?.(event);

        // Focus leaving never chooses: it follows a press, even the one on ⋯ that waits for its click.
        if (event.detail.originalEvent.type !== "pointerdown") {
          return;
        }

        // A new press: one dragged off ⋯ before it never clicks.
        stopWaitingForClick.current();

        const choice = picked();

        if (choice === null) {
          return;
        }

        if (!event.defaultPrevented) {
          onChoose(choice);

          return;
        }

        // The menu's own button stays it, and its click closes the menu: the colour is kept then, and never for a press dragged off it.
        const button =
          event.target instanceof Element
            ? (event.target.closest("button") ?? event.target)
            : null;

        const choose = (): void => {
          onChoose(choice);
        };

        button?.addEventListener("click", choose, { once: true });
        stopWaitingForClick.current = () => {
          button?.removeEventListener("click", choose);
        };
      }}
      onKeyDownCapture={onKeyDownCapture}
      // A press in the menu means a press on ⋯ before it was let go of somewhere else, and never clicks it.
      onPointerDownCapture={() => {
        stopWaitingForClick.current();
      }}
      {...props}
    >
      {page === null ? (
        <Entries
          entries={entries}
          onChoose={onChoose}
          onOpenGroup={openGroup}
          onPickColor={openColor}
        />
      ) : (
        <>
          <DropdownMenuItem
            data-back
            onSelect={(event) => {
              event.preventDefault();
              setPage(null);
            }}
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} />
            Back
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {page.kind === "group" ? (
            <>
              <DropdownMenuLabel>{page.group.label}</DropdownMenuLabel>
              <Entries
                entries={page.group.entries}
                onChoose={onChoose}
                onOpenGroup={openGroup}
                onPickColor={openColor}
              />
            </>
          ) : (
            <ColorPage
              draft={page.draft}
              entry={page.entry}
              onDraft={(draft) => {
                setPage({ ...page, draft });
              }}
              onReturn={() => {
                const choice = picked();

                if (choice !== null) {
                  onChoose(choice);
                }

                onClose();
              }}
            />
          )}
        </>
      )}
    </DropdownMenuContent>
  );
};

/** Where a menu opens: under a ⋯ button, or at the pointer for a right-click (no size). */
export interface MenuAnchor {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly align: "start" | "end";
}

/** What a right-click was on. */
export type MenuTarget =
  | {
      readonly kind: "item";
      readonly id: ItemId;
      readonly place: ItemMenuPlace;
    }
  | { readonly kind: "items"; readonly ids: readonly ItemId[] }
  | { readonly kind: "section"; readonly id: SectionId }
  | { readonly kind: "shelf" };

export interface OpenMenu extends MenuAnchor {
  readonly target: MenuTarget;
}

/** Without a menu bar, the shelf's own menu holds Float on Top and Help. */
const windowMenu = (floatOnTop: boolean, feedbackCount: number) =>
  isMac ? null : { feedbackCount, floatOnTop };

/** The entries for a target, or null once it is gone. */
const entriesFor = (
  target: MenuTarget,
  doc: ShelfDoc,
  floatOnTop: boolean,
  heldInPlace: boolean,
  feedbackCount: number,
  keys: ShortcutMap,
  editors: readonly CodeEditor[],
  chatLookups: boolean
): readonly MenuEntry[] | null => {
  if (target.kind === "shelf") {
    return shelfMenu(windowMenu(floatOnTop, feedbackCount), keys, heldInPlace);
  }

  if (target.kind === "items") {
    const items = doc.items.filter((item) => target.ids.includes(item.id));

    return items.length === 0 ? null : pickedMenu(items, doc, keys);
  }

  if (target.kind === "section") {
    const section = doc.sections.find(
      (candidate) => candidate.id === target.id
    );

    return section === undefined ? null : sectionMenu(section, doc);
  }

  const item = doc.items.find((candidate) => candidate.id === target.id);

  return item === undefined
    ? null
    : itemMenu(item, doc, isMac, target.place, keys, editors, chatLookups);
};

/**
 * One menu for every right-click and every item's ⋯, opened at an anchor the
 * shelf reports. Not modal, so a dialog it opens (deleting a section) never
 * leaves the page unclickable. An item's menu belongs to its item: the keys
 * it shows act on that item while it is open, never on another one, and the
 * shelf puts focus back (`onClosed`) once it has gone.
 */
export const PointerMenu = ({
  doc,
  feedbackCount = 0,
  floatOnTop,
  heldInPlace,
  isOpener,
  menu,
  onChoose,
  onClose,
  onClosed,
}: {
  readonly menu: OpenMenu | null;
  readonly doc: ShelfDoc;
  readonly floatOnTop: boolean;
  readonly heldInPlace: boolean;
  /** Feedback notes waiting to go, shown on Send Feedback… (Windows). */
  readonly feedbackCount?: number;
  /** Whether the button opened the menu: a press on it is not one outside, and its click closes the menu. */
  readonly isOpener: (button: Element | null) => boolean;
  readonly onChoose: (choice: MenuChoice) => void;
  readonly onClose: () => void;
  /** The menu has left the page, by Escape, a click elsewhere or a choice. */
  readonly onClosed: () => void;
}) => {
  const keys = useShortcuts();
  const editors = use(KnownEditors);
  const chatLookups = use(ChatLookups);

  const entries =
    menu === null
      ? null
      : entriesFor(
          menu.target,
          doc,
          floatOnTop,
          heldInPlace,
          feedbackCount,
          keys,
          editors,
          chatLookups
        );

  const onKey = (choice: MenuChoice): void => {
    onChoose(choice);
    onClose();
  };

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open={entries !== null}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed top-(--y) left-(--x) h-(--h) w-(--w)"
          style={{
            "--h": `${menu?.height ?? 0}px`,
            "--w": `${menu?.width ?? 0}px`,
            "--x": `${menu?.x ?? 0}px`,
            "--y": `${menu?.y ?? 0}px`,
          }}
        />
      </DropdownMenuTrigger>
      {entries === null ? null : (
        <MenuContent
          align={menu?.align ?? "start"}
          entries={entries}
          keys={menu?.target.kind === "shelf" ? shelfMenuKeys(keys) : undefined}
          // A new target starts on the first page of its menu.
          key={
            menu === null
              ? ""
              : `${menu.target.kind}-${"id" in menu.target ? menu.target.id : ""}-${menu.x}-${menu.y}`
          }
          onChoose={onChoose}
          onClose={onClose}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onClosed();
          }}
          // Both the press and the focus it gives the button would close the menu.
          onInteractOutside={(event) => {
            const { target } = event;

            if (
              isOpener(
                target instanceof Element ? target.closest("button") : null
              )
            ) {
              event.preventDefault();
            }
          }}
          onKey={onKey}
          // A quick right-click lets go over the menu while it slides in under the pointer; that never chooses an entry.
          onPointerUpCapture={(event) => {
            if (event.button === 2) {
              event.stopPropagation();
            }
          }}
          sideOffset={menu?.height === 0 ? 2 : 4}
        />
      )}
    </DropdownMenu>
  );
};

/**
 * The ⋯ at the top: start a section, Settings, and on Windows Float on Top
 * and Help. Not modal, like the right-click menu, so the new section's name
 * field takes the keyboard while the menu fades out.
 */
export const ShelfMenu = ({
  children,
  feedbackCount = 0,
  floatOnTop,
  heldInPlace,
  onChoose,
}: {
  readonly children: ReactNode;
  readonly floatOnTop: boolean;
  readonly heldInPlace: boolean;
  /** Feedback notes waiting to go, shown on Send Feedback… (Windows). */
  readonly feedbackCount?: number;
  readonly onChoose: (choice: MenuChoice) => void;
}) => {
  const keys = useShortcuts();
  const [open, setOpen] = useState(false);

  return (
    <DropdownMenu modal={false} onOpenChange={setOpen} open={open}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <MenuContent
        align="end"
        entries={shelfMenu(
          windowMenu(floatOnTop, feedbackCount),
          keys,
          heldInPlace
        )}
        keys={shelfMenuKeys(keys)}
        onChoose={onChoose}
        onClose={() => {
          setOpen(false);
        }}
        // Focus stays where a choice or a press put it. Left on the page, it goes back to ⋯, so no key acts on the selection and picks ⋯ kept.
        onCloseAutoFocus={(event) => {
          if (document.activeElement !== document.body) {
            event.preventDefault();
          }
        }}
        onKey={(choice) => {
          setOpen(false);
          onChoose(choice);
        }}
      />
    </DropdownMenu>
  );
};

export interface AddActions {
  readonly attachFiles: () => void;
  readonly newDrawing: () => void;
  readonly newWindowLink: () => void;
  /** Quick Capture links windows to the note it holds: "Link Window…" there, "New Window Link…" elsewhere. */
  readonly newWindowLinkLabel?: string;
  /** Only where a screenshot can be taken from the card (Quick Capture). */
  readonly takeScreenshot?: () => void;
  /** Only where the note can carry details before it is saved (Quick Capture). */
  readonly details?: {
    readonly description: () => void;
    readonly due: () => void;
    readonly steps: () => void;
  };
}

/** The "+" in the note field opens upward, above the field, so it never covers it; closing it goes back to the field. */
export const AddMenu = ({
  actions,
  children,
  onClosed,
}: {
  readonly actions: AddActions;
  readonly children: ReactNode;
  readonly onClosed: () => void;
}) => {
  const keys = useShortcuts();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        side="top"
      >
        <DropdownMenuItem
          onSelect={() => {
            actions.attachFiles();
          }}
          shortcut={keys.attachFiles ?? undefined}
        >
          Attach Files
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            actions.newDrawing();
          }}
          shortcut={keys.newDrawing ?? undefined}
        >
          New Drawing
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            actions.newWindowLink();
          }}
          shortcut={keys.newWindowLink ?? undefined}
        >
          New Window Link…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

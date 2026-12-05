import {
  ArrowUpRight01Icon,
  CircleIcon,
  Copy01Icon,
  Cursor01Icon,
  Delete02Icon,
  Location01Icon,
  MinusSignIcon,
  SlashIcon,
  PencilIcon,
  PlusSignIcon,
  Redo02Icon,
  SquareIcon,
  TextIcon,
  Tick02Icon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@inset/ui/components/button";
import { cn } from "@inset/ui/lib/utils";
import { isHexColor } from "@shared/colors";
import { HexColorSchema } from "@shared/shelf";
import type { HexColor } from "@shared/shelf";
import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Kbd } from "@/components/ui/kbd";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ANY_COLOR, ColorPopover, HAIRLINE } from "@/shared/color-popover";
import { useSavedColors } from "@/shared/saved-colors";
import type { SavedColors } from "@/shared/saved-colors";
import { coach } from "@/tutorial/anchors";

import { inkColor } from "./render";
import type { Shown } from "./selection";
import { COLORS, SIZES, STROKES, TOOLS } from "./sketch";
import type { Color, Ink, Size, Stroke, Tool } from "./sketch";
import {
  REDO_KEYS,
  RESET_ZOOM_KEYS,
  SAVE_KEYS,
  TOOL_KEYS,
  UNDO_KEYS,
  ZOOM_IN_KEYS,
  ZOOM_OUT_KEYS,
} from "./use-drawing-keys";

const TOOL_LABEL: Readonly<Record<Tool, string>> = {
  arrow: "Arrow",
  ellipse: "Ellipse",
  line: "Line",
  pen: "Pen",
  pin: "Pin",
  rect: "Rectangle",
  select: "Select",
  text: "Text",
};

const TOOL_ICON: Readonly<Record<Tool, typeof PencilIcon>> = {
  arrow: ArrowUpRight01Icon,
  ellipse: CircleIcon,
  line: SlashIcon,
  pen: PencilIcon,
  pin: Location01Icon,
  rect: SquareIcon,
  select: Cursor01Icon,
  text: TextIcon,
};

const COLOR_LABEL: Readonly<Record<Color, string>> = {
  blue: "Blue",
  green: "Green",
  ink: "Ink",
  orange: "Orange",
  red: "Red",
};

const SIZE_LABEL: Readonly<Record<Size, string>> = {
  l: "Large",
  m: "Medium",
  s: "Small",
  xl: "Extra Large",
};

/** What the text size button shows, as in Excalidraw. */
const SIZE_LETTERS: Readonly<Record<Size, string>> = {
  l: "L",
  m: "M",
  s: "S",
  xl: "XL",
};

const STROKE_LABEL: Readonly<Record<Stroke, string>> = {
  bold: "Bold",
  extra: "Extra Bold",
  thin: "Thin",
};

/** Each stroke as a line of its thickness, 1 : 2 : 4 as on the page. */
const STROKE_LINE: Readonly<Record<Stroke, string>> = {
  bold: "h-0.5",
  extra: "h-1",
  thin: "h-px",
};

const StrokeLine = ({ stroke }: { readonly stroke: Stroke | null }) => (
  <span
    aria-hidden
    className={cn(
      "w-4 rounded-full",
      // No stroke when the selection mixes them, or one is in between: an empty line.
      stroke === null
        ? "border-foreground/40 h-0.5 border border-dashed"
        : ["bg-foreground", STROKE_LINE[stroke]]
    )}
  />
);

const STROKE_LINES: Readonly<Record<Stroke, ReactNode>> = {
  bold: <StrokeLine stroke="bold" />,
  extra: <StrokeLine stroke="extra" />,
  thin: <StrokeLine stroke="thin" />,
};

/** The text size as a letter at the weight and colour of the line icons beside it; a dash when there is none. */
const SizeLetters = ({ size }: { readonly size: Size | null }) => (
  <span aria-hidden className="text-sm leading-none font-light">
    {size === null ? "–" : SIZE_LETTERS[size]}
  </span>
);

export interface ToolbarProps {
  readonly tool: Tool;
  /** The ink shown: the selection's, or the next mark's; null when the selection mixes them. */
  readonly color: Ink | null;
  /** The stroke width and text size pickers, each hidden when null. */
  readonly stroke: Shown<Stroke> | null;
  readonly size: Shown<Size> | null;
  readonly dark: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canClear: boolean;
  /** There is something to save, and no save is under way. */
  readonly canSave: boolean;
  /** Its save or a quit is under way: nothing can change the marks (Round 8). */
  readonly locked: boolean;
  readonly onTool: (tool: Tool) => void;
  readonly onColor: (color: Ink) => void;
  /** The custom colour picker or a saved colour's menu opens; the picker reports what it chose through `onColor`. */
  readonly onOverlayOpen: () => void;
  /** The picker or menu has closed, whether or not it chose anything. */
  readonly onOverlayClose: () => void;
  readonly onStroke: (stroke: Stroke) => void;
  readonly onSize: (size: Size) => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onClear: () => void;
  readonly onSave: () => void;
  readonly onCopyAndSave: () => void;
}

const Tip = ({
  children,
  keys,
  label,
  side = "top",
}: {
  readonly label: string;
  readonly keys?: string;
  readonly side?: "top" | "bottom";
  readonly children: ReactNode;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent side={side}>
      {label}
      {keys === undefined ? null : <Kbd>{keys}</Kbd>}
    </TooltipContent>
  </Tooltip>
);

/** The glass pill the drawing's controls float in over the page. */
const PILL =
  "bg-background/70 border-foreground/10 flex items-center gap-0.5 rounded-xl border p-1 shadow-sm backdrop-blur-xl backdrop-saturate-150";

const Divider = () => (
  <div aria-hidden className="bg-border mx-1 h-5 w-px max-[760px]:mx-0.5" />
);

/** Inks, strokes and sizes restyle what is selected or being typed, so a click on them leaves focus, and with it the selection, where it is. */
const keepFocus = (event: MouseEvent): void => {
  event.preventDefault();
};

/** Swatches sit closer than the other buttons, as one palette, so a full row of saved colours still fits the smallest window. */
const SWATCH_BUTTON = "w-6";

const SWATCH =
  "ring-offset-background group-aria-pressed/button:ring-foreground/40 size-4 rounded-full group-aria-pressed/button:ring-2 group-aria-pressed/button:ring-offset-1";

type OverlayProps = Pick<
  ToolbarProps,
  "locked" | "onOverlayOpen" | "onOverlayClose"
>;

/** A saved colour, kept in the toolbar; its right-click menu removes it from the saved colours. */
const SavedInk = ({
  color,
  locked,
  onColor,
  onDrop,
  onOverlayClose,
  onOverlayOpen,
  pressed,
}: OverlayProps & {
  readonly color: HexColor;
  readonly pressed: boolean;
  readonly onColor: (color: HexColor) => void;
  readonly onDrop: (color: HexColor) => void;
}) => {
  const label = `Saved Colour ${color.toUpperCase()}`;

  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) {
          onOverlayOpen();
        } else {
          onOverlayClose();
        }
      }}
    >
      <Tip label={label}>
        <ContextMenuTrigger asChild disabled={locked}>
          <Button
            aria-label={label}
            className={SWATCH_BUTTON}
            data-swatch
            aria-pressed={pressed}
            disabled={locked}
            onClick={() => {
              onColor(color);
            }}
            onMouseDown={keepFocus}
            size="icon-sm"
            variant="ghost"
          >
            <span
              className={cn(SWATCH, HAIRLINE, "bg-(--swatch)")}
              style={{ "--swatch": color }}
            />
          </Button>
        </ContextMenuTrigger>
      </Tip>
      <ContextMenuContent>
        <ContextMenuItem
          onSelect={() => {
            onDrop(color);
          }}
        >
          Remove from Saved
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
};

/** The last swatch: any colour, from a picker above it, where colours are saved. It shows the colour when the ink is one that isn't saved. */
const CustomInk = ({
  color,
  dark,
  locked,
  onColor,
  onOverlayClose,
  onOverlayOpen,
  saved,
}: OverlayProps &
  Pick<ToolbarProps, "color" | "dark" | "onColor"> & {
    readonly saved: SavedColors;
  }) => {
  const [open, setOpen] = useState(false);

  const custom: HexColor | null =
    color !== null && isHexColor(color) && !saved.includes(color)
      ? color
      : null;

  return (
    <ColorPopover
      initial={HexColorSchema.parse(inkColor(color ?? "ink", dark))}
      modal
      onClose={(chosen) => {
        setOpen(false);
        onOverlayClose();

        if (chosen !== null) {
          onColor(chosen);
        }
      }}
      onOpen={() => {
        onOverlayOpen();
        setOpen(true);
      }}
      open={open}
      side="top"
    >
      <Tip label="Custom Colour">
        <PopoverTrigger asChild>
          <Button
            aria-label="Custom Colour"
            className={SWATCH_BUTTON}
            data-swatch
            aria-pressed={custom !== null}
            disabled={locked}
            onMouseDown={keepFocus}
            size="icon-sm"
            variant="ghost"
          >
            <span
              className={cn(
                SWATCH,
                custom === null
                  ? "bg-(image:--swatch)"
                  : cn(HAIRLINE, "bg-(--swatch)")
              )}
              style={{ "--swatch": custom ?? ANY_COLOR }}
            />
          </Button>
        </PopoverTrigger>
      </Tip>
    </ColorPopover>
  );
};

/** Where focus may go and keep the selection, and the words being typed, though it is outside the page and its toolbar. */
export const KEEPS_SELECTION = "[data-keeps-selection]";

/** The toolbar's pickers, the stroke, the text size and the custom colour: keys there, the menu bar's too, are the picker's own. */
const PICKER = '[data-slot="popover-content"]';

/** The pickers and a saved colour's right-click menu: the menu bar's edits leave the marks alone while focus is in one. */
export const OVERLAY = `${PICKER}, [data-slot="context-menu-content"]`;

interface PresetPickerProps<T extends string> {
  /** The button's name and tip, and the picker's. */
  readonly label: string;
  readonly presets: readonly T[];
  readonly names: Readonly<Record<T, string>>;
  /** The one shown; null when the marks it restyles differ, or one is in between. */
  readonly value: T | null;
  /** Where focus goes in the picker opened from the keyboard when none is shown. */
  readonly fallback: T;
  readonly locked: boolean;
  readonly onPick: (value: T) => void;
  /** What the button shows for the value. */
  readonly face: ReactNode;
  /** Each preset as the picker shows it, in a row: a line for each stroke. Without them, a list of their names. */
  readonly faces?: Readonly<Record<T, ReactNode>>;
}

/**
 * A toolbar button that shows a preset and opens the presets above it: the
 * stroke width and the text size. A click leaves focus where it was, so the
 * words being typed or the selection take the preset picked; opened from
 * the keyboard, focus moves to the preset shown and goes back to the button
 * when it closes. Opened over words being typed, Tab moves from them to the
 * preset shown, and focus goes back to them when it closes.
 */
const PresetPicker = <T extends string>({
  face,
  fallback,
  label,
  faces,
  locked,
  names,
  onPick,
  presets,
  value,
}: PresetPickerProps<T>) => {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLInputElement | null>(null);

  // While the presets are open over words being typed, Tab in the words moves to the preset shown.
  useEffect(() => {
    const intoPresets = (event: KeyboardEvent): void => {
      if (
        event.key === "Tab" &&
        !event.shiftKey &&
        !event.isComposing &&
        words.current !== null &&
        event.target === words.current
      ) {
        event.preventDefault();
        current.current?.focus();
      }
    };

    if (open) {
      document.addEventListener("keydown", intoPresets, true);
    }

    return () => {
      document.removeEventListener("keydown", intoPresets, true);
    };
  }, [open]);

  // A save or quit locks the marks: the picker closes, as the button disables.
  if (locked && open) {
    setOpen(false);
  }

  // Focus in the presets goes back to the words they opened over, or the button, before they go, so it never drops out of the drawing on the way and lets go of the selection. Focus already gone, as to the other picker, stays where it went.
  const close = (): void => {
    if (picker.current?.contains(document.activeElement) === true) {
      (words.current?.isConnected === true
        ? words.current
        : trigger.current
      )?.focus();
    }

    setOpen(false);
  };

  return (
    <Popover
      onOpenChange={(next) => {
        if (next) {
          setOpen(true);
        } else {
          close();
        }
      }}
      open={open}
    >
      <Tip label={label}>
        <PopoverTrigger asChild>
          <Button
            // No preset when the marks mix them, or one is in between.
            aria-label={value === null ? label : `${label}: ${names[value]}`}
            disabled={locked}
            onMouseDown={keepFocus}
            ref={trigger}
            size="icon-sm"
            variant="ghost"
          >
            {face}
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent
        aria-label={label}
        className={cn("gap-0.5 p-1", faces !== undefined && "flex-row")}
        data-keeps-selection
        onCloseAutoFocus={(event) => {
          event.preventDefault();
        }}
        // Keys in the picker are its own, never the window's shortcuts.
        onKeyDown={(event) => {
          event.stopPropagation();
        }}
        onEscapeKeyDown={(event) => {
          // Only the picker closes: open words stay open.
          event.stopPropagation();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const focused = document.activeElement;

          words.current = focused instanceof HTMLInputElement ? focused : null;

          // Opened from the keyboard, focus goes to the preset shown; so does focus in the other picker, which goes as this one opens.
          if (
            focused !== null &&
            (focused === trigger.current || focused.closest(PICKER) !== null)
          ) {
            current.current?.focus();
          }
        }}
        ref={picker}
        side="top"
        size="fit"
      >
        {presets.map((each) => (
          <Button
            aria-label={names[each]}
            aria-pressed={each === value}
            className={faces === undefined ? "justify-start" : undefined}
            // Disabled as the lock comes, though the presets are still closing: Space let go on one then picks nothing.
            disabled={locked}
            key={each}
            onClick={() => {
              onPick(each);
              close();
            }}
            onMouseDown={keepFocus}
            ref={each === (value ?? fallback) ? current : undefined}
            size={faces === undefined ? "sm" : "icon-sm"}
            variant={each === value ? "secondary" : "ghost"}
          >
            {faces === undefined ? names[each] : faces[each]}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
};

/** The floating pill under the page: tools, inks, stroke and text size, history, and saving to the shelf. */
export const Toolbar = ({
  canClear,
  canRedo,
  canSave,
  canUndo,
  color,
  dark,
  locked,
  onClear,
  onColor,
  onCopyAndSave,
  onOverlayClose,
  onOverlayOpen,
  onRedo,
  onSave,
  onSize,
  onStroke,
  onTool,
  onUndo,
  size,
  stroke,
  tool,
}: ToolbarProps) => {
  const { saved, unsave } = useSavedColors();

  return (
    <div
      aria-label="Drawing tools"
      // Below 760 wide, where the widest toolbar (three saved colours, both size buttons) would reach the edges, the buttons draw smaller, so every tool still fits on one line.
      className={cn(
        PILL,
        "max-[760px]:gap-0 max-[760px]:[&>[data-swatch]]:w-5.5 max-[760px]:[&>button]:size-6.5"
      )}
      role="toolbar"
    >
      {TOOLS.map((each) => (
        <Tip key={each} keys={TOOL_KEYS[each]} label={TOOL_LABEL[each]}>
          <Button
            aria-label={TOOL_LABEL[each]}
            {...(each === "pin" ? coach("pin-tool") : {})}
            disabled={locked}
            aria-pressed={each === tool}
            onClick={() => {
              onTool(each);
            }}
            size="icon-sm"
            variant={each === tool ? "secondary" : "ghost"}
          >
            <HugeiconsIcon icon={TOOL_ICON[each]} />
          </Button>
        </Tip>
      ))}
      <Divider />
      {COLORS.map((each) => (
        <Tip key={each} label={COLOR_LABEL[each]}>
          <Button
            aria-label={COLOR_LABEL[each]}
            className={SWATCH_BUTTON}
            data-swatch
            disabled={locked}
            aria-pressed={each === color}
            onClick={() => {
              onColor(each);
            }}
            onMouseDown={keepFocus}
            size="icon-sm"
            variant="ghost"
          >
            <span
              className={cn(SWATCH, "bg-(--swatch)")}
              style={{ "--swatch": inkColor(each, dark) }}
            />
          </Button>
        </Tip>
      ))}
      {saved.map((each) => (
        <SavedInk
          color={each}
          key={each}
          locked={locked}
          onColor={onColor}
          onDrop={unsave}
          onOverlayClose={onOverlayClose}
          onOverlayOpen={onOverlayOpen}
          pressed={each === color}
        />
      ))}
      <CustomInk
        color={color}
        dark={dark}
        locked={locked}
        onColor={onColor}
        onOverlayClose={onOverlayClose}
        onOverlayOpen={onOverlayOpen}
        saved={saved}
      />
      {/* The stroke width for lines, pen strokes and shapes, the text size for text: both for a mix. */}
      {stroke === null ? null : (
        <PresetPicker
          face={<StrokeLine stroke={stroke.value} />}
          fallback="bold"
          label="Stroke Width"
          locked={locked}
          names={STROKE_LABEL}
          onPick={onStroke}
          faces={STROKE_LINES}
          presets={STROKES}
          value={stroke.value}
        />
      )}
      {size === null ? null : (
        <PresetPicker
          face={<SizeLetters size={size.value} />}
          fallback="m"
          label="Text Size"
          locked={locked}
          names={SIZE_LABEL}
          onPick={onSize}
          presets={SIZES}
          value={size.value}
        />
      )}
      <Divider />
      <Tip keys={UNDO_KEYS} label="Undo">
        <Button
          aria-label="Undo"
          disabled={locked || !canUndo}
          onClick={onUndo}
          size="icon-sm"
          variant="ghost"
        >
          <HugeiconsIcon icon={Undo02Icon} />
        </Button>
      </Tip>
      <Tip keys={REDO_KEYS} label="Redo">
        <Button
          aria-label="Redo"
          disabled={locked || !canRedo}
          onClick={onRedo}
          size="icon-sm"
          variant="ghost"
        >
          <HugeiconsIcon icon={Redo02Icon} />
        </Button>
      </Tip>
      <Tip label="Clear">
        <Button
          aria-label="Clear"
          disabled={locked || !canClear}
          onClick={onClear}
          size="icon-sm"
          variant="ghost"
        >
          <HugeiconsIcon icon={Delete02Icon} />
        </Button>
      </Tip>
      <Divider />
      <Tip label="Copy and Save">
        <Button
          aria-label="Copy and Save"
          disabled={locked || !canSave}
          onClick={onCopyAndSave}
          size="icon-sm"
          variant="ghost"
        >
          <HugeiconsIcon icon={Copy01Icon} />
        </Button>
      </Tip>
      <Tip keys={SAVE_KEYS} label="Save">
        <Button
          aria-label="Save"
          disabled={locked || !canSave}
          onClick={onSave}
          size="icon-sm"
        >
          <HugeiconsIcon icon={Tick02Icon} />
        </Button>
      </Tip>
    </div>
  );
};

export interface ZoomControlProps {
  /** How large the drawing shows, as a percentage of its own size. */
  readonly percent: number;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onReset: () => void;
  /** Where its tips show: below it at the top of the page, so they never cover the window's header. */
  readonly tipSide: "top" | "bottom";
}

/** Excalidraw's zoom buttons, in the page's corner: out, the size (a click resets it), in. */
export const ZoomControl = ({
  onReset,
  onZoomIn,
  onZoomOut,
  percent,
  tipSide,
}: ZoomControlProps) => (
  <div aria-label="Zoom" className={PILL} role="toolbar">
    <Tip keys={ZOOM_OUT_KEYS} label="Zoom Out" side={tipSide}>
      <Button
        aria-label="Zoom Out"
        onClick={onZoomOut}
        onMouseDown={keepFocus}
        size="icon-sm"
        variant="ghost"
      >
        <HugeiconsIcon icon={MinusSignIcon} />
      </Button>
    </Tip>
    <Tip keys={RESET_ZOOM_KEYS} label="Reset Zoom" side={tipSide}>
      <Button
        aria-label={`Zoom ${percent}%, reset`}
        data-zoom={percent}
        onClick={onReset}
        onMouseDown={keepFocus}
        size="sm"
        variant="ghost"
      >
        {/* Wide enough for 3000%, so the buttons beside it stay put as it zooms. */}
        <span className="min-w-10 tabular-nums">{percent}%</span>
      </Button>
    </Tip>
    <Tip keys={ZOOM_IN_KEYS} label="Zoom In" side={tipSide}>
      <Button
        aria-label="Zoom In"
        onClick={onZoomIn}
        onMouseDown={keepFocus}
        size="icon-sm"
        variant="ghost"
      >
        <HugeiconsIcon icon={PlusSignIcon} />
      </Button>
    </Tip>
  </div>
);

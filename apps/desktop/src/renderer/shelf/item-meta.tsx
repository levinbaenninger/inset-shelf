import {
  AppWindowIcon,
  Calendar03Icon,
  CheckListIcon,
  Location01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@inset/ui/components/button";
import { cn } from "@inset/ui/lib/utils";
import {
  dateText,
  DUE_CHOICE_LABEL,
  DUE_CHOICES,
  dueBucket,
  dueFor,
  dueText,
  isoDay,
  parseDay,
  weekStartDay,
} from "@shared/due";
import type { DueBucket } from "@shared/due";
import { insetUrl } from "@shared/inset-url";
import type { Pin, ShelfItem, Step, WindowRef } from "@shared/shelf";
import { reopenLabel as sharedReopenLabel } from "@shared/window-reopen";
import { windowName } from "@shared/window-title";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";

import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Truncated } from "@/shared/clamp";
import { PinGlyph } from "@/shared/pin-marker";
import { isMac } from "@/shared/platform";

import {
  filledSteps,
  rowParts,
  WINDOW_STRIP,
  windowsThatFit,
} from "./row-parts";
import type { RowBadge } from "./row-parts";

export { filledSteps } from "./row-parts";

const BADGE_TONE: Readonly<Record<DueBucket | "plain", string>> = {
  later: "bg-foreground/[0.06] text-muted-foreground",
  overdue: "bg-destructive/12 text-destructive",
  plain: "bg-foreground/[0.06] text-muted-foreground",
  today: "bg-pin/14 text-pin-ink dark:bg-pin/22",
  week: "bg-foreground/[0.06] text-muted-foreground",
};

/** The Due chip's tint: red once overdue, the accent when due today. */
export const dueTone = (due: string, now: Date): string =>
  BADGE_TONE[dueBucket(due, now)];

/** A small rounded tag, the one chip style the shelf uses for metadata. */
export const Badge = ({
  children,
  className,
  icon,
  label,
  tone = "plain",
}: {
  readonly children: ReactNode;
  readonly icon: typeof Calendar03Icon;
  /** Said by assistive technology in place of the terse text. */
  readonly label: string;
  readonly tone?: DueBucket | "plain";
  readonly className?: string;
}) => (
  <span
    className={cn(
      "inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs leading-none font-medium whitespace-nowrap tabular-nums",
      BADGE_TONE[tone],
      className
    )}
    title={label}
  >
    <HugeiconsIcon
      aria-hidden="true"
      className="shrink-0"
      icon={icon}
      size={11}
      strokeWidth={2}
    />
    <span aria-hidden="true">{children}</span>
    <span className="sr-only">{label}</span>
  </span>
);

/** The Due chip as said aloud: the full date, not only the relative word. */
export const dueLabel = (due: string, now: Date): string => {
  const day = parseDay(due);
  const date = day === null ? due : dateText(day, now, { weekday: true });

  return dueBucket(due, now) === "overdue"
    ? `Overdue, was due ${date}`
    : `Due ${dueText(due, now)}, ${date}`;
};

/**
 * The Due chip on a row: "Overdue" in red once overdue, the day in the
 * accent when due today, else the day. Its title and label give the date.
 */
export const DueBadge = ({
  due,
  now,
}: {
  readonly due: string;
  readonly now: Date;
}) => (
  <Badge
    icon={Calendar03Icon}
    label={dueLabel(due, now)}
    tone={dueBucket(due, now)}
  >
    {dueBucket(due, now) === "overdue" ? "Overdue" : dueText(due, now)}
  </Badge>
);

/** The counted badges: an icon, the number, and the words said aloud. */
const COUNTED = {
  pins: { icon: Location01Icon, many: "pins", one: "pin" },
  windows: {
    icon: AppWindowIcon,
    many: "linked windows",
    one: "linked window",
  },
} as const;

const badgeNode = (badge: RowBadge, now: Date): ReactElement => {
  if (badge.kind === "due") {
    return <DueBadge due={badge.due} key="due" now={now} />;
  }

  if (badge.kind === "steps") {
    return (
      <Badge
        icon={CheckListIcon}
        key="steps"
        label={`${badge.done} of ${badge.total} steps done`}
      >
        {badge.done}/{badge.total}
      </Badge>
    );
  }

  const { icon, many, one } = COUNTED[badge.kind];

  return (
    <Badge
      icon={icon}
      key={badge.kind}
      label={badge.count === 1 ? `1 ${one}` : `${badge.count} ${many}`}
    >
      {badge.count}
    </Badge>
  );
};

/** A row's badges (row-parts.ts), as chips. */
export const badgeNodes = (
  badges: readonly RowBadge[],
  now: Date
): readonly ReactElement[] => badges.map((badge) => badgeNode(badge, now));

/** The badges a row shows for an item, open or closed, as chips (the Archive draws them too). */
export const metaBadges = (
  item: ShelfItem,
  now: Date,
  open: boolean
): readonly ReactElement[] => badgeNodes(rowParts(item, open).badges, now);

/** The ticked checkbox as a picture only, for steps that can't be ticked here. */
const DoneMark = ({ className }: { readonly className?: string }) => (
  <span
    aria-hidden="true"
    className={cn(
      "bg-primary text-primary-foreground flex size-4 shrink-0 items-center justify-center rounded-full",
      className
    )}
  >
    <HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2} />
  </span>
);

/** Next steps, inline in the open row: ticking one never leaves the list. Each shows two lines at most. With `onToggle` null they only show. */
export const StepChecklist = ({
  onToggle,
  steps,
}: {
  readonly steps: readonly Step[];
  readonly onToggle: ((step: Step) => void) | null;
}) => {
  const list = useId();

  return (
    <ul aria-label="Next steps" className="flex flex-col">
      {filledSteps(steps).map((step) => {
        const text = (
          <Truncated
            className={cn(
              "min-w-0 text-sm leading-snug break-words",
              step.done && "text-muted-foreground line-through"
            )}
            lines={2}
            text={step.text}
          />
        );

        return (
          <li
            className="flex min-h-6 items-start gap-2 py-0.5"
            data-step-id={step.id}
            key={step.id}
          >
            {onToggle === null ? (
              <>
                <span className="mt-0.5 size-3.5 shrink-0">
                  {step.done ? (
                    <DoneMark className="size-3.5" />
                  ) : (
                    <span className="border-input block size-3.5 rounded-full border" />
                  )}
                  <span className="sr-only">
                    {step.done ? "Done:" : "Not done:"}
                  </span>
                </span>
                {/* Two lines in the row; details show the whole step. */}
                {text}
              </>
            ) : (
              <>
                <Checkbox
                  aria-label={step.text}
                  checked={step.done}
                  className="mt-0.5 size-3.5"
                  id={`${list}-${step.id}`}
                  onCheckedChange={() => {
                    onToggle(step);
                  }}
                />
                {/* Two lines in the row; details show the whole step. */}
                <label className="min-w-0" htmlFor={`${list}-${step.id}`}>
                  {text}
                </label>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
};

/** The labelled pins under an image, as "1 · label"; unlabelled pins are left out. */
export const PinLegend = ({
  pins,
  shown,
}: {
  readonly pins: readonly Pin[];
  /** How many labelled pins to list. */
  readonly shown: number;
}) => (
  <ol aria-label="Pin labels" className="flex flex-col gap-1">
    {pins
      .flatMap((pin, index) =>
        pin.label === undefined ? [] : [{ label: pin.label, number: index + 1 }]
      )
      .slice(0, shown)
      .map(({ label, number }) => (
        <li className="flex min-w-0 items-center gap-1.5 text-sm" key={number}>
          <PinGlyph height={15} number={number} />
          <Truncated className="min-w-0" text={label} />
        </li>
      ))}
  </ol>
);

/** What reopening a window does, as its button says; null where it would do nothing (src/shared/window-reopen.ts). */
export const reopenLabel = (window: WindowRef): string | null =>
  sharedReopenLabel(window, isMac);

/** A linked window's picture, or its app's initial where there is none. */
export const WindowThumb = ({
  className,
  window,
}: {
  readonly window: WindowRef;
  readonly className?: string;
}) => (
  <span
    className={cn(
      "bg-muted after:ring-foreground/10 relative block shrink-0 overflow-hidden rounded-md after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:ring-1 after:ring-inset",
      className
    )}
  >
    {window.thumb === null ? (
      <span className="text-muted-foreground flex size-full items-center justify-center text-xs font-medium">
        {(window.app ?? "?").slice(0, 1)}
      </span>
    ) : (
      <img
        alt=""
        className="size-full object-cover object-top"
        draggable={false}
        src={insetUrl.attachment(window.thumb.file)}
      />
    )}
  </span>
);

/**
 * The linked windows as one line of small pictures, each reopening its
 * window: as many as fit the line's width (row-parts.ts windowsThatFit),
 * then "+N", which opens details, for the rest.
 */
export const WindowStrip = ({
  onMore,
  onReopen,
  windows,
}: {
  readonly windows: readonly WindowRef[];
  readonly onReopen: (window: WindowRef) => void;
  /** Shows the windows that don't fit the line; without it every window shows, wrapping (the Archive's card). */
  readonly onMore?: () => void;
}) => {
  const ref = useRef<HTMLUListElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  // The line's own width, the only thing it measures: a block, as wide as the row whatever it holds.
  useLayoutEffect(() => {
    const line = ref.current;

    const observer = new ResizeObserver(() => {
      setWidth(line?.clientWidth ?? null);
    });

    if (line !== null) {
      observer.observe(line);
      setWidth(line.clientWidth);
    }

    return () => {
      observer.disconnect();
    };
  }, []);

  const wraps = onMore === undefined;

  const fit = width === null ? 0 : windowsThatFit(width, windows.length);
  const shown = wraps ? windows.length : fit;
  const more = wraps || width === null ? 0 : windows.length - shown;

  return (
    <ul
      aria-label="Linked windows"
      className={cn("flex items-center gap-(--gap)", wraps && "flex-wrap")}
      ref={ref}
      // The sizes windowsThatFit counted with, so what is drawn is what was counted.
      style={{
        "--gap": `${WINDOW_STRIP.gap}px`,
        "--more": `${WINDOW_STRIP.more}px`,
        "--thumb-height": `${WINDOW_STRIP.thumb.height}px`,
        "--thumb-width": `${WINDOW_STRIP.thumb.width}px`,
      }}
    >
      {windows.slice(0, shown).map((window) => {
        const reopen = reopenLabel(window);

        const thumb = (
          <WindowThumb
            className="h-(--thumb-height) w-(--thumb-width)"
            window={window}
          />
        );

        return (
          <li key={window.id}>
            <Tooltip>
              <TooltipTrigger asChild>
                {/* A window with nothing to reopen is only a picture: no button that does nothing. */}
                {reopen === null ? (
                  <span className="block rounded-md">{thumb}</span>
                ) : (
                  <button
                    aria-label={`${reopen}: ${windowName(window)}`}
                    className="focus-visible:ring-ring/50 block rounded-md outline-none hover:opacity-85 focus-visible:ring-3"
                    onClick={() => {
                      onReopen(window);
                    }}
                    type="button"
                  >
                    {thumb}
                  </button>
                )}
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {reopen === null
                  ? windowName(window)
                  : `${reopen} · ${windowName(window)}`}
              </TooltipContent>
            </Tooltip>
          </li>
        );
      })}
      {more === 0 ? null : (
        // The room the count of windows that fit left for it.
        <li className="w-(--more)">
          <Button
            aria-label={`${more} more ${more === 1 ? "window" : "windows"} in details`}
            // Its words start one gap after the last thumbnail: the button's own inset lies in that gap.
            className="-ml-1"
            onClick={onMore}
            size="count"
            variant="quiet"
          >
            +{more}
          </Button>
        </li>
      )}
    </ul>
  );
};

/** A quick choice's day, right of its name: "Sat, Nov 7". */
const dayHint = (iso: string, now: Date): string => {
  const day = parseDay(iso);

  return day === null ? iso : dateText(day, now, { weekday: true });
};

const CAPTION = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
});

const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });

const FULL_DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });

const WEEK_START = weekStartDay();

/**
 * The Due picker: the quick days, a date of one's own, or none. Pick a
 * date… opens a calendar under the same trigger, where the arrows move, Return
 * picks and Esc closes back to the trigger. `children` is the trigger; the
 * menu can also be opened from outside (⌘⇧D).
 */
export const DueMenu = ({
  children,
  due,
  keys,
  now,
  onCalendarOpenChange,
  onOpenChange,
  onSet,
  open,
}: {
  readonly children: ReactNode;
  readonly due: string | null;
  /** The Due shortcut as text, passed in so the capture window needs no shelf bridge. */
  readonly keys: string | null;
  readonly now: Date;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Pick a date…'s calendar opened or closed, for a window that makes room for it. */
  readonly onCalendarOpenChange?: (open: boolean) => void;
  readonly onSet: (due: string | null) => void;
}) => {
  const [calendar, setCalendar] = useState(false);

  const showCalendar = (next: boolean): void => {
    setCalendar(next);
    onCalendarOpenChange?.(next);
  };

  // Pick a date… opens the calendar once the menu has closed, so the menu doesn't take focus back to the trigger.
  const pickDate = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // A press outside closed the calendar: the keyboard goes where that press aims, not back to Due.
  const pressedOutside = useRef(false);

  // The trigger may be a new one by now: Set Due becomes the chip once a day is picked.
  const toDue = (): void => {
    trigger.current?.focus();
  };

  const day = due === null ? undefined : (parseDay(due) ?? undefined);

  return (
    <Popover onOpenChange={showCalendar} open={calendar}>
      <DropdownMenu modal={false} onOpenChange={onOpenChange} open={open}>
        <PopoverAnchor asChild>
          <DropdownMenuTrigger asChild ref={trigger}>
            {children}
          </DropdownMenuTrigger>
        </PopoverAnchor>
        <DropdownMenuContent
          align="start"
          className="min-w-52"
          onCloseAutoFocus={(event) => {
            if (pickDate.current) {
              event.preventDefault();
              pickDate.current = false;
              showCalendar(true);
            }
          }}
        >
          <DropdownMenuLabel className="flex items-center justify-between">
            Due
            {keys === null ? null : <Kbd>{keys}</Kbd>}
          </DropdownMenuLabel>
          {DUE_CHOICES.map((choice) => {
            const choiceDay = dueFor(choice, now);

            return (
              <DropdownMenuItem
                key={choice}
                onSelect={() => {
                  onSet(choiceDay);
                }}
              >
                {DUE_CHOICE_LABEL[choice]}
                <DropdownMenuShortcut>
                  {dayHint(choiceDay, now)}
                </DropdownMenuShortcut>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              pickDate.current = true;
            }}
          >
            Pick a date…
          </DropdownMenuItem>
          {due === null ? null : (
            <DropdownMenuItem
              onSelect={() => {
                onSet(null);
              }}
              variant="destructive"
            >
              Clear
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <PopoverContent
        align="start"
        aria-label="Pick a Due date"
        // The calendar focuses its own day: the Due date, else today.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          pressedOutside.current = false;
        }}
        onPointerDownOutside={() => {
          pressedOutside.current = true;
        }}
        size="fit"
        onCloseAutoFocus={(event) => {
          event.preventDefault();

          // A press elsewhere aims the keyboard there, and the field it hits takes it only after
          // this runs. So wait a frame: only when nothing took it (empty space, plain text) does it
          // go back to Due, as after Escape or a pick.
          if (pressedOutside.current) {
            pressedOutside.current = false;
            requestAnimationFrame(() => {
              setTimeout(() => {
                if (
                  document.activeElement === null ||
                  document.activeElement === document.body
                ) {
                  toDue();
                }
              }, 0);
            });

            return;
          }

          toDue();
        }}
      >
        <Calendar
          autoFocus
          defaultMonth={day ?? now}
          formatters={{
            formatCaption: (month) => CAPTION.format(month),
            formatWeekdayName: (weekday) => WEEKDAY.format(weekday),
          }}
          labels={{
            labelDayButton: (date, modifiers) =>
              [
                FULL_DATE.format(date),
                modifiers.today === true ? "today" : "",
                modifiers.selected === true ? "selected" : "",
              ]
                .filter((part) => part !== "")
                .join(", "),
            labelGrid: (month) => CAPTION.format(month),
          }}
          mode="single"
          onSelect={(picked) => {
            if (picked !== undefined) {
              onSet(isoDay(picked));
            }

            showCalendar(false);
          }}
          selected={day}
          today={now}
          weekStartsOn={WEEK_START}
        />
      </PopoverContent>
    </Popover>
  );
};

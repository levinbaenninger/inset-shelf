import {
  ArrowDown01Icon,
  Shield01Icon,
  SparklesIcon,
  TradeUpIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@inset/ui/lib/utils";
import {
  capReleaseChanges,
  countReleaseChanges,
  groupReleaseChanges,
} from "@shared/tutorial";
import type {
  ReleaseChange,
  ReleaseChangeGroup,
  ReleaseChangeKind,
} from "@shared/tutorial";
import { useState } from "react";

const ICONS: Record<ReleaseChangeKind, typeof SparklesIcon> = {
  feature: SparklesIcon,
  fix: Wrench01Icon,
  improvement: TradeUpIcon,
  security: Shield01Icon,
};

/** Which change is open, by its group's kind and its place in the group. */
const changeKey = (kind: ReleaseChangeKind, at: number): string =>
  `${kind}:${String(at)}`;

/** A change as one line: its title, and its text under it once opened. */
const Change = ({
  change,
  id,
  minor,
  onToggle,
  open,
}: {
  readonly change: ReleaseChange;
  readonly id: string;
  readonly minor: boolean;
  readonly onToggle: () => void;
  readonly open: boolean;
}) => (
  <li className="text-xs leading-snug">
    <button
      aria-controls={open ? id : undefined}
      aria-expanded={open}
      className={cn(
        "hover:text-foreground focus-visible:ring-ring/50 -mx-1 flex w-fit max-w-full cursor-default items-start gap-1 rounded-sm px-1 text-left font-medium outline-none focus-visible:ring-2",
        minor ? "text-foreground/80" : "text-foreground"
      )}
      data-change-title=""
      onClick={onToggle}
      type="button"
    >
      <HugeiconsIcon
        className={cn(
          "text-muted-foreground mt-px size-3 shrink-0 motion-safe:transition-transform",
          !open && "-rotate-90"
        )}
        icon={ArrowDown01Icon}
      />
      <span className="min-w-0">{change.title}</span>
    </button>
    {open ? (
      <p className="text-muted-foreground mt-0.5 pl-4" id={id}>
        {change.text}
      </p>
    ) : null}
  </li>
);

const Group = ({
  group,
  onToggle,
  open,
  titlesOnly,
}: {
  readonly group: ReleaseChangeGroup;
  readonly titlesOnly: boolean;
  /** The open change's key, from `changeKey`; null when none is open. */
  readonly open: string | null;
  readonly onToggle: (key: string) => void;
}) => (
  <section aria-label={group.label} data-change-kind={group.kind}>
    <h4 className="text-muted-foreground mb-1 flex items-center gap-1 text-xs font-medium">
      <HugeiconsIcon className="size-3 shrink-0" icon={ICONS[group.kind]} />
      {group.label}
    </h4>
    <ul className={cn("flex flex-col", titlesOnly ? "gap-1" : "gap-1.5")}>
      {group.changes.map((change, at) => {
        const key = changeKey(group.kind, at);

        return titlesOnly ? (
          <Change
            change={change}
            id={`release-change-${key.replace(":", "-")}`}
            key={`${String(at)}-${change.title}`}
            minor={group.minor}
            onToggle={() => {
              onToggle(key);
            }}
            open={open === key}
          />
        ) : (
          <li
            className={cn(
              "text-xs leading-snug",
              group.minor && "text-muted-foreground"
            )}
            key={`${String(at)}-${change.title}`}
          >
            <span
              className={cn(
                "font-medium",
                group.minor ? "text-foreground/80" : "text-foreground"
              )}
            >
              {change.title}
            </span>
            <span className="text-muted-foreground"> {change.text}</span>
          </li>
        );
      })}
    </ul>
  </section>
);

/**
 * Changes by kind: what's new and improved first, then fixes and security
 * changes, quieter. Each change shows as its title alone, and clicking it (or
 * Return on it) opens its text in place, one change at a time; the Changelog
 * window passes `fullText` to show every change's text at once. With `foldMinor`, those quieter ones fold away behind a
 * one-line summary, unless there is nothing else to say. With `onMore`, at
 * most `limit` new and improved changes show, folded or not, and a "+N more"
 * line calls it.
 */
export const ReleaseChanges = ({
  changes,
  foldMinor = false,
  fullText = false,
  limit = 5,
  onMore,
}: {
  readonly changes: readonly ReleaseChange[];
  readonly foldMinor?: boolean;
  /** Every change's text under its title, for the Changelog window. */
  readonly fullText?: boolean;
  readonly limit?: number;
  readonly onMore?: () => void;
}) => {
  const [open, setOpen] = useState<string | null>(null);
  const groups = groupReleaseChanges(changes);

  const toggle = (key: string) => {
    setOpen((was) => (was === key ? null : key));
  };

  const renderGroup = (each: ReleaseChangeGroup) => (
    <Group
      group={each}
      key={each.kind}
      onToggle={toggle}
      open={open}
      titlesOnly={!fullText}
    />
  );

  const major = groups.filter((group) => !group.minor);
  const minor = groups.filter((group) => group.minor);
  const fold = foldMinor && major.length > 0 && minor.length > 0;

  const capped =
    onMore === undefined
      ? { hidden: 0, shown: major }
      : capReleaseChanges(major, limit);

  const { hidden } = capped;
  const shown = fold ? capped.shown : [...capped.shown, ...minor];

  return (
    <div className="flex flex-col gap-2">
      {shown.map(renderGroup)}
      {hidden > 0 && onMore !== undefined ? (
        <button
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 -mx-1 w-fit cursor-default rounded-sm px-1 text-left text-xs outline-none focus-visible:ring-2"
          onClick={onMore}
          type="button"
        >
          +{hidden} more
        </button>
      ) : null}
      {fold ? (
        <details className="group/fold">
          <summary className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 -mx-1 flex w-fit cursor-default list-none items-center gap-1 rounded-sm px-1 text-xs outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
            <HugeiconsIcon
              className="size-3 shrink-0 -rotate-90 group-open/fold:rotate-0 motion-safe:transition-transform"
              icon={ArrowDown01Icon}
            />
            Also {countReleaseChanges(minor)}
          </summary>
          <div className="mt-1.5 flex flex-col gap-2">
            {minor.map(renderGroup)}
          </div>
        </details>
      ) : null}
    </div>
  );
};

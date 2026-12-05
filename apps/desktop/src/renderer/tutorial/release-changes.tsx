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

const ICONS: Record<ReleaseChangeKind, typeof SparklesIcon> = {
  feature: SparklesIcon,
  fix: Wrench01Icon,
  improvement: TradeUpIcon,
  security: Shield01Icon,
};

const Group = ({ group }: { readonly group: ReleaseChangeGroup }) => (
  <section aria-label={group.label} data-change-kind={group.kind}>
    <h4 className="text-muted-foreground mb-1 flex items-center gap-1 text-xs font-medium">
      <HugeiconsIcon className="size-3 shrink-0" icon={ICONS[group.kind]} />
      {group.label}
    </h4>
    <ul className="flex flex-col gap-1.5">
      {group.changes.map((change, at) => (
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
      ))}
    </ul>
  </section>
);

/**
 * Changes by kind: what's new and improved first, then fixes and security
 * changes, quieter. With `foldMinor`, those quieter ones fold away behind a
 * one-line summary, unless there is nothing else to say. With `onMore`, at
 * most `limit` new and improved changes show, folded or not, and a "+N more"
 * line calls it.
 */
export const ReleaseChanges = ({
  changes,
  foldMinor = false,
  limit = 5,
  onMore,
}: {
  readonly changes: readonly ReleaseChange[];
  readonly foldMinor?: boolean;
  readonly limit?: number;
  readonly onMore?: () => void;
}) => {
  const groups = groupReleaseChanges(changes);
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
      {shown.map((group) => (
        <Group group={group} key={group.kind} />
      ))}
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
            {minor.map((group) => (
              <Group group={group} key={group.kind} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
};

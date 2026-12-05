import {
  ArrowDown01Icon,
  MessageUser01Icon,
  Shield01Icon,
  SparklesIcon,
  TradeUpIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@inset/ui/lib/utils";
import { countReleaseChanges, groupReleaseChanges } from "@shared/tutorial";
import type {
  ReleaseChangeGroup,
  ReleaseChangeKind,
  ShownReleaseChange,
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
      {group.changes.map((change) => (
        <li
          className={cn(
            "text-xs leading-snug",
            group.minor && "text-muted-foreground"
          )}
          key={change.title}
        >
          <span
            className={cn(
              "font-medium",
              group.minor ? "text-foreground/80" : "text-foreground"
            )}
          >
            {change.title}
          </span>
          {change.ask?.by === "others" ? (
            <span className="bg-foreground/5 text-muted-foreground ml-1.5 rounded-sm px-1 py-px whitespace-nowrap">
              Requested by users
            </span>
          ) : null}
          <span className="text-muted-foreground"> {change.text}</span>
        </li>
      ))}
    </ul>
  </section>
);

/** The changes this person asked for, each with what they wrote. */
const Asked = ({
  changes,
}: {
  readonly changes: readonly ShownReleaseChange[];
}) => (
  <section aria-label="You asked for this" data-asked="you">
    <h4 className="text-foreground mb-1 flex items-center gap-1 text-xs font-medium">
      <HugeiconsIcon className="size-3 shrink-0" icon={MessageUser01Icon} />
      You asked for this
    </h4>
    <ul className="flex flex-col gap-1.5">
      {changes.map((change) => (
        <li className="text-xs leading-snug" key={change.title}>
          <span className="text-foreground font-medium">{change.title}</span>
          <span className="text-muted-foreground"> {change.text}</span>
          {change.ask?.by === "you"
            ? change.ask.notes.map((note) => (
                <blockquote
                  className="border-foreground/15 text-muted-foreground mt-1 line-clamp-2 border-l-2 pl-2 italic"
                  key={note}
                >
                  “{note}”
                </blockquote>
              ))
            : null}
        </li>
      ))}
    </ul>
  </section>
);

/**
 * A release's changes: the ones this person asked for first, then the rest by
 * kind, what's new and improved before fixes and security changes, quieter.
 * With `foldMinor`, those quieter ones fold away behind a one-line summary,
 * unless the release has nothing else to say.
 */
export const ReleaseChanges = ({
  changes,
  foldMinor = false,
}: {
  readonly changes: readonly ShownReleaseChange[];
  readonly foldMinor?: boolean;
}) => {
  const asked = changes.filter((change) => change.ask?.by === "you");

  const groups = groupReleaseChanges(
    changes.filter((change) => change.ask?.by !== "you")
  );

  const major = groups.filter((group) => !group.minor);
  const minor = groups.filter((group) => group.minor);

  const fold =
    foldMinor && (asked.length > 0 || major.length > 0) && minor.length > 0;

  return (
    <div className="flex flex-col gap-2">
      {asked.length > 0 ? <Asked changes={asked} /> : null}
      {(fold ? major : groups).map((group) => (
        <Group group={group} key={group.kind} />
      ))}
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

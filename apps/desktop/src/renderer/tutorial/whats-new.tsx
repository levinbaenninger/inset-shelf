import { ArrowDown01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@inset/ui/components/button";
import { cn } from "@inset/ui/lib/utils";
import type { TutorialAction, WhatsNewView } from "@shared/tutorial";

import { coach } from "./anchors";
import { ReleaseChanges } from "./release-changes";

/**
 * What's new at the top of the list, once after an update: the changes of
 * every release since the one last seen, as one list, newest first, each
 * change by its title alone with its text a click away. Show Me spotlights
 * the new controls. New features and improvements lead, at most
 * five of them, with the rest a click away in the Changelog; fixes and
 * security changes fold away under them. Closing it keeps it closed until the
 * next update; Help › What's New brings it back.
 */
export const WhatsNew = ({
  act,
  onAllReleases,
  view,
}: {
  readonly view: WhatsNewView;
  readonly act: (action: TutorialAction) => void;
  /** All Releases: every release's changes, where the app has a changelog. */
  readonly onAllReleases?: () => void;
}) => {
  const open = !view.collapsed;
  const [newest] = view.releases;
  const oldest = view.releases.at(-1);

  return (
    <section
      aria-label={view.title}
      className="bg-background/60 border-foreground/10 mr-2 mb-2 rounded-lg border"
      {...coach("whats-new")}
    >
      <header className="flex h-9 items-center gap-1 pr-1 pl-1">
        <button
          aria-expanded={open}
          className="hover:bg-foreground/5 focus-visible:ring-ring/50 flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-xs outline-none focus-visible:ring-2"
          onClick={() => {
            act({ collapsed: open, kind: "collapseWhatsNew" });
          }}
          type="button"
        >
          <HugeiconsIcon
            className={cn(
              "text-muted-foreground size-3.5 shrink-0 motion-safe:transition-transform",
              !open && "-rotate-90"
            )}
            icon={ArrowDown01Icon}
          />
          <span className="font-medium">{view.title}</span>
          {newest === undefined || oldest === undefined ? null : (
            <span className="text-muted-foreground tabular-nums">
              ·{" "}
              {oldest === newest
                ? newest.version
                : `${oldest.version}–${newest.version}`}
            </span>
          )}
        </button>
        <Button
          aria-label={`Close ${view.title}`}
          onClick={() => {
            act({ kind: "dismissWhatsNew" });
          }}
          size="icon-xs"
          variant="quiet"
        >
          <HugeiconsIcon icon={Cancel01Icon} />
        </Button>
      </header>
      {open ? (
        <div className="flex flex-col gap-2 px-3 pb-3">
          <ReleaseChanges
            changes={view.releases.flatMap((release) => release.changes)}
            foldMinor
            onMore={onAllReleases}
          />
          {view.tour || onAllReleases !== undefined ? (
            <div className="flex justify-end gap-1.5">
              {onAllReleases === undefined ? null : (
                <Button onClick={onAllReleases} size="xs" variant="quiet">
                  All Releases
                </Button>
              )}
              {view.tour ? (
                <Button
                  onClick={() => {
                    act({ kind: "whatsNewTour" });
                  }}
                  size="xs"
                  variant="outline"
                >
                  Show Me
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

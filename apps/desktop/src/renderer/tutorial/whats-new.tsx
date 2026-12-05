import { Button } from "@inset/ui/components/button";
import type { TutorialAction, WhatsNewView } from "@shared/tutorial";
import { useLayoutEffect, useState } from "react";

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

import { coach, findAnchor } from "./anchors";
import { ReleaseChanges } from "./release-changes";

/** "0.5.0", or "0.4.0–0.5.0" for several releases. */
const versionRange = (view: WhatsNewView): string => {
  const newest = view.releases.at(0)?.version ?? "";
  const oldest = view.releases.at(-1)?.version ?? newest;

  return oldest === newest ? newest : `${oldest}–${newest}`;
};

/** Marks the badge and its changes, which focus leaves when the badge goes. */
const BADGE_ATTRIBUTE = "data-whats-new";

/**
 * What's new after an update: a quiet badge that opens the changes of every
 * release since the one last seen, as one list, newest first. New features
 * and improvements lead, at most five of them, with the rest a click away in
 * the Changelog; fixes and security changes fold away under them. Show Me
 * spotlights the new controls. The badge goes once the changes were opened
 * and closed, or handed off to the changelog, until the next update.
 */
export const WhatsNewBadge = ({
  act,
  labelClassName,
  onAllReleases,
  returnFocusTo,
  view,
}: {
  readonly view: WhatsNewView;
  readonly act: (action: TutorialAction) => void;
  /** All Releases: every release's changes, where the app has a changelog. */
  readonly onAllReleases?: () => void;
  /** The anchor focus moves to when the badge goes while it, or its changes, have focus. */
  readonly returnFocusTo?: string;
  /** Classes for the badge's words, so a crowded header can hide them and keep the dot. */
  readonly labelClassName?: string;
}) => {
  const [open, setOpen] = useState(false);
  const range = versionRange(view);

  // Focus in the badge as it goes would fall to the page. A layout effect: its elements are still there to ask.
  useLayoutEffect(
    () => () => {
      if (
        returnFocusTo !== undefined &&
        (document.activeElement?.closest(`[${BADGE_ATTRIBUTE}]`) ?? null) !==
          null
      ) {
        findAnchor(returnFocusTo)?.focus();
      }
    },
    [returnFocusTo]
  );

  const allReleases =
    onAllReleases === undefined
      ? undefined
      : () => {
          setOpen(false);
          act({ kind: "whatsNewSeen" });
          onAllReleases();
        };

  return (
    <Popover
      onOpenChange={(next) => {
        setOpen(next);

        if (!next) {
          act({ kind: "whatsNewSeen" });
        }
      }}
      open={open}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              aria-label={`${view.title} in ${range}`}
              size="xs"
              variant="quiet"
              {...coach("whats-new")}
              {...{ [BADGE_ATTRIBUTE]: "" }}
            >
              <span aria-hidden className="bg-primary size-1.5 rounded-full" />
              <span className={labelClassName}>{view.title}</span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{`${view.title} in ${range}`}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        aria-label={view.title}
        className="max-h-(--radix-popover-content-available-height) overflow-y-auto"
        {...{ [BADGE_ATTRIBUTE]: "" }}
      >
        <h3 className="text-xs font-medium">
          {view.title}
          <span className="text-muted-foreground font-normal tabular-nums">
            {" "}
            · {range}
          </span>
        </h3>
        <ReleaseChanges
          changes={view.releases.flatMap((release) => release.changes)}
          foldMinor
          onMore={allReleases}
        />
        {view.tour || allReleases !== undefined ? (
          <div className="flex justify-end gap-1.5">
            {allReleases === undefined ? null : (
              <Button onClick={allReleases} size="xs" variant="quiet">
                All Releases
              </Button>
            )}
            {view.tour ? (
              <Button
                onClick={() => {
                  // The walk counts as seen, so the badge goes with the popover.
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
      </PopoverContent>
    </Popover>
  );
};

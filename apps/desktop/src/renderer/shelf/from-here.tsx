import { AppWindowMacIcon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ShelfHere } from "@shared/contracts";
import { FROM_HERE, parseSearch } from "@shared/due";
import { onlyItems } from "@shared/recall";
import type { ItemGroup, ItemId } from "@shared/shelf";
import { useMemo, useState } from "react";

import { InputGroupButton } from "@/components/ui/input-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { tooltipText, Truncated } from "@/shared/clamp";

/** The search with `from:here` added, once. */
export const withFromHere = (query: string): string => {
  const words = query.trim();

  if (parseSearch(words).here) {
    return words;
  }

  return words === "" ? FROM_HERE : `${words} ${FROM_HERE}`;
};

/** The search with `from:here` taken out, however it was typed: the search reads it in any case. */
export const withoutFromHere = (query: string): string =>
  query
    .split(/\s+/u)
    .filter((word) => word !== "" && word.toLocaleLowerCase() !== FROM_HERE)
    .join(" ");

/** Whether `from:here` is the whole search, in any case and spacing: the chip's × then clears it alone. */
export const onlyFromHere = (query: string): boolean =>
  parseSearch(query).here && withoutFromHere(query) === "";

/** "2 open items from GitHub · inset/shelf #482", for the chip's and the menu's tooltip. */
export const hereText = (here: ShelfHere): string =>
  tooltipText(
    `${here.ids.length === 1 ? "1 open item" : `${here.ids.length} open items`} from ${here.label}`
  );

/**
 * The search once the opening it filtered to is gone (`had` one, has none
 * now): `from:here` names nothing then and would hide every item, so it
 * leaves and the other words stay. Null leaves the search as it is.
 */
export const withoutStaleHere = (
  query: string,
  here: ShelfHere | null | undefined,
  had: boolean
): string | null =>
  had && (here === null || here === undefined) && parseSearch(query).here
    ? withoutFromHere(query)
    : null;

/**
 * Recall in the list. `from:here` in the search keeps only the open items
 * from the window the shelf opened beside; an opening from the recall pill
 * starts with it, once per opening. Clearing the search shows everything,
 * and so does an opening beside no such window.
 */
export const useFromHere = (
  here: ShelfHere | null | undefined,
  query: string,
  setQuery: (query: string) => void
): ((groups: readonly ItemGroup[]) => readonly ItemGroup[]) => {
  const [handled, setHandled] = useState<number | null>(null);
  const [had, setHad] = useState(false);
  const has = here !== null && here !== undefined;

  if (has !== had) {
    const cleared = withoutStaleHere(query, here, had);

    setHad(has);

    if (cleared !== null) {
      setQuery(cleared);
    }
  }

  const ids = useMemo((): ReadonlySet<ItemId> => new Set(here?.ids), [here]);

  if (here?.filter === true && here.seq !== handled) {
    setHandled(here.seq);
    setQuery(FROM_HERE);
  }

  const filtering = parseSearch(query).here;

  return (groups) => (filtering ? onlyItems(groups, ids) : groups);
};

/**
 * In the search field, when the shelf opened beside a window open items came
 * from: "2 from here", with the window mark the recall pill has too. It puts
 * `from:here` into the search.
 * While the filter is on the field says so once, in its words; the chip
 * stays as the mark and a ×, in the pin's tint, and takes the filter off. It
 * keeps the keyboard, so Return on it again turns the filter back on.
 *
 * Its words shorten to "Here · 2", then "2", only as far as the search field
 * needs to show its placeholder or from:here whole: the header's look
 * (header-look.ts) says which. Scenes sweep every width between the
 * narrowest shelf and a wide one and fail when any of these words is cut
 * (screens.ts shelf-from-here-widths and tutorial-whats-new-search). Open
 * decision 3; main leaves `here` out to drop it.
 */
export const FromHereChip = ({
  here,
  onChange,
  query,
}: {
  readonly here: ShelfHere | null | undefined;
  readonly query: string;
  readonly onChange: (query: string) => void;
}) => {
  if (here === null || here === undefined || here.ids.length === 0) {
    return null;
  }

  const count = here.ids.length;
  const on = parseSearch(query).here;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <InputGroupButton
          aria-label={`Show the ${count === 1 ? "item" : `${count} items`} from here`}
          aria-pressed={on}
          className="shrink-0"
          onClick={() => {
            onChange(on ? withoutFromHere(query) : withFromHere(query));
          }}
          size="xs"
          variant={on ? "pressed" : "ghost"}
        >
          <HugeiconsIcon icon={AppWindowMacIcon} />
          {/* On, the field says from:here once; the tinted chip marks it and × takes it off. */}
          {on ? (
            <HugeiconsIcon icon={Cancel01Icon} />
          ) : (
            <>
              <span className="in-data-[chip-look=count]:hidden in-data-[chip-look=here]:hidden">
                {count} from here
              </span>
              <span className="hidden in-data-[chip-look=here]:inline">
                Here · {count}
              </span>
              <span className="hidden in-data-[chip-look=count]:inline">
                {count}
              </span>
            </>
          )}
        </InputGroupButton>
      </TooltipTrigger>
      <TooltipContent side="bottom">{hereText(here)}</TooltipContent>
    </Tooltip>
  );
};

/**
 * The opening a note typed now goes with: the window from here, while the
 * list shows its items and × hasn't taken the chip off for this opening
 * (`dismissed` is the seq it was taken off in). Null makes a plain note.
 * It stays once the last of its items is archived or deleted: the list
 * still shows only items from here, so a plain note would be hidden in it.
 */
export const noteHere = (
  here: ShelfHere | null | undefined,
  filtering: boolean,
  dismissed: number | null
): ShelfHere | null =>
  filtering && here !== null && here !== undefined && here.seq !== dismissed
    ? here
    : null;

/**
 * In the composer while the list shows the items from here: the window a
 * note typed now goes with, so it stays in the list and the shelf finds it
 * beside that window again. × takes it off for this opening of the shelf.
 */
export const HereNoteChip = ({
  here,
  onRemove,
}: {
  readonly here: ShelfHere;
  readonly onRemove: () => void;
}) => (
  <span className="bg-pin/14 text-pin-ink dark:bg-pin/22 inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md pl-1.5 text-xs font-medium">
    <HugeiconsIcon className="size-3 shrink-0" icon={AppWindowMacIcon} />
    <span className="sr-only">Notes typed now go with </span>
    <Truncated
      text={here.label}
      tooltip={`Notes typed now go with ${here.label}`}
    />
    <InputGroupButton
      aria-label={`Type notes without ${here.label}`}
      className="size-5 shrink-0"
      onClick={onRemove}
      size="icon-xs"
      title={tooltipText(`Type notes without ${here.label}`)}
    >
      <HugeiconsIcon className="size-3" icon={Cancel01Icon} />
    </InputGroupButton>
  </span>
);

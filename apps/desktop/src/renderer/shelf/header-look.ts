import type { ShelfHere } from "@shared/contracts";
import { FROM_HERE, parseSearch } from "@shared/due";
import type { WhatsNewView } from "@shared/tutorial";
import { useEffectEvent, useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

import { onlyFromHere } from "./from-here";

const LONG_PLACEHOLDER = "Search or due:today";
const SHORT_PLACEHOLDER = "Search";

const MOST_COMPACT = {
  badge: "dot",
  chip: "count",
  field: "bare",
  placeholder: SHORT_PLACEHOLDER,
} as const;

/**
 * The header's looks, roomiest first. Each gives the search field more room
 * than the one before: the placeholder shortens, then the from-here chip's
 * words ("2 from here", "Here · 2", "2"), then the What's new badge keeps
 * only its dot, then the field drops its search mark and its buttons close
 * up, which a search beside the pressed chip and Clear Search needs at the
 * narrowest shelf. The header (shelf-app.tsx) carries the look as
 * `data-chip-look`, `data-badge-look` and `data-field-look`, which the chip,
 * the badge and the field read.
 */
const LOOKS = [
  {
    badge: "words",
    chip: "words",
    field: "mark",
    placeholder: LONG_PLACEHOLDER,
  },
  {
    badge: "words",
    chip: "words",
    field: "mark",
    placeholder: SHORT_PLACEHOLDER,
  },
  {
    badge: "words",
    chip: "here",
    field: "mark",
    placeholder: SHORT_PLACEHOLDER,
  },
  { badge: "dot", chip: "here", field: "mark", placeholder: SHORT_PLACEHOLDER },
  {
    badge: "dot",
    chip: "count",
    field: "mark",
    placeholder: SHORT_PLACEHOLDER,
  },
  MOST_COMPACT,
] as const;

const [ROOMIEST] = LOOKS;

export type HeaderLook = (typeof LOOKS)[number];

/** What the search asks of the field: room for Clear Search once it has words, and for from:here whole while it filters by it. More words ask nothing new. */
type SearchNeed = "empty" | "fromHere" | "fromHereAndWords" | "words";

const searchNeed = (query: string): SearchNeed => {
  if (query === "") {
    return "empty";
  }

  if (onlyFromHere(query)) {
    return "fromHere";
  }

  return parseSearch(query).here ? "fromHereAndWords" : "words";
};

/** from:here as it was typed: the search reads it in any case, and capitals are wider. */
const hereAsTyped = (query: string): string =>
  query.split(/\s+/u).find((word) => word.toLocaleLowerCase() === FROM_HERE) ??
  FROM_HERE;

/** The words the field must show whole: its placeholder while empty, from:here as typed while it filters by it, and room for "Search" while other words are typed. */
const wordsToShow = (
  look: HeaderLook,
  need: SearchNeed,
  hereWord: string
): string => {
  if (need === "empty") {
    return look.placeholder;
  }

  return need === "words" ? SHORT_PLACEHOLDER : hereWord;
};

let pen: CanvasRenderingContext2D | null = null;

/** Whether the field shows these words whole: their width in its type against its content box. */
const fits = (input: HTMLInputElement, words: string): boolean => {
  const style = getComputedStyle(input);

  pen ??= document.createElement("canvas").getContext("2d");

  if (pen === null) {
    return true;
  }

  pen.font = style.font;
  pen.letterSpacing = style.letterSpacing;

  const room =
    input.getBoundingClientRect().width -
    Number(style.borderLeftWidth.replace("px", "")) -
    Number(style.borderRightWidth.replace("px", "")) -
    Number(style.paddingLeft.replace("px", "")) -
    Number(style.paddingRight.replace("px", ""));

  return Math.ceil(pen.measureText(words).width) <= room;
};

const show = (header: HTMLElement, look: HeaderLook): void => {
  header.dataset.badgeLook = look.badge;
  header.dataset.chipLook = look.chip;
  header.dataset.fieldLook = look.field;
};

/**
 * The roomiest look whose search field still shows its words whole, read
 * from the field itself rather than the window's width: a two-digit count,
 * the badge or Clear Search take room a fixed width wouldn't know of. Each
 * look is drawn and measured in turn before the frame is painted, whenever
 * the header's width, what the search asks of the field or what shares the
 * header changes, and once a font loads. Where none fits, the most compact
 * one stays.
 */
export const useHeaderLook = (
  header: RefObject<HTMLElement | null>,
  input: RefObject<HTMLInputElement | null>,
  {
    here,
    query,
    whatsNew,
  }: {
    readonly query: string;
    /** What shares the header with the field, taking room in it: the from-here chip's items and the What's new badge. */
    readonly here: ShelfHere | null | undefined;
    readonly whatsNew: WhatsNewView | null;
  }
): HeaderLook => {
  const [look, setLook] = useState<HeaderLook>(ROOMIEST);
  const need = searchNeed(query);
  const hereWord = hereAsTyped(query);
  const count = here?.ids.length ?? 0;
  const badge = whatsNew?.title ?? null;

  const fit = useEffectEvent(() => {
    const bar = header.current;
    const field = input.current;

    if (bar === null || field === null) {
      return;
    }

    const chosen =
      LOOKS.find((each) => {
        show(bar, each);

        return fits(field, wordsToShow(each, need, hereWord));
      }) ?? MOST_COMPACT;

    show(bar, chosen);
    setLook(chosen);
  });

  useLayoutEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- a layout measurement, not derived state.
    fit();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- what the field must show and what shares the header ask for a new measurement; more words typed don't.
  }, [badge, count, need, hereWord]);

  useLayoutEffect(() => {
    const bar = header.current;

    const refit = (): void => {
      fit();
    };

    const observer = new ResizeObserver(refit);

    if (bar !== null) {
      observer.observe(bar);
    }

    // Inter may come after the first measurement, in the fallback type: the words grow, the header doesn't.
    document.fonts.addEventListener("loadingdone", refit);

    return () => {
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", refit);
    };
  }, [header]);

  return look;
};

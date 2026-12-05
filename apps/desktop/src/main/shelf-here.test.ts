import { once } from "node:events";

import { rect } from "@shared/geometry";
import type { Rect } from "@shared/geometry";
import {
  applyOp,
  emptyShelf,
  ItemIdSchema,
  SectionIdSchema,
} from "@shared/shelf";
import type {
  ItemContext,
  MainOp,
  Removed,
  ShelfDoc,
  ShelfOp,
} from "@shared/shelf";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { SETTLE_MS } from "./front-watch";
import { createShelfHere } from "./shelf-here";

const uuid = (n: number) =>
  `7d2e4c1a-9b3f-4e8d-a1c6-2f5b8e9d0c${String(n).padStart(2, "0")}`;

/** The docs page in Zen, as a capture from it saved it. */
const DOCS: ItemContext = {
  app: "Zen",
  appLink: null,
  code: null,
  title: "Introduction · Inset Shelf docs",
  url: "https://inset-shelf.levexis.workers.dev/docs",
};

const T3_CODE: ItemContext = {
  app: "T3 Code",
  appLink: null,
  code: null,
  title: "school/inset-shelf / Fast, Focused Information Capture UX",
  url: null,
};

/** Another tab in Zen under the docs page's title: only its address tells the two apart. */
const TWIN: ItemContext = {
  ...DOCS,
  url: "https://inset-shelf.levexis.workers.dev/docs/introduction",
};

/** A page in Zen the shelf holds no note from. */
const PRICING: ItemContext = {
  ...DOCS,
  title: "Pricing · Inset Shelf",
  url: "https://inset-shelf.levexis.workers.dev/pricing",
};

/** The window in front as the shelf's opening reads it: no page address. */
const cheap = (context: ItemContext): ItemContext => ({
  ...context,
  url: null,
});

const note = (text: string, context: ItemContext | null): MainOp => ({
  context,
  html: null,
  text,
  type: "addText",
  via: "selection",
});

const FROM_DOCS = [uuid(11), uuid(12), uuid(13)];

/** What `also` adds to the shelf, in order. */
const FROM_TWIN = [uuid(15), uuid(16)];

/** Two notes captured on the second tab. */
const ON_TWIN: readonly MainOp[] = [
  note("Where the docs start", TWIN),
  note("The same title, another page", TWIN),
];

/** A note from the pricing page: Zen's address is still asked for once the docs page's notes are deleted. */
const ON_PRICING: readonly MainOp[] = [note("What it costs", PRICING)];

/** The shelf's here over a front window the test changes; null in front is one of Inset's own windows. The shelf holds three notes captured on the docs page, one from nowhere, then `also`. */
const beside = (also: readonly MainOp[] = []) => {
  let next = 10;

  const env = {
    newItemId: () => ItemIdSchema.parse(uuid((next += 1))),
    newSectionId: () => SectionIdSchema.parse(uuid((next += 1))),
    now: () => new Date("2026-11-28T20:26:00.000Z"),
  };

  let doc: ShelfDoc = emptyShelf(SectionIdSchema.parse(uuid(1)));
  let deleted: readonly Removed[] = [];

  /** The shelf carries `op` out, Undo of a delete too; the id of the note it made, where it made one. */
  const apply = (op: ShelfOp | MainOp) => {
    const result = applyOp(doc, op, env, deleted);

    ({ doc } = result);

    if (result.removed !== null) {
      deleted = [...deleted, result.removed];
    }

    return result.addedId;
  };

  for (const op of [
    note("A small side window", DOCS),
    note("screenshots, from a card", DOCS),
    note("screenshots, from a card that appears", DOCS),
    note("asdf", null),
    ...also,
  ]) {
    apply(op);
  }

  let front: ItemContext | null = null;
  let changes = 0;
  let held: Promise<unknown> | null = null;
  let heldAddress: Promise<unknown> | null = null;

  const here = createShelfHere({
    changed: () => {
      changes += 1;
    },
    doc: () => doc,
    idleSeconds: () => 0,
    probe: async (address) => {
      const seen =
        front === null
          ? null
          : { bounds: null, source: address ? front : cheap(front) };

      await (address ? (heldAddress ?? held) : held);

      return seen;
    },
    setTimer: (run, ms) => {
      const timer = setTimeout(run, ms);

      return () => {
        clearTimeout(timer);
      };
    },
    visible: () => true,
  });

  return {
    apply,
    changes: () => changes,
    /** The user clicks from the shelf into `window`, and back into the shelf `ms` later. */
    glanceAt: async (window: ItemContext, ms: number) => {
      front = window;
      here.activity("pointer");
      here.left();
      await vi.advanceTimersByTimeAsync(ms);
      front = null;
      here.activity("pointer");
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    },
    here,
    /** Reads of a page's address from now on stay out, each with the page it saw, until the returned call lets them finish. A read without it comes back at once. */
    holdAddressReads: (): (() => Promise<void>) => {
      const gate = new EventTarget();

      heldAddress = once(gate, "open");

      return async () => {
        heldAddress = null;
        gate.dispatchEvent(new Event("open"));
        await vi.advanceTimersByTimeAsync(0);
      };
    },
    /** Reads from now on stay out, each with the window it saw, until the returned call lets them finish. */
    holdReads: (): (() => Promise<void>) => {
      const gate = new EventTarget();

      held = once(gate, "open");

      return async () => {
        held = null;
        gate.dispatchEvent(new Event("open"));
        await vi.advanceTimersByTimeAsync(0);
      };
    },
    /** The user clicks `window` to the front, and it stays there. */
    switchTo: async (window: ItemContext | null) => {
      front = window;
      here.activity("pointer");
      await vi.advanceTimersByTimeAsync(SETTLE_MS);
    },
  };
};

const compose = (
  seq: number | undefined
): Extract<ShelfOp, { readonly type: "compose" }> => ({
  here: seq,
  text: "Ask about the docs",
  type: "compose",
});

describe(createShelfHere, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("tells where the window in front is after each read, a resized one too, for Snap Back Beside Window", async () => {
    const seen: unknown[] = [];

    let front: {
      readonly bounds: Rect<"screen">;
      readonly source: ItemContext;
    } | null = {
      bounds: rect(100, 100, 800, 600),
      source: cheap(DOCS),
    };

    const here = createShelfHere({
      arrived: (bounds) => {
        seen.push(bounds);
      },
      changed: () => {},
      doc: () => emptyShelf(SectionIdSchema.parse(uuid(1))),
      idleSeconds: () => 0,
      probe: async () => await Promise.resolve(front),
      setTimer: (run, ms) => {
        const timer = setTimeout(run, ms);

        return () => {
          clearTimeout(timer);
        };
      },
      visible: () => true,
    });

    here.opened(cheap(DOCS));
    here.activity("pointer");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    front = { bounds: rect(300, 200, 700, 500), source: T3_CODE };
    here.activity("pointer");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    // The same window, made larger: its title stays.
    front = { bounds: rect(300, 200, 900, 640), source: T3_CODE };
    here.activity("pointer");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    front = null;
    here.activity("pointer");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);

    expect(seen).toStrictEqual([
      rect(100, 100, 800, 600),
      rect(300, 200, 700, 500),
      rect(300, 200, 900, 640),
    ]);
  });

  it("names the notes from the docs page when the shelf opens beside it", () => {
    const { here } = beside();

    here.opened(cheap(DOCS));

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
  });

  it("drops the docs page's notes once another app comes to the front of the open shelf", async () => {
    const { changes, here, switchTo } = beside();

    here.opened(cheap(DOCS));
    await switchTo(T3_CODE);

    expect(here.here()).toBeNull();
    expect(changes()).toBe(1);
  });

  it("keeps them while the user reads the docs page beside the shelf, and drops them on leaving it", async () => {
    const { here, switchTo } = beside();

    here.opened(cheap(DOCS));
    const opened = here.here();

    await switchTo(DOCS);

    expect(here.here()).toStrictEqual(opened);

    await switchTo(T3_CODE);

    expect(here.here()).toBeNull();
  });

  it("keeps them while one of Inset's own windows is in front", async () => {
    const { here, switchTo } = beside();

    here.opened(cheap(DOCS));
    await switchTo(null);

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
  });

  it("names them again when the docs page comes back to the front", async () => {
    const { here, switchTo } = beside();

    here.opened(cheap(DOCS));
    await switchTo(T3_CODE);
    await switchTo(DOCS);

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
  });

  it("drops a recall pill's opening once another app comes to the front", async () => {
    const { here, switchTo } = beside();

    here.opened(T3_CODE);
    await switchTo(T3_CODE);
    here.recalled(DOCS, {
      ids: FROM_DOCS.map((id) => ItemIdSchema.parse(id)),
      label: "Docs",
    });
    await switchTo(T3_CODE);

    expect(here.here()).toBeNull();
  });

  it("gives a note typed under the chip no source from the docs page once T3 Code is in front", async () => {
    const { here, switchTo } = beside();

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    await switchTo(T3_CODE);

    expect(here.typed(compose(chip))).toStrictEqual(compose(chip));
  });

  it("drops the docs page's notes after a click into T3 Code and back into the shelf, sooner than the watch settles", async () => {
    const { glanceAt, here } = beside();

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    await glanceAt(T3_CODE, 400);

    expect(here.here()).toBeNull();
    expect(here.typed(compose(chip))).toStrictEqual(compose(chip));
  });

  it("keeps them after a click into the docs page and back into the shelf", async () => {
    const { glanceAt, here } = beside();

    here.opened(cheap(DOCS));
    await glanceAt(DOCS, 400);

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
  });

  it("drops them on a second tab with the docs page's title, once its address is read", async () => {
    const { here, switchTo } = beside();

    here.opened(cheap(DOCS));
    await switchTo(TWIN);

    expect(here.here()).toBeNull();
  });

  it("drops them on that tab after the docs page's own address was read", async () => {
    const { here, switchTo } = beside();

    here.opened(cheap(DOCS));
    await switchTo(DOCS);
    await switchTo(TWIN);

    expect(here.here()).toBeNull();
  });

  it("gives a note typed under the chip the docs page's address once it is read, under the chip it opened with", async () => {
    const { here, switchTo } = beside();

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    await switchTo(DOCS);

    expect(here.here()?.seq).toBe(chip);
    expect(here.typed(compose(chip))).toMatchObject({ context: DOCS });
  });

  it("drops the docs page's notes after a click into T3 Code and back into the shelf while the docs page's address is still being read", async () => {
    const { glanceAt, here, holdAddressReads } = beside();

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;
    const release = holdAddressReads();

    await glanceAt(DOCS, 400);
    await glanceAt(T3_CODE, 400);
    await release();

    expect(here.here()).toBeNull();
    expect(here.typed(compose(chip))).toStrictEqual(compose(chip));
  });

  it("shows a new chip for the second tab when both tabs hold notes, and a note typed under the first chip gets no source from the second tab", async () => {
    const { here, switchTo } = beside(ON_TWIN);

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    expect(here.here()?.ids).toStrictEqual([...FROM_DOCS, ...FROM_TWIN]);

    await switchTo(TWIN);

    expect(here.here()?.ids).toStrictEqual(FROM_TWIN);
    expect(here.here()?.seq).not.toBe(chip);
    expect(here.typed(compose(chip))).toStrictEqual(compose(chip));
  });

  it("keeps a note typed and checked under the chip from here once the docs page's address is read", async () => {
    const { apply, here, switchTo } = beside();

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;
    const typed = apply(here.typed(compose(chip)));

    expect(typed).not.toBeNull();

    apply({ id: ItemIdSchema.parse(typed), type: "toggleDone" });
    await switchTo(DOCS);

    expect(here.here()?.ids).toStrictEqual([...FROM_DOCS, typed]);
    expect(here.here()?.seq).toBe(chip);
  });

  it("drops the chip once every note it named is deleted and the docs page's address is read, and a note typed under it gets no source", async () => {
    const { apply, changes, here, switchTo } = beside(ON_PRICING);

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    for (const id of FROM_DOCS) {
      apply({ id: ItemIdSchema.parse(id), type: "remove" });
    }

    await switchTo(DOCS);

    expect(here.here()).toBeNull();
    expect(here.typed(compose(chip))).toStrictEqual(compose(chip));
    expect(changes()).toBe(1);
  });

  it("names only the notes still on the shelf once the docs page's address is read, a checked one typed under the chip too", async () => {
    const { apply, here, switchTo } = beside();

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;
    const typed = apply(here.typed(compose(chip)));

    expect(typed).not.toBeNull();

    apply({ id: ItemIdSchema.parse(typed), type: "toggleDone" });
    apply({ id: ItemIdSchema.parse(FROM_DOCS[0]), type: "remove" });
    await switchTo(DOCS);

    expect(here.here()?.ids).toStrictEqual([...FROM_DOCS.slice(1), typed]);
    expect(here.here()?.seq).toBe(chip);
  });

  it("keeps the chip for a checked note typed under it when every note it opened with is deleted", async () => {
    const { apply, here, switchTo } = beside(ON_PRICING);

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;
    const typed = apply(here.typed(compose(chip)));

    expect(typed).not.toBeNull();

    apply({ id: ItemIdSchema.parse(typed), type: "toggleDone" });

    for (const id of FROM_DOCS) {
      apply({ id: ItemIdSchema.parse(id), type: "remove" });
    }

    await switchTo(DOCS);

    expect(here.here()?.ids).toStrictEqual([typed]);
    expect(here.typed(compose(chip))).toMatchObject({ context: DOCS });
  });

  it("keeps an opening whose chip named no notes when its page's address is read", async () => {
    const { here, switchTo } = beside();

    here.recalled(cheap(PRICING), { ids: [], label: "Pricing" });
    const chip = here.here()?.seq;

    await switchTo(PRICING);

    expect(here.here()).toStrictEqual({
      filter: true,
      ids: [],
      label: "Pricing",
      seq: chip,
    });
    expect(here.typed(compose(chip))).toMatchObject({ context: PRICING });
  });

  it("leaves a deleted note out of the chip's count before the docs page's address is read, and counts it again after Undo", () => {
    const { apply, here } = beside();
    const first = ItemIdSchema.parse(FROM_DOCS[0]);

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    apply({ id: first, type: "remove" });

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS.slice(1));

    apply({ id: first, type: "undoRemove" });

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
    expect(here.here()?.seq).toBe(chip);
  });

  it("brings a checked note deleted before the docs page's address is read back into from here on Undo", async () => {
    const { apply, here, switchTo } = beside();
    const first = ItemIdSchema.parse(FROM_DOCS[0]);

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    apply({ id: first, type: "toggleDone" });
    apply({ id: first, type: "remove" });
    await switchTo(DOCS);

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS.slice(1));

    apply({ id: first, type: "undoRemove" });

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
    expect(here.here()?.seq).toBe(chip);
  });

  it("brings a checked note typed under the chip, deleted before the docs page's address is read, back into from here on Undo", async () => {
    const { apply, here, switchTo } = beside();

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;
    const typed = ItemIdSchema.parse(apply(here.typed(compose(chip))));

    apply({ id: typed, type: "toggleDone" });
    apply({ id: typed, type: "remove" });
    await switchTo(DOCS);

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);

    apply({ id: typed, type: "undoRemove" });

    expect(here.here()?.ids).toStrictEqual([...FROM_DOCS, typed]);
    expect(here.here()?.seq).toBe(chip);
  });

  it("names no note while every note the chip named is deleted and the docs page's address is not read, and all of them again after Undo", () => {
    const { apply, here } = beside();
    const ids = FROM_DOCS.map((id) => ItemIdSchema.parse(id));

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    for (const id of ids) {
      apply({ id, type: "remove" });
    }

    expect(here.here()?.ids).toStrictEqual([]);

    for (const id of ids.toReversed()) {
      apply({ id, type: "undoRemove" });
    }

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
    expect(here.here()?.seq).toBe(chip);
  });

  it("leaves an archived note out of the chip's count, and counts it again once it is restored", () => {
    const { apply, here } = beside();
    const first = ItemIdSchema.parse(FROM_DOCS[0]);

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    apply({ ids: [first], type: "archive" });

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS.slice(1));

    apply({ ids: [first], type: "unarchive" });

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
    expect(here.here()?.seq).toBe(chip);
  });

  it("keeps the chip, counting no note, once every note it named is archived and the docs page's address is read, and counts them again once they are restored", async () => {
    const { apply, here, switchTo } = beside(ON_PRICING);
    const ids = FROM_DOCS.map((id) => ItemIdSchema.parse(id));

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    apply({ ids, type: "archive" });
    await switchTo(DOCS);

    expect(here.here()?.ids).toStrictEqual([]);
    expect(here.here()?.seq).toBe(chip);

    apply({ ids, type: "unarchive" });

    expect(here.here()?.ids).toStrictEqual(FROM_DOCS);
    expect(here.here()?.seq).toBe(chip);
  });

  it("gives a note typed under the chip the docs page's source once every note it named is archived, names it from here, and names the others beside it once they are restored", async () => {
    const { apply, here, switchTo } = beside(ON_PRICING);
    const ids = FROM_DOCS.map((id) => ItemIdSchema.parse(id));

    here.opened(cheap(DOCS));
    const chip = here.here()?.seq;

    apply({ ids, type: "archive" });
    await switchTo(DOCS);

    const typed = here.typed(compose(chip));
    const made = apply(typed);

    expect(typed).toMatchObject({ context: DOCS });
    expect(here.here()).toMatchObject({ ids: [made], seq: chip });

    apply({ ids, type: "unarchive" });

    expect(here.here()?.ids).toStrictEqual([...FROM_DOCS, made]);
  });

  it("leaves the shelf reopened beside T3 Code alone when a read of the docs page begun before it finishes after", async () => {
    const { changes, here, holdReads, switchTo } = beside();

    here.opened(cheap(DOCS));

    const release = holdReads();

    await switchTo(DOCS);
    here.opened(T3_CODE);
    await release();

    expect(here.here()).toBeNull();
    expect(changes()).toBe(0);
  });
});

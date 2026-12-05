import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { CodePlaceSchema, isCapturedText } from "./code-place";
import { tagHex, tagOf } from "./colors";
import { addAttached, pictureAttachment, textEntry } from "./fixtures/entries";
import v3Archived from "./fixtures/shelf-v3-archived.json";
import v3 from "./fixtures/shelf-v3.json";
import v4 from "./fixtures/shelf-v4.json";
import {
  activeItems,
  applyOp,
  copiedNote,
  archivedItems,
  archivedSectionName,
  archivedStates,
  countArchivedMatches,
  filterArchivedItems,
  fitText,
  groupArchivedByDate,
  storedFilesOf,
  groupItems,
  HexColorSchema,
  idBatches,
  isArchived,
  ITEM_IDS_MAX,
  ItemIdSchema,
  itemsAsList,
  htmlWithPicture,
  itemsInSection,
  itemSourceText,
  itemText,
  itemTextWithLink,
  nearestPreset,
  NO_META,
  emptyShelf,
  ATTACHMENTS_MAX,
  AttachedFileSchema,
  AttachedImageSchema,
  AttachmentIdSchema,
  AttachmentSchema,
  ContextSchema,
  SectionIdSchema,
  TEXT_MAX,
  ShelfDocSchema,
  ShelfOpSchema,
  StoredFileSchema,
  UNDO_MAX,
  withPinLabel,
  withStepBack,
} from "./shelf";
import type {
  OpEnv,
  ShelfDoc,
  ShelfItem,
  ShelfOp,
  MainOp,
  Removed,
} from "./shelf";
import { parseShelfDocument } from "./shelf-formats";

const uuid = (n: number) =>
  `3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b${String(n).padStart(2, "0")}`;

const env = (): OpEnv => {
  let next = 10;

  return {
    newItemId: () => ItemIdSchema.parse(uuid((next += 1))),
    newSectionId: () => SectionIdSchema.parse(uuid((next += 1))),
    now: () => new Date("2026-10-22T10:00:00.000Z"),
  };
};

const INBOX = SectionIdSchema.parse(uuid(1));

const never = (): never => {
  throw new Error("missing");
};

/** What Copy gives for a text item, null for any other. */
const copiedText = (item: ShelfItem | undefined) =>
  item === undefined ? null : copiedNote(item);

interface Applied {
  readonly doc: ShelfDoc;
  readonly pending: readonly Removed[];
  readonly discarded: number;
}

const apply = (
  doc: ShelfDoc,
  ops: readonly (ShelfOp | MainOp)[],
  e = env()
): Applied => {
  let current = doc;
  let pending: readonly Removed[] = [];
  let discarded = 0;

  // Keeps the undo list as the shelf controller does (src/main/shelf-controller.ts).
  for (const op of ops) {
    const result = applyOp(current, op, e, pending);

    current = result.doc;
    discarded += result.discarded.length;

    if (op.type === "undoRemove") {
      const restored = op.id ?? pending.at(-1)?.item.id;

      pending = pending.filter((removed) => removed.item.id !== restored);
    } else if (result.removed !== null) {
      pending = [...pending, result.removed].slice(-UNDO_MAX);
    }
  }

  return { discarded, doc: current, pending };
};

const pictureAt = (n: number) => ({
  file: `${uuid(n)}.png`,
  heightPx: 600,
  pixelsPerDip: 2,
  widthPx: 960,
});

const attachedImage = (
  n: number,
  fields: Partial<z.input<typeof AttachedImageSchema>> = {}
) => ({
  addedAt: "2026-11-20T10:00:00.000Z",
  id: uuid(n),
  image: pictureAt(n + 1),
  kind: "image",
  name: "Screenshot 2026-11-20 at 10.00.00",
  pins: [],
  ...fields,
});

const attachedFile = (n: number, stored = `${uuid(n + 1)}.pdf`) => ({
  addedAt: "2026-11-20T10:01:00.000Z",
  file: { bytes: 2048, name: "Quote.pdf", stored },
  id: uuid(n),
  kind: "file",
});

const fileAt = (n: number) => AttachmentSchema.parse(attachedFile(n));
const imageAt = (n: number) => AttachmentSchema.parse(attachedImage(n));

describe(applyOp, () => {
  const start = emptyShelf(INBOX);

  it("adds notes to the active section and keeps the document valid", () => {
    const { doc } = apply(start, [
      { text: "Ask about the discount", type: "compose" },
    ]);

    expect(doc.items).toMatchObject([
      {
        done: false,
        sectionId: INBOX,
        text: "Ask about the discount",
        via: "typed",
      },
    ]);
    expect(ShelfDocSchema.safeParse(doc).success).toBeTruthy();
  });

  it("makes a section active, reusing one with the same name", () => {
    const { doc } = apply(start, [
      { name: "Prompts", type: "addSection" },
      { text: "Summarise this thread", type: "compose" },
      { name: "inbox", type: "addSection" },
    ]);

    expect(doc.sections.map((section) => section.name)).toStrictEqual([
      "Inbox",
      "Prompts",
    ]);
    expect(doc.activeSectionId).toBe(INBOX);
    expect(doc.items[0]?.sectionId).toBe(doc.sections[1]?.id);
  });

  it("puts back the last deletion, or any recent one asked for", () => {
    const added = apply(start, [
      { text: "one", type: "compose" },
      { text: "two", type: "compose" },
      { text: "three", type: "compose" },
    ]).doc;

    const [first, second] = added.items;

    if (first === undefined || second === undefined) {
      throw new Error("missing items");
    }

    const undone = apply(added, [
      { id: second.id, type: "remove" },
      { type: "undoRemove" },
    ]);

    expect(undone.doc.items.map((item) => item.id)).toStrictEqual(
      added.items.map((item) => item.id)
    );

    const twice = apply(added, [
      { id: first.id, type: "remove" },
      { id: second.id, type: "remove" },
      { id: first.id, type: "undoRemove" },
    ]);

    expect(twice.discarded).toBe(0);
    expect(twice.doc.items.map((item) => item.id)).toStrictEqual([
      first.id,
      added.items[2]?.id,
    ]);
    expect(twice.pending.map((removed) => removed.item.id)).toStrictEqual([
      second.id,
    ]);
  });

  it("discards the oldest deletion for good past the undo limit", () => {
    const many = apply(
      start,
      Array.from({ length: UNDO_MAX + 1 }, (_, n) => ({
        text: `note ${n}`,
        type: "compose" as const,
      }))
    ).doc;

    const removedAll = apply(
      many,
      many.items.map((item) => ({ id: item.id, type: "remove" as const }))
    );

    expect(removedAll.discarded).toBe(1);
    expect(removedAll.pending).toHaveLength(UNDO_MAX);
  });

  it("toggles done and clears done items of the active section only", () => {
    const e = env();

    const filled = apply(
      start,
      [
        { text: "a", type: "compose" },
        { name: "Later", type: "addSection" },
        { text: "b", type: "compose" },
      ],
      e
    ).doc;

    const [a, b] = filled.items;

    if (a === undefined || b === undefined) {
      throw new Error("missing items");
    }

    const cleared = apply(
      filled,
      [
        { id: a.id, type: "toggleDone" },
        { id: b.id, type: "toggleDone" },
        { type: "clearDone" },
      ],
      e
    );

    expect(activeItems(cleared.doc).map((item) => item.id)).toStrictEqual([
      a.id,
    ]);
    expect(archivedItems(cleared.doc).map((item) => item.id)).toStrictEqual([
      b.id,
    ]);
    expect(cleared.discarded).toBe(0);
  });

  it("adds an entry holding a pinned picture and no words, and takes words for it", () => {
    const { doc } = apply(start, [
      addAttached([pictureAttachment({ pins: [{ x: 480, y: 300 }] })], "pin"),
    ]);

    const [item] = doc.items;

    expect(item).toMatchObject({
      attachments: [{ pins: [{ x: 480, y: 300 }] }],
      captured: null,
      text: "",
      via: "pin",
    });

    if (item === undefined) {
      throw new Error("missing item");
    }

    expect(
      apply(doc, [
        { id: item.id, text: "Total ignores the discount", type: "editText" },
      ]).doc.items[0]
    ).toMatchObject({
      text: "Total ignores the discount",
    });
  });

  it("adds text under the id main picks, once", () => {
    const id = ItemIdSchema.parse(uuid(90));

    const note = (text: string): MainOp => ({
      context: null,
      html: null,
      id,
      text,
      type: "addText",
      via: "typed",
    });

    const { doc } = apply(start, [note("First"), note("Second")]);

    expect(doc.items.map((item) => [item.id, item.text])).toStrictEqual([
      [id, "First"],
    ]);
  });

  it("adds text with a description and target section, falling back to activeSectionId for unknown sections", () => {
    const e = env();

    const withLater = apply(
      start,
      [{ name: "Later", type: "addSection" }],
      e
    ).doc;

    const laterId = withLater.sections[1]?.id;
    const unknownId = SectionIdSchema.parse(uuid(99));

    if (laterId === undefined) {
      throw new Error("missing Later section");
    }

    const { doc } = apply(
      withLater,
      [
        {
          context: null,
          description: "  Check pricing tier  ",
          html: null,
          sectionId: INBOX,
          text: "Selected quote",
          type: "addText",
          via: "selection",
        },
        {
          context: null,
          description: "  Ignored unknown section  ",
          html: null,
          sectionId: unknownId,
          text: "Falls back to active",
          type: "addText",
          via: "selection",
        },
      ],
      e
    );

    expect(doc.items[0]).toMatchObject({
      description: "Check pricing tier",
      sectionId: INBOX,
      text: "Selected quote",
      via: "selection",
    });
    expect(doc.items[1]).toMatchObject({
      description: "Ignored unknown section",
      sectionId: laterId,
      text: "Falls back to active",
    });
  });

  it("adds a picture with its words and target section, falling back to activeSectionId for unknown sections", () => {
    const e = env();

    const withLater = apply(
      start,
      [{ name: "Later", type: "addSection" }],
      e
    ).doc;

    const laterId = withLater.sections[1]?.id;
    const unknownId = SectionIdSchema.parse(uuid(99));

    if (laterId === undefined) {
      throw new Error("missing Later section");
    }

    const { doc } = apply(
      withLater,
      [
        {
          attachments: [pictureAttachment({ id: uuid(51) })],
          context: null,
          sectionId: INBOX,
          text: "  Layout spacing bug  ",
          type: "addAttached",
          via: "screenshot",
        },
        {
          attachments: [pictureAttachment({ id: uuid(52) })],
          context: null,
          sectionId: unknownId,
          text: "  Fallback section  ",
          type: "addAttached",
          via: "screenshot",
        },
      ],
      e
    );

    expect(doc.items[0]).toMatchObject({
      captured: null,
      sectionId: INBOX,
      text: "Layout spacing bug",
      via: "screenshot",
    });
    expect(doc.items[1]).toMatchObject({
      captured: null,
      sectionId: laterId,
      text: "Fallback section",
      via: "screenshot",
    });
  });

  it("adds a screenshot Quick Capture took as one entry with its note as words, in the section asked for, naming its picture", () => {
    const e = env();
    const withLater = apply(start, [{ name: "Later", type: "addSection" }], e);
    const later = withLater.doc.activeSectionId;

    const inInbox = apply(
      withLater.doc,
      [{ id: INBOX, type: "selectSection" }],
      e
    ).doc;

    const picture = pictureAttachment({ id: uuid(53) });

    const { doc } = apply(
      inInbox,
      [
        {
          attachments: [picture],
          context: null,
          sectionId: later,
          text: "  The red banner overlaps the field  ",
          type: "addAttached",
          via: "screenshot",
        },
      ],
      e
    );

    const [entry] = doc.items;

    expect({
      active: doc.activeSectionId,
      count: doc.items.length,
      entry: {
        attachments: entry?.attachments,
        captured: entry?.captured,
        sectionId: entry?.sectionId,
        text: entry?.text,
        via: entry?.via,
      },
      names:
        entry === undefined
          ? false
          : storedFilesOf(entry).includes(picture.image.file),
    }).toStrictEqual({
      active: INBOX,
      count: 1,
      entry: {
        attachments: [picture],
        captured: null,
        sectionId: later,
        text: "The red banner overlaps the field",
        via: "screenshot",
      },
      names: true,
    });
  });

  it("ignores a blank selection and edits that target the wrong kind", () => {
    expect(
      apply(start, [
        {
          context: null,
          html: null,
          text: "   ",
          type: "addText",
          via: "selection",
        },
      ]).doc.items
    ).toHaveLength(0);
  });

  it("keeps words beside an added file", () => {
    const { doc } = apply(start, [addAttached([fileAt(60)], "file")]);
    const id = doc.items[0]?.id;

    if (id === undefined) {
      throw new Error("missing item");
    }

    const edited = apply(doc, [
      { id, text: "Numbers for Friday", type: "editText" },
    ]).doc;

    expect(edited.items[0]).toMatchObject({
      attachments: [fileAt(60)],
      text: "Numbers for Friday",
      via: "file",
    });
    expect(ShelfDocSchema.safeParse(edited).success).toBeTruthy();
  });

  it("replaces an entry's picture in place and discards the old file", () => {
    const shot = pictureAttachment({ pins: [{ x: 480, y: 300 }] });

    const { doc } = apply(start, [
      addAttached([shot], "pin"),
      {
        context: null,
        html: null,
        text: "after",
        type: "addText",
        via: "typed",
      },
    ]);

    const [first] = doc.items;

    if (first === undefined) {
      throw new Error("missing item");
    }

    const annotated = { ...shot.image, file: `${uuid(51)}.png` };

    const replace = (image: typeof annotated) =>
      applyOp(
        doc,
        {
          attachmentId: shot.id,
          id: first.id,
          image,
          type: "replaceAttachmentImage",
        },
        env(),
        []
      );

    const result = replace(annotated);

    expect(result.doc.items.map((item) => item.id)).toStrictEqual(
      doc.items.map((item) => item.id)
    );
    expect(result.doc.items[0]?.attachments).toMatchObject([
      { image: annotated, pins: [{ x: 480, y: 300 }] },
    ]);
    expect(result.discarded).toStrictEqual([first]);
    expect(replace(shot.image).doc).toBe(doc);
  });

  it("keeps the marks drawn into a replaced picture, and drops them when the picture goes back to the bare one", () => {
    const image = {
      file: `${uuid(50)}.png`,
      heightPx: 600,
      pixelsPerDip: 2,
      widthPx: 960,
    };

    const shot = pictureAttachment({ image });
    const { doc } = apply(start, [addAttached([shot], "area")]);
    const [first] = doc.items;

    if (first === undefined) {
      throw new Error("missing item");
    }

    const annotated = { ...image, file: `${uuid(51)}.png` };
    const scene = { base: image, file: `${uuid(52)}.json` };

    const marked = applyOp(
      doc,
      {
        attachmentId: shot.id,
        id: first.id,
        image: annotated,
        scene,
        type: "replaceAttachmentImage",
      },
      env(),
      []
    );

    const bare = applyOp(
      marked.doc,
      {
        attachmentId: shot.id,
        id: first.id,
        image,
        type: "replaceAttachmentImage",
      },
      env(),
      []
    );

    expect({
      bare: bare.doc.items[0],
      discarded: bare.discarded.flatMap(storedFilesOf),
      marked: marked.doc.items[0],
    }).toStrictEqual({
      bare: first,
      discarded: [`${uuid(51)}.png`, `${uuid(52)}.json`, `${uuid(50)}.png`],
      marked: { ...first, attachments: [{ ...shot, image: annotated, scene }] },
    });
  });
});

describe(groupItems, () => {
  const e = env();

  const filled = apply(
    emptyShelf(INBOX),
    [
      { text: "Total ignores the discount", type: "compose" },
      { name: "Later", type: "addSection" },
      { text: "Check the plan picker copy", type: "compose" },
      { name: "Empty", type: "addSection" },
      { name: "Inbox", type: "addSection" },
    ],
    e
  ).doc;

  it("lists every section in order, empty ones too", () => {
    const groups = groupItems(
      { ...filled, activeSectionId: filled.sections[2]?.id ?? INBOX },
      ""
    );

    expect(
      groups.map((group) => [
        group.section.name,
        group.items.length,
        group.active,
      ])
    ).toStrictEqual([
      ["Inbox", 1, false],
      ["Later", 1, false],
      ["Empty", 0, true],
    ]);
    expect(
      groupItems(filled, "").map((group) => group.section.name)
    ).toStrictEqual(["Inbox", "Later", "Empty"]);
  });

  it("keeps only matching items and drops sections without a match", () => {
    expect(
      groupItems(filled, "PLAN copy").map((group) => [
        group.section.name,
        group.items.length,
      ])
    ).toStrictEqual([["Later", 1]]);
  });

  it("keeps the item being typed in when its words stop matching", () => {
    const typing = filled.items.find((item) => item.text.startsWith("Check"));

    expect(
      groupItems(filled, "discount", new Date(), typing?.id ?? null).map(
        (group) => [group.section.name, group.items.map(itemText)]
      )
    ).toStrictEqual([
      ["Inbox", ["Total ignores the discount"]],
      ["Later", ["Check the plan picker copy"]],
    ]);
  });
});

describe("selections with links", () => {
  it("keeps the links a stored shelf accepts, so it still loads", () => {
    const long = `https://example.com/?q=${"a".repeat(2100)}`;

    const { doc } = apply(emptyShelf(INBOX), [
      {
        context: null,
        html: `<a href="https://github.com/a/b/pull/1">PR</a> <a href="${long}">long</a>`,
        text: "PR long",
        type: "addText",
        via: "selection",
      },
    ]);

    const [item] = doc.items;

    expect(item?.links ?? null).toStrictEqual([
      { text: "PR", url: "https://github.com/a/b/pull/1" },
    ]);
    expect(parseShelfDocument(JSON.stringify(doc))?.items[0]).toStrictEqual(
      item
    );
  });

  it("loads an item saved with a file: page address, without the address", () => {
    const url =
      "file:///Users/levin/Design-Expo/03_Standmaterial/Anforderung.html";

    const { doc } = apply(emptyShelf(INBOX), [
      {
        context: {
          app: "Zen",
          appLink: null,
          code: null,
          title: "Anmeldung",
          url,
        },
        html: null,
        text: "Anmeldung",
        type: "addText",
        via: "selection",
      },
    ]);

    const item = parseShelfDocument(JSON.stringify(doc))?.items[0];

    expect(item?.context?.url).toBeNull();
    expect(item?.context?.app).toBe("Zen");
  });

  it("turns stored file names into one plain name on load", () => {
    const stored = `${uuid(60)}.txt`;

    const name = (raw: string): string | undefined =>
      StoredFileSchema.safeParse({ bytes: 1, name: raw, stored }).data?.name;

    expect(name("")).toBeUndefined();
    expect(
      [".", "..", "../../etc/passwd", String.raw`a\b`, "a\0b"].map(name)
    ).toStrictEqual(["File", "File", ".._.._etc_passwd", "a_b", "a_b"]);
    expect(name("Report.txt")).toBe("Report.txt");
  });

  it.each(["__init__", "  return value\n", "[endpoint]: https://example.com"])(
    "drags the selection %j out exactly as it was copied, and as the shelf shows it once edited",
    (text) => {
      const { doc } = apply(emptyShelf(INBOX), [
        { context: null, html: null, text, type: "addText", via: "selection" },
      ]);

      const [item] = doc.items;

      if (item === undefined) {
        throw new Error("missing item");
      }

      const [edited] = apply(doc, [
        { id: item.id, text: "**init** runs", type: "editText" },
      ]).doc.items;

      expect([itemText(item), itemText(edited ?? item)]).toStrictEqual([
        text,
        "init runs",
      ]);
    }
  );

  it("reads a selection a shelf kept before it knew the captured words as captured as it stands, and a typed note as typed", () => {
    const stored = (id: number, via: string) => ({
      attachments: [],
      color: null,
      context: null,
      createdAt: "2026-11-20T09:00:00.000Z",
      description: "",
      done: false,
      due: null,
      html: null,
      id: uuid(id),
      kind: "text",
      links: [],
      sectionId: INBOX,
      steps: [],
      text: "__init__",
      via,
      windows: [],
    });

    const doc = parseShelfDocument(
      JSON.stringify({
        activeSectionId: INBOX,
        items: [stored(20, "selection"), stored(21, "typed")],
        schemaVersion: 4,
        sections: [{ id: INBOX, name: "Inbox" }],
      })
    );

    const [selection, typed] = doc?.items ?? [];

    if (doc === null || selection === undefined || typed === undefined) {
      throw new Error("not read");
    }

    const [edited] = apply(doc, [
      { id: selection.id, text: "__init__ runs", type: "editText" },
    ]).doc.items;

    expect(
      [selection, typed, edited ?? selection].map((item) => itemText(item))
    ).toStrictEqual(["__init__", "init", "init runs"]);
  });

  it("saves an edited selection with no HTML beside its words, so a build that knows only `html` never pairs the copied HTML with new words, and going back to the captured words copies that HTML again", () => {
    const added = apply(emptyShelf(INBOX), [
      {
        context: null,
        html: "<b>bold</b> text",
        text: "bold text",
        type: "addText",
        via: "selection",
      },
    ]).doc;

    const id = added.items[0]?.id ?? never();

    const edited = apply(added, [
      { id, text: "bold words", type: "editText" },
    ]).doc;

    // As the shelf is written to disk.
    const file = JSON.stringify(edited);

    const saved = z
      .object({ items: z.array(z.looseObject({ html: z.unknown() })) })
      .parse(JSON.parse(file));

    const [back] = apply(edited, [{ id, text: "bold text", type: "editText" }])
      .doc.items;

    expect({
      back: copiedText(back),
      saved: saved.items[0]?.html,
    }).toStrictEqual({
      back: { html: "<b>bold</b> text", text: "bold text" },
      saved: null,
    });
  });

  it("copies an edited selection without the HTML it was copied with", () => {
    const added = apply(emptyShelf(INBOX), [
      {
        context: null,
        html: "<b>bold</b>",
        text: "bold",
        type: "addText",
        via: "selection",
      },
    ]).doc;

    const [item] = added.items;

    if (item === undefined) {
      throw new Error("missing item");
    }

    const [edited] = apply(added, [
      { id: item.id, text: "plain", type: "editText" },
    ]).doc.items;

    expect(edited === undefined ? null : copiedNote(edited)).toStrictEqual({
      html: "<p>plain</p>",
      text: "plain",
    });
  });
});

const capture = (file: string, text: string, html: string | null) => {
  const added = apply(emptyShelf(INBOX), [
    {
      context: {
        app: "Code",
        appLink: null,
        code: {
          file: `/Users/anna/p/${file}`,
          line: null,
          root: "/Users/anna/p",
        },
        title: `${file} — p`,
        url: null,
      },
      html,
      text,
      type: "addText",
      via: "selection",
    },
  ]).doc;

  const [item] = added.items;

  if (item === undefined) {
    throw new Error("missing item");
  }

  return { added, item };
};

const copiedAfter = (file: string, edit: string) => {
  const { added, item } = capture(
    file,
    "def __init__(self):\n    pass\n",
    "<span>def __init__</span>"
  );

  const [edited] = apply(added, [{ id: item.id, text: edit, type: "editText" }])
    .doc.items;

  return edited === undefined ? null : copiedNote(edited);
};

describe("a code capture's copy", () => {
  it("copies as the code block it shows, never the editor's HTML, while its text is the captured words", () => {
    const { item } = capture(
      "recall.py",
      "def __init__(self):\n    pass\n",
      "<span>def __init__</span>"
    );

    expect(copiedNote(item)).toStrictEqual({
      html: '<pre><code class="language-py">def __init__(self):\n    pass\n</code></pre>',
      text: "def __init__(self):\n    pass\n",
    });
  });

  it("copies an edited one as the code block it shows: its words as typed in plain text, <pre><code> of its language in HTML, the same text in both", () => {
    expect([
      copiedAfter("recall.py", "def __init__(self):\n    return *a*  # <1>"),
      copiedAfter("recall.py", "call()\n"),
    ]).toStrictEqual([
      {
        html: '<pre><code class="language-py">def __init__(self):\n    return *a*  # &lt;1></code></pre>',
        text: "def __init__(self):\n    return *a*  # <1>",
      },
      {
        html: '<pre><code class="language-py">call()\n</code></pre>',
        text: "call()\n",
      },
    ]);
  });

  it("copies an edited Markdown file's selection as the Markdown the shelf shows", () => {
    expect(copiedAfter("notes.md", "__bold__ and *plain*")).toStrictEqual({
      html: "<p><strong>bold</strong> and <em>plain</em></p>",
      text: "bold and plain",
    });
  });
});

describe("sections", () => {
  const e = env();

  const filled = apply(
    emptyShelf(INBOX),
    [
      { text: "first", type: "compose" },
      { name: "Later", type: "addSection" },
      { text: "second", type: "compose" },
      { text: "third", type: "compose" },
    ],
    e
  ).doc;

  const [, later] = filled.sections;

  if (later === undefined) {
    throw new Error("missing fixture");
  }

  it("adds a section for new items, or picks the one with that name", () => {
    expect(filled.sections.map((section) => section.name)).toStrictEqual([
      "Inbox",
      "Later",
    ]);
    expect(filled.activeSectionId).toBe(later.id);
    expect(
      apply(filled, [{ name: " inbox ", type: "addSection" }], e).doc
        .activeSectionId
    ).toBe(INBOX);
  });

  it("renames a section, unless another one has the name", () => {
    expect(
      apply(
        filled,
        [{ id: later.id, name: " Soon ", type: "renameSection" }],
        e
      ).doc.sections[1]?.name
    ).toBe("Soon");
    expect(
      apply(filled, [{ id: later.id, name: "Inbox", type: "renameSection" }], e)
        .doc
    ).toStrictEqual(filled);
  });

  it("deletes a section with its items and moves new items to the first section", () => {
    const { discarded, doc } = apply(
      filled,
      [{ id: later.id, type: "removeSection" }],
      e
    );

    expect(doc.sections.map((section) => section.name)).toStrictEqual([
      "Inbox",
    ]);
    expect(doc.items.map((item) => item.text)).toStrictEqual(["first"]);
    expect(doc.activeSectionId).toBe(INBOX);
    expect(discarded).toBe(2);
    expect(ShelfDocSchema.safeParse(doc).success).toBeTruthy();
  });

  it("keeps the last section", () => {
    const only = emptyShelf(INBOX);

    expect(
      apply(only, [{ id: INBOX, type: "removeSection" }], e).doc
    ).toStrictEqual(only);
  });

  it("archives the checked items of the section asked for without deleting them", () => {
    const [first] = filled.items;

    if (first === undefined) {
      throw new Error("missing fixture");
    }

    const { discarded, doc } = apply(
      filled,
      [
        { id: first.id, type: "toggleDone" },
        { sectionId: INBOX, type: "clearDone" },
      ],
      e
    );

    expect(discarded).toBe(0);
    expect(activeItems(doc)).toHaveLength(2);
    expect(archivedItems(doc).map((item) => item.id)).toStrictEqual([first.id]);
    expect(archivedItems(doc)[0]?.archivedFrom).toBe("Inbox");
  });
});

describe("moveItem", () => {
  it("moves an item to the end of another section and ignores unknown sections", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { text: "first", type: "compose" },
        { name: "Later", type: "addSection" },
        { text: "second", type: "compose" },
      ],
      e
    ).doc;

    const [first] = filled.items;
    const later = filled.sections[1]?.id;

    if (first === undefined || later === undefined) {
      throw new Error("missing fixture");
    }

    const moved = apply(
      filled,
      [{ id: first.id, sectionId: later, type: "moveItem" }],
      e
    ).doc;

    expect(moved.items.map((item) => [item.id, item.sectionId])).toStrictEqual([
      [filled.items[1]?.id, later],
      [first.id, later],
    ]);
    expect(
      apply(
        filled,
        [
          {
            id: first.id,
            sectionId: SectionIdSchema.parse(uuid(80)),
            type: "moveItem",
          },
        ],
        e
      ).doc
    ).toStrictEqual(filled);
  });
});

describe(itemsAsList, () => {
  it("numbers items with their links, indenting the lines that follow", () => {
    const e = env();

    const { doc } = apply(
      emptyShelf(INBOX),
      [
        {
          context: {
            app: "Chrome",
            appLink: null,
            code: null,
            title: "Pricing",
            url: "https://example.com/pricing",
          },
          text: "Trial needs a card",
          html: null,
          type: "addText",
          via: "selection",
        },
        { text: "Ask Nina\nabout Q3", type: "compose" },
        { text: "done already", type: "compose" },
      ],
      e
    );

    const last = doc.items.at(-1);

    if (last === undefined) {
      throw new Error("missing item");
    }

    const marked = apply(doc, [{ id: last.id, type: "toggleDone" }], e).doc;

    const open = marked.items.filter((item) => !item.done);

    expect(itemsAsList(open)).toStrictEqual({
      count: 2,
      html: '<ol><li>Trial needs a card (<a href="https://example.com/pricing">https://example.com/pricing</a>)</li><li>Ask Nina<br>about Q3</li></ol>',
      text: "1. Trial needs a card (https://example.com/pricing)\n2. Ask Nina\n   about Q3",
    });
    expect(itemsAsList(marked.items).count).toBe(3);
    expect(itemTextWithLink(marked.items[0] ?? last)).toBe(
      "Trial needs a card\nhttps://example.com/pricing"
    );
  });
});

describe(htmlWithPicture, () => {
  it("puts the picture after the HTML, inside it", () => {
    expect(
      htmlWithPicture("<ol><li>Fix the &lt;nav&gt;</li></ol>", {
        alt: 'The "nav" bar',
        base64: "iVBORw0KGgo=",
        width: 480.4,
      })
    ).toBe(
      '<ol><li>Fix the &lt;nav&gt;</li></ol><p><img src="data:image/png;base64,iVBORw0KGgo=" width="480" alt="The &quot;nav&quot; bar"></p>'
    );
  });
});

const UNTAGGED = { color: null };

const tagged = (ops: (item: ShelfItem) => readonly ShelfOp[]) => {
  const e = env();

  const { doc } = apply(emptyShelf(INBOX), [{ text: "x", type: "compose" }], e);

  const [item] = doc.items;

  if (item === undefined) {
    throw new Error("missing item");
  }

  return apply(doc, ops(item), e).doc;
};

const setColor = (item: ShelfItem, color: string | null): ShelfOp =>
  ShelfOpSchema.parse({ color, id: item.id, type: "setColor" });

describe("setColor", () => {
  it("tags an item with a preset and clears it again", () => {
    const doc = tagged((item) => [setColor(item, "green")]);

    expect(tagOf(doc.items[0] ?? UNTAGGED)).toBe("green");
    expect(
      tagged((item) => [setColor(item, "green"), setColor(item, null)]).items[0]
        ?.color
    ).toBeNull();
  });

  it("keeps a custom colour in lowercase, with its nearest preset beside it", () => {
    const [item] = tagged((each) => [setColor(each, "#EC4899")]).items;

    expect(item?.customColor).toBe("#ec4899");
    expect(item?.color).toBe("red");
    expect(tagHex(item ?? UNTAGGED)).toBe("#ec4899");
  });

  it("drops a custom colour for a preset or for none", () => {
    const [preset] = tagged((item) => [
      setColor(item, "#14b8a6"),
      setColor(item, "blue"),
    ]).items;

    const [none] = tagged((item) => [
      setColor(item, "#14b8a6"),
      setColor(item, null),
    ]).items;

    expect(preset).not.toHaveProperty("customColor");
    expect(tagOf(preset ?? UNTAGGED)).toBe("blue");
    expect(none).not.toHaveProperty("customColor");
    expect(tagOf(none ?? UNTAGGED)).toBeNull();
  });

  it("gives colours with little colour in them grey", () => {
    expect(
      ["#000000", "#ffffff", "#808080"].map((hex) =>
        nearestPreset(HexColorSchema.parse(hex))
      )
    ).toStrictEqual(["gray", "gray", "gray"]);
  });

  it("rejects a colour that is neither a preset nor #rrggbb", () => {
    expect(
      ShelfOpSchema.safeParse({ color: "#abc", id: uuid(1), type: "setColor" })
        .success
    ).toBeFalsy();
  });

  it("reads a custom colour back, and a build without them shows its preset", () => {
    const doc = tagged((item) => [setColor(item, "#14b8a6")]);
    const saved = JSON.stringify(doc);

    expect(parseShelfDocument(saved)).toStrictEqual(doc);

    // What a build without custom colours writes back: the key it doesn't know is gone.
    const olderCopy = JSON.stringify({
      ...doc,
      items: doc.items.map(({ customColor: _dropped, ...item }) => item),
    });

    const [item] = parseShelfDocument(olderCopy)?.items ?? [];

    expect(item?.color).toBe("green");
    expect(tagOf(item ?? UNTAGGED)).toBe("green");
  });
});

const step = (n: number, done = false) => ({
  done,
  id: `3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1d${String(n).padStart(2, "0")}`,
  text: `Step ${n}`,
});

describe(withStepBack, () => {
  it("puts a removed step back where it was, keeping ticks made since", () => {
    const now = [step(1, true), step(3)];

    expect(withStepBack(now, { index: 1, step: step(2) })).toStrictEqual([
      step(1, true),
      step(2),
      step(3),
    ]);
  });

  it("puts it at the end when the list has since got shorter", () => {
    expect(withStepBack([step(1)], { index: 4, step: step(5) })).toStrictEqual([
      step(1),
      step(5),
    ]);
  });

  it("does nothing when the step is already back", () => {
    expect(
      withStepBack([step(1), step(2)], { index: 0, step: step(2) })
    ).toStrictEqual([step(1), step(2)]);
  });
});

describe(withPinLabel, () => {
  it("changes only that pin's label, keeping where every pin is", () => {
    const pins = [
      { label: "Title", x: 10, y: 20 },
      { x: 30, y: 40 },
    ];

    expect(withPinLabel(pins, 1, "Error text")).toStrictEqual([
      { label: "Title", x: 10, y: 20 },
      { label: "Error text", x: 30, y: 40 },
    ]);
  });

  it("leaves the pins alone when that pin is gone", () => {
    expect(withPinLabel([{ x: 1, y: 2 }], 3, "Gone")).toStrictEqual([
      { x: 1, y: 2 },
    ]);
  });
});

describe(fitText, () => {
  it("keeps text that fits", () => {
    expect(fitText("Quote", 5)).toBe("Quote");
  });

  it("cuts longer text to the limit, ending in an ellipsis", () => {
    expect(fitText("Quotes", 5)).toBe("Quot…");
  });
});

describe("a version 3 shelf from 0.4.0", () => {
  it("reads a version 3 shelf with archived items as the current version, each still archived with its date, its section name and its colour", () => {
    const doc = parseShelfDocument(`${JSON.stringify(v3Archived, null, 2)}\n`);

    expect(doc?.schemaVersion).toBe(5);
    expect(
      doc === null
        ? []
        : archivedItems(doc).map((item) => [
            item.archivedAt,
            item.archivedFrom,
            item.archivedSectionGone ?? false,
            item.customColor ?? null,
          ])
    ).toStrictEqual([
      ["2026-11-20T16:05:00.000Z", "Work", false, "#e53e3e"],
      ["2026-11-21T09:00:00.000Z", "Inbox", false, null],
      ["2026-11-19T17:45:00.000Z", "Old project", true, null],
    ]);
  });
});

const idsOf = (doc: ShelfDoc) =>
  doc.items.flatMap((item) => item.attachments.map((a) => a.id));

/** A shelf with one note holding these attachments, and that note's id. */
const noteWith = (attachments: readonly ReturnType<typeof fileAt>[]) => {
  const { doc } = apply(emptyShelf(INBOX), [
    { text: "Chairs", type: "compose" },
  ]);

  const [note] = doc.items;

  if (note === undefined) {
    throw new Error("no note");
  }

  const attached = applyOp(
    doc,
    { attachments, id: note.id, type: "attach" },
    env(),
    []
  ).doc;

  return { doc: attached, id: note.id };
};

describe("attachment operations", () => {
  it(`attaches in order, each id once, up to ${ATTACHMENTS_MAX}, and changes nothing when none fits`, () => {
    const ten = Array.from({ length: 10 }, (_, at) => fileAt(30 + at * 2));
    const { doc, id } = noteWith(ten);
    const [a, b, c] = [fileAt(60), fileAt(62), fileAt(64)];

    const full = applyOp(
      doc,
      { attachments: [a, a, ten[0] ?? a, b, c], id, type: "attach" },
      env(),
      []
    ).doc;

    const again = applyOp(
      full,
      { attachments: [fileAt(66)], id, type: "attach" },
      env(),
      []
    );

    expect(idsOf(full)).toStrictEqual([...ten, a, b].map((x) => x.id));
    expect(ShelfDocSchema.safeParse(full).success).toBeTruthy();
    expect(again.doc).toBe(full);
  });

  it("puts a removed attachment back where it was, once", () => {
    const [a, b, c] = [fileAt(30), imageAt(32), fileAt(34)];
    const { doc, id } = noteWith([a, b, c]);

    const removed = applyOp(
      doc,
      { attachmentId: b.id, id, type: "removeAttachment" },
      env(),
      []
    );

    const back = applyOp(
      removed.doc,
      { attachment: b, id, index: 1, type: "insertAttachment" },
      env(),
      []
    ).doc;

    const twice = applyOp(
      back,
      { attachment: b, id, index: 0, type: "insertAttachment" },
      env(),
      []
    );

    expect({
      back: idsOf(back),
      discarded: removed.discarded,
      removed: idsOf(removed.doc),
      twice: twice.doc,
    }).toStrictEqual({
      back: [a.id, b.id, c.id],
      discarded: [],
      removed: [a.id, c.id],
      twice: back,
    });
  });

  it("brings a deleted item back with its attachments, and discards their files with it past the undo limit", () => {
    const { doc, id } = noteWith([imageAt(30), fileAt(32)]);

    const restored = apply(doc, [
      { id, type: "remove" },
      { type: "undoRemove" },
    ]);

    const pending: Removed[] = Array.from({ length: UNDO_MAX }, () => ({
      index: 0,
      item: doc.items[0] ?? never(),
    }));

    const notes = apply(doc, [{ text: "Other", type: "compose" }]).doc;
    const other = notes.items[1]?.id ?? never();

    const past = applyOp(notes, { id: other, type: "remove" }, env(), pending);

    expect({
      discarded: past.discarded.flatMap(storedFilesOf),
      restored: restored.doc.items[0]?.attachments,
    }).toStrictEqual({
      discarded: [`${uuid(31)}.png`, `${uuid(33)}.pdf`],
      restored: doc.items[0]?.attachments,
    });
    expect(idsOf(restored.doc)).toStrictEqual([uuid(30), uuid(32)]);
  });

  it("replaces an attached picture in place, keeping its name and pins, and lets the old files go", () => {
    const pinned = AttachedImageSchema.parse(
      attachedImage(30, {
        pins: [{ label: "Here", x: 5, y: 5 }],
        scene: { base: pictureAt(32), file: `${uuid(33)}.json` },
      })
    );

    const { doc, id } = noteWith([pinned, fileAt(40)]);

    const replaced = applyOp(
      doc,
      {
        attachmentId: pinned.id,
        id,
        image: pictureAt(34),
        type: "replaceAttachmentImage",
      },
      env(),
      []
    );

    const kept = new Set(replaced.doc.items.flatMap(storedFilesOf));

    expect({
      attachment: replaced.doc.items[0]?.attachments[0],
      goes: replaced.discarded
        .flatMap(storedFilesOf)
        .filter((file) => !kept.has(file)),
    }).toStrictEqual({
      attachment: {
        addedAt: pinned.addedAt,
        id: pinned.id,
        image: pictureAt(34),
        kind: "image",
        name: pinned.name,
        pins: [{ label: "Here", x: 5, y: 5 }],
      },
      goes: [`${uuid(31)}.png`, `${uuid(33)}.json`, `${uuid(32)}.png`],
    });
  });

  it("keeps an attached picture's pins on it, clamped to its size, and leaves files alone", () => {
    const picture = imageAt(30);
    const file = fileAt(32);
    const { doc, id } = noteWith([picture, file]);

    const pinned = apply(doc, [
      {
        attachmentId: picture.id,
        id,
        pins: [{ label: "  Corner  ", x: 5000, y: -3 }],
        type: "setAttachmentPins",
      },
      {
        attachmentId: file.id,
        id,
        pins: [{ x: 1, y: 1 }],
        type: "setAttachmentPins",
      },
    ]).doc;

    expect(pinned.items[0]?.attachments).toStrictEqual([
      { ...picture, pins: [{ label: "Corner", x: 959, y: 0 }] },
      file,
    ]);
  });
});

/** A context from Code holding this file and project folder, as the system would report it. */
const codeContext = (file: string, root: string | null) => ({
  app: "Code",
  appLink: null,
  code: { file, line: null, root },
  title: "a.ts — proj",
  url: null,
});

describe("where in the code an item came from", () => {
  it("reads a version 4 shelf saved before it with no place in the code, as version 5", () => {
    const savedBefore = {
      ...v3,
      items: v3.items.map((item) => ({ ...item, attachments: [] })),
      schemaVersion: 4,
    };

    const doc = parseShelfDocument(JSON.stringify(savedBefore));

    expect(doc?.schemaVersion).toBe(5);
    expect(doc?.items.map((item) => item.context?.code)).toStrictEqual(
      v3.items.map((item) => (item.context === null ? undefined : null))
    );
  });

  it("keeps a file and the project folder it sits in", () => {
    const context = codeContext(
      "/Users/anna/dev/proj/src/a.ts",
      "/Users/anna/dev/proj"
    );

    expect(ContextSchema.parse(context).code).toStrictEqual(context.code);
  });

  it.each([
    ["a folder elsewhere", "/Users/anna/dev/other"],
    ["a folder whose name only starts the same", "/Users/anna/dev/pro"],
    ["the file itself", "/Users/anna/dev/proj/src/a.ts"],
  ])("refuses %s as the project", (_, root) => {
    expect(
      CodePlaceSchema.safeParse(
        codeContext("/Users/anna/dev/proj/src/a.ts", root).code
      ).success
    ).toBeFalsy();
  });

  it("refuses a path longer than the shelf keeps", () => {
    const file = `/${"a".repeat(4096)}`;

    expect(file).toHaveLength(4097);
    expect(
      CodePlaceSchema.safeParse(codeContext(file, null).code).success
    ).toBeFalsy();
  });

  it.each([
    ["a file that is no whole path", "src/a.ts", null],
    [
      "a file that steps out of its project",
      "/Users/anna/dev/proj/../other/a.ts",
      "/Users/anna/dev/proj",
    ],
    ["a file with a dot step", "/Users/anna/dev/proj/./a.ts", null],
  ])("refuses %s", (_, file, root) => {
    expect(
      CodePlaceSchema.safeParse(codeContext(file, root).code).success
    ).toBeFalsy();
  });

  it("reads an item whose place in the code is odd without that place, never without the item", () => {
    const context = codeContext("src/a.ts", "/Users/anna/dev/other");

    expect(ContextSchema.parse(context)).toStrictEqual({
      ...context,
      code: null,
    });
  });
});

/** Whether the shelf's first item still holds the words it was captured with. */
const asCaptured = (doc: ShelfDoc): boolean => {
  const [item] = doc.items;
  const place = item?.context?.code ?? null;

  return (
    item !== undefined && place !== null && isCapturedText(place, item.text)
  );
};

describe("a capture's words, known again when its file is opened", () => {
  const file = "/Users/anna/dev/proj/src/a.ts";
  const start = emptyShelf(INBOX);
  // The first id env() gives.
  const id = ItemIdSchema.parse(uuid(11));

  const captured = (text: string): MainOp => ({
    context: codeContext(file, "/Users/anna/dev/proj"),
    html: null,
    text,
    type: "addText",
    via: "selection",
  });

  it("knows a capture's words for its own, in the one step that adds it", () => {
    const { doc } = apply(start, [captured("retry();")]);

    expect(asCaptured(doc)).toBeTruthy();
    expect(doc.items[0]?.context?.code).toMatchObject({ file, line: null });
  });

  it("no longer does once the words are edited, and does again when the edit is taken back", () => {
    const edited = apply(start, [
      captured("retry();"),
      { id, text: "other();", type: "editText" },
    ]);

    expect(asCaptured(edited.doc)).toBeFalsy();
    expect(
      asCaptured(
        applyOp(
          edited.doc,
          { id, text: "retry();", type: "editText" },
          env(),
          edited.pending
        ).doc
      )
    ).toBeTruthy();
  });

  it("knows a capture's words when they are as long as the shelf keeps", () => {
    const { doc } = apply(start, [captured("a".repeat(TEXT_MAX))]);

    expect(asCaptured(doc)).toBeTruthy();
  });

  it("knows no words for a capture longer than the shelf keeps, so a click looks for no line", () => {
    // The words kept are only the selection's start: the whole of it may be nowhere in the file.
    const { doc } = apply(start, [captured("a".repeat(TEXT_MAX + 5))]);

    expect(asCaptured(doc)).toBeFalsy();
    expect(doc.items[0]?.context?.code).toMatchObject({ file, line: null });
  });

  it("keeps nothing of the words but a mark that survives the shelf's own file", () => {
    const { doc } = apply(start, [captured("retry();")]);
    const read = ShelfDocSchema.parse(structuredClone(doc));

    expect(asCaptured(read)).toBeTruthy();
    expect(JSON.stringify(read.items[0]?.context)).not.toContain("retry");
  });

  it("knows no words for an item saved before the mark, or with one that reads odd", () => {
    const { doc } = apply(start, [captured("retry();")]);

    const without = (mark: string | number | undefined): ShelfDoc =>
      ShelfDocSchema.parse({
        ...doc,
        items: doc.items.map((item) => ({
          ...item,
          context: {
            ...item.context,
            code: { file, line: null, mark, root: "/Users/anna/dev/proj" },
          },
        })),
      });

    expect(asCaptured(without(undefined))).toBeFalsy();
    expect(asCaptured(without("../../etc"))).toBeFalsy();
    expect(without(42).items[0]?.context?.code).toMatchObject({ file });
  });
});

describe("an added file's origin", () => {
  const PLAN = { bytes: 10, name: "a.pdf", stored: `${uuid(70)}.pdf` };

  const added = (origin?: string) => {
    const attached = AttachedFileSchema.parse({
      addedAt: "2026-10-22T10:00:00.000Z",
      file: PLAN,
      id: uuid(71),
      kind: "file",
    });

    return apply(emptyShelf(INBOX), [
      addAttached(
        [origin === undefined ? attached : { ...attached, origin }],
        "file"
      ),
    ]).doc;
  };

  it.each([
    "/Users/someone/Projects/a.pdf",
    "C:\\Users\\someone\\Documents\\a.pdf",
  ])("keeps the path %s was added from, through a save", (origin) => {
    const doc = added(origin);

    expect(doc.items[0]?.attachments).toMatchObject([{ origin }]);
    expect(parseShelfDocument(JSON.stringify(doc))?.items[0]).toStrictEqual(
      doc.items[0]
    );
  });

  it("adds no origin to a file added without one", () => {
    expect(added().items[0]?.attachments[0]).not.toHaveProperty("origin");
  });

  it("is found by the folder it came from, never by the home folder's own parts", () => {
    const doc = added("/Users/someone/Projects/Office move/a.pdf");
    const home = "/Users/someone";

    const found = (query: string) =>
      groupItems(doc, query, new Date(), null, home).flatMap(
        (group) => group.items
      ).length;

    expect([
      found("office move"),
      found("~/projects"),
      found("someone"),
      found("users"),
    ]).toStrictEqual([1, 1, 0, 0]);
  });

  it("is found in the Archive by the folder it came from, never by the home folder's own parts", () => {
    const shelf = added("/Users/someone/Projects/Office move/a.pdf");
    const [file] = shelf.items;

    const doc =
      file === undefined
        ? shelf
        : apply(shelf, [{ ids: [file.id], type: "archive" }]).doc;

    const home = "/Users/someone";
    const now = new Date();

    const found = (query: string) => [
      filterArchivedItems(doc, query, now, home).length,
      countArchivedMatches(doc, query, now, home),
    ];

    expect([
      found("office move"),
      found("~/projects"),
      found("someone"),
      found("users"),
    ]).toStrictEqual([
      [1, 1],
      [1, 1],
      [0, 0],
      [0, 0],
    ]);
  });
});

describe(itemSourceText, () => {
  it("copies the whole window title, the app and the address, once each", () => {
    const item: ShelfItem = {
      ...NO_META,
      captured: null,
      color: null,
      context: null,
      createdAt: "2026-10-22T10:00:00.000Z",
      done: false,
      html: null,
      id: ItemIdSchema.parse(uuid(10)),
      links: [],
      sectionId: INBOX,
      text: "Some words",
      via: "typed",
    };

    expect(
      itemSourceText({
        ...item,
        context: {
          app: "Safari",
          appLink: null,
          code: null,
          title: "Fix flaky upload test · Pull Request #482 · inset/shelf",
          url: "https://github.com/inset/shelf/pull/482",
        },
      })
    ).toBe(
      "Fix flaky upload test · Pull Request #482 · inset/shelf\nSafari\nhttps://github.com/inset/shelf/pull/482"
    );
    expect(
      itemSourceText({
        ...item,
        context: {
          app: "Finder",
          appLink: null,
          code: null,
          title: "Finder",
          url: null,
        },
      })
    ).toBe("Finder");
    expect(itemSourceText({ ...item, context: null })).toBe("");
  });
});

describe("archive", () => {
  it("hides archived items from active sections and groupItems while keeping done state", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { text: "Keep me", type: "compose" },
        { text: "Archive me", type: "compose" },
      ],
      e
    ).doc;

    const [keep, toArchive] = filled.items;

    if (keep === undefined || toArchive === undefined) {
      throw new Error("missing items");
    }

    const { discarded, doc } = apply(
      filled,
      [{ ids: [toArchive.id], type: "archive" }],
      e
    );

    expect(discarded).toBe(0);
    expect(itemsInSection(doc, INBOX).map((item) => item.id)).toStrictEqual([
      keep.id,
    ]);
    expect(
      groupItems(doc, "").flatMap((g) => g.items.map((item) => item.id))
    ).toStrictEqual([keep.id]);

    const [archived] = archivedItems(doc);

    expect(archived).toMatchObject({
      archivedFrom: "Inbox",
      done: false,
      id: toArchive.id,
    });
    expect(archived?.archivedAt).toBeDefined();
  });

  it("restores archived items back to their original section while it still exists", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { name: "Work", type: "addSection" },
        { text: "Archived work item", type: "compose" },
      ],
      e
    ).doc;

    const [, workSection] = filled.sections;
    const [archivedWork] = filled.items;

    if (workSection === undefined || archivedWork === undefined) {
      throw new Error("missing fixture");
    }

    const restored = apply(
      filled,
      [
        { ids: [archivedWork.id], type: "archive" },
        { ids: [archivedWork.id], type: "unarchive" },
      ],
      e
    ).doc;

    const backInWork = restored.items.find(
      (item) => item.id === archivedWork.id
    );

    expect(backInWork?.sectionId).toBe(workSection.id);
    expect(backInWork?.archivedAt).toBeUndefined();
  });

  it("preserves archived items when their section is deleted and falls back on restore", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { name: "Work", type: "addSection" },
        { text: "Active work item", type: "compose" },
        { text: "Archived work item", type: "compose" },
      ],
      e
    ).doc;

    const [, workSection] = filled.sections;
    const [activeWork, archivedWork] = filled.items;

    if (
      workSection === undefined ||
      activeWork === undefined ||
      archivedWork === undefined
    ) {
      throw new Error("missing fixture");
    }

    const renamedAndDeleted = apply(
      filled,
      [
        { ids: [archivedWork.id], type: "archive" },
        { id: workSection.id, name: "Client Work", type: "renameSection" },
        { id: workSection.id, type: "removeSection" },
      ],
      e
    );

    expect(renamedAndDeleted.discarded).toBe(1);
    expect(activeItems(renamedAndDeleted.doc)).toHaveLength(0);

    const [survivor] = archivedItems(renamedAndDeleted.doc);

    expect(
      survivor === undefined
        ? null
        : archivedSectionName(survivor, renamedAndDeleted.doc.sections)
    ).toBe("Client Work");
    expect(
      parseShelfDocument(JSON.stringify(renamedAndDeleted.doc))
    ).not.toBeNull();

    const restoredToFallback = apply(
      renamedAndDeleted.doc,
      [{ ids: [archivedWork.id], type: "unarchive" }],
      e
    ).doc;

    const backInInbox = restoredToFallback.items.find(
      (item) => item.id === archivedWork.id
    );

    expect(
      backInInbox !== undefined &&
        backInInbox.sectionId === INBOX &&
        !isArchived(backInInbox)
    ).toBeTruthy();
  });

  it("keeps every item in an existing section when an archived item's section is deleted", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { name: "Later", type: "addSection" },
        { name: "Work", type: "addSection" },
        { text: "Archived work item", type: "compose" },
      ],
      e
    ).doc;

    const [, later, work] = filled.sections;
    const [archived] = filled.items;

    if (later === undefined || work === undefined || archived === undefined) {
      throw new Error("missing fixture");
    }

    const deleted = apply(
      filled,
      [
        { ids: [archived.id], type: "archive" },
        { id: work.id, type: "removeSection" },
      ],
      e
    ).doc;

    // Earlier versions reject a shelf with an item whose section is gone, and start empty.
    const sectionIds = new Set(deleted.sections.map((section) => section.id));

    expect(
      deleted.items.every((item) => sectionIds.has(item.sectionId))
    ).toBeTruthy();

    const [kept] = archivedItems(deleted);

    expect(
      kept === undefined ? null : archivedSectionName(kept, deleted.sections)
    ).toBe("Work");

    // Restore puts it in the section active then, not the one active when its section was deleted.
    const restored = apply(
      deleted,
      [
        { id: later.id, type: "selectSection" },
        { ids: [archived.id], type: "unarchive" },
      ],
      e
    ).doc;

    const back = restored.items.find((item) => item.id === archived.id);

    expect(back?.sectionId).toBe(later.id);
    expect(back?.archivedSectionGone).toBeUndefined();
  });

  it("keeps an archived item's first section name when the section it moved to is deleted too", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { name: "Later", type: "addSection" },
        { name: "Work", type: "addSection" },
        { text: "Work note", type: "compose" },
      ],
      e
    ).doc;

    const [, later, work] = filled.sections;
    const [note] = filled.items;

    if (later === undefined || work === undefined || note === undefined) {
      throw new Error("missing fixture");
    }

    const deleted = apply(
      filled,
      [
        { ids: [note.id], type: "archive" },
        { id: later.id, type: "selectSection" },
        { id: work.id, type: "removeSection" },
        { id: later.id, type: "removeSection" },
      ],
      e
    ).doc;

    const kept = deleted.items.find((item) => item.id === note.id);
    const sectionIds = new Set(deleted.sections.map((section) => section.id));

    expect(
      kept === undefined ? null : archivedSectionName(kept, deleted.sections)
    ).toBe("Work");
    expect(kept !== undefined && sectionIds.has(kept.sectionId)).toBeTruthy();
  });

  it("undoes a restore with the item's archive date and section as they were", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { name: "Work", type: "addSection" },
        { text: "Old note", type: "compose" },
      ],
      e
    ).doc;

    const [, work] = filled.sections;
    const [note] = filled.items;

    if (work === undefined || note === undefined) {
      throw new Error("missing fixture");
    }

    const archived = apply(
      filled,
      [{ ids: [note.id], type: "archive" }],
      e
    ).doc;

    const states = archivedStates(archived, [note.id]);

    const later = {
      ...e,
      now: () => new Date("2026-11-30T10:00:00.000Z"),
    };

    const undone = apply(
      archived,
      [
        { ids: [note.id], type: "unarchive" },
        { items: [...states], type: "rearchive" },
      ],
      later
    ).doc;

    const back = undone.items.find((item) => item.id === note.id);

    expect(back?.archivedAt).toBe("2026-10-22T10:00:00.000Z");
    expect(back?.sectionId).toBe(work.id);
    expect(
      back === undefined ? null : archivedSectionName(back, undone.sections)
    ).toBe("Work");
  });

  it("undoes a restore of an item whose section was deleted without taking the section it went to", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { name: "Temp", type: "addSection" },
        { text: "Orphan", type: "compose" },
      ],
      e
    ).doc;

    const [, temp] = filled.sections;
    const [orphan] = filled.items;

    if (temp === undefined || orphan === undefined) {
      throw new Error("missing fixture");
    }

    const deleted = apply(
      filled,
      [
        { ids: [orphan.id], type: "archive" },
        { id: temp.id, type: "removeSection" },
      ],
      e
    ).doc;

    const states = archivedStates(deleted, [orphan.id]);

    const undone = apply(
      deleted,
      [
        { ids: [orphan.id], type: "unarchive" },
        { items: [...states], type: "rearchive" },
      ],
      e
    ).doc;

    const back = undone.items.find((item) => item.id === orphan.id);

    expect(
      back === undefined ? null : archivedSectionName(back, undone.sections)
    ).toBe("Temp");
    expect(back?.archivedSectionGone).toBeTruthy();
  });

  it("splits long lists into batches main accepts", () => {
    const list = Array.from({ length: ITEM_IDS_MAX + 1 }, (_, n) => n);

    expect(idBatches(list).map((batch) => batch.length)).toStrictEqual([
      ITEM_IDS_MAX,
      1,
    ]);
    expect(idBatches([])).toStrictEqual([]);
  });

  it("supports deleting and undoing an archived item even if its original section was deleted", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { name: "Temp", type: "addSection" },
        { text: "Survivor", type: "compose" },
      ],
      e
    ).doc;

    const [, tempSection] = filled.sections;
    const [survivor] = filled.items;

    if (tempSection === undefined || survivor === undefined) {
      throw new Error("missing fixture");
    }

    const orphaned = apply(
      filled,
      [
        { ids: [survivor.id], type: "archive" },
        { id: tempSection.id, type: "removeSection" },
      ],
      e
    ).doc;

    const removed = applyOp(
      orphaned,
      { id: survivor.id, type: "remove" },
      e,
      []
    );

    expect(archivedItems(removed.doc)).toHaveLength(0);
    expect(removed.removed?.item.id).toBe(survivor.id);

    const undone = applyOp(
      removed.doc,
      { id: survivor.id, type: "undoRemove" },
      e,
      removed.removed === null ? [] : [removed.removed]
    );

    expect(archivedItems(undone.doc).map((item) => item.id)).toStrictEqual([
      survivor.id,
    ]);
  });

  it("empties the archive permanently and discards attachments while keeping active items", () => {
    const e = env();

    const filled = apply(
      emptyShelf(INBOX),
      [
        { text: "Stay active", type: "compose" },
        { text: "Go away", type: "compose" },
      ],
      e
    ).doc;

    const [stay, go] = filled.items;

    if (stay === undefined || go === undefined) {
      throw new Error("missing fixture");
    }

    const archived = apply(filled, [{ ids: [go.id], type: "archive" }], e).doc;
    const emptied = apply(archived, [{ type: "emptyArchive" }], e);

    expect(emptied.discarded).toBe(1);
    expect(emptied.doc.items.map((item) => item.id)).toStrictEqual([stay.id]);
    expect(archivedItems(emptied.doc)).toHaveLength(0);
  });

  it("filters, counts, and groups archived items by calendar day and section", () => {
    const now = new Date(2026, 9, 25, 14, 0, 0);

    const makeItem = (
      n: number,
      text: string,
      sectionId: typeof INBOX,
      archivedAt: string,
      archivedFrom: string
    ): ShelfItem => ({
      ...NO_META,
      archivedAt,
      archivedFrom,
      captured: null,
      color: null,
      context: null,
      createdAt: "2026-10-01T10:00:00.000Z",
      done: true,
      html: null,
      id: ItemIdSchema.parse(uuid(n)),
      links: [],
      sectionId,
      text,
      via: "typed",
    });

    const WORK = SectionIdSchema.parse(uuid(2));

    const doc: ShelfDoc = {
      activeSectionId: INBOX,
      items: [
        makeItem(
          11,
          "Today note",
          INBOX,
          new Date(2026, 9, 25, 9, 0, 0).toISOString(),
          "Inbox"
        ),
        makeItem(
          12,
          "Yesterday design doc",
          WORK,
          new Date(2026, 9, 24, 18, 0, 0).toISOString(),
          "Work"
        ),
        makeItem(
          13,
          "Earlier sprint note",
          WORK,
          new Date(2026, 9, 10, 12, 0, 0).toISOString(),
          "Work"
        ),
        makeItem(
          14,
          "Three days ago note",
          INBOX,
          new Date(2026, 9, 22, 12, 0, 0).toISOString(),
          "Inbox"
        ),
        makeItem(
          15,
          "Another yesterday note",
          INBOX,
          new Date(2026, 9, 24, 8, 0, 0).toISOString(),
          "Inbox"
        ),
        makeItem(
          16,
          "Another date earlier this week",
          INBOX,
          new Date(2026, 9, 23, 8, 0, 0).toISOString(),
          "Inbox"
        ),
      ],
      schemaVersion: 5,
      sections: [
        { id: INBOX, name: "Inbox" },
        { id: WORK, name: "Work" },
      ],
    };

    expect([
      countArchivedMatches(doc, "note", now),
      countArchivedMatches(doc, "", now),
    ]).toStrictEqual([4, 0]);

    // The section an item came from is searched as part of it.
    const fromWork = filterArchivedItems(doc, "work", now);

    expect(fromWork.map((item) => item.id)).toStrictEqual([
      ItemIdSchema.parse(uuid(12)),
      ItemIdSchema.parse(uuid(13)),
    ]);

    const grouped = groupArchivedByDate(filterArchivedItems(doc, "", now), now);

    expect(grouped.map((group) => group.day)).toStrictEqual([
      "2026-10-25",
      "2026-10-24",
      "2026-10-23",
      "2026-10-22",
      "2026-10-10",
    ]);
    expect(
      grouped
        .slice(0, 2)
        .map((group) => [group.label, group.items.map((item) => item.id)])
    ).toStrictEqual([
      ["Today", [ItemIdSchema.parse(uuid(11))]],
      [
        "Yesterday",
        [ItemIdSchema.parse(uuid(12)), ItemIdSchema.parse(uuid(15))],
      ],
    ]);
  });
});

describe("the note field", () => {
  const start = emptyShelf(INBOX);

  it("adds what is typed as a note, a leading # included", () => {
    const { doc } = apply(start, [
      { text: "# Prompts ", type: "compose" },
      { text: "#hashtag", type: "compose" },
      { text: "  \n ", type: "compose" },
    ]);

    expect(doc.sections.map((section) => section.name)).toStrictEqual([
      "Inbox",
    ]);
    expect(doc.items.map((item) => item.text)).toStrictEqual([
      "# Prompts",
      "#hashtag",
    ]);
  });

  it("makes a section for one note without moving where new items go", () => {
    const { doc } = apply(start, [
      { name: "Office move", select: false, type: "addSection" },
      { name: "office MOVE", select: false, type: "addSection" },
    ]);

    expect(doc.sections.map((section) => section.name)).toStrictEqual([
      "Inbox",
      "Office move",
    ]);
    expect(doc.activeSectionId).toBe(INBOX);
  });
});

/** The one entry these ops make, and its first attachment's id. */
const made = (ops: readonly (ShelfOp | MainOp)[]) => {
  const { doc } = apply(emptyShelf(INBOX), ops);
  const [item] = doc.items;

  if (item === undefined) {
    throw new Error("missing item");
  }

  return { doc, first: item.attachments[0]?.id ?? never(), id: item.id };
};

const removeFrom = (doc: ShelfDoc, id: string, attachmentId: string) =>
  applyOp(
    doc,
    {
      attachmentId: AttachmentIdSchema.parse(attachmentId),
      id: ItemIdSchema.parse(id),
      type: "removeAttachment",
    },
    env(),
    []
  ).doc;

describe("an entry that came as a picture or a file", () => {
  const image = pictureAt;

  const shot = addAttached([pictureAttachment({ image: image(50) })]);
  const plan = addAttached([fileAt(60)], "file");

  it("takes words for it, and an edit that empties them leaves it with none", () => {
    const pictured = made([shot]);

    const worded = apply(pictured.doc, [
      { id: pictured.id, text: "Login\nSpacing fixed", type: "editText" },
    ]).doc;

    const emptied = apply(worded, [
      { id: pictured.id, text: "  ", type: "editText" },
    ]).doc;

    const file = made([plan]);

    const noted = apply(file.doc, [
      { id: file.id, text: "Numbers for Friday", type: "editText" },
    ]).doc;

    expect({
      emptied: emptied.items[0],
      noted: noted.items[0],
      valid: [worded, emptied, noted].map(
        (doc) => ShelfDocSchema.safeParse(doc).success
      ),
      worded: worded.items[0],
    }).toMatchObject({
      emptied: { text: "" },
      noted: { text: "Numbers for Friday" },
      valid: [true, true, true],
      worded: { text: "Login\nSpacing fixed" },
    });
  });

  it("asks for words in an edit, never for some, and keeps a note's words when an edit holds only spaces", () => {
    const { doc } = apply(emptyShelf(INBOX), [
      { text: "Chairs", type: "compose" },
    ]);

    const id = doc.items[0]?.id ?? never();

    expect({
      kept: apply(doc, [{ id, text: "   ", type: "editText" }]).doc.items[0],
      schema: ShelfOpSchema.safeParse({
        id,
        text: "",
        type: "editText",
      }).success,
    }).toMatchObject({ kept: { text: "Chairs" }, schema: true });
  });

  it("pins and annotates its picture by its id, and leaves a file alone", () => {
    const pictured = made([shot]);

    const pinned = apply(pictured.doc, [
      {
        attachmentId: pictured.first,
        id: pictured.id,
        pins: [{ label: " Too close ", x: 10, y: 20 }],
        type: "setAttachmentPins",
      },
    ]).doc;

    const annotated = applyOp(
      pinned,
      {
        attachmentId: pictured.first,
        id: pictured.id,
        image: image(51),
        type: "replaceAttachmentImage",
      },
      env(),
      []
    );

    const file = made([plan]);

    expect({
      annotated: annotated.doc.items[0]?.attachments,
      discarded: annotated.discarded.flatMap(storedFilesOf),
      file: applyOp(
        file.doc,
        {
          attachmentId: file.first,
          id: file.id,
          pins: [{ x: 1, y: 1 }],
          type: "setAttachmentPins",
        },
        env(),
        []
      ).doc.items[0],
    }).toStrictEqual({
      annotated: [
        pictureAttachment({
          image: image(51),
          pins: [{ label: "Too close", x: 10, y: 20 }],
        }),
      ],
      discarded: [`${uuid(50)}.png`],
      file: file.doc.items[0],
    });
  });

  it("never removes the last attachment of an entry with no words, and removes either of two", () => {
    const pictured = made([shot]);
    const attached = fileAt(70);

    const holding = apply(pictured.doc, [
      { attachments: [attached], id: pictured.id, type: "attach" },
    ]).doc;

    const spaces = {
      ...holding,
      items: [
        textEntry({
          attachments: [attached],
          id: uuid(80),
          sectionId: INBOX,
          text: "   ",
        }),
      ],
    };

    const withoutPicture = removeFrom(holding, pictured.id, pictured.first);

    expect({
      lastOfSpaces: removeFrom(spaces, uuid(80), attached.id) === spaces,
      lastOne:
        removeFrom(withoutPicture, pictured.id, attached.id) === withoutPicture,
      thePicture: withoutPicture.items[0]?.attachments,
      theFile: removeFrom(holding, pictured.id, attached.id).items[0]
        ?.attachments,
    }).toStrictEqual({
      lastOfSpaces: true,
      lastOne: true,
      theFile: [pictureAttachment({ image: image(50) })],
      thePicture: [attached],
    });
  });
});

/** A shelf with one note of these words holding one file. */
const holdingFile = (text: string): ShelfDoc => ({
  ...emptyShelf(INBOX),
  items: [
    textEntry({
      attachments: [fileAt(70)],
      id: uuid(80),
      sectionId: INBOX,
      text,
    }),
  ],
});

const editNote80 = (doc: ShelfDoc, text: string) =>
  applyOp(
    doc,
    { id: ItemIdSchema.parse(uuid(80)), text, type: "editText" },
    env(),
    []
  ).doc;

/** Whether an edit and a new note of these words are asked for as the page asks. */
const askedFor = (text: string) =>
  [
    { id: uuid(80), text, type: "editText" },
    { text, type: "compose" },
  ].map((op) => ShelfOpSchema.safeParse(op).success);

describe("an entry's words beside its attachments", () => {
  it("clears a note's words when it holds an attachment, and keeps them when it holds none", () => {
    const cleared = editNote80(holdingFile("Chairs"), "   ");

    const bare = {
      ...emptyShelf(INBOX),
      items: [textEntry({ id: uuid(80), sectionId: INBOX, text: "Chairs" })],
    };

    expect({
      bare: editNote80(bare, "   ").items[0],
      cleared: cleared.items[0],
      saved: ShelfDocSchema.safeParse(cleared).success,
    }).toMatchObject({
      bare: { text: "Chairs" },
      cleared: { attachments: [fileAt(70)], text: "" },
      saved: true,
    });
  });

  it("takes words as long as an older shelf's title, a newline and its caption", () => {
    const longest = "w".repeat(20_301);
    const edited = editNote80(holdingFile("Chairs"), longest);

    expect({
      edited: edited.items[0],
      over: askedFor(`${longest}w`),
      saved: ShelfDocSchema.safeParse(edited).success,
      within: askedFor(longest),
    }).toMatchObject({
      edited: { text: longest },
      over: [false, false],
      saved: true,
      within: [true, true],
    });
  });

  it("adds nothing for a selection whose kept words are only spaces", () => {
    const doc = emptyShelf(INBOX);

    expect(
      applyOp(
        doc,
        {
          context: null,
          html: null,
          text: `${" ".repeat(TEXT_MAX)}word`,
          type: "addText",
          via: "selection",
        },
        env(),
        []
      ).doc
    ).toBe(doc);
  });
});

describe("an entry an older shelf filled past 12", () => {
  const v4Text = JSON.stringify(v4);
  const FULL = ItemIdSchema.parse("5e0a7c3d-2b1f-4c8e-9d6a-1f2e3d4c5215");
  const LAST = AttachmentIdSchema.parse("5e0a7c3d-2b1f-4c8e-9d6a-1f2e3d4c5629");
  const opened = parseShelfDocument(v4Text) ?? never();

  const full = (doc: ShelfDoc) =>
    doc.items.find((item) => item.id === FULL) ?? never();

  it("takes no more attachments", () => {
    expect(
      applyOp(
        opened,
        { attachments: [fileAt(90), fileAt(92)], id: FULL, type: "attach" },
        env(),
        []
      ).doc
    ).toBe(opened);
  });

  it("takes back an attachment removed from it, in its place", () => {
    const index = full(opened).attachments.findIndex(
      (attachment) => attachment.id === LAST
    );

    const attachment = full(opened).attachments[index] ?? never();

    const removed = applyOp(
      opened,
      { attachmentId: LAST, id: FULL, type: "removeAttachment" },
      env(),
      []
    ).doc;

    const back = applyOp(
      removed,
      { attachment, id: FULL, index, type: "insertAttachment" },
      env(),
      []
    ).doc;

    expect({
      back: full(back),
      removed: full(removed).attachments.length,
    }).toStrictEqual({
      back: full(opened),
      removed: full(opened).attachments.length - 1,
    });
  });
});

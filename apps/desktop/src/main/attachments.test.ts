import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { attachmentName, entryName } from "@shared/entry";
import v4 from "@shared/fixtures/shelf-v4.json";
import {
  ATTACHMENTS_MAX,
  AttachmentIdSchema,
  emptyShelf,
  ItemIdSchema,
  SectionIdSchema,
} from "@shared/shelf";
import type { Attachment, ShelfItem } from "@shared/shelf";
import { parseShelfDocument } from "@shared/shelf-formats";
import { describe, expect, it, vi } from "vite-plus/test";

import { addedNotice, noticeText } from "./added-file";
import { attachResult, createAttachments } from "./attachments";
import type { AttachmentDeps, DecodedImage } from "./attachments";
import { attachedFileName } from "./export-name";
import { createClipboardStaging, createDragStaging } from "./exports";
import { selectionProblem, warningToUser } from "./selection-problem";
import { createShelfController } from "./shelf-controller";

// Staging never draws a picture.
vi.mock(import("electron"), () => ({}));

const uuid = (n: number) =>
  `7a3c9e1b-2d4f-4a6b-8c0d-1e2f3a4b5c${String(n).padStart(2, "0")}`;

const PICTURE: DecodedImage = {
  heightPx: 300,
  png: new Uint8Array([137, 80, 78, 71]),
  widthPx: 400,
};

const attachedFile = (n: number): Attachment => ({
  addedAt: "2026-11-20T10:00:00.000Z",
  file: { bytes: 3, name: `Old ${n}.pdf`, stored: `${uuid(n)}.pdf` },
  id: AttachmentIdSchema.parse(uuid(n)),
  kind: "file",
});

/**
 * The real controller holding one note with `held` attachments, and a data
 * folder that stores a picture or file under the next generated name after
 * a turn of the event loop, as the disk does.
 */
const setup = (
  held: number,
  overrides: Partial<
    Pick<
      AttachmentDeps,
      "apply" | "clipboard" | "isCopied" | "isStaged" | "item" | "stat"
    >
  > = {}
) => {
  let next = 10;
  const stored: string[] = [];
  const deleted: string[] = [];
  const touched: string[] = [];

  const controller = createShelfController({
    deleteAttachment: async () => {
      await Promise.resolve();
    },
    env: {
      newItemId: () => ItemIdSchema.parse(uuid((next += 1))),
      newSectionId: () => SectionIdSchema.parse(uuid((next += 1))),
      now: () => new Date("2026-11-20T10:00:00.000Z"),
    },
    initial: emptyShelf(SectionIdSchema.parse(uuid(1))),
    restore: async () => await Promise.resolve(false),
    save: async () => await Promise.resolve({ ok: true }),
    setTimer: () => () => {},
    status: {
      floatOnTop: true,
      heldInPlace: false,
      keys: "granted",
      problem: null,
      quitPrompt: null,
      readOnly: false,
      saveError: null,
      selectionCapture: true,
    },
  });

  const id = controller.apply({ text: "Quote", type: "compose" });

  if (id === null) {
    throw new Error("not added");
  }

  controller.apply({
    attachments: Array.from({ length: held }, (_, at) => attachedFile(50 + at)),
    id,
    type: "attach",
  });

  const storeAs = async (extension: string): Promise<string> => {
    await sleep(0);

    const name = `${uuid((next += 1))}.${extension}`;

    stored.push(name);

    return name;
  };

  const attachments = createAttachments({
    apply: overrides.apply ?? ((op) => controller.apply(op)),
    clipboard: overrides.clipboard ?? (async () => await Promise.resolve(null)),
    copyAttachment: async (from, extension) => {
      touched.push(from);

      return await storeAs(extension);
    },
    decodeImage: (bytes) => (bytes[0] === 137 ? PICTURE : null),
    deleteAttachment: async (file) => {
      deleted.push(file);
      await Promise.resolve();
    },
    isCopied:
      overrides.isCopied ??
      ((file) => file.startsWith("/tmp/Inset Shelf Clipboard/")),
    isStaged:
      overrides.isStaged ?? ((file) => file.startsWith("/tmp/Inset Shelf/")),
    item: overrides.item ?? controller.item,
    newAttachmentId: () => AttachmentIdSchema.parse(uuid((next += 1))),
    now: () => new Date("2026-11-21T09:00:00.000Z"),
    readImage: (file) => {
      touched.push(file);

      return /\.(?:png|jpg)$/iu.test(file) ? PICTURE : null;
    },
    stat:
      overrides.stat ??
      (async (file) => {
        touched.push(file);

        return await Promise.resolve({
          isFile: !file.endsWith("/"),
          size: file.includes("huge") ? 300 * 1024 * 1024 : 2048,
        });
      }),
    writeAttachment: async () => await storeAs("png"),
  });

  const names = (): readonly string[] =>
    controller
      .item(id)
      ?.attachments.map((attachment) =>
        attachment.kind === "file" ? attachment.file.name : attachment.name
      ) ?? [];

  return { attachments, controller, deleted, id, names, stored, touched };
};

const never = (): never => {
  throw new Error("missing");
};

/** The entry one added file makes. */
const addedEntry = async (
  attachments: ReturnType<typeof setup>["attachments"],
  controller: ReturnType<typeof setup>["controller"],
  file: string
): Promise<ShelfItem> => {
  const { entries, problems } = await attachments.newEntries([file]);
  const [problem] = problems;

  if (problem !== undefined) {
    throw new Error(problem);
  }

  return controller.item(entries[0] ?? never()) ?? never();
};

/** The file a picture drags out as; null for a file. */
const draggedAs = (attachment: Attachment | undefined): string | null =>
  attachment?.kind === "image" ? attachedFileName(attachment) : null;

describe(createAttachments, () => {
  it.each([
    "/Users/someone/Projects/notes.txt",
    "C:\\Users\\someone\\Documents\\notes.txt",
  ])("adds a file with the path it came from: %s", async (origin) => {
    const { attachments, controller } = setup(0);
    const { entries } = await attachments.newEntries([origin]);

    expect(controller.item(entries[0] ?? never())?.attachments).toMatchObject([
      { kind: "file", origin },
    ]);
  });

  it("adds a file whose path reads odd without one", async () => {
    const { attachments, controller } = setup(0);

    const { entries } = await attachments.newEntries([
      `/${"a".repeat(5000)}.txt`,
    ]);

    const [file] = controller.item(entries[0] ?? never())?.attachments ?? [];

    expect(file).toMatchObject({ kind: "file" });
    expect(file).not.toHaveProperty("origin");
  });

  it.each([
    "/Users/me/Quotes/offer.pdf",
    "C:\\Users\\someone\\Quotes\\offer.pdf",
    "/Users/me/Quotes/offer.png",
  ])("attaches a file with the path it came from: %s", async (origin) => {
    const { attachments, controller, id } = setup(0);

    await attachments.attachFilesTo(id, [origin]);

    expect(controller.item(id)?.attachments[0]?.origin).toBe(origin);
  });

  it("attaches a pasted picture, and a file whose path reads odd, with no path", async () => {
    const { attachments, controller, id } = setup(0);

    await attachments.pasteImageTo(id, PICTURE.png);
    await attachments.attachFilesTo(id, [`/${"a".repeat(5000)}.txt`]);

    expect(
      controller
        .item(id)
        ?.attachments.map((attachment) => "origin" in attachment)
    ).toStrictEqual([false, false]);
  });

  it("attaches dropped pictures and files in order, a picture under its name without the extension", async () => {
    const { attachments, controller, id, stored } = setup(0);

    const outcome = await attachments.attachFilesTo(id, [
      "/Users/someone/Desktop/Screenshot 2026-11-21 at 09.00.00.png",
      "/Users/someone/Documents/Quote.pdf",
    ]);

    const [picture, file] = controller.item(id)?.attachments ?? [];

    expect({ file, outcome, picture }).toStrictEqual({
      file: {
        addedAt: "2026-11-21T09:00:00.000Z",
        file: { bytes: 2048, name: "Quote.pdf", stored: stored[1] },
        id: uuid(15),
        kind: "file",
        origin: "/Users/someone/Documents/Quote.pdf",
      },
      outcome: { attached: [uuid(14), uuid(15)], problems: [], refused: 0 },
      picture: {
        addedAt: "2026-11-21T09:00:00.000Z",
        id: uuid(14),
        image: {
          file: stored[0],
          heightPx: 300,
          pixelsPerDip: 1,
          widthPx: 400,
        },
        kind: "image",
        name: "Screenshot 2026-11-21 at 09.00.00",
        origin: "/Users/someone/Desktop/Screenshot 2026-11-21 at 09.00.00.png",
        pins: [],
      },
    });
  });

  it("gives two drops landing at once only the room there is, and deletes the files that didn't fit", async () => {
    const { attachments, controller, deleted, id, names, stored } = setup(
      ATTACHMENTS_MAX - 1
    );

    const [first, second] = await Promise.all([
      attachments.attachFilesTo(id, ["/a/First.pdf"]),
      attachments.attachFilesTo(id, ["/a/Second.pdf"]),
    ]);

    expect({
      deleted,
      first,
      last: names().at(-1),
      second,
      total: names().length,
    }).toStrictEqual({
      deleted: [stored[1]],
      first: {
        attached: [controller.item(id)?.attachments.at(-1)?.id],
        problems: [],
        refused: 0,
      },
      last: "First.pdf",
      second: { attached: [], problems: [], refused: 1 },
      total: ATTACHMENTS_MAX,
    });
    expect(attachResult(second)).toStrictEqual({
      attached: [],
      message: `Nothing was attached. An item holds up to ${ATTACHMENTS_MAX}.`,
    });
  });

  it("attaches what fits of a larger drop and says how much did", async () => {
    const { attachments, controller, id, names } = setup(ATTACHMENTS_MAX - 2);

    const outcome = await attachments.attachFilesTo(
      id,
      ["A", "B", "C", "D", "E"].map((name) => `/a/${name}.pdf`)
    );

    expect({
      added: names().slice(-2),
      result: attachResult(outcome),
    }).toStrictEqual({
      added: ["A.pdf", "B.pdf"],
      result: {
        attached: controller
          .item(id)
          ?.attachments.slice(-2)
          .map((each) => each.id),
        message: `Attached 2 of 5. An item holds up to ${ATTACHMENTS_MAX}.`,
      },
    });
  });

  it("names what a partial drop attached, so its Undo takes off exactly those", async () => {
    const { attachments, controller, id } = setup(ATTACHMENTS_MAX - 2);

    const outcome = await attachments.attachFilesTo(
      id,
      ["A", "B", "C"].map((name) => `/a/${name}.pdf`)
    );

    const landed = controller
      .item(id)
      ?.attachments.slice(-2)
      .map((attachment) => attachment.id);

    expect(attachResult(outcome)).toStrictEqual({
      attached: landed,
      message: `Attached 2 of 3. An item holds up to ${ATTACHMENTS_MAX}.`,
    });
  });

  it("attaches a file the shelf's own Copy put on the clipboard when it is pasted into another entry, and still skips a dragged-out copy dropped back", async () => {
    const temp = mkdtempSync(path.join(tmpdir(), "inset-attachments-"));
    const drags = createDragStaging(temp);
    const clipboard = createClipboardStaging(temp);
    const png = new Uint8Array([137, 80, 78, 71]);
    const copied = await clipboard.write(clipboard.open(), "Offer.pdf", png);

    const { attachments, id, names } = setup(0, {
      clipboard: async () =>
        await Promise.resolve({ kind: "file" as const, path: copied }),
      isStaged: drags.contains,
    });

    const pasted = await attachments.pasteImageTo(id, null);

    const dropped = await attachments.attachFilesTo(id, [
      drags.write("item-1", "Plan.pdf", png),
    ]);

    expect({
      dropped: dropped.attached,
      names: names(),
      pasted: pasted.attached.length,
    }).toStrictEqual({ dropped: [], names: ["Offer.pdf"], pasted: 1 });
  });

  it("gives a file or picture pasted from the shelf's own Copy no place it came from, since a later Copy removes that temporary copy, and keeps the place of a file from anywhere else", async () => {
    const temp = mkdtempSync(path.join(tmpdir(), "inset-attachments-"));
    const clipboard = createClipboardStaging(temp);
    const png = new Uint8Array([137, 80, 78, 71]);
    const folder = clipboard.open();
    const offer = await clipboard.write(folder, "Offer.pdf", png);
    const plan = await clipboard.write(folder, "floor plan.png", png);

    const { attachments, controller, id, names } = setup(0, {
      clipboard: async () =>
        await Promise.resolve({ kind: "file" as const, path: offer }),
      isCopied: clipboard.contains,
    });

    await attachments.pasteImageTo(id, null);
    await attachments.attachFilesTo(id, [
      plan,
      "/Users/someone/Documents/Quote.pdf",
    ]);

    const { entries } = await attachments.newEntries([offer, plan]);

    expect({
      added: controller
        .item(entries[0] ?? never())
        ?.attachments.map((each) => each.origin),
      attached: controller.item(id)?.attachments.map((each) => each.origin),
      names: names(),
    }).toStrictEqual({
      added: [undefined, undefined],
      attached: [undefined, undefined, "/Users/someone/Documents/Quote.pdf"],
      names: ["Offer.pdf", "floor plan", "Quote.pdf"],
    });
  });

  it("ignores the shelf's own dragged-out copy dropped back, and names what can't be read", async () => {
    const { attachments, controller, id, names, stored } = setup(0);

    const outcome = await attachments.attachFilesTo(id, [
      "/tmp/Inset Shelf/abc/Quote.pdf",
      "/a/Folder/",
      "/a/huge.mov",
      "/a/Notes.txt",
    ]);

    expect({
      names: names(),
      result: attachResult(outcome),
      stored,
    }).toStrictEqual({
      names: ["Notes.txt"],
      result: {
        attached: controller.item(id)?.attachments.map((each) => each.id),
        message:
          "Attached 1 of 3. Folder is a folder, not a file. huge.mov is larger than 200 MB.",
      },
      stored: [`${uuid(12)}.txt`],
    });
  });

  it("names a long file in short, so a hidden shelf's toast still says why it wasn't added after the clipboard's warning", async () => {
    const { attachments } = setup(0);
    const file = `huge ${"q".repeat(220)}.pdf`;

    const prepared = await attachments.prepare(`/a/${file}`);
    const reason = "problem" in prepared ? prepared.problem : "";

    // A file capture whose clipboard was never put back.
    const notPutBack = {
      kind: "files",
      paths: [`/a/${file}`],
      restored: false,
      unchecked: false,
    } as const;

    const warning = warningToUser(
      notPutBack,
      false,
      addedNotice(0, 1, [reason], "file")
    );

    // The toast's tooltip: its words, then a line of its own, cut at 300 characters (TOOLTIP_MAX).
    const tooltip = `${warning?.message ?? ""}\nClick to open the shelf`;

    expect({
      reason: reason.endsWith(".pdf is larger than 200 MB."),
      tooltip: tooltip.length <= 300,
      warned: tooltip.startsWith(
        `Nothing was added. ${selectionProblem(notPutBack)} ${reason}`
      ),
    }).toStrictEqual({ reason: true, tooltip: true, warned: true });
  });

  it("says what landed first when a drop of a file and a folder attaches only the file", async () => {
    const { attachments, controller, id } = setup(0);

    const outcome = await attachments.attachFilesTo(id, [
      "/a/Drop offer.pdf",
      "/a/Quotes/",
    ]);

    expect(attachResult(outcome)).toStrictEqual({
      attached: controller.item(id)?.attachments.map((each) => each.id),
      message: "Attached 1 of 2. Quotes is a folder, not a file.",
    });
  });

  it("counts what couldn't be read among what was tried when the item also ran out of room", async () => {
    const { attachments, id } = setup(ATTACHMENTS_MAX - 1);

    const outcome = await attachments.attachFilesTo(id, [
      "/a/A.pdf",
      "/a/Folder/",
      "/a/B.pdf",
    ]);

    expect(attachResult(outcome).message).toBe(
      `Attached 1 of 3. An item holds up to ${ATTACHMENTS_MAX}. Folder is a folder, not a file.`
    );
  });

  it("says only why when nothing of a drop could be read", async () => {
    const { attachments, id } = setup(0);
    const outcome = await attachments.attachFilesTo(id, ["/a/Folder/"]);

    expect(attachResult(outcome)).toStrictEqual({
      attached: [],
      message: "Folder is a folder, not a file.",
    });
  });

  it("attaches a pasted picture, the clipboard's picture or a file copied there, and says when the clipboard holds neither", async () => {
    const pasted = setup(0);

    const fromImage = setup(0, {
      clipboard: async () =>
        await Promise.resolve({ image: PICTURE, kind: "image" as const }),
    });

    const fromFile = setup(0, {
      clipboard: async () =>
        await Promise.resolve({ kind: "file" as const, path: "/a/Plan.png" }),
    });

    const empty = setup(0);

    const results = [
      await pasted.attachments.pasteImageTo(pasted.id, PICTURE.png),
      await pasted.attachments.pasteImageTo(pasted.id, new Uint8Array([1])),
      await fromImage.attachments.pasteImageTo(fromImage.id, null),
      await fromFile.attachments.pasteImageTo(fromFile.id, null),
      await empty.attachments.pasteImageTo(empty.id, null),
    ].map((outcome) => attachResult(outcome).message);

    expect({
      names: [pasted, fromImage, fromFile, empty].map((at) => at.names()),
      results,
    }).toStrictEqual({
      names: [["Pasted image"], ["Pasted image"], ["Plan"], []],
      results: [
        null,
        "The pasted data is not an image Inset can read.",
        null,
        null,
        "The clipboard holds no image.",
      ],
    });
  });

  it("refuses a file on a network share, dropped or copied to the clipboard, without reading it", async () => {
    const dropped = setup(0);

    const copied = setup(0, {
      clipboard: async () =>
        await Promise.resolve({
          kind: "file" as const,
          path: "//server/share/Plan.png",
        }),
    });

    const results = [
      await dropped.attachments.attachFilesTo(dropped.id, [
        "//server/share/Quote.pdf",
        "/a/Notes.txt",
      ]),
      await copied.attachments.pasteImageTo(copied.id, null),
    ].map((outcome) => attachResult(outcome).message);

    expect({
      names: [dropped.names(), copied.names()],
      results,
      touched: [dropped.touched, copied.touched],
    }).toStrictEqual({
      names: [["Notes.txt"], []],
      results: [
        "Attached 1 of 2. Quote.pdf isn’t a file on this computer.",
        "Plan.png isn’t a file on this computer.",
      ],
      touched: [["/a/Notes.txt", "/a/Notes.txt"], []],
    });
  });

  it("refuses a file on a network share dropped on the shelf as a new item, without reading it", async () => {
    const { attachments, touched } = setup(0);

    expect({
      op: await attachments.prepare("//server/share/Plan.png"),
      touched,
    }).toStrictEqual({
      op: { problem: "Plan.png isn’t a file on this computer." },
      touched: [],
    });
  });

  it("names a long file on a network share in short, with its extension, when it refuses it", async () => {
    const { attachments, touched } = setup(0);

    const op = await attachments.prepare(
      `//server/share/huge ${"q".repeat(220)}.pdf`
    );

    const reason = "problem" in op ? op.problem : "";
    const name = reason.replace(" isn’t a file on this computer.", "");

    expect({
      cut: name.length <= 60 && name.endsWith("….pdf"),
      reason: reason.endsWith(".pdf isn’t a file on this computer."),
      touched,
    }).toStrictEqual({ cut: true, reason: true, touched: [] });
  });

  it("keeps a file on a network share in a batch of new entries, refused by name and unread, and skips only the shelf's own copies", async () => {
    const { attachments, touched } = setup(0);

    const outcome = async (paths: readonly string[]) => {
      const { added, problems, tried } = await attachments.newEntries(paths);

      return { added, problems, tried };
    };

    expect({
      allRefused: await outcome([
        "//server/share/Plan.png",
        "//server/share/Quote.pdf",
      ]),
      mixed: await outcome(["/a/Notes.txt", "//server/share/Plan.png"]),
      ownCopies: await outcome(["/tmp/Inset Shelf/1/Notes.txt"]),
      touched,
    }).toStrictEqual({
      allRefused: {
        added: 0,
        problems: [
          "Plan.png isn’t a file on this computer.",
          "Quote.pdf isn’t a file on this computer.",
        ],
        tried: 2,
      },
      mixed: {
        added: 1,
        problems: ["Plan.png isn’t a file on this computer."],
        tried: 2,
      },
      ownCopies: { added: 0, problems: [], tried: 0 },
      touched: ["/a/Notes.txt", "/a/Notes.txt"],
    });
  });

  it("deletes what was stored for an item deleted while it was read", async () => {
    const { attachments, controller, deleted, id, stored } = setup(0);
    const outcome = attachments.attachFilesTo(id, ["/a/Late.pdf"]);

    controller.apply({ id, type: "remove" });

    expect(attachResult(await outcome)).toStrictEqual({
      attached: [],
      message: "This item no longer exists.",
    });
    expect(deleted).toStrictEqual(stored);
  });

  it.each(["chart  sample", "chart ", "v1."])(
    "keeps a dropped or picked picture's own name %j, spaces and dots and all, on the shelf and when it is dragged back out",
    async (name) => {
      const { attachments, controller, id } = setup(0);
      const file = `/Users/someone/Desktop/${name}.png`;
      const added = await addedEntry(attachments, controller, file);

      await attachments.attachFilesTo(id, [file]);

      const [attached] = controller.item(id)?.attachments ?? [];

      expect({
        attachedDragsOutAs: draggedAs(attached),
        itemDragsOutAs: draggedAs(added.attachments[0]),
        itemReads: entryName(added),
      }).toStrictEqual({
        attachedDragsOutAs: `${name}.png`,
        itemDragsOutAs: `${name}.png`,
        itemReads: name,
      });
    }
  );

  it.each([
    ["Screen Shot.PNG", "Screen Shot.PNG"],
    ["Screen Shot.Png", "Screen Shot.Png"],
    ["photo.JPG", "photo.png"],
    ["chart.png.png", "chart.png.png"],
    ["chart.PNG.jpg", "chart.PNG.png"],
  ])(
    "drags a picture added from %j out as %j: a PNG's own spelling, a picture made PNG with .png",
    async (name, dragged) => {
      const { attachments, controller, id } = setup(0);
      const file = `/Users/someone/Desktop/${name}`;
      const added = await addedEntry(attachments, controller, file);

      await attachments.attachFilesTo(id, [file]);

      const [attached] = controller.item(id)?.attachments ?? [];

      expect({
        attachedDragsOutAs: draggedAs(attached),
        attachedReads: attached?.kind === "image" ? attached.name : null,
        itemDragsOutAs: draggedAs(added.attachments[0]),
        itemReads: entryName(added),
      }).toStrictEqual({
        attachedDragsOutAs: dragged,
        attachedReads: name.slice(0, name.lastIndexOf(".")),
        itemDragsOutAs: dragged,
        itemReads: name.slice(0, name.lastIndexOf(".")),
      });
    }
  );

  it.each(["png", "PNG"])(
    "keeps the shelf saveable after a picture whose 255-letter name ends in .%s, as an item and attached",
    async (suffix) => {
      const { attachments, controller, id } = setup(0);
      const file = `/Volumes/Long/${"a".repeat(255)}.${suffix}`;

      await addedEntry(attachments, controller, file);
      await attachments.attachFilesTo(id, [file]);

      const { doc } = controller.snapshot();

      expect(parseShelfDocument(JSON.stringify(doc))).not.toBeNull();
    }
  );

  it("drags a picture out under its own name, whatever words its entry holds", async () => {
    const { attachments, controller } = setup(0);

    const added = await addedEntry(
      attachments,
      controller,
      "/Users/someone/shot.png"
    );

    controller.apply({
      id: added.id,
      text: "Overview\nCheckout regression",
      type: "editText",
    });

    expect(draggedAs(controller.item(added.id)?.attachments[0])).toBe(
      "shot.png"
    );
  });

  it("attaches nothing to an entry an older shelf filled past 12, and deletes what was stored for it", () => {
    const full = parseShelfDocument(JSON.stringify(v4))?.items.find(
      (item) => item.id === "5e0a7c3d-2b1f-4c8e-9d6a-1f2e3d4c5215"
    );

    const { attachments, deleted } = setup(0, { item: () => full });

    const uploads = [90, 92].map((n) => ({
      file: { bytes: 3, name: `New ${n}.pdf`, stored: `${uuid(n)}.pdf` },
      kind: "file" as const,
    }));

    expect({
      outcome: attachments.attachTo(ItemIdSchema.parse(uuid(99)), uploads),
      deleted,
    }).toStrictEqual({
      deleted: [`${uuid(90)}.pdf`, `${uuid(92)}.pdf`],
      outcome: { attached: [], problems: [], refused: 2 },
    });
  });
});

const offers = (count: number) =>
  Array.from(
    { length: count },
    (_, at) => `/Users/someone/Quotes/Offer ${at + 1}.pdf`
  );

/** The names each entry the files made holds, in order, and what the notice says. */
const added = async (
  paths: readonly string[],
  overrides: Partial<Pick<AttachmentDeps, "apply" | "stat">> = {}
) => {
  const { attachments, controller, deleted, stored } = setup(0, overrides);
  const made = await attachments.newEntries(paths);
  const notice = addedNotice(made.added, made.tried, made.problems, "file");

  return {
    deleted,
    entries: made.entries.map(
      (entry) => controller.item(entry)?.attachments.map(attachmentName) ?? []
    ),
    notice: { text: noticeText(notice), tone: notice.tone },
    stored,
  };
};

describe("files added to the shelf in one go", () => {
  it("makes 4 files one entry, and says all 4 were added", async () => {
    const { entries, notice } = await added(offers(4));

    expect({ entries, notice }).toStrictEqual({
      entries: [["Offer 1.pdf", "Offer 2.pdf", "Offer 3.pdf", "Offer 4.pdf"]],
      notice: { text: "Added 4 files", tone: "done" },
    });
  });

  it("makes 14 files an entry of 12 and one of 2, in order", async () => {
    const { entries, notice } = await added(offers(14));

    expect({
      entries: entries.map((names) => [names[0], names.length]),
      notice,
    }).toStrictEqual({
      entries: [
        ["Offer 1.pdf", 12],
        ["Offer 13.pdf", 2],
      ],
      notice: { text: "Added 14 files", tone: "done" },
    });
  });

  it("says Added 2 of 3 and why when one of 3 can't be read, and makes one entry of the 2", async () => {
    const { entries, notice } = await added(
      [
        "/Users/someone/a.pdf",
        "/Users/someone/broken.pdf",
        "/Users/someone/b.pdf",
      ],
      {
        stat: async (file) =>
          file.endsWith("broken.pdf")
            ? await Promise.reject(new Error("EIO"))
            : await Promise.resolve({ isFile: true, size: 2048 }),
      }
    );

    expect({ entries, notice }).toStrictEqual({
      entries: [["a.pdf", "b.pdf"]],
      notice: {
        text: "Added 2 of 3. broken.pdf couldn’t be read.",
        tone: "failed",
      },
    });
  });

  it("deletes what it stored for an entry the shelf refuses, and only that", async () => {
    let made = 0;

    const { deleted, entries, notice, stored } = await added(offers(14), {
      apply: () => {
        made += 1;

        return made === 1 ? ItemIdSchema.parse(uuid(99)) : null;
      },
    });

    expect({
      deleted,
      entries: entries.length,
      notice: notice.text,
    }).toStrictEqual({
      deleted: stored.slice(12),
      entries: 1,
      notice: "Added 12 of 14.",
    });
  });
});

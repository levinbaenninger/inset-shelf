import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import type { CopyResult } from "@shared/contracts";
import { firstPicture } from "@shared/entry";
import { addAttached, fileEntry, pictureEntry } from "@shared/fixtures/entries";
import {
  AttachmentIdSchema,
  emptyShelf,
  ItemIdSchema,
  itemText,
  SectionIdSchema,
} from "@shared/shelf";
import type {
  AttachedImage,
  Attachment,
  AttachmentId,
  ItemId,
  Picture,
  ShelfDoc,
  ShelfItem,
} from "@shared/shelf";
import { describe, expect, it } from "vite-plus/test";

import {
  datalessClipboard,
  readableClipboard,
  sameClipboard,
} from "./clipboard-match";
import { createCopyCommands } from "./copy-commands";
import type { CopyCommands } from "./copy-commands";
import { createCopyGate } from "./copy-gate";
import type { ClipboardContents } from "./copy-gate";
import { NAME_ROOM } from "./name-fit";
import type { NameRoom } from "./name-fit";
import { captureSelection } from "./selection";
import type { SelectionResult } from "./selection";
import { createShelfController } from "./shelf-controller";
import { openShelfStore } from "./shelf-store";
import type { SaveResult, StoreFs, WriteResult } from "./shelf-store";

const uuid = (n: number) =>
  `5b2e8c1a-7d3f-4c62-8e1b-2a9f0c4d6e${String(n).padStart(2, "0")}`;

const never = (): never => {
  throw new Error("missing");
};

interface Items {
  readonly text: ItemId;
  readonly image: ItemId;
  /** The picture the image entry holds. */
  readonly shot: AttachmentId;
  /** A file item with a picture attached to it. */
  readonly file: ItemId;
  readonly picture: AttachmentId;
  /** The image as a new drawing hands it over, just added. */
  readonly drawing: Picture;
}

interface EntryPoint {
  /** Whether it copies shelf items, and so waits for the disk; the screenshot card and a new drawing carry their own picture. */
  readonly waitsForSave: boolean;
  readonly run: (commands: CopyCommands, items: Items) => Promise<CopyResult>;
}

/**
 * Every copy the app offers, keyed by the command, so a new one fails to
 * compile until it is listed here and says whether it waits for the disk.
 */
const ENTRY_POINTS: Record<keyof CopyCommands, EntryPoint> = {
  copy: {
    run: async (commands, items) => await commands.copy(items.text),
    waitsForSave: true,
  },
  copyDetails: {
    run: async (commands, items) => await commands.copyDetails(items.text),
    waitsForSave: true,
  },
  copyList: {
    run: async (commands, items) =>
      await commands.copyList([items.text, items.image, items.file]),
    waitsForSave: true,
  },
  copyOwnPicture: {
    run: async (commands, items) =>
      await commands.copyOwnPicture(items.drawing, items.image),
    waitsForSave: false,
  },
  copyPicture: {
    run: async (commands, items) =>
      await commands.copyPicture(items.file, items.picture),
    waitsForSave: true,
  },
  copyScreenshot: {
    run: async (commands) =>
      await commands.copyScreenshot(new Uint8Array([80, 78, 71])),
    waitsForSave: false,
  },
  copySource: {
    run: async (commands, items) => await commands.copySource(items.text),
    waitsForSave: true,
  },
  copyWithLink: {
    run: async (commands, items) => await commands.copyWithLink(items.text),
    waitsForSave: true,
  },
};

/** The words on the clipboard, format by format. */
const formats = async (
  item: ClipboardContents | undefined
): Promise<Record<string, string>> => {
  const entries = await Promise.all(
    Object.entries(item ?? {}).map(
      async ([type, data]): Promise<[string, string]> => [
        type,
        data instanceof Blob ? await data.text() : JSON.stringify(data),
      ]
    )
  );

  return Object.fromEntries(entries);
};

/** How a copy of items is refused while what it would copy isn't on the disk. */
const NOT_SAVED = {
  message: "Couldn’t save your changes, so nothing was copied. disk full",
  ok: false,
  retrySave: true,
};

/** An attached picture whose file is `<uuid(n + 1)>.png`. */
const attachedPicture = (n: number, widthPx = 40): AttachedImage => ({
  addedAt: "2026-11-20T10:00:00.000Z",
  id: AttachmentIdSchema.parse(uuid(n)),
  image: {
    file: `${uuid(n + 1)}.png`,
    heightPx: 10,
    pixelsPerDip: 2,
    widthPx,
  },
  kind: "image",
  name: `Screenshot ${n}`,
  pins: [],
});

const attachedFile = (n: number): Attachment => ({
  addedAt: "2026-11-20T10:00:00.000Z",
  file: { bytes: 3, name: `Quote ${n}.pdf`, stored: `${uuid(n + 1)}.pdf` },
  id: AttachmentIdSchema.parse(uuid(n)),
  kind: "file",
});

/** Pictures whose file is gone from the data folder. */
const MISSING = `${uuid(81)}.png`;

const added = (id: ItemId | null): ItemId => {
  if (id === null) {
    throw new Error("not added");
  }

  return id;
};

/** A save the test lets reach the disk when it chooses, with the outcome it chooses. */
interface HeldSave {
  readonly started: Promise<void>;
  readonly release: (result: WriteResult) => void;
}

/**
 * The clipboard a test drives. While `hold` is set, a write waits inside it
 * for the test's "go", as Electron converts a copy's formats before the
 * clipboard has them; while `fail` is set, it refuses a write.
 */
interface Clip {
  fail: boolean;
  hold: boolean;
  /** What it holds now. */
  holds: readonly ClipboardContents[];
  readonly next: EventTarget;
}

interface Hold {
  readonly start: () => void;
  readonly outcome: Promise<WriteResult>;
}

/**
 * A shelf with a text, an image and a file, the real controller saving to a
 * disk that can fill up or hold a save back, and a clipboard that records.
 * `save` and `readOnly` stand in for a real store.
 */
const setup = async (
  store: {
    readonly save?: (doc: ShelfDoc) => Promise<SaveResult>;
    readonly readOnly?: boolean;
    readonly mac?: boolean;
    /** What a staged file's name must fit in; a folder's 255 bytes when left out. */
    readonly room?: NameRoom;
    /** Entries an older shelf held, read as this build reads them. */
    readonly older?: readonly ShelfItem[];
    /** Mark as done when copied checks off every item copied, as when all of them were open. */
    readonly checksOff?: boolean;
  } = {}
) => {
  const disk = { full: false };
  const events: string[] = [];
  const written: ClipboardContents[][] = [];
  const copied: string[] = [];
  // The ids of every entry a copy was told it copied, in order.
  const checked: ItemId[] = [];

  const clip: Clip = {
    fail: false,
    hold: false,
    holds: [],
    next: new EventTarget(),
  };

  const timers: (() => void)[] = [];
  const onDisk: ShelfDoc[] = [];
  const holds: Hold[] = [];
  let next = 10;

  const save = async (doc: ShelfDoc): Promise<WriteResult> => {
    events.push("save");

    const hold = holds.shift();

    if (hold !== undefined) {
      hold.start();
    }

    const result =
      hold === undefined
        ? await Promise.resolve<WriteResult>(
            disk.full ? { message: "disk full", ok: false } : { ok: true }
          )
        : await hold.outcome;

    if (result.ok) {
      onDisk.push(doc);
    }

    return result;
  };

  const controller = createShelfController({
    deleteAttachment: async () => {
      await Promise.resolve();
    },
    env: {
      newItemId: () => ItemIdSchema.parse(uuid((next += 1))),
      newSectionId: () => SectionIdSchema.parse(uuid((next += 1))),
      now: () => new Date("2026-11-05T10:00:00.000Z"),
    },
    initial: {
      ...emptyShelf(SectionIdSchema.parse(uuid(1))),
      items: [...(store.older ?? [])],
    },
    restore: async () => await Promise.resolve(false),
    save: store.save ?? save,
    setTimer: (run) => {
      timers.push(run);

      return () => {
        timers.splice(timers.indexOf(run), 1);
      };
    },
    status: {
      floatOnTop: true,
      heldInPlace: false,
      keys: "granted",
      problem: null,
      quitPrompt: null,
      readOnly: store.readOnly ?? false,
      saveError: null,
      selectionCapture: true,
    },
  });

  const gate = createCopyGate<ClipboardContents>({
    clipboard: {
      clear: () => {
        events.push("clear");
        clip.holds = [];
      },
      write: async (items) => {
        events.push("write");
        await (clip.hold ? once(clip.next, "go") : Promise.resolve());

        if (clip.fail) {
          throw new Error("The clipboard is busy");
        }

        written.push(items);
        clip.holds = items;
      },
    },
    copyState: controller.copyState,
    discards: controller.discards,
    onWrite: () => {},
    persisted: controller.persisted,
    readOnly: store.readOnly ?? false,
    snapshot: controller.snapshot,
    toItem: (data) => data,
  });

  const exports: { file: string; longSideMax?: number }[] = [];
  // The PNG an export returns, by picture file; "PNG" for any other.
  const pngs = new Map<string, Buffer>();
  // The name each picture or file was staged under, and names whose file can't be read.
  const staged: string[] = [];
  const unreadable = new Set<string>();
  // While `hold` is set, each staging waits for the test's "go".
  const staging = { hold: false, next: new EventTarget() };
  // Each copy's folder of staged files, and whether it reached the clipboard.
  const settled: (readonly [string, boolean])[] = [];
  let folders = 0;

  const commands = createCopyCommands({
    home: "/Users/someone",
    exportImage: (picture: Picture, longSideMax?: number) => {
      exports.push(
        longSideMax === undefined
          ? { file: picture.image.file }
          : { file: picture.image.file, longSideMax }
      );

      return picture.image.file === MISSING
        ? null
        : {
            png: pngs.get(picture.image.file) ?? Buffer.from("PNG"),
            widthPx: 40,
          };
    },
    gate,
    mac: store.mac ?? true,
    onCopied: (ids, kind) => {
      copied.push(`${kind}:${ids.length}`);
      checked.push(...ids);

      return store.checksOff === true ? ids : [];
    },
    staging: {
      open: () => `/tmp/staged/${(folders += 1)}`,
      room: () => store.room ?? NAME_ROOM,
      settle: async (folder, reached) => {
        settled.push([folder, reached]);
        await Promise.resolve();
      },
      stage: async (_folder, _attachment, name) => {
        staged.push(name);

        if (staging.hold) {
          await once(staging.next, "go");
        }

        return unreadable.has(name) ? null : `/tmp/staged/${name}`;
      },
    },
  });

  const text = added(
    controller.apply({ text: "Call Rieder", type: "compose" })
  );

  const shot = AttachmentIdSchema.parse(uuid(88));

  const image = added(
    controller.apply(
      addAttached(
        [
          {
            addedAt: "2026-11-05T10:00:00.000Z",
            id: shot,
            image: {
              file: `${uuid(90)}.png`,
              heightPx: 10,
              pixelsPerDip: 1,
              widthPx: 40,
            },
            kind: "image",
            name: "Screen area",
            pins: [],
          },
        ],
        "area"
      )
    )
  );

  const file = added(
    controller.apply(
      addAttached(
        [
          {
            addedAt: "2026-11-05T10:00:00.000Z",
            file: { bytes: 3, name: "plan.pdf", stored: `${uuid(91)}.pdf` },
            id: AttachmentIdSchema.parse(uuid(89)),
            kind: "file",
          },
        ],
        "file"
      )
    )
  );

  controller.apply({
    description: "Before Friday",
    id: text,
    type: "setDescription",
  });

  const picture = attachedPicture(70);

  controller.apply({ attachments: [picture], id: file, type: "attach" });
  await controller.flush();
  events.length = 0;

  const drawing = firstPicture(controller.item(image) ?? never());

  if (drawing === null) {
    throw new Error("no image");
  }

  /** The next save waits until the test releases it. */
  const holdNextSave = (): HeldSave => {
    const signal = new EventTarget();
    let result: WriteResult = { ok: true };

    const started = (async () => {
      await once(signal, "started");
    })();

    const outcome = (async () => {
      await once(signal, "released");

      return result;
    })();

    holds.push({
      outcome,
      start: () => {
        signal.dispatchEvent(new Event("started"));
      },
    });

    return {
      release: (chosen) => {
        result = chosen;
        signal.dispatchEvent(new Event("released"));
      },
      started,
    };
  };

  /** The words of an item in the last shelf the disk took. */
  const savedText = (id: ItemId): string | undefined => {
    const item = onDisk.at(-1)?.items.find((candidate) => candidate.id === id);

    if (item === undefined) {
      return undefined;
    }

    return item.text;
  };

  return {
    checked,
    clip,
    commands,
    controller,
    copied,
    disk,
    events,
    gate,
    holdNextSave,
    exports,
    items: { drawing, file, image, picture: picture.id, shot, text },
    pngs,
    savedText,
    settled,
    staged,
    staging,
    timers,
    unreadable,
    written,
  };
};

type Shelf = Awaited<ReturnType<typeof setup>>;

type OtherWrite = readonly [
  string,
  (shelf: Shelf) => Promise<void>,
  readonly Record<string, string>[],
];

/** Edit › Copy in a text field, copying these words. */
const copyInField = (shelf: Shelf, selected: () => string): void => {
  shelf.gate.copySelection({
    copy: () => {
      shelf.clip.holds = [{ "text/plain": new Blob([selected()]) }];
    },
  });
};

/**
 * The ways the app changes the clipboard, besides a copy of entries, that
 * wait their turn at it, each with what the clipboard holds after it, format
 * by format.
 */
const QUEUED_WRITES: readonly OtherWrite[] = [
  [
    "a screenshot's Copy",
    async (shelf) => {
      await shelf.commands.copyScreenshot(new Uint8Array([80, 78, 71]));
    },
    [{ "image/png": "PNG" }],
  ],
  [
    "a new drawing's Copy and Save",
    async (shelf) => {
      await shelf.commands.copyOwnPicture(shelf.items.drawing, null);
    },
    [{ "image/png": "PNG" }],
  ],
  [
    "Double Shift emptying the clipboard for the selection in front",
    async (shelf) => {
      await shelf.gate.selectionTurn(async (clipboard) => {
        clipboard.clear();
        await Promise.resolve();
      });
    },
    [],
  ],
  [
    "Double Shift putting back what the clipboard held",
    async (shelf) => {
      await shelf.gate.selectionTurn(async (clipboard) => {
        clipboard.clear();
        await clipboard.restore([{ "text/plain": new Blob(["before"]) }]);
      });
    },
    [{ "text/plain": "before" }],
  ],
];

const plainText = async (
  items: readonly ClipboardContents[]
): Promise<string> => {
  const first = await formats(items[0]);

  return first["text/plain"] ?? "";
};

/**
 * A Double Shift over the shelf's clipboard: the app in front copies
 * "in front". `saving` runs while the capture reads the clipboard it will
 * put back, `copied` as that copy is sent, `read` once the capture has read
 * it and before it puts the clipboard back.
 */
const doubleShift = async (
  shelf: Shelf,
  during: {
    readonly saving?: () => void;
    readonly copied?: () => void;
    readonly read?: () => void;
  } = {}
): Promise<SelectionResult> => {
  let time = 0;
  let { saving } = during;

  return await captureSelection<readonly ClipboardContents[]>({
    content: async (snapshot) => {
      during.read?.();

      return {
        cut: false,
        files: [],
        html: "",
        text: await plainText(snapshot),
      };
    },
    copy: () => {
      shelf.clip.holds = [{ "text/plain": new Blob(["in front"]) }];
      during.copied?.();
    },
    dataless: datalessClipboard,
    front: async () => await Promise.resolve(1),
    holds: sameClipboard,
    now: () => time,
    readSelection: async () => ({
      files: [],
      html: "",
      source: "",
      text: await plainText(shelf.clip.holds),
    }),
    readable: readableClipboard,
    same: sameClipboard,
    snapshot: async () => {
      const held = [...shelf.clip.holds];

      saving?.();
      saving = undefined;

      return await Promise.resolve(held);
    },
    turn: shelf.gate.selectionTurn,
    unchanged: async () => await Promise.resolve(true),
    wait: async (ms) => {
      time += ms;
      await sleep(0);
    },
  });
};

/** Every way the app changes the clipboard besides a copy of entries. Edit › Copy waits for no turn: it is the field's own copy. */
const OTHER_WRITES: readonly OtherWrite[] = [
  ...QUEUED_WRITES,
  [
    "Edit › Copy in a text field",
    async (shelf) => {
      copyInField(shelf, () => "selected");
      await Promise.resolve();
    },
    [{ "text/plain": "selected" }],
  ],
];

/** The pasteboard type Electron writes a Mac file through. */
const MAC_FILE = 'electron application/osclipboard;format="public.file-url"';

/** The system's own file URL for a staged copy: file:///C:/tmp/… on Windows. */
const stagedUrl = (name: string): string =>
  pathToFileURL(`/tmp/staged/${name}`).href;

/** Files as a URI list holds them, one per line. */
const uriList = (...names: string[]): string =>
  names.map(stagedUrl).join("\r\n");

const PNG_BASE64 = Buffer.from("PNG").toString("base64");

/** A pasted picture for `attach`, under the name every pasted picture has. */
const pasted = (n: number): AttachedImage => ({
  ...attachedPicture(n),
  name: "Pasted image",
});

/** A file for `attach`, under this name. */
const fileNamed = (n: number, name: string): Attachment => ({
  addedAt: "2026-11-20T10:00:00.000Z",
  file: { bytes: 3, name, stored: `${uuid(n + 1)}.pdf` },
  id: AttachmentIdSchema.parse(uuid(n)),
  kind: "file",
});

const attach = (
  shelf: Shelf,
  id: ItemId,
  attachments: readonly Attachment[]
): ItemId => {
  shelf.controller.apply({ attachments: [...attachments], id, type: "attach" });

  return id;
};

/**
 * Plain Copy, one entry per case of the owner's rule: the entry's words, and
 * its pictures and files with them, on macOS and on Windows. A copied file
 * still pastes as a file, and a lone picture as a picture.
 */
const PLAIN_COPIES: readonly {
  readonly entry: string;
  /** Entries an older shelf held, on the shelf from the start. */
  readonly older?: readonly ShelfItem[];
  readonly make: (shelf: Shelf) => ItemId;
  readonly mac: Readonly<Record<string, string>>;
  readonly windows: Readonly<Record<string, string>>;
}[] = [
  {
    entry: "a note's words alone",
    mac: { "text/html": "<p>Call Rieder</p>", "text/plain": "Call Rieder" },
    make: (shelf) => shelf.items.text,
    windows: { "text/html": "<p>Call Rieder</p>", "text/plain": "Call Rieder" },
  },
  {
    entry: "one picture with no words",
    mac: { "image/png": "PNG" },
    make: (shelf) => shelf.items.image,
    windows: { "image/png": "PNG" },
  },
  {
    entry: "one picture with words that have no HTML: an older image's caption",
    mac: { "image/png": "PNG", "text/plain": "Spacing is off" },
    make: () => ItemIdSchema.parse(uuid(54)),
    older: [
      pictureEntry({
        id: uuid(54),
        image: {
          file: `${uuid(55)}.png`,
          heightPx: 10,
          pixelsPerDip: 1,
          widthPx: 40,
        },
        note: "Spacing is off",
        sectionId: uuid(1),
        via: "area",
      }),
    ],
    windows: { "image/png": "PNG", "text/plain": "Spacing is off" },
  },
  {
    entry: "one picture with rendered words",
    mac: {
      "image/png": "PNG",
      "text/html": `<p>Call Rieder</p><p><img src="data:image/png;base64,${PNG_BASE64}" width="20" alt="Screenshot 72"></p>`,
      "text/plain": "Call Rieder",
    },
    make: (shelf) => attach(shelf, shelf.items.text, [attachedPicture(72)]),
    windows: {
      "image/png": "PNG",
      "text/html": `<p>Call Rieder</p><p><img src="data:image/png;base64,${PNG_BASE64}" width="20" alt="Screenshot 72"></p>`,
      "text/plain": "Call Rieder",
    },
  },
  {
    entry: "one file with no words",
    mac: { [MAC_FILE]: stagedUrl("offer.pdf"), "text/plain": "offer.pdf" },
    make: (shelf) =>
      added(
        shelf.controller.apply(
          addAttached([fileNamed(92, "offer.pdf")], "file")
        )
      ),
    windows: {
      "text/plain": "offer.pdf",
      "text/uri-list": uriList("offer.pdf"),
    },
  },
  {
    entry: "one file with rendered words",
    mac: { [MAC_FILE]: stagedUrl("Quote 74.pdf"), "text/plain": "Call Rieder" },
    make: (shelf) => attach(shelf, shelf.items.text, [attachedFile(74)]),
    windows: {
      "text/plain": "Call Rieder",
      "text/uri-list": uriList("Quote 74.pdf"),
    },
  },
  {
    entry: "a picture and a file with words",
    mac: {
      [MAC_FILE]: stagedUrl("Screenshot 72.png"),
      "text/plain": "Call Rieder",
      "text/uri-list": uriList("Quote 74.pdf"),
    },
    make: (shelf) =>
      attach(shelf, shelf.items.text, [attachedPicture(72), attachedFile(74)]),
    windows: {
      "text/plain": "Call Rieder",
      "text/uri-list": uriList("Screenshot 72.png", "Quote 74.pdf"),
    },
  },
  {
    entry: "two pictures with no words",
    mac: {
      [MAC_FILE]: stagedUrl("Screen area.png"),
      "text/plain": "Screen area.png\nScreenshot 76.png",
      "text/uri-list": uriList("Screenshot 76.png"),
    },
    make: (shelf) => attach(shelf, shelf.items.image, [attachedPicture(76)]),
    windows: {
      "text/plain": "Screen area.png\nScreenshot 76.png",
      "text/uri-list": uriList("Screen area.png", "Screenshot 76.png"),
    },
  },
  {
    entry: "a file, a picture and a file",
    mac: {
      [MAC_FILE]: stagedUrl("plan.pdf"),
      "text/plain": "plan.pdf\nScreenshot 70.png\nQuote 74.pdf",
      "text/uri-list": uriList("Screenshot 70.png", "Quote 74.pdf"),
    },
    make: (shelf) => attach(shelf, shelf.items.file, [attachedFile(74)]),
    windows: {
      "text/plain": "plan.pdf\nScreenshot 70.png\nQuote 74.pdf",
      "text/uri-list": uriList("plan.pdf", "Screenshot 70.png", "Quote 74.pdf"),
    },
  },
];

describe(createCopyCommands, () => {
  it("copies no shelf item while the shelf can't be saved, but still copies a screenshot or a new drawing", async () => {
    const { commands, controller, copied, disk, events, items, written } =
      await setup();

    disk.full = true;
    controller.apply({
      id: items.text,
      text: "Call Rieder at 9",
      type: "editText",
    });
    controller.apply({ id: items.file, text: "Floor 3", type: "editText" });

    const results = [];

    for (const [name, entry] of Object.entries(ENTRY_POINTS)) {
      // oxlint-disable-next-line no-await-in-loop -- each entry point on its own.
      results.push({ name, result: await entry.run(commands, items) });
    }

    expect(results).toStrictEqual([
      { name: "copy", result: NOT_SAVED },
      { name: "copyDetails", result: NOT_SAVED },
      { name: "copyList", result: NOT_SAVED },
      { name: "copyOwnPicture", result: { ok: true } },
      { name: "copyPicture", result: NOT_SAVED },
      { name: "copyScreenshot", result: { ok: true } },
      { name: "copySource", result: NOT_SAVED },
      { name: "copyWithLink", result: NOT_SAVED },
    ]);
    // The first copy wrote the edit still waiting for its pause; once that failed, no copy writes again.
    expect(events.filter((event) => event === "save")).toStrictEqual(["save"]);
    await expect(
      Promise.all(written.map(async (contents) => await formats(contents[0])))
    ).resolves.toStrictEqual([{ "image/png": "PNG" }, { "image/png": "PNG" }]);
    // Only the drawing is an item; the setting may check it off.
    expect(copied).toStrictEqual(["item:1"]);
    expect(controller.view().status.saveError).toBe("disk full");
  });

  it("refuses a failed edit at once even when the disk has room again, and copies from every entry point once Retry has saved it", async () => {
    const { commands, controller, disk, events, items, savedText, written } =
      await setup();

    disk.full = true;
    controller.apply({
      id: items.text,
      text: "Call Rieder at 9",
      type: "editText",
    });
    await expect(controller.flush()).resolves.toMatchObject({ ok: false });

    disk.full = false;
    events.length = 0;

    await expect(commands.copy(items.text)).resolves.toStrictEqual(NOT_SAVED);
    expect({ events, onDisk: savedText(items.text), written }).toStrictEqual({
      events: [],
      onDisk: "Call Rieder",
      written: [],
    });

    // Retry, in the refusal's toast or the banner.
    await expect(controller.flush()).resolves.toStrictEqual({ ok: true });

    for (const [name, entry] of Object.entries(ENTRY_POINTS)) {
      // oxlint-disable-next-line no-await-in-loop -- each entry point on its own.
      const result = await entry.run(commands, items);

      expect({ name, result }).toStrictEqual({ name, result: { ok: true } });
    }

    expect({
      copies: written.length,
      saveError: controller.view().status.saveError,
      saves: events.filter((event) => event === "save"),
    }).toStrictEqual({
      copies: Object.keys(ENTRY_POINTS).length,
      saveError: null,
      saves: ["save"],
    });
  });

  it("copies an item the disk holds at once, with no write, while another item's save has failed", async () => {
    const { commands, controller, disk, events, items, written } =
      await setup();

    disk.full = true;
    controller.apply({ id: items.image, text: "Floor plan", type: "editText" });
    await controller.flush();
    events.length = 0;

    await expect(commands.copyWithLink(items.text)).resolves.toStrictEqual({
      ok: true,
    });
    await expect(
      commands.copyList([items.text, items.image])
    ).resolves.toStrictEqual(NOT_SAVED);
    expect(events).toStrictEqual(["write"]);
    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/plain": "Call Rieder\n\nBefore Friday",
    });
  });

  it("copies an item as the disk holds it once its changes are discarded", async () => {
    const { commands, controller, disk, events, items, written } =
      await setup();

    disk.full = true;
    controller.apply({ id: items.text, text: "Lost words", type: "editText" });
    await controller.flush();
    events.length = 0;

    expect(controller.discard(items.text)).toBeTruthy();
    await expect(commands.copy(items.text)).resolves.toStrictEqual({
      ok: true,
    });
    expect(events).toStrictEqual(["write"]);
    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>Call Rieder</p>",
      "text/plain": "Call Rieder",
    });
  });

  it("writes a note still being typed to the disk before it copies it", async () => {
    const { commands, controller, events, items, timers, written } =
      await setup();

    controller.apply({
      id: items.text,
      text: "Call Rieder at 9",
      type: "editText",
    });
    expect(timers).toHaveLength(1);

    await expect(commands.copy(items.text)).resolves.toStrictEqual({
      ok: true,
    });
    expect(events).toStrictEqual(["save", "write"]);
    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>Call Rieder at 9</p>",
      "text/plain": "Call Rieder at 9",
    });
  });

  it("copies the edit it waited for, not a second one typed during the wait", async () => {
    const { commands, controller, holdNextSave, items, savedText, written } =
      await setup();

    const held = holdNextSave();

    controller.apply({ id: items.text, text: "FIRST EDIT", type: "editText" });

    const copying = commands.copyDetails(items.text);

    await held.started;
    controller.apply({
      id: items.text,
      text: "SECOND UNSAVED EDIT",
      type: "editText",
    });
    held.release({ ok: true });

    await expect(copying).resolves.toStrictEqual({ ok: true });
    expect(savedText(items.text)).toBe("FIRST EDIT");
    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>FIRST EDIT</p><p>Before Friday</p>",
      "text/plain": "FIRST EDIT\n\nBefore Friday",
    });
    expect(controller.item(items.text)).toMatchObject({
      text: "SECOND UNSAVED EDIT",
    });
  });

  it("copies nothing when its changes are discarded while it waits for their save", async () => {
    const { commands, controller, holdNextSave, items, written } =
      await setup();

    const held = holdNextSave();

    controller.apply({ id: items.text, text: "DISCARDED", type: "editText" });

    const copying = commands.copy(items.text);

    await held.started;
    controller.discard(items.text);
    held.release({ ok: true });

    await expect(copying).resolves.toStrictEqual({
      message: "Its changes were discarded, so nothing was copied.",
      ok: false,
    });
    expect(written).toStrictEqual([]);
  });

  it("waits for a save already on its way instead of writing the edit typed after it", async () => {
    const {
      commands,
      controller,
      events,
      holdNextSave,
      items,
      savedText,
      timers,
      written,
    } = await setup();

    const held = holdNextSave();

    controller.apply({ id: items.text, text: "FIRST EDIT", type: "editText" });
    timers.shift()?.();
    await held.started;

    const copying = commands.copy(items.text);

    controller.apply({
      id: items.text,
      text: "SECOND UNSAVED EDIT",
      type: "editText",
    });
    held.release({ ok: true });

    await expect(copying).resolves.toStrictEqual({ ok: true });
    expect(events).toStrictEqual(["save", "write"]);
    expect(savedText(items.text)).toBe("FIRST EDIT");
    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>FIRST EDIT</p>",
      "text/plain": "FIRST EDIT",
    });
    // The second edit still waits for its own pause.
    expect(timers).toHaveLength(1);
  });

  it("copies nothing when the save it waited for fails", async () => {
    const { commands, controller, holdNextSave, items, written } =
      await setup();

    const held = holdNextSave();

    controller.apply({ id: items.text, text: "FIRST EDIT", type: "editText" });

    const copying = commands.copyWithLink(items.text);

    await held.started;
    controller.apply({
      id: items.text,
      text: "SECOND UNSAVED EDIT",
      type: "editText",
    });
    held.release({ message: "disk full", ok: false });

    await expect(copying).resolves.toStrictEqual(NOT_SAVED);
    expect(written).toStrictEqual([]);
  });

  it("copies one item as it was while another's edit is still being saved", async () => {
    const {
      commands,
      controller,
      holdNextSave,
      items,
      savedText,
      timers,
      written,
    } = await setup();

    const held = holdNextSave();

    controller.apply({
      id: items.text,
      text: "Call Rieder at 9",
      type: "editText",
    });
    timers.shift()?.();
    await held.started;
    controller.apply({ id: items.image, text: "Floor plan", type: "editText" });

    const copying = commands.copy(items.text);

    held.release({ ok: true });

    await expect(copying).resolves.toStrictEqual({ ok: true });
    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>Call Rieder at 9</p>",
      "text/plain": "Call Rieder at 9",
    });
    // The copy waited for the image's note too, which was in the shelf it took.
    expect([savedText(items.text), savedText(items.image)]).toStrictEqual([
      "Call Rieder at 9",
      "Floor plan",
    ]);
  });

  it("keeps an edit whose save failed and refuses to copy it from a row's menu later, with no new write, until Retry saves it", async () => {
    const { commands, controller, disk, events, items, savedText, written } =
      await setup();

    disk.full = true;
    controller.apply({
      id: items.text,
      text: "UNSAVED AFTER FAILURE",
      type: "editText",
    });
    await expect(controller.flush()).resolves.toStrictEqual({
      message: "disk full",
      ok: false,
    });

    // Later, from the item's menu, with another item open, after the disk has room again.
    controller.apply({ id: items.image, text: "Floor plan", type: "editText" });
    disk.full = false;
    events.length = 0;

    const refused = await commands.copyDetails(items.text);

    const draft = controller.item(items.text);

    expect({
      draft: draft?.text ?? null,
      events,
      notSaved: controller.view().notSaved,
      refused,
      written,
    }).toStrictEqual({
      draft: "UNSAVED AFTER FAILURE",
      events: [],
      notSaved: [{ undo: "discard", id: items.text }],
      refused: NOT_SAVED,
      written: [],
    });

    await expect(controller.flush()).resolves.toStrictEqual({ ok: true });

    const copied = await commands.copyDetails(items.text);

    expect({ copied, onDisk: savedText(items.text) }).toStrictEqual({
      copied: { ok: true },
      onDisk: "UNSAVED AFTER FAILURE",
    });
    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>UNSAVED AFTER FAILURE</p><p>Before Friday</p>",
      "text/plain": "UNSAVED AFTER FAILURE\n\nBefore Friday",
    });
  });

  it("copies items in a session that saves nothing, since the shelf file could not be opened", async () => {
    const denied: StoreFs = {
      copyAtomic: async () => {
        await Promise.resolve();
      },
      list: async () => await Promise.resolve([]),
      mkdir: async () => {
        await Promise.resolve();
      },
      readFile: async () => {
        await Promise.resolve();

        throw Object.assign(new Error("permission denied"), {
          code: "EACCES",
        });
      },
      remove: async () => {
        await Promise.resolve();
      },
      rename: async () => {
        await Promise.resolve();
      },
      renameSync: () => {},
      writeAtomic: async () => {
        await Promise.resolve();

        throw new Error("The shelf file must stay as it was.");
      },
      writeTemp: async () => {
        await Promise.resolve();

        throw new Error("The shelf file must stay as it was.");
      },
    };

    const store = await openShelfStore("/shelf", {
      fs: denied,
      newSectionId: () => SectionIdSchema.parse(uuid(1)),
      now: () => new Date("2026-11-05T10:00:00.000Z"),
    });

    const { commands, controller, items, written } = await setup(store);

    controller.apply({
      id: items.text,
      text: "Call Rieder at 9",
      type: "editText",
    });

    await expect(
      Promise.all([commands.copy(items.text), commands.copyDetails(items.text)])
    ).resolves.toStrictEqual([{ ok: true }, { ok: true }]);
    await expect(
      Promise.all(written.map(async (contents) => await formats(contents[0])))
    ).resolves.toStrictEqual([
      {
        "text/html": "<p>Call Rieder at 9</p>",
        "text/plain": "Call Rieder at 9",
      },
      {
        "text/html": "<p>Call Rieder at 9</p><p>Before Friday</p>",
        "text/plain": "Call Rieder at 9\n\nBefore Friday",
      },
    ]);
    await controller.flush();
    // The banner says it for the whole session: no row offers a Retry that can't work.
    expect({
      notSaved: controller.view().notSaved,
      saveError: controller.view().status.saveError,
    }).toStrictEqual({
      notSaved: [],
      saveError:
        "Nothing is saved this session, so the shelf file that could not be opened stays as it was.",
    });
  });

  it("puts each format on the clipboard as before", async () => {
    const { commands, copied, items, written } = await setup();

    await commands.copy(items.text);
    await commands.copyDetails(items.text);
    await commands.copyList([items.text, items.image]);

    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>Call Rieder</p>",
      "text/plain": "Call Rieder",
    });
    await expect(formats(written[1]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>Call Rieder</p><p>Before Friday</p>",
      "text/plain": "Call Rieder\n\nBefore Friday",
    });
    await expect(formats(written[2]?.[0])).resolves.toStrictEqual({
      "text/html": `<ol><li>Call Rieder<br>Before Friday</li></ol><p><img src="data:image/png;base64,${Buffer.from("PNG").toString("base64")}" width="40" alt="Screen area"></p>`,
      "text/plain": "1. Call Rieder\n   Before Friday",
    });
    expect(copied).toStrictEqual(["item:1", "list:2"]);
  });

  it("says which items Copy and Copy as List checked off, so the shelf can offer Undo, and nothing when they checked none", async () => {
    const shelf = await setup({ checksOff: true });
    const { image, text } = shelf.items;
    const quiet = await setup();

    await expect(shelf.commands.copy(text)).resolves.toStrictEqual({
      completed: [text],
      ok: true,
    });
    await expect(shelf.commands.copyList([text, image])).resolves.toStrictEqual(
      { completed: [text, image], ok: true }
    );
    await expect(quiet.commands.copy(quiet.items.text)).resolves.toStrictEqual({
      ok: true,
    });
  });

  it("says when a new drawing's Copy and Save checked off the item it made, so the shelf can offer Undo", async () => {
    const shelf = await setup({ checksOff: true });
    const { drawing, image } = shelf.items;

    await expect(
      shelf.commands.copyOwnPicture(drawing, image)
    ).resolves.toStrictEqual({ completed: [image], ok: true });
    await expect(
      shelf.commands.copyOwnPicture(drawing, null)
    ).resolves.toStrictEqual({ ok: true });
  });

  it.each(["description-only", "labelled-pin-only"])(
    "copies an untitled, uncaptioned %s image with its details in image-only and mixed lists, its picture under its line",
    async (metadata) => {
      const { commands, controller, items, written } = await setup();

      controller.apply(
        metadata === "description-only"
          ? {
              description: "Check header",
              id: items.image,
              type: "setDescription",
            }
          : {
              attachmentId: items.shot,
              id: items.image,
              pins: [{ label: "Check header", x: 1, y: 1 }],
              type: "setAttachmentPins",
            }
      );

      await expect(commands.copyList([items.image])).resolves.toStrictEqual({
        ok: true,
      });
      await expect(
        commands.copyList([items.image, items.text])
      ).resolves.toStrictEqual({ ok: true });

      const details =
        metadata === "description-only" ? "Check header" : "1 · Check header";

      const line = `Screen area<br>${details}<br>Attachments: Screen area<br><img src="data:image/png;base64,${Buffer.from("PNG").toString("base64")}" width="40" alt="Screen area">`;

      await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
        "text/html": `<ol><li>${line}</li></ol>`,
        "text/plain": `1. Screen area\n   ${details}\n   Attachments: Screen area`,
      });
      await expect(formats(written[1]?.[0])).resolves.toStrictEqual({
        "text/html": `<ol><li>${line}</li><li>Call Rieder<br>Before Friday</li></ol>`,
        "text/plain": `1. Screen area\n   ${details}\n   Attachments: Screen area\n2. Call Rieder\n   Before Friday`,
      });
    }
  );

  it("copies only the image when a list has no text or details", async () => {
    const { commands, items, written } = await setup();

    await expect(commands.copyList([items.image])).resolves.toStrictEqual({
      ok: true,
    });
    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "image/png": "PNG",
    });
  });

  it.each(
    PLAIN_COPIES.flatMap((copy) => [
      { ...copy, expected: copy.mac, mac: true, platform: "macOS" },
      { ...copy, expected: copy.windows, mac: false, platform: "Windows" },
    ])
  )("copies $entry with ⌘C on $platform", async (copy) => {
    const { expected, mac, make, older } = copy;
    const shelf = await setup({ mac, older });
    const id = make(shelf);

    await expect(shelf.commands.copy(id)).resolves.toStrictEqual({ ok: true });
    await expect(formats(shelf.written[0]?.[0])).resolves.toStrictEqual(
      expected
    );
    expect(shelf.copied).toStrictEqual(["item:1"]);
  });

  it("copies an older image or file entry by its title over its caption, and names its own picture or file among its attachments", async () => {
    const sectionId = uuid(1);

    const olderPicture = {
      file: `${uuid(56)}.png`,
      heightPx: 10,
      pixelsPerDip: 1,
      widthPx: 40,
    };

    const shelf = await setup({
      older: [
        pictureEntry({
          id: uuid(50),
          image: olderPicture,
          note: "  Spacing is off  ",
          sectionId,
          title: "Login screen",
          via: "area",
        }),
        pictureEntry({ id: uuid(51), image: olderPicture, sectionId }),
        fileEntry({
          file: { bytes: 3, name: "offer.pdf", stored: `${uuid(57)}.pdf` },
          id: uuid(52),
          sectionId,
          title: "Rieder offer",
        }),
        fileEntry({
          file: { bytes: 3, name: "quote.pdf", stored: `${uuid(58)}.pdf` },
          id: uuid(53),
          note: "Signed copy",
          sectionId,
        }),
      ],
    });

    const { commands, written } = shelf;

    const [image, bare, titled, captioned] = [50, 51, 52, 53].map((n) =>
      ItemIdSchema.parse(uuid(n))
    );

    if (
      image === undefined ||
      bare === undefined ||
      titled === undefined ||
      captioned === undefined
    ) {
      throw new Error("missing entries");
    }

    await commands.copy(image);
    await commands.copyWithLink(image);
    await commands.copyDetails(image);
    await commands.copyWithLink(bare);
    await commands.copyWithLink(titled);
    await commands.copyDetails(titled);
    await commands.copy(captioned);

    const [
      picture,
      pictureLink,
      pictureDetails,
      bareLink,
      fileLink,
      fileDetails,
      file,
    ] = await Promise.all(
      written.map(async (contents) => await formats(contents[0]))
    );

    expect({
      bareLink,
      file,
      fileDetails,
      fileLink,
      picture,
      pictureDetails,
      pictureLink,
    }).toStrictEqual({
      bareLink: { "text/plain": "Screenshot" },
      file: { [MAC_FILE]: stagedUrl("quote.pdf"), "text/plain": "Signed copy" },
      fileDetails: {
        "text/html": "<p>Rieder offer</p><p>Attachments:</p><p>offer.pdf</p>",
        "text/plain": "Rieder offer\n\nAttachments:\n- offer.pdf",
      },
      fileLink: { "text/plain": "Rieder offer" },
      picture: {
        "image/png": "PNG",
        "text/plain": "Login screen\n  Spacing is off  ",
      },
      pictureDetails: {
        "text/html": `<p>Login screen<br>  Spacing is off  </p><p>Attachments:</p><p>Screen area<br><img src="data:image/png;base64,${PNG_BASE64}" width="40" alt="Screen area"></p>`,
        "text/plain":
          "Login screen\n  Spacing is off  \n\nAttachments:\n- Screen area",
      },
      pictureLink: { "text/plain": "Login screen\n  Spacing is off  " },
    });
  });

  it("names the files of one copy apart, so a paste into one folder replaces none", async () => {
    const shelf = await setup();

    attach(shelf, shelf.items.text, [
      pasted(72),
      pasted(74),
      fileNamed(76, "report.pdf"),
      fileNamed(78, "Report.pdf"),
      fileNamed(82, "Pasted image 2.png"),
      fileNamed(84, "notes"),
    ]);

    await shelf.commands.copy(shelf.items.text);

    const names = [
      "Pasted image.png",
      "Pasted image 3.png",
      "report.pdf",
      "Report 2.pdf",
      "Pasted image 2.png",
      "notes",
    ];

    expect(shelf.staged).toStrictEqual(names);
    await expect(formats(shelf.written[0]?.[0])).resolves.toStrictEqual({
      [MAC_FILE]: stagedUrl("Pasted image.png"),
      "text/plain": "Call Rieder",
      "text/uri-list": uriList(...names.slice(1)),
    });
  });

  it("cuts a long name short before its number, at a whole character, so files that share the longest name a folder holds still copy under names of their own", async () => {
    const shelf = await setup();
    const longest = `${"a".repeat(251)}.pdf`;
    const accented = `${"é".repeat(125)}.pdf`;
    const family = `${"b".repeat(233)}👨‍👩‍👧.pdf`;
    const noStem = `a.${"x".repeat(253)}`;

    attach(shelf, shelf.items.text, [
      fileNamed(72, longest),
      fileNamed(74, longest),
      fileNamed(76, `${"a".repeat(249)} 2.pdf`),
      fileNamed(78, accented),
      fileNamed(82, accented),
      fileNamed(84, family),
      fileNamed(86, family),
      fileNamed(88, noStem),
      fileNamed(92, noStem),
    ]);

    const result = await shelf.commands.copy(shelf.items.text);

    expect({
      fits: shelf.staged.every((name) => Buffer.byteLength(name) <= 255),
      result,
      staged: shelf.staged,
    }).toStrictEqual({
      fits: true,
      result: { ok: true },
      staged: [
        longest,
        `${"a".repeat(249)} 3.pdf`,
        `${"a".repeat(249)} 2.pdf`,
        accented,
        `${"é".repeat(124)} 2.pdf`,
        family,
        `${"b".repeat(233)} 2.pdf`,
        noStem,
        `a.${"x".repeat(251)} 2`,
      ],
    });
  });

  it("copies an entry whose pictures have names of the longest length beside a file, each under a name of its own that a folder takes", async () => {
    const shelf = await setup();

    attach(shelf, shelf.items.text, [
      { ...attachedPicture(72), name: `con.${"a".repeat(247)}` },
      attachedFile(74),
      { ...attachedPicture(76), name: "a".repeat(255) },
      { ...attachedPicture(78), name: `${"a".repeat(254)}b` },
    ]);

    const result = await shelf.commands.copy(shelf.items.text);

    expect({
      fits: shelf.staged.every((name) => Buffer.byteLength(name) <= 255),
      result,
      staged: shelf.staged,
    }).toStrictEqual({
      fits: true,
      result: { ok: true },
      staged: [
        `_con.${"a".repeat(246)}.png`,
        "Quote 74.pdf",
        `${"a".repeat(251)}.png`,
        `${"a".repeat(249)} 2.png`,
      ],
    });
  });

  it("copies pictures and files whose long names differ only past what a Windows staging path holds, each under a name of its own that fits it", async () => {
    const shelf = await setup({ room: { bytes: 255, units: 40 } });
    const shared = "a".repeat(60);

    attach(shelf, shelf.items.text, [
      { ...attachedPicture(72), name: `${shared} north` },
      { ...attachedPicture(74), name: `${shared} south` },
      fileNamed(76, `${shared} offer.pdf`),
      fileNamed(78, `${shared} quote.pdf`),
      { ...attachedPicture(82), name: `${"a".repeat(34)} 2` },
    ]);

    const result = await shelf.commands.copy(shelf.items.text);

    expect({
      fits: shelf.staged.every((name) => name.length <= 40),
      result,
      staged: shelf.staged,
    }).toStrictEqual({
      fits: true,
      result: { ok: true },
      staged: [
        `${"a".repeat(36)}.png`,
        `${"a".repeat(34)} 3.png`,
        `${"a".repeat(36)}.pdf`,
        `${"a".repeat(34)} 2.pdf`,
        `${"a".repeat(34)} 2.png`,
      ],
    });
  });

  it("copies files whose names are the same once a cut leaves them ending in spaces, each under a name of its own that ends in none", async () => {
    const shelf = await setup({ room: { bytes: 255, units: 40 } });
    const shared = "a".repeat(38);

    attach(shelf, shelf.items.text, [
      fileNamed(72, shared),
      fileNamed(74, `${shared}  north`),
      fileNamed(76, `${shared}  south`),
    ]);

    const result = await shelf.commands.copy(shelf.items.text);

    expect({ result, staged: shelf.staged }).toStrictEqual({
      result: { ok: true },
      staged: [shared, `${shared} 2`, `${shared} 3`],
    });
  });

  it("stages an entry's files one at a time while the app goes on, in order, and writes the clipboard only once the last is staged", async () => {
    const shelf = await setup();

    attach(shelf, shelf.items.text, [
      attachedFile(74),
      attachedFile(76),
      attachedFile(78),
    ]);
    shelf.staging.hold = true;

    const copy = shelf.commands.copy(shelf.items.text);
    const seen: { staged: number; written: number }[] = [];

    for (const _file of [74, 76, 78]) {
      // oxlint-disable-next-line no-await-in-loop -- each file is staged once the one before it is.
      await sleep(0);
      seen.push({
        staged: shelf.staged.length,
        written: shelf.written.length,
      });
      shelf.staging.next.dispatchEvent(new Event("go"));
    }

    await expect(copy).resolves.toStrictEqual({ ok: true });
    expect(seen).toStrictEqual([
      { staged: 1, written: 0 },
      { staged: 2, written: 0 },
      { staged: 3, written: 0 },
    ]);
    await expect(formats(shelf.written[0]?.[0])).resolves.toStrictEqual({
      [MAC_FILE]: stagedUrl("Quote 74.pdf"),
      "text/plain": "Call Rieder",
      "text/uri-list": uriList("Quote 76.pdf", "Quote 78.pdf"),
    });
  });

  it("stops staging at a file that can't be read, and copies nothing", async () => {
    const shelf = await setup();

    attach(shelf, shelf.items.text, [
      attachedFile(74),
      attachedFile(76),
      attachedFile(78),
    ]);
    shelf.unreadable.add("Quote 76.pdf");

    await expect(shelf.commands.copy(shelf.items.text)).resolves.toStrictEqual({
      message: "The file can’t be read.",
      ok: false,
    });
    expect({ staged: shelf.staged, written: shelf.written }).toStrictEqual({
      staged: ["Quote 74.pdf", "Quote 76.pdf"],
      written: [],
    });
  });

  it("stages each copy's files in a folder of its own, kept once the clipboard names them and removed when the copy is refused, and leaves them be for a copy without files", async () => {
    const shelf = await setup();

    attach(shelf, shelf.items.text, [attachedFile(74), attachedFile(76)]);
    await shelf.commands.copy(shelf.items.text);
    await shelf.commands.copyDetails(shelf.items.text);
    shelf.unreadable.add("Quote 76.pdf");
    await shelf.commands.copy(shelf.items.text);
    shelf.unreadable.clear();
    shelf.disk.full = true;
    shelf.controller.apply({
      id: shelf.items.text,
      text: "Call Rieder at 9",
      type: "editText",
    });

    const unsaved = await shelf.commands.copy(shelf.items.text);

    expect({
      settled: shelf.settled,
      unsaved: unsaved.ok,
      written: shelf.written.length,
    }).toStrictEqual({
      settled: [
        ["/tmp/staged/1", true],
        ["/tmp/staged/2", false],
        ["/tmp/staged/3", false],
      ],
      unsaved: false,
      written: 2,
    });
  });

  it("leaves a note copied while an entry's files were still being staged on the clipboard: the entry's copy, ready later, writes nothing, removes its staged files, and is neither a copy nor a failure", async () => {
    const shelf = await setup();

    shelf.staging.hold = true;

    const files = shelf.commands.copy(shelf.items.file);
    const words = await shelf.commands.copy(shelf.items.text);

    shelf.staging.hold = false;
    shelf.staging.next.dispatchEvent(new Event("go"));

    const older = await files;

    expect({
      checked: shelf.checked,
      older,
      settled: shelf.settled,
      staged: shelf.staged,
      words,
      written: shelf.written.length,
    }).toStrictEqual({
      checked: [shelf.items.text],
      older: { ok: false, superseded: true },
      settled: [["/tmp/staged/1", false]],
      staged: ["plan.pdf", "Screenshot 70.png"],
      words: { ok: true },
      written: 1,
    });
    await expect(formats(shelf.written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p>Call Rieder</p>",
      "text/plain": "Call Rieder",
    });
  });

  it.each(OTHER_WRITES)(
    "leaves %s on the clipboard when an entry's files finish staging after it",
    async (_name, newer) => {
      const shelf = await setup();

      shelf.staging.hold = true;

      const files = shelf.commands.copy(shelf.items.file);

      await newer(shelf);

      const written = shelf.written.length;

      shelf.staging.hold = false;
      shelf.staging.next.dispatchEvent(new Event("go"));

      await expect(files).resolves.toStrictEqual({
        ok: false,
        superseded: true,
      });
      expect({
        after: shelf.written.length - written,
        checked: shelf.checked,
        settled: shelf.settled,
      }).toStrictEqual({
        after: 0,
        checked: [],
        settled: [["/tmp/staged/1", false]],
      });
    }
  );

  it("leaves the note copied last on the clipboard when a picture copied before it is still being written to it, and both are copies", async () => {
    const shelf = await setup();

    shelf.clip.hold = true;

    const picture = shelf.commands.copy(shelf.items.image);

    await sleep(0);
    shelf.clip.hold = false;

    const words = shelf.commands.copy(shelf.items.text);

    await sleep(0);
    shelf.clip.next.dispatchEvent(new Event("go"));

    expect({
      picture: await picture,
      words: await words,
    }).toStrictEqual({ picture: { ok: true }, words: { ok: true } });
    await expect(
      Promise.all(shelf.clip.holds.map(formats))
    ).resolves.toStrictEqual([
      { "text/html": "<p>Call Rieder</p>", "text/plain": "Call Rieder" },
    ]);
    expect(shelf.checked).toStrictEqual([shelf.items.image, shelf.items.text]);
  });

  it.each(QUEUED_WRITES)(
    "leaves %s on the clipboard when a note copied before it is still being written to it",
    async (_name, newer, holds) => {
      const shelf = await setup();

      shelf.clip.hold = true;

      const words = shelf.commands.copy(shelf.items.text);

      await sleep(0);
      shelf.clip.hold = false;

      const after = newer(shelf);

      await sleep(0);
      shelf.clip.next.dispatchEvent(new Event("go"));
      await Promise.all([words, after]);
      await sleep(0);

      await expect(
        Promise.all(shelf.clip.holds.map(formats))
      ).resolves.toStrictEqual(holds);
    }
  );

  it("copies the words selected in a text field as they are when Edit › Copy is chosen, though a note is still being written to the clipboard", async () => {
    const shelf = await setup();
    let selected = "Call Rieder";

    shelf.clip.hold = true;

    const words = shelf.commands.copy(shelf.items.text);

    await sleep(0);
    shelf.clip.hold = false;

    copyInField(shelf, () => selected);
    selected = "at 9";

    const copied = await Promise.all(shelf.clip.holds.map(formats));

    shelf.clip.next.dispatchEvent(new Event("go"));
    await words;

    expect(copied).toStrictEqual([{ "text/plain": "Call Rieder" }]);
  });

  it.each<readonly [string, (shelf: Shelf) => Promise<CopyResult>]>([
    ["a note", async (shelf) => await shelf.commands.copy(shelf.items.text)],
    [
      "a screenshot's Copy",
      async (shelf) =>
        await shelf.commands.copyScreenshot(new Uint8Array([80, 78, 71])),
    ],
  ])(
    "leaves the words Edit › Copy copied on the clipboard when %s asked for before it was still waiting for its turn: that one is no copy",
    async (_name, older) => {
      const shelf = await setup();

      shelf.clip.hold = true;

      const picture = shelf.commands.copy(shelf.items.image);

      await sleep(0);
      shelf.clip.hold = false;

      const waiting = older(shelf);

      await sleep(0);
      copyInField(shelf, () => "selected");
      shelf.clip.next.dispatchEvent(new Event("go"));

      expect({
        checked: shelf.checked,
        picture: await picture,
        waiting: await waiting,
        written: shelf.written.length,
      }).toStrictEqual({
        checked: [shelf.items.image],
        picture: { ok: true },
        waiting: { ok: false, superseded: true },
        written: 1,
      });
    }
  );

  it("keeps a note on the clipboard that was still being written to it when Double Shift was pressed: the capture puts the note back, not what the clipboard held before it", async () => {
    const shelf = await setup();

    shelf.clip.holds = [{ "text/plain": new Blob(["before"]) }];
    shelf.clip.hold = true;

    const words = shelf.commands.copy(shelf.items.text);

    await sleep(0);
    shelf.clip.hold = false;

    const capture = doubleShift(shelf);

    await sleep(0);
    shelf.clip.next.dispatchEvent(new Event("go"));

    expect({ capture: await capture, words: await words }).toMatchObject({
      capture: { kind: "text", restored: true, text: "in front" },
      words: { ok: true },
    });
    await expect(plainText(shelf.clip.holds)).resolves.toBe("Call Rieder");
  });

  it("copies a note asked for during a Double Shift once the capture has put the clipboard back, so the note stays there and the capture reads the selection in front", async () => {
    const shelf = await setup();
    const asked: Promise<CopyResult>[] = [];

    shelf.clip.holds = [{ "text/plain": new Blob(["before"]) }];

    const capture = await doubleShift(shelf, {
      copied: () => {
        asked.push(shelf.commands.copy(shelf.items.text));
      },
    });

    expect({ capture, words: await Promise.all(asked) }).toMatchObject({
      capture: { kind: "text", restored: true, text: "in front" },
      words: [{ ok: true }],
    });
    await expect(plainText(shelf.clip.holds)).resolves.toBe("Call Rieder");
    expect(shelf.checked).toStrictEqual([shelf.items.text]);
  });

  it("leaves the words Edit › Copy copied during a Double Shift on the clipboard: the capture puts nothing back over them, and says so", async () => {
    const shelf = await setup();

    shelf.clip.holds = [{ "text/plain": new Blob(["before"]) }];

    await expect(
      doubleShift(shelf, {
        read: () => {
          copyInField(shelf, () => "selected");
        },
      })
    ).resolves.toMatchObject({
      kind: "text",
      restored: false,
      text: "in front",
      unchecked: false,
    });
    await expect(plainText(shelf.clip.holds)).resolves.toBe("selected");
  });

  it.each<readonly [string, "saving" | "copied"]>([
    ["while the capture was reading the clipboard it would put back", "saving"],
    ["before the capture had read the selection in front", "copied"],
  ])(
    "saves nothing for a Double Shift when Edit › Copy copied words in a text field %s: they stay on the clipboard, and are not taken for the selection in front",
    async (_name, moment) => {
      const shelf = await setup();

      shelf.clip.holds = [{ "text/plain": new Blob(["before"]) }];

      await expect(
        doubleShift(shelf, {
          [moment]: () => {
            copyInField(shelf, () => "selected");
          },
        })
      ).resolves.toStrictEqual({
        kind: "superseded",
        restored: false,
        unchecked: false,
      });
      await expect(plainText(shelf.clip.holds)).resolves.toBe("selected");
    }
  );

  it("still copies an entry's files when the clipboard refused a note copied while they were staged, so the clipboard holds what the user copied last that it took", async () => {
    const shelf = await setup();

    shelf.staging.hold = true;

    const files = shelf.commands.copy(shelf.items.file);

    shelf.clip.fail = true;

    const refused = await shelf.commands.copy(shelf.items.text);

    shelf.clip.fail = false;
    shelf.staging.hold = false;
    shelf.staging.next.dispatchEvent(new Event("go"));

    await expect(files).resolves.toStrictEqual({ ok: true });
    expect({
      checked: shelf.checked,
      refused,
      settled: shelf.settled,
      written: shelf.written.length,
    }).toStrictEqual({
      checked: [shelf.items.file],
      refused: { message: "Couldn’t copy: The clipboard is busy", ok: false },
      settled: [["/tmp/staged/1", true]],
      written: 1,
    });
  });

  it("checks off nothing for a list whose save ended after a newer copy reached the clipboard", async () => {
    const shelf = await setup();
    const held = shelf.holdNextSave();

    shelf.controller.apply({
      id: shelf.items.text,
      text: "Call Rieder at 9",
      type: "editText",
    });

    const list = shelf.commands.copyList([shelf.items.text]);

    await held.started;

    const picture = await shelf.commands.copy(shelf.items.image);

    held.release({ ok: true });

    expect({
      checked: shelf.checked,
      copied: shelf.copied,
      list: await list,
      picture,
      written: shelf.written.length,
    }).toStrictEqual({
      checked: [shelf.items.image],
      copied: ["item:1"],
      list: { ok: false, superseded: true },
      picture: { ok: true },
      written: 1,
    });
  });

  it("still copies an entry's files when a copy started while they were staged was refused, so the clipboard holds what the user copied last that could be", async () => {
    const shelf = await setup();

    shelf.staging.hold = true;

    const files = shelf.commands.copy(shelf.items.file);

    shelf.disk.full = true;
    shelf.controller.apply({
      id: shelf.items.text,
      text: "Call Rieder at 9",
      type: "editText",
    });

    const refused = await shelf.commands.copy(shelf.items.text);

    shelf.staging.hold = false;
    shelf.staging.next.dispatchEvent(new Event("go"));

    await expect(files).resolves.toStrictEqual({ ok: true });
    expect({
      refused: refused.ok,
      settled: shelf.settled,
      written: shelf.written.length,
    }).toStrictEqual({
      refused: false,
      settled: [["/tmp/staged/1", true]],
      written: 1,
    });
  });

  it("copies nothing when one of an entry's files can't be read", async () => {
    const shelf = await setup();

    attach(shelf, shelf.items.text, [attachedPicture(72), attachedFile(74)]);
    shelf.unreadable.add("Quote 74.pdf");

    await expect(shelf.commands.copy(shelf.items.text)).resolves.toStrictEqual({
      message: "The file can’t be read.",
      ok: false,
    });
    expect({ copied: shelf.copied, written: shelf.written }).toStrictEqual({
      copied: [],
      written: [],
    });
  });

  it("copies an item's details with its pictures inside the HTML, its own one first, scaled down, and names a file or a missing picture", async () => {
    const { commands, controller, exports, items, written } = await setup();

    controller.apply({
      attachments: [
        attachedPicture(72, 3000),
        attachedFile(74),
        { ...attachedPicture(80), name: "Gone" },
      ],
      id: items.image,
      type: "attach",
    });
    exports.length = 0;

    await expect(commands.copyDetails(items.image)).resolves.toStrictEqual({
      ok: true,
    });

    const png = Buffer.from("PNG").toString("base64");

    const img = (width: number, alt: string) =>
      `<img src="data:image/png;base64,${png}" width="${width}" alt="${alt}">`;

    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": [
        "<p>Screen area</p>",
        "<p>Attachments:</p>",
        `<p>Screen area<br>${img(40, "Screen area")}</p>`,
        `<p>Screenshot 72<br>${img(1500, "Screenshot 72")}</p>`,
        "<p>Quote 74.pdf</p>",
        "<p>Gone (picture not found)</p>",
      ].join(""),
      "text/plain": [
        "Screen area",
        "",
        "Attachments:",
        "- Screen area",
        "- Screenshot 72",
        "- Quote 74.pdf",
        "- Gone",
      ].join("\n"),
    });
    expect(exports).toStrictEqual([
      { file: `${uuid(90)}.png`, longSideMax: 1600 },
      { file: `${uuid(73)}.png`, longSideMax: 1600 },
      { file: MISSING, longSideMax: 1600 },
    ]);
  });

  it("puts each item's attached pictures in its line of a list, and names the rest once the HTML is full", async () => {
    const { commands, controller, items, pngs, written } = await setup();

    // Three pictures of 8 MB each in base64: the third would take the HTML past 20 MB.
    for (const n of [73, 75, 77]) {
      pngs.set(`${uuid(n)}.png`, Buffer.alloc(6_000_000));
    }

    controller.apply({
      attachments: [attachedPicture(72), attachedPicture(74)],
      id: items.text,
      type: "attach",
    });
    controller.apply({
      attachments: [attachedPicture(76)],
      id: items.image,
      type: "attach",
    });

    await commands.copyList([items.text, items.image]);

    const { "text/html": listHtml = "", "text/plain": listText } =
      await formats(written[0]?.[0]);

    const pictures = listHtml
      .split("<li>")
      .map((line) => line.split("<img ").length - 1);

    expect({ listText, pictures }).toStrictEqual({
      listText: [
        "1. Call Rieder",
        "   Before Friday",
        "   Attachments: Screenshot 72, Screenshot 74",
        "2. Screen area",
        "   Attachments: Screen area, Screenshot 76",
      ].join("\n"),
      // Nothing before the list; the text item's two; the image's own one on its line, its attached one past the limit.
      pictures: [0, 2, 1],
    });
  });

  it("puts each entry's own picture in its line of a list when pictures in two entries share an id", async () => {
    const { commands, controller, items, pngs, written } = await setup();

    const other = added(
      controller.apply({ text: "Call Marco", type: "compose" })
    );

    const picture = attachedPicture(72);

    pngs.set(picture.image.file, Buffer.from("first"));
    pngs.set(`${uuid(83)}.png`, Buffer.from("second"));
    controller.apply({
      attachments: [picture],
      id: items.text,
      type: "attach",
    });
    controller.apply({
      attachments: [
        { ...picture, image: { ...picture.image, file: `${uuid(83)}.png` } },
      ],
      id: other,
      type: "attach",
    });

    await commands.copyList([items.text, other]);

    const { "text/html": html = "" } = await formats(written[0]?.[0]);

    expect(
      html
        .split("<li>")
        .slice(1)
        .map((line) =>
          [...line.matchAll(/base64,(?<png>[^"]+)/gu)].map((match) =>
            Buffer.from(match.groups?.png ?? "", "base64").toString()
          )
        )
    ).toStrictEqual([["first"], ["second"]]);
  });

  it("copies an attached picture alone, and says when it has gone", async () => {
    const { commands, controller, items, written } = await setup();

    await expect(
      commands.copyPicture(items.file, items.picture)
    ).resolves.toStrictEqual({ ok: true });
    controller.apply({
      attachmentId: items.picture,
      id: items.file,
      type: "removeAttachment",
    });
    await expect(
      commands.copyPicture(items.file, items.picture)
    ).resolves.toStrictEqual({
      message: "This picture is no longer on the shelf.",
      ok: false,
    });
    await expect(
      Promise.all(written.map(async (contents) => await formats(contents[0])))
    ).resolves.toStrictEqual([{ "image/png": "PNG" }]);
  });

  /**
   * Notes as the shelf stores them (note-markdown.test.ts shows each typed
   * note's stored form), with what Copy puts on the clipboard for each: the
   * words as the shelf shows them, and the shelf's own rendering of them.
   */
  const NOTES: readonly {
    readonly stored: string;
    readonly text: string;
    readonly html: string;
  }[] = [
    {
      html: "<p>type &amp;copy; or &amp;#123; here</p>",
      stored: "type &amp;copy; or &amp;#123; here",
      text: "type &copy; or &#123; here",
    },
    {
      html: "<p>use &lt;draft> here</p>",
      stored: "use &lt;draft> here",
      text: "use <draft> here",
    },
    {
      html: "<p>x &lt;b>y&lt;/b> z</p>",
      stored: "x &lt;b>y&lt;/b> z",
      text: "x <b>y</b> z",
    },
    {
      html: "<p>Tom &amp; Jerry, R&amp;D, a &lt; b, x -> y</p>",
      stored: "Tom & Jerry, R&D, a < b, x -> y",
      text: "Tom & Jerry, R&D, a < b, x -> y",
    },
    {
      html: "<p>a_b_c and snake_case_name</p>",
      stored: "a_b_c and snake_case_name",
      text: "a_b_c and snake_case_name",
    },
    {
      html: "<p>__init__</p>",
      stored: String.raw`\_\_init\_\_`,
      text: "__init__",
    },
    {
      html: "<p>*not bold*</p>",
      stored: String.raw`\*not bold\*`,
      text: "*not bold*",
    },
    {
      html: String.raw`<p>\*not bold\*</p>`,
      stored: String.raw`\\\*not bold\\\*`,
      text: String.raw`\*not bold\*`,
    },
    {
      html: "<p>~x~ and ~/dev</p>",
      stored: String.raw`\~x\~ and \~/dev`,
      text: "~x~ and ~/dev",
    },
    {
      html: String.raw`<p>C:\Users\x\</p>`,
      stored: "C:\\Users\\x\\",
      text: "C:\\Users\\x\\",
    },
    {
      html: "<p>[x] and [x](y)</p>",
      stored: String.raw`[x] and [x\](y)`,
      text: "[x] and [x](y)",
    },
    {
      html: "<p>don`t, a `b` c</p>",
      stored: "don\\`t, a \\`b\\` c",
      text: "don`t, a `b` c",
    },
    { html: "<p>> quote</p>", stored: "&gt; quote", text: "> quote" },
    { html: "<p>* item</p>", stored: String.raw`\* item`, text: "* item" },
    {
      html: "<ul>\n<li>[x] task</li>\n</ul>",
      stored: String.raw`- \[x] task`,
      text: "- [x] task",
    },
    {
      html: '<p>email <a href="mailto:bob@example.com">bob@example.com</a> about</p>',
      stored: "email bob@example.com about",
      text: "email bob@example.com about",
    },
    {
      html: '<p>email <a href="mailto:bob@example.com">bob@example.com</a> about snake_case</p>',
      stored:
        "email [bob@example.com](mailto:bob@example.com) about snake\\_case",
      text: "email bob@example.com about snake_case",
    },
    {
      html: '<p><a href="https://example.com" title="API docs">https://example.com</a></p>',
      stored: '[https://example.com](https://example.com "API docs")',
      text: "https://example.com",
    },
    {
      html: "<p>a <strong>bold</strong> and <em>slanted</em> <del>word</del></p>",
      stored: "a **bold** and *slanted* ~~word~~",
      text: "a bold and slanted word",
    },
    {
      html: '<p>see <a href="https://example.com/docs">the docs</a></p>',
      stored: "see [the docs](https://example.com/docs)",
      text: "see the docs",
    },
    {
      html: '<p><a href="">run</a></p>',
      stored: "[run](javascript:alert(1))",
      text: "run",
    },
    {
      html: "<p>run <code>a_b*c\\ &lt;b></code> now</p>",
      stored: "run `a_b*c\\ <b>` now",
      text: "run a_b*c\\ <b> now",
    },
    {
      html: "<pre><code>const total = sum(items);\n  return total;</code></pre>",
      stored: "```\nconst total = sum(items);\n  return total;\n```",
      text: "const total = sum(items);\n  return total;",
    },
    {
      html: '<pre><code class="language-ts">let a_b = 1;</code></pre>',
      stored: "```ts\nlet a_b = 1;\n```",
      text: "let a_b = 1;",
    },
    {
      html: "<ul>\n<li>one</li>\n<li>two\n<ul>\n<li>under two</li>\n</ul>\n</li>\n</ul>",
      stored: "- one\n- two\n  - under two",
      text: "- one\n- two\n  - under two",
    },
    {
      html: '<ol start="3">\n<li>third</li>\n<li>fourth</li>\n</ol>',
      stored: "3. third\n4. fourth",
      text: "3. third\n4. fourth",
    },
    {
      html: "<p>one<br>\ntwo</p>\n<p>three</p>\n<p>after a blank line</p>",
      stored: "one\ntwo\n\nthree\n\n\n\nafter a blank line",
      text: "one\ntwo\n\nthree\n\nafter a blank line",
    },
    {
      html: "<h2>Plan &amp; *.ts</h2>\n<blockquote>\n<p>> said</p>\n</blockquote>",
      stored: "## Plan & *.ts\n\n> &gt; said",
      text: "Plan & *.ts\n\n> said",
    },
    {
      html: "<p>see chart and x y z</p>",
      stored: "see ![chart](https://example.com/c.png) and x <span>y</span> z",
      text: "see chart and x y z",
    },
    {
      html: "<table>\n<thead>\n<tr>\n<th>A</th>\n<th>B</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>C</td>\n<td>D</td>\n</tr>\n</tbody>\n</table>",
      stored: "| A | B |\n| --- | --- |\n| C | D |",
      text: "A\tB\nC\tD",
    },
  ];

  it.each(NOTES)(
    "copies the note stored as $stored as the shelf shows it, and its rendering as HTML",
    async ({ html, stored, text }) => {
      const { commands, controller, items, written } = await setup();

      controller.apply({ id: items.text, text: stored, type: "editText" });

      await commands.copy(items.text);

      await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
        "text/html": html,
        "text/plain": text,
      });
    }
  );

  it("copies a note's details, as a list and with its link, as the shelf shows its words", async () => {
    const { commands, controller, items, written } = await setup();

    controller.apply({
      id: items.text,
      text: "type &amp;copy; **now**",
      type: "editText",
    });

    await commands.copyDetails(items.text);
    await commands.copyList([items.text]);
    await commands.copyWithLink(items.text);

    const [details, list, withLink] = await Promise.all(
      written.map(async (contents) => await formats(contents[0]))
    );

    expect({ details, list, withLink }).toStrictEqual({
      details: {
        "text/html":
          "<p>type &amp;copy; <strong>now</strong></p><p>Before Friday</p>",
        "text/plain": "type &copy; now\n\nBefore Friday",
      },
      list: {
        "text/html": "<ol><li>type &amp;copy; now<br>Before Friday</li></ol>",
        "text/plain": "1. type &copy; now\n   Before Friday",
      },
      withLink: { "text/plain": "type &copy; now\n\nBefore Friday" },
    });
  });

  it("copies a note's details with attachments: its words as the shelf renders them, its details, then each attachment by name", async () => {
    const { commands, controller, items, written } = await setup();

    controller.apply({
      id: items.text,
      text: "type &amp;copy; **now**",
      type: "editText",
    });
    controller.apply({
      attachments: [attachedFile(74)],
      id: items.text,
      type: "attach",
    });

    await commands.copyDetails(items.text);

    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html":
        "<p>type &amp;copy; <strong>now</strong></p><p>Before Friday</p><p>Attachments:</p><p>Quote 74.pdf</p>",
      "text/plain":
        "type &copy; now\n\nBefore Friday\nAttachments:\n- Quote 74.pdf",
    });
  });

  it("copies a selection exactly as it was copied, its HTML beside its text, until it is edited", async () => {
    const { commands, controller, written } = await setup();

    const id = added(
      controller.apply({
        context: null,
        html: "<b>snake_case</b> &amp; more",
        text: "**snake_case** &amp; more",
        type: "addText",
        via: "selection",
      })
    );

    await commands.copy(id);

    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<b>snake_case</b> &amp; more",
      "text/plain": "**snake_case** &amp; more",
    });
  });

  /** Selections as another app copied them: Copy gives them back unread, with no format left empty. */
  const CAPTURES: readonly {
    readonly text: string;
    readonly html: string | null;
  }[] = [
    { html: null, text: "__init__" },
    { html: null, text: "  return value\n" },
    { html: null, text: "def __init__(self):\n    self.x = 1\n" },
    { html: null, text: "[endpoint]: https://example.com" },
    { html: null, text: "https://example.com\n" },
    { html: "<b>__init__</b>", text: "__init__\n" },
  ];

  it.each(CAPTURES)(
    "copies the selection $text exactly as it was copied",
    async ({ html, text }) => {
      const { commands, controller, written } = await setup();

      const id = added(
        controller.apply({
          context: null,
          html,
          text,
          type: "addText",
          via: "selection",
        })
      );

      await commands.copy(id);

      await expect(formats(written[0]?.[0])).resolves.toStrictEqual(
        html === null
          ? { "text/plain": text }
          : { "text/html": html, "text/plain": text }
      );
    }
  );

  /** Words the open editor sends, one live update each, that end on the captured words again. */
  const BACK_TO_CAPTURED: readonly {
    readonly way: string;
    readonly sent: (captured: string) => readonly string[];
  }[] = [
    { sent: (captured) => [`${captured} it`, captured], way: "Escape" },
    {
      sent: (captured) => [`${captured} it`, `${captured} its`, captured],
      way: "Undo",
    },
  ];

  it.each(
    BACK_TO_CAPTURED.flatMap((back) =>
      [
        { html: null, text: "__init__" },
        { html: "<b>__init__</b>", text: "__init__\n" },
      ].map((capture) => ({ ...back, ...capture }))
    )
  )(
    "copies and drags out a selection with HTML $html as it was copied after $way puts its words back",
    async ({ html, sent, text }) => {
      const { commands, controller, written } = await setup();

      const id = added(
        controller.apply({
          context: null,
          html,
          text,
          type: "addText",
          via: "selection",
        })
      );

      for (const words of sent(text)) {
        controller.apply({ id, text: words, type: "editText" });
      }

      await commands.copy(id);
      const item = controller.item(id);

      expect({
        copied: await formats(written[0]?.[0]),
        dragged: item === undefined ? undefined : itemText(item),
      }).toStrictEqual({
        copied:
          html === null
            ? { "text/plain": text }
            : { "text/html": html, "text/plain": text },
        dragged: text,
      });
    }
  );

  it("copies a selection as it was copied once its edit that failed to save is discarded", async () => {
    const { commands, controller, disk, written } = await setup();

    const id = added(
      controller.apply({
        context: null,
        html: null,
        text: "__init__",
        type: "addText",
        via: "selection",
      })
    );

    await controller.flush();
    disk.full = true;
    controller.apply({ id, text: "__init__ it", type: "editText" });
    await controller.flush();
    controller.discard(id);
    disk.full = false;

    await commands.copy(id);

    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/plain": "__init__",
    });
  });

  it("copies and drags out a selection as the shelf shows it once its words are changed", async () => {
    const { commands, controller, written } = await setup();

    const id = added(
      controller.apply({
        context: null,
        html: "<b>__init__</b>",
        text: "__init__",
        type: "addText",
        via: "selection",
      })
    );

    controller.apply({ id, text: "__init__ it", type: "editText" });

    await commands.copy(id);
    const item = controller.item(id);

    expect({
      copied: await formats(written[0]?.[0]),
      dragged: item === undefined ? undefined : itemText(item),
    }).toStrictEqual({
      copied: {
        "text/html": "<p><strong>init</strong> it</p>",
        "text/plain": "init it",
      },
      dragged: "init it",
    });
  });

  it("copies a selection with empty HTML as plain text alone", async () => {
    const { commands, controller, written } = await setup();

    const id = added(
      controller.apply({
        context: null,
        html: "",
        text: "__init__",
        type: "addText",
        via: "selection",
      })
    );

    await commands.copy(id);

    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/plain": "__init__",
    });
  });

  it("copies a selection's words unread with its details, as a list and with its link", async () => {
    const { commands, controller, written } = await setup();

    const id = added(
      controller.apply({
        context: null,
        html: null,
        text: "__init__",
        type: "addText",
        via: "selection",
      })
    );

    controller.apply({ description: "Rename it", id, type: "setDescription" });

    await commands.copyDetails(id);
    await commands.copyList([id]);
    await commands.copyWithLink(id);

    const [details, list, withLink] = await Promise.all(
      written.map(async (contents) => await formats(contents[0]))
    );

    expect({ details, list, withLink }).toStrictEqual({
      details: { "text/plain": "__init__\n\nRename it" },
      list: {
        "text/html": "<ol><li>__init__<br>Rename it</li></ol>",
        "text/plain": "1. __init__\n   Rename it",
      },
      withLink: { "text/plain": "__init__\n\nRename it" },
    });
  });

  it("copies a selection edited in the shelf as the shelf shows it", async () => {
    const { commands, controller, written } = await setup();

    const id = added(
      controller.apply({
        context: null,
        html: null,
        text: "__init__",
        type: "addText",
        via: "selection",
      })
    );

    controller.apply({ id, text: "**init** runs", type: "editText" });

    await commands.copy(id);

    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/html": "<p><strong>init</strong> runs</p>",
      "text/plain": "init runs",
    });
  });

  it("copies and drags out a code capture edited in the shelf as the code block it shows, as typed in plain text", async () => {
    const { commands, controller, written } = await setup();

    const id = added(
      controller.apply({
        context: {
          app: "Code",
          appLink: null,
          code: {
            file: "/Users/anna/p/recall.py",
            line: null,
            root: "/Users/anna/p",
          },
          title: "recall.py — p",
          url: null,
        },
        html: "<span>def __init__</span>",
        text: "def __init__(self):",
        type: "addText",
        via: "selection",
      })
    );

    controller.apply({
      id,
      text: "def __init__(self):\n    return *a*",
      type: "editText",
    });

    await commands.copy(id);
    const item = controller.item(id);

    expect({
      copied: await formats(written[0]?.[0]),
      dragged: item === undefined ? undefined : itemText(item),
    }).toStrictEqual({
      copied: {
        "text/html":
          '<pre><code class="language-py">def __init__(self):\n    return *a*</code></pre>',
        "text/plain": "def __init__(self):\n    return *a*",
      },
      dragged: "def __init__(self):\n    return *a*",
    });
  });

  /** A selection of code, as macOS reads it (the file it came from) and as Windows does (the editor's title alone). */
  const CODE_SOURCES = [
    {
      context: {
        app: "Code",
        appLink: null,
        code: {
          file: "/Users/anna/inset-shelf/src/recall.ts",
          line: null,
          root: "/Users/anna/inset-shelf",
        },
        title: "recall.ts — inset-shelf",
        url: null,
      },
      platform: "macOS",
      source: "src/recall.ts · inset-shelf",
    },
    {
      context: {
        app: "Visual Studio Code",
        appLink: null,
        code: null,
        title: "recall.ts - inset-shelf - Visual Studio Code",
        url: null,
      },
      platform: "Windows",
      source: "recall.ts · inset-shelf",
    },
  ] as const;

  const CODE = "const total = sum(items);\n  return total;";

  it.each(
    CODE_SOURCES.flatMap((source) => [
      { ...source, captured: CODE, edited: "untouched" },
      { ...source, captured: "const total = 0;", edited: "edited" },
    ])
  )(
    "copies a code capture from $platform, $edited, as a code block of its language, and with details under its file and project",
    async ({ captured, context, source }) => {
      const { commands, controller, written } = await setup();

      const id = added(
        controller.apply({
          context,
          html: '<div style="color: #569cd6;"><span>const</span> total</div>',
          text: captured,
          type: "addText",
          via: "selection",
        })
      );

      controller.apply({ id, text: CODE, type: "editText" });

      await commands.copy(id);
      await commands.copyDetails(id);

      const [copy, details] = await Promise.all(
        written.map(async (contents) => await formats(contents[0]))
      );

      const block = `<pre><code class="language-ts">${CODE}</code></pre>`;

      expect({ copy, details }).toStrictEqual({
        copy: { "text/html": block, "text/plain": CODE },
        details: {
          "text/html": `<p>${source}</p>${block}`,
          "text/plain": `${source}\n\n\`\`\`ts\n${CODE}\n\`\`\``,
        },
      });
    }
  );

  it("fences code that holds a fence with one more backtick, and puts its details after the block", async () => {
    const { commands, controller, written } = await setup();
    const code = "const fence = `\n```\n`;";

    const id = added(
      controller.apply({
        context: CODE_SOURCES[0].context,
        html: null,
        text: code,
        type: "addText",
        via: "selection",
      })
    );

    controller.apply({
      description: "Why is it here?",
      id,
      type: "setDescription",
    });

    await commands.copyDetails(id);

    await expect(formats(written[0]?.[0])).resolves.toMatchObject({
      "text/plain": `src/recall.ts · inset-shelf\n\n\`\`\`\`ts\n${code}\n\`\`\`\`\n\nWhy is it here?`,
    });
  });

  it.each([
    {
      // "worker.v2 - copy.ts" in demo, or "worker.v2" in "copy.ts - demo": the title alone can't say.
      language: null,
      title: "worker.v2 - copy.ts - demo - Visual Studio Code",
    },
    // "worker.ts - copy.py" opened on its own, or "worker.ts" in copy.py.
    {
      language: null,
      title: "worker.ts - copy.py - Visual Studio Code",
    },
    // "worker.ts - copy.c++" in demo: an extension that names no tag still names another file.
    {
      language: null,
      title: "worker.ts - copy.c++ - demo - Visual Studio Code",
    },
    // A profile after the project leaves the file sure.
    {
      language: "ts",
      title: "recall.ts - inset-shelf - Work - Visual Studio Code",
    },
    {
      language: "ts",
      title: "recall.ts - inset-shelf - Visual Studio Code",
    },
  ])(
    "copies code under the Windows title $title as a block of the language its file surely has",
    async ({ language, title }) => {
      const { commands, controller, written } = await setup();

      const id = added(
        controller.apply({
          context: { ...CODE_SOURCES[1].context, title },
          html: null,
          text: CODE,
          type: "addText",
          via: "selection",
        })
      );

      await commands.copy(id);
      await commands.copyDetails(id);

      const [copy, details] = await Promise.all(
        written.map(async (contents) => await formats(contents[0]))
      );

      const tag = language ?? "";

      expect({
        block: copy?.["text/html"],
        fence: details?.["text/plain"]?.includes(
          `\n\`\`\`${tag}\n${CODE}\n\`\`\``
        ),
      }).toStrictEqual({
        block:
          language === null
            ? `<pre><code>${CODE}</code></pre>`
            : `<pre><code class="language-${language}">${CODE}</code></pre>`,
        fence: true,
      });
    }
  );

  it("copies a Markdown file's selection as prose: its words and HTML as they were copied, and no fence with details", async () => {
    const { commands, controller, written } = await setup();

    const id = added(
      controller.apply({
        context: {
          ...CODE_SOURCES[0].context,
          code: {
            file: "/Users/anna/inset-shelf/README.md",
            line: null,
            root: "/Users/anna/inset-shelf",
          },
          title: "README.md — inset-shelf",
        },
        html: "<span>Run <b>pnpm dev</b></span>",
        text: "Run **pnpm dev**",
        type: "addText",
        via: "selection",
      })
    );

    await commands.copy(id);
    await commands.copyDetails(id);

    const [copy, details] = await Promise.all(
      written.map(async (contents) => await formats(contents[0]))
    );

    expect({ copy, details }).toStrictEqual({
      copy: {
        "text/html": "<span>Run <b>pnpm dev</b></span>",
        "text/plain": "Run **pnpm dev**",
      },
      details: { "text/plain": "Run **pnpm dev**\n\nFrom: Code · README.md" },
    });
  });

  it.each([
    {
      context: {
        ...CODE_SOURCES[0].context,
        code: {
          file: "/Users/anna/inset-shelf/docs/guide.rst",
          line: null,
          root: "/Users/anna/inset-shelf",
        },
        title: "guide.rst — inset-shelf",
      },
      file: "a reStructuredText file on macOS",
    },
    {
      context: {
        ...CODE_SOURCES[0].context,
        code: {
          file: "/Users/anna/inset-shelf/docs/guide.adoc",
          line: null,
          root: "/Users/anna/inset-shelf",
        },
        title: "guide.adoc — inset-shelf",
      },
      file: "an AsciiDoc file on macOS",
    },
    ...[
      "README.v2 - draft.md - inset-shelf",
      "v1.2 - Notes.md - inset-shelf",
      "v1.2 - Notes.md",
    ].map((title) => ({
      context: {
        ...CODE_SOURCES[1].context,
        title: `${title} - Visual Studio Code`,
      },
      file: `"${title}" on Windows`,
    })),
  ])(
    "copies an untouched selection from $file as prose, with the HTML it was copied with",
    async ({ context }) => {
      const { commands, controller, written } = await setup();

      const id = added(
        controller.apply({
          context,
          html: "<strong>Build notes</strong>",
          text: "Build notes",
          type: "addText",
          via: "selection",
        })
      );

      await commands.copy(id);

      await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
        "text/html": "<strong>Build notes</strong>",
        "text/plain": "Build notes",
      });
    }
  );

  it("copies a code capture with a web page with details under its file in the project, and the page after the block", async () => {
    const { commands, controller, written } = await setup();

    const id = added(
      controller.apply({
        context: {
          ...CODE_SOURCES[0].context,
          url: "https://example.com/docs",
        },
        html: null,
        text: CODE,
        type: "addText",
        via: "selection",
      })
    );

    await commands.copyDetails(id);

    const details = await formats(written[0]?.[0]);
    const block = `src/recall.ts · inset-shelf\n\n\`\`\`ts\n${CODE}\n\`\`\``;

    expect({
      html: details["text/html"]?.startsWith(
        "<p>src/recall.ts · inset-shelf</p><pre>"
      ),
      text: details["text/plain"]?.startsWith(block),
      urlAfterBlock: [details["text/html"], details["text/plain"]].map(
        (format) =>
          (format?.indexOf("https://example.com/docs") ?? -1) >
          (format?.indexOf(CODE) ?? 0)
      ),
    }).toStrictEqual({ html: true, text: true, urlAfterBlock: [true, true] });
  });

  it("copies a note the shelf shows as nothing as it was typed, with no empty format", async () => {
    const { commands, controller, items, written } = await setup();

    controller.apply({
      id: items.text,
      text: "[endpoint]: https://example.com",
      type: "editText",
    });

    await commands.copy(items.text);

    await expect(formats(written[0]?.[0])).resolves.toStrictEqual({
      "text/plain": "[endpoint]: https://example.com",
    });
  });

  it("says when the item has gone and copies nothing", async () => {
    const { commands, controller, items, written } = await setup();

    controller.apply({ id: items.text, type: "remove" });

    await expect(commands.copy(items.text)).resolves.toStrictEqual({
      message: "This item no longer exists.",
      ok: false,
    });
    expect(written).toStrictEqual([]);
  });
});

describe(createCopyGate, () => {
  it("puts back the clipboard a selection copy replaced, or empties it, without waiting for a save", async () => {
    const written: ClipboardContents[][] = [];
    let cleared = 0;
    let waited = 0;

    const gate = createCopyGate<ClipboardContents>({
      clipboard: {
        clear: () => {
          cleared += 1;
        },
        write: async (items) => {
          written.push(items);
          await Promise.resolve();
        },
      },
      copyState: () => ({ kind: "pending" }),
      discards: () => 0,
      onWrite: () => {},
      persisted: async () => {
        waited += 1;
        await Promise.resolve();

        return { message: "disk full", ok: false };
      },
      readOnly: false,
      snapshot: () => ({
        doc: emptyShelf(SectionIdSchema.parse(uuid(1))),
        rev: 1,
      }),
      toItem: (data) => data,
    });

    const saved = { "text/plain": new Blob(["before"]) };

    await expect(
      gate.selectionTurn(async (clipboard) => {
        clipboard.clear();

        return [await clipboard.restore([saved]), await clipboard.restore([])];
      })
    ).resolves.toStrictEqual([true, true]);
    expect(written).toStrictEqual([[saved]]);
    expect(cleared).toBe(2);
    expect(waited).toBe(0);
  });

  it("empties the clipboard for a snapshot of an empty one, which Electron reads as an item with no formats", async () => {
    const written: ClipboardContents[][] = [];
    let cleared = 0;

    const gate = createCopyGate<ClipboardContents>({
      clipboard: {
        clear: () => {
          cleared += 1;
        },
        write: async (items) => {
          written.push(items);
          await Promise.resolve();
        },
      },
      copyState: () => ({ kind: "saved" }),
      discards: () => 0,
      onWrite: () => {},
      persisted: async () => await Promise.resolve({ ok: true }),
      readOnly: false,
      snapshot: () => ({
        doc: emptyShelf(SectionIdSchema.parse(uuid(1))),
        rev: 1,
      }),
      // As Electron's ClipboardItem: "at least one MIME type is required".
      toItem: (data) => {
        if (Object.keys(data).length === 0) {
          throw new TypeError("at least one MIME type is required");
        }

        return data;
      },
    });

    await expect(
      gate.selectionTurn(async (clipboard) => {
        clipboard.clear();

        return [await clipboard.restore([{}])];
      })
    ).resolves.toStrictEqual([true]);
    expect(written).toStrictEqual([]);
    expect(cleared).toBe(2);
  });
});

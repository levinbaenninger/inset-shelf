import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";

import type { CopyResult, QuitPrompt } from "@shared/contracts";
import { parseSceneFile } from "@shared/drawing-scene";
import type { StrokeMark } from "@shared/drawing-scene";
import { ENTRY_KIND, firstPicture } from "@shared/entry";
import { addAttached, pictureAttachment } from "@shared/fixtures/entries";
import {
  ATTACHMENTS_MAX,
  AttachmentIdSchema,
  ItemIdSchema,
  SectionIdSchema,
} from "@shared/shelf";
import type { ItemId, ShelfImage, ShelfItem } from "@shared/shelf";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { createDrawingSaves } from "./drawing-save";
import type { DrawingSaveDeps } from "./drawing-save";
import { createQuitHold, drawingMarks } from "./quit-hold";
import { createShelfController } from "./shelf-controller";
import { nodeStoreFs, openShelfStore } from "./shelf-store";
import type { StoreFs } from "./shelf-store";

const uuid = (n: number) =>
  `5b7e2c1d-8f3a-4d6b-9e0c-2a4f6d8b1c${String(n).padStart(2, "0")}`;

const SECTION = SectionIdSchema.parse(uuid(1));

const PNG = new Uint8Array([137, 80, 78, 71]);

/** What the saves need only for attachments: new ids from uuid(80) up, and every notice they give. */
const attaching = (notices: string[] = []) => {
  let next = 80;

  return {
    newAttachmentId: () => AttachmentIdSchema.parse(uuid((next += 1))),
    notify: (message: string) => {
      notices.push(message);
    },
    now: () => new Date("2026-11-21T10:00:00.000Z"),
  };
};

const fullDisk = (): Error =>
  Object.assign(new Error("no space left"), { code: "ENOSPC" });

/**
 * Main's drawing saves on the real controller, store (in a temporary
 * folder) and quit hold. The disk can hold the next shelf.json write back
 * or fill up; the drawing window and its page are stand-ins that save as
 * the page does when a held quit's Retry asks.
 */
/** `blocked`: shelf.json can't be read at launch, so nothing is saved this session. */
const setup = async (dir: string, blocked = false) => {
  const disk = { attachmentsFull: false, full: false };
  let hold: Promise<unknown> | null = null;
  const writeStarted = new EventTarget();

  const fs: StoreFs = {
    ...nodeStoreFs,
    readFile: async (file) => {
      if (blocked && file.endsWith("shelf.json")) {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      }

      return await nodeStoreFs.readFile(file);
    },
    writeAtomic: async (file, data) => {
      if (disk.attachmentsFull) {
        throw fullDisk();
      }

      await nodeStoreFs.writeAtomic(file, data);
    },
    writeTemp: async (file, data) => {
      if (file.endsWith("shelf.json")) {
        const held = hold;

        hold = null;
        writeStarted.dispatchEvent(new Event("start"));
        await held;

        if (disk.full) {
          throw fullDisk();
        }
      }

      return await nodeStoreFs.writeTemp(file, data);
    },
  };

  const options = {
    newSectionId: () => SECTION,
    now: () => new Date("2026-11-06T10:00:00.000Z"),
  };

  const store = await openShelfStore(dir, { ...options, fs });
  let nextId = 10;

  const controller = createShelfController({
    deleteAttachment: store.deleteAttachment,
    env: {
      newItemId: () => ItemIdSchema.parse(uuid((nextId += 1))),
      newSectionId: () => SectionIdSchema.parse(uuid((nextId += 1))),
      now: options.now,
    },
    initial: store.initial,
    restore: store.restorePrevious,
    save: store.save,
    setTimer: () => () => {},
    status: {
      floatOnTop: true,
      heldInPlace: false,
      keys: "granted",
      problem: null,
      quitPrompt: null,
      readOnly: store.readOnly,
      saveError: null,
      selectionCapture: true,
    },
  });

  /** The drawing window: open with marks the page reports as unsaved. */
  const window = { dirty: true, visible: true };
  const settledSave = new EventTarget();
  const pageSaves: Promise<unknown>[] = [];

  const saves = createDrawingSaves({
    added: () => {},
    focus: () => {},
    shotSaved: () => {},
    shotClosed: () => {},
    clearStaging: () => {},
    close: () => {
      window.visible = false;
      window.dirty = false;
      settledSave.dispatchEvent(new Event("settled"));
    },
    controller,
    copies: {
      copy: async () => await Promise.resolve({ ok: true }),
      copyOwnPicture: async () => await Promise.resolve({ ok: true }),
      copyPicture: async () => await Promise.resolve({ ok: true }),
    },
    ...attaching(),
    decode: (png) => ({ heightPx: 3, png, widthPx: 4 }),
    ended: () => {
      settledSave.dispatchEvent(new Event("settled"));
    },
    readFile: async () => await Promise.resolve(null),
    show: () => {},
    checkedOff: () => {},
    store,
  });

  saves.open({ kind: "new" });

  const shown: QuitPrompt[] = [];
  let prompt: QuitPrompt | null = null;
  const finished: string[] = [];

  const quitHold = createQuitHold({
    ask: async () => await Promise.resolve("cancel"),
    flush: controller.flush,
    pageDrafts: () => 0,
    prompt: (next) => {
      prompt = next;

      if (next !== null) {
        shown.push(next);
      }
    },
    quitting: () => {},
    // As main does: the page saves its marks, as its Save button would, and the hold waits for that save to end.
    saveDrawing: async (stop) => {
      const ended = window.dirty
        ? once(settledSave, "settled")
        : Promise.resolve();

      saves.forQuit(stop);
      pageSaves.push(
        saves.save({
          copy: false,
          forQuit: true,
          marks: [],
          pins: [],
          png: PNG,
        })
      );
      await ended;
    },
    settlePage: async () => await Promise.resolve(true),
    setTimer: () => () => {},
    state: () => {
      const marks = saves.state();

      return {
        drawing: drawingMarks(window.dirty, marks.onShelf),
        drawingError: marks.error,
        readOnly: store.readOnly,
        saveError: controller.view().status.saveError,
        unsaved: controller.unsaved(),
      };
    },
  });

  return {
    /** The shelf as the next launch opens it, and its pictures. */
    reopened: async () => {
      const again = await openShelfStore(dir, { ...options, fs: nodeStoreFs });
      const files = await readdir(path.join(dir, "attachments"));

      return { files, items: again.initial.items };
    },
    controller,
    disk,
    finished,
    /** The next shelf.json write waits until the returned function runs; `started` resolves once it is on its way. */
    holdNextWrite: () => {
      const gate = new EventTarget();

      hold = once(gate, "release");

      return {
        release: (): void => {
          gate.dispatchEvent(new Event("release"));
        },
        started: once(writeStarted, "start"),
      };
    },
    pageSaves,
    prompt: () => prompt,
    quit: async () => {
      quitHold.request(() => {
        finished.push("quit");
      });
      await vi.waitFor(() => {
        expect(prompt !== null || finished.length > 0).toBeTruthy();
      });
    },
    quitHold,
    saves,
    store,
    window,
  };
};

/** Saves that read the pictures and marks from the disk, as main's do. */
const savesReading = (
  app: Awaited<ReturnType<typeof setup>>,
  shelf: Partial<
    Pick<
      DrawingSaveDeps,
      "checkedOff" | "close" | "copies" | "focus" | "shotClosed" | "shotSaved"
    >
  > = {}
) =>
  createDrawingSaves({
    added: () => {},
    focus: () => {},
    shotSaved: () => {},
    shotClosed: () => {},
    clearStaging: () => {},
    close: () => {},
    controller: app.controller,
    copies: {
      copy: async () => await Promise.resolve({ ok: true }),
      copyOwnPicture: async () => await Promise.resolve({ ok: true }),
      copyPicture: async () => await Promise.resolve({ ok: true }),
    },
    ...attaching(),
    decode: (png) => ({ heightPx: 3, png, widthPx: 4 }),
    ended: () => {},
    readFile: async (at) => {
      try {
        return new Uint8Array(await readFile(at));
      } catch {
        return null;
      }
    },
    show: () => {},
    checkedOff: () => {},
    store: app.store,
    ...shelf,
  });

const HELLO: readonly StrokeMark[] = [
  {
    at: { x: 1, y: 1 },
    color: "red",
    kind: "text",
    size: 10,
    text: "Hello",
  },
  {
    color: "red",
    from: { x: 0, y: 0 },
    kind: "rect",
    to: { x: 3, y: 2 },
    width: 1,
  },
];

const REDRAWN = new Uint8Array([137, 80, 78, 71, 2]);

/** Annotate on an item's own picture, opened from its row. */
const never = (): never => {
  throw new Error("missing");
};

/** The picture an entry that came as a picture holds. */
const pictureOf = (item: ShelfItem) => firstPicture(item) ?? never();

/** Annotate on an entry's own picture, from its row. */
const onRow = (item: ShelfItem) =>
  ({
    attachmentId: pictureOf(item).id,
    id: item.id,
    kind: "attachment",
    row: true,
  }) as const;

/** The operation that adds a picture as an entry of its own, as a capture does. */
const addPicture = (image: ShelfImage, via: "area" | "screenshot") =>
  addAttached(
    [
      pictureAttachment({
        id: AttachmentIdSchema.parse(uuid(98)),
        image,
        name: ENTRY_KIND[via],
      }),
    ],
    via
  );

/** The marks a scene file on the disk holds. */
const keptMarks = async (
  app: Awaited<ReturnType<typeof setup>>,
  file: string
) =>
  parseSceneFile(
    new Uint8Array(await readFile(app.store.attachmentPath(file) ?? ""))
  );

/** The entry's picture after a relaunch, the files left beside it, and what Annotate opens it on. */
const relaunched = async (app: Awaited<ReturnType<typeof setup>>) => {
  const { files, items } = await app.reopened();
  const entry = items[0] ?? never();
  const item = pictureOf(entry);

  return {
    entry,
    files: [...files].toSorted(),
    item,
    kept:
      item.scene === undefined ? null : await keptMarks(app, item.scene.file),
    opening: await savesReading(app).opening(item),
  };
};

const sorted = (...files: readonly string[]): string[] => files.toSorted();

/** An image on the shelf, open in Annotate, its picture read from the disk as main reads it. */
const annotating = async (app: Awaited<ReturnType<typeof setup>>) => {
  const original = new Uint8Array([1, 2, 3]);
  const file = await app.store.writeAttachment(original);

  const id = app.controller.apply(
    addPicture({ file, heightPx: 3, pixelsPerDip: 1, widthPx: 4 }, "area")
  );

  if (id === null) {
    throw new Error("not added");
  }

  await app.controller.flush();

  const saves = savesReading(app);

  /** Annotate on the item as the shelf has it now; what it opened on. */
  const reopen = async () => {
    const item = app.controller.item(id);

    if (item === undefined) {
      throw new Error("no image");
    }

    const opening = await saves.opening(pictureOf(item));

    saves.open(onRow(item), opening);

    return opening;
  };

  await reopen();

  /** The image as the next launch opens it: its picture's bytes and its pins. */
  const reopened = async () => {
    const { files, items } = await app.reopened();
    const image = pictureOf(items[0] ?? never());
    const at = app.store.attachmentPath(image.image.file) ?? "";

    return {
      files: files.length,
      picture: [...(await readFile(at))],
      pins: image.pins,
    };
  };

  return {
    image: { file, heightPx: 3, pixelsPerDip: 1, widthPx: 4 },
    original: [...original],
    reopen,
    reopened,
    saves,
  };
};

/**
 * The screenshot card's item, and what the shelf hears as its Annotate
 * closes: the window's hide follows every close, as in main.
 */
const cardShot = async (app: Awaited<ReturnType<typeof setup>>) => {
  const file = await app.store.writeAttachment(new Uint8Array([1, 2, 3]));

  const id = app.controller.apply(
    addPicture({ file, heightPx: 3, pixelsPerDip: 1, widthPx: 4 }, "screenshot")
  );

  if (id === null) {
    throw new Error("not added");
  }

  await app.controller.flush();

  const shown: string[] = [];
  // The window's hide, as main hears of it: after Save, Cancel or its close button alike.
  const window = { hidden: (): void => {} };

  const saves = savesReading(app, {
    close: () => {
      window.hidden();
    },
    focus: () => {
      shown.push("brought into view");
    },
    shotClosed: () => {
      shown.push("announced as closed");
    },
    shotSaved: () => {
      shown.push("announced as saved");
    },
  });

  window.hidden = saves.hidden;

  /** Annotate opens the image, from the card or not. */
  const annotate = async (screenshot: boolean) => {
    const item = app.controller.item(id);

    if (item === undefined) {
      throw new Error("no image");
    }

    saves.open(
      screenshot ? { ...onRow(item), screenshot } : onRow(item),
      await saves.opening(pictureOf(item))
    );
  };

  /** Save, or Retry in a held quit (`forQuit`), puts the marks on it and closes the window; the shelf is on the disk once it returns. */
  const save = async (forQuit = false) => {
    if (forQuit) {
      saves.forQuit(new AbortController().signal);
    }

    await saves.save({
      copy: false,
      forQuit,
      marks: HELLO,
      pins: [],
      png: PNG,
    });
    await app.controller.flush();
  };

  return { annotate, id, save, saves, shown };
};

describe(createDrawingSaves, () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "drawing-save-"));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  it("keeps the drawing open with its marks when Cancel comes while shelf.json is still being written", async () => {
    const app = await setup(dir);

    await app.quit();
    const write = app.holdNextWrite();

    app.quitHold.answer("retry");
    await write.started;
    app.quitHold.answer("cancel");
    const cancelled = { ...app.window };

    write.release();
    await Promise.all(app.pageSaves);
    await app.controller.flush();

    // The disk holds the drawing now, so quitting again loses nothing.
    await app.quit();
    const { items } = await app.reopened();

    expect({
      afterWrite: { ...app.window },
      cancelled,
      finished: app.finished,
      items: items.map((item) => item.via),
    }).toStrictEqual({
      afterWrite: { dirty: true, visible: true },
      cancelled: { dirty: true, visible: true },
      finished: ["quit"],
      items: ["drawing"],
    });
  });

  it("tells the close confirm what the shelf holds of a new drawing: nothing, the drawing as it is once a held quit saved it, then an earlier version (Opus and Sol round 8)", async () => {
    const app = await setup(dir);
    const before = app.saves.kept();

    await app.quit();
    const write = app.holdNextWrite();

    app.quitHold.answer("retry");
    await write.started;
    app.quitHold.answer("cancel");
    write.release();
    await Promise.all(app.pageSaves);
    await app.controller.flush();
    const saved = app.saves.kept();

    app.saves.changed();
    const changed = app.saves.kept();

    const [made] = app.controller.view().doc.items;

    if (made === undefined) {
      throw new Error("the drawing is not on the shelf");
    }

    app.controller.apply({ id: made.id, type: "remove" });

    expect({
      before,
      changed,
      removed: app.saves.kept(),
      saved,
    }).toStrictEqual({
      before: "none",
      changed: "earlier",
      removed: "none",
      saved: "asIs",
    });
    await app.controller.flush();
  });

  it("stays open and unsaved until shelf.json holds the drawing, and puts it on the shelf once however often Retry runs", async () => {
    const app = await setup(dir);

    await app.quit();
    app.disk.full = true;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.prompt()?.state).toBe("stillFailing");
    });

    const failed = {
      items: app.controller.view().doc.items.length,
      prompt: app.prompt(),
      window: { ...app.window },
    };

    app.disk.full = false;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.finished).toStrictEqual(["quit"]);
    });
    await Promise.all(app.pageSaves);
    const { files, items } = await app.reopened();

    expect({
      failed,
      files: files.length,
      items: items.length,
      window: app.window,
    }).toStrictEqual({
      failed: {
        items: 1,
        prompt: {
          count: 1,
          message: "The disk is full.",
          state: "stillFailing",
        },
        window: { dirty: true, visible: true },
      },
      files: 1,
      items: 1,
      window: { dirty: false, visible: false },
    });
  });

  it("says why the drawing's own save failed in the held quit prompt", async () => {
    const app = await setup(dir);

    await app.quit();
    const asking = app.prompt();

    app.disk.attachmentsFull = true;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.prompt()?.state).toBe("stillFailing");
    });

    expect({ asking, retried: app.prompt(), window: app.window }).toStrictEqual(
      {
        asking: {
          count: 1,
          message: "Your drawing isn’t on the shelf yet.",
          state: "asking",
        },
        retried: {
          count: 1,
          message: "The disk is full. Your drawing isn’t on the shelf yet.",
          state: "stillFailing",
        },
        window: { dirty: true, visible: true },
      }
    );
  });

  it("counts the drawing again once its marks change after a held quit put them on the shelf", async () => {
    const app = await setup(dir);

    await app.quit();
    app.disk.full = true;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.prompt()?.state).toBe("stillFailing");
    });
    app.quitHold.answer("cancel");
    const { onShelf } = app.saves.state();

    app.saves.changed();
    await app.quit();

    expect({ onShelf, prompt: app.prompt() }).toStrictEqual({
      onShelf: true,
      prompt: {
        count: 2,
        message: "The disk is full. Your drawing isn’t on the shelf yet.",
        state: "asking",
      },
    });
  });

  it("counts the drawing again once the item a held quit put it on is deleted from the shelf", async () => {
    const app = await setup(dir);

    await app.quit();
    app.disk.full = true;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.prompt()?.state).toBe("stillFailing");
    });
    app.quitHold.answer("cancel");

    const [made] = app.controller.view().doc.items;

    if (made === undefined) {
      throw new Error("the drawing is not on the shelf");
    }

    app.controller.apply({ id: made.id, type: "remove" });
    await app.quit();

    expect({
      finished: app.finished,
      prompt: app.prompt(),
      window: app.window,
    }).toStrictEqual({
      finished: [],
      prompt: {
        count: 1,
        message: "The disk is full. Your drawing isn’t on the shelf yet.",
        state: "asking",
      },
      window: { dirty: true, visible: true },
    });
  });

  it("holds the quit after Retry in a session that saves nothing, with the drawing still open", async () => {
    const app = await setup(dir, true);

    await app.quit();
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.prompt()?.state).toBe("stillFailing");
    });

    expect({
      finished: app.finished,
      prompt: app.prompt(),
      window: app.window,
    }).toStrictEqual({
      finished: [],
      prompt: {
        count: 1,
        message:
          "Nothing is saved this session, so the shelf file that could not be opened stays as it was. Your drawing isn’t on the shelf yet.",
        state: "stillFailing",
      },
      window: { dirty: true, visible: true },
    });
  });

  it("saves the picture the window shows once Undo takes out a stroke a held quit's save drew in (red-team round 8)", async () => {
    const app = await setup(dir);
    const image = await annotating(app);

    image.saves.forQuit(new AbortController().signal);
    app.disk.full = true;

    const stroked = await image.saves.save({
      copy: false,
      forQuit: true,
      marks: [],
      pins: [],
      png: PNG,
    });

    // Cancel keeps the window open; Undo takes the stroke out and a pin goes on, so the page sends only pins.
    image.saves.changed();
    app.disk.full = false;
    image.saves.forQuit(new AbortController().signal);

    const pinned = await image.saves.save({
      copy: false,
      forQuit: true,
      marks: [],
      pins: [{ x: 1, y: 2 }],
      png: null,
    });

    const saved = await image.reopened();

    expect({ pinned, saved, stroked }).toStrictEqual({
      pinned: { ok: true },
      saved: { files: 1, picture: image.original, pins: [{ x: 1, y: 2 }] },
      stroked: { message: "The disk is full.", ok: false },
    });
  });

  it("writes no new picture when only the pins of an image change", async () => {
    const app = await setup(dir);
    const image = await annotating(app);

    image.saves.forQuit(new AbortController().signal);

    const pinned = await image.saves.save({
      copy: false,
      forQuit: true,
      marks: [],
      pins: [{ x: 1, y: 2 }],
      png: null,
    });

    expect({ pinned, saved: await image.reopened() }).toStrictEqual({
      pinned: { ok: true },
      saved: { files: 1, picture: image.original, pins: [{ x: 1, y: 2 }] },
    });
  });

  it("annotates the picture the window opened on, however often a held quit saves it", async () => {
    const app = await setup(dir);
    const original = new Uint8Array([1, 2, 3]);

    const other = await openShelfStore(dir, {
      fs: nodeStoreFs,
      newSectionId: () => SECTION,
      now: () => new Date(),
    });

    const file = await other.writeAttachment(original);

    const id = app.controller.apply(
      addPicture({ file, heightPx: 3, pixelsPerDip: 1, widthPx: 4 }, "area")
    );

    if (id === null) {
      throw new Error("not added");
    }

    await app.controller.flush();
    const reads: string[] = [];

    const saves = createDrawingSaves({
      added: () => {},
      focus: () => {},
      shotSaved: () => {},
      shotClosed: () => {},
      clearStaging: () => {},
      close: () => {},
      controller: app.controller,
      copies: {
        copy: async () => await Promise.resolve({ ok: true }),
        copyOwnPicture: async () => await Promise.resolve({ ok: true }),
        copyPicture: async () => await Promise.resolve({ ok: true }),
      },
      ...attaching(),
      decode: (png) => ({ heightPx: 3, png, widthPx: 4 }),
      ended: () => {},
      readFile: async (at) => {
        reads.push(path.basename(at));

        return await Promise.resolve(original);
      },
      show: () => {},
      checkedOff: () => {},
      store: {
        attachmentPath: (name) => path.join(dir, "attachments", name),
        deleteAttachment: async () => {},
        writeAttachment: async () => await Promise.resolve(`${uuid(99)}.png`),
      },
    });

    const item = app.controller.item(id);

    if (item === undefined) {
      throw new Error("no image");
    }

    saves.open(onRow(item), await saves.opening(pictureOf(item)));
    saves.forQuit(new AbortController().signal);
    app.disk.full = true;
    await saves.save({
      copy: false,
      forQuit: true,
      marks: [],
      pins: [],
      png: PNG,
    });
    const image = await saves.image();
    await setImmediate();

    expect({ image, reads }).toStrictEqual({ image: original, reads: [file] });
  });

  it("leaves the shelf to main's notice once the screenshot card's Annotate closes, saved or not, telling main which, and brings any other annotated image into view", async () => {
    const { annotate, save, saves, shown } = await cardShot(await setup(dir));

    await annotate(true);
    await save();
    // Cancel.
    await annotate(true);
    saves.hidden();
    await annotate(false);
    await save();
    saves.hidden();

    expect(shown).toStrictEqual([
      "announced as saved",
      "announced as closed",
      "brought into view",
    ]);
  });

  it("announces the screenshot card's item once when Retry in a held quit saves its marks", async () => {
    const { annotate, save, shown } = await cardShot(await setup(dir));

    await annotate(true);
    await save(true);

    expect(shown).toStrictEqual(["announced as saved"]);
  });

  it("announces the screenshot card's item when another drawing takes its clean window", async () => {
    const { annotate, id, saves, shown } = await cardShot(await setup(dir));

    await annotate(true);
    // New Drawing in the item's details opens in the same window, which never hides.
    saves.open({ id, kind: "newAttachment" });
    saves.hidden();

    expect(shown).toStrictEqual(["announced as closed"]);
  });

  describe("the marks kept beside the picture (feedback round 13)", () => {
    it("opens an image saved before marks were kept as it shows, with nothing to edit", async () => {
      const app = await setup(dir);
      const image = await annotating(app);

      await expect(image.reopen()).resolves.toStrictEqual({
        bytes: new Uint8Array(image.original),
        marks: [],
        picture: image.image,
      });
    });

    it("keeps the marks beside the picture they were drawn into, and after a relaunch opens them again on the bare picture", async () => {
      const app = await setup(dir);
      const image = await annotating(app);

      const saved = await image.saves.save({
        copy: false,
        forQuit: false,
        marks: HELLO,
        pins: [{ x: 1, y: 2 }],
        png: PNG,
      });

      await app.controller.flush();

      const after = await relaunched(app);
      const scene = after.item.scene?.file ?? "";

      expect({
        drawnInto: after.item.image.file === image.image.file,
        files: after.files,
        kept: after.kept,
        opening: after.opening,
        pins: after.item.pins,
        saved,
        scene: after.item.scene,
      }).toStrictEqual({
        drawnInto: false,
        files: sorted(image.image.file, after.item.image.file, scene),
        kept: HELLO,
        opening: {
          bytes: new Uint8Array(image.original),
          marks: HELLO,
          picture: image.image,
        },
        pins: [{ x: 1, y: 2 }],
        saved: { ok: true },
        scene: { base: image.image, file: scene },
      });
      expect(scene).toMatch(/\.json$/u);
    });

    it("edits a saved text opened again: drawn into the bare picture once, and the old picture and marks go", async () => {
      const app = await setup(dir);
      const image = await annotating(app);

      await image.saves.save({
        copy: false,
        forQuit: false,
        marks: HELLO,
        pins: [],
        png: PNG,
      });
      await app.controller.flush();

      const first = await relaunched(app);
      const opening = await image.reopen();
      const under = await image.saves.image();
      const [text, box] = opening.marks;

      if (text?.kind !== "text" || box === undefined) {
        throw new Error("the text did not open again");
      }

      const edited = [{ ...text, text: "Hello world" }, box];

      await image.saves.save({
        copy: false,
        forQuit: false,
        marks: edited,
        pins: [],
        png: REDRAWN,
      });
      await app.controller.flush();

      const second = await relaunched(app);

      const picture = await readFile(
        app.store.attachmentPath(second.item.image.file) ?? ""
      );

      expect({
        files: second.files,
        kept: second.kept,
        picture: [...picture],
        scene: second.item.scene?.base,
        under,
      }).toStrictEqual({
        files: sorted(
          image.image.file,
          second.item.image.file,
          second.item.scene?.file ?? ""
        ),
        kept: edited,
        picture: [...REDRAWN],
        scene: image.image,
        under: new Uint8Array(image.original),
      });
      expect(second.files).not.toContain(first.item.image.file);
      expect(second.files).not.toContain(first.item.scene?.file);
    });

    it("takes every mark out of a saved image: the item goes back to its bare picture, and its old picture and marks go", async () => {
      const app = await setup(dir);
      const image = await annotating(app);

      await image.saves.save({
        copy: false,
        forQuit: false,
        marks: HELLO,
        pins: [],
        png: PNG,
      });
      await app.controller.flush();
      await image.reopen();
      await image.saves.save({
        copy: false,
        forQuit: false,
        marks: [],
        pins: [{ x: 1, y: 1 }],
        png: null,
      });
      await app.controller.flush();

      const after = await relaunched(app);

      expect({
        files: after.files,
        image: after.item.image,
        pins: after.item.pins,
        scene: after.item.scene,
      }).toStrictEqual({
        files: [image.image.file],
        image: image.image,
        pins: [{ x: 1, y: 1 }],
        scene: undefined,
      });
    });

    it("opens the item as it shows when its marks can't be read", async () => {
      const app = await setup(dir);
      const image = await annotating(app);

      await image.saves.save({
        copy: false,
        forQuit: false,
        marks: HELLO,
        pins: [],
        png: PNG,
      });
      await app.controller.flush();

      const { item } = await relaunched(app);

      await writeFile(
        app.store.attachmentPath(item.scene?.file ?? "") ?? "",
        "{ not marks"
      );

      await expect(savesReading(app).opening(item)).resolves.toStrictEqual({
        bytes: PNG,
        marks: [],
        picture: item.image,
      });
    });

    it("keeps a new drawing's marks with no picture under them, opens it blank again, and saves it onto the same item", async () => {
      const app = await setup(dir);
      const saves = savesReading(app);

      saves.open({ kind: "new" });
      await saves.save({
        copy: false,
        forQuit: false,
        marks: HELLO,
        pins: [],
        png: PNG,
      });
      await app.controller.flush();

      const first = await relaunched(app);

      saves.open(onRow(first.entry), first.opening);
      await saves.save({
        copy: false,
        forQuit: false,
        marks: HELLO.slice(0, 1),
        pins: [],
        png: REDRAWN,
      });
      await app.controller.flush();

      const { items } = await app.reopened();

      expect({
        items: items.map((each) => each.id),
        opening: first.opening,
        scene: first.item.scene?.base,
        second: await relaunched(app).then(({ kept }) => kept),
      }).toStrictEqual({
        items: [first.entry.id],
        opening: { bytes: null, marks: HELLO, picture: null },
        scene: null,
        second: HELLO.slice(0, 1),
      });
    });
  });
});

/** A note on the shelf, saved, holding `held` attached pictures of its own, and saves for it that read from the disk. */
const noteWith = async (app: Awaited<ReturnType<typeof setup>>, held = 1) => {
  const original = new Uint8Array([1, 2, 3]);
  const notices: string[] = [];
  const id = app.controller.apply({ text: "Quote", type: "compose" });

  if (id === null) {
    throw new Error("not added");
  }

  const pictures = await Promise.all(
    Array.from({ length: held }, async (_, at) => ({
      addedAt: "2026-11-20T10:00:00.000Z",
      id: AttachmentIdSchema.parse(uuid(60 + at)),
      image: {
        file: await app.store.writeAttachment(original),
        heightPx: 3,
        pixelsPerDip: 1,
        widthPx: 4,
      },
      kind: "image" as const,
      name: `Screenshot ${at}`,
      pins: [],
    }))
  );

  app.controller.apply({ attachments: pictures, id, type: "attach" });
  await app.controller.flush();

  const focused: string[] = [];

  const saves = createDrawingSaves({
    added: () => {},
    clearStaging: () => {},
    close: () => {},
    focus: (shown) => {
      focused.push(shown);
    },
    shotSaved: () => {},
    shotClosed: () => {},
    controller: app.controller,
    copies: {
      copy: async () => await Promise.resolve({ ok: true }),
      copyOwnPicture: async () => await Promise.resolve({ ok: true }),
      copyPicture: async () => await Promise.resolve({ ok: true }),
    },
    decode: (png) => ({ heightPx: 3, png, widthPx: 4 }),
    ended: () => {},
    readFile: async (at) => {
      try {
        return new Uint8Array(await readFile(at));
      } catch {
        return null;
      }
    },
    show: () => {},
    checkedOff: () => {},
    store: app.store,
    ...attaching(notices),
  });

  return { focused, id, notices, original, pictures, saves };
};

describe("drawing on an item's attachments", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "drawing-attach-"));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  const marked = {
    copy: false,
    forQuit: false,
    marks: HELLO,
    pins: [{ x: 1, y: 2 }],
    png: PNG,
  };

  it("saves marks and pins onto an attached picture, keeps its name, and lets the old picture go", async () => {
    const app = await setup(dir);
    const note = await noteWith(app);
    const [picture] = note.pictures;

    if (picture === undefined) {
      throw new Error("no picture");
    }

    const target = {
      attachmentId: picture.id,
      id: note.id,
      kind: "attachment",
    } as const;

    note.saves.open(target, await note.saves.opening(picture));

    const saved = await note.saves.save(marked);

    await app.controller.flush();

    const { files, items } = await app.reopened();
    const [attachment] = items[0]?.attachments ?? [];

    if (attachment?.kind !== "image") {
      throw new Error("no attached picture");
    }

    expect({
      drawnInto: attachment.image.file === picture.image.file,
      files: [...files].toSorted(),
      kept: await keptMarks(app, attachment.scene?.file ?? ""),
      name: attachment.name,
      pins: attachment.pins,
      saved,
      scene: attachment.scene?.base,
      target: note.saves.target(),
    }).toStrictEqual({
      drawnInto: false,
      files: sorted(
        picture.image.file,
        attachment.image.file,
        attachment.scene?.file ?? ""
      ),
      kept: HELLO,
      name: "Screenshot 0",
      pins: [{ x: 1, y: 2 }],
      saved: { ok: true },
      scene: picture.image,
      target,
    });

    // Saved again with every mark taken out: only the new picture is left, the earlier ones and the marks go.
    note.saves.open(target, await note.saves.opening(attachment));
    await note.saves.save({ ...marked, marks: [] });
    await app.controller.flush();
    const again = await app.reopened();
    const [last] = again.items[0]?.attachments ?? [];

    expect(again.files).toStrictEqual([
      last?.kind === "image" ? last.image.file : "",
    ]);
  });

  it("leaves the shelf where the user was after a save on an attached picture or a new drawing attached to the item", async () => {
    const app = await setup(dir);
    const note = await noteWith(app);
    const [picture] = note.pictures;

    if (picture === undefined) {
      throw new Error("no picture");
    }

    note.saves.open(
      { attachmentId: picture.id, id: note.id, kind: "attachment" },
      await note.saves.opening(picture)
    );
    await note.saves.save(marked);
    note.saves.open({ id: note.id, kind: "newAttachment" });
    await note.saves.save(marked);
    await app.controller.flush();

    expect({
      attachments: app.controller.item(note.id)?.attachments.length,
      focused: note.focused,
    }).toStrictEqual({ attachments: 2, focused: [] });
  });

  it("shows the item a new drawing became when its item was full", async () => {
    const app = await setup(dir);
    const note = await noteWith(app, ATTACHMENTS_MAX);

    note.saves.open({ id: note.id, kind: "newAttachment" });
    await note.saves.save(marked);
    await app.controller.flush();

    expect(note.focused).toStrictEqual([
      app.controller.view().doc.items.at(-1)?.id,
    ]);
  });

  it("says when the attached picture, or its item, is no longer on the shelf", async () => {
    const app = await setup(dir);
    const note = await noteWith(app);
    const [picture] = note.pictures;

    if (picture === undefined) {
      throw new Error("no picture");
    }

    note.saves.open(
      { attachmentId: picture.id, id: note.id, kind: "attachment" },
      await note.saves.opening(picture)
    );
    app.controller.apply({
      attachmentId: picture.id,
      id: note.id,
      type: "removeAttachment",
    });
    const removed = await note.saves.save(marked);

    note.saves.open({ id: note.id, kind: "newAttachment" });
    app.controller.apply({ id: note.id, type: "remove" });
    const deleted = await note.saves.save(marked);

    // The removals' writes end before the folder is deleted.
    await app.controller.flush();

    expect({ deleted, removed }).toStrictEqual({
      deleted: { message: "This item is no longer on the shelf.", ok: false },
      removed: {
        message: "This picture is no longer on the shelf.",
        ok: false,
      },
    });
  });

  it("attaches a new drawing to the item once however often a held quit's Retry saves it", async () => {
    const app = await setup(dir);
    const id = app.controller.apply({ text: "Quote", type: "compose" });

    if (id === null) {
      throw new Error("not added");
    }

    await app.controller.flush();
    app.saves.open({ id, kind: "newAttachment" });

    await app.quit();
    app.disk.full = true;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.prompt()?.state).toBe("stillFailing");
    });
    app.disk.full = false;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.finished).toStrictEqual(["quit"]);
    });
    await Promise.all(app.pageSaves);
    const { items } = await app.reopened();

    expect(
      items.map((item) =>
        item.attachments.map((attachment) =>
          attachment.kind === "image" ? attachment.name : attachment.file.name
        )
      )
    ).toStrictEqual([["Drawing"]]);
  });

  it("saves a new drawing for an item that is full as its own item, and says so", async () => {
    const app = await setup(dir);
    const note = await noteWith(app, ATTACHMENTS_MAX);

    note.saves.open({ id: note.id, kind: "newAttachment" });

    const saved = await note.saves.save(marked);
    const { items } = app.controller.view().doc;

    await app.controller.flush();

    expect({
      attachments: items.map((item) => item.attachments.length),
      vias: items.map((item) => item.via),
      notices: note.notices,
      saved,
    }).toStrictEqual({
      attachments: [ATTACHMENTS_MAX, 1],
      vias: ["typed", "drawing"],
      notices: [
        `The item already holds ${ATTACHMENTS_MAX} attachments, so the drawing was saved as its own item.`,
      ],
      saved: { ok: true },
    });
  });

  it("saves a new drawing for a full item as one item of its own however often a held quit's Retry saves it", async () => {
    const app = await setup(dir);
    const note = await noteWith(app, ATTACHMENTS_MAX);

    app.saves.open({ id: note.id, kind: "newAttachment" });
    await app.quit();
    app.disk.full = true;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.prompt()?.state).toBe("stillFailing");
    });
    app.disk.full = false;
    app.quitHold.answer("retry");
    await vi.waitFor(() => {
      expect(app.finished).toStrictEqual(["quit"]);
    });
    await Promise.all(app.pageSaves);
    const { items } = await app.reopened();

    expect(items.map((item) => item.via)).toStrictEqual(["typed", "drawing"]);
  });
});

/** A copy that checked off the item it made, as Mark as done when copied does; none for a picture alone. */
const checking = async (id: ItemId | null): Promise<CopyResult> =>
  await Promise.resolve(
    id === null ? { ok: true } : { completed: [id], ok: true }
  );

describe("Copy and Save in the drawing window", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "drawing-copy-"));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  const copying = {
    copy: true,
    forQuit: false,
    marks: HELLO,
    pins: [],
    png: PNG,
  };

  it("copies an annotated image as Copy gives it while its picture is all it holds, and the picture alone once it holds more", async () => {
    const app = await setup(dir);
    const asked: string[] = [];

    const saves = savesReading(app, {
      copies: {
        copy: async (id) => {
          asked.push(`copy ${id}`);

          return await Promise.resolve({ ok: true });
        },
        copyOwnPicture: async () => await Promise.resolve({ ok: true }),
        copyPicture: async (id, attachmentId) => {
          asked.push(`picture ${id} ${attachmentId}`);

          return await Promise.resolve({ ok: true });
        },
      },
    });

    const file = await app.store.writeAttachment(new Uint8Array([1, 2, 3]));

    const id = app.controller.apply(
      addPicture(
        { file, heightPx: 3, pixelsPerDip: 1, widthPx: 4 },
        "screenshot"
      )
    );

    const annotate = async () => {
      const item = id === null ? undefined : app.controller.item(id);

      if (item === undefined) {
        throw new Error("no image");
      }

      saves.open(onRow(item), await saves.opening(pictureOf(item)));
      await saves.save(copying);
    };

    await annotate();

    if (id === null) {
      throw new Error("not added");
    }

    app.controller.apply({
      attachments: [
        {
          addedAt: "2026-11-21T10:00:00.000Z",
          file: { bytes: 3, name: "Quote.pdf", stored: `${uuid(70)}.pdf` },
          id: AttachmentIdSchema.parse(uuid(71)),
          kind: "file",
        },
      ],
      id,
      type: "attach",
    });
    await annotate();
    await app.controller.flush();

    expect(asked).toStrictEqual([
      `copy ${id}`,
      `picture ${id} ${AttachmentIdSchema.parse(uuid(98))}`,
    ]);
  });

  it("copies a new drawing as the item it made, which Copy may check off, and one made for an item's details as a picture alone", async () => {
    const app = await setup(dir);
    const made: (string | null)[] = [];

    const saves = savesReading(app, {
      copies: {
        copy: async () => await Promise.resolve({ ok: true }),
        copyOwnPicture: async (_picture, copied) => {
          made.push(copied);

          return await Promise.resolve({ ok: true });
        },
        copyPicture: async () => await Promise.resolve({ ok: true }),
      },
    });

    saves.open({ kind: "new" });
    await saves.save(copying);

    const drawing = app.controller.view().doc.items.at(-1)?.id;
    const note = app.controller.apply({ text: "Quote", type: "compose" });

    if (note === null) {
      throw new Error("not added");
    }

    saves.open({ id: note, kind: "newAttachment" });
    await saves.save(copying);
    await app.controller.flush();

    expect(made).toStrictEqual([drawing, null]);
  });

  it("hands the shelf the items Copy and Save checked off, for a new drawing and an annotated picture, so it can offer their Undo", async () => {
    const app = await setup(dir);
    const offered: (readonly string[])[] = [];

    const saves = savesReading(app, {
      checkedOff: (ids) => {
        offered.push(ids);
      },
      copies: {
        copy: checking,
        copyOwnPicture: async (_picture, copied) => await checking(copied),
        copyPicture: async () => await Promise.resolve({ ok: true }),
      },
    });

    saves.open({ kind: "new" });
    await saves.save(copying);

    const drawing = app.controller.view().doc.items.at(-1);

    if (drawing === undefined) {
      throw new Error("not added");
    }

    saves.open(onRow(drawing), await saves.opening(pictureOf(drawing)));
    await saves.save(copying);
    saves.open({ id: drawing.id, kind: "newAttachment" });
    await saves.save(copying);
    await app.controller.flush();

    expect(offered).toStrictEqual([[drawing.id], [drawing.id]]);
  });

  it("leaves the shelf's keyboard where it is when Copy and Save checked the drawing off, and brings a drawing left open into view", async () => {
    const app = await setup(dir);
    const focused: string[] = [];

    const saves = savesReading(app, {
      copies: {
        copy: checking,
        copyOwnPicture: async (_picture, copied) => await checking(copied),
        copyPicture: async () => await Promise.resolve({ ok: true }),
      },
      focus: (id) => {
        focused.push(id);
      },
    });

    saves.open({ kind: "new" });
    await saves.save(copying);
    saves.open({ kind: "new" });
    await saves.save({ ...copying, copy: false });
    await app.controller.flush();

    const kept = app.controller.view().doc.items.at(-1)?.id;

    expect(focused).toStrictEqual([kept]);
  });
});

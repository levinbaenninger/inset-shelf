import { once } from "node:events";
import {
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { entry, fileEntry, textEntry } from "@shared/fixtures/entries";
import {
  AttachmentIdSchema,
  emptyShelf,
  ItemIdSchema,
  SectionIdSchema,
  storedFilesOf,
  WindowIdSchema,
} from "@shared/shelf";
import type { Attachment, ShelfDoc, WindowRef } from "@shared/shelf";
import { parseShelfDocument } from "@shared/shelf-formats";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { createShelfController } from "./shelf-controller";
import { failNextWrite, nodeStoreFs, openShelfStore } from "./shelf-store";
import type { ShelfStore, StoreFs } from "./shelf-store";
import { windowRef } from "./window-ref";

const SECTION = SectionIdSchema.parse("3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b01");

const options = {
  fs: nodeStoreFs,
  newSectionId: () => SECTION,
  now: () => new Date("2026-10-22T10:00:00.000Z"),
};

const withNote = (doc: ShelfDoc, text: string): ShelfDoc => ({
  ...doc,
  items: [
    ...doc.items,
    textEntry({
      createdAt: "2026-10-22T10:00:00.000Z",
      id: `3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b${String(doc.items.length + 10)}`,
      sectionId: SECTION,
      text,
    }),
  ],
});

const PICTURE = "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1c01.png";
const REPORT = "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1c02.pdf";
const STRAY = "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1c03.png";

const captured = {
  app: "Safari",
  appPath: "/Applications/Safari.app",
  document: null,
  thumb: { file: PICTURE, heightPx: 720, pixelsPerDip: 1, widthPx: 1152 },
  title: "Trip planning",
  url: "https://example.com/",
};

const WINDOW_ID = WindowIdSchema.parse("3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1c09");

const withWindow = (doc: ShelfDoc, window: WindowRef): ShelfDoc => ({
  ...doc,
  items: doc.items.map((item) => ({ ...item, windows: [window] })),
});

/** A shelf naming a picture and a file, whose one window title is longer than the saved file allows. */
const unreadableShelf = (): string => {
  const doc = withWindow(withNote(emptyShelf(SECTION), "Trip notes"), {
    ...windowRef(captured, WINDOW_ID, options.now()),
    title: "t".repeat(600),
  });

  return JSON.stringify({
    ...doc,
    items: [
      ...doc.items,
      fileEntry({
        createdAt: "2026-10-22T10:00:00.000Z",
        file: { bytes: 3, name: "Report.pdf", stored: REPORT },
        id: "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b90",
        sectionId: SECTION,
      }),
    ],
  });
};

/** A shelf file in src/shared/fixtures, as text. */
const fixtureText = async (name: string): Promise<string> =>
  await readFile(
    path.join(import.meta.dirname, "../shared/fixtures", name),
    "utf-8"
  );

const attachmentsIn = async (dir: string): Promise<string[]> => {
  const names = await readdir(path.join(dir, "attachments"));

  return names.toSorted();
};

describe(openShelfStore, () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "shelf-store-"));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  it("starts empty and reads back what it saved", async () => {
    const store = await openShelfStore(dir, options);

    expect(store.initial).toStrictEqual(emptyShelf(SECTION));
    await expect(
      store.save(withNote(store.initial, "keep"))
    ).resolves.toStrictEqual({ ok: true });

    const again = await openShelfStore(dir, options);

    expect(again.initial.items.map((item) => item.text)).toStrictEqual([
      "keep",
    ]);
  });

  it("keeps the shelf from before each write and renames it back on request, on a disk too full to write", async () => {
    const store = await openShelfStore(dir, options);
    const kept = withNote(store.initial, "kept");

    await store.save(kept);
    await store.save(withNote(kept, "discarded"));

    const full = await openShelfStore(dir, {
      ...options,
      fs: {
        ...nodeStoreFs,
        writeTemp: () => {
          throw Object.assign(new Error("full"), { code: "ENOSPC" });
        },
      },
    });

    const restored = await full.restorePrevious();
    const reopened = await openShelfStore(dir, options);
    const names = await readdir(dir);

    expect({
      names: names.filter((name) => name.startsWith("shelf")),
      restored,
      texts: reopened.initial.items.map((item) => item.text),
    }).toStrictEqual({
      names: ["shelf.json"],
      restored: true,
      texts: ["kept"],
    });
  });

  it("drops a write that is no longer current before it replaces the file, and leaves no temporary file", async () => {
    const store = await openShelfStore(dir, options);

    await store.save(withNote(store.initial, "kept"));

    const result = await store.save(
      withNote(store.initial, "stale"),
      () => false
    );

    const reopened = await openShelfStore(dir, options);
    const names = await readdir(dir);

    expect({
      names: names.filter((name) => name.startsWith("shelf")),
      result,
      texts: reopened.initial.items.map((item) => item.text),
    }).toStrictEqual({
      names: ["shelf.json"],
      result: { dropped: true, ok: false },
      texts: ["kept"],
    });
  });

  it("opens the shelf from before the last write when a write stopped before its new file took the shelf's place", async () => {
    const store = await openShelfStore(dir, options);

    await store.save(withNote(store.initial, "kept"));
    await rename(
      path.join(dir, "shelf.json"),
      path.join(dir, "shelf.json.prev")
    );

    const reopened = await openShelfStore(dir, options);

    expect(reopened.initial.items.map((item) => item.text)).toStrictEqual([
      "kept",
    ]);
  });

  it("sets an unreadable file aside and says so", async () => {
    await writeFile(path.join(dir, "shelf.json"), "{ not json");

    const store = await openShelfStore(dir, options);

    expect(store.initial.items).toStrictEqual([]);
    expect(store.recovered).toContain(
      "shelf.unreadable-2026-10-22T10-00-00.000Z.json"
    );
    await expect(readdir(dir)).resolves.toContain(
      "shelf.unreadable-2026-10-22T10-00-00.000Z.json"
    );
  });

  it("reports a failed write and keeps the previous file", async () => {
    const first = await openShelfStore(dir, options);

    await first.save(withNote(first.initial, "kept"));

    const store = await openShelfStore(dir, {
      ...options,
      fs: failNextWrite(nodeStoreFs),
    });

    const result = await store.save(withNote(store.initial, "lost"));

    const reopened = await openShelfStore(dir, options);

    expect(result).toStrictEqual({ message: "The disk is full.", ok: false });
    expect(reopened.initial.items).toHaveLength(1);
  });

  it("deletes attachments the document no longer names, and nothing else", async () => {
    const store = await openShelfStore(dir, options);
    const file = await store.writeAttachment(new Uint8Array([1, 2, 3]));

    await mkdir(path.join(dir, "attachments"), { recursive: true });
    await writeFile(path.join(dir, "attachments", "notes.txt"), "mine");
    await openShelfStore(dir, options);

    await expect(readdir(path.join(dir, "attachments"))).resolves.toStrictEqual(
      ["notes.txt"]
    );
    expect(store.attachmentPath(file)).toBe(
      path.join(dir, "attachments", file)
    );
    expect(store.attachmentPath("../shelf.json")).toBeNull();
  });

  it("copies an added file under a generated name with its extension", async () => {
    const store = await openShelfStore(dir, options);
    const source = path.join(dir, "Quarterly report.pdf");

    await writeFile(source, "pdf bytes");

    const stored = await store.copyAttachment(source, "pdf");
    const copy = await readFile(path.join(dir, "attachments", stored), "utf-8");

    expect(stored).toMatch(/^[0-9a-f-]{36}\.pdf$/u);
    expect(copy).toBe("pdf bytes");
  });

  describe("when shelf.json can't be read", () => {
    beforeEach(async () => {
      await mkdir(path.join(dir, "attachments"), { recursive: true });
      await Promise.all(
        [PICTURE, REPORT, STRAY].map(async (name) => {
          await writeFile(path.join(dir, "attachments", name), name);
        })
      );
    });

    it("keeps its pictures and files on this launch and every later one", async () => {
      const raw = unreadableShelf();

      await writeFile(path.join(dir, "shelf.json"), raw);

      const store = await openShelfStore(dir, options);

      expect(store.initial.items).toStrictEqual([]);
      expect(store.recovered).toContain("shelf.unreadable-");
      await expect(attachmentsIn(dir)).resolves.toStrictEqual(
        [PICTURE, REPORT, STRAY].toSorted()
      );
      await expect(
        readFile(
          path.join(dir, "shelf.unreadable-2026-10-22T10-00-00.000Z.json"),
          "utf-8"
        )
      ).resolves.toBe(raw);

      await store.save(withNote(store.initial, "after"));
      await openShelfStore(dir, options);

      await expect(attachmentsIn(dir)).resolves.toStrictEqual(
        [PICTURE, REPORT].toSorted()
      );
    });

    it("never writes over a file it could neither read nor set aside", async () => {
      const raw = unreadableShelf();

      await writeFile(path.join(dir, "shelf.json"), raw);

      const store = await openShelfStore(dir, {
        ...options,
        fs: {
          ...nodeStoreFs,
          rename: async () => {
            await Promise.reject(new Error("EBUSY"));
          },
        },
      });

      const result = await store.save(withNote(store.initial, "new"));

      expect(store.recovered).toContain("could not be read or set aside");
      expect(result.ok).toBeFalsy();
      await expect(
        readFile(path.join(dir, "shelf.json"), "utf-8")
      ).resolves.toBe(raw);
      await expect(attachmentsIn(dir)).resolves.toStrictEqual(
        [PICTURE, REPORT, STRAY].toSorted()
      );
    });

    it("never writes over a file it was not allowed to open", async () => {
      await writeFile(path.join(dir, "shelf.json"), "kept as it is");

      const denied: StoreFs = {
        ...nodeStoreFs,
        readFile: async (file) => {
          if (file.endsWith("shelf.json")) {
            throw Object.assign(new Error("permission denied"), {
              code: "EACCES",
            });
          }

          return await nodeStoreFs.readFile(file);
        },
      };

      const store = await openShelfStore(dir, { ...options, fs: denied });
      const result = await store.save(withNote(store.initial, "new"));

      expect(store.recovered).toContain("could not be opened (EACCES)");
      expect(result.ok).toBeFalsy();
      await expect(
        readFile(path.join(dir, "shelf.json"), "utf-8")
      ).resolves.toBe("kept as it is");
      await expect(attachmentsIn(dir)).resolves.toStrictEqual(
        [PICTURE, REPORT, STRAY].toSorted()
      );
    });
  });

  it("refuses to save a shelf it could not read back, keeping the last one", async () => {
    const store = await openShelfStore(dir, options);

    await store.save(withNote(store.initial, "kept"));

    const saved = await readFile(path.join(dir, "shelf.json"), "utf-8");

    const result = await store.save(
      withWindow(withNote(store.initial, "too long"), {
        ...windowRef(captured, WINDOW_ID, options.now()),
        title: "t".repeat(600),
      })
    );

    expect(result.ok).toBeFalsy();
    await expect(readFile(path.join(dir, "shelf.json"), "utf-8")).resolves.toBe(
      saved
    );
  });

  it("saves and reopens a window whose title was longer than the file keeps", async () => {
    const store = await openShelfStore(dir, options);

    const window = windowRef(
      { ...captured, title: "t".repeat(600) },
      WINDOW_ID,
      options.now()
    );

    const result = await store.save(
      withWindow(withNote(store.initial, "Long title"), window)
    );

    const reopened = await openShelfStore(dir, options);

    expect(result).toStrictEqual({ ok: true });
    expect(reopened.recovered).toBeNull();
    expect(reopened.initial.items[0]?.windows[0]?.title).toBe(
      `${"t".repeat(499)}…`
    );
  });
});

const fsError = (code: string): Error =>
  Object.assign(new Error(code), { code });

/** The real controller on a store, as main runs it, with ids the test can read. */
const controllerOn = (store: ShelfStore) => {
  let next = 10;

  return createShelfController({
    deleteAttachment: store.deleteAttachment,
    env: {
      newItemId: () =>
        ItemIdSchema.parse(
          `3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1d${String((next += 1))}`
        ),
      newSectionId: () => SECTION,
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
};

/** Each entry's words, else how it came. */
const texts = (doc: ShelfDoc): string[] =>
  doc.items.map((item) => (item.text === "" ? item.via : item.text));

describe("the store under Discard changes and failing file operations (red-team round 8)", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "shelf-discard-"));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  /**
   * A Retry of a failed save, with Discard changes coming after the
   * `at`-th file operation that finished, and the shelf the next launch
   * would open read after each operation from then on, as if the app died
   * there.
   */
  const discardDuringRetry = async (at: number) => {
    const runDir = path.join(dir, `discard-after-${String(at)}`);
    const crash = { armed: false, discard: (): void => {}, point: 0 };
    const reopened: string[] = [];
    let discarded = false;
    let full = false;

    const crashPoint = async (): Promise<void> => {
      if (!crash.armed) {
        return;
      }

      if (crash.point === at) {
        discarded = true;
        crash.discard();
      }

      crash.point += 1;

      if (discarded) {
        const next = await openShelfStore(runDir, options);

        reopened.push(...texts(next.initial));
      }
    };

    const fs: StoreFs = {
      ...nodeStoreFs,
      rename: async (from, to) => {
        await nodeStoreFs.rename(from, to);
        await crashPoint();
      },
      writeTemp: async (file, data) => {
        if (full) {
          throw fsError("ENOSPC");
        }

        const temp = await nodeStoreFs.writeTemp(file, data);

        await crashPoint();

        return temp;
      },
    };

    await mkdir(runDir);
    const store = await openShelfStore(runDir, { ...options, fs });
    const controller = controllerOn(store);
    const id = controller.apply({ text: "SAVED WORDS", type: "compose" });

    if (id === null) {
      throw new Error("not added");
    }

    await controller.flush();
    full = true;
    controller.apply({ id, text: "DISCARDED WORDS", type: "editText" });
    await controller.flush();
    full = false;
    crash.armed = true;

    crash.discard = () => {
      controller.discard(id);
    };

    await controller.flush();
    crash.armed = false;

    const last = await openShelfStore(runDir, options);

    return { discarded, last: texts(last.initial), reopened };
  };

  it("never puts the discarded words in the shelf's place, wherever in a Retry's write the Discard comes and the app then dies", async () => {
    const runs = await Promise.all([0, 1, 2, 3].map(discardDuringRetry));
    const discardedRuns = runs.filter((run) => run.discarded);

    expect({
      first: runs[0]?.discarded,
      last: [...new Set(discardedRuns.flatMap((run) => run.last))],
      reopened: [...new Set(discardedRuns.flatMap((run) => run.reopened))],
    }).toStrictEqual({
      first: true,
      last: ["SAVED WORDS"],
      reopened: ["SAVED WORDS"],
    });
  });

  /** Kept, then a failed save of Drop, so the item offers Discard changes; the next write's temp file is held once written. */
  const failedThenHeld = async (fs: StoreFs) => {
    const store = await openShelfStore(dir, { ...options, fs });
    const controller = controllerOn(store);
    const id = controller.apply({ text: "KEPT", type: "compose" });

    if (id === null) {
      throw new Error("not added");
    }

    await controller.flush();

    return { controller, id };
  };

  it("saves again after a temporary file of a dropped write couldn't be deleted", async () => {
    const gate = new EventTarget();
    const written = new EventTarget();
    const disk = { deny: false, failOnce: false, hold: false };

    const app = await failedThenHeld({
      ...nodeStoreFs,
      remove: async (file) => {
        if (disk.deny && file.endsWith(".tmp")) {
          throw fsError("EPERM");
        }

        await nodeStoreFs.remove(file);
      },
      writeTemp: async (file, data) => {
        if (disk.failOnce) {
          disk.failOnce = false;
          throw fsError("ENOSPC");
        }

        const temp = await nodeStoreFs.writeTemp(file, data);

        if (disk.hold) {
          disk.hold = false;
          written.dispatchEvent(new Event("written"));
          await once(gate, "release");
        }

        return temp;
      },
    });

    disk.failOnce = true;
    app.controller.apply({ id: app.id, text: "DROP", type: "editText" });
    await app.controller.flush();
    const offered = app.controller.view().notSaved;

    disk.hold = true;
    const tempWritten = once(written, "written");
    const retry = app.controller.flush();

    await tempWritten;
    app.controller.discard(app.id);
    disk.deny = true;
    gate.dispatchEvent(new Event("release"));
    const first = await retry;

    disk.deny = false;
    app.controller.apply({
      id: app.id,
      text: "NEW VALID EDIT",
      type: "editText",
    });
    const second = await app.controller.flush();
    const reopened = await openShelfStore(dir, options);

    expect({
      first,
      offered,
      reopened: texts(reopened.initial),
      second,
    }).toStrictEqual({
      first: { ok: true },
      offered: [{ id: app.id, undo: "discard" }],
      reopened: ["NEW VALID EDIT"],
      second: { ok: true },
    });
  });

  it("saves again after a picture a write let go of couldn't be deleted", async () => {
    let deny = false;

    const store = await openShelfStore(dir, {
      ...options,
      fs: {
        ...nodeStoreFs,
        remove: async (file) => {
          if (deny) {
            throw fsError("EBUSY");
          }

          await nodeStoreFs.remove(file);
        },
      },
    });

    const controller = controllerOn(store);
    const before = await store.writeAttachment(new Uint8Array([1, 2, 3]));
    const after = await store.writeAttachment(new Uint8Array([4, 5, 6]));
    const image = { heightPx: 3, pixelsPerDip: 1, widthPx: 4 };

    const shot = AttachmentIdSchema.parse(
      "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1d90"
    );

    const id = controller.apply({
      attachments: [
        {
          addedAt: "2026-11-20T10:00:00.000Z",
          id: shot,
          image: { ...image, file: before },
          kind: "image",
          name: "Screen area",
          pins: [],
        },
      ],
      context: null,
      type: "addAttached",
      via: "area",
    });

    if (id === null) {
      throw new Error("not added");
    }

    await controller.flush();
    deny = true;
    controller.apply({
      attachmentId: shot,
      id,
      image: { ...image, file: after },
      type: "replaceAttachmentImage",
    });
    const replaced = await controller.flush();

    deny = false;
    controller.apply({ text: "written afterwards", type: "compose" });
    const later = await controller.flush();
    const reopened = await openShelfStore(dir, options);

    expect({
      later,
      reopened: texts(reopened.initial),
      replaced,
    }).toStrictEqual({
      later: { ok: true },
      reopened: ["area", "written afterwards"],
      replaced: { ok: true },
    });
  });

  it("opens when a picture no shelf names can't be deleted, and keeps it for a later launch", async () => {
    await mkdir(path.join(dir, "attachments"));
    await writeFile(path.join(dir, "attachments", STRAY), STRAY);

    const store = await openShelfStore(dir, {
      ...options,
      fs: {
        ...nodeStoreFs,
        remove: async () => {
          await Promise.reject(fsError("EBUSY"));
        },
      },
    });

    expect({
      files: await attachmentsIn(dir),
      readOnly: store.readOnly,
    }).toStrictEqual({ files: [STRAY], readOnly: false });
  });

  it("forgets the failure of a write Discard changes made stale while its temporary file was written", async () => {
    const gate = new EventTarget();
    const written = new EventTarget();
    const disk = { failOnce: false, hold: false };

    const app = await failedThenHeld({
      ...nodeStoreFs,
      writeTemp: async (file, data) => {
        if (disk.failOnce) {
          disk.failOnce = false;
          throw fsError("ENOSPC");
        }

        if (disk.hold) {
          disk.hold = false;
          written.dispatchEvent(new Event("writing"));
          await once(gate, "release");
          throw fsError("ENOSPC");
        }

        return await nodeStoreFs.writeTemp(file, data);
      },
    });

    disk.failOnce = true;
    app.controller.apply({ id: app.id, text: "DROP", type: "editText" });
    await app.controller.flush();
    disk.hold = true;
    const writing = once(written, "writing");
    const retry = app.controller.flush();

    await writing;
    app.controller.discard(app.id);
    gate.dispatchEvent(new Event("release"));
    const result = await retry;
    const reopened = await openShelfStore(dir, options);

    expect({
      error: app.controller.view().status.saveError,
      notSaved: app.controller.view().notSaved,
      reopened: texts(reopened.initial),
      result,
      unsaved: app.controller.unsaved(),
    }).toStrictEqual({
      error: null,
      notSaved: [],
      reopened: ["KEPT"],
      result: { ok: true },
      unsaved: 0,
    });
  });
});

const attachedFile = (n: number, stored: string): Attachment => ({
  addedAt: "2026-11-20T10:00:00.000Z",
  file: { bytes: 3, name: `File ${n}.pdf`, stored },
  id: AttachmentIdSchema.parse(`3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1d0${n}`),
  kind: "file",
});

const withAttachments = (
  doc: ShelfDoc,
  attachments: readonly Attachment[]
): ShelfDoc => ({
  ...doc,
  items: doc.items.map((item) => ({
    ...item,
    attachments: [...attachments],
  })),
});

describe("attachments on an item (format 4)", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "shelf-store-v4-"));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  const V3_FIXTURE = path.join(
    import.meta.dirname,
    "../shared/fixtures/shelf-v3.json"
  );

  it("opens a version 3 shelf as version 5 without writing it, keeps it as the previous version on the first save, and reads it again when that is put back", async () => {
    const v3Text = await readFile(V3_FIXTURE, "utf-8");
    const named = v3Text.match(/[0-9a-f-]{36}\.(?:png|json|pdf)/gu) ?? [];

    await writeFile(path.join(dir, "shelf.json"), v3Text);
    await mkdir(path.join(dir, "attachments"));
    await Promise.all(
      named.map(async (name) => {
        await writeFile(path.join(dir, "attachments", name), name);
      })
    );

    const store = await openShelfStore(dir, options);
    const untouched = await readFile(path.join(dir, "shelf.json"), "utf-8");

    await store.save({
      ...store.initial,
      items: store.initial.items.map((item) => ({ ...item, done: true })),
    });

    const prev = await readFile(path.join(dir, "shelf.json.prev"), "utf-8");
    const restored = await store.restorePrevious();
    const reopened = await openShelfStore(dir, options);

    expect({
      initial: store.initial,
      kept: await attachmentsIn(dir),
      prev,
      reopened: reopened.initial,
      restored,
      untouched,
    }).toStrictEqual({
      initial: parseShelfDocument(v3Text),
      kept: [...new Set(named)].toSorted(),
      prev: v3Text,
      reopened: store.initial,
      restored: true,
      untouched: v3Text,
    });
  });

  it("reads fixtures/shelf-v3.json as fixtures/shelf-v5-from-v3.json holds it, which the e2e upgrade check also reads", async () => {
    const v3Text = await readFile(V3_FIXTURE, "utf-8");

    const golden = await readFile(
      path.join(
        import.meta.dirname,
        "../shared/fixtures/shelf-v5-from-v3.json"
      ),
      "utf-8"
    );

    expect(parseShelfDocument(v3Text)).toStrictEqual(JSON.parse(golden));
  });

  it.each([
    ["shelf-v4-archived.json", "shelf-v5-from-v4-archived.json"],
    ["shelf-v3-archived.json", "shelf-v5-from-v3-archived.json"],
  ])("reads fixtures/%s as fixtures/%s holds it", async (from, to) => {
    expect(parseShelfDocument(await fixtureText(from))).toStrictEqual(
      JSON.parse(await fixtureText(to))
    );
  });

  it("keeps where a note's attached file was on disk, through a save and a reopen", async () => {
    const origin = "/Users/someone/Quotes/File 1.pdf";

    const note = withNote(emptyShelf(SECTION), "Quote");

    await writeFile(
      path.join(dir, "shelf.json"),
      JSON.stringify({
        ...note,
        items: note.items.map((item) => ({
          ...item,
          attachments: [{ ...attachedFile(1, REPORT), origin }],
        })),
      })
    );

    const store = await openShelfStore(dir, options);
    const opened = store.initial.items.flatMap((item) => item.attachments);

    await store.save({
      ...store.initial,
      items: store.initial.items.map((item) => ({ ...item, done: true })),
    });

    const reopened = await openShelfStore(dir, options);

    expect({
      opened,
      reopened: reopened.initial.items.flatMap((item) => item.attachments),
    }).toStrictEqual({
      opened: [{ ...attachedFile(1, REPORT), origin }],
      reopened: [{ ...attachedFile(1, REPORT), origin }],
    });
  });

  it("keeps an archived entry's two attachments, its picture's marks, another entry's file and its linked windows' pictures through the tidy-up", async () => {
    const store = await openShelfStore(dir, options);
    const write = async () => await store.writeAttachment(new Uint8Array([1]));
    const picture = await write();
    const base = await write();
    const thumb = await write();
    const marks = "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1e01.json";
    const report = "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1e02.pdf";
    const notes = "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1e03.txt";

    // Named by no shelf file.
    await write();
    await writeFile(path.join(dir, "attachments", marks), "{}");
    await writeFile(path.join(dir, "attachments", report), "pdf");
    await writeFile(path.join(dir, "attachments", notes), "txt");

    const archived = {
      archivedAt: "2026-11-20T16:05:00.000Z",
      archivedFrom: "Inbox",
      createdAt: "2026-10-22T10:00:00.000Z",
      sectionId: SECTION,
      text: "",
    };

    const image = { heightPx: 720, pixelsPerDip: 1, widthPx: 1152 };

    await store.save({
      ...store.initial,
      items: [
        entry({
          ...archived,
          attachments: [
            {
              addedAt: archived.createdAt,
              id: "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b91",
              image: { ...image, file: picture },
              kind: "image",
              name: "Screenshot",
              pins: [],
              scene: { base: { ...image, file: base }, file: marks },
            },
            {
              addedAt: archived.createdAt,
              file: { bytes: 3, name: "Notes.txt", stored: notes },
              id: "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b93",
              kind: "file",
            },
          ],
          id: "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b91",
          via: "screenshot",
          windows: [
            {
              ...windowRef(captured, WINDOW_ID, options.now()),
              thumb: { ...image, file: thumb },
            },
          ],
        }),
        entry({
          ...archived,
          archivedSectionGone: true,
          attachments: [
            {
              addedAt: archived.createdAt,
              file: { bytes: 3, name: "Report.pdf", stored: report },
              id: "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b92",
              kind: "file",
            },
          ],
          id: "3f1c2b9e-4a7d-4e21-9b0c-5d8e6f7a1b92",
          via: "file",
        }),
      ],
    });

    const reopened = await openShelfStore(dir, options);

    expect({
      archived: reopened.initial.items.map((item) => item.archivedAt),
      kept: await attachmentsIn(dir),
    }).toStrictEqual({
      archived: ["2026-11-20T16:05:00.000Z", "2026-11-20T16:05:00.000Z"],
      kept: [picture, base, thumb, marks, report, notes].toSorted(),
    });
  });

  it("keeps attached files the shelf, its previous version or a set-aside file names through the tidy-up, and deletes one nothing names", async () => {
    const store = await openShelfStore(dir, options);
    const write = async () => await store.writeAttachment(new Uint8Array([1]));
    const attached = await write();
    const onlyPrev = await write();
    const onlySetAside = await write();

    // Named by no shelf file.
    await write();
    const note = withNote(store.initial, "Quote");

    await store.save(
      withAttachments(note, [
        attachedFile(1, attached),
        attachedFile(2, onlyPrev),
      ])
    );
    await store.save(withAttachments(note, [attachedFile(1, attached)]));
    await writeFile(
      path.join(dir, "shelf.unreadable-2026-11-01T10-00-00.000Z.json"),
      JSON.stringify(withAttachments(note, [attachedFile(3, onlySetAside)]))
    );

    const reopened = await openShelfStore(dir, options);

    expect({
      kept: await attachmentsIn(dir),
      reopened: reopened.initial.items.flatMap((item) => item.attachments),
    }).toStrictEqual({
      kept: [attached, onlyPrev, onlySetAside].toSorted(),
      reopened: [attachedFile(1, attached)],
    });
  });
});

describe("the tidy-up and shelves an older build set aside", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "shelf-store-tidy-"));
    await mkdir(path.join(dir, "attachments"));
    await Promise.all(
      [PICTURE, STRAY].map(async (name) => {
        await writeFile(path.join(dir, "attachments", name), name);
      })
    );
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  it("keeps a file the shelf names where this build reads nothing, and deletes one no shelf file names", async () => {
    const note = withNote(emptyShelf(SECTION), "Floor plan");

    // A later build's field, which this one doesn't read.
    await writeFile(
      path.join(dir, "shelf.json"),
      JSON.stringify({
        ...note,
        items: note.items.map((item) => ({ ...item, sketch: PICTURE })),
      })
    );

    const store = await openShelfStore(dir, options);

    expect({
      kept: await attachmentsIn(dir),
      read: store.initial.items.map(storedFilesOf),
    }).toStrictEqual({ kept: [PICTURE], read: [[]] });
  });

  const setAside = (at: string) =>
    path.join(dir, `shelf.unreadable-${at}.json`);

  it("says which shelf an older build set aside when this build reads it, the newest of them, and leaves it where it is", async () => {
    const older = JSON.stringify(withNote(emptyShelf(SECTION), "Older"));
    const newer = JSON.stringify(withNote(emptyShelf(SECTION), "Newer"));

    await writeFile(setAside("2026-11-01T10-00-00.000Z"), older);
    await writeFile(setAside("2026-11-02T10-00-00.000Z"), newer);
    await writeFile(setAside("2026-11-03T10-00-00.000Z"), "{ not a shelf");

    const store = await openShelfStore(dir, options);

    expect({
      items: store.initial.items,
      kept: await readFile(setAside("2026-11-02T10-00-00.000Z"), "utf-8"),
      readOnly: store.readOnly,
      recovered: store.recovered,
    }).toStrictEqual({
      items: [],
      kept: newer,
      readOnly: false,
      recovered:
        "A shelf an older Inset Shelf couldn't read was kept as shelf.unreadable-2026-11-02T10-00-00.000Z.json, with its pictures and files.",
    });
  });

  it("says nothing of a set-aside shelf this build can't read either", async () => {
    await writeFile(setAside("2026-11-01T10-00-00.000Z"), "{ not a shelf");

    const store = await openShelfStore(dir, options);

    expect(store.recovered).toBeNull();
  });
});

/** Every entry checked off, or back on. */
const checkedOff = (doc: ShelfDoc): ShelfDoc => ({
  ...doc,
  items: doc.items.map((item) => ({ ...item, done: !item.done })),
});

/** The version a shelf file says it is, read as it is on disk. */
const SavedVersionSchema = z.object({ schemaVersion: z.number() });

describe("a version 4 profile opened as version 5", () => {
  let dir = "";

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "shelf-store-v5-"));
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  const V4_FIXTURE = path.join(
    import.meta.dirname,
    "../shared/fixtures/shelf-v4.json"
  );

  const FULL = "5e0a7c3d-2b1f-4c8e-9d6a-1f2e3d4c5215";

  const shelfFile = async () =>
    await readFile(path.join(dir, "shelf.json"), "utf-8");

  it("keeps every file it names on disk when it opens, saves, reopens and saves again, writes nothing until a change, and keeps all 13 of a full image's pictures and files", async () => {
    const v4Text = await readFile(V4_FIXTURE, "utf-8");
    const named = [...new Set(v4Text.match(/[0-9a-f-]{36}\.[a-z0-9]{1,8}/gu))];

    await writeFile(path.join(dir, "shelf.json"), v4Text);
    await mkdir(path.join(dir, "attachments"));
    await Promise.all(
      named.map(async (name) => {
        await writeFile(path.join(dir, "attachments", name), name);
      })
    );

    const before = await attachmentsIn(dir);
    const store = await openShelfStore(dir, options);
    const opened = { files: await attachmentsIn(dir), text: await shelfFile() };

    await store.save(checkedOff(store.initial));

    const saved = {
      files: await attachmentsIn(dir),
      version: SavedVersionSchema.parse(JSON.parse(await shelfFile()))
        .schemaVersion,
    };

    const reopened = await openShelfStore(dir, options);
    const afterReopen = await attachmentsIn(dir);

    // A second save leaves the version 4 text nowhere, so the tidy-up reads only version 5.
    await reopened.save(checkedOff(reopened.initial));

    const last = await openShelfStore(dir, options);

    expect({
      afterLast: await attachmentsIn(dir),
      afterReopen,
      before,
      full: last.initial.items.find((item) => item.id === FULL)?.attachments
        .length,
      named: [...new Set(last.initial.items.flatMap(storedFilesOf))].toSorted(),
      opened,
      saved,
      same: last.initial,
    }).toStrictEqual({
      afterLast: named.toSorted(),
      afterReopen: named.toSorted(),
      before: named.toSorted(),
      full: 13,
      named: named.toSorted(),
      opened: { files: named.toSorted(), text: v4Text },
      saved: { files: named.toSorted(), version: 5 },
      same: store.initial,
    });
  });
});

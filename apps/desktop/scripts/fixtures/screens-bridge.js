// Stands in for each window's preload inside the page: its contract's methods, answered from the
// scene's data. scripts/screens.ts first sets `globalThis.__screens = { data, page }`, then loads
// this file with `page.addInitScript({ path })`, so it runs as a plain script before the renderer.
// Shelf operations the scenes use change the document and push a new view, as main would.
const { data, page } = globalThis.__screens;

// The app shows attachments from inset: URLs, which only Electron serves: here they come over http from
// the fixtures folder, rewritten as each picture appears.
const ATTACHMENT = "inset://attachment/";

const rewrite = (element) => {
  const src = element.getAttribute?.("src");

  if (src?.startsWith(ATTACHMENT)) {
    element.setAttribute("src", `/.fixtures/${src.slice(ATTACHMENT.length)}`);
  }
};

new MutationObserver((records) => {
  for (const record of records) {
    if (record.type === "attributes") {
      rewrite(record.target);
    }

    for (const node of record.addedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        rewrite(node);

        for (const image of node.querySelectorAll("img")) {
          rewrite(image);
        }
      }
    }
  }
}).observe(document, {
  attributeFilter: ["src"],
  attributes: true,
  childList: true,
  subtree: true,
});

const listeners = new Map();

const on = (name, listener) => {
  const set = listeners.get(name) ?? new Set();

  set.add(listener);
  listeners.set(name, set);

  return () => {
    set.delete(listener);
  };
};

/** Lets a scene push an event, such as a menu command: `__emit("command", { kind: "shortcuts" })`. */
globalThis.__emit = (name, payload) => {
  for (const listener of listeners.get(name) ?? []) {
    listener(payload);
  }
};

globalThis.__applied = [];

// `menuKeys`: macOS's menu bar, which Electron hands every key down a page leaves unhandled
// (WebContents::PlatformHandleKeyboardEvent). Each is a plain key of the real menu (src/main/app-menu.ts)
// that types a character, with the command main sends the shelf for it. Checked once the page's own
// listeners have had the key.
if (data?.menuKeys !== undefined) {
  window.addEventListener("keydown", (event) => {
    const entry = data.menuKeys.find(
      (each) =>
        each.key === event.key &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
    );

    if (entry === undefined || event.isComposing) {
      return;
    }

    setTimeout(() => {
      if (event.defaultPrevented) {
        return;
      }

      globalThis.__calls.push({ arg: entry.command, call: "menuKey" });
      globalThis.__emit("command", entry.command);
    }, 0);
  });
}

/** Every operation and copy the shelf asked main for, in order: `{ call: "copy", arg: id }`. */
globalThis.__calls = [];

const logged = (call, answer) => (arg) => {
  // A call without an argument logs null, so the log reads back as JSON.
  globalThis.__calls.push({ arg: arg ?? null, call });

  return answer(arg);
};

const resolved = (value) => () => Promise.resolve(value);
const ok = resolved({ ok: true });

const refused =
  data?.copyFails === undefined
    ? ok
    : resolved({ message: data.copyFails, ok: false, retrySave: true });

/**
 * `copyFails`: main refuses every copy with this message, as when the shelf
 * can't be saved, and offers Retry. `copySuperseded`: main answers every copy
 * as one a newer copy took the place of.
 */
const copied =
  data?.copySuperseded === true
    ? resolved({ ok: false, superseded: true })
    : refused;

/** Each count of unsent text edits the page told main, in order. */
globalThis.__drafts = [];

/** How many times the shelf asked main to hide it. */
globalThis.__hides = 0;

/** Each time the page told main a menu opened (true) or the last one closed (false). */
globalThis.__menuOpen = [];

/** Every notice the shelf page told main it put on screen, in order. */
globalThis.__noticesShown = [];

const nothing = Function.prototype;

const withFallback = (api, fallback) =>
  new Proxy(api, { get: (target, key) => target[key] ?? fallback });

const updateItem = (doc, id, change) => ({
  ...doc,
  items: doc.items.map((item) => (item.id === id ? change(item) : item)),
});

// Attachments removed in details, so ⌘Z can put each back where it was, as main remembers them.
const removedAttachments = new Map();

const attachmentKey = (op) => `${op.id}/${op.attachmentId}`;

/** Whether an entry says anything in words. */
const hasWords = (item) => item.text.trim() !== "";

/** An item's attachments after a removal or a restore, as src/shared/shelf.ts and the controller change them. */
const changeAttachments = (doc, op) =>
  updateItem(doc, op.id, (item) => {
    const list = item.attachments ?? [];

    if (op.type === "removeAttachment") {
      const index = list.findIndex((entry) => entry.id === op.attachmentId);

      // An entry with no words keeps the last thing it holds.
      if (index === -1 || (!hasWords(item) && list.length === 1)) {
        return item;
      }

      removedAttachments.set(attachmentKey(op), {
        attachment: list[index],
        index,
      });

      return { ...item, attachments: list.filter((_, at) => at !== index) };
    }

    const removed = removedAttachments.get(attachmentKey(op));

    if (removed === undefined) {
      return item;
    }

    removedAttachments.delete(attachmentKey(op));

    return {
      ...item,
      attachments: list.toSpliced(
        Math.min(removed.index, list.length),
        0,
        removed.attachment
      ),
    };
  });

/** The operations scenes perform, as src/shared/shelf.ts applies them. */
const applyOp = (doc, op) => {
  switch (op.type) {
    case "removeAttachment":
    case "restoreAttachment": {
      return changeAttachments(doc, op);
    }

    case "toggleDone": {
      return updateItem(doc, op.id, (item) => ({ ...item, done: !item.done }));
    }

    case "toggleStep": {
      return updateItem(doc, op.id, (item) => ({
        ...item,
        steps: item.steps.map((step) =>
          step.id === op.stepId ? { ...step, done: !step.done } : step
        ),
      }));
    }

    case "setColor": {
      return updateItem(doc, op.id, ({ customColor: _replaced, ...item }) =>
        op.color?.startsWith("#") === true
          ? { ...item, customColor: op.color }
          : { ...item, color: op.color }
      );
    }

    case "setDue": {
      return updateItem(doc, op.id, (item) => ({ ...item, due: op.due }));
    }

    case "setSteps": {
      return updateItem(doc, op.id, (item) => ({ ...item, steps: op.steps }));
    }

    case "setAttachmentPins": {
      return updateItem(doc, op.id, (item) => ({
        ...item,
        attachments: (item.attachments ?? []).map((entry) =>
          entry.id === op.attachmentId ? { ...entry, pins: op.pins } : entry
        ),
      }));
    }

    case "editText": {
      return updateItem(doc, op.id, (item) => {
        if (op.text.trim() !== "") {
          return { ...item, text: op.text };
        }

        // Words that say nothing are none on an entry that holds an attachment, and change nothing on one that holds nothing else.
        return (item.attachments ?? []).length === 0
          ? item
          : { ...item, text: "" };
      });
    }

    case "describeWindow": {
      return updateItem(doc, op.id, (item) => ({
        ...item,
        windows: item.windows.map((window) =>
          window.id === op.windowId
            ? { ...window, description: op.description }
            : window
        ),
      }));
    }

    case "setDescription": {
      return updateItem(doc, op.id, (item) => ({
        ...item,
        description: op.description,
      }));
    }

    case "remove": {
      return { ...doc, items: doc.items.filter((item) => item.id !== op.id) };
    }

    case "archive": {
      const archivedAt = new Date().toISOString();

      return {
        ...doc,
        items: doc.items.map((item) =>
          op.ids.includes(item.id) && item.archivedAt === undefined
            ? {
                ...item,
                archivedAt,
                archivedFrom:
                  doc.sections.find((section) => section.id === item.sectionId)
                    ?.name ?? "Inbox",
              }
            : item
        ),
      };
    }

    default: {
      return doc;
    }
  }
};

if (page === "shelf") {
  let view = { discarded: null, notSaved: [], ...data.view };
  // How many files were dropped on items so far, for each one's own id.
  let dropped = 0;

  // What the disk holds: Discard changes puts an item back as it is here.
  const savedDoc = data.savedDoc ?? data.view.doc;

  // A save error outside a read-only session: every change stays unsaved, as main marks it.
  const failing =
    (data.view.status?.saveError ?? null) !== null &&
    data.view.status?.readOnly !== true;

  const markNotSaved = (op) => {
    if (!failing || op.id === undefined) {
      return view.notSaved;
    }

    const others = view.notSaved.filter((entry) => entry.id !== op.id);

    if (op.type === "remove") {
      return others;
    }

    const known = savedDoc.items.some((entry) => entry.id === op.id);

    return view.notSaved.some((entry) => entry.id === op.id)
      ? view.notSaved
      : [...view.notSaved, { id: op.id, undo: known ? "discard" : "delete" }];
  };

  // Main shows an item with its words open for typing, as after a capture or a new window link: the one way an edit starts on the row.
  let shownSeq = 0;

  globalThis.__editOnRow = (id) => {
    shownSeq += 1;
    globalThis.__emit("view", {
      ...view,
      focus: { edit: true, id, seq: 1000 + shownSeq },
    });
  };

  // `echo: "later"` sends the new view a moment after an operation, as main does over IPC; `echo: "held"` holds it until the scene calls `__releaseViews()`, or `__releaseView()` for the oldest one alone; `ipc: true` sends a copy, as IPC's structured clone does.
  const held = [];

  // Main changes the shelf itself, such as a drawing it adds and checks off: the scene's view becomes main's, and later operations build on it.
  globalThis.__mainView = (next) => {
    view = next;
    globalThis.__emit("view", next);
  };

  globalThis.__releaseViews = () => {
    for (const next of held.splice(0)) {
      globalThis.__emit("view", next);
    }
  };

  globalThis.__releaseView = () => {
    const next = held.shift();

    if (next !== undefined) {
      globalThis.__emit("view", next);
    }

    return held.length;
  };

  const echo = (shown) => {
    const next = data.ipc === true ? structuredClone(shown) : shown;

    if (data.echo === "held") {
      held.push(next);
    } else if (data.echo === "later") {
      setTimeout(() => {
        globalThis.__emit("view", next);
      }, 250);
    } else {
      globalThis.__emit("view", next);
    }
  };

  /** Keyboard Shortcuts' keys, as main keeps them: `shortcuts` in a scene's data changes some. */
  const DEFAULT_KEYS = {
    attachFiles: "Shift+CommandOrControl+U",
    captureSelection: "DoubleShift",
    commandPalette: "CommandOrControl+K",
    copyAsList: "Shift+CommandOrControl+C",
    copyDetails: "Alt+CommandOrControl+C",
    description: "CommandOrControl+D",
    due: "Shift+CommandOrControl+D",
    find: "CommandOrControl+F",
    newDrawing: "Alt+CommandOrControl+N",
    newNote: "CommandOrControl+N",
    newSection: "Shift+CommandOrControl+N",
    newWindowLink: "Shift+CommandOrControl+L",
    nextSection: "Alt+CommandOrControl+Down",
    open: "CommandOrControl+O",
    openArchive: "Shift+CommandOrControl+A",
    previousSection: "Alt+CommandOrControl+Up",
    settings: "CommandOrControl+,",
    shortcuts: "CommandOrControl+/",
    steps: "Shift+CommandOrControl+S",
    takeScreenshot: "Shift+CommandOrControl+P",
    toggleShelf: "Control+Alt+S",
  };

  let shortcuts = {
    keys: { ...DEFAULT_KEYS, ...data.shortcuts?.keys },
    unavailable: data.shortcuts?.unavailable ?? [],
  };

  const publishShortcuts = (keys) => {
    shortcuts = { keys, unavailable: [] };
    globalThis.__emit("shortcuts", shortcuts);

    return Promise.resolve({ ok: true });
  };

  /**
   * `copyCompletes`: main checks off the open items a copy took, as Mark as
   * done when copied does. Its view is sent before the copy's answer names
   * them, as over IPC, and the answer lands before the shelf has drawn that
   * view, which IPC doesn't rule out. `"held"` waits for the scene's
   * `__finishCopy()` before either.
   */
  const completing =
    data.copyCompletes === undefined
      ? copied
      : (ids) =>
          // oxlint-disable-next-line promise/avoid-new -- the copy's answer comes after its view, or when the scene lets it go.
          new Promise((resolve) => {
            const finish = () => {
              const completed = ids.filter(
                (id) =>
                  view.doc.items.find((entry) => entry.id === id)?.done ===
                  false
              );

              let { doc } = view;

              for (const id of completed) {
                doc = applyOp(doc, { id, type: "toggleDone" });
              }

              view = { ...view, doc };
              echo(view);
              resolve(
                completed.length === 0 ? { ok: true } : { completed, ok: true }
              );
            };

            if (data.copyCompletes === "held") {
              globalThis.__finishCopy = finish;
            } else {
              finish();
            }
          });

  globalThis.insetShelf = withFallback(
    {
      // Take Screenshot in the note field's "+": the picture the scene gives, else a cancel.
      takeScreenshot: resolved(data.screenshot ?? { message: "", ok: false }),
      getShortcuts: () => Promise.resolve(shortcuts),
      recordingShortcut: logged("recordingShortcut", nothing),
      // Keys another shortcut has are refused, as main refuses them.
      setShortcut: logged("setShortcut", ({ binding, id }) => {
        const holder = Object.entries(shortcuts.keys).find(
          ([other, keys]) => other !== id && keys !== null && keys === binding
        );

        return holder === undefined
          ? publishShortcuts({ ...shortcuts.keys, [id]: binding })
          : Promise.resolve({
              message: `These keys are already used by ${holder[0]}.`,
              ok: false,
            });
      }),
      resetShortcut: logged("resetShortcut", (id) =>
        publishShortcuts(
          id === null
            ? { ...DEFAULT_KEYS }
            : { ...shortcuts.keys, [id]: DEFAULT_KEYS[id] }
        )
      ),
      apply: logged("apply", (op) => {
        globalThis.__applied.push(op);
        view = {
          ...view,
          doc: applyOp(view.doc, op),
          notSaved: markNotSaved(op),
        };
        echo(view);
      }),
      discardChanges: logged("discardChanges", (id) => {
        const before = savedDoc.items.find((entry) => entry.id === id);

        view = {
          ...view,
          discarded: { id, seq: (view.discarded?.seq ?? 0) + 1 },
          doc: updateItem(view.doc, id, (current) => before ?? current),
          notSaved: view.notSaved.filter((entry) => entry.id !== id),
        };
        echo(view);
      }),
      drafts: (count) => {
        globalThis.__drafts.push(count);
      },
      settled: logged("settled", nothing),
      // Counted apart, so scenes that compare what the page asked for stay exact.
      hide: () => {
        globalThis.__hides += 1;
      },
      copy: logged("copy", (id) => completing([id])),
      copyDetails: logged("copyDetails", copied),
      copyList: logged("copyList", completing),
      copyWithLink: logged("copyWithLink", copied),
      copySource: logged("copySource", copied),
      getView: () => Promise.resolve(view),
      // `tutorial`: the in-app tutorial's view for this page; without it the page shows none.
      getTutorial: resolved(data.tutorial),
      tutorial: logged("tutorial", nothing),
      answerQuit: logged("answerQuit", nothing),
      menuOpen: (open) => {
        globalThis.__menuOpen.push(open);
      },
      // A report for the trial log, kept apart, so scenes that compare what the page asked for stay exact.
      noticeShown: (notice) => {
        globalThis.__noticesShown.push(notice);
      },
      linkWindows: logged("linkWindows", nothing),
      newDrawing: logged("newDrawing", nothing),
      newWindowLink: logged("newWindowLink", nothing),
      openArchive: logged("openArchive", nothing),
      openHelp: logged("openHelp", nothing),
      saveScreenshot: logged("saveScreenshot", nothing),
      // `retryWorks`: the disk has room again, so Retry saves every change.
      retrySave: logged("retrySave", () => {
        if (data.retryWorks !== true) {
          return Promise.resolve({
            message: data.view.status?.saveError ?? "",
            ok: false,
          });
        }

        view = {
          ...view,
          notSaved: [],
          status: { ...view.status, saveError: null },
        };
        echo(view);

        return Promise.resolve({ ok: true });
      }),
      on,
      // `openNotice`: main answers the open with this notice, as when a code item's file is gone.
      openLink: logged("openLink", () => {
        if (data?.openNotice !== undefined) {
          globalThis.__emit("notice", data.openNotice);
        }
      }),
      showAttachmentFile: logged("showAttachmentFile", nothing),
      // Attachments: each call logged; files dropped on an item land on it, and the answer names them, as main's does when all of it fits.
      addFilesTo: logged("addFilesTo", ({ id, paths }) => {
        const added = paths.map((file) => {
          dropped += 1;

          return {
            addedAt: "2026-11-25T14:15:00.000Z",
            file: {
              bytes: 4,
              name: file.split("/").at(-1),
              stored: `dropped-${dropped}.bin`,
            },
            id: `00000000-0000-4000-8000-${String(700_000 + dropped).padStart(12, "0")}`,
            kind: "file",
          };
        });

        view = {
          ...view,
          doc: updateItem(view.doc, id, (item) => ({
            ...item,
            attachments: [...(item.attachments ?? []), ...added],
          })),
        };
        echo(view);

        return Promise.resolve({
          attached: added.map((attachment) => attachment.id),
          message: null,
        });
      }),
      newDrawingFor: logged("newDrawingFor", nothing),
      openAttachment: logged("openAttachment", nothing),
      pasteImageTo: logged(
        "pasteImageTo",
        resolved({ attached: [], message: null })
      ),
      // A picture pasted in the list, as a new item; main's notice says how it went.
      pasteImage: logged("pasteImage", nothing),
      // Files dropped or pasted on the shelf, as new items.
      addFiles: logged("addFiles", nothing),
      pickFilesFor: logged("pickFilesFor", nothing),
      startAttachmentDrag: logged("startAttachmentDrag", nothing),
    },
    nothing
  );

  // A scene's `filePaths` gives dropped files a path, as Finder's have; otherwise they have none, as a picture copied from a page.
  // The page hands File objects to the preload, which sends their paths to main's addFiles or addFilesTo, logged as main gets them.
  const pathsOf = (files) =>
    data.filePaths === true
      ? [...files].map((file) => `/Users/anna/Desktop/${file.name}`)
      : [];

  globalThis.insetFiles = {
    add: async (files) => {
      const paths = pathsOf(files);

      if (paths.length === 0) {
        return null;
      }

      await globalThis.insetShelf.addFiles(paths);

      return { count: paths.length, ok: true };
    },
    addTo: async (id, files) => {
      const paths = pathsOf(files);

      return paths.length === 0
        ? null
        : await globalThis.insetShelf.addFilesTo({ id, paths });
    },
  };
}

if (page === "changelog") {
  globalThis.insetChangelog = withFallback(
    {
      close: logged("close", nothing),
      getView: resolved(data.view),
      on,
    },
    nothing
  );
}

if (page === "archive") {
  globalThis.insetArchive = withFallback(
    {
      apply: logged("apply", nothing),
      close: logged("close", nothing),
      copy: logged("copy", copied),
      getView: resolved(data.view),
      menuOpen: (open) => {
        globalThis.__menuOpen.push(open);
      },
      on,
    },
    nothing
  );
}

if (page === "picker") {
  globalThis.insetPicker = withFallback(
    {
      choose: ok,
      getTutorial: resolved(data.tutorial),
      tutorial: logged("tutorial", nothing),
      getView: resolved(data.view),
      on,
      setUpScreenRecording: logged("setUpScreenRecording", nothing),
    },
    nothing
  );
}

if (page === "onboarding") {
  // `setup`: Inset Shelf's own choices; a change is pushed back, as main does.
  // `captureRefused`: main refuses every capture keys choice with this message.
  let setup = {
    capture: "ready",
    captureKeys: "DoubleShift",
    openAtLogin: false,
    practiced: 0,
    shortcutsKeys: "CommandOrControl+/",
    ...data.setup,
  };

  /** The system changes a choice outside the app, as Startup apps can: nothing is pushed. */
  globalThis.__changeSetup = (change) => {
    setup = { ...setup, ...change };
  };

  // While held, reads of the choices wait for `__releaseSetup()`, then answer as the system has them by then.
  let heldReads = null;

  globalThis.__holdSetup = () => {
    heldReads = [];
  };

  globalThis.__releaseSetup = () => {
    const waiting = heldReads ?? [];

    heldReads = null;

    for (const answer of waiting) {
      answer();
    }
  };

  const readSetup = () => {
    if (heldReads === null) {
      return Promise.resolve(setup);
    }

    const { promise, resolve } = Promise.withResolvers();

    heldReads.push(() => {
      resolve(setup);
    });

    return promise;
  };

  globalThis.insetOnboarding = withFallback(
    {
      allow: logged("allow", nothing),
      back: logged("back", nothing),
      chooseCaptureKeys: logged("chooseCaptureKeys", (captureKeys) => {
        if (data.captureRefused !== undefined) {
          return Promise.resolve({ message: data.captureRefused, ok: false });
        }

        setup = { ...setup, captureKeys, practiced: 0 };
        globalThis.__emit("setup", setup);

        return Promise.resolve({ ok: true });
      }),
      finish: logged("finish", nothing),
      fitHeight: nothing,
      getSetup: readSetup,
      getView: resolved(data.view),
      next: logged("next", nothing),
      on,
      practice: logged("practice", nothing),
      reopen: logged("reopen", nothing),
      setOpenAtLogin: logged("setOpenAtLogin", (openAtLogin) => {
        setup = { ...setup, openAtLogin };
        globalThis.__emit("setup", setup);
      }),
      skip: logged("skip", nothing),
      startDrag: logged("startDrag", nothing),
    },
    nothing
  );
}

if (page === "settings") {
  let { view } = data;

  // A change is saved and pushed back, as main does.
  globalThis.insetSettings = withFallback(
    {
      close: logged("close", nothing),
      getView: () => Promise.resolve(view),
      on,
      openPane: logged("openPane", nothing),
      openPrivacyPolicy: logged("openPrivacyPolicy", nothing),
      showDataFolder: logged("showDataFolder", nothing),
      update: (change) => {
        globalThis.__calls.push({ arg: change, call: "update" });
        view = { ...view, settings: { ...view.settings, ...change } };
        globalThis.__emit("view", view);
      },
    },
    nothing
  );
}

if (page === "drawing") {
  globalThis.__dirty = [];
  globalThis.insetDrawing = withFallback(
    {
      // `pictureBytes`: the picture's PNG, so a save can draw the marks into it as main's would.
      getImage:
        data.pictureBytes === true
          ? async () => {
              const picture = await fetch(data.view.image.url);

              return new Uint8Array(await picture.arrayBuffer());
            }
          : resolved(null),
      getView: resolved(data.view),
      menuOpen: (open) => {
        globalThis.__menuOpen.push(open);
      },
      on,
      // `holdSave`: the save waits until the scene calls `__releaseSave()`, then fails as a full disk, so the page stays open.
      save: (drawing) => {
        globalThis.__calls.push({
          arg: {
            copy: drawing.copy,
            forQuit: drawing.forQuit,
            pins: drawing.pins.length,
          },
          call: "save",
        });

        // `saveFails`: main refuses every save with this message.
        if (data.saveFails !== undefined) {
          return Promise.resolve({ message: data.saveFails, ok: false });
        }

        if (data.holdSave !== true) {
          return ok();
        }

        // oxlint-disable-next-line promise/avoid-new -- a save held until the scene lets it go.
        return new Promise((resolve) => {
          globalThis.__releaseSave = () => {
            resolve({ message: "The disk is full.", ok: false });
          };
        });
      },
      // Kept apart from the calls, which the drawing scenes compare whole.
      setDirty: (dirty) => {
        globalThis.__dirty.push(dirty);
      },
    },
    nothing
  );
}

if (page === "toast") {
  globalThis.insetToast = withFallback(
    {
      getView: resolved(data.view),
      hover: nothing,
      on,
      open: logged("open", nothing),
      dismiss: logged("dismiss", nothing),
    },
    nothing
  );
}

if (page === "capture") {
  globalThis.insetCapture = withFallback(
    {
      dismiss: logged("dismiss", nothing),
      fitHeight: nothing,
      getView: resolved(data.view),
      menuOpen: nothing,
      on,
      setHasDraft: nothing,
      submit: logged("submit", ok),
    },
    nothing
  );
  globalThis.insetFiles = { add: () => Promise.resolve(null) };
}

if (page === "screenshot") {
  /** Each time the card told main the pointer or the keyboard is on it (true) or has left (false). */
  globalThis.__hover = [];
  globalThis.insetScreenshot = withFallback(
    {
      addToItem: logged("addToItem", nothing),
      addToShelf: logged("addToShelf", nothing),
      annotate: logged("annotate", nothing),
      copy: logged("copy", nothing),
      dismiss: logged("dismiss", nothing),
      draft: logged("draft", nothing),
      getTutorial: resolved(data.tutorial),
      getView: resolved(data.view),
      hold: logged("hold", nothing),
      hover: (held) => {
        globalThis.__hover.push(held);
      },
      on,
      saveToDownloads: logged("saveToDownloads", nothing),
      startDrag: logged("startDrag", nothing),
      tutorial: logged("tutorial", nothing),
    },
    nothing
  );
}

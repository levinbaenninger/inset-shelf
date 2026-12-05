import type {
  ReleaseNotes,
  ShownHint,
  SpotlightStep,
  TutorialAction,
  TutorialHint,
  TutorialTask,
  TutorialView,
} from "@shared/tutorial";

import { freshRecord } from "./store";
import type { TutorialRecord, TutorialStore } from "./store";
import { compareVersions, releaseBefore, releasesBetween } from "./versions";

/**
 * The app's example items: added on the very first run only, removed on
 * request. `seed` returns their ids.
 */
export interface TutorialExamples {
  /**
   * Adds the example items and returns their ids. A first run whose record
   * failed to save calls it again at the next launch: return the examples
   * already there then, so none is added twice and each can be removed.
   * Find them by an id kept with the app's own data, never by their words:
   * an item the user made must never count as an example.
   */
  readonly seed: () => readonly string[];
  /**
   * Removes the example items; resolves with the ids it did remove. One it
   * couldn't stays an example: still tagged, and offered for removal again.
   */
  readonly remove: (ids: readonly string[]) => Promise<readonly string[]>;
  /** Whether the item is still there; one deleted by hand is no longer an example to show or remove. */
  readonly exists: (id: string) => boolean;
}

/** What's new after an update: the app's version and every release's notes. */
export interface TutorialWhatsNew {
  /** The running version, x.y.z. */
  readonly current: string;
  readonly releases: readonly ReleaseNotes[];
  /** The card's title, "What's new". */
  readonly title: string;
}

export interface TutorialDeps {
  /** Functions, since the texts follow settings such as the user's own shortcuts: read again on every view. */
  readonly tasks: () => readonly TutorialTask[];
  readonly hints: () => readonly TutorialHint[];
  readonly spotlight: readonly SpotlightStep[];
  /** The page that shows the checklist and runs the walkthrough: the app's main window. */
  readonly home: string;
  /** The checklist's title, "Getting started". */
  readonly title: string;
  /** What the checklist says once every task is done. */
  readonly doneText: string;
  readonly store: TutorialStore;
  /** No earlier run left data behind: the examples are added only then. */
  readonly firstRun: () => Promise<boolean>;
  readonly examples: TutorialExamples | null;
  /** Null: the app has no What's new. */
  readonly whatsNew?: TutorialWhatsNew | null;
  /** Whether a page's window is on screen: a hidden window can't show the one hint there may be. */
  readonly pageVisible: (page: string) => boolean;
  /** A hint was drawn, so the app can keep its window up meanwhile (a card that would hide on its own). */
  readonly onHintShown?: (hint: TutorialHint) => void;
  readonly onChange: () => void;
  readonly warn?: (message: string) => void;
}

export interface Tutorial {
  /** Reads the saved state; on the very first run, adds the examples. */
  readonly load: () => Promise<void>;
  readonly view: (page: string) => TutorialView;
  /** The user really did a task, where the app does it: a saved selection, a linked window. */
  readonly complete: (task: string) => void;
  /** What a page asks or reports. */
  readonly act: (page: string, action: TutorialAction) => void;
  /** A window was hidden: a bubble it held lets go. */
  readonly pageClosed: (page: string) => void;
  /** Help › Getting Started: the checklist comes back. */
  readonly showChecklist: () => void;
  /** Done's Show Me Around and Help › Show Me Around. */
  readonly showMeAround: () => void;
  /**
   * Help › What's New: the card comes back, with the releases not yet
   * closed, else the newest release.
   */
  readonly showWhatsNew: () => void;
  readonly walking: () => boolean;
  readonly tips: () => boolean;
  /** Settings › Show tips. */
  readonly setTips: (on: boolean) => void;
  /** Settings › Reset Tutorial: the checklist and hints start over; examples are never added again. */
  readonly reset: () => void;
  /** Resolves once every change so far is made and saved (or failed to save): example removals and saves. */
  readonly settled: () => Promise<void>;
}

type Of<K extends TutorialAction["kind"]> = Extract<
  TutorialAction,
  { readonly kind: K }
>;

type Active =
  | (ShownHint & { readonly page: string; readonly shown: boolean })
  | null;

export const createTutorial = (deps: TutorialDeps): Tutorial => {
  let saved: TutorialRecord = freshRecord();
  let active: Active = null;

  let walk: {
    readonly seq: number;
    readonly steps: readonly SpotlightStep[];
  } | null = null;

  let walkSeq = 0;
  // The checklist says "all done" from the moment the last task is done until it is closed.
  let celebrating = false;
  // What's new shows the releases after this one, while open; set at load or by Help › What's New.
  let notesSince: string | null = null;
  let notesRequest = 0;

  const taskList = (): readonly TutorialTask[] => deps.tasks();

  const hintList = (): readonly TutorialHint[] => deps.hints();

  // Ids never change; only the texts do.
  const tasks = {
    get: (id: string) => taskList().find((task) => task.id === id),
    has: (id: string) => taskList().some((task) => task.id === id),
  };

  const hints = {
    get: (id: string) => hintList().find((hint) => hint.id === id),
  };

  const write = async (): Promise<void> => {
    try {
      await deps.store.write(saved);
    } catch (error) {
      deps.warn?.(
        `Tutorial not saved: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  // One save at a time: on Windows an atomic write that overlaps another fails (EPERM), and the newer state was lost.
  // A change made meanwhile is saved once the running save is done, as the state is then.
  let saving: Promise<void> | null = null;
  let removing: Promise<void> | null = null;
  let saveAgain = false;

  const flush = async (): Promise<void> => {
    saveAgain = false;
    await write();

    if (saveAgain) {
      await flush();
    }
  };

  const persist = (): void => {
    if (saving !== null) {
      saveAgain = true;

      return;
    }

    saving = flush().finally(() => {
      saving = null;
    });
  };

  const change = (next: Partial<TutorialRecord>): void => {
    saved = { ...saved, ...next };
    persist();
  };

  const allDone = (): boolean =>
    taskList().every((task) => saved.done.includes(task.id));

  /** A hint is offered while tips are on, it hasn't been seen, and its task isn't done. */
  const offered = (hint: TutorialHint): boolean =>
    saved.tips &&
    !saved.seen.includes(hint.id) &&
    (hint.task === null || !saved.done.includes(hint.task));

  /** The bubble lets go of a page that isn't on screen any more. */
  const settleActive = (): void => {
    if (active !== null && !deps.pageVisible(active.page)) {
      active = null;
    }
  };

  const notes = deps.whatsNew ?? null;

  const notesShown = (): readonly ReleaseNotes[] =>
    notes === null || notesSince === null
      ? []
      : releasesBetween(notes.releases, notesSince, notes.current);

  const whatsNewView = (): TutorialView["whatsNew"] => {
    const releases = notesShown();

    if (notes === null || releases.length === 0) {
      return null;
    }

    return {
      collapsed: saved.notesFolded === notes.current,
      releases: releases.map(({ changes, version }) => ({ changes, version })),
      request: notesRequest,
      title: notes.title,
      tour: releases.some((each) => each.spotlight.length > 0),
    };
  };

  /** The walk of every shown release's new controls, newest first; a step in two releases shows once. */
  const notesTour = (): readonly SpotlightStep[] => {
    const seen = new Set<string>();

    return notesShown()
      .flatMap((each) => each.spotlight)
      .filter((step) => {
        if (seen.has(step.id)) {
          return false;
        }

        seen.add(step.id);

        return true;
      });
  };

  const startWalk = (steps: readonly SpotlightStep[]): void => {
    walkSeq += 1;
    walk = { seq: walkSeq, steps };
    // The walkthrough takes the stage: a bubble showing now goes, and a hint not yet drawn can come back later.
    active = null;
    deps.onChange();
  };

  /** At load: the releases since the one last seen, when there are any and tips are on. */
  const loadNotes = (): void => {
    if (notes === null) {
      return;
    }

    // A record from before What's new: it updated to this release, which is the one to show.
    const since =
      saved.notesSeen ?? releaseBefore(notes.releases, notes.current);

    if (
      saved.tips &&
      releasesBetween(notes.releases, since, notes.current).length > 0
    ) {
      notesSince = since;

      return;
    }

    // Nothing to show, or tips are off: this release counts as seen, so turning tips on later doesn't bring it up.
    if (
      saved.notesSeen === undefined ||
      compareVersions(saved.notesSeen, notes.current) < 0
    ) {
      change({ notesSeen: notes.current });
    }
  };

  const examplesShown = (): readonly string[] =>
    deps.examples === null
      ? []
      : saved.examples.filter((id) => deps.examples?.exists(id) === true);

  const view = (page: string): TutorialView => {
    settleActive();

    const home = page === deps.home;
    const complete = allDone();

    const whatsNew = home ? whatsNewView() : null;

    // One card at a time: What's new comes first, and the checklist is back as it was once it closes.
    const checklistOpen =
      home &&
      whatsNew === null &&
      !saved.checklistClosed &&
      (complete ? celebrating : true);

    return {
      active:
        active?.page === page
          ? {
              anchor: active.anchor,
              id: active.id,
              kind: active.kind,
              placement: active.placement,
              text: active.text,
              title: active.title,
            }
          : null,
      busy: walk !== null || (active !== null && active.page !== page),
      checklist: checklistOpen
        ? {
            collapsed: saved.collapsed,
            complete,
            doneText: deps.doneText,
            done: taskList().filter((task) => saved.done.includes(task.id))
              .length,
            examples: examplesShown().length > 0,
            tasks: taskList().map((task) => ({
              ...task,
              done: saved.done.includes(task.id),
            })),
            title: deps.title,
            total: taskList().length,
          }
        : null,
      examples: examplesShown(),
      hints: hintList().filter((hint) => hint.page === page && offered(hint)),
      spotlight:
        home && walk !== null ? { seq: walk.seq, steps: walk.steps } : null,
      whatsNew,
    };
  };

  const requestHint = (id: string): void => {
    const hint = hints.get(id);

    settleActive();

    if (
      hint === undefined ||
      !offered(hint) ||
      active !== null ||
      walk !== null ||
      !deps.pageVisible(hint.page)
    ) {
      return;
    }

    active = {
      anchor: hint.anchor,
      id: hint.id,
      kind: "hint",
      page: hint.page,
      placement: hint.placement,
      shown: false,
      text: hint.text,
      title: hint.title,
    };
    deps.onChange();
  };

  const markSeen = (id: string): void => {
    if (!saved.seen.includes(id)) {
      change({ seen: [...saved.seen, id] });
    }
  };

  const handlers = {
    collapse: (_page: string, action: Of<"collapse">) => {
      change({ collapsed: action.collapsed });
      deps.onChange();
    },
    collapseWhatsNew: (_page: string, action: Of<"collapseWhatsNew">) => {
      // Only this release's card stays folded: the next release's opens unfolded.
      change({
        notesFolded:
          action.collapsed && notes !== null ? notes.current : undefined,
      });

      deps.onChange();
    },
    dismissWhatsNew: () => {
      if (notes === null || notesSince === null) {
        return;
      }

      notesSince = null;

      if (
        saved.notesSeen === undefined ||
        compareVersions(saved.notesSeen, notes.current) < 0
      ) {
        change({ notesSeen: notes.current });
      }

      deps.onChange();
    },
    dismissChecklist: () => {
      if (allDone()) {
        change({ celebrated: true });
      } else {
        change({ checklistClosed: true });
      }

      celebrating = false;

      if (active?.kind === "task") {
        active = null;
      }

      deps.onChange();
    },
    dismissHint: (page: string, action: Of<"dismissHint">) => {
      if (active?.id === action.id && active.page === page) {
        // A hint is seen once drawn (hintShown); one let go before that, because its control went away, comes back later.
        if (active.kind === "hint" && active.shown) {
          markSeen(active.id);
        }

        active = null;
        deps.onChange();
      }
    },
    hintShown: (page: string, action: Of<"hintShown">) => {
      const hint = hints.get(action.id);

      if (
        active?.kind === "hint" &&
        active.id === action.id &&
        active.page === page &&
        hint !== undefined
      ) {
        active = { ...active, shown: true };
        markSeen(action.id);
        deps.onHintShown?.(hint);
      }
    },
    removeExamples: () => {
      const ids = examplesShown();
      const { examples } = deps;

      if (ids.length === 0 || examples === null || removing !== null) {
        return;
      }

      // Each id stays an example until the app has removed it: one still being removed, or that failed, keeps its tag.
      removing = (async () => {
        let removed: readonly string[] = [];

        try {
          removed = await examples.remove(ids);
        } catch (error) {
          deps.warn?.(
            `Examples not removed: ${error instanceof Error ? error.message : String(error)}`
          );
        }

        const gone = new Set(removed);

        change({ examples: saved.examples.filter((id) => !gone.has(id)) });
        deps.onChange();
      })().finally(() => {
        removing = null;
      });
    },
    requestHint: (page: string, action: Of<"requestHint">) => {
      if (hints.get(action.id)?.page === page) {
        requestHint(action.id);
      }
    },
    spotlightDone: (page: string) => {
      if (page === deps.home && walk !== null) {
        walk = null;
        deps.onChange();
      }
    },
    whatsNewTour: (page: string) => {
      const steps = notesTour();

      if (page === deps.home && steps.length > 0) {
        startWalk(steps);
      }
    },
    taskHint: (page: string, action: Of<"taskHint">) => {
      const task = tasks.get(action.id);

      if (task === undefined || walk !== null || page !== deps.home) {
        return;
      }

      active = {
        anchor: task.anchor ?? `task-${task.id}`,
        id: task.id,
        kind: "task",
        page: deps.home,
        placement: "below",
        shown: true,
        text: task.how,
        title: task.title,
      };
      deps.onChange();
    },
  };

  const act = (page: string, action: TutorialAction): void => {
    switch (action.kind) {
      case "collapse": {
        handlers.collapse(page, action);
        break;
      }

      case "dismissChecklist": {
        handlers.dismissChecklist();
        break;
      }

      case "dismissHint": {
        handlers.dismissHint(page, action);
        break;
      }

      case "hintShown": {
        handlers.hintShown(page, action);
        break;
      }

      case "removeExamples": {
        handlers.removeExamples();
        break;
      }

      case "requestHint": {
        handlers.requestHint(page, action);
        break;
      }

      case "spotlightDone": {
        handlers.spotlightDone(page);
        break;
      }

      case "taskHint": {
        handlers.taskHint(page, action);
        break;
      }

      case "collapseWhatsNew": {
        handlers.collapseWhatsNew(page, action);
        break;
      }

      case "dismissWhatsNew": {
        handlers.dismissWhatsNew();
        break;
      }

      case "whatsNewTour": {
        handlers.whatsNewTour(page);
        break;
      }

      default: {
        break;
      }
    }
  };

  return {
    act,
    complete: (id) => {
      if (!tasks.has(id) || saved.done.includes(id)) {
        return;
      }

      change({ done: [...saved.done, id] });

      // Doing it answers its how-to, and any hint about it.
      if (
        active !== null &&
        (active.kind === "task"
          ? active.id === id
          : hints.get(active.id)?.task === id)
      ) {
        active = null;
      }

      if (allDone() && !saved.celebrated) {
        // Said once: the next launch doesn't show it again.
        celebrating = true;
        change({ celebrated: true });
      }

      deps.onChange();
    },
    load: async () => {
      const read = await deps.store.read();

      if (read !== null) {
        saved = read;
        loadNotes();

        return;
      }

      const first = await deps.firstRun();
      const ids = first && deps.examples !== null ? deps.examples.seed() : [];

      // A damaged or missing file after the first run never adds the examples again.
      // A fresh install has nothing new to hear about: Getting started covers it all.
      saved = { ...freshRecord(), examples: [...ids], examplesSeeded: true };

      if (first && notes !== null) {
        saved = { ...saved, notesSeen: notes.current };
      }

      persist();

      // An install that ran before, without a record it can read, hears about this release as one from before What's new does.
      if (!first) {
        loadNotes();
      }
    },
    pageClosed: (page) => {
      if (active?.page === page) {
        active = null;
        deps.onChange();
      }

      if (page === deps.home && walk !== null) {
        walk = null;
        deps.onChange();
      }
    },
    reset: () => {
      // What's new isn't part of the tutorial to start over: the releases seen stay seen.
      saved = {
        ...freshRecord(),
        examples: saved.examples,
        examplesSeeded: saved.examplesSeeded,
        notesFolded: saved.notesFolded,
        notesSeen: saved.notesSeen,
      };
      celebrating = false;
      active = null;
      persist();
      deps.onChange();
    },
    settled: async () => {
      await removing;
      await saving;
    },
    setTips: (on) => {
      change({ tips: on });

      if (!on && active?.kind === "hint") {
        active = null;
      }

      deps.onChange();
    },
    showChecklist: () => {
      change({ checklistClosed: false });
      celebrating = allDone();
      deps.onChange();
    },
    showMeAround: () => {
      startWalk(deps.spotlight);
    },
    showWhatsNew: () => {
      const newest =
        notes === null
          ? undefined
          : releasesBetween(notes.releases, "0.0.0", notes.current)[0];

      if (notes === null || newest === undefined) {
        return;
      }

      const seen = saved.notesSeen ?? notes.current;

      // The releases not yet closed, else the newest one there is.
      notesSince =
        releasesBetween(notes.releases, seen, notes.current).length > 0
          ? seen
          : releaseBefore(notes.releases, newest.version);

      notesRequest += 1;

      if (saved.notesFolded !== undefined) {
        change({ notesFolded: undefined });
      }

      deps.onChange();
    },
    tips: () => saved.tips,
    view,
    walking: () => walk !== null,
  };
};

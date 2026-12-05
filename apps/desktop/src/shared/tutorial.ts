/**
 * The in-app tutorial's shared types: part of the portable kit with
 * src/main/tutorial/ and src/renderer/tutorial/. It imports nothing from
 * the rest of the app. An app describes its tutorial as plain data (tasks,
 * hints, spotlight steps) and marks the real controls they point at with
 * `data-coach="<anchor id>"`.
 */
import { z } from "zod";

/** Task, hint, step and anchor ids: short, lowercase, dashed. */
export const CoachIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/u);

/** One thing to learn by doing, on the Getting started checklist. */
export interface TutorialTask {
  readonly id: string;
  readonly title: string;
  /** The real shortcut or gesture, as the system writes it (⇧ ⇧, ⇧⌘4); null when it has none. */
  readonly keys: string | null;
  /** Shown in a bubble when the task is clicked: how to do it. */
  readonly how: string;
  /** The control that bubble points at, on the checklist's page; null points at the task's own row. */
  readonly anchor: string | null;
}

/**
 * Where a bubble goes beside its anchor. `inside` overlaps it, for an anchor
 * that fills its window, and goes away once the pointer moves onto the
 * anchor, so it never hides the controls it describes.
 */
export type BubblePlacement = "below" | "above" | "inside";

/** A one-time hint: shown the first time its anchor is on screen, then never again. */
export interface TutorialHint {
  readonly id: string;
  /** The window it shows in, as the app names its pages. */
  readonly page: string;
  readonly anchor: string;
  readonly title: string | null;
  readonly text: string;
  readonly placement: BubblePlacement;
  /** A task that, once done, makes the hint moot: it is no longer offered, and goes away if showing. */
  readonly task: string | null;
}

/** One stop of the spotlight walkthrough. A step whose anchor isn't on screen is skipped. */
export interface SpotlightStep {
  readonly id: string;
  readonly anchor: string;
  readonly title: string;
  readonly text: string;
}

/**
 * What kind of change it is, so the important ones stand out: something new
 * to try, something that works better, or a fix or security change most
 * people won't notice.
 */
export type ReleaseChangeKind = "feature" | "improvement" | "fix" | "security";

/** One change a release brings, as the What's new card lists it. */
export interface ReleaseChange {
  readonly kind: ReleaseChangeKind;
  readonly title: string;
  readonly text: string;
  /**
   * The codes of the feedback that asked for it. Each app knows only the
   * codes it sent, so the codes say nothing about who sent them.
   */
  readonly requestedBy?: readonly string[];
}

/** Who asked for a change: this person, with what they wrote, or other people. */
export type ReleaseChangeAsk =
  | { readonly by: "you"; readonly notes: readonly string[] }
  | { readonly by: "others" };

/** A change as the What's new card and the Changelog show it: who asked for it, in place of the codes. */
export interface ShownReleaseChange extends Omit<ReleaseChange, "requestedBy"> {
  readonly ask?: ReleaseChangeAsk;
}

export interface ShownRelease {
  readonly version: string;
  readonly changes: readonly ShownReleaseChange[];
}

/**
 * The releases as a page shows them. `yours` gives what this person wrote
 * with a feedback code, or undefined when the code isn't theirs; without it,
 * every change with codes was asked for by others. The codes themselves stay
 * in this process.
 */
export const showReleases = (
  releases: readonly Pick<ReleaseNotes, "version" | "changes">[],
  yours?: (code: string) => string | undefined
): readonly ShownRelease[] =>
  releases.map(({ changes, version }) => ({
    changes: changes.map(({ requestedBy = [], ...change }) => {
      const notes = [
        ...new Set(
          requestedBy.flatMap((code) => {
            const note = yours?.(code);

            return note === undefined ? [] : [note];
          })
        ),
      ];

      if (notes.length > 0) {
        return { ...change, ask: { by: "you", notes } };
      }

      return requestedBy.length > 0
        ? { ...change, ask: { by: "others" } }
        : change;
    }),
    version,
  }));

/** The kinds in the order they are shown, with their heading; `minor` ones are shown quieter. */
export const RELEASE_CHANGE_KINDS: readonly {
  readonly kind: ReleaseChangeKind;
  readonly label: string;
  readonly minor: boolean;
}[] = [
  { kind: "feature", label: "New", minor: false },
  { kind: "improvement", label: "Improved", minor: false },
  { kind: "fix", label: "Fixed", minor: true },
  { kind: "security", label: "Security & privacy", minor: true },
];

export interface ReleaseChangeGroup {
  readonly kind: ReleaseChangeKind;
  readonly label: string;
  readonly minor: boolean;
  readonly changes: readonly ShownReleaseChange[];
}

/** A release's changes by kind, in RELEASE_CHANGE_KINDS order, each in the order written; kinds without a change are left out. */
export const groupReleaseChanges = (
  changes: readonly ShownReleaseChange[]
): readonly ReleaseChangeGroup[] =>
  RELEASE_CHANGE_KINDS.flatMap((each) => {
    const of = changes.filter((change) => change.kind === each.kind);

    return of.length === 0 ? [] : [{ ...each, changes: of }];
  });

/**
 * One release's What's new: what changed, and a short spotlight walk of the
 * new controls. Every release has one; a test holds the app's version to it.
 */
export interface ReleaseNotes {
  /** Plain x.y.z, as package.json writes it. */
  readonly version: string;
  readonly changes: readonly ReleaseChange[];
  /** The new controls, on the home page; empty when the release has none to point at. */
  readonly spotlight: readonly SpotlightStep[];
}

const COUNTED: Record<ReleaseChangeKind, readonly [string, string]> = {
  feature: ["new feature", "new features"],
  fix: ["fix", "fixes"],
  improvement: ["improvement", "improvements"],
  security: ["security change", "security changes"],
};

/** What groups of changes hold, in words: "2 fixes and 1 security change". */
export const countReleaseChanges = (
  groups: readonly ReleaseChangeGroup[]
): string => {
  const parts = groups.map((group) => {
    const [one, many] = COUNTED[group.kind];

    return `${group.changes.length} ${group.changes.length === 1 ? one : many}`;
  });

  return parts.length <= 1
    ? parts.join("")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
};

/** The What's new card: every release since the one last seen, newest first. */
export interface WhatsNewView {
  readonly title: string;
  readonly releases: readonly ShownRelease[];
  /** Show Me runs the releases' walk: there are steps to show. */
  readonly tour: boolean;
  readonly collapsed: boolean;
  /**
   * Changes each time Help › What's New asks for the card: the page brings
   * it into view then, out of a search or details. 0 when it opened by itself.
   */
  readonly request: number;
}

export interface ChecklistTaskView extends TutorialTask {
  readonly done: boolean;
}

export interface ChecklistView {
  readonly title: string;
  readonly tasks: readonly ChecklistTaskView[];
  readonly done: number;
  readonly total: number;
  /** Every task done: the card says so, once, until it is closed. */
  readonly complete: boolean;
  /** What the card says then: where to bring it back from, in the app's words. */
  readonly doneText: string;
  readonly collapsed: boolean;
  /** Example items are on the shelf, so the card's menu offers to remove them. */
  readonly examples: boolean;
}

/** The bubble showing now: a one-time hint, or a task's how-to. */
export interface ShownHint {
  readonly kind: "hint" | "task";
  readonly id: string;
  readonly anchor: string;
  readonly title: string | null;
  readonly text: string;
  readonly placement: BubblePlacement;
}

/** What one page of the app sees of the tutorial. */
export interface TutorialView {
  /** Hints this page may ask to show, once their anchor is on screen; empty with tips off. */
  readonly hints: readonly TutorialHint[];
  /** The one bubble showing anywhere, when it is on this page. */
  readonly active: ShownHint | null;
  /** A bubble shows on another page, or the walkthrough runs: this page asks for no hint. */
  readonly busy: boolean;
  /** The checklist, on the page that has it; null when closed, or while What's new shows. */
  readonly checklist: ChecklistView | null;
  /** What's new after an update, on the page that has the checklist; null when closed. */
  readonly whatsNew: WhatsNewView | null;
  /** The walkthrough, on the page that runs it; `seq` changes with every start. */
  readonly spotlight: {
    readonly seq: number;
    readonly steps: readonly SpotlightStep[];
  } | null;
  /** Ids of the example items, which the page tags as examples. */
  readonly examples: readonly string[];
}

/** No tutorial: what a page shows before the first view arrives, or in a harness without one. */
export const NO_TUTORIAL: TutorialView = {
  active: null,
  busy: false,
  checklist: null,
  examples: [],
  hints: [],
  spotlight: null,
  whatsNew: null,
};

/** What a page tells main: every input is validated, as with any contract. */
export const TutorialActionSchema = z.discriminatedUnion("kind", [
  /** A hint's anchor is on screen and nothing else is showing: may it show? */
  z.object({ id: CoachIdSchema, kind: z.literal("requestHint") }),
  /** The bubble was drawn: the hint is seen and never comes back. */
  z.object({ id: CoachIdSchema, kind: z.literal("hintShown") }),
  /** Got it, Escape, a click elsewhere, or using the control. */
  z.object({ id: CoachIdSchema, kind: z.literal("dismissHint") }),
  /** A checklist task was clicked: its how-to. Clicking never ticks it off. */
  z.object({ id: CoachIdSchema, kind: z.literal("taskHint") }),
  z.object({ collapsed: z.boolean(), kind: z.literal("collapse") }),
  z.object({ kind: z.literal("dismissChecklist") }),
  z.object({ kind: z.literal("removeExamples") }),
  z.object({ kind: z.literal("spotlightDone") }),
  z.object({ collapsed: z.boolean(), kind: z.literal("collapseWhatsNew") }),
  /** What's new's close button: it doesn't come back by itself until the next update. */
  z.object({ kind: z.literal("dismissWhatsNew") }),
  /** What's new's Show Me: the walk of the new controls. */
  z.object({ kind: z.literal("whatsNewTour") }),
]);

export type TutorialAction = z.output<typeof TutorialActionSchema>;

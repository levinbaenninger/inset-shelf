import { Cancel01Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@inset/ui/components/button";
import { cn } from "@inset/ui/lib/utils";
import { INITIAL_TAP_STATES, stepTaps } from "@shared/double-tap";
import {
  recordPress,
  SHORTCUT_IDS,
  SHORTCUTS,
  tapBinding,
} from "@shared/keybindings";
import type { ShortcutId } from "@shared/keybindings";
import { shortcutSheet } from "@shared/shortcuts";
import type { ShortcutRow } from "@shared/shortcuts";
import { Dialog } from "radix-ui";
import { Fragment, useEffect, useEffectEvent, useState } from "react";

import { holdMenuOpen } from "@/lib/menu-keys";
import { shelfBridge } from "@/shared/bridge";
import { isMac } from "@/shared/platform";

import { useShortcutsView } from "./use-shortcuts";

const api = shelfBridge();

/** A message under a row: why its keys were refused, or that another app holds them. */
interface RowProblem {
  /** Null when the message is about the whole list (Reset All). */
  readonly id: ShortcutId | null;
  readonly message: string;
}

const recordingHint = (id: ShortcutId): string =>
  SHORTCUTS[id].scope === "global"
    ? `Press the new keys, or tap ${isMac ? "⇧, ⌃, ⌥ or ⌘" : "Shift, Ctrl or Alt"} twice. Esc cancels, ${isMac ? "⌫" : "Backspace"} removes the shortcut.`
    : `Press the new keys with ${isMac ? "⌘" : "Ctrl"}. Esc cancels, ${isMac ? "⌫" : "Backspace"} removes the shortcut.`;

/**
 * Listens for the new keys while a row records: every key press goes to
 * the recorder and nowhere else (not the shelf, its menus or the dialog's
 * Escape). Main lets go of its global keys and the menu bar's meanwhile,
 * so they reach the page too. Leaving the window stops recording.
 */
const useRecorder = (
  id: ShortcutId | null,
  onKeys: (id: ShortcutId, binding: string | null) => void,
  onStop: () => void
): void => {
  const keys = useEffectEvent(onKeys);
  const stop = useEffectEvent(onStop);

  useEffect(() => {
    const listen = (target: ShortcutId): (() => void) => {
      const { scope } = SHORTCUTS[target];
      const release = holdMenuOpen();
      let taps = INITIAL_TAP_STATES;

      api.recordingShortcut(true);

      const onKey = (event: KeyboardEvent): void => {
        event.preventDefault();
        event.stopPropagation();

        if (event.isComposing) {
          return;
        }

        if (scope === "global") {
          const step = stepTaps(taps, {
            at: event.timeStamp,
            code: event.code,
            type: event.type === "keydown" ? "down" : "up",
          });

          ({ states: taps } = step);

          if (step.fired !== null) {
            keys(target, tapBinding(step.fired));

            return;
          }
        }

        if (event.type !== "keydown" || event.repeat) {
          return;
        }

        const recorded = recordPress(event, scope, isMac);

        if (recorded.kind === "cancel") {
          stop();
        } else if (recorded.kind === "remove") {
          keys(target, null);
        } else if (recorded.kind === "keys") {
          keys(target, recorded.binding);
        }
      };

      window.addEventListener("keydown", onKey, true);
      window.addEventListener("keyup", onKey, true);
      window.addEventListener("blur", stop);

      return () => {
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("keyup", onKey, true);
        window.removeEventListener("blur", stop);
        release();
        api.recordingShortcut(false);
      };
    };

    return id === null ? undefined : listen(id);
  }, [id]);
};

type KeyButtonState =
  | "default"
  | "changed"
  | "removed"
  | "unavailable"
  | "recording";

const KEY_BUTTON_TONE: Readonly<Record<KeyButtonState, string>> = {
  changed:
    "border-pin/85 bg-pin/14 text-pin-ink hover:border-pin hover:bg-pin/20 dark:bg-pin/22 dark:hover:bg-pin/28",
  default:
    "bg-foreground/4 dark:bg-foreground/8 border-foreground/45 hover:border-foreground/70 hover:bg-foreground/8 dark:hover:bg-foreground/14 text-foreground",
  recording:
    "border-pin bg-pin/14 text-pin-ink ring-pin/30 dark:bg-pin/22 ring-2",
  removed:
    "border-foreground/45 text-muted-foreground hover:border-foreground/70 hover:text-foreground border-dashed bg-transparent font-normal",
  unavailable:
    "border-destructive/75 bg-destructive/10 text-destructive hover:border-destructive dark:bg-destructive/18",
};

/** Precedence: recording > unavailable > removed (also changed) > changed > default. */
const keyButtonState = (flags: {
  readonly changed: boolean;
  readonly recording: boolean;
  readonly removed: boolean;
  readonly unavailable: boolean;
}): KeyButtonState => {
  if (flags.recording) {
    return "recording";
  }

  if (flags.unavailable) {
    return "unavailable";
  }

  if (flags.removed) {
    return "removed";
  }

  return flags.changed ? "changed" : "default";
};

const KeyButtonContent = ({
  keys,
  recording,
}: {
  readonly keys: readonly string[];
  readonly recording: boolean;
}) => {
  if (recording) {
    return <span>Press keys…</span>;
  }

  if (keys.length === 0) {
    return <span>None</span>;
  }

  return keys.map((key) => (
    <kbd className="font-sans" key={key}>
      {key}
    </kbd>
  ));
};

/** A row the user can change: its keys sit inside a bordered button that records new ones. */
const EditableRow = ({
  changed,
  onRecord,
  onReset,
  problem,
  recording,
  row,
  unavailable,
  id,
}: {
  readonly row: ShortcutRow;
  readonly id: ShortcutId;
  readonly recording: boolean;
  readonly changed: boolean;
  readonly unavailable: boolean;
  readonly problem: string | null;
  readonly onRecord: () => void;
  readonly onReset: () => void;
}) => {
  const removed = row.keys.length === 0;
  const now = removed ? "none" : row.keys.join(" or ");

  return (
    <div
      className="border-foreground/[0.06] flex flex-col border-b py-1.5 last:border-b-0"
      data-shortcut={id}
    >
      <div className="flex min-h-7 items-center gap-3">
        <dt className="text-foreground min-w-0 flex-1 text-sm leading-snug">
          {row.label}
        </dt>
        <dd className="flex shrink-0 items-center gap-1">
          {changed && !recording ? (
            <Button
              aria-label={`Reset ${row.label} to its default`}
              onClick={onReset}
              size="icon-xs"
              title="Reset to default"
              variant="ghost"
            >
              <HugeiconsIcon icon={Undo02Icon} />
            </Button>
          ) : null}
          <button
            aria-label={
              recording
                ? `Recording new keys for ${row.label}`
                : `Change the keys for ${row.label}, now ${now}`
            }
            aria-pressed={recording}
            className={cn(
              "focus-visible:ring-ring/50 inline-flex h-6 min-w-8 shrink-0 items-center justify-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2",
              KEY_BUTTON_TONE[
                keyButtonState({ changed, recording, removed, unavailable })
              ]
            )}
            onClick={onRecord}
            type="button"
          >
            <KeyButtonContent keys={row.keys} recording={recording} />
          </button>
        </dd>
      </div>
      {recording ? (
        <p className="text-muted-foreground pt-1 pb-0.5 text-xs leading-snug">
          {recordingHint(id)}
        </p>
      ) : null}
      {problem === null ? null : (
        <p
          className="text-destructive pt-1 pb-0.5 text-xs leading-snug"
          role="alert"
        >
          {problem}
        </p>
      )}
    </div>
  );
};

/** A built-in shortcut: plain muted text with no button box, so it reads as fixed at a glance. */
const FixedRow = ({ row }: { readonly row: ShortcutRow }) => {
  // Pairs (← · Esc, L · A) take a dot; longer groups (the four nudge arrows) stay compact without dots.
  const dotBetween = row.keys.length === 2;

  return (
    <div className="border-foreground/[0.06] flex min-h-7 items-center gap-3 border-b py-1.5 last:border-b-0">
      <dt className="text-muted-foreground min-w-0 flex-1 text-sm leading-snug">
        {row.label}
      </dt>
      <dd className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
        {row.keys.map((key, index) => (
          <Fragment key={key}>
            {dotBetween && index > 0 ? (
              <span aria-hidden="true" className="text-muted-foreground/45">
                ·
              </span>
            ) : null}
            <kbd className="font-sans font-normal whitespace-nowrap select-none">
              {key}
            </kbd>
          </Fragment>
        ))}
      </dd>
    </div>
  );
};

/**
 * Keyboard Shortcuts (⌘/, Ctrl+/ on Windows): every key the shelf answers,
 * as this system writes it, over the shelf. A click on a shortcut's keys
 * records new ones, so a shortcut another app also uses can move; Reset
 * puts one back and Reset All every one. Escape closes it.
 */
export const ShortcutSheet = ({
  onOpenChange,
  open,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) => {
  const view = useShortcutsView();
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [problem, setProblem] = useState<RowProblem | null>(null);
  const [wasOpen, setWasOpen] = useState(open);

  // Recording ends as the sheet closes, however it closes: New Note closes it from outside.
  if (open !== wasOpen) {
    setWasOpen(open);

    if (!open) {
      setRecording(null);
      setProblem(null);
    }
  }

  const changedIds = SHORTCUT_IDS.filter(
    (id) => view.keys[id] !== SHORTCUTS[id].default
  );

  const stopRecording = (): void => {
    setRecording(null);
  };

  const save = (id: ShortcutId, binding: string | null): void => {
    void (async () => {
      const result = await api.setShortcut({ binding, id });

      if (result.ok) {
        setProblem(null);
        setRecording(null);
      } else {
        // Recording goes on, so other keys can be tried at once.
        setProblem({ id, message: result.message });
      }
    })();
  };

  const reset = (id: ShortcutId | null): void => {
    setRecording(null);
    void (async () => {
      const result = await api.resetShortcut(id);

      setProblem(result.ok ? null : { id, message: result.message });
    })();
  };

  useRecorder(recording, save, stopRecording);

  const problemFor = (id: ShortcutId): string | null => {
    if (problem?.id === id) {
      return problem.message;
    }

    return view.unavailable.includes(id)
      ? "Another app already uses these keys, so they do nothing. Choose other keys."
      : null;
  };

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className="data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 fixed inset-0 z-50 bg-black/40 duration-100" />
        <Dialog.Content
          aria-describedby={undefined}
          // The sheet itself takes focus and scrolls, so the arrow keys move through it; Escape or the button closes.
          onOpenAutoFocus={(event) => {
            event.preventDefault();

            if (event.currentTarget instanceof HTMLElement) {
              event.currentTarget.focus();
            }
          }}
          // Escape while recording only stops recording (the recorder hears it first).
          onEscapeKeyDown={(event) => {
            if (recording !== null) {
              event.preventDefault();
            }
          }}
          className="bg-popover text-popover-foreground ring-foreground/10 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 shelf-list fixed inset-2 z-50 flex flex-col overflow-y-auto rounded-xl shadow-lg ring-1 duration-100 outline-none"
        >
          <div className="bg-popover sticky top-0 z-10 flex h-11 shrink-0 items-center gap-1 border-b pr-1.5 pl-3.5">
            <Dialog.Title className="flex-1 text-sm font-medium">
              Keyboard Shortcuts
            </Dialog.Title>
            <Button
              disabled={changedIds.length === 0}
              onClick={() => {
                reset(null);
              }}
              size="xs"
              variant="ghost"
            >
              Reset All
            </Button>
            <Dialog.Close asChild>
              <Button aria-label="Close" size="icon-sm" variant="ghost">
                <HugeiconsIcon icon={Cancel01Icon} />
              </Button>
            </Dialog.Close>
          </div>
          <div className="px-3.5 pt-2 pb-4">
            {problem?.id === null && (
              <p
                className="text-destructive pt-1 text-xs leading-snug"
                role="alert"
              >
                {problem.message}
              </p>
            )}
            <p className="text-muted-foreground pt-1 pb-2 text-xs leading-snug">
              Click a boxed key to change it. Plain keys are built in.
            </p>
            {shortcutSheet(isMac, view.keys).map((group) => {
              const isGlobal =
                group.rows.length > 0 &&
                group.rows.every(
                  (row) =>
                    row.id !== undefined && SHORTCUTS[row.id].scope === "global"
                );

              return (
                <section
                  aria-label={group.title}
                  className={isGlobal ? "pt-1.5 pb-1" : "pt-3.5"}
                  key={group.title}
                >
                  <div className="flex items-baseline justify-between gap-2 pb-1.5">
                    <h3
                      className={cn(
                        "scroll-mt-13 text-xs font-medium",
                        isGlobal ? "text-foreground" : "text-muted-foreground"
                      )}
                    >
                      {group.title}
                    </h3>
                    {group.note === undefined ? null : (
                      <span className="text-muted-foreground text-xs">
                        {group.note}
                      </span>
                    )}
                  </div>
                  <dl
                    className={cn(
                      "flex flex-col",
                      isGlobal &&
                        "bg-muted/45 dark:bg-foreground/4 border-foreground/10 -mx-2 rounded-lg border px-2 py-0.5"
                    )}
                  >
                    {group.rows.map((row) => {
                      const { id } = row;

                      return id === undefined ? (
                        <FixedRow key={row.label} row={row} />
                      ) : (
                        <EditableRow
                          changed={changedIds.includes(id)}
                          id={id}
                          key={id}
                          onRecord={() => {
                            setProblem(null);
                            setRecording(recording === id ? null : id);
                          }}
                          onReset={() => {
                            reset(id);
                          }}
                          problem={problemFor(id)}
                          recording={recording === id}
                          row={row}
                          unavailable={view.unavailable.includes(id)}
                        />
                      );
                    })}
                  </dl>
                </section>
              );
            })}
          </div>
          {/* A fade at the foot says the list goes on below. */}
          <div
            aria-hidden="true"
            className="from-popover pointer-events-none sticky bottom-0 -mt-8 h-8 shrink-0 bg-linear-to-t to-transparent"
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

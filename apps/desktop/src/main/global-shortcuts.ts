import type { TapModifier } from "@shared/double-tap";
import { GLOBAL_SHORTCUT_IDS, tapOf } from "@shared/keybindings";
import type { ShortcutId, ShortcutMap } from "@shared/keybindings";

/** What the registry needs of Electron's globalShortcut and the key monitor. */
export interface GlobalShortcutDeps {
  /** False when the keys could not be had: another app holds them. */
  readonly register: (accelerator: string, run: () => void) => boolean;
  readonly unregister: (accelerator: string) => void;
  readonly setTaps: (taps: ReadonlyMap<TapModifier, () => void> | null) => void;
}

export interface GlobalShortcuts {
  /** Takes the user's keys: the global ones are registered again, unless paused. */
  readonly apply: (keys: ShortcutMap) => void;
  /** Lets go of every global key while Keyboard Shortcuts records new ones (true), and takes them back. */
  readonly pause: (paused: boolean) => void;
  readonly paused: () => boolean;
  /** Whether no other app holds these keys; tried while paused, so the shelf's own keys aren't in the way. */
  readonly available: (accelerator: string) => boolean;
  /** Global shortcuts with keys that could not be registered. */
  readonly unavailable: () => readonly ShortcutId[];
}

const ignore = (): void => undefined;

export const createGlobalShortcuts = (
  deps: GlobalShortcutDeps,
  /** Each one hears the keys that fired it, which a change of keys under way may have replaced. */
  actions: Readonly<Partial<Record<ShortcutId, (binding: string) => void>>>
): GlobalShortcuts => {
  let keys: ShortcutMap | null = null;
  let paused = false;
  let registered: string[] = [];
  let failed: ShortcutId[] = [];

  const release = (): void => {
    for (const accelerator of registered) {
      deps.unregister(accelerator);
    }

    registered = [];
    deps.setTaps(null);
  };

  const take = (): void => {
    release();

    // While paused nothing is tried, so the last known failures stay shown.
    if (paused || keys === null) {
      return;
    }

    failed = [];

    const taps = new Map<TapModifier, () => void>();

    for (const id of GLOBAL_SHORTCUT_IDS) {
      const binding = keys[id];
      const action = actions[id] ?? ignore;

      if (binding === null) {
        continue;
      }

      const run = (): void => {
        action(binding);
      };

      const tap = tapOf(binding);

      if (tap !== null) {
        taps.set(tap, run);
      } else if (deps.register(binding, run)) {
        registered.push(binding);
      } else {
        failed.push(id);
      }
    }

    deps.setTaps(taps);
  };

  return {
    apply: (next) => {
      keys = next;
      take();
    },
    available: (accelerator) => {
      if (tapOf(accelerator) !== null || registered.includes(accelerator)) {
        return true;
      }

      if (!deps.register(accelerator, ignore)) {
        return false;
      }

      deps.unregister(accelerator);

      return true;
    },
    pause: (next) => {
      if (next !== paused) {
        paused = next;
        take();
      }
    },
    paused: () => paused,
    unavailable: () => failed,
  };
};

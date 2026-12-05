import { Button } from "@inset/ui/components/button";
import type {
  ActionResult,
  SetupCaptureKeys,
  SetupView,
} from "@shared/contracts";
import { bindingText, tapOf } from "@shared/keybindings";
import { useEffect, useState } from "react";

import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { OnboardingHeading } from "@/onboarding/onboarding-flow";
import { isMac } from "@/shared/platform";

const CHOICES: readonly {
  readonly keys: SetupCaptureKeys;
  readonly name: string;
}[] = [
  { keys: "DoubleShift", name: "Double Shift" },
  { keys: "DoubleControl", name: isMac ? "Double Control" : "Double Ctrl" },
  { keys: "DoubleAlt", name: isMac ? "Double Option" : "Double Alt" },
];

/** What to do with the keys, written to follow "Click here, then". */
const howToPress = (keys: string): string => {
  const text = bindingText(keys, isMac);

  return tapOf(keys) === null
    ? `press ${text}`
    : `tap ${text.split(" ")[0] ?? text} twice`;
};

const NOTE =
  "border-foreground/10 bg-background/40 flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm";

const ROW =
  "flex min-h-10 items-center gap-3 px-3 py-2 text-sm has-[input:focus-visible]:bg-foreground/5";

/**
 * Setup's capture keys page: keep Double Shift or choose Double Ctrl or
 * Double Alt, and practice the keys in a field that saves nothing.
 */
export const CaptureKeys = ({
  allowAccessibility,
  choose,
  practice,
  setup,
}: {
  readonly setup: SetupView;
  readonly choose: (keys: SetupCaptureKeys) => Promise<ActionResult>;
  /** The practice field gained (true) or lost focus. */
  readonly practice: (on: boolean) => void;
  readonly allowAccessibility: () => void;
}) => {
  const [refused, setRefused] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const keys = setup.captureKeys;

  // Keys set in Keyboard Shortcuts that setup doesn't offer: shown as chosen until others are.
  const ownKeys =
    keys === null || CHOICES.some((choice) => choice.keys === keys)
      ? null
      : keys;

  // Leaving the page, by Continue, Back or closing setup, ends practice.
  useEffect(
    () => () => {
      practice(false);
    },
    [practice]
  );

  return (
    <>
      <OnboardingHeading lead="Double Shift saves what you select, in any app. If an app you use already answers to it, such as Search Everywhere in IntelliJ IDEA, choose other keys.">
        Capture shortcut
      </OnboardingHeading>
      <fieldset className="border-foreground/10 divide-foreground/10 bg-background/40 flex flex-col divide-y overflow-hidden rounded-lg border">
        <legend className="sr-only">Capture shortcut</legend>
        {ownKeys === null ? null : (
          <label className={ROW}>
            <input checked name="capture-keys" readOnly type="radio" />
            <span className="flex-1">Your own keys</span>
            <Kbd>{bindingText(ownKeys, isMac)}</Kbd>
          </label>
        )}
        {CHOICES.map((choice) => (
          <label className={ROW} key={choice.keys}>
            <input
              checked={keys === choice.keys}
              name="capture-keys"
              onChange={() => {
                void (async () => {
                  const result = await choose(choice.keys);

                  setRefused(result.ok ? null : result.message);
                })();
              }}
              type="radio"
            />
            <span className="flex-1">{choice.name}</span>
            <Kbd>{bindingText(choice.keys, isMac)}</Kbd>
          </label>
        ))}
      </fieldset>
      {refused === null ? null : (
        <p className="text-destructive text-xs" role="alert">
          {refused}
        </p>
      )}
      {keys === null ? null : (
        <div className="flex flex-col gap-1.5">
          {setup.capture === "ready" ? (
            <>
              <Input
                aria-label="Practice field"
                className="h-12 border-dashed text-center"
                onBlur={() => {
                  setFocused(false);
                  practice(false);
                }}
                onFocus={() => {
                  setFocused(true);
                  practice(true);
                }}
                placeholder={`${focused ? "Now" : "Click here, then"} ${howToPress(keys)}.`}
                readOnly
                value=""
              />
              <output className="block text-xs">
                {setup.practiced > 0
                  ? `Inset Shelf noticed ${bindingText(keys, isMac)}. Nothing was saved.`
                  : null}
              </output>
              <p className="text-muted-foreground text-xs leading-snug">
                This checks that Inset Shelf notices the keys. It can’t tell
                whether another app answers to them too.
              </p>
            </>
          ) : null}
          {setup.capture === "needsAccessibility" ? (
            <div className={NOTE}>
              <p>
                {bindingText(keys, isMac)} works once Inset Shelf has
                Accessibility.
              </p>
              <Button onClick={allowAccessibility} size="sm" variant="outline">
                Allow Accessibility
              </Button>
            </div>
          ) : null}
          {setup.capture === "unavailable" ? (
            <output className={NOTE}>
              {bindingText(keys, isMac)} isn’t available right now. Choose other
              keys above, or set your own in Keyboard Shortcuts
              {setup.shortcutsKeys === null
                ? ""
                : ` (${bindingText(setup.shortcutsKeys, isMac)})`}
              .
            </output>
          ) : null}
        </div>
      )}
    </>
  );
};

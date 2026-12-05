/** The role and checked state a shelf menu choice tells a screen reader. */
export interface ChoiceAria {
  readonly role: "menuitem" | "menuitemcheckbox";
  /** Left off a plain menu item: React drops an undefined attribute. */
  readonly "aria-checked": boolean | undefined;
}

/**
 * A menu choice with a checkmark (Float on Top) is a checkbox to a screen
 * reader too, so VoiceOver and Narrator say whether it is on. Other choices
 * stay plain menu items, as Radix makes them.
 */
export const checkboxAria = (checked: boolean | undefined): ChoiceAria =>
  checked === undefined
    ? { "aria-checked": undefined, role: "menuitem" }
    : { "aria-checked": checked, role: "menuitemcheckbox" };

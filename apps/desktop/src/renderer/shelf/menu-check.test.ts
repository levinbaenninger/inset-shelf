import { describe, expect, it } from "vite-plus/test";

import { checkboxAria } from "./menu-check";

describe(checkboxAria, () => {
  it("makes a checkable choice a checkbox that says whether it is on", () => {
    expect([checkboxAria(true), checkboxAria(false)]).toStrictEqual([
      { "aria-checked": true, role: "menuitemcheckbox" },
      { "aria-checked": false, role: "menuitemcheckbox" },
    ]);
  });

  it("leaves other choices plain menu items", () => {
    expect(checkboxAria(undefined)).toStrictEqual({
      "aria-checked": undefined,
      role: "menuitem",
    });
  });
});

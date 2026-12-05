import { useId } from "react";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { isMac } from "@/shared/platform";

/** Done's Open at Login switch: it shows the login item as it is, and changes it only when clicked. */
export const OpenAtLogin = ({
  disabled,
  on,
  onChange,
}: {
  /** The login item is being read again. */
  readonly disabled: boolean;
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
}) => {
  const id = useId();

  return (
    <div className="border-foreground/10 bg-background/40 flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5">
      <div className="flex flex-col gap-1">
        <Label htmlFor={id}>Open at Login</Label>
        <p className="text-muted-foreground text-xs leading-snug">
          Inset Shelf starts when you {isMac ? "log in" : "sign in"}. You can
          change this in Settings.
        </p>
      </div>
      <Switch
        checked={on}
        disabled={disabled}
        id={id}
        onCheckedChange={onChange}
      />
    </div>
  );
};

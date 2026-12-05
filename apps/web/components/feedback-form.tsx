"use client";

import { Button } from "@inset/ui/components/button";
import { Textarea } from "@inset/ui/components/textarea";
import { cn } from "@inset/ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import {
  FACE_LABELS,
  FACES,
  FeedbackLinkSchema,
  LinkNotesSchema,
  MAX_NOTES,
} from "@/lib/feedback";
import type { Face, FeedbackLink, LinkNote } from "@/lib/feedback";
import { CONTACT_EMAIL } from "@/lib/site";
import { useBrowserValue } from "@/lib/use-browser-value";

// Turnstile's public site key, set as a build variable. Local builds use
// Cloudflare's test key, which always passes.
const SITE_KEY =
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ??
  (process.env.NODE_ENV === "development" ? "1x00000000000000000000AA" : "");

const TURNSTILE_SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface Turnstile {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    }
  ) => string;
  reset: (widget: string) => void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

/** Send Feedback's link, read once the page is in the browser. */
let link: FeedbackLink | null = null;

/**
 * Where this tab keeps the notes and their codes while the form is open, so a
 * reload (say, to retry the bot check) doesn't lose them. sessionStorage
 * stays in the browser and ends with the tab.
 */
const DRAFT_KEY = "inset-feedback-drafts";

const keep = (notes: readonly LinkNote[] | null): void => {
  try {
    if (notes === null) {
      window.sessionStorage.removeItem(DRAFT_KEY);
    } else {
      window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(notes));
    }
  } catch {
    // Storage blocked: the notes still show until the tab is reloaded.
  }
};

const kept = (): LinkNote[] => {
  try {
    return LinkNotesSchema.parse(
      JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) ?? "[]")
    );
  } catch {
    return [];
  }
};

/**
 * The notes after "#", in order: each note=… starts a note and the code=…
 * after it is that note's code. A notes=… from an app before codes is a note
 * without one. Null when the link has no notes.
 */
const linkNotes = (fragment: URLSearchParams): LinkNote[] | null => {
  const notes: { text: string; code: string | null }[] = [];

  for (const [key, value] of fragment) {
    const last = notes.at(-1);

    if (key === "note" || key === "notes") {
      notes.push({ code: null, text: value });
    } else if (key === "code" && last !== undefined && last.code === null) {
      last.code = value;
    }
  }

  return notes.length === 0 ? null : notes;
};

/**
 * Send Feedback's link, read once. The app's version, OS and channel come in
 * the query; the person's notes and their feedback codes come after "#",
 * which browsers never send to a server, and are taken out of the address
 * bar as soon as they are read. They are kept in this tab's sessionStorage,
 * so a reload shows them again.
 */
const readLink = (): FeedbackLink => {
  if (link !== null) {
    return link;
  }

  const { hash, pathname, search } = window.location;
  const fromLink = linkNotes(new URLSearchParams(hash.replace(/^#/u, "")));

  link = FeedbackLinkSchema.parse({
    ...Object.fromEntries(new URLSearchParams(search)),
    notes: fromLink ?? kept(),
  });

  if (fromLink !== null) {
    keep(link.notes);
  }

  if (hash !== "") {
    window.history.replaceState(window.history.state, "", pathname + search);
  }

  return link;
};

/** What the static HTML shows before the browser has read the link. */
const NO_LINK = FeedbackLinkSchema.parse({});

/** Adds Turnstile's script once; `ready` runs when it has loaded. */
const loadTurnstile = (
  ready: (turnstile: Turnstile) => void,
  failed: () => void
) => {
  if (window.turnstile !== undefined) {
    ready(window.turnstile);

    return;
  }

  const script = document.createElement("script");
  script.src = TURNSTILE_SCRIPT;
  script.async = true;
  script.addEventListener("load", () => {
    if (window.turnstile === undefined) {
      failed();
    } else {
      ready(window.turnstile);
    }
  });
  script.addEventListener("error", failed);
  document.head.append(script);
};

const ErrorSchema = z.object({ error: z.string() });

type Status =
  | { readonly kind: "editing" }
  | { readonly kind: "sending" }
  | { readonly kind: "sent" }
  | { readonly kind: "failed"; readonly message: string };

const appLine = (app: FeedbackLink, coded: boolean): string | null => {
  const parts = [
    app.v === null ? null : `Inset Shelf ${app.v}`,
    app.channel === "nightly" ? "Nightly" : null,
    app.os,
    coded ? "a random code for each note" : null,
  ].filter((part) => part !== null);

  return parts.length === 0 ? null : parts.join(" · ");
};

/** A note's text field: the note, and a key that stays with it while others are removed. */
interface Draft extends LinkNote {
  readonly key: string;
}

/** The link's notes as fields, or one empty field when it brought none. */
const draftsOf = (notes: readonly LinkNote[]): readonly Draft[] =>
  notes.length === 0
    ? [{ code: null, key: "note-0", text: "" }]
    : notes.map((note, index) => ({ ...note, key: `note-${index}` }));

export const FeedbackForm = () => {
  const app = useBrowserValue(readLink, NO_LINK);
  // undefined until the person changes them: until then the link's values show.
  const [pickedFace, setPickedFace] = useState<Face | null | undefined>();

  const [editedDrafts, setEditedDrafts] = useState<
    readonly Draft[] | undefined
  >();

  const face = pickedFace === undefined ? app.face : pickedFace;
  const drafts = editedDrafts ?? draftsOf(app.notes);

  // What goes: the notes with words in them, each with its own code.
  const notes = drafts
    .filter((draft) => draft.text.trim() !== "")
    .map(({ code, text }) => ({ code, text }));

  const [token, setToken] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "editing" });
  const widgetRef = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);

  useEffect(() => {
    const element = widgetRef.current;

    if (SITE_KEY === "" || element === null || widgetId.current !== null) {
      return;
    }

    loadTurnstile(
      (turnstile) => {
        widgetId.current = turnstile.render(element, {
          action: "feedback",
          callback: (next) => {
            setToken(next);
          },
          "error-callback": () => {
            setToken("");
          },
          "expired-callback": () => {
            setToken("");
          },
          sitekey: SITE_KEY,
        });
      },
      () => {
        setStatus({
          kind: "failed",
          message:
            "The bot check couldn’t load. Turn off a blocker for this page, or send it by email.",
        });
      }
    );
  }, []);

  if (SITE_KEY === "") {
    return (
      <p className="mt-8">
        The feedback form isn’t switched on yet. Please send your feedback to{" "}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    );
  }

  if (status.kind === "sent") {
    return (
      <output className="mt-8 block">
        <h2>Thank you, it’s sent</h2>
        <p>
          We read every note. When a change ships because of what you wrote, the
          changelog says so.
        </p>
      </output>
    );
  }

  const send = async () => {
    if (notes.length === 0 && face === null) {
      setStatus({
        kind: "failed",
        message: "Pick a face or write a few words.",
      });

      return;
    }

    setStatus({ kind: "sending" });

    try {
      const response = await fetch("/api/feedback", {
        body: JSON.stringify({
          channel: app.channel,
          face,
          notes,
          os: app.os,
          turnstile: token,
          version: app.v,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      if (response.ok) {
        keep(null);
        setStatus({ kind: "sent" });

        return;
      }

      const reply: unknown = await response.json().catch(() => null);
      const body = ErrorSchema.safeParse(reply);

      setStatus({
        kind: "failed",
        message: body.success
          ? body.data.error
          : "It didn’t send. Try again in a moment.",
      });
    } catch {
      setStatus({
        kind: "failed",
        message: "It didn’t send. Check your connection and try again.",
      });
    }

    // A Turnstile token works once; the next try needs a new one.
    if (widgetId.current !== null) {
      window.turnstile?.reset(widgetId.current);
    }

    setToken("");
  };

  const edit = (next: readonly Draft[]) => {
    setEditedDrafts(next);
    keep(next.map(({ code, text }) => ({ code, text })));
  };

  const details = appLine(
    app,
    notes.some((note) => note.code !== null)
  );

  return (
    <form
      className="mt-8 grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <fieldset>
        <legend className="font-medium text-neutral-950">
          How’s Inset working for you?
        </legend>
        <div className="mt-3 flex flex-wrap gap-2">
          {FACES.map((value) => (
            <Button
              key={value}
              type="button"
              variant={face === value ? "pressed" : "outline"}
              size="lg"
              aria-pressed={face === value}
              onClick={() => {
                setPickedFace(face === value ? null : value);
              }}
            >
              <span aria-hidden="true">{FACE_LABELS[value].emoji}</span>
              {FACE_LABELS[value].label}
            </Button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="font-medium text-neutral-950">
          What would make it better?{" "}
          <span className="text-muted-foreground font-normal">(optional)</span>
        </legend>
        <div className="mt-3 grid gap-4">
          {drafts.map((draft, index) => (
            <div key={draft.key} className="grid gap-1.5">
              <Textarea
                aria-label={
                  drafts.length === 1 ? "Your note" : `Note ${index + 1}`
                }
                value={draft.text}
                maxLength={MAX_NOTES}
                onChange={(event) => {
                  edit(
                    drafts.map((each) =>
                      each.key === draft.key
                        ? { ...each, text: event.target.value }
                        : each
                    )
                  );
                }}
                className={cn(
                  "border-neutral-200 bg-white px-3 text-[15px] leading-6 text-neutral-900 md:text-[15px]",
                  drafts.length === 1 ? "min-h-52" : "min-h-24"
                )}
              />
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove note ${index + 1}`}
                  onClick={() => {
                    edit(drafts.filter((each) => each.key !== draft.key));
                  }}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                edit([
                  ...drafts,
                  { code: null, key: crypto.randomUUID(), text: "" },
                ]);
              }}
            >
              Add a note
            </Button>
          </div>
        </div>
      </fieldset>

      <p className="text-muted-foreground text-[15px]">
        {details === null
          ? "Nothing else is sent: no name, no email and nothing from your shelf."
          : `Sent with it: ${details}. Nothing else: no name, no email and nothing from your shelf.`}
      </p>

      <div ref={widgetRef} />

      {status.kind === "failed" && (
        <p role="alert" className="text-destructive">
          {status.message}
        </p>
      )}

      <div>
        <Button
          type="submit"
          size="lg"
          disabled={status.kind === "sending" || token === ""}
          className={cn("px-4")}
        >
          {status.kind === "sending" ? "Sending…" : "Send Feedback"}
        </Button>
      </div>
    </form>
  );
};

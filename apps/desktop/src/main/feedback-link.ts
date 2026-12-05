import type { BatchNote } from "@shared/feedback";
import type { UpdateChannel } from "@shared/settings";

/**
 * The feedback page on the Inset Shelf site (apps/web/app/feedback). Send
 * Feedback opens it in the browser; Inset itself sends nothing, the person
 * presses Send there.
 */
export const FEEDBACK_PAGE = "https://inset-shelf.levexis.workers.dev/feedback";

export interface FeedbackContext {
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly platform: NodeJS.Platform;
  /** process.getSystemVersion(): "15.2" on macOS, "10.0.26100" on Windows. */
  readonly systemVersion: string;
  /** The "#feedback" notes going with it, each with its code, one form field each. */
  readonly notes?: readonly Pick<BatchNote, "code" | "text">[];
}

const osName = (platform: NodeJS.Platform): string => {
  if (platform === "darwin") {
    return "macOS";
  }

  return platform === "win32" ? "Windows" : platform;
};

/** The page's address with the app's version, OS, channel, feedback notes and their codes filled in, and nothing from the shelf. */
export const feedbackUrl = (context: FeedbackContext): string => {
  const url = new URL(FEEDBACK_PAGE);
  url.searchParams.set("v", context.version);
  url.searchParams.set(
    "os",
    `${osName(context.platform)} ${context.systemVersion}`
  );
  url.searchParams.set("channel", context.channel);

  // The notes and their codes go after "#", in pairs (note=…&code=…, each
  // code after its note): browsers never send that part to a server, so they
  // reach the Inset team only when the person presses Send on the page. In
  // the query, a code would sit in the server's logs beside the person's IP
  // address, and the public release notes list codes.
  const notes = context.notes ?? [];

  if (notes.length > 0) {
    url.hash = new URLSearchParams(
      notes.flatMap(({ code, text }): [string, string][] => [
        ["note", text],
        ["code", code],
      ])
    ).toString();
  }

  return url.toString();
};

/**
 * The longest link Send Feedback… opens: Windows hands at most about 2,080
 * characters to the browser, so the notes that would go past this wait for
 * the next Send.
 */
export const FEEDBACK_URL_LIMIT = 2000;

/** Whether these notes and their codes still fit in the link with this context. */
export const fitsFeedbackUrl =
  (context: Omit<FeedbackContext, "notes">) =>
  (notes: readonly Pick<BatchNote, "code" | "text">[]): boolean =>
    feedbackUrl({ ...context, notes }).length <= FEEDBACK_URL_LIMIT;

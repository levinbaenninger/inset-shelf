/**
 * Screenshots the shelf, Quick Capture, the window-link picker, the drawing
 * window, the first-run onboarding, the capture notice, the screenshot card
 * and Settings of the
 * built renderer in their main states, light and dark, without Electron. Each
 * page runs in Playwright's Chromium with a fake preload bridge
 * (scripts/fixtures/screens-bridge.js) that answers from the sample data
 * below. The shelf is shot at the size it opens at beside a tall window
 * (src/shared/geometry.ts) with an item that has every field filled in, and the run fails a scene where anything overflows. The
 * stress- scenes push the longest labels the data allows through the shelf,
 * the notice, the card and the drawing window at their smallest sizes
 * (scripts/fixtures/screens-layout.js says what counts as broken).
 *
 *   vp run screens          (builds first)
 *   node scripts/screens.ts [output folder]
 *   SCREENS=stress- node scripts/screens.ts   (only the scenes named so)
 *
 * The default output folder is release/screens.
 */
import { once } from "node:events";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { registerHooks } from "node:module";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { chromium } from "playwright";
import type { Browser, Locator, Page } from "playwright";
import { z } from "zod";

import { fellBackMessage, goneMessage } from "../src/shared/code-place.ts";
import type { ItemAction } from "../src/shared/contracts.ts";
import {
  SCREENSHOT_CARD_WIDTH_DIP,
  SCREENSHOT_COMPOSER_WIDTH_DIP,
  SCREENSHOT_MIN_HEIGHT_DIP,
  SCREENSHOT_PAD_DIP,
  SCREENSHOT_PANE_GAP_DIP,
  SHELF_HEIGHT_DIP,
  SHELF_MIN_WIDTH_DIP,
  SHELF_WIDTH_DIP,
  VIEWER_MIN,
} from "../src/shared/geometry.ts";
import { archivedToday } from "./archive-times.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const RENDERER = path.join(ROOT, "out", "renderer");

const OUT = path.resolve(
  process.argv[2] ?? path.join(ROOT, "release", "screens")
);

const FIXTURES = path.join(OUT, ".fixtures");
const BRIDGE = path.join(ROOT, "scripts", "fixtures", "screens-bridge.js");

type Platform = "macos" | "windows";

type Theme = "light" | "dark";

const USER_AGENT: Readonly<Record<Platform, string>> = {
  macos:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
};

const uuid = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const png = (n: number): string => `${uuid(n)}.png`;

// Sample windows, drawn as pages and screenshotted as fixtures

const WINDOW_CSS = `
  body { margin: 0; height: 100vh; display: flex; flex-direction: column; font: 22px/1.45 -apple-system, system-ui, sans-serif; color: #1d1d1f; background: #fff; }
  .bar { height: 52px; flex: none; background: var(--accent); display: flex; align-items: center; gap: 10px; padding: 0 20px; color: white; }
  .bar i { width: 14px; height: 14px; border-radius: 50%; background: rgb(255 255 255 / 0.55); display: inline-block; }
  .bar b { margin-left: 14px; font-weight: 600; font-size: 20px; }
  .frame { flex: 1; display: flex; min-height: 0; }
  aside { width: 230px; background: color-mix(in oklab, var(--accent) 12%, white); border-right: 1px solid #ddd; padding: 24px 18px; display: grid; align-content: start; gap: 14px; }
  aside span { height: 16px; border-radius: 8px; background: color-mix(in oklab, var(--accent) 35%, white); }
  main { flex: 1; padding: 34px 42px; overflow: hidden; }
  h2 { margin: 0 0 14px; font-size: 34px; }
  .meta { color: #6e6e73; margin-top: 0; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  th, td { border: 1px solid #e0e0e0; padding: 10px 14px; text-align: left; }
  th { background: color-mix(in oklab, var(--accent) 18%, white); }
  tr:last-child td { font-weight: 700; background: #ffe4df; color: #b3261e; }
  .cal { display: grid; grid-template-columns: repeat(7, 1fr); gap: 10px; }
  .cal span { padding: 12px; border-radius: 10px; background: #f2f2f4; text-align: center; color: #999; }
  .cal span.free { background: #d9f0de; color: #1d6b34; font-weight: 600; }
  ul { padding-left: 0; list-style: none; display: grid; gap: 12px; }
  li { padding: 12px 16px; border-radius: 10px; background: color-mix(in oklab, var(--accent) 16%, white); border-left: 6px solid var(--accent); }
  .plan { display: grid; grid-template-columns: 2fr 1fr; gap: 14px; height: 420px; }
  .plan span { border: 4px solid #333; border-radius: 4px; background: #fafafa; }
`;

const SAMPLE_WINDOWS = [
  {
    accent: "#1f9d55",
    app: "Numbers",
    body: `<h2>Office move budget</h2><table>${[
      ["Item", "Quote", "Cap"],
      ["Desks (12)", "CHF 9,840", "CHF 10,000"],
      ["Chairs (12)", "CHF 5,280", "CHF 5,000"],
      ["Delivery", "CHF 980", "CHF 0"],
      ["Total", "CHF 18,260", "CHF 18,000"],
    ]
      .map(
        (row, index) =>
          `<tr>${row.map((cell) => (index === 0 ? `<th>${cell}</th>` : `<td>${cell}</td>`)).join("")}</tr>`
      )
      .join("")}</table>`,
    n: 101,
    title: "Office move budget",
  },
  {
    accent: "#1f6feb",
    app: "Mail",
    body: `<h2>Quote 2026-114: office furniture</h2><p class="meta">Rieder Möbel AG · 2 Nov</p><p>Dear Ms Keller,</p><p>Thank you for your enquiry. Please find our quote for 12 desks, 12 chairs and shelving attached. Delivery is possible from 24 November at the earliest.</p>`,
    n: 102,
    title: "Quote 2026-114 from Rieder Möbel",
  },
  {
    accent: "#0a84ff",
    app: "Safari",
    body: `<h2>Delivery dates</h2><div class="cal">${Array.from(
      { length: 30 },
      (_, day) =>
        `<span class="${day + 1 >= 24 ? "free" : ""}">${day + 1}</span>`
    ).join("")}</div>`,
    n: 103,
    title: "rieder-moebel.ch: Delivery",
  },
  {
    accent: "#e8453c",
    app: "Calendar",
    body: `<h2>Week 47</h2><ul><li>Mon 17 · Movers book the lift</li><li>Thu 20 · Keys for the new floor</li><li>Fri 21 · Team moves in</li></ul>`,
    n: 104,
    title: "Calendar: November",
  },
  {
    accent: "#8e5cd9",
    app: "Preview",
    body: `<h2>Floor plan, level 3</h2><div class="plan"><span></span><span></span><span></span><span></span></div>`,
    n: 105,
    title: "floor-plan-level-3.pdf",
  },
] as const;

const LOGIN_PAGE = `
  <style>
    body { margin: 0; height: 100vh; display: grid; place-items: center; font: 15px/1.4 -apple-system, system-ui, sans-serif; background: linear-gradient(135deg, #eef2f7, #dfe7f1); }
    form { width: 340px; background: white; border-radius: 14px; padding: 28px; box-shadow: 0 10px 30px rgb(0 0 0 / 0.12); display: grid; gap: 12px; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    label { font-size: 12px; color: #555; }
    input { height: 34px; border: 1px solid #ccd; border-radius: 8px; padding: 0 10px; font: inherit; }
    .error { color: #c62828; font-size: 12px; margin-top: -4px; }
    button { height: 38px; border: 0; border-radius: 8px; background: #1f6feb; color: white; font: 600 15px/1 inherit; margin-top: 18px; }
  </style>
  <form><h1>Sign in</h1><label>Email<br><input value="anna@keller.ch"></label><label>Password<br><input type="password" value="secret"></label><div class="error">Something went wrong</div><button>Sign in</button></form>`;

const APP_ICON = "app-icon.png";

const LOGIN = {
  file: png(201),
  heightPx: 1200,
  pixelsPerDip: 2,
  widthPx: 1920,
};

/** A tall dark screenshot pasted from the clipboard, as a phone's or a dark window's: the darkest picture a row shows. */
const DARK_PAGE = `
  <style>
    body { margin: 0; height: 100vh; padding: 28px 22px; box-sizing: border-box; font: 15px/1.4 -apple-system, system-ui, sans-serif; color: #e5e5ea; background: #111113; display: grid; align-content: start; gap: 14px; }
    h1 { margin: 0; font-size: 20px; }
    p { margin: 0; color: #8e8e93; }
    div { height: 46px; border-radius: 10px; background: #1c1c1f; border: 1px solid #2c2c30; }
    b { width: 48%; height: 4px; background: #e5484d; transform: rotate(-24deg); margin-top: 30px; }
  </style>
  <h1>Description</h1><p>Check this before the move, and what the movers said about the lift</p>${"<div></div>".repeat(6)}<b></b>`;

const DARK_PORTRAIT = {
  file: png(202),
  heightPx: 1688,
  pixelsPerDip: 2,
  widthPx: 780,
};

const renderFixtures = async (browser: Browser): Promise<void> => {
  await mkdir(FIXTURES, { recursive: true });

  await Promise.all(
    SAMPLE_WINDOWS.map(async (win) => {
      const page = await browser.newPage({
        viewport: { height: 720, width: 1152 },
      });

      await page.setContent(
        `<style>${WINDOW_CSS}</style><body style="--accent: ${win.accent}"><div class="bar"><i></i><i></i><i></i><b>${win.app} · ${win.title}</b></div><div class="frame"><aside>${"<span></span>".repeat(6)}</aside><main>${win.body}</main></div></body>`
      );
      await page.screenshot({ path: path.join(FIXTURES, png(win.n)) });
      await page.close();
    })
  );

  const login = await browser.newPage({
    deviceScaleFactor: 2,
    viewport: { height: 600, width: 960 },
  });

  await login.setContent(LOGIN_PAGE);
  await login.screenshot({ path: path.join(FIXTURES, LOGIN.file) });
  await login.close();

  const dark = await browser.newPage({
    deviceScaleFactor: 2,
    viewport: { height: 844, width: 390 },
  });

  await dark.setContent(DARK_PAGE);
  await dark.screenshot({ path: path.join(FIXTURES, DARK_PORTRAIT.file) });
  await dark.close();

  // The onboarding's tile shows the app's icon, as main reads it from the bundle.
  await copyFile(
    path.join(ROOT, "build", "icon.png"),
    path.join(FIXTURES, APP_ICON)
  );
};

// The shelf's sample document

/** Every scene runs at this moment, in this time zone, so two runs draw the same pixels: the fixtures' dates and the page's clock agree. */
const TIME_ZONE = "Europe/Zurich";

// The fixtures' days (isoDay) are counted in the same zone as the page's.
process.env.TZ = TIME_ZONE;

const now = new Date("2026-11-25T15:15:00+01:00");

const isoDay = (offset: number): string => {
  const day = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + offset
  );

  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
};

const ago = (minutes: number): string =>
  new Date(now.getTime() - minutes * 60_000).toISOString();

const windowRef = (index: number, description = "") => {
  const win = SAMPLE_WINDOWS[index] ?? SAMPLE_WINDOWS[0];

  return {
    app: win.app,
    appPath: `/Applications/${win.app}.app`,
    capturedAt: ago(30),
    description,
    document:
      win.app === "Numbers" || win.app === "Preview"
        ? `/Users/anna/Documents/${win.title}`
        : null,
    id: uuid(300 + index),
    thumb: { file: png(win.n), heightPx: 720, pixelsPerDip: 1, widthPx: 1152 },
    title: win.title,
    url: win.app === "Safari" ? "https://rieder-moebel.ch/delivery" : null,
  };
};

const OFFICE = uuid(1);
const INBOX = uuid(2);
const LATER = uuid(3);

const META = {
  attachments: [],
  description: "",
  due: null,
  steps: [],
  windows: [],
};

const step = (n: number, text: string, done = false) => ({
  done,
  id: uuid(400 + n),
  text,
});

const base = (n: number, minutes: number, section = OFFICE) => ({
  ...META,
  color: null,
  context: null,
  createdAt: ago(minutes),
  done: false,
  id: uuid(n),
  sectionId: section,
});

/** Words an entry came with, as an older image's or file's title and caption became (src/shared/shelf-formats.ts): copied back unread while they stand. */
const cameWith = (text: string) => ({
  captured: text === "" ? null : text,
  html: null,
  links: [],
  text,
});

/** A picture an entry holds, under id uuid(n). */
const heldPicture = ({
  display,
  image,
  n,
  name = "Screenshot",
  origin,
  pins = [],
}: {
  readonly display?: string;
  readonly image: typeof LOGIN;
  readonly n: number;
  readonly name?: string;
  readonly origin?: string;
  readonly pins?: readonly {
    readonly label?: string;
    readonly x: number;
    readonly y: number;
  }[];
}) => {
  const picture = {
    addedAt: ago(60),
    id: uuid(n),
    image,
    kind: "image" as const,
    name,
    pins,
  };

  const shown = display === undefined ? picture : { ...picture, display };

  return origin === undefined ? shown : { ...shown, origin };
};

/** A file an entry holds, under id uuid(n). */
const heldFile = ({
  bytes,
  n,
  name,
  origin,
  stored,
}: {
  readonly bytes: number;
  readonly n: number;
  readonly name: string;
  readonly origin?: string;
  readonly stored: string;
}) => {
  const held = {
    addedAt: ago(60),
    file: { bytes, name, stored },
    id: uuid(n),
    kind: "file" as const,
  };

  return origin === undefined ? held : { ...held, origin };
};

/** The item with every field filled in and a long text: the layout check. */
const FULL = {
  ...base(10, 50),
  color: "orange",
  context: {
    app: "Mail",
    appLink: null,
    title:
      "Quote 2026-114 from Rieder Möbel — office furniture for the third floor",
    url: "https://rieder-moebel.ch/quotes/2026-114-office-furniture-third-floor",
  },
  description:
    "Chairs are CHF 280 over and delivery adds CHF 980 we never planned for. Marco signs off on anything above the cap.",
  due: isoDay(0),
  html: null,
  links: [],
  steps: [
    step(1, "Ask Rieder whether 21 November is possible", true),
    step(2, "Get a second quote for the chairs", true),
    step(3, "Tell Marco the cap needs CHF 260 more"),
    step(4, "Book the lift for the delivery day"),
    step(5, "Send the floor plan to the movers"),
  ],
  text: "Rieder’s quote breaks the furniture cap and arrives three days after the team moves in, so we need a second quote before Marco signs anything",
  via: "selection",
  windows: [
    windowRef(0, "The total is CHF 260 over the cap"),
    windowRef(1),
    windowRef(2),
  ],
};

/** The sign-in screenshot's words, as an older shelf's title over its caption. */
const LOGIN_TITLE = "Login screen: three things to fix before release";
const LOGIN_NOTE = "Spacing, the button and the error text";

const LOGIN_PINS = [
  { label: "Title too close to the field", x: 760, y: 380 },
  { label: "Error text says nothing useful", x: 820, y: 780 },
  { x: 1210, y: 900 },
];

const LOGIN_DISPLAY = "Built-in Retina Display";

const IMAGE = {
  ...base(11, 40),
  ...cameWith(`${LOGIN_TITLE}\n${LOGIN_NOTE}`),
  attachments: [
    heldPicture({
      display: LOGIN_DISPLAY,
      image: LOGIN,
      n: 11,
      pins: LOGIN_PINS,
    }),
  ],
  due: isoDay(-2),
  description:
    "Design review found three problems on the sign-in screen. All three block the release build.",
  steps: [step(6, "File the bug", true), step(7, "Ask design about spacing")],
  via: "screenshot",
  windows: [windowRef(2), windowRef(3)],
};

const ITEMS = [
  FULL,
  IMAGE,
  {
    ...base(12, 30),
    due: isoDay(1),
    html: null,
    links: [],
    text: "Book the movers for Monday",
    via: "typed",
  },
  {
    ...base(13, 25),
    ...cameWith("Floor plan, level 3"),
    attachments: [
      heldFile({
        bytes: 2_480_000,
        n: 13,
        name: "floor-plan-level-3.pdf",
        stored: `${uuid(500)}.pdf`,
      }),
    ],
    via: "file",
    windows: [windowRef(4)],
  },
  {
    ...base(14, 20),
    context: {
      app: "Safari",
      appLink: null,
      title: "Fix flaky upload test · Pull Request #482 · inset/shelf",
      url: "https://github.com/inset/shelf/pull/482",
    },
    html: null,
    links: [],
    steps: [
      step(8, "Reproduce"),
      step(9, "Add a retry"),
      step(10, "Ask for review"),
    ],
    text: "The upload test fails one run in ten on CI",
    via: "selection",
  },
  {
    ...base(15, 15),
    done: true,
    html: null,
    links: [],
    text: "Ask building management for early keys",
    via: "typed",
  },
  {
    ...base(16, 10, INBOX),
    due: isoDay(5),
    html: null,
    links: [],
    text: "Call Marco about the **budget cap**",
    via: "typed",
  },
];

const DOC = {
  activeSectionId: OFFICE,
  items: ITEMS,
  schemaVersion: 5,
  sections: [
    { id: OFFICE, name: "Office move" },
    { id: INBOX, name: "Inbox" },
    { id: LATER, name: "Later" },
  ],
};

const STATUS = {
  floatOnTop: true,
  keys: "granted",
  problem: null,
  quitPrompt: null,
  readOnly: false,
  saveError: null,
  selectionCapture: true,
};

/** The sample shelf with its first item in a custom colour. */
const CUSTOM_COLOR_DOC = {
  ...DOC,
  items: DOC.items.map((entry) =>
    entry.id === uuid(10)
      ? { ...entry, color: "red", customColor: "#ec4899" }
      : entry
  ),
};

type ShelfFixture =
  | typeof DOC
  | typeof EMPTY_DOC
  | typeof EXAMPLE_DOC
  | typeof CUSTOM_COLOR_DOC;

const shelfView = (doc: ShelfFixture = DOC) => ({
  canUndo: false,
  discarded: null,
  doc,
  focus: null,
  notSaved: [],
  status: STATUS,
});

/** A local time `days` from today, for archive dates that land on a known day. */
const dayAt = (days: number, hour: number): string =>
  new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + days,
    hour
  ).toISOString();

const [archivedFirst, archivedSecond, archivedThird] = archivedToday(now);

/** When each sample item went to the archive: today, yesterday and last week; the upload test stays on the shelf. */
const ARCHIVED_AT = new Map([
  [uuid(10), archivedFirst],
  [uuid(11), archivedSecond],
  [uuid(12), archivedThird],
  [uuid(13), dayAt(-1, 16)],
  [uuid(15), dayAt(-1, 11)],
  [uuid(16), dayAt(-6, 9)],
]);

/** The sample shelf, mostly archived, in several sections and colours, for the Archive window. */
const ARCHIVED_DOC = {
  ...DOC,
  items: DOC.items.map((entry) => {
    const archivedAt = ARCHIVED_AT.get(entry.id);
    const color = entry.id === uuid(12) ? "blue" : entry.color;

    return archivedAt === undefined
      ? entry
      : {
          ...entry,
          archivedAt,
          color: entry.id === uuid(16) ? "green" : color,
        };
  }),
};

/** A tall screenshot, archived, with pins near its edges: the pins must land on the image, not beside it. */
const TALL_ARCHIVED_DOC = {
  activeSectionId: INBOX,
  schemaVersion: 5,
  sections: [{ id: INBOX, name: "Inbox" }],
  items: [
    {
      ...IMAGE,
      archivedAt: archivedFirst,
      attachments: [
        heldPicture({
          display: LOGIN_DISPLAY,
          image: { ...LOGIN, heightPx: 1920, widthPx: 1200 },
          n: 11,
          pins: [
            { x: 1100, y: 300 },
            { x: 100, y: 1800 },
          ],
        }),
      ],
      sectionId: INBOX,
    },
  ],
};

/** The archive with a file whose title and name run past an open card's Restore and ⋯. */
const LONG_FILE_ARCHIVED_DOC = {
  ...ARCHIVED_DOC,
  items: ARCHIVED_DOC.items.map((entry) =>
    entry.id === uuid(13)
      ? {
          ...entry,
          ...cameWith(
            "Building inspection report for unit 307, September 2026"
          ),
          attachments: [
            heldFile({
              bytes: 2_480_000,
              n: 13,
              name: "building-inspection-report-unit-307-september-2026.pdf",
              stored: `${uuid(500)}.pdf`,
            }),
          ],
        }
      : entry
  ),
};

const ENTRY_PICTURE = LOGIN.file;
const ENTRY_FILE = "movers-quote-2026.pdf";
const ENTRY_WORDS = "Quote from the movers, with the floor plan marked";

/** One archived entry with words, a picture with a pin and a file: the Archive reads it as the shelf's row does. */
const ENTRY_ARCHIVED_DOC = {
  activeSectionId: INBOX,
  schemaVersion: 5,
  sections: [{ id: INBOX, name: "Inbox" }],
  items: [
    {
      ...base(1400, 30, INBOX),
      ...cameWith(ENTRY_WORDS),
      archivedAt: archivedFirst,
      archivedFrom: "Inbox",
      attachments: [
        heldPicture({
          image: LOGIN,
          n: 1401,
          pins: [{ label: "Lift here", x: 960, y: 600 }],
        }),
        heldFile({
          bytes: 2_480_000,
          n: 1402,
          name: ENTRY_FILE,
          stored: `${uuid(1403)}.pdf`,
        }),
      ],
      via: "screenshot",
    },
  ],
};

const archiveView = (
  doc:
    | typeof ARCHIVED_DOC
    | typeof ENTRY_ARCHIVED_DOC
    | typeof LONG_FILE_ARCHIVED_DOC
    | typeof EMPTY_DOC
    | typeof TALL_ARCHIVED_DOC
    | typeof CODE_ARCHIVED_DOC
    | typeof SNIPPET_ARCHIVED_DOC = ARCHIVED_DOC
) => ({
  doc,
  initialQuery: null,
});

/** An archived sample item's card, by the number in its id. */
const archiveCard = (page: Page, n: number) =>
  page.locator(`[data-archive-item="${uuid(n)}"]`);

/** Opens a card with a click and waits for the keyboard to follow it there a frame later. */
const openArchiveCard = async (page: Page, n: number): Promise<void> => {
  await archiveCard(page, n).locator("[data-archive-toggle]").click();
  await page.waitForFunction(
    `document.activeElement?.matches('[data-archive-item="${uuid(n)}"] [data-archive-open]') === true`
  );
};

/**
 * What is wrong with the archived entry's card, closed or open: its words,
 * its picture and its file's name are in it (closed, the file in the
 * picture's tooltip), and nothing on it ticks, edits or removes.
 */
const archiveEntryProblem = async (page: Page): Promise<string | null> => {
  const card = archiveCard(page, 1400);

  const shows = await card.evaluate(
    (element, { file, picture }) => ({
      file:
        (element.textContent ?? "").includes(file) ||
        [...element.querySelectorAll("[title]")].some((each) =>
          (each.getAttribute("title") ?? "").includes(file)
        ),
      picture: [...element.querySelectorAll("img")].some((image) =>
        image.src.includes(picture)
      ),
    }),
    { file: ENTRY_FILE, picture: ENTRY_PICTURE }
  );

  const words = await card.getByText(ENTRY_WORDS).count();
  const checkboxes = await card.getByRole("checkbox").count();

  const fields = await card
    .locator("textarea, input, [contenteditable='true'], [role='textbox']")
    .count();

  const removers = await card
    .getByRole("button", { name: /remove|delete/iu })
    .count();

  if (words === 0) {
    return "the card shows the entry's words";
  }

  if (!shows.picture) {
    return "the card shows the entry's picture";
  }

  if (!shows.file) {
    return `the card names the entry's file, ${ENTRY_FILE}`;
  }

  if (checkboxes > 0 || fields > 0 || removers > 0) {
    return `an archived card has nothing to tick, edit or remove: ${checkboxes} checkboxes, ${fields} fields, ${removers} remove buttons`;
  }

  return null;
};

/** ↓ in the Archive, and waits for the keyboard to reach that card a frame later. The page's fixed clock runs a frame as a timer, so the next key would come before it. */
const archiveDownTo = async (page: Page, n: number): Promise<void> => {
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(
    `document.querySelector('[data-archive-item="${uuid(n)}"]')?.contains(document.activeElement) === true`
  );
};

const EMPTY_DOC = {
  activeSectionId: INBOX,
  items: [],
  schemaVersion: 5,
  sections: [{ id: INBOX, name: "Inbox" }],
};

const CANDIDATES = SAMPLE_WINDOWS.map((win, index) => ({
  app: win.app,
  id: uuid(600 + index),
  thumb: `/.fixtures/${png(win.n)}`,
  title: win.title,
}));

type PickerState =
  | { readonly kind: "ready"; readonly candidates: typeof CANDIDATES }
  | { readonly kind: "permission" }
  | { readonly kind: "loading" };

type PickerTarget =
  | { readonly kind: "new" }
  | { readonly kind: "item"; readonly label: string };

const NEW_LINK: PickerTarget = { kind: "new" };

const pickerView = (state: PickerState, target: PickerTarget = NEW_LINK) => ({
  linking: false,
  seq: 1,
  state,
  target,
});

interface FixturePin {
  readonly x: number;
  readonly y: number;
  readonly label?: string;
}

/** Annotate on the sign-in screenshot: its pins, in its pixels, open as marks in its DIP, after the marks a save kept. */
const drawingView = (
  pins: readonly FixturePin[],
  pinMode: boolean,
  kept: readonly object[] = []
) => ({
  image: {
    heightPx: LOGIN.heightPx,
    pixelsPerDip: LOGIN.pixelsPerDip,
    url: `/.fixtures/${LOGIN.file}`,
    widthPx: LOGIN.widthPx,
  },
  marks: [
    ...kept,
    ...pins.map(({ x, y, ...label }) => ({
      ...label,
      at: { x: x / LOGIN.pixelsPerDip, y: y / LOGIN.pixelsPerDip },
      kind: "pin",
    })),
  ],
  pinMode,
  quitting: false,
  seq: 1,
});

// The permission onboarding's sample states (src/shared/onboarding.ts)

type RowState = "allow" | "waiting" | "allowed" | "reopen" | "reopening";

type OnboardingKind = "welcome" | "access" | "done";

const onboardingView = (
  current: OnboardingKind,
  rows: { readonly accessibility: RowState; readonly screen: RowState },
  steps: readonly OnboardingKind[] = ["welcome", "access", "done"]
) => ({
  appName: "Inset Shelf",
  focus: rows.accessibility === "allowed" ? "screen" : "accessibility",
  handOff: {
    later:
      "Inset Shelf works without the permissions you skipped. Set Up Permissions… in the Inset Shelf menu or the menu bar icon’s menu asks again.",
    ready:
      "Inset Shelf is ready. A short Getting started list on the shelf shows the rest.",
    showAround: "Show Me Around",
    start: "Start Using Inset Shelf",
  },
  permissions: [
    {
      features: ["Double Shift"],
      id: "accessibility",
      listName: "Accessibility",
      purpose:
        "Notices Double Shift and reads the page address of what you save.",
      state: rows.accessibility,
      title: "Accessibility",
    },
    {
      features: ["window links"],
      id: "screen",
      listName: "Screen & System Audio Recording",
      purpose: "Shows window titles and lets you link windows.",
      state: rows.screen,
      title: "Screen Recording",
    },
  ],
  step: { kind: current },
  steps: steps.map((kind) => ({ kind })),
  tagline: "Inset Shelf keeps what you capture in a list beside your work.",
  tile: { icon: `/.fixtures/${APP_ICON}`, name: "Inset Shelf" },
});

const NOTHING_ALLOWED = { accessibility: "allow", screen: "allow" } as const;
const ALL_ALLOWED = { accessibility: "allowed", screen: "allowed" } as const;

const PageHeightSchema = z.number();

/** The window takes the page's height: so does the shot, which then shows what the user sees. */
const fitToPage = async (page: Page): Promise<number> => {
  const height = PageHeightSchema.parse(
    await page.evaluate(() =>
      Math.ceil(
        document.querySelector("main")?.getBoundingClientRect().height ?? 0
      )
    )
  );

  if (height > 0) {
    await page.setViewportSize({
      height,
      width: page.viewportSize()?.width ?? 460,
    });
  }

  return height;
};

/** A page sized to its content and no taller than this: no big empty area. */
const compact = async (page: Page, most: number): Promise<string | null> => {
  const height = await fitToPage(page);

  return height > 0 && height <= most
    ? null
    : `the page is ${height}px tall, more than ${most}px`;
};

const DotsSchema = z.object({ count: z.number(), label: z.string() });

/** One dot per page of the run, the current one named. */
const dotsMatch = async (
  page: Page,
  count: number,
  label: string
): Promise<string | null> => {
  const dots = DotsSchema.parse(
    await page.evaluate(() => {
      const list = document.querySelector("footer ol");

      return {
        count: list?.children.length ?? 0,
        label: list?.getAttribute("aria-label") ?? "",
      };
    })
  );

  return dots.count === count && dots.label === label
    ? null
    : `dots: ${JSON.stringify(dots)}, wanted ${count} labelled “${label}”`;
};

// The in-app tutorial's sample states (src/shared/tutorial.ts), as src/main/shelf-tutorial.ts writes them for a Mac

const TUTORIAL_TASKS = [
  {
    anchor: null,
    how: "Select text in any app, then tap Shift twice (⇧ ⇧). It lands here, with the page it came from.",
    id: "double-shift",
    keys: "⇧ ⇧",
    title: "Save selected text with Double Shift",
  },
  {
    anchor: null,
    how: "Press ⇧⌘4 and drag over an area. Click Add to Shelf on the card that appears beside the shelf, or drag the card onto an open item.",
    id: "screenshot",
    keys: "⇧⌘4",
    title: "Capture part of the screen",
  },
  {
    anchor: "add-button",
    how: "⌥⌘N, or + › New Drawing, opens a page to sketch on. To pin a spot, open an image and press P. Save puts it on the shelf.",
    id: "pin-or-sketch",
    keys: "⌥⌘N",
    title: "Pin a spot or draw a sketch",
  },
  {
    anchor: "add-button",
    how: "⇧⌘L, or + › New Window Link, lists your open windows. Click each one to link.",
    id: "window-link",
    keys: "⇧⌘L",
    title: "Link a window",
  },
  {
    anchor: "item-check",
    how: "Click an item's circle or press Space to check it off. ⌘C copies the selected item back.",
    id: "check-or-copy",
    keys: "Space",
    title: "Check off or copy an item back",
  },
];

const SPOTLIGHT_STEPS = [
  {
    anchor: "shelf-list",
    id: "list",
    text: "Everything you capture lands here, in sections. Drag an item onto another section to move it.",
    title: "Your shelf",
  },
  {
    anchor: "item-source",
    id: "source",
    text: "The line under an item names the app, window or page it came from. Click it to open the page again.",
    title: "Where it came from",
  },
  {
    anchor: "composer",
    id: "composer",
    text: "Type a note or a prompt and press Return. # and a name starts a section.",
    title: "Notes and prompts",
  },
  {
    anchor: "add-button",
    id: "add",
    text: "Attach files, start a drawing or link open windows.",
    title: "The + menu",
  },
  {
    anchor: "item-check",
    id: "check",
    text: "Click the circle or press Space to check an item off. ⌘C copies the selected item back.",
    title: "Check off and copy",
  },
  {
    anchor: "shelf-menu",
    id: "menu",
    text: "New sections, Settings and Help are here. Help opens the guide in your browser.",
    title: "Settings and more",
  },
];

const PICKER_HINT = {
  anchor: "picker-window",
  id: "picker",
  page: "picker",
  placement: "below",
  task: "window-link",
  text: "Click each window to link. The number on it shows its place in the link.",
  title: "Pick windows",
};

const DETAILS_HINT = {
  anchor: "details-add",
  id: "details-add",
  page: "shelf",
  placement: "below",
  task: null,
  text: "Add a description, next steps, a due date, linked windows, or a screenshot or file. None of it is needed when you capture.",
  title: null,
};

/** A hint as main grants it: showing now, on its page. */
const grantedHint = (hint: typeof PICKER_HINT | typeof DETAILS_HINT) => ({
  anchor: hint.anchor,
  id: hint.id,
  kind: "hint",
  placement: hint.placement,
  text: hint.text,
  title: hint.title,
});

const EXAMPLE_IDS = [uuid(901), uuid(902), uuid(903), uuid(904)];

interface FixtureContext {
  readonly app: null;
  readonly appLink: null;
  readonly title: string;
  readonly url: string;
}

const exampleItem = (
  index: number,
  text: string,
  context: FixtureContext | null = null
) => ({
  ...base(901 + index, 10 - index, INBOX),
  context,
  html: null,
  links: [],
  text,
  via: "typed",
});

/** The first run's shelf: the examples, each a thing to try. */
const EXAMPLE_DOC = {
  activeSectionId: INBOX,
  items: [
    exampleItem(
      0,
      "Select any text in another app and tap Shift twice (⇧ ⇧) to save it here"
    ),
    exampleItem(1, "Check me off: click the circle or press Space"),
    exampleItem(2, "Copy me back with ⌘C, or drag me into another app"),
    exampleItem(
      3,
      "Saved from a web page: the line below says where, and opens it again",
      {
        app: null,
        appLink: null,
        title: "Inset Shelf user guide",
        url: "https://inset-shelf.levexis.workers.dev/docs",
      }
    ),
  ],
  schemaVersion: 5,
  sections: [{ id: INBOX, name: "Inbox" }],
};

/** What's new as src/main/shelf-whats-new.ts writes it for a Mac, and an older release under it. */
const WHATS_NEW_RELEASES = [
  {
    changes: [
      {
        kind: "feature",
        text: "After each update, this card lists what changed. Help › What’s New, or the menu bar icon’s menu, brings it back.",
        title: "What’s new, after every update",
      },
      {
        kind: "feature",
        text: "Inset Shelf no longer checks or downloads by itself. Check for Updates… in the Inset Shelf menu or the menu bar icon’s menu, then Download and Restart when you’re ready.",
        title: "Updates when you choose",
      },
      {
        kind: "security",
        text: "Looking up chat titles (ChatGPT, T3 Code) and screenshot cards are now off until you turn them on in Settings. Privacy & permissions shows what the app can reach, and why.",
        title: "Privacy & permissions in Settings",
      },
      {
        kind: "security",
        text: "Double Shift skips text a password manager marks as private, and never leaves your clipboard changed.",
        title: "Safer Double Shift",
      },
    ],
    version: "0.2.0",
  },
  {
    changes: [
      {
        kind: "improvement",
        text: "Notices show as small pills at the pointer. Click one to open the shelf.",
        title: "Smaller notices",
      },
    ],
    version: "0.1.22",
  },
];

const tutorialView = (options: {
  readonly done?: number;
  readonly complete?: boolean;
  readonly examples?: boolean;
  readonly checklist?: boolean;
  readonly active?: object | null;
  readonly hints?: readonly object[];
  readonly spotlight?: number | null;
  readonly whatsNew?: "one" | "several";
}) => {
  const done = options.done ?? 0;

  return {
    active: options.active ?? null,
    busy: false,
    checklist:
      options.checklist === false
        ? null
        : {
            collapsed: false,
            complete: options.complete ?? false,
            doneText:
              "That’s every way in. Help › Getting Started, or the menu bar icon’s menu, brings this back.",
            done,
            examples: options.examples ?? false,
            tasks: TUTORIAL_TASKS.map((task, index) => ({
              ...task,
              done: index < done,
            })),
            title: "Getting started",
            total: TUTORIAL_TASKS.length,
          },
    examples: options.examples === true ? EXAMPLE_IDS : [],
    hints: options.hints ?? [],
    spotlight:
      options.spotlight === undefined || options.spotlight === null
        ? null
        : { seq: options.spotlight, steps: SPOTLIGHT_STEPS },
    whatsNew:
      options.whatsNew === undefined
        ? null
        : {
            collapsed: false,
            releases:
              options.whatsNew === "one"
                ? WHATS_NEW_RELEASES.slice(0, 1)
                : WHATS_NEW_RELEASES,
            request: 0,
            title: "What’s new",
            tour: true,
          },
  };
};

const BubbleSchema = z.object({ text: z.string(), visible: z.boolean() });

/** The tutorial's bubble, drawn and saying this. */
/** The text of the focused button, when focus is in the tutorial's bubble; null elsewhere. */
const bubbleFocus = async (page: Page): Promise<string | null> =>
  z
    .string()
    .nullable()
    .parse(
      await page.evaluate(() => {
        const active = document.activeElement;

        return active instanceof HTMLButtonElement &&
          active.closest("[data-coach-bubble]") !== null
          ? (active.textContent ?? "").trim()
          : null;
      })
    );

const bubbleSays = async (page: Page, text: string): Promise<string | null> => {
  const bubble = BubbleSchema.parse(
    await page.evaluate(() => {
      const element = document.querySelector("[data-coach-bubble]");
      const box = element?.getBoundingClientRect();

      return {
        text: element?.textContent ?? "",
        // Placed on the page: an unplaced bubble waits off screen.
        visible:
          element !== null &&
          box !== undefined &&
          box.width > 0 &&
          box.left >= 0 &&
          box.right <= window.innerWidth &&
          getComputedStyle(element).visibility !== "hidden",
      };
    })
  );

  return bubble.visible && bubble.text.includes(text)
    ? null
    : `the bubble must show “${text}” (${JSON.stringify(bubble)})`;
};

type Check = (page: Page) => Promise<string | null>;

/** Runs the checks in order: the first problem, or null. */
const firstProblem = async (
  page: Page,
  checks: readonly Check[]
): Promise<string | null> => {
  for (const check of checks) {
    // oxlint-disable-next-line no-await-in-loop -- in order, the first problem wins.
    const problem = await check(page);

    if (problem !== null) {
      return problem;
    }
  }

  return null;
};

const shows = async (
  page: Page,
  role: "button" | "status",
  name: string | RegExp
): Promise<string | null> =>
  (await page.getByRole(role, { name }).isVisible())
    ? null
    : `no ${role} “${String(name)}”`;

const showsText = async (page: Page, text: string): Promise<string | null> =>
  (await page.getByText(text, { exact: true }).isVisible())
    ? null
    : `no text “${text}”`;

const ListScrollSchema = z.object({
  scrollable: z.boolean(),
  top: z.number(),
});

/** The list is long enough to scroll, and sits at the top, on the checklist. */
const opensOnChecklist = async (page: Page): Promise<string | null> => {
  const list = ListScrollSchema.parse(
    await page.evaluate(() => {
      const element = document.querySelector("[data-coach='shelf-list']");

      return {
        scrollable:
          element !== null && element.scrollHeight > element.clientHeight,
        top: element?.scrollTop ?? -1,
      };
    })
  );

  if (!list.scrollable) {
    return "the list must be long enough to scroll, or the check proves nothing";
  }

  return list.top === 0
    ? await showsText(page, "Getting started")
    : `the shelf must open on the checklist, not ${list.top}px down the list`;
};

const PulseSchema = z.string();

/** Reduced motion stops the Waiting… pulse. */
const pulseRespectsMotion = async (page: Page): Promise<string | null> => {
  const pulse = page.locator("button span[aria-hidden=true].rounded-full");

  const moving = PulseSchema.parse(
    await pulse.evaluate((element) => getComputedStyle(element).animationName)
  );

  await page.emulateMedia({ reducedMotion: "reduce" });

  const reduced = PulseSchema.parse(
    await pulse.evaluate((element) => getComputedStyle(element).animationName)
  );

  return moving !== "none" && reduced === "none"
    ? null
    : `the pulse must stop with reduced motion (${moving} → ${reduced})`;
};

const ContrastSchema = z.array(
  z.object({ found: z.boolean(), name: z.string(), ratio: z.number() })
);

/**
 * The WCAG contrast of the first element each selector finds, its text over
 * the backgrounds behind it, down to the page's (the material's stand-in on
 * macOS). For a `border`, its edge over its own fill against what lies
 * outside it. Colours go through a canvas, which turns oklch and alpha into
 * sRGB.
 */
const contrasts = async (
  page: Page,
  selectors: Readonly<Record<string, string>>,
  part: "text" | "border" = "text"
) => {
  const input = [selectors, part] as const;

  return ContrastSchema.parse(
    await page.evaluate(([wanted, measure]) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });

      const rgba = (color: string): readonly number[] => {
        if (context === null) {
          return [0, 0, 0, 0];
        }

        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);

        const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(
          0,
          0,
          1,
          1
        ).data;

        return [r, g, b, a / 255];
      };

      // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, which sees nothing outside this function.
      const over = (top: readonly number[], under: readonly number[]) => {
        const alpha = top[3] ?? 0;

        return [0, 1, 2].map(
          (channel) =>
            (top[channel] ?? 0) * alpha + (under[channel] ?? 0) * (1 - alpha)
        );
      };

      // oxlint-disable-next-line unicorn/consistent-function-scoping -- as above.
      const luminance = (rgb: readonly number[]) => {
        const [r = 0, g = 0, b = 0] = rgb.map((value) => {
          const unit = value / 255;

          return unit <= 0.04045
            ? unit / 12.92
            : ((unit + 0.055) / 1.055) ** 2.4;
        });

        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };

      return Object.entries(wanted).map(([name, selector]) => {
        const element = document.querySelector(selector);

        if (element === null) {
          return { found: false, name, ratio: 0 };
        }

        const chain: Element[] = [];

        for (
          let at: Element | null = element;
          at !== null;
          at = at.parentElement
        ) {
          chain.unshift(at);
        }

        let background: readonly number[] = [255, 255, 255];

        for (const each of chain.slice(0, -1)) {
          background = over(
            rgba(getComputedStyle(each).backgroundColor),
            background
          );
        }

        const style = getComputedStyle(element);
        const fill = over(rgba(style.backgroundColor), background);

        // A border paints over the element's own fill; text over the fill too.
        const text = luminance(
          measure === "border"
            ? over(rgba(style.borderTopColor), fill)
            : over(rgba(style.color), fill)
        );

        if (measure === "text") {
          background = fill;
        }

        const behind = luminance(background);
        const light = Math.max(text, behind);
        const dark = Math.min(text, behind);

        return {
          found: true,
          name,
          ratio:
            Math.round((((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)) * 100) /
            100,
        };
      });
    }, input)
  );
};

/** Text below WCAG AA (4.5:1), or a selector that found nothing. */
const contrastCheck =
  (selectors: Readonly<Record<string, string>>) =>
  async (page: Page): Promise<string | null> => {
    const measured = await contrasts(page, selectors);

    const low = measured.filter((each) => !each.found || each.ratio < 4.5);

    return low.length === 0
      ? null
      : `below WCAG AA: ${low.map((each) => (each.found ? `${each.name} ${each.ratio}:1` : `${each.name} not found`)).join(", ")}`;
  };

/** A field's edge below WCAG 1.4.11's 3:1 against what is around it, or a selector that found nothing. */
const boundaryCheck =
  (selectors: Readonly<Record<string, string>>) =>
  async (page: Page): Promise<string | null> => {
    const measured = await contrasts(page, selectors, "border");

    const low = measured.filter((each) => !each.found || each.ratio < 3);

    return low.length === 0
      ? null
      : `edge below 3:1: ${low.map((each) => (each.found ? `${each.name} ${each.ratio}:1` : `${each.name} not found`)).join(", ")}`;
  };

// Scenes

type PageName =
  | "shelf"
  | "archive"
  | "changelog"
  | "picker"
  | "drawing"
  | "onboarding"
  | "settings"
  | "toast"
  | "screenshot"
  | "capture";

interface Scene {
  readonly name: string;
  readonly page: PageName;
  readonly data: object;
  readonly platforms?: readonly Platform[];
  /** The window's width, where it differs from the page's usual size: the shelf's narrowest is 300. */
  readonly width?: number;
  /** The window's height, where it differs from the page's usual size. */
  readonly height?: number;
  /** Fails the scene when anything in the list or details overflows or wraps badly. */
  readonly layoutCheck?: boolean;
  readonly act?: (page: Page) => Promise<void>;
  /** Leaves the mouse where the act left it, a button still held, for a marquee being drawn. */
  readonly keepPointer?: boolean;
  /** Runs after the screenshot: what went wrong, or null. */
  readonly check?: (page: Page) => Promise<string | null>;
  /** The system asks for reduced motion. */
  readonly reducedMotion?: boolean;
  /** The page's localStorage as it opens. */
  readonly storage?: Readonly<Record<string, string>>;
}

const AppliedSchema = z.array(
  z.looseObject({
    id: z.string().optional(),
    ids: z.array(z.string()).optional(),
    text: z.string().optional(),
    type: z.string(),
  })
);

/** The operations the page sent to the fake main process so far. */
const applied = async (page: Page) =>
  AppliedSchema.parse(
    JSON.parse(
      String(await page.evaluate("JSON.stringify(globalThis.__applied)"))
    )
  );

const item = (page: Page, n: number) =>
  page.locator(`[data-item-id="${uuid(n)}"]`);

/** A closed row's picture at its end. */
const preview = (page: Page, n: number) =>
  item(page, n).locator("[data-row-preview]");

const colorPicker = (page: Page) =>
  page.getByRole("dialog", { name: "Custom Colour" });

/** The colour picker inside an item's menu, in place of its entries. */
const colorPage = (page: Page) =>
  page.getByRole("group", { name: "Custom Colour" });

/** A click on the shelf's left edge, clear of the colour picker and the menu it sits in, which closes it as any click away does. */
const clickAwayFromPicker = async (page: Page): Promise<void> => {
  const size = page.viewportSize() ?? SIZES.shelf;

  await page.mouse.click(6, size.height / 2);
};

const appliedOps = async (page: Page) => {
  const sent = await calls(page);

  return sent.filter((each) => each.call === "apply");
};

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const within = (box: Rect, outer: Rect): boolean =>
  box.x >= outer.x - 0.5 &&
  box.y >= outer.y - 0.5 &&
  box.x + box.width <= outer.x + outer.width + 0.5 &&
  box.y + box.height <= outer.y + outer.height + 0.5;

const openItemMenu = async (page: Page, n: number): Promise<void> => {
  await item(page, n)
    .locator("button:not([role=checkbox])")
    .first()
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Custom Colour…" }).waitFor();
};

/** Opens the colour picker in an item's menu, the first's by default. */
const openCustomColor = async (page: Page, n = 10): Promise<void> => {
  await openItemMenu(page, n);
  await page.getByRole("menuitem", { name: "Custom Colour…" }).click();
  await colorPage(page).waitFor();
  await page.waitForTimeout(200);
};

/** Selects an item as a click does, on its words. */
const select = async (page: Page, n: number): Promise<void> => {
  await item(page, n).locator("button:not([role=checkbox])").first().click();
};

/** Opens item `n`'s words for typing in its row, as main does for a capture or a new window link: the one way an edit starts there. Its row is selected. */
const editOnRow = async (page: Page, n: number): Promise<void> => {
  if ((await item(page, n).getAttribute("aria-current")) !== "true") {
    await select(page, n);
  }

  await page.evaluate(`globalThis.__editOnRow(${JSON.stringify(uuid(n))})`);
  await item(page, n).getByRole("textbox", { name: "Edit item" }).waitFor();
};

const details = async (page: Page, n: number): Promise<void> => {
  await select(page, n);
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Back to the list" }).waitFor();
};

/** Main shows the screenshot card's item (11) and says where it went, as after Add to Shelf or Annotate's Save. */
const shotAdded = async (page: Page): Promise<void> => {
  await page.evaluate(
    `globalThis.__emit("view", ${JSON.stringify({ ...shelfView(), focus: { id: uuid(11), keepDetails: true, seq: 1 } })})`
  );
  await page.evaluate(
    `globalThis.__emit("notice", ${JSON.stringify({ message: "Added to Office move", show: uuid(11), tone: "done" })})`
  );
  await page.locator("[data-sonner-toast]").first().waitFor();
  await page.waitForTimeout(500);
};

/** How far a notice stops short of each side of the shelf: the toaster's offset. */
const NOTICE_INSET = 8;

const NoticeLineSchema = z.object({
  clipped: z.boolean(),
  height: z.number(),
  left: z.number(),
  line: z.number(),
  right: z.number(),
  text: z.string(),
  undo: z.boolean(),
});

/**
 * The newest notice with Undo reads on one line: what happened and the
 * entry's words, cut short before they wrap, with Undo beside them on that
 * line, in a pill centred in the shelf and inset from both its sides.
 * `starts` is how the line begins; `cut` says the words are long enough
 * that they must be cut.
 */
const undoNoticeOnOneLine = async (
  page: Page,
  starts: string,
  cut: boolean
): Promise<string | null> => {
  const notice = page.locator("[data-sonner-toast]").first();

  const shown = NoticeLineSchema.parse(
    await notice.evaluate((toast) => {
      const content = toast.querySelector("[data-content]");
      const title = toast.querySelector("[data-title]");
      const undo = toast.querySelector("[data-button]");

      if (content === null || title === null || undo === null) {
        throw new Error("the notice has no words or no Undo");
      }

      const box = toast.getBoundingClientRect();
      const words = content.getBoundingClientRect();
      const button = undo.getBoundingClientRect();
      const middle = (words.top + words.bottom) / 2;

      return {
        // Words only read out, a pixel wide, are not words cut short.
        clipped: [content, ...content.querySelectorAll("*")].some(
          (each) =>
            each.clientWidth > 1 &&
            (each.scrollWidth > each.clientWidth + 1 ||
              each.scrollHeight > each.clientHeight + 1)
        ),
        height: words.height,
        left: box.left,
        line: Number(getComputedStyle(title).lineHeight.replace("px", "")),
        right: window.innerWidth - box.right,
        text: content.textContent ?? "",
        undo:
          undo.textContent === "Undo" &&
          button.left >= words.right &&
          button.right <= box.right &&
          button.top < middle &&
          button.bottom > middle,
      };
    })
  );

  console.log(
    `  the notice: “${shown.text}”, ${shown.height.toFixed(1)} px tall for ${shown.line} px lines, ${shown.left.toFixed(1)} px from the shelf's left and ${shown.right.toFixed(1)} px from its right`
  );

  if (!shown.text.startsWith(starts)) {
    return `the notice must begin “${starts}”, not “${shown.text}”`;
  }

  if (shown.height > shown.line + 1) {
    return `the notice's words must read on one line of ${shown.line} px, not ${shown.height.toFixed(1)} px`;
  }

  if (cut && !shown.clipped) {
    return "the entry's long words must be cut short on the notice's one line";
  }

  if (!shown.undo) {
    return "Undo must sit after the words on the notice's line, inside the pill";
  }

  return Math.min(shown.left, shown.right) >= NOTICE_INSET - 0.5 &&
    Math.abs(shown.left - shown.right) <= 1
    ? null
    : `the notice must be centred, ${NOTICE_INSET} px or more inside each side of the shelf: ${shown.left.toFixed(1)} and ${shown.right.toFixed(1)}`;
};

/** The notice's Show, which brings the item it names into view. */
const noticeShow = (page: Page) =>
  page
    .locator("[data-sonner-toast]")
    .getByRole("button", { exact: true, name: "Show" });

/** The shelf as main sends it after the screenshot's item (11) changed: moved to a section, archived, which keeps it in the document and off the list, or deleted (null). */
const shotChanged = async (
  page: Page,
  to: { readonly section: string } | "archived" | null
): Promise<void> => {
  const items = ITEMS.flatMap((entry) => {
    if (entry.id !== uuid(11)) {
      return [entry];
    }

    if (to === null) {
      return [];
    }

    return to === "archived"
      ? [{ ...entry, archivedAt: archivedFirst }]
      : [{ ...entry, sectionId: to.section }];
  });

  await page.evaluate(
    `globalThis.__emit("view", ${JSON.stringify({ ...shelfView(), doc: { ...DOC, items } })})`
  );
};

/** An item's details are on screen. */
const detailsShown = async (page: Page): Promise<boolean> =>
  await page.getByRole("button", { name: "Back to the list" }).isVisible();

/** The drawing window's pins, and the one selected. */
const drawingPins = (page: Page) => page.locator("span[style*='--pin-x']");

const selectedPin = (page: Page) => page.locator(".pin-selected");

/** The row's remove ops sent so far. */
const removes = async (page: Page): Promise<number> => {
  const ops = await applied(page);

  return ops.filter((op) => op.type === "remove").length;
};

/** The rows the page asked main to delete so far, in order. */
const removedRows = async (page: Page): Promise<readonly string[]> => {
  const ops = await applied(page);

  return ops.flatMap((op) =>
    op.type === "remove" && op.id !== undefined ? [op.id] : []
  );
};

/** The rows the page asked main to archive so far, in order. */
const archivedRows = async (page: Page): Promise<readonly string[]> => {
  const ops = await applied(page);

  return ops.flatMap((op) => (op.type === "archive" ? (op.ids ?? []) : []));
};

/** The shelf draws no row for this item any more. */
const rowLeft = async (page: Page, id: string): Promise<boolean> =>
  (await page.locator(`[data-item-id="${id}"]`).count()) === 0;

/** Opens Keyboard Shortcuts, as ⌘/ does. */
const openShortcuts = async (page: Page): Promise<void> => {
  await page.evaluate("globalThis.__emit('command', { kind: 'shortcuts' })");
  await page.getByRole("dialog").waitFor();
};

/** Opens the command palette, as ⌘K does. */
const openPalette = async (page: Page): Promise<Locator> => {
  await page.evaluate("globalThis.__emit('command', { kind: 'palette' })");

  const palette = page.getByRole("dialog", { name: "Command Palette" });

  await palette.waitFor();

  return palette;
};

const paletteDialog = (page: Page): Locator =>
  page.getByRole("dialog", { name: "Command Palette" });

/** The palette has faded out of the page. */
const paletteClosed = async (page: Page): Promise<void> => {
  await paletteDialog(page).waitFor({ state: "detached" });
  await page.waitForTimeout(150);
};

/** The palette row the keyboard is on, by its value: "shelf:New Note", or "item:" and the item's id. */
const highlighted = async (palette: Locator): Promise<string> =>
  (await palette
    .locator('[role=option][aria-selected="true"]')
    .getAttribute("data-value")) ?? "";

/** Whether the palette's field names the row the keyboard is on as its active descendant. */
const pointsAtHighlight = async (palette: Locator): Promise<boolean> => {
  const active = await palette
    .getByRole("combobox")
    .getAttribute("aria-activedescendant");

  const row = await palette
    .locator('[role=option][aria-selected="true"]')
    .getAttribute("id");

  return active !== null && active === row;
};

/**
 * ⌘K's palette is a combobox over a listbox, its field taking the keyboard.
 * The shelf's actions show the user's own keys (New Note's are changed in
 * the scene's data), and the palette never lists itself.
 */
const paletteOpenCheck = async (page: Page): Promise<string | null> => {
  const mac = await isMacPage(page);
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  const field = palette.getByRole("combobox");

  if (!(await field.evaluate((node) => node === document.activeElement))) {
    return "the palette's field doesn't have the keyboard";
  }

  if ((await palette.getByRole("listbox").count()) !== 1) {
    return "the palette has no listbox";
  }

  // The field is named by the label it points at.
  const label = await field.evaluate((node) =>
    document
      .querySelector(
        `#${CSS.escape(node.getAttribute("aria-labelledby") ?? "")}`
      )
      ?.textContent?.trim()
  );

  if (label !== "Find an item or action") {
    return `the label the field points at says ${JSON.stringify(label)}`;
  }

  if (!(await pointsAtHighlight(palette))) {
    return "the field doesn't point at the row the keyboard is on";
  }

  const newNote = await palette
    .getByRole("option", { name: /^New Note/u })
    .textContent();

  if (!newNote.includes(mac ? "⌥⌘J" : "Ctrl+Alt+J")) {
    return `New Note shows ${JSON.stringify(newNote)}, not the user's keys`;
  }

  if (
    (await palette.getByRole("option", { name: /Command Palette/u }).count()) >
    0
  ) {
    return "the palette lists itself";
  }

  return (await highlighted(palette)) === "shelf:New Note"
    ? null
    : `the palette opens on ${await highlighted(palette)}, not its first row`;
};

/**
 * The palette's keys: Escape gives focus back without hiding the shelf,
 * Return on an item opens it in the list, ↓ walks the rows and Return runs
 * one, ⌘K again closes it, and a menu-bar command closes it and then runs.
 */
const paletteKeysCheck = async (page: Page): Promise<string | null> => {
  const search = page.getByRole("textbox", { name: "Search the shelf" });

  await search.focus();

  const before = await callCount(page);

  await openPalette(page);
  await page.keyboard.press("Escape");
  await paletteClosed(page);

  if (!(await search.evaluate((node) => node === document.activeElement))) {
    return "Escape didn't give focus back to the search field";
  }

  const escaped = await calls(page, before);

  if (escaped.some((call) => call.call === "hide")) {
    return "Escape in the palette hid the shelf";
  }

  let palette = await openPalette(page);

  await page.keyboard.type("movers for monday");

  if ((await highlighted(palette)) !== `item:${uuid(ENTRY_A)}`) {
    return `typing "movers for monday" highlights ${await highlighted(palette)}`;
  }

  if (!(await pointsAtHighlight(palette))) {
    return "after a search, the field doesn't point at the row the keyboard is on";
  }

  await page.keyboard.press("Enter");
  await paletteClosed(page);

  if ((await selectedRow(page)) !== uuid(ENTRY_A)) {
    return "Return on an item didn't open it in the list";
  }

  const focus = await focused(page);

  if (focus.row !== uuid(ENTRY_A)) {
    return "the item opened from the palette doesn't have the keyboard";
  }

  palette = await openPalette(page);

  if (
    (await palette.getByText("Selected Item", { exact: true }).count()) !== 1
  ) {
    return "the selected item's actions aren't offered";
  }

  await page.keyboard.type("new");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");

  if ((await highlighted(palette)) !== "shelf:New Drawing…") {
    return `↓↓ after "new" highlights ${await highlighted(palette)}`;
  }

  const drawing = await callCount(page);

  await page.keyboard.press("Enter");
  await paletteClosed(page);

  const drew = await calls(page, drawing);

  if (!drew.some((call) => call.call === "newDrawing")) {
    return "Return on New Drawing didn't start one";
  }

  palette = await openPalette(page);
  await page.keyboard.type("zzqx");

  if (!(await palette.getByText("No items or actions match").isVisible())) {
    return "a search that finds nothing doesn't say so";
  }

  await page.evaluate("globalThis.__emit('command', { kind: 'palette' })");
  await paletteClosed(page);

  await openPalette(page);
  await page.evaluate("globalThis.__emit('command', { kind: 'newNote' })");
  await paletteClosed(page);

  const typing = await page.evaluate(
    "document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable"
  );

  return typing === true
    ? null
    : "New Note's keys with the palette open didn't close it and start a note";
};

/** ⋯ › Command Palette, as a person chooses it. */
const paletteFromMenu = async (page: Page): Promise<Locator> => {
  await page.locator("header").getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Command Palette/u }).click();

  const palette = page.getByRole("dialog", { name: "Command Palette" });

  await palette.waitFor();

  return palette;
};

/** Command Palette in the ⋯ menu opens the palette; Escape gives focus back to ⋯. */
const paletteFromMenuCheck = async (page: Page): Promise<string | null> => {
  const more = page.locator("header").getByRole("button", { name: "More" });
  const palette = await paletteFromMenu(page);

  await page.waitForTimeout(200);

  if (
    !(await palette
      .getByRole("combobox")
      .evaluate((node) => node === document.activeElement))
  ) {
    return "the palette opened from ⋯ doesn't have the keyboard";
  }

  await page.keyboard.press("Escape");
  await paletteClosed(page);

  return (await more.evaluate((node) => node === document.activeElement))
    ? null
    : "Escape didn't give focus back to ⋯";
};

/** With B selected, ⋯ › Command Palette offers B's actions, and Check Off checks B off. */
const paletteFromMenuSelectedCheck = async (
  page: Page
): Promise<string | null> => {
  await select(page, ROW_B);

  const palette = await paletteFromMenu(page);

  if (
    (await palette.getByText("Selected Item", { exact: true }).count()) !== 1
  ) {
    return "the palette opened from ⋯ offers nothing for the selected item";
  }

  const before = await callCount(page);

  await palette
    .getByRole("option", { name: /^(?:Check Off|Uncheck)(?! All)/u })
    .click();
  await paletteClosed(page);

  const sent = await calls(page, before);

  return sent.some(
    (call) =>
      call.call === "apply" &&
      JSON.stringify(call.arg) ===
        JSON.stringify({ id: uuid(ROW_B), type: "toggleDone" })
  )
    ? null
    : `Check Off from ⋯'s palette asked main for ${JSON.stringify(sent)}`;
};

/** With A and B picked, ⋯ › Command Palette offers the picked items' actions. */
const paletteFromMenuPickedCheck = async (
  page: Page
): Promise<string | null> => {
  await pickOne(page, ENTRY_A);
  await pickOne(page, ROW_B);

  const palette = await paletteFromMenu(page);

  return (await palette
    .getByText("2 Picked Items", { exact: true })
    .count()) === 1 &&
    (await palette.getByRole("option", { name: /^Copy as List/u }).count()) ===
      1
    ? null
    : "the palette opened from ⋯ offers nothing for the 2 picked items";
};

/** With checked items folded under Done, "archive" and Return open the Archive: the action named exactly that comes before Archive Checked Items. */
const paletteExactArchiveCheck = async (page: Page): Promise<string | null> => {
  const palette = await openPalette(page);

  await page.keyboard.type("archive");

  if ((await highlighted(palette)) !== "shelf:Archive") {
    return `"archive" highlights ${await highlighted(palette)}, not Archive`;
  }

  const before = await callCount(page);

  await page.keyboard.press("Enter");
  await paletteClosed(page);

  const sent = await calls(page, before);

  return sent.some((call) => call.call === "openArchive") &&
    !sent.some((call) => call.call === "apply")
    ? null
    : `"archive" and Return asked main for ${JSON.stringify(sent)}, not the Archive`;
};

/** The palette opened over B's menu gives the keyboard back to B on Escape, and to the item opened next after Check Off. */
const paletteFromItemMenuCheck =
  (open: (page: Page) => Promise<void>) =>
  async (page: Page): Promise<string | null> => {
    await open(page);
    await openPalette(page);
    await page.keyboard.press("Escape");
    await paletteClosed(page);

    const escaped = await focused(page);

    if (escaped.row !== uuid(ROW_B)) {
      return `Escape in the palette opened over B's menu left the keyboard on ${JSON.stringify(escaped)}`;
    }

    await open(page);
    await runInPalette(page, "check off");

    const checked = await focused(page);

    const next = await page
      .locator('[data-item-id][aria-current="true"]')
      .getAttribute("data-item-id");

    return checked.row !== null && checked.row === next
      ? null
      : `Check Off in the palette opened over B's menu left the keyboard on ${JSON.stringify(checked)}, with ${String(next)} open`;
  };

/**
 * Escape on ⋯ gives it focus back, so ⌫ and Space act on ⋯, never on the
 * selection or picks it kept: Space opens its menu again.
 */
const menuEscapeCheck = async (page: Page): Promise<string | null> => {
  await page.locator("header").getByRole("button", { name: "More" }).click();
  await page.keyboard.press("Escape");
  await menuClosed(page);

  const label = await focusedLabel(page);

  if (label !== "More") {
    return `Escape on ⋯ left focus on "${label}", not on ⋯`;
  }

  const before = await callCount(page);

  await page.keyboard.press("Backspace");
  await page.keyboard.press("Space");
  await page.getByRole("menu").waitFor();
  await page.keyboard.press("Escape");
  await menuClosed(page);

  const after = await calls(page, before);
  const sent = after.filter((call) => call.call === "apply");

  return sent.length === 0
    ? null
    : `⌫ and Space after Escape on ⋯ changed ${JSON.stringify(sent)}`;
};

/** Opening ⋯ keeps the selected item, Escape leaves it alone, and a click on empty space still lets go of it. */
const menuKeepsSelectionCheck = async (page: Page): Promise<string | null> => {
  await select(page, ROW_B);

  const escaped = await menuEscapeCheck(page);

  if (escaped !== null) {
    return escaped;
  }

  if ((await selectedRow(page)) !== uuid(ROW_B)) {
    return `opening ⋯ left ${String(await selectedRow(page))} selected, not B`;
  }

  await clickEmptySpace(page);

  if (!(await nothingOpen(page))) {
    return "a click on empty space after ⋯ left the item open or focused";
  }

  await select(page, ROW_B);

  return await menuArchiveKeyCheck(page);
};

/** With A and B picked, Escape on ⋯ leaves both alone, and A there doesn't archive them. */
const menuKeepsPicksCheck = async (page: Page): Promise<string | null> => {
  await pickOne(page, ENTRY_A);
  await pickOne(page, ROW_B);

  return (await menuEscapeCheck(page)) ?? (await menuArchiveKeyCheck(page));
};

/** A on ⋯, after Escape gave it focus back, archives nothing ⋯ kept: it starts a note, as any other letter there does. */
const menuArchiveKeyCheck = async (page: Page): Promise<string | null> => {
  await page.locator("header").getByRole("button", { name: "More" }).click();
  await page.keyboard.press("Escape");
  await menuClosed(page);

  const before = await callCount(page);

  await page.keyboard.press("a");
  await page.waitForTimeout(150);

  const after = await calls(page, before);
  const sent = after.filter((call) => call.call === "apply");

  return sent.length === 0
    ? null
    : `A after Escape on ⋯ changed ${JSON.stringify(sent)}`;
};

/** The item whose details show, or null on the list. */
const detailsId = async (page: Page): Promise<string | null> => {
  const view = page.locator("[data-details-view]");

  if ((await view.count()) === 0) {
    return null;
  }

  return await view.getAttribute("data-details-view");
};

/** Runs the palette row whose label is typed, as Return does, and waits for the palette to go. */
const runInPalette = async (page: Page, label: string): Promise<void> => {
  await openPalette(page);
  await page.keyboard.type(label);
  await page.keyboard.press("Enter");
  await paletteClosed(page);
};

/** ⌘-click, or Ctrl-click on Windows, picks one row. Chromium on the macOS host makes a real Ctrl-click a right-click, so Windows' is dispatched. */
const pickOne = async (page: Page, n: number): Promise<void> => {
  const card = item(page, n).locator("button:not([role=checkbox])").first();

  await ((await isMacPage(page))
    ? card.click({ modifiers: ["Meta"] })
    : card.dispatchEvent("click", { ctrlKey: true }));
};

/**
 * With one row picked and none selected, the Selected Item rows act on the
 * picked one: Link Window… asks main to link it, and a field row opens its
 * details on that field.
 */
const palettePickedOneCheck =
  (label: string, field: (page: Page) => Locator | null) =>
  async (page: Page): Promise<string | null> => {
    await pickOne(page, ROW_B);

    const before = await callCount(page);

    await runInPalette(page, label);

    if ((await page.getByText("Select an item first").count()) > 0) {
      return `${label} on the picked item said "Select an item first"`;
    }

    const shown = field(page);

    if (shown === null) {
      const sent = await calls(page, before);

      return sent.some(
        (call) => call.call === "linkWindows" && call.arg === uuid(ROW_B)
      )
        ? null
        : `${label} on the picked item asked main for ${JSON.stringify(sent)}`;
    }

    if ((await shown.count()) === 0) {
      return `${label} on the picked item didn't open its details on that field`;
    }

    const opened = await detailsId(page);

    return opened === uuid(ROW_B)
      ? null
      : `${label} on the picked item opened details on ${opened}`;
  };

/** The words of whatever has the keyboard: the field being typed in. */
const activeWords = async (page: Page): Promise<string> =>
  String(
    await page.evaluate("document.activeElement?.textContent ?? ''")
  ).trim();

/** Escape in the palette, opened while an item's words are edited, puts the caret back where it was in the same edit, for the very next key. */
const paletteEditEscapeCheck = async (page: Page): Promise<string | null> => {
  await editRow(page, ENTRY_A);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");

  const before = await activeWords(page);

  await openPalette(page);
  await page.keyboard.press("Escape");
  await page.keyboard.type("Z");
  await paletteClosed(page);

  if (
    (await item(page, ENTRY_A)
      .getByRole("textbox", { name: "Edit item" })
      .count()) === 0
  ) {
    return "the item's editor closed while the palette was open";
  }

  const after = await activeWords(page);
  const want = `${before.slice(0, -2)}Z${before.slice(-2)}`;

  return after === want
    ? null
    : `typing after Escape gave ${JSON.stringify(after)}, not ${JSON.stringify(want)}`;
};

/** A menu-bar command pressed while the palette fades out runs from where it opened: Take Screenshot still goes into the note being written. */
const paletteFadeCommandCheck = async (page: Page): Promise<string | null> => {
  await page.getByRole("textbox", { name: /^New note in/u }).click();
  await page.keyboard.type("Call the caretaker");
  await openPalette(page);

  const before = await callCount(page);

  await page.keyboard.press("Escape");
  await page.evaluate(
    "globalThis.__emit('command', { kind: 'takeScreenshot' })"
  );
  await paletteClosed(page);

  const sent = await calls(page, before);

  if (sent.some((call) => call.call === "saveScreenshot")) {
    return "the screenshot was saved on its own, not into the note being written";
  }

  return (await page.getByRole("img", { name: /^Picture 1/u }).count()) > 0
    ? null
    : "the screenshot pressed during the fade didn't go into the note";
};

/** The palette doesn't open over Keyboard Shortcuts, and ⌘K during its fade after choosing Keyboard Shortcuts leaves only the sheet. */
const paletteOverDialogCheck = async (page: Page): Promise<string | null> => {
  const palette = page.getByRole("dialog", { name: "Command Palette" });

  await openShortcuts(page);
  await page.evaluate("globalThis.__emit('command', { kind: 'palette' })");
  await page.waitForTimeout(300);

  if ((await palette.count()) > 0) {
    return "⌘K opened the palette over Keyboard Shortcuts";
  }

  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await openPalette(page);
  await page.keyboard.type("keyboard shortcuts");
  await page.keyboard.press("Enter");
  await page.evaluate("globalThis.__emit('command', { kind: 'palette' })");
  await page.waitForTimeout(400);

  if ((await palette.count()) > 0) {
    return "⌘K during the fade opened the palette with Keyboard Shortcuts";
  }

  if ((await page.getByRole("dialog").count()) !== 1) {
    return "choosing Keyboard Shortcuts didn't open the sheet";
  }

  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });

  // Dismissed and asked for again during the fade, the palette opens anew: empty and with the keyboard.
  await openPalette(page);
  await page.keyboard.type("zzqx");
  await page.keyboard.press("Escape");
  await page.evaluate("globalThis.__emit('command', { kind: 'palette' })");
  await page.waitForTimeout(400);

  const field = palette.getByRole("combobox");

  if ((await field.count()) !== 1) {
    return "⌘K during the fade after Escape didn't open the palette again";
  }

  if ((await field.inputValue()) !== "") {
    return `the palette opened again with ${JSON.stringify(await field.inputValue())} still typed`;
  }

  return (await field.evaluate((node) => node === document.activeElement))
    ? null
    : "the palette opened again without the keyboard";
};

/** Opened from a note being written, the palette offers the note's own fields, and Add Description adds one to it. */
const paletteDraftFieldsCheck = async (page: Page): Promise<string | null> => {
  await page.getByRole("textbox", { name: /^New note in/u }).click();
  await page.keyboard.type("Call the caretaker");
  await runInPalette(page, "add description");

  return (await page.getByRole("textbox", { name: "Description" }).count()) ===
    1 && (await page.locator("[data-details-view]").count()) === 0
    ? null
    : "Add Description from the palette didn't add a description to the note being written";
};

/** With a row picked and a note started by its keys, the note's Add Description comes first, as its keys add it to the note. */
const paletteDraftBeforePickedCheck = async (
  page: Page
): Promise<string | null> => {
  await pickOne(page, ROW_B);
  await page.evaluate("globalThis.__emit('command', { kind: 'newNote' })");
  await page
    .getByRole("textbox", { name: /^New note in/u })
    .and(page.locator(":focus"))
    .waitFor();
  await page.keyboard.type("Call the caretaker");

  const palette = await openPalette(page);

  await page.keyboard.type("add description");

  if ((await highlighted(palette)) !== "draft:Add Description") {
    return `"add description" highlights ${await highlighted(palette)}, not the note's`;
  }

  await page.keyboard.press("Enter");
  await paletteClosed(page);

  return (await page.getByRole("textbox", { name: "Description" }).count()) ===
    1 && (await page.locator("[data-details-view]").count()) === 0
    ? null
    : "Add Description didn't add a description to the note being written";
};

/** Add Description pressed while the palette fades after choosing B opens B's details, not those of the item selected before. */
const paletteFadeFieldCheck = async (page: Page): Promise<string | null> => {
  await select(page, ENTRY_A);
  await openPalette(page);
  await page.keyboard.type("upload test fails");
  await page.keyboard.press("Enter");
  await page.evaluate(
    "globalThis.__emit('command', { kind: 'field', field: 'description' })"
  );
  await paletteClosed(page);
  await page.locator("[data-details-view]").waitFor();

  const opened = await detailsId(page);

  return opened === uuid(ROW_B)
    ? null
    : `Add Description pressed during the fade opened details on ${opened}, not the chosen item`;
};

/** Choosing B in the palette over A's details gives B's row the keyboard. */
const paletteFromDetailsCheck = async (page: Page): Promise<string | null> => {
  await details(page, ENTRY_A);
  await runInPalette(page, "upload test fails");

  const focus = await focused(page);

  return focus.row === uuid(ROW_B) && focus.onRow
    ? null
    : `choosing B over A's details left the keyboard on ${JSON.stringify(focus)}`;
};

/** An item whose words were edited out of the search, chosen in the palette by its new words, stays shown with the keyboard. */
const paletteEditedOutOfSearchCheck = async (
  page: Page
): Promise<string | null> => {
  await page.getByRole("textbox", { name: "Search the shelf" }).click();
  await page.keyboard.type("movers");
  await editRow(page, ENTRY_A);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Pack the crates");
  // Its new words reach the shelf, and the palette, after the live edit's pause.
  await page.waitForTimeout(500);
  await runInPalette(page, "pack the crates");

  if (await rowLeft(page, uuid(ENTRY_A))) {
    return "the item chosen by its new words left the list";
  }

  const focus = await focused(page);

  return focus.row === uuid(ENTRY_A) && focus.onRow
    ? null
    : `the item chosen by its new words doesn't have the keyboard: ${JSON.stringify(focus)}`;
};

/** The quit prompt closes the open palette and takes the keyboard, and nothing the palette showed runs. */
const paletteQuitClosesCheck = async (page: Page): Promise<string | null> => {
  await openPalette(page);
  await page.keyboard.type("new drawing");

  const before = await callCount(page);

  await page.evaluate(
    `globalThis.__emit("view", ${JSON.stringify({
      ...shelfView(),
      status: {
        ...STATUS,
        quitPrompt: { count: 2, message: SAVE_FAILED, state: "asking" },
        saveError: SAVE_FAILED,
      },
    })})`
  );
  await paletteClosed(page);
  await page.evaluate("globalThis.__emit('command', { kind: 'palette' })");
  await page.waitForTimeout(300);

  if ((await paletteDialog(page).count()) > 0) {
    return "⌘K opened the palette over the quit prompt";
  }

  const inPrompt = await page.evaluate(
    "document.activeElement?.closest('[role=alertdialog]') !== null"
  );

  if (inPrompt !== true) {
    return "the quit prompt doesn't have the keyboard";
  }

  const sent = await calls(page, before);

  return sent.some((call) => call.call === "newDrawing")
    ? "the palette's highlighted New Drawing ran when the quit prompt came"
    : null;
};

/** Asked for again during the fade, the palette stays closed when the window loses focus or main shows an item meanwhile. */
const paletteReopenDismissedCheck =
  (dismiss: (page: Page) => Promise<void>) =>
  async (page: Page): Promise<string | null> => {
    await openPalette(page);
    await page.keyboard.press("Escape");
    await page.evaluate("globalThis.__emit('command', { kind: 'palette' })");
    await dismiss(page);
    await page.waitForTimeout(400);

    return (await page
      .getByRole("dialog", { name: "Command Palette" })
      .count()) === 0
      ? null
      : "the palette asked for during its fade opened again after it was dismissed";
  };

/** ⌘K twice just after a choice's palette has gone: it opens and closes again, and nothing is left waiting. */
const paletteToggleTwiceAfterChoiceCheck = async (
  page: Page
): Promise<string | null> => {
  await openPalette(page);
  await page.keyboard.type("upload test fails");
  await page.evaluate(`new MutationObserver((_, observer) => {
    if (document.querySelector("[data-command-palette]") === null) {
      observer.disconnect();
      setTimeout(() => {
        globalThis.__emit("command", { kind: "palette" });
        globalThis.__emit("command", { kind: "palette" });
      }, 4);
    }
  }).observe(document.body, { childList: true, subtree: true })`);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);

  if ((await paletteDialog(page).count()) > 0) {
    return "⌘K twice after the choice left the palette open";
  }

  if ((await selectedRow(page)) !== uuid(ROW_B)) {
    return "the chosen item isn't selected";
  }

  const palette = await openPalette(page);

  await page.waitForTimeout(300);

  if ((await palette.count()) !== 1) {
    return "the palette didn't stay open when asked for afterwards";
  }

  await page.keyboard.press("Escape");
  await paletteClosed(page);

  return (await paletteDialog(page).count()) === 0
    ? null
    : "Escape didn't close the palette afterwards";
};

/** ⌘K and the window losing focus in one turn leave the palette closed, and ⌘K opens it afterwards. */
const paletteOpenCloseBatchedCheck = async (
  page: Page
): Promise<string | null> => {
  await page.evaluate(
    "globalThis.__emit('command', { kind: 'palette' }); window.dispatchEvent(new Event('blur'))"
  );
  await page.waitForTimeout(300);

  if ((await paletteDialog(page).count()) > 0) {
    return "the palette opened though the window lost focus in the same turn";
  }

  const palette = await openPalette(page);

  return (await palette
    .getByRole("combobox")
    .evaluate((node) => node === document.activeElement))
    ? null
    : "the palette opened afterwards without the keyboard";
};

/** A choice runs as it is made, not after the fade: New Drawing reaches main at once, whatever is pressed next. */
const paletteChoiceAtOnceCheck = async (page: Page): Promise<string | null> => {
  await openPalette(page);
  await page.keyboard.type("new drawing");

  const before = await callCount(page);

  const sent = String(
    await page.evaluate(`(() => {
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
      return JSON.stringify(globalThis.__calls.slice(${before}).map((each) => each.call));
    })()`)
  );

  return sent.includes("newDrawing")
    ? null
    : `Return on New Drawing had sent ${sent} when it returned`;
};

/** A command and then ⌘K while the palette fades: the command runs and the palette opens again. */
const paletteCommandThenReopenCheck = async (
  page: Page
): Promise<string | null> => {
  await openPalette(page);
  await page.keyboard.press("Escape");
  await page.evaluate(
    "globalThis.__emit('command', { kind: 'newNote' }); globalThis.__emit('command', { kind: 'palette' })"
  );
  await page.waitForTimeout(400);

  const field = paletteDialog(page).getByRole("combobox");

  if ((await field.count()) !== 1) {
    return "⌘K after a command during the fade didn't open the palette";
  }

  return (await field.evaluate((node) => node === document.activeElement))
    ? null
    : "the palette opened again without the keyboard";
};

/** B chosen over a selected A and deleted by main before the next key: that key's action has no item, and never falls back to A. */
const paletteChosenDeletedCheck =
  (
    command: string,
    bad: (page: Page, from: number) => Promise<string | null>
  ) =>
  async (page: Page): Promise<string | null> => {
    await select(page, ENTRY_A);
    await openPalette(page);
    await page.keyboard.type("upload test fails");

    const before = await callCount(page);

    await page.keyboard.press("Enter");
    await page.evaluate(
      `globalThis.__emit("view", ${JSON.stringify({
        ...shelfView({
          ...DOC,
          items: DOC.items.filter((each) => each.id !== uuid(ROW_B)),
        }),
      })})`
    );
    await page
      .locator(`[data-item-id="${uuid(ROW_B)}"]`)
      .waitFor({ state: "detached" });
    await page.evaluate(`globalThis.__emit('command', ${command})`);
    await paletteClosed(page);
    await page.waitForTimeout(200);

    return await bad(page, before);
  };

/** Chosen by its old words while its new ones are still on their way to main, an item edited out of the search stays shown once they land. */
const paletteEditedUnechoedCheck = async (
  page: Page
): Promise<string | null> => {
  await page.getByRole("textbox", { name: "Search the shelf" }).click();
  await page.keyboard.type("movers");
  await editRow(page, ENTRY_A);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Pack the crates");

  const palette = await openPalette(page);

  await page.keyboard.type("movers for monday");

  if ((await highlighted(palette)) !== `item:${uuid(ENTRY_A)}`) {
    return `"movers for monday" highlights ${await highlighted(palette)}: the edit already reached the shelf`;
  }

  await page.keyboard.press("Enter");
  await paletteClosed(page);
  await page.evaluate("globalThis.__releaseViews()");
  await page.waitForTimeout(200);

  if (await rowLeft(page, uuid(ENTRY_A))) {
    return "the chosen item left the list when its new words landed";
  }

  const focus = await focused(page);

  return focus.row === uuid(ENTRY_A) && focus.onRow
    ? null
    : `the chosen item doesn't have the keyboard: ${JSON.stringify(focus)}`;
};

/** Lets main's oldest held view land, in a render of its own; how many it still holds. */
const landOneView = async (page: Page): Promise<number> => {
  const waiting = Number(await page.evaluate("globalThis.__releaseView()"));

  await page.waitForTimeout(200);

  return waiting;
};

/** Chosen by its old words with two edits on their way to main, the first still in the search and the last out of it, an item stays shown as each lands in its own render. */
const paletteEditedTwiceCheck = async (page: Page): Promise<string | null> => {
  await page.getByRole("textbox", { name: "Search the shelf" }).click();
  await page.keyboard.type("movers");
  await editRow(page, ENTRY_A);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Pack for the movers");
  // The live edit sends these words after its pause.
  await page.waitForTimeout(500);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Pack the crates");

  const palette = await openPalette(page);

  await page.keyboard.type("movers for monday");

  if ((await highlighted(palette)) !== `item:${uuid(ENTRY_A)}`) {
    return `"movers for monday" highlights ${await highlighted(palette)}: an edit already reached the shelf`;
  }

  await page.keyboard.press("Enter");
  await paletteClosed(page);

  // Main's echo of each edit, in renders of their own: the first still found by "movers", the last not.
  const afterFirst = await landOneView(page);

  if (await rowLeft(page, uuid(ENTRY_A))) {
    return "the chosen item left the list as its first edit landed";
  }

  const afterLast = await landOneView(page);

  if (await rowLeft(page, uuid(ENTRY_A))) {
    return "the chosen item left the list as its last edit landed";
  }

  if (afterFirst !== 1 || afterLast !== 0) {
    return `setup: main held ${afterFirst + 1} views, not one per edit`;
  }

  const focus = await focused(page);

  return focus.row === uuid(ENTRY_A) && focus.onRow
    ? null
    : `the chosen item doesn't have the keyboard: ${JSON.stringify(focus)}`;
};

/** Edit chosen in the palette for the item being edited leaves that edit going: Backspace takes a letter off, not the item off the shelf. */
const paletteEditWhileEditingCheck = async (
  page: Page
): Promise<string | null> => {
  await editRow(page, ENTRY_A);

  const before = await activeWords(page);
  const palette = await openPalette(page);

  await page.keyboard.type("edit");

  if ((await highlighted(palette)) !== "item:Edit") {
    return `setup: "edit" highlights ${await highlighted(palette)}`;
  }

  await page.keyboard.press("Enter");
  await paletteClosed(page);
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(200);

  if (await rowLeft(page, uuid(ENTRY_A))) {
    return "Backspace after Edit took the item off the shelf";
  }

  const after = await activeWords(page);

  return after === before.slice(0, -1)
    ? null
    : `Backspace after Edit left ${JSON.stringify(after)}, not ${JSON.stringify(before.slice(0, -1))}`;
};

/** Searches the shelf for B's step "Add a retry". */
const searchRetry = async (page: Page): Promise<void> => {
  await page.getByRole("textbox", { name: SEARCH_FIELD }).click();
  await page.keyboard.type("add a retry");
};

/** B's details, found by its step, stay B's in the palette once that step is removed and the search no longer finds B. */
const paletteDetailsOutOfSearchCheck = async (
  page: Page
): Promise<string | null> => {
  await searchRetry(page);
  await details(page, ROW_B);
  await page.getByRole("button", { name: "Remove step 2" }).click();

  const palette = await openPalette(page);

  return (await palette.getByText("Selected Item", { exact: true }).count()) ===
    1
    ? null
    : "with B's details open, the palette offers nothing for B once the search no longer finds it";
};

/** B, chosen in the palette under a search that finds it, then edited out of it in its details: going back keeps the search. */
const paletteJumpThenEditCheck = async (page: Page): Promise<string | null> => {
  await searchRetry(page);
  await runInPalette(page, "upload test fails");
  await details(page, ROW_B);
  await page.getByRole("button", { name: "Remove step 2" }).click();
  await page.getByRole("button", { name: "Back to the list" }).click();
  await page.waitForTimeout(200);

  const { query } = await listed(page);

  return query === "add a retry"
    ? null
    : `going back from B's details searched ${JSON.stringify(query)}`;
};

/** B, chosen in the palette under from:here, then the shelf beside another window: the list keeps from:here, now that window's item. With `editing`, B's words are open with nothing changed when it is chosen. */
const paletteJumpThenOtherWindowCheck =
  (editing: boolean) =>
  async (page: Page): Promise<string | null> => {
    if (editing) {
      await editRow(page, ROW_B);
    }

    await runInPalette(page, "upload test fails");

    const view = hereView(true);

    await page.evaluate(
      `globalThis.__emit("view", ${JSON.stringify({
        ...view,
        here: { ...view.here, ids: [uuid(16)], label: "Mail · Keys", seq: 2 },
      })})`
    );
    await page.waitForTimeout(200);

    const shown = await listed(page);

    return shown.query === "from:here" &&
      isDeepStrictEqual(shown.ids, [uuid(16)])
      ? null
      : `beside the other window the list shows ${JSON.stringify(shown)}`;
  };

/** Escape pressed as soon as Keyboard Shortcuts is chosen in the palette closes the sheet. */
const paletteShortcutsEscapeCheck = async (
  page: Page
): Promise<string | null> => {
  await openPalette(page);
  await page.keyboard.type("keyboard shortcuts");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  return (await page.getByRole("dialog").count()) === 0
    ? null
    : "Escape right after choosing Keyboard Shortcuts left a dialog open";
};

/** A, scrolled out of view with its details open, chosen in the palette: its row is in view when the list comes back. */
const paletteDetailsScrolledCheck = async (
  page: Page
): Promise<string | null> => {
  await select(page, ENTRY_A);
  // The click's own reveal has run.
  await page.waitForTimeout(150);

  const inView = async (): Promise<boolean> =>
    (await page.evaluate(`(() => {
      const list = document.querySelector(".shelf-list:not([data-details])").getBoundingClientRect();
      const row = document.querySelector('[data-item-id="${uuid(ENTRY_A)}"]').getBoundingClientRect();

      return row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
    })()`)) === true;

  await page.evaluate(`(() => {
    const list = document.querySelector(".shelf-list");

    list.scrollTop = list.scrollHeight;
  })()`);
  await page.waitForTimeout(100);

  if (await inView()) {
    return "setup: the list doesn't scroll far enough to hide A";
  }

  await page.evaluate(
    "globalThis.__emit('command', { kind: 'field', field: 'description' })"
  );
  await page.locator("[data-details-view]").waitFor();
  await runInPalette(page, "movers for monday");
  await page.waitForTimeout(200);

  if ((await detailsId(page)) !== null) {
    return "choosing A over its details didn't go back to the list";
  }

  const focus = await focused(page);

  if (focus.row !== uuid(ENTRY_A)) {
    return `the chosen item doesn't have the keyboard: ${JSON.stringify(focus)}`;
  }

  return (await inView()) ? null : "the chosen item's row is out of view";
};

/** In an item's details the palette offers what its ⋯ menu does there, not Details: a removed step still comes back with ⌘Z. */
const paletteDetailsUndoCheck = async (page: Page): Promise<string | null> => {
  await details(page, ROW_B);
  await page.getByRole("button", { name: "Remove step 2" }).click();

  const palette = await openPalette(page);

  await page.keyboard.type("details");

  if (
    (await palette
      .getByRole("option", { exact: true, name: /^Details/u })
      .count()) > 0
  ) {
    return "the palette offers Details for the item whose details show";
  }

  await page.keyboard.press("Escape");
  await paletteClosed(page);
  await page.evaluate("globalThis.__emit('command', { kind: 'undo' })");
  await page.waitForTimeout(200);

  const steps = await page.getByRole("textbox", { name: /^Step /u }).count();

  return steps === 3 ? null : `Undo after the palette left ${steps} steps`;
};

const shortcutRow = (page: Page, id: string): Locator =>
  page.locator(`[data-shortcut="${id}"]`);

/** The button that shows a shortcut's keys and records new ones. */
const shortcutButton = (page: Page, id: string): Locator =>
  shortcutRow(page, id).getByRole("button", { name: /^(?:Change|Recording)/u });

const isMacPage = async (page: Page): Promise<boolean> => {
  const mac = await page.evaluate("navigator.userAgent.includes('Mac')");

  return mac === true;
};

const CallsSchema = z.array(z.object({ arg: z.unknown(), call: z.string() }));

/** What the page asked the fake main process for so far, in order: operations, copies, opens. */
const calls = async (page: Page, from = 0) => {
  const all = CallsSchema.parse(
    JSON.parse(
      String(await page.evaluate("JSON.stringify(globalThis.__calls)"))
    )
  );

  return all.slice(from);
};

/** The tutorial actions the page sent, each kind and id once: a page asks again until main answers. */
const tutorialAsks = async (page: Page): Promise<readonly string[]> => {
  const sent = await calls(page);

  return [
    ...new Set(
      sent
        .filter((each) => each.call === "tutorial")
        .map((each) => JSON.stringify(each.arg))
    ),
  ];
};

const FocusSchema = z.object({
  onRow: z.boolean(),
  row: z.string().nullable(),
  tag: z.string(),
});

/** The item focus is in, and whether it is on the item itself rather than a control inside it. */
const focused = async (page: Page) =>
  FocusSchema.parse(
    await page.evaluate(`(() => {
      const active = document.activeElement;

      return {
        onRow: active?.hasAttribute("data-row-keys") ?? false,
        row: active?.closest("[data-item-id]")?.getAttribute("data-item-id") ?? null,
        tag: active?.tagName ?? "",
      };
    })()`)
  );

/** The command key the page reads: ⌘ on a Mac, Ctrl elsewhere. */
const commandKey = async (page: Page): Promise<"Meta" | "Control"> => {
  const mac = await page.evaluate("navigator.userAgent.includes('Mac')");

  return mac === true ? "Meta" : "Control";
};

/** A new drawing on a blank page. */
const BLANK_DRAWING = {
  image: null,
  marks: [],
  pinMode: false,
  quitting: false,
  seq: 1,
} as const;

/** A pen stroke across the blank page. */
const drawStroke = async (page: Page, y: number): Promise<void> => {
  await page.mouse.move(200, y);
  await page.mouse.down();
  await page.mouse.move(320, y + 40, { steps: 6 });
  await page.mouse.up();
};

/** A point of the drawing canvas, in its CSS pixels, where the mouse goes for it. */
const onCanvas = async (
  page: Page,
  x: number,
  y: number
): Promise<{ readonly x: number; readonly y: number }> => {
  const box = await page.locator("canvas").first().boundingBox();

  return { x: (box?.x ?? 0) + x, y: (box?.y ?? 0) + y };
};

const clickCanvas = async (page: Page, x: number, y: number): Promise<void> => {
  const at = await onCanvas(page, x, y);

  await page.mouse.click(at.x, at.y);
};

/** A drag across the canvas; `release: false` keeps the button down, as a marquee being drawn. */
const dragCanvas = async (
  page: Page,
  from: readonly [number, number],
  to: readonly [number, number],
  release = true
): Promise<void> => {
  const start = await onCanvas(page, ...from);
  const end = await onCanvas(page, ...to);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });

  if (release) {
    await page.mouse.up();
  }
};

/** What the canvas shows, to compare before and after. */
const canvasPicture = async (page: Page): Promise<string> =>
  String(await page.evaluate("document.querySelector('canvas').toDataURL()"));

const PixelsSchema = z.array(z.number());

type Box = { x: number; y: number; width: number; height: number } | null;

/** Whether two boxes on the page share any of it; a missing one never does. */
const overlaps = (a: Box, b: Box): boolean =>
  a !== null &&
  b !== null &&
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

/** The zoom the drawing window's percentage shows. */
const zoomShown = async (page: Page): Promise<number> =>
  Number(await page.locator("[data-zoom]").getAttribute("data-zoom"));

/** Turns of the wheel with Ctrl held over a canvas point: a pinch, as Chromium reports one. */
const pinchCanvas = async (
  page: Page,
  x: number,
  y: number,
  deltaY: number,
  turns: number
): Promise<void> => {
  const at = await onCanvas(page, x, y);

  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Control");

  for (let turn = 0; turn < turns; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one turn after another, as a pinch sends them.
    await page.mouse.wheel(0, deltaY);
  }

  await page.keyboard.up("Control");
  await page.waitForTimeout(100);
};

/**
 * One column of the canvas, from `top` to `bottom`: [r, g, b, a] of its
 * first inked pixel, and how many CSS pixels are inked (a 7 px stroke is
 * about 6 solid ones).
 */
const inkDown = async (
  page: Page,
  x: number,
  top: number,
  bottom: number
): Promise<{ readonly color: readonly number[]; readonly run: number }> => {
  const pixels = PixelsSchema.parse(
    await page.evaluate(
      `(() => {
        const canvas = document.querySelector("canvas");
        const ratio = canvas.width / canvas.clientWidth;
        const top = Math.round(${top} * ratio);
        const data = canvas.getContext("2d").getImageData(Math.round(${x} * ratio), top, 1, Math.round(${bottom} * ratio) - top).data;
        return [...data];
      })()`
    )
  );

  const inked = Array.from({ length: pixels.length / 4 }, (_, index) =>
    pixels.slice(index * 4, index * 4 + 4)
  ).filter((pixel) => (pixel[3] ?? 0) > 200);

  const ratio = Number(
    await page.evaluate(
      "(() => { const canvas = document.querySelector('canvas'); return canvas.width / canvas.clientWidth; })()"
    )
  );

  return { color: inked[0] ?? [], run: inked.length / ratio };
};

/** How many CSS pixels of ink a column of the canvas holds between `top` and `bottom`, its edges' antialiasing counted by their cover: a line's thickness. */
const inkCover = async (
  page: Page,
  x: number,
  top: number,
  bottom: number
): Promise<number> =>
  Number(
    await page.evaluate(
      `(() => {
        const canvas = document.querySelector("canvas");
        const ratio = canvas.width / canvas.clientWidth;
        const top = Math.round(${top} * ratio);
        const data = canvas.getContext("2d").getImageData(Math.round(${x} * ratio), top, 1, Math.round(${bottom} * ratio) - top).data;
        let cover = 0;
        for (let index = 3; index < data.length; index += 4) {
          cover += data[index] / 255;
        }
        return cover / ratio;
      })()`
    )
  );

const near = (color: readonly number[], hex: string): boolean =>
  [1, 3, 5].every(
    (start, index) =>
      Math.abs(
        (color[index] ?? -99) - Number.parseInt(hex.slice(start, start + 2), 16)
      ) <= 6
  );

const attributes = async (page: Page, selector: string, name: string) =>
  await page
    .locator(selector)
    .evaluateAll(
      (nodes, attribute) => nodes.map((node) => node.getAttribute(attribute)),
      name
    );

/** The drawing toolbar's stroke width and text size buttons, whichever show. */
const PRESET_BUTTONS =
  '[role="toolbar"][aria-label="Drawing tools"] > button:is([aria-label^="Stroke Width"], [aria-label^="Text Size"])';

const isDark = async (page: Page): Promise<boolean> =>
  (await page.evaluate(
    "matchMedia('(prefers-color-scheme: dark)').matches"
  )) === true;

/** Keeps the PNG each save sends, so a scene can look at what the export drew. */
const keepSavedPng = async (page: Page): Promise<void> => {
  await page.evaluate(`(() => {
    const save = globalThis.insetDrawing.save;
    globalThis.insetDrawing.save = (drawing) => {
      globalThis.__png = drawing.png === null ? null : [...drawing.png];
      return save(drawing);
    };
  })()`);
};

const PngSchema = z.array(z.number()).nullable();

/** Keeps the marks and pins each save sends and its picture's width, so a scene can check what Annotate keeps. */
const keepSavedMarks = async (page: Page): Promise<void> => {
  await page.evaluate(`(() => {
    const save = globalThis.insetDrawing.save;
    globalThis.insetDrawing.save = (drawing) => {
      globalThis.__kept = {
        marks: drawing.marks,
        pins: drawing.pins,
        width: drawing.png === null ? null : new DataView(drawing.png.buffer, drawing.png.byteOffset).getUint32(16),
      };
      return save(drawing);
    };
  })()`);
};

const KeptSchema = z.object({
  marks: z.array(z.unknown()),
  pins: z.array(z.object({ x: z.number(), y: z.number() })),
  width: z.number().nullable(),
});

const KeptBoxSchema = z.object({
  from: z.object({ x: z.number(), y: z.number() }),
  kind: z.literal("rect"),
  to: z.object({ x: z.number(), y: z.number() }),
  width: z.number(),
});

/** What the last save kept; it is let go of, so the next save's can be waited for. */
const takeKept = async (page: Page) => {
  await page.waitForFunction("globalThis.__kept !== undefined");

  const kept = KeptSchema.parse(await page.evaluate("globalThis.__kept"));

  await page.evaluate("globalThis.__kept = undefined");

  return kept;
};

/** Where a point of the sign-in screenshot under the marks, in its DIP, is on the screen. */
const onImage = async (
  page: Page,
  x: number,
  y: number
): Promise<{ readonly x: number; readonly y: number }> => {
  const box = await page.locator("img").first().boundingBox();
  const scale = (box?.width ?? 0) / (LOGIN.widthPx / LOGIN.pixelsPerDip);

  return { x: (box?.x ?? 0) + x * scale, y: (box?.y ?? 0) + y * scale };
};

/** Tabs on until the control with this name has focus. */
const tabTo = async (page: Page, name: string): Promise<void> => {
  for (let tab = 0; tab < 30; tab += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one Tab at a time, as a person presses it.
    await page.keyboard.press("Tab");

    // oxlint-disable-next-line no-await-in-loop -- as above.
    const label = await page.evaluate(
      "document.activeElement?.getAttribute('aria-label') ?? null"
    );

    if (label === name) {
      return;
    }
  }

  throw new Error(`Tab never reached ${name}`);
};

/** A box and a text a save kept beside the sign-in screenshot, in its DIP. */
const KEPT = [
  {
    color: "red",
    from: { x: 300, y: 160 },
    kind: "rect",
    to: { x: 660, y: 260 },
    width: 3,
  },
  {
    at: { x: 320, y: 300 },
    color: "red",
    kind: "text",
    size: 24,
    text: "Fix this",
  },
] as const;

const WidthsSchema = z.object({ plain: z.number(), sketch: z.number() });

/** Whether any pixel on the canvas is this colour. */
const canvasHas = async (page: Page, hex: string): Promise<boolean> =>
  (await page.evaluate(`(() => {
    const canvas = document.querySelector("canvas");
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    const want = [1, 3, 5].map((at) => Number.parseInt(${JSON.stringify(hex)}.slice(at, at + 2), 16));
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] > 200 && want.every((value, channel) => Math.abs(data[index + channel] - value) <= 6)) {
        return true;
      }
    }
    return false;
  })()`)) === true;

/** A box drawn and left selected, then the toolbar's colour picker opened on it. */
const pickInkForBox = async (page: Page): Promise<void> => {
  await keepSavedMarks(page);
  await page.keyboard.press("r");
  await dragCanvas(page, [200, 200], [440, 340]);
  await page
    .getByRole("button", { exact: true, name: "Custom Colour" })
    .click();
  await colorPicker(page).waitFor();
};

const hexField = (page: Page) =>
  page.getByRole("textbox", { name: "Hex colour" });

const SAVED_COLORS_KEY = "inset-shelf.saved-colors";

/** As many saved colours as fit: violet, teal, and a near-black that only its hairline shows on a dark background. */
const SAVED_COLORS = {
  [SAVED_COLORS_KEY]: JSON.stringify(["#7c3aed", "#0d9488", "#1e1b4b"]),
};

/** The item menu's swatches in order, where each sits, and whether the menu shows each whole. */
const menuSwatches = async (page: Page) =>
  await page.locator("[role=menu]").evaluate((menu) => {
    const box = menu.getBoundingClientRect();

    return Array.from(
      menu.querySelectorAll("[data-slot=dropdown-menu-swatch-item]"),
      (swatch) => {
        const rect = swatch.getBoundingClientRect();

        return {
          label: swatch.ariaLabel,
          whole: rect.left >= box.left && rect.right <= box.right,
          width: rect.width,
          y: rect.y,
        };
      }
    );
  });

const PRESET_SWATCHES = [
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Blue",
  "Purple",
  "Grey",
];

/**
 * What's wrong with the item menu's swatches: they must run presets, saved,
 * No Colour, then the picker, in rows of these sizes, each swatch whole.
 */
const swatchGridProblems = async (
  page: Page,
  saved: readonly string[],
  rows: readonly number[]
): Promise<string | null> => {
  const swatches = await menuSwatches(page);
  const labels = swatches.map((each) => each.label);

  const tops = [...new Set(swatches.map((each) => Math.round(each.y)))];

  const shown = tops.map(
    (top) => swatches.filter((each) => Math.round(each.y) === top).length
  );

  const cut = swatches.filter((each) => !each.whole || each.width < 24);

  const order = [
    ...PRESET_SWATCHES,
    ...saved.map((hex) => `Saved Colour ${hex}`),
    "No Colour",
    "Custom Colour…",
  ];

  if (!isDeepStrictEqual(labels, order)) {
    return `the saved colours must sit between the presets and No Colour, showed ${JSON.stringify(labels)}`;
  }

  if (!isDeepStrictEqual(shown, rows)) {
    return `the swatches must make rows of ${JSON.stringify(rows)}, made ${JSON.stringify(shown)}`;
  }

  return cut.length === 0
    ? null
    : `every swatch must show whole and 24px wide, not ${JSON.stringify(cut)}`;
};

const THREE_SAVED = ["#7C3AED", "#0D9488", "#1E1B4B"];

/** The saved colours in the picker, by their labels. */
const pickerSwatches = async (page: Page) =>
  await attributes(
    page,
    "[aria-label='Saved Colours'] [aria-label^='Saved Colour']",
    "aria-label"
  );

/** The saved colours as the toolbar shows them, by their labels. */
const savedSwatches = async (page: Page) =>
  await attributes(
    page,
    "[role=toolbar] [aria-label^='Saved Colour']",
    "aria-label"
  );

/** The saved colours as the page stored them. */
const storedColors = async (page: Page): Promise<readonly string[]> =>
  z
    .array(z.string())
    .parse(
      await page.evaluate(
        `JSON.parse(localStorage.getItem(${JSON.stringify(SAVED_COLORS_KEY)}) ?? "[]")`
      )
    );

/** The toolbar keeps 8 px from either edge of the window, on one line. */
const toolbarFits = async (page: Page): Promise<string | null> => {
  const toolbar = await page
    .getByRole("toolbar", { name: "Drawing tools" })
    .boundingBox();

  const width = page.viewportSize()?.width ?? 0;

  return toolbar !== null &&
    toolbar.x >= 8 &&
    toolbar.x + toolbar.width <= width - 8 &&
    toolbar.height < 48
    ? null
    : `the toolbar must fit the window on one line, it spans ${JSON.stringify(toolbar)} in ${width}`;
};

/** The box's top edge, its ink, and whether it is the colour it was drawn in. */
const boxInk = async (page: Page) => {
  const edge = await inkDown(page, 320, 190, 210);
  const ink = (await isDark(page)) ? "#f5f5f5" : "#171717";

  return { drawnInk: near(edge.color, ink), edge };
};

/** Words on the page, typed with Text, closed with Return. */
const typeText = async (
  page: Page,
  x: number,
  y: number,
  words: string
): Promise<void> => {
  await page.keyboard.press("t");
  await clickCanvas(page, x, y);
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
};

/** Retry's save has reached the fake main process, or 3 s went by; then time for a second one that shouldn't come. */
const retrySent = async (page: Page): Promise<void> => {
  await page
    .waitForFunction("globalThis.__calls.length > 0", null, { timeout: 3000 })
    .catch(() => null);
  await page.waitForTimeout(200);
};

/** Each change the page reported to main: one per change of its marks. */
const dirtyReports = async (page: Page): Promise<number> =>
  Number(await page.evaluate("globalThis.__dirty.length"));

/**
 * Round 8: nothing a locked page gets changes its marks. A drag, a click
 * with Text, the tool keys, ⌘Z, the menu bar's Undo, typing and Return in
 * the open text field, Esc, and the window's close button. Null when
 * nothing changed.
 */
const lockedPageCheck = async (page: Page): Promise<string | null> => {
  const mod = await commandKey(page);
  const field = page.getByRole("textbox", { exact: true, name: "Text" });

  // Clicking Save commits words being typed, so the field may be gone.
  const words = async (): Promise<string | null> =>
    (await field.count()) > 0 ? await field.inputValue() : null;

  const fieldBefore = await words();
  const before = await dirtyReports(page);
  const pressed = await page.locator("[aria-pressed=true]").count();

  await drawStroke(page, 300);
  await page.keyboard.press("p");
  await page.keyboard.press("x");
  await page.keyboard.press(`${mod}+z`);
  await page.evaluate('globalThis.__emit("edit", "undo")');

  if (fieldBefore !== null) {
    await field.focus();
    await page.keyboard.type(" more");
    await page.keyboard.press("Enter");
  }

  await page.keyboard.press("Escape");
  await page.evaluate('globalThis.__emit("confirmClose", "none")');
  await page.waitForTimeout(150);

  const after = await dirtyReports(page);
  const fieldAfter = await words();
  const dialogs = await page.getByRole("alertdialog").count();

  const disabled = await page
    .getByRole("toolbar", { name: "Drawing tools" })
    .getByRole("button", { disabled: false })
    .count();

  if (after !== before || fieldAfter !== fieldBefore) {
    return `the locked page changed: ${after - before} changes reported, its text ${JSON.stringify(fieldBefore)} became ${JSON.stringify(fieldAfter)}`;
  }

  if (dialogs > 0 || disabled > 0) {
    return `the locked page showed ${dialogs} dialogs and kept ${disabled} toolbar buttons enabled`;
  }

  return pressed === (await page.locator("[aria-pressed=true]").count())
    ? null
    : "a tool key picked another tool on the locked page";
};

/** How many calls the page has made so far. */
const callCount = async (page: Page): Promise<number> =>
  Number(await page.evaluate("globalThis.__calls.length"));

/** Right-clicks an item's words, as a user opens its menu. */
const openMenuOn = async (page: Page, n: number): Promise<void> => {
  await item(page, n)
    .locator("[data-row-keys]")
    .first()
    .click({ button: "right" });
  await page.getByRole("menu").waitFor();
};

/** The menu has faded out and handed focus back. */
const menuClosed = async (page: Page): Promise<void> => {
  await page.getByRole("menu").waitFor({ state: "detached" });
  await page.waitForTimeout(150);
};

/** The longest Due chip there is, overdue since last year, on items with every badge and a long source. */
const NARROW_DOC = {
  ...DOC,
  items: [
    { ...FULL, due: isoDay(-400) },
    { ...IMAGE, due: isoDay(-400) },
    ...ITEMS.flatMap((entry) =>
      entry.id === uuid(13) ? [{ ...entry, due: isoDay(-400) }] : []
    ),
    ...ITEMS.filter((entry) => entry.id === uuid(14)),
  ],
};

/** A short list, so every row stays clear of the toasts at the bottom. */
const MENU_DOC = {
  ...DOC,
  items: [12, 14, 13, 15].flatMap((n) =>
    ITEMS.filter((entry) => entry.id === uuid(n))
  ),
};

/** Item A is the open entry; item B is the row whose menu is open; C is picked with A. */
const ENTRY_A = 12;
const ROW_B = 14;
const ROW_C = 13;

/** Opens entry A with focus on it, then B's menu, as in Sol's round 3 report. */
const openAThenMenuOnB = async (page: Page): Promise<void> => {
  await select(page, ENTRY_A);
  await item(page, ENTRY_A).locator("[data-row-keys]").first().focus();
  await openMenuOn(page, ROW_B);
};

/** A command main sends when a menu bar item runs (src/shared/contracts.ts ShelfCommand). */
interface MenuCommand {
  readonly kind: "copy" | "item";
  readonly action?: "copyDetails" | "copyList" | "copyWithLink" | "open";
}

interface MenuStep {
  readonly name: string;
  readonly run: (page: Page) => Promise<void>;
  /** What the page asks main for, exactly and in order. */
  readonly sends: readonly unknown[];
  /** After a delete, focus belongs on the item selected next, once main's late view has removed the row. */
  readonly focus?: "selected";
}

/** A step that presses a key. */
const pressing = (combo: string) => async (on: Page) => {
  await on.keyboard.press(combo);
};

const ACTIVE_ENTRY =
  "document.activeElement?.getAttribute('role') === 'menuitem' ? document.activeElement.textContent : ''";

/**
 * Moves the menu's highlight down to the entry named, as a keyboard user
 * does. The menu moves its highlight a moment after each ↓, so each step
 * waits for it.
 */
const walkTo = async (on: Page, name: string): Promise<void> => {
  let label = String(await on.evaluate(ACTIVE_ENTRY));

  while (!label.startsWith(name)) {
    const was = label;

    // oxlint-disable-next-line no-await-in-loop -- one key after another, on purpose.
    await on.keyboard.press("ArrowDown");
    // oxlint-disable-next-line no-await-in-loop -- the highlight moves after the key.
    await on.waitForFunction(
      `(${ACTIVE_ENTRY}) !== ${JSON.stringify(was)}`,
      undefined,
      {
        timeout: 1000,
      }
    );
    // oxlint-disable-next-line no-await-in-loop -- read after each key.
    label = String(await on.evaluate(ACTIVE_ENTRY));
  }
};

/** A step that highlights the entry named, then presses `key` there. */
const onEntry = (name: string, key: string) => async (on: Page) => {
  await walkTo(on, name);
  await on.keyboard.press(key);
};

/** A step that runs a menu bar command, as main sends it. */
const command = (payload: MenuCommand) => async (on: Page) => {
  await on.evaluate(`globalThis.__emit("command", ${JSON.stringify(payload)})`);
};

const selectedRow = async (page: Page): Promise<string | null> =>
  z
    .string()
    .nullable()
    .parse(
      await page.evaluate(
        `document.querySelector('[data-item-id][aria-current="true"]')?.getAttribute("data-item-id") ?? null`
      )
    );

/**
 * Opens a menu, runs one step, and checks what the page sent and where
 * focus is once the menu has gone, step by step: what went wrong, or null.
 */
const runMenuSteps = async (
  page: Page,
  steps: readonly MenuStep[],
  menu: {
    readonly open: () => Promise<void>;
    readonly owner: string;
    readonly name: string;
  }
): Promise<string | null> => {
  for (const menuStep of steps) {
    // oxlint-disable-next-line no-await-in-loop -- one step after another, on purpose.
    await menu.open();
    // oxlint-disable-next-line no-await-in-loop -- counted before the menuStep.
    const before = await callCount(page);
    // oxlint-disable-next-line no-await-in-loop -- one step after another, on purpose.
    await menuStep.run(page);
    // oxlint-disable-next-line no-await-in-loop -- the menu must be gone before focus is read.
    await menuClosed(page);
    // oxlint-disable-next-line no-await-in-loop -- read after the menuStep.
    const sent = await calls(page, before);

    if (!isDeepStrictEqual(sent, menuStep.sends)) {
      return `${menuStep.name} in ${menu.name} sent ${JSON.stringify(sent)}, not ${JSON.stringify(menuStep.sends)}`;
    }

    if (menuStep.focus === "selected") {
      // oxlint-disable-next-line no-await-in-loop -- main's view arrives 250 ms late.
      await page.waitForTimeout(300);
    }

    const want =
      menuStep.focus === "selected"
        ? // oxlint-disable-next-line no-await-in-loop -- read after the menuStep.
          await selectedRow(page)
        : menu.owner;

    // oxlint-disable-next-line no-await-in-loop -- read after the menuStep.
    const focus = await focused(page);

    if (want === null || focus.row !== want || !focus.onRow) {
      return `after ${menuStep.name} in ${menu.name}, focus is on ${focus.tag} in ${focus.row ?? "no item"}, not on the row ${want ?? "selected"}`;
    }
  }

  return null;
};

/** → in B's menu opens B's details, and Back returns focus to B. */
const detailsFromMenu = async (page: Page): Promise<string | null> => {
  await openAThenMenuOnB(page);
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Back to the list" }).waitFor();

  const shown = (await page.locator("[data-details]").textContent()) ?? "";

  if (!shown.includes("The upload test fails")) {
    return "→ with B's menu open showed details for another item";
  }

  await page.getByRole("button", { name: "Back to the list" }).click();
  await page.waitForTimeout(150);

  const focus = await focused(page);

  return focus.row === uuid(ROW_B) && focus.onRow
    ? null
    : `after → and Back, focus is on ${focus.tag} in ${focus.row ?? "no item"}, not on B`;
};

/** → on "Move to ›" opens its list rather than B's details; ← goes back. */
const moveToArrows = async (page: Page): Promise<string | null> => {
  await openAThenMenuOnB(page);
  await page.getByRole("menuitem", { name: "Move to" }).hover();
  await page.keyboard.press("ArrowRight");

  const opened = await page.getByRole("menuitem", { name: "Back" }).count();

  await page.keyboard.press("ArrowLeft");

  const closedAgain = await page
    .getByRole("menuitem", { name: "Move to" })
    .count();

  await page.keyboard.press("Escape");
  await menuClosed(page);

  return opened === 1 && closedAgain === 1
    ? null
    : `→ and ← on “Move to” showed the sections ${opened} times and the menu again ${closedAgain} times`;
};

/** The operations the shelf sends for ⌫ and Space on an item. */
const removing = (id: string) => ({
  arg: { id, type: "remove" },
  call: "apply",
});

const toggling = (id: string) => ({
  arg: { id, type: "toggleDone" },
  call: "apply",
});

/**
 * Round 4: a row's menu belongs to its row. Each step opens entry A, then
 * row B's menu, and runs a key or a menu bar command. It asserts what the
 * page asked main for, then where focus is once the menu is gone. Then the
 * same for the menu of A and C picked together.
 */
const menuOwnershipCheck = async (page: Page): Promise<string | null> => {
  const mod = await commandKey(page);
  const a = uuid(ENTRY_A);
  const b = uuid(ROW_B);
  const c = uuid(ROW_C);

  const onB = {
    name: "B's menu over A",
    open: async () => {
      await openAThenMenuOnB(page);
    },
    owner: b,
  };

  const onPicked = {
    name: "the menu for A and C",
    open: async () => {
      await openMenuOn(page, ROW_C);
    },
    owner: c,
  };

  const phases: readonly (() => Promise<string | null>)[] = [
    // The scene left B's menu open over the open entry A.
    async () =>
      await runMenuSteps(
        page,
        [{ name: "Escape", run: pressing("Escape"), sends: [] }],
        {
          ...onB,
          open: async () => {
            await page.getByRole("menu").waitFor();
          },
        }
      ),
    async () =>
      await runMenuSteps(
        page,
        [
          {
            name: `${mod}+C`,
            run: pressing(`${mod}+c`),
            sends: [{ arg: b, call: "copy" }],
          },
          {
            name: `Alt+${mod}+C`,
            run: pressing(`Alt+${mod}+c`),
            sends: [{ arg: b, call: "copyDetails" }],
          },
          // Return and Space choose the highlighted entry, for B.
          {
            name: "↓ and Space on Copy",
            run: onEntry("Copy", "Space"),
            sends: [{ arg: b, call: "copy" }],
          },
          {
            name: "↓ and Return on Copy",
            run: onEntry("Copy", "Enter"),
            sends: [{ arg: b, call: "copy" }],
          },
          // B stays shown, under the Done row the scene expanded, and opens again for the steps after.
          {
            name: "Space on Check Off",
            run: onEntry("Check Off", "Space"),
            sends: [toggling(b)],
          },
          {
            name: "Space on Uncheck",
            run: onEntry("Uncheck", "Space"),
            sends: [toggling(b)],
          },
          {
            name: "Space on a section in Move to",
            run: async (on) => {
              await onEntry("Move to", "ArrowRight")(on);
              await onEntry("Later", "Space")(on);
            },
            sends: [
              {
                arg: { id: b, sectionId: LATER, type: "moveItem" },
                call: "apply",
              },
            ],
          },
          {
            name: `${mod}+C on the Move to list`,
            run: async (on) => {
              await onEntry("Move to", "ArrowRight")(on);
              await on.keyboard.press(`${mod}+c`);
            },
            sends: [{ arg: b, call: "copy" }],
          },
          {
            name: `${mod}+O`,
            run: pressing(`${mod}+o`),
            sends: [{ arg: { id: b }, call: "openLink" }],
          },
          { name: "Escape", run: pressing("Escape"), sends: [] },
          // The menu bar's own keys: Edit › Copy on a Mac; on Windows main answers Ctrl+Alt+C and Ctrl+O before the page.
          {
            name: "Edit › Copy",
            run: command({ kind: "copy" }),
            sends: [{ arg: b, call: "copy" }],
          },
          {
            name: "Edit › Copy with Details",
            run: command({ action: "copyDetails", kind: "item" }),
            sends: [{ arg: b, call: "copyDetails" }],
          },
          {
            name: "Item › Open",
            run: command({ action: "open", kind: "item" }),
            sends: [{ arg: { id: b }, call: "openLink" }],
          },
        ],
        onB
      ),
    async () => await detailsFromMenu(page),
    async () => await moveToArrows(page),
    // Main's view arrives late here, so B is still listed when the menu has gone.
    async () =>
      await runMenuSteps(
        page,
        [
          {
            focus: "selected",
            name: "Backspace",
            run: pressing("Backspace"),
            sends: [removing(b)],
          },
        ],
        onB
      ),
    // ⇧-click picks A and C, as ⌃-click is a right-click on a Mac.
    async () => {
      await select(page, ENTRY_A);
      await item(page, ROW_C)
        .locator("[data-row-keys]")
        .first()
        .click({ modifiers: ["Shift"] });

      return await runMenuSteps(
        page,
        [
          {
            name: `Shift+${mod}+C`,
            run: pressing(`Shift+${mod}+c`),
            sends: [{ arg: [a, c], call: "copyList" }],
          },
          {
            name: "Space on Check Off All",
            run: onEntry("Check Off All", "Space"),
            sends: [toggling(a), toggling(c)],
          },
          {
            name: "Item › Copy as List",
            run: command({ action: "copyList", kind: "item" }),
            sends: [{ arg: [a, c], call: "copyList" }],
          },
          { name: "Escape", run: pressing("Escape"), sends: [] },
          {
            focus: "selected",
            name: "Backspace",
            run: pressing("Backspace"),
            sends: [removing(a), removing(c)],
          },
        ],
        onPicked
      );
    },
  ];

  for (const phase of phases) {
    // oxlint-disable-next-line no-await-in-loop -- one phase after another, on purpose.
    const failed = await phase();

    if (failed !== null) {
      return failed;
    }
  }

  return null;
};

/** Opens entry A's text for editing and types into it, without leaving the field. */
const typeInEntryA = async (page: Page): Promise<void> => {
  await editOnRow(page, ENTRY_A);
  await item(page, ENTRY_A)
    .getByRole("textbox", { name: "Edit item" })
    .waitFor();
  await page.waitForFunction(
    "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
  );
  await page.keyboard.press("End");
  await page.keyboard.type(" at 9");
};

/** With A's edit still being typed, inside the pause before it is sent, A's menu copies the edited words. */
const pendingEditCheck = async (page: Page): Promise<string | null> => {
  const mod = await commandKey(page);
  const a = uuid(ENTRY_A);
  const before = await callCount(page);

  await page.keyboard.type(" sharp");

  // On the card's edge, outside the text being edited.
  await item(page, ENTRY_A).click({
    button: "right",
    position: { x: 4, y: 4 },
  });
  await page.getByRole("menu").waitFor();
  await page.keyboard.press(`${mod}+c`);
  await menuClosed(page);

  const sent = await calls(page, before);

  const want = [
    {
      arg: {
        id: a,
        text: "Book the movers for Monday at 9 sharp",
        type: "editText",
      },
      call: "apply",
    },
    { arg: a, call: "copy" },
  ];

  return isDeepStrictEqual(sent, want)
    ? null
    : `copying an item being edited sent ${JSON.stringify(sent)}, not the edit and then the copy`;
};

/** Watches each key press: whether something called preventDefault, and whether it got past the page's own handlers to the window. */
const WATCH_KEYS = `(() => {
  globalThis.__keys = [];
  const reached = new WeakSet();

  window.addEventListener("keydown", (event) => {
    reached.add(event);
  });
  window.addEventListener("keydown", (event) => {
    const entry = { key: event.key, prevented: false, reached: false };

    globalThis.__keys.push(entry);
    setTimeout(() => {
      entry.prevented = event.defaultPrevented;
      entry.reached = reached.has(event);
    });
  }, true);
})()`;

const KeysSchema = z.array(
  z.object({ key: z.string(), prevented: z.boolean(), reached: z.boolean() })
);

const MenuOpenSchema = z.array(z.boolean());

/** What the page last told main: a menu is open (true), or none is. */
const menuSignal = async (page: Page): Promise<boolean | undefined> =>
  MenuOpenSchema.parse(await page.evaluate("globalThis.__menuOpen")).at(-1);

/** A menu closes when the window loses focus, and the page tells main, which forgets it on blur as well. */
const blurClosesMenuCheck = async (page: Page): Promise<string | null> => {
  await openMenuOn(page, ROW_C);

  if ((await menuSignal(page)) !== true) {
    return "the page didn't tell main that C's menu is open";
  }

  await page.evaluate('window.dispatchEvent(new Event("blur"))');
  await menuClosed(page);

  return (await menuSignal(page)) === false
    ? null
    : "C's menu closed as the window lost focus, but the page didn't tell main";
};

/**
 * Presses a key the open menu doesn't show: nothing may run, the menu stays
 * open, and the key must be held back from the page (preventDefault, so the
 * menu bar's Copy and the rest stay quiet) and from the window's handlers.
 */
const swallows = async (
  page: Page,
  combo: string,
  where: string
): Promise<string | null> => {
  const before = await callCount(page);

  await page.evaluate("globalThis.__keys.length = 0");
  await page.keyboard.press(combo);
  await page.waitForTimeout(120);

  // The modifiers go down first; the key itself is the last press.
  const pressed = KeysSchema.parse(await page.evaluate("globalThis.__keys")).at(
    -1
  );

  const sent = await calls(page, before);
  const menus = await page.getByRole("menu").count();
  const detailsOpen = await page.locator("[data-details-view]").count();

  if (sent.length > 0) {
    return `${combo} in ${where} sent ${JSON.stringify(sent)}`;
  }

  if (menus !== 1) {
    return `${combo} in ${where} closed the menu`;
  }

  if (pressed === undefined || !pressed.prevented || pressed.reached) {
    return `${combo} in ${where} reached the page (${JSON.stringify(pressed)})`;
  }

  return where === "B's menu" && detailsOpen > 0
    ? `${combo} in B's menu opened details`
    : null;
};

/**
 * Round 5: keys a menu doesn't show never reach the page under it. With
 * entry A open and B's menu open, the field keys, Undo, Find, Select All and
 * the rest do nothing, and the menu stays. The page tells main a menu is
 * open meanwhile, so main holds back the menu bar's keys on Windows too.
 */
const swallowedKeysCheck = async (page: Page): Promise<string | null> => {
  const mod = await commandKey(page);

  await page.evaluate(WATCH_KEYS);
  await openAThenMenuOnB(page);

  if ((await menuSignal(page)) !== true) {
    return "the page didn't tell main that B's menu is open";
  }

  const keys = [
    `Shift+${mod}+d`,
    `${mod}+d`,
    `Shift+${mod}+s`,
    `${mod}+z`,
    `${mod}+f`,
    `${mod}+a`,
    `Shift+${mod}+n`,
    `${mod}+/`,
    `Alt+${mod}+ArrowDown`,
  ];

  for (const combo of keys) {
    // oxlint-disable-next-line no-await-in-loop -- one key after another, on purpose.
    const failed = await swallows(page, combo, "B's menu");

    if (failed !== null) {
      return failed;
    }
  }

  await page.keyboard.press("Escape");
  await menuClosed(page);

  const focus = await focused(page);

  if (focus.row !== uuid(ROW_B) || !focus.onRow) {
    return `after the held-back keys and Esc, focus is on ${focus.tag} in ${focus.row ?? "no item"}, not on B`;
  }

  return (await menuSignal(page)) === false
    ? null
    : "the page didn't tell main that the last menu closed";
};

/**
 * The shelf's menu, opened by `open`, still answers ⌘/ and ⇧⌘L though it
 * shows neither: it closes, and Keyboard Shortcuts shows or a window link
 * starts.
 */
const shelfMenuChordsCheck = async (
  page: Page,
  where: string,
  open: () => Promise<void>
): Promise<string | null> => {
  const mod = await commandKey(page);

  const closesOn = async (combo: string): Promise<boolean> => {
    await open();
    await page.getByRole("menu").waitFor();
    await page.keyboard.press(combo);

    return await page
      .getByRole("menu")
      .waitFor({ state: "detached", timeout: 1000 })
      .then(() => true)
      .catch(() => false);
  };

  if (!(await closesOn(`${mod}+/`))) {
    return `${mod}+/ in ${where} left the menu open`;
  }

  const sheet = page.getByRole("dialog", { name: "Keyboard Shortcuts" });

  if (!(await sheet.isVisible())) {
    return `${mod}+/ in ${where} didn't show Keyboard Shortcuts`;
  }

  await sheet.getByRole("button", { name: "Close" }).click();
  await sheet.waitFor({ state: "detached" });

  const before = await callCount(page);

  if (!(await closesOn(`Shift+${mod}+l`))) {
    return `Shift+${mod}+L in ${where} left the menu open`;
  }

  const sent = await calls(page, before);

  return sent.some((call) => call.call === "newWindowLink")
    ? null
    : `Shift+${mod}+L in ${where} sent ${JSON.stringify(sent)}, not newWindowLink`;
};

/**
 * The other menus answer the keys they show, and only those: the ⋯ at the
 * top, the details header's ⋯ (⌥⌘C on the open item), details' Add… and the
 * note field's +.
 */
const otherMenusCheck = async (page: Page): Promise<string | null> => {
  const mod = await commandKey(page);
  const b = uuid(ROW_B);

  await page.evaluate(WATCH_KEYS);
  await page.locator("header").getByRole("button", { name: "More" }).click();
  await page.getByRole("menu").waitFor();

  const copyInTopMenu = await swallows(page, `${mod}+c`, "the ⋯ at the top");

  if (copyInTopMenu !== null) {
    return copyInTopMenu;
  }

  await page.keyboard.press(`Shift+${mod}+n`);
  await menuClosed(page);

  const naming = await page.evaluate(
    "document.activeElement?.getAttribute('aria-label')"
  );

  if (naming !== "New section name") {
    return `⇧${mod}N in the ⋯ at the top left focus on ${String(naming)}, not the new section's name`;
  }

  await page.keyboard.press("Escape");
  await details(page, ROW_B);

  let before = await callCount(page);

  await page
    .locator("[data-details-view]")
    .getByRole("button", { exact: true, name: "More" })
    .click();
  await page.getByRole("menu").waitFor();
  await page.keyboard.press(`Alt+${mod}+c`);
  await menuClosed(page);

  const fromDetailsMenu = await calls(page, before);

  if (!isDeepStrictEqual(fromDetailsMenu, [{ arg: b, call: "copyDetails" }])) {
    return `Alt+${mod}+C in the details ⋯ sent ${JSON.stringify(fromDetailsMenu)}, not copyDetails(B)`;
  }

  await page.getByRole("button", { name: "Add to item" }).click();
  await page.getByRole("menu").waitFor();
  await page.keyboard.press(`${mod}+d`);
  await menuClosed(page);

  const field = await page.evaluate(
    "document.activeElement?.closest('[aria-label]')?.getAttribute('aria-label')"
  );

  if (field !== "Description") {
    return `${mod}+D in details' Add… left focus on ${String(field)}, not the description`;
  }

  await page.getByRole("button", { name: "Back to the list" }).click();
  await page.waitForTimeout(150);
  before = await callCount(page);
  await page.getByRole("button", { exact: true, name: "Add" }).click();
  await page.getByRole("menu").waitFor();
  await page.keyboard.press(`Shift+${mod}+l`);
  await menuClosed(page);

  const afterAdd = await calls(page, before);
  const fromAddMenu = afterAdd.map((call) => call.call);

  return isDeepStrictEqual(fromAddMenu, ["newWindowLink"])
    ? null
    : `Shift+${mod}+L in the note field's + sent ${JSON.stringify(fromAddMenu)}, not newWindowLink`;
};

/** A step that clicks the first menu entry whose name starts so: "Copy" is the entry above "Copy with Details". */
const clickEntry = (name: string) => async (on: Page) => {
  await on
    .getByRole("menuitem", { name: new RegExp(`^${name}`, "u") })
    .first()
    .click();
};

/** Picks A and C, with ⇧-click, as ⌃-click is a right-click on a Mac. */
const pickAAndC = async (page: Page): Promise<void> => {
  await select(page, ENTRY_A);
  await item(page, ROW_C)
    .locator("[data-row-keys]")
    .first()
    .click({ modifiers: ["Shift"] });
};

/** Main's message when the shelf can't be saved (src/main/save-error.ts): the banner shows it, and every copy is refused with it. */
const SAVE_FAILED = "The disk is full.";

const NOT_COPIED = `Couldn’t save your changes, so nothing was copied. ${SAVE_FAILED}`;

const DRAFT_DESCRIPTION = "Keys from the caretaker";
const DRAFT_TEXT = "The upload test fails one run in ten on CI today";

/**
 * With saves failing, types a description into A's details and goes back,
 * then edits B's words in its row and picks C, then opens A's details again.
 * The shelf's drafts live in main, so each edit must reach it as it is left.
 */
const keepDraftsAct = async (page: Page): Promise<void> => {
  await details(page, ENTRY_A);
  await page.getByRole("button", { name: "Add to item" }).click();
  await page.getByRole("menuitem", { name: /^Description/u }).click();
  await page.getByRole("textbox", { name: "Description" }).waitFor();
  await page.keyboard.type(DRAFT_DESCRIPTION);
  await page.getByRole("button", { name: "Back to the list" }).click();
  await editOnRow(page, ROW_B);
  await page.waitForFunction(
    "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
  );
  await page.keyboard.press("End");
  await page.keyboard.type(" today");
  await select(page, ROW_C);
  // Main echoes each edit back a moment later (`echo: "later"`).
  await page.waitForTimeout(400);
  await details(page, ENTRY_A);
};

const keepDraftsCheck = async (page: Page): Promise<string | null> => {
  const description = await page
    .getByRole("textbox", { name: "Description" })
    .inputValue();

  if (description !== DRAFT_DESCRIPTION) {
    return `A's details show ${JSON.stringify(description)} after leaving them with saves failing, not the description typed`;
  }

  const banner = page.locator("[data-details-view]").getByText("Not saved", {
    exact: true,
  });

  if (!(await banner.isVisible())) {
    return "A's details, opened again with saves failing, don't say A isn't saved";
  }

  await page.getByRole("button", { name: "Back to the list" }).click();

  const b = (await item(page, ROW_B).textContent()) ?? "";

  if (!b.includes(DRAFT_TEXT)) {
    return `B's row reads ${JSON.stringify(b)} after its edit was left, not ${JSON.stringify(DRAFT_TEXT)}`;
  }

  const before = await callCount(page);

  await item(page, ROW_B)
    .getByRole("button", { name: /^Retry: /u })
    .click();
  await page.getByText(`Still not saved. ${SAVE_FAILED}`).waitFor();

  const sent = await calls(page, before);
  const retried = sent.map((call) => call.call);

  return isDeepStrictEqual(retried, ["retrySave"])
    ? null
    : `Retry on B's row sent ${JSON.stringify(retried)}, not retrySave`;
};

/** A capture made while saves fail: the disk has never held it, so it offers Delete, not Discard changes. */
const NEW_CAPTURE = {
  ...base(20, 2),
  html: null,
  links: [],
  text: "Call the caretaker about the spare keys",
  via: "typed",
};

const EDITED_A = "Book the movers for Monday at 9";

/** Main's view after a failed save: A's words edited, and a new capture, each marked Not saved. */
const NOT_SAVED_VIEW = {
  ...shelfView({
    ...MENU_DOC,
    items: [
      NEW_CAPTURE,
      ...MENU_DOC.items.map((entry) =>
        entry.id === uuid(ENTRY_A) ? { ...entry, text: EDITED_A } : entry
      ),
    ],
  }),
  notSaved: [
    { id: uuid(20), undo: "delete" },
    { id: uuid(ENTRY_A), undo: "discard" },
  ],
  status: { ...STATUS, saveError: SAVE_FAILED },
};

const NotSavedRowsSchema = z.object({
  a: z.number(),
  capture: z.number(),
  captureDelete: z.number(),
  captureDiscard: z.number(),
});

/** How many "Not saved" lines A and the new capture show, and what the capture offers. */
const notSavedRows = async (page: Page) =>
  NotSavedRowsSchema.parse({
    a: await item(page, ENTRY_A)
      .getByText("Not saved", { exact: true })
      .count(),
    capture: await item(page, 20)
      .getByText("Not saved", { exact: true })
      .count(),
    captureDelete: await item(page, 20)
      .getByRole("button", { name: /^Delete: Call the caretaker/u })
      .count(),
    captureDiscard: await item(page, 20)
      .getByRole("button", { name: "Discard changes" })
      .count(),
  });

/** "Not saved" stays on one line beside its buttons, or above them where the shelf is too narrow for both. */
const notSavedOneLine = async (page: Page): Promise<string | null> => {
  const heights = await page
    .getByText("Not saved", { exact: true })
    .evaluateAll((labels) =>
      labels.map((label) => label.getBoundingClientRect().height)
    );

  return heights.length > 0 && heights.every((height) => height < 24)
    ? null
    : `each row's “Not saved” must take one line: ${JSON.stringify(heights)} px high`;
};

/**
 * Round 7: each item a failed save left unwritten says "Not saved" on its
 * row. Discard changes on A puts back only A's saved words; the new capture
 * keeps its line, and offers Delete instead, as the disk has never held it.
 */
const notSavedCheck = async (page: Page): Promise<string | null> => {
  const wrapped = await notSavedOneLine(page);

  if (wrapped !== null) {
    return wrapped;
  }

  const before = await notSavedRows(page);

  if (
    !isDeepStrictEqual(before, {
      a: 1,
      capture: 1,
      captureDelete: 1,
      captureDiscard: 0,
    })
  ) {
    return `the rows show ${JSON.stringify(before)}: A and the new capture should each say Not saved, the capture with Delete and no Discard changes`;
  }

  // The row's own keys leave its buttons alone: Return and Space press them, never Edit or Check off.
  const keyed = await callCount(page);

  const retry = item(page, 20).getByRole("button", {
    name: /^Retry: Call the caretaker/u,
  });

  await retry.focus();

  const shown = z.object({ height: z.number(), ring: z.string() }).parse(
    await retry.evaluate((button) => ({
      height: button.getBoundingClientRect().height,
      ring: getComputedStyle(button).boxShadow,
    }))
  );

  if (shown.height < 24 || shown.ring === "none") {
    return `the capture's Retry is ${shown.height} px high with ring ${shown.ring}: it needs 24 px and a visible focus ring`;
  }

  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");

  const pressed = await calls(page, keyed);

  if (
    !isDeepStrictEqual(
      pressed.map((call) => call.call),
      ["retrySave", "retrySave"]
    )
  ) {
    return `Return and Space on the capture's Retry sent ${JSON.stringify(pressed)}, not two retrySave`;
  }

  const from = await callCount(page);

  await item(page, ENTRY_A)
    .getByRole("button", { name: "Discard changes" })
    .click();
  await page.getByText("Changes discarded").waitFor();
  // Main's view with A put back arrives a moment later (`echo: "later"`).
  await page.waitForTimeout(400);

  const sent = await calls(page, from);
  const after = await notSavedRows(page);
  const words = (await item(page, ENTRY_A).textContent()) ?? "";

  if (
    !isDeepStrictEqual(sent, [{ arg: uuid(ENTRY_A), call: "discardChanges" }])
  ) {
    return `Discard changes on A sent ${JSON.stringify(sent)}, not discardChanges for A`;
  }

  if (
    words.includes(EDITED_A) ||
    !words.includes("Book the movers for Monday")
  ) {
    return `A's row reads ${JSON.stringify(words)} after Discard changes, not its saved words`;
  }

  return isDeepStrictEqual(after, { ...before, a: 0 })
    ? null
    : `after Discard changes on A the rows show ${JSON.stringify(after)}: only A's line should go`;
};

/** The file's details as typed while saves failed: every field differs from what the disk holds. */
const DRAFT_FILE = {
  ...MENU_DOC.items.find((entry) => entry.id === uuid(ROW_C)),
  description: "Ask facilities where the second exit goes",
  due: isoDay(3),
  steps: [step(11, "Print two copies for the movers")],
  text: "Floor plan, level 3, with the new desks",
};

const DETAILS_DISCARD_VIEW = {
  ...shelfView({
    ...MENU_DOC,
    items: MENU_DOC.items.map((entry) =>
      entry.id === uuid(ROW_C) ? DRAFT_FILE : entry
    ),
  }),
  notSaved: [{ id: uuid(ROW_C), undo: "discard" }],
  status: { ...STATUS, saveError: SAVE_FAILED },
};

const DetailsFieldsSchema = z.object({
  banner: z.number(),
  description: z.number(),
  due: z.number(),
  steps: z.number(),
  words: z.string(),
});

/** What the open details show: the words at the top, and whether the other fields are there. */
const detailsFields = async (page: Page) => {
  const view = page.locator("[data-details-view]");

  return DetailsFieldsSchema.parse({
    banner: await view.getByText("Not saved", { exact: true }).count(),
    description: await view
      .getByRole("textbox", { name: "Description" })
      .count(),
    due: await view.locator('section[aria-label="Due"]').count(),
    steps: await view.getByRole("textbox", { name: /^Step /u }).count(),
    words:
      (await view.locator("[data-details] > *").first().textContent()) ?? "",
  });
};

/**
 * Round 7: Discard changes in the open details puts every field back as the
 * disk holds it at once (its words, description, steps and Due) and its error goes.
 */
const detailsDiscardCheck = async (page: Page): Promise<string | null> => {
  const { words: drafted, ...draft } = await detailsFields(page);

  if (
    !isDeepStrictEqual(draft, {
      banner: 1,
      description: 1,
      due: 1,
      steps: 1,
    }) ||
    !drafted.includes(DRAFT_FILE.text)
  ) {
    return `the file's details show ${JSON.stringify({ ...draft, words: drafted })}, not the draft with its Not saved banner`;
  }

  await page
    .locator("[data-details-view]")
    .getByRole("button", { name: "Discard changes" })
    .click();
  await page.getByText("Changes discarded").waitFor();

  const { words, ...saved } = await detailsFields(page);

  return isDeepStrictEqual(saved, {
    banner: 0,
    description: 0,
    due: 0,
    steps: 0,
  }) &&
    words.includes("Floor plan, level 3") &&
    !words.includes(DRAFT_FILE.text)
    ? null
    : `after Discard changes the open details show ${JSON.stringify({ ...saved, words })}, not the saved file with no banner`;
};

/**
 * Round 7: a refused copy says why and offers Retry; Retry saves, and the
 * shelf says the item can be copied now. Nothing is copied by itself.
 */
const copyRetryCheck = async (page: Page): Promise<string | null> => {
  const from = await callCount(page);

  await page
    .locator("[data-sonner-toast]")
    .getByRole("button", { name: "Retry" })
    .click();
  await page.getByText("Saved. You can copy it now.").waitFor();

  const sent = await calls(page, from);

  return isDeepStrictEqual(
    sent.map((call) => call.call),
    ["retrySave"]
  )
    ? null
    : `Retry on the refused copy sent ${JSON.stringify(sent)}, not one retrySave and no copy`;
};

/** Office move renamed, as the page asks main for it. */
const rename = (name: string) => ({
  arg: { id: OFFICE, name, type: "renameSection" },
  call: "apply",
});

/** A section being renamed is an edit like any other: main's settle gets the name still being typed, and Escape puts the old one back. */
const liveRenameCheck = async (page: Page): Promise<string | null> => {
  await page
    .getByRole("button", { exact: true, name: "Office move" })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Rename/u }).click();
  await page.getByRole("textbox", { name: "Rename section" }).waitFor();

  const from = await callCount(page);

  await page.keyboard.press("End");
  await page.keyboard.type(" 2026");
  await page.evaluate('globalThis.__emit("settle", 9)');
  await page.keyboard.press("Escape");

  const sent = await calls(page, from);

  return isDeepStrictEqual(sent, [
    rename("Office move 2026"),
    { arg: 9, call: "settled" },
    rename("Office move"),
  ])
    ? null
    : `renaming with settle and then Escape sent ${JSON.stringify(sent)}, not the typed name, settled 9, then the old name`;
};

const DraftsSchema = z.array(z.number());

/**
 * Round 7, Sol's round 6 probe: words typed into a text item reach main
 * after a pause, with focus still in the field and main's echo leaving
 * them alone. Main's settle before a quit gets the words still waiting,
 * then the answer. Escape puts the saved words back. Round 8: the page
 * reports its count as it loads, so main can stop keeping a crashed
 * page's count.
 */
const liveEditCheck = async (page: Page): Promise<string | null> => {
  const a = uuid(ENTRY_A);
  const typed = await calls(page);

  const loaded = DraftsSchema.parse(
    await page.evaluate("globalThis.__drafts")
  ).at(0);

  if (loaded !== 0) {
    return `the page's first report of its unsent edits was ${String(loaded)}, not 0 as it loaded`;
  }

  const field = item(page, ENTRY_A).getByRole("textbox", { name: "Edit item" });

  if (
    !isDeepStrictEqual(typed, [
      { arg: { id: a, text: EDITED_A, type: "editText" }, call: "apply" },
    ])
  ) {
    return `typing in A without leaving the field sent ${JSON.stringify(typed)}, not one editText with the words`;
  }

  // Main's echo of that edit has landed by now.
  await page.waitForTimeout(300);

  const inField = await page.evaluate(
    "document.activeElement?.getAttribute('aria-label') ?? ''"
  );

  const words = (await field.textContent()) ?? "";

  if (inField !== "Edit item" || words.trim() !== EDITED_A) {
    return `after main's echo A's field reads ${JSON.stringify(words)} and focus is on ${JSON.stringify(inField)}`;
  }

  const from = await callCount(page);

  await page.keyboard.type(" sharp");
  await page.evaluate('globalThis.__emit("settle", 7)');

  const settled = await calls(page, from);

  const drafts = DraftsSchema.parse(
    await page.evaluate("globalThis.__drafts")
  ).at(-1);

  if (
    !isDeepStrictEqual(settled, [
      {
        arg: { id: a, text: `${EDITED_A} sharp`, type: "editText" },
        call: "apply",
      },
      { arg: 7, call: "settled" },
    ]) ||
    drafts !== 0
  ) {
    return `settle sent ${JSON.stringify(settled)} with ${drafts} drafts left, not the waiting words and then settled 7`;
  }

  const escaped = await callCount(page);

  await page.keyboard.press("Escape");

  const reverted = await calls(page, escaped);

  if (
    !isDeepStrictEqual(reverted, [
      {
        arg: { id: a, text: "Book the movers for Monday", type: "editText" },
        call: "apply",
      },
    ])
  ) {
    return `Escape after the words were sent sent ${JSON.stringify(reverted)}, not A's saved words`;
  }

  return await liveRenameCheck(page);
};

/** A screenshot with no words yet, its picture alone. */
const WORDLESS_SHOT = {
  ...IMAGE,
  ...base(930, 5),
  ...cameWith(""),
  attachments: [heldPicture({ image: LOGIN, n: 930 })],
};

const ESCAPE_VIEW = shelfView({
  ...MENU_DOC,
  items: [WORDLESS_SHOT, ...MENU_DOC.items],
});

/** An entry that had words as its edit began: the file, "Floor plan, level 3". */
const WORDED_FILE = 13;

/** The button an open entry with no words reads its name in, which starts its words. */
const standIn = (scope: Locator): Locator =>
  scope.getByRole("button", { name: /^Add words to “/u });

/**
 * Starts editing entry n's words, in its row or in details, types, waits
 * past the pause so some words reach main, types more and presses Escape.
 */
const escapeWhileTyping =
  (n: number, where: "row" | "details") =>
  async (page: Page): Promise<void> => {
    const said = n === WORDED_FILE;

    if (where === "row") {
      await editOnRow(page, n);
    } else {
      await details(page, n);

      const box = page.locator("[data-details]");

      await (
        said
          ? box.getByText("Floor plan, level 3", { exact: true })
          : standIn(box)
      ).click();
    }

    await page.waitForFunction(
      "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
    );
    await page.keyboard.press("End");
    await page.keyboard.type(said ? " v2" : "Login looks");
    await page.waitForTimeout(400);
    await page.keyboard.type(said ? " final" : " off");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  };

/** The words the page last sent for entry n, or null when it sent none. */
const wordsSent = async (page: Page, n: number): Promise<string | null> => {
  const ops = await applied(page);

  let words: string | null = null;

  for (const op of ops) {
    if (op.type === "editText" && op.id === uuid(n)) {
      words = op.text ?? null;
    }
  }

  return words;
};

const hides = async (page: Page): Promise<number> =>
  Number(await page.evaluate("globalThis.__hides"));

/** Escape in an entry that had no words keeps what was typed, the words still waiting for their pause too, and hides the shelf. */
const escapeKeepsCheck = async (page: Page): Promise<string | null> => {
  const words = await wordsSent(page, 930);
  const hid = await hides(page);

  return words === "Login looks off" && hid === 1
    ? null
    : `Escape in a screenshot with no words left them ${JSON.stringify(words)} and hid the shelf ${hid} times, not "Login looks off" and once`;
};

/** Opens the screenshot's words in its row and presses Escape without typing. */
const escapeUntyped = async (page: Page): Promise<void> => {
  await editOnRow(page, 930);
  await page.waitForFunction(
    "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
};

/** Escape in an entry with no words, nothing typed, only ends the edit, and its name shows again. */
const escapeUntypedCheck = async (page: Page): Promise<string | null> => {
  const words = await wordsSent(page, 930);
  const hid = await hides(page);

  if (words !== null || hid !== 0) {
    return `Escape with nothing typed in a screenshot with no words sent ${JSON.stringify(words)} and hid the shelf ${hid} times, not nothing and never`;
  }

  return (await standIn(item(page, 930)).count()) === 1
    ? null
    : "Escape with nothing typed must show the screenshot's name again in its words' place";
};

/** Escape in an entry that had words puts them back, and the shelf stays. */
const escapeRevertsCheck = async (page: Page): Promise<string | null> => {
  const words = await wordsSent(page, WORDED_FILE);
  const hid = await hides(page);

  return words === "Floor plan, level 3" && hid === 0
    ? null
    : `Escape in a file with words left them ${JSON.stringify(words)} and hid the shelf ${hid} times, not "Floor plan, level 3" and never`;
};

/** Main's view once a quit is held: the shelf as it was, with the prompt. */
const QUIT_HELD_VIEW = {
  ...shelfView(MENU_DOC),
  status: {
    ...STATUS,
    quitPrompt: { count: 2, message: SAVE_FAILED, state: "asking" },
    saveError: SAVE_FAILED,
  },
};

/** B is picked when Quit is held, as when the shelf is in use. */
const quitHeldAct = async (page: Page): Promise<void> => {
  await select(page, ROW_B);
  await page.evaluate(
    `globalThis.__emit("view", ${JSON.stringify(QUIT_HELD_VIEW)})`
  );
  await page.getByRole("alertdialog").waitFor();
};

const QuitLayoutSchema = z.object({
  focused: z.string(),
  inside: z.boolean(),
  overflowing: z.array(z.string()),
  ring: z.string(),
});

/** Focuses the quit prompt's button with that name and presses the key on it. */
const pressOn = async (page: Page, name: string, key: string) => {
  await page
    .getByRole("alertdialog")
    .getByRole("button", { exact: true, name })
    .focus();
  await page.keyboard.press(key);
};

/**
 * Round 6b and 7: Retry has the keyboard and shows its focus ring, every
 * button fits at the shelf's narrowest, Return retries whichever button
 * has focus, Esc cancels, Space presses the focused button, and the list
 * behind keeps its keys: → doesn't open the picked item's details.
 */
const quitHeldCheck = async (page: Page): Promise<string | null> => {
  const layout = QuitLayoutSchema.parse(
    await page.evaluate(`(() => {
      const dialog = document.querySelector("[role=alertdialog]");
      const box = dialog.getBoundingClientRect();

      return {
        focused: document.activeElement?.textContent ?? "",
        inside: box.left >= 8 && box.right <= innerWidth - 8,
        overflowing: [...dialog.querySelectorAll("button")]
          .filter((button) => button.scrollWidth > button.clientWidth)
          .map((button) => button.textContent),
        ring: getComputedStyle(document.activeElement).boxShadow,
      };
    })()`)
  );

  if (layout.focused !== "Retry") {
    return `the quit prompt opened with focus on ${JSON.stringify(layout.focused)}, not Retry`;
  }

  if (layout.ring === "none" || layout.ring === "") {
    return "Retry has focus as the prompt opens but shows no focus ring";
  }

  if (!layout.inside || layout.overflowing.length > 0) {
    return `the quit prompt doesn't fit the window: inside ${layout.inside}, cut ${JSON.stringify(layout.overflowing)}`;
  }

  const before = await callCount(page);

  await page.keyboard.press("ArrowRight");

  // Round 8: menu bar choices, and keys main answers on Windows, can't reach the shelf behind the prompt.
  for (const choice of [
    { field: "description", kind: "field" },
    { action: "toggleDone", kind: "item" },
    { action: "remove", kind: "item" },
    { kind: "newNote" },
    { kind: "find" },
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one command after another, on purpose.
    await page.evaluate(
      `globalThis.__emit("command", ${JSON.stringify(choice)})`
    );
  }

  // Main keeps the prompt up until it decides, so every key below meets the same prompt.
  const presses = [
    { answer: "retry", key: "Enter", name: "Retry" },
    { answer: "retry", key: "Enter", name: "Quit without saving" },
    { answer: "retry", key: "Enter", name: "Cancel" },
    { answer: "cancel", key: "Escape", name: "Quit without saving" },
    { answer: "retry", key: "Space", name: "Retry" },
    { answer: "discard", key: "Space", name: "Quit without saving" },
    { answer: "cancel", key: "Space", name: "Cancel" },
  ] as const;

  for (const { key, name } of presses) {
    // oxlint-disable-next-line no-await-in-loop -- one key after another, on purpose.
    await pressOn(page, name, key);
  }

  const sent = await calls(page, before);

  if ((await page.locator("[data-details-view]").count()) > 0) {
    return "→ or ⌘D in the quit prompt opened the picked item's details behind it";
  }

  const want = presses.map(({ answer }) => ({
    arg: answer,
    call: "answerQuit",
  }));

  return isDeepStrictEqual(sent, want)
    ? null
    : `keys in the quit prompt sent ${JSON.stringify(sent.map((call) => call.arg))}, not ${JSON.stringify(want.map((call) => call.arg))} (${presses.map(({ key, name }) => `${key} on ${name}`).join(", ")})`;
};

/**
 * Each way to copy in the shelf asks main, and never shows "Copied" for a
 * copy main says it didn't make. Round 5: with saves failing, main refuses
 * every copy, and the shelf shows the refusal. `quiet`: main answers that a
 * newer copy took this one's place, and the shelf shows no notice at all.
 */
const copyNotMadeCheck = async (
  page: Page,
  quiet: boolean
): Promise<string | null> => {
  const mod = await commandKey(page);

  const ways: readonly {
    readonly name: string;
    readonly open: (on: Page) => Promise<void>;
    readonly run: (on: Page) => Promise<void>;
    readonly call: string;
  }[] = [
    {
      call: "copy",
      name: `${mod}+C in B's menu`,
      open: openAThenMenuOnB,
      run: pressing(`${mod}+c`),
    },
    {
      call: "copyDetails",
      name: `Alt+${mod}+C in B's menu`,
      open: openAThenMenuOnB,
      run: pressing(`Alt+${mod}+c`),
    },
    {
      call: "copy",
      name: "Copy in B's menu",
      open: openAThenMenuOnB,
      run: clickEntry("Copy"),
    },
    {
      call: "copyWithLink",
      name: "Copy with Link in B's menu",
      open: openAThenMenuOnB,
      run: clickEntry("Copy with Link"),
    },
    {
      call: "copy",
      name: "Edit › Copy",
      open: async (on) => {
        await select(on, ROW_B);
      },
      run: command({ kind: "copy" }),
    },
    {
      call: "copyDetails",
      name: "Item › Copy with Details",
      open: async (on) => {
        await select(on, ROW_B);
      },
      run: command({ action: "copyDetails", kind: "item" }),
    },
    {
      call: "copyList",
      name: "Item › Copy as List",
      open: async (on) => {
        await select(on, ROW_B);
      },
      run: command({ action: "copyList", kind: "item" }),
    },
    {
      call: "copyWithLink",
      name: "Item › Copy with Link",
      open: async (on) => {
        await select(on, ROW_B);
      },
      run: command({ action: "copyWithLink", kind: "item" }),
    },
    {
      call: "copyList",
      name: `Shift+${mod}+C in the menu for A and C`,
      open: async (on) => {
        await pickAAndC(on);
        await openMenuOn(on, ROW_C);
      },
      run: pressing(`Shift+${mod}+c`),
    },
    {
      call: "copyList",
      name: "Edit › Copy with A and C picked",
      open: pickAAndC,
      run: command({ kind: "copy" }),
    },
    // Elsewhere than macOS the page answers Ctrl+C itself; on a Mac ⌘C is the menu bar's Edit › Copy, above.
    ...(mod === "Control"
      ? [
          {
            call: "copy",
            name: "Ctrl+C on B's row",
            open: async (on: Page) => {
              await select(on, ROW_B);
              await item(on, ROW_B).locator("[data-row-keys]").first().focus();
            },
            run: pressing("Control+c"),
          },
        ]
      : []),
  ];

  // Each toast that appears from here on, by its words.
  await page.evaluate(`(() => {
    globalThis.__toasts = [];
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && node.matches("[data-sonner-toast]")) {
            requestAnimationFrame(() => globalThis.__toasts.push(node.textContent));
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  })()`);

  for (const way of ways) {
    // oxlint-disable-next-line no-await-in-loop -- one way after another, on purpose.
    await way.open(page);
    // oxlint-disable-next-line no-await-in-loop -- only the toasts this copy shows.
    await page.evaluate("globalThis.__toasts.length = 0");
    // oxlint-disable-next-line no-await-in-loop -- counted before the copy.
    const before = await callCount(page);
    // oxlint-disable-next-line no-await-in-loop -- one way after another, on purpose.
    await way.run(page);
    // oxlint-disable-next-line no-await-in-loop -- the refusal comes back over IPC.
    await page.waitForTimeout(300);

    // oxlint-disable-next-line no-await-in-loop -- read after the copy.
    const after = await calls(page, before);
    const sent = after.map((call) => call.call);
    // oxlint-disable-next-line no-await-in-loop -- read after the copy.
    const copiedMarks = await page.locator('[aria-label="Copied"]').count();
    // oxlint-disable-next-line no-await-in-loop -- read after the copy.
    const shown = await page.evaluate("globalThis.__toasts");
    const toasts = z.array(z.string()).parse(shown);

    if (!isDeepStrictEqual(sent, [way.call])) {
      return `${way.name} sent ${JSON.stringify(sent)}, not ${way.call}`;
    }

    if (copiedMarks > 0 || toasts.some((text) => text.startsWith("Copied"))) {
      return `${way.name} showed Copied although main made no copy`;
    }

    if (quiet && toasts.length > 0) {
      return `${way.name} showed a notice for a copy a newer one took the place of (toasts: ${JSON.stringify(toasts)})`;
    }

    if (!quiet && !toasts.some((text) => text.includes(NOT_COPIED))) {
      return `${way.name} didn't say why nothing was copied (toasts: ${JSON.stringify(toasts)})`;
    }
  }

  return null;
};

const copyRefusedCheck = async (page: Page): Promise<string | null> =>
  await copyNotMadeCheck(page, false);

const copySupersededCheck = async (page: Page): Promise<string | null> =>
  await copyNotMadeCheck(page, true);

const BoxSchema = z.object({
  bottom: z.number(),
  left: z.number(),
  right: z.number(),
  top: z.number(),
});

/** Where an element sits on the page. */
const boxOf = async (locator: Locator) =>
  BoxSchema.parse(
    await locator.evaluate((element) => {
      const { bottom, left, right, top } = element.getBoundingClientRect();

      return { bottom, left, right, top };
    })
  );

const middle = (box: z.infer<typeof BoxSchema>): number =>
  (box.top + box.bottom) / 2;

const tall = (box: z.infer<typeof BoxSchema>): number => box.bottom - box.top;

const focusedLabel = async (page: Page): Promise<string> =>
  String(
    await page.evaluate(
      "document.activeElement?.getAttribute('aria-label') ?? ''"
    )
  );

/** The colour an element's words paint, or its ::before's, as 0 to 255 RGBA, whatever form the page writes it in. */
const paintOf = async (
  locator: Locator,
  pseudo: "::before" | null = null
): Promise<readonly number[]> =>
  z.array(z.number()).parse(
    await locator.evaluate((element, before) => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");

      if (context === null) {
        throw new Error("no 2D canvas");
      }

      canvas.width = 1;
      canvas.height = 1;
      context.fillStyle = getComputedStyle(element, before).color;
      context.fillRect(0, 0, 1, 1);

      return [...context.getImageData(0, 0, 1, 1).data];
    }, pseudo)
  );

/** Where an element's words sit: its box inside its padding and border. */
const contentOf = async (locator: Locator) =>
  z.object({ height: z.number(), top: z.number() }).parse(
    await locator.evaluate((element) => {
      const style = getComputedStyle(element);
      const { height, top } = element.getBoundingClientRect();

      const above =
        Number(style.paddingTop.replace("px", "")) +
        Number(style.borderTopWidth.replace("px", ""));

      const under =
        Number(style.paddingBottom.replace("px", "")) +
        Number(style.borderBottomWidth.replace("px", ""));

      return { height: height - above - under, top: top + above };
    })
  );

/**
 * An open entry with no words reads its name in the words' place, dimmed,
 * with a text cursor, and nothing else there: no Add a note… under it. Its
 * accessible name says a click adds words.
 */
const standInProblem = async (
  scope: Locator,
  name: string
): Promise<string | null> => {
  const button = standIn(scope);

  const [notes, count] = await Promise.all([
    scope.getByText("Add a note…").count(),
    button.count(),
  ]);

  if (notes > 0) {
    return "an open entry with no words still offers Add a note…";
  }

  if (count !== 1) {
    return `an open entry with no words must read its name in one button that adds words: found ${count}`;
  }

  const [label, text, cursor, ink] = await Promise.all([
    button.getAttribute("aria-label"),
    button.textContent(),
    button.evaluate((element) => getComputedStyle(element).cursor),
    paintOf(button),
  ]);

  if (label !== `Add words to “${name}”` || text?.trim() !== name) {
    return `the name reads “${String(text)}” labelled “${String(label)}”, not “${name}” labelled Add words to “${name}”`;
  }

  if (cursor !== "text") {
    return `the name shows a ${cursor} cursor, not a text cursor`;
  }

  return (ink[3] ?? 255) < 200
    ? null
    : `the name must read dimmed, as a stand-in for words: its ink is ${JSON.stringify(ink)}`;
};

/**
 * A click on the name starts the words' own editor right where the name
 * was, with the name as its placeholder in the name's dimmed ink and the
 * name drawn nowhere else: the first line and what comes under the words
 * (`below`) stay where they were.
 */
const standInEditProblem = async (
  scope: Locator,
  name: string,
  below: Locator
): Promise<string | null> => {
  const button = standIn(scope);

  const [read, under, ink] = await Promise.all([
    contentOf(button),
    boxOf(below),
    paintOf(button),
  ]);

  await button.click();
  await scope.page().waitForTimeout(250);

  const label = await focusedLabel(scope.page());

  if (label !== "Edit item") {
    return `a click on the name put the keyboard in “${label}”, not in the words' own editor, “Edit item”`;
  }

  const line = scope.locator('[aria-label="Edit item"] p').first();

  const [placeholder, shown, after, hint, names] = await Promise.all([
    line.evaluate((element) =>
      element instanceof HTMLElement ? element.dataset.placeholder : undefined
    ),
    contentOf(line),
    boxOf(below),
    paintOf(line, "::before"),
    standIn(scope).count(),
  ]);

  if (placeholder !== name || names !== 0) {
    return `the editor must stand in the name's place with “${name}” as its placeholder: it holds “${String(placeholder)}”, and the name shows ${names} more times`;
  }

  if (JSON.stringify(hint) !== JSON.stringify(ink)) {
    return `the placeholder paints ${JSON.stringify(hint)}, not the name's dimmed ${JSON.stringify(ink)}`;
  }

  const moved = {
    below: after.top - under.top,
    height: shown.height - read.height,
    top: shown.top - read.top,
  };

  return Object.values(moved).every((gap) => Math.abs(gap) <= 0.5)
    ? null
    : `starting the words moved things: ${JSON.stringify(moved)}`;
};

const SetDueSchema = z.object({ due: z.string().nullable() });

const DescribeWindowSchema = z.object({ description: z.string() });

/** The last operation of a kind the page sent to main, or null. */
const lastSent = async <T>(
  page: Page,
  type: string,
  schema: z.ZodType<T>
): Promise<T | null> => {
  const ops = await applied(page);
  const matching = ops.filter((op) => op.type === type);
  const last = matching.at(-1);

  return last === undefined ? null : schema.parse(last);
};

/** Round 13: the circle, the words and the × of a step share one centre line, and the row keeps its height when typing stops. */
const stepRowCheck = async (page: Page): Promise<string | null> => {
  const words = page.getByRole("textbox", { name: "Step 1" });
  const row = words.locator("xpath=ancestor::li[1]");
  const editing = await boxOf(row);

  const centres = await Promise.all(
    [
      row.getByRole("checkbox"),
      words,
      row.getByRole("button", { name: /^Remove step/u }),
    ].map(async (part) => middle(await boxOf(part)))
  );

  const [checkbox = 0, field = 0, remove = 0] = centres;

  if (Math.abs(checkbox - field) > 0.5 || Math.abs(remove - field) > 0.5) {
    return `the step's parts are off centre: circle ${checkbox}, words ${field}, × ${remove}`;
  }

  await page.getByRole("heading", { name: "Details" }).focus();

  const viewing = await boxOf(row);

  return Math.abs(tall(editing) - tall(viewing)) > 0.5
    ? `the step row is ${tall(editing)} px tall while typed in and ${tall(viewing)} px after`
    : null;
};

const FieldLookSchema = z.object({
  background: z.string(),
  border: z.string(),
  /** The filled box the field sits on: its background, or "" when it sits on the bare window. */
  card: z.string(),
  cursor: z.string(),
  font: z.string(),
  height: z.number(),
  ring: z.string(),
  textLeft: z.number(),
  textTop: z.number(),
  width: z.number(),
});

type FieldLook = z.infer<typeof FieldLookSchema>;

/** How an in-place field looks: its tint, any ring or border, and where its words sit and in what type. */
const fieldLook = async (locator: Locator): Promise<FieldLook> => {
  // Lets a tint's fade finish before it is read.
  await locator.page().waitForTimeout(250);

  return FieldLookSchema.parse(
    await locator.evaluate((element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      let card = "";

      for (
        let up = element.parentElement;
        up !== null && up.tagName !== "SECTION" && card === "";
        up = up.parentElement
      ) {
        const fill = getComputedStyle(up).backgroundColor;

        if (fill !== "rgba(0, 0, 0, 0)") {
          card = fill;
        }
      }

      const borderWidth = Number(style.borderTopWidth.replace("px", ""));

      return {
        background: style.backgroundColor,
        border:
          borderWidth === 0 || style.borderTopColor === "rgba(0, 0, 0, 0)"
            ? "none"
            : `${borderWidth}px ${style.borderTopColor}`,
        card,
        cursor: style.cursor,
        font: `${style.fontFamily} ${style.fontSize}/${style.lineHeight} ${style.fontWeight}`,
        height: box.height,
        // An outline that draws nothing has no width worth comparing.
        ring:
          style.boxShadow === "none" &&
          (style.outlineStyle === "none" ||
            Number(style.outlineWidth.replace("px", "")) === 0)
            ? "none"
            : [style.boxShadow, style.outlineStyle, style.outlineWidth]
                .filter(
                  (_, index) => index === 0 || style.outlineStyle !== "none"
                )
                .join(" "),
        textLeft:
          box.left +
          Number(style.borderLeftWidth.replace("px", "")) +
          Number(style.paddingLeft.replace("px", "")),
        // From the top of its row or field, so a scroll to bring it into view moves nothing.
        textTop:
          box.top +
          Number(style.borderTopWidth.replace("px", "")) +
          Number(style.paddingTop.replace("px", "")) -
          (element.closest("li, section")?.getBoundingClientRect().top ?? 0),
        width: box.width,
      };
    })
  );
};

/** A field of details that is typed in where it is read: the words at rest, and the field typed in once it has the keyboard. */
interface InPlaceField {
  readonly name: string;
  readonly rest: (page: Page) => Locator;
  readonly typing: (page: Page) => Locator;
  /** Starts typing: a click for words that turn into a field, focus for a field that is always one. */
  readonly start: (page: Page) => Promise<void>;
}

const alwaysField = (name: string, label: string | RegExp): InPlaceField => ({
  name,
  rest: (page) => page.getByRole("textbox", { exact: true, name: label }),
  start: async (page) => {
    await page.getByRole("textbox", { exact: true, name: label }).focus();
  },
  typing: (page) => page.getByRole("textbox", { exact: true, name: label }),
});

/** Each field at rest, hovered and typed in. */
const inPlaceLooks = async (page: Page, fields: readonly InPlaceField[]) => {
  const looks: {
    readonly name: string;
    readonly rest: FieldLook;
    readonly hover: FieldLook;
    readonly typing: FieldLook;
  }[] = [];

  for (const field of fields) {
    // oxlint-disable-next-line no-await-in-loop -- one field after another, each from rest.
    await page.getByRole("heading", { name: "Details" }).focus();
    // oxlint-disable-next-line no-await-in-loop -- the pointer away, so the field is at rest.
    await page.mouse.move(1, 1);

    // oxlint-disable-next-line no-await-in-loop -- read at rest.
    const rest = await fieldLook(field.rest(page));

    // oxlint-disable-next-line no-await-in-loop -- the pointer over it.
    await field.rest(page).hover();

    // oxlint-disable-next-line no-await-in-loop -- read hovered.
    const hover = await fieldLook(field.rest(page));

    // oxlint-disable-next-line no-await-in-loop -- the keyboard in it.
    await field.start(page);
    // oxlint-disable-next-line no-await-in-loop -- the pointer away, so only focus tints it.
    await page.mouse.move(1, 1);

    // oxlint-disable-next-line no-await-in-loop -- read typed in.
    const typing = await fieldLook(field.typing(page));

    looks.push({ hover, name: field.name, rest, typing });
    // oxlint-disable-next-line no-await-in-loop -- leaves the field as it was.
    await page.keyboard.press("Escape");
  }

  return looks;
};

/** The cue that text edits in place: the tint and hairline its field shows while typed in. */
type EditCue = Pick<FieldLook, "background" | "ring">;

/** Words that move, resize or change type as typing starts in them. */
const typingMoves = (
  name: string,
  rest: FieldLook,
  typing: FieldLook
): string[] =>
  Math.abs(typing.textLeft - rest.textLeft) > 0.5 ||
  Math.abs(typing.textTop - rest.textTop) > 0.5 ||
  Math.abs(typing.height - rest.height) > 0.5 ||
  typing.font !== rest.font
    ? [
        `${name}'s words move when typing starts: (${rest.textLeft}, ${rest.textTop}) ${rest.height} px ${rest.font} → (${typing.textLeft}, ${typing.textTop}) ${typing.height} px ${typing.font}`,
      ]
    : [];

/** What breaks the cue on an editable text pointed at: no tint, no hairline or no text cursor, or a box that grows or moves its words. */
const hoverCueProblems = (
  name: string,
  rest: FieldLook,
  hover: FieldLook,
  cue: EditCue
): string[] => {
  const problems: string[] = [];

  if (rest.background !== "rgba(0, 0, 0, 0)" || rest.ring !== "none") {
    problems.push(
      `${name} shows a cue at rest: tint ${rest.background}, ring ${rest.ring}`
    );
  }

  if (
    hover.background !== cue.background ||
    hover.ring !== cue.ring ||
    hover.cursor !== "text"
  ) {
    problems.push(
      `${name} hovered shows the tint ${hover.background}, the ring ${hover.ring} and a ${hover.cursor} cursor, not the field's ${cue.background} and ${cue.ring} and a text cursor`
    );
  }

  if (
    Math.abs(hover.width - rest.width) > 0.5 ||
    Math.abs(hover.height - rest.height) > 0.5 ||
    Math.abs(hover.textLeft - rest.textLeft) > 0.5 ||
    Math.abs(hover.textTop - rest.textTop) > 0.5
  ) {
    problems.push(
      `${name} moves when hovered: ${rest.width}×${rest.height} at (${rest.textLeft}, ${rest.textTop}) → ${hover.width}×${hover.height} at (${hover.textLeft}, ${hover.textTop})`
    );
  }

  return problems;
};

/** What breaks "typed where it is read" for one field, or nothing. The cue is a tint and a hairline, the same hovered as typed in. */
const inPlaceProblems = (
  looks: Awaited<ReturnType<typeof inPlaceLooks>>,
  cue: EditCue
): string[] => [
  ...(cue.ring === "none"
    ? [`a field typed in draws no hairline, only the tint ${cue.background}`]
    : []),
  ...looks.flatMap(({ hover, name, rest, typing }) => {
    const problems = hoverCueProblems(name, rest, hover, cue);

    if (typing.background !== cue.background || typing.ring !== cue.ring) {
      problems.push(
        `${name} typed in shows ${typing.background} and ${typing.ring}, not ${cue.background} and ${cue.ring}`
      );
    }

    if (typing.border !== "none") {
      problems.push(`${name} typed in draws a border (${typing.border})`);
    }

    return [...problems, ...typingMoves(name, rest, typing)];
  }),
];

/** The ISO day of the calendar day that has focus, or "" when focus is elsewhere. */
const focusedDay = async (page: Page): Promise<string> =>
  String(
    await page.evaluate(
      "document.activeElement?.closest('td[data-day]')?.getAttribute('data-day') ?? ''"
    )
  );

const calendar = (page: Page) => page.locator("[data-slot=calendar]");

const lastDue = async (page: Page): Promise<string | null> => {
  const op = await lastSent(page, "setDue", SetDueSchema);

  return op?.due ?? null;
};

/** Opens Pick a date… from the Due chip or Set Due. */
const openCalendar = async (page: Page, trigger: RegExp): Promise<void> => {
  await page.getByRole("button", { name: trigger }).click();
  await page.getByRole("menuitem", { name: "Pick a date…" }).click();
  await calendar(page).waitFor();
  await page.waitForTimeout(150);
};

const inDetails = async (page: Page): Promise<boolean> =>
  await page.getByRole("button", { name: "Back to the list" }).isVisible();

/**
 * The calendar takes the keys: the arrows move the day (← too, which goes
 * back elsewhere in details), Return picks it and hands focus to the Due
 * chip, the first Esc only closes the calendar and the next goes back.
 */
const calendarKeysCheck = async (page: Page): Promise<string | null> => {
  const start = await focusedDay(page);

  await page.keyboard.press("ArrowRight");

  const right = await focusedDay(page);

  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");

  const left = await focusedDay(page);

  if (start !== isoDay(1) || right !== isoDay(2) || left !== isoDay(0)) {
    return `the calendar focused ${start}, then ${right} on →, then ${left} on ← ←`;
  }

  if (!(await inDetails(page))) {
    return "← in the calendar went back to the list";
  }

  await page.keyboard.press("Enter");
  await calendar(page).waitFor({ state: "detached" });
  await page.waitForTimeout(150);

  const picked = await lastDue(page);

  const chip = await page.evaluate(
    "document.activeElement?.getAttribute('aria-label') ?? ''"
  );

  if (picked !== isoDay(0) || !String(chip).startsWith("Due Today")) {
    return `Return picked ${String(picked)} and left focus on “${String(chip)}”`;
  }

  await openCalendar(page, /^Due Today/u);
  await page.keyboard.press("Escape");
  await calendar(page).waitFor({ state: "detached" });
  await page.waitForTimeout(150);

  const back = await page.evaluate(
    "document.activeElement?.getAttribute('aria-label') ?? ''"
  );

  if (!(await inDetails(page)) || !String(back).startsWith("Due Today")) {
    return `the first Esc left details or put focus on “${String(back)}”, not the Due chip`;
  }

  // A click on text that takes no keyboard (empty space, in effect) closes the calendar and,
  // as nothing took the keyboard, gives it back to Due. The item's own words edit on a click,
  // so the footer that says when it was added is that text.
  await openCalendar(page, /^Due Today/u);
  await page
    .locator("[data-details]")
    .getByText(/^Added /u)
    .first()
    .click();
  await calendar(page).waitFor({ state: "detached" });
  await page.waitForTimeout(150);

  const emptyClick = await page.evaluate(
    "document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? ''"
  );

  if (!String(emptyClick).startsWith("Due Today")) {
    return `a click on plain text closed the calendar but left focus on “${String(emptyClick)}”, not Due`;
  }

  await page.getByRole("button", { name: /^Due Today/u }).focus();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);

  return (await inDetails(page))
    ? "the second Esc did not go back to the list"
    : null;
};

/** Set Due turns into the chip once a day is picked, and focus stays on it. */
const setDueCheck = async (page: Page): Promise<string | null> => {
  const day = await focusedDay(page);

  await page.keyboard.press("Enter");
  await calendar(page).waitFor({ state: "detached" });
  await page.waitForTimeout(150);

  const picked = await lastDue(page);

  const focus = await page.evaluate(
    "document.activeElement?.getAttribute('aria-label') ?? ''"
  );

  return day === isoDay(0) &&
    picked === isoDay(0) &&
    String(focus).startsWith("Due Today")
    ? null
    : `the calendar opened on ${day}, Return set ${String(picked)} and focus is on “${String(focus)}”`;
};

const QUOTE_WINDOW = "Quote 2026-114 from Rieder Möbel";

const windowDescriptionField = (page: Page) =>
  page.getByRole("textbox", { name: `Description of ${QUOTE_WINDOW}` });

/** A window's description goes back to words on Return and on blur, a click edits it again, and Esc puts back what it held. */
const windowDescriptionCheck = async (page: Page): Promise<string | null> => {
  const words = page.getByRole("button", {
    name: new RegExp(
      `^Signed copy, page 2\\. Edit the description of ${QUOTE_WINDOW}`,
      "u"
    ),
  });

  if ((await windowDescriptionField(page).count()) > 0) {
    return "the description stayed a field after Return";
  }

  const focus = await page.evaluate(
    "document.activeElement?.getAttribute('aria-label') ?? ''"
  );

  if (!String(focus).startsWith("Signed copy, page 2.")) {
    return `after Return focus is on “${String(focus)}”, not the description`;
  }

  await words.click();
  await page.keyboard.type(" and 3");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  const kept = await lastSent(page, "describeWindow", DescribeWindowSchema);

  if (
    (await windowDescriptionField(page).count()) > 0 ||
    !(await words.isVisible()) ||
    !(await inDetails(page))
  ) {
    return "Esc didn't put the description back as words, or left details";
  }

  if (kept?.description !== "Signed copy, page 2") {
    return `Esc left the description as “${String(kept?.description)}”`;
  }

  await words.click();
  await page.getByRole("heading", { name: "Details" }).click();
  await page.waitForTimeout(150);

  return (await windowDescriptionField(page).count()) === 0
    ? null
    : "the description stayed a field after a click elsewhere";
};

/** When it was added sits at the foot of details, and the field menu reads Add to item. */
const detailsFooterCheck = async (page: Page): Promise<string | null> => {
  const add = await page
    .getByRole("button", { name: "Add to item" })
    .textContent();

  if (add?.trim() !== "Add to item") {
    return `the field menu reads “${String(add)}”, not “Add to item”`;
  }

  const footer = page.locator("[data-details] > footer");
  const text = (await footer.textContent()) ?? "";
  const foot = await boxOf(footer);
  const panel = await boxOf(page.locator("[data-details]"));

  if (!text.startsWith("Added ")) {
    return `the footer reads “${text}”`;
  }

  return panel.bottom - foot.bottom > 24
    ? `the footer ends ${panel.bottom - foot.bottom} px above the foot of details`
    : null;
};

const menuEntries = async (page: Page): Promise<readonly string[]> => {
  const entries = await page.getByRole("menuitem").allTextContents();

  return entries.map((entry) => entry.trim());
};

/** Details' ⋯ has no Details entry; the row's menu still does. */
const detailsMenuCheck = async (page: Page): Promise<string | null> => {
  const inMenu = await menuEntries(page);

  if (inMenu.some((entry) => entry.startsWith("Details"))) {
    return `details' ⋯ offers ${JSON.stringify(inMenu)}`;
  }

  await page.keyboard.press("Escape");
  await menuClosed(page);
  await page.getByRole("button", { name: "Back to the list" }).click();
  await page.waitForTimeout(150);
  await openMenuOn(page, 10);

  const onRow = await menuEntries(page);

  return onRow.some((entry) => entry.startsWith("Details"))
    ? null
    : `the row's menu lost Details: ${JSON.stringify(onRow)}`;
};

/** The › of Details in the open row ends where the Due chip above it ends. */
const detailsButtonCheck = async (page: Page): Promise<string | null> => {
  const row = item(page, 10);
  const chevron = await boxOf(row.locator("[data-details-button] svg path"));
  const chip = await boxOf(row.locator("[data-badges] > *").first());

  return Math.abs(chevron.right - chip.right) > 1
    ? `Details’ › ends at ${chevron.right}, the Due chip at ${chip.right}`
    : null;
};

/** The open row lists all five of item 10's steps, those still to do first, and its three windows as buttons. */
const openStepsFirst = async (page: Page): Promise<string | null> => {
  const row = item(page, 10);

  const done = await row
    .locator("[data-step-id] [role=checkbox]")
    .evaluateAll((boxes) =>
      boxes.map((box) => box.getAttribute("aria-checked") === "true")
    );

  const firstDone = done.indexOf(true);

  const windows = await row
    .getByRole("list", { name: "Linked windows" })
    .getByRole("button")
    .count();

  if (done.length !== 5 || windows !== 3) {
    return `the open row must list its 5 steps and 3 windows: ${done.length} steps, ${windows} windows`;
  }

  // A box is named by its step alone; checked or not says the rest.
  const ticked = FULL.steps.find((entry) => entry.done)?.text ?? "";

  const named = await row
    .getByRole("checkbox", { checked: true, exact: true, name: ticked })
    .count();

  if (named !== 1) {
    return `a done step's checkbox must be named by its words, “${ticked}”: ${named} found`;
  }

  return done.at(0) === false &&
    (firstDone === -1 || !done.slice(firstDone).includes(false))
    ? null
    : `the open row must list open steps first (checked: ${JSON.stringify(done)})`;
};

/** Entries A and B alone, so the list keeps empty space below them, even with B open. */
const SHORT_DOC = {
  ...DOC,
  items: [ENTRY_A, ROW_B].flatMap((n) =>
    ITEMS.filter((entry) => entry.id === uuid(n))
  ),
};

const nothingOpen = async (page: Page): Promise<boolean> => {
  const focus = await focused(page);

  return (await selectedRow(page)) === null && focus.row === null;
};

/** Clicks the list below its last section, where there is nothing. */
const clickEmptySpace = async (page: Page): Promise<void> => {
  const list = await boxOf(page.locator(".shelf-list").first());
  const last = await boxOf(page.locator(".shelf-list > section").last());

  await page.mouse.click(
    list.left + 60,
    Math.min(last.bottom + 24, list.bottom - 8)
  );
};

/**
 * Round 13: a click on search, the note field or empty space lets go of the
 * open item, and ↑ from the note field still walks into the list. A click
 * on empty space while an item's menu is open only closes the menu, and
 * focus goes back to the item (Round 4).
 */
const clickElsewhereCheck = async (page: Page): Promise<string | null> => {
  if (!(await nothingOpen(page))) {
    return "a click on empty space left the item open or focused";
  }

  const targets = [
    ["search", page.getByRole("textbox", { name: "Search the shelf" })],
    ["the note field", page.getByRole("textbox", { name: /^New note in/u })],
  ] as const;

  for (const [name, target] of targets) {
    // oxlint-disable-next-line no-await-in-loop -- one target after another, on purpose.
    await select(page, ENTRY_A);
    // oxlint-disable-next-line no-await-in-loop -- one target after another, on purpose.
    await target.click();

    // oxlint-disable-next-line no-await-in-loop -- read after each click.
    if (!(await nothingOpen(page))) {
      return `a click on ${name} left the item open or focused`;
    }
  }

  await page.keyboard.press("ArrowUp");

  if ((await selectedRow(page)) !== uuid(ROW_B)) {
    return `↑ from the note field selected ${String(await selectedRow(page))}, not the last item`;
  }

  await openMenuOn(page, ROW_B);
  await clickEmptySpace(page);
  await menuClosed(page);

  const afterMenu = await focused(page);

  if (
    afterMenu.row !== uuid(ROW_B) ||
    (await selectedRow(page)) !== uuid(ROW_B)
  ) {
    return `a click on empty space with B's menu open left focus on ${afterMenu.row ?? "no item"}`;
  }

  await openMenuOn(page, ROW_B);
  await page.getByRole("textbox", { name: "Search the shelf" }).click();
  await menuClosed(page);

  const searching = await page.evaluate(
    "document.activeElement?.getAttribute('aria-label') ?? ''"
  );

  return searching === "Search the shelf" && (await nothingOpen(page))
    ? null
    : `a click on search with B's menu open left focus on “${String(searching)}”`;
};

// Stress scenes: the longest labels the data allows (src/shared/shelf.ts), German-length words and every badge at once, at the shelf's narrowest width, in the shelf, the capture notice and the screenshot card.

const NARROWEST = SHELF_MIN_WIDTH_DIP;

const LONG_WORD =
  "Donaudampfschifffahrtsgesellschaftskapitänsmützenabteilungsleiterstellvertreterin";

const LONG_TITLE =
  "Bildschirmaufnahme und Systemaudio für die Quartalsübersicht aufnehmen, die Zwischenablage wiederherstellen und danach die Ergebnisse an das gesamte Projektteam schicken";

const LONG_URL =
  "https://intranet.rieder-moebel.ch/projekte/2026/bueroumzug/dritter-stock/angebote/2026-114-bueromoebel-lieferung-und-montage?ansicht=vollstaendig&sprache=de&version=12";

const LONG_PAGE =
  "Angebot 2026-114: Büromöbel, Lieferung und Montage für den dritten Stock – Zwischenablage wiederhergestellt";

const LONG_APP = "Bildschirmaufnahme und Systemaudio";

const LONG_WINDOW =
  "Projektplanung_Büroumzug_Final_v12_überarbeitet_Zwischenablage_wiederhergestellt.numbers";

const LONG_FILE =
  "Bildschirmaufnahme_und_Systemaudio_2026-11-25_um_14.32.07_Quartalsübersicht_final_überarbeitet.pdf";

const LONG_STEP =
  "Zwischenablage wiederhergestellt, danach die Bildschirmaufnahme und Systemaudio mit dem Projektteam abstimmen: Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz";

const LONG_PIN =
  "Die Fehlermeldung „Zwischenablage wiederhergestellt“ überdeckt den Anmeldeknopf auf kleinen Bildschirmen";

const LONG_DESCRIPTION = `Die Bildschirmaufnahme und Systemaudio fehlen in der Quartalsübersicht. ${LONG_WORD} hat die Zwischenablage wiederhergestellt, siehe ${LONG_URL}`;

/** At SECTION_NAME_MAX (60) or just under it. */
const SECTION_PHRASE = "Bildschirmaufnahme und Systemaudio – Quartalsübersicht";

const SECTION_WORD =
  "Donaudampfschifffahrtsgesellschaftskapitänsmützenabteilung";

const STRESS_A = uuid(701);
const STRESS_B = uuid(702);
const STRESS_C = uuid(703);
const STRESS_D = uuid(704);

const longWindow = (index: number, description = "") => ({
  ...windowRef(index, description),
  app: LONG_APP,
  appPath: `/Applications/${LONG_APP}.app`,
  id: uuid(750 + index),
  title: LONG_WINDOW,
});

const LONG_STEPS = [
  step(71, LONG_STEP, true),
  step(72, LONG_WORD),
  step(73, "Book the lift for the delivery day"),
];

/** A text item with every badge: overdue since last year, steps, linked windows, a long page as its source. */
const STRESS_TEXT = {
  ...base(710, 50, STRESS_A),
  color: "purple",
  context: { app: "Safari", appLink: null, title: LONG_PAGE, url: LONG_URL },
  description: LONG_DESCRIPTION,
  due: isoDay(-400),
  html: null,
  links: [{ text: LONG_PAGE, url: LONG_URL }],
  steps: LONG_STEPS,
  text: LONG_TITLE,
  via: "selection",
  windows: [longWindow(0, LONG_DESCRIPTION), longWindow(1), longWindow(2)],
};

/** An image with every badge, pins with long labels and a long title. */
const STRESS_IMAGE = {
  ...base(711, 45, STRESS_A),
  ...cameWith(`Anmeldeseite: ${LONG_PIN}\n${LONG_TITLE}`),
  attachments: [
    heldPicture({
      display: LONG_APP,
      image: LOGIN,
      n: 711,
      pins: [
        { label: LONG_PIN, x: 760, y: 380 },
        { label: LONG_WORD, x: 820, y: 780 },
        { x: 1210, y: 900 },
      ],
    }),
  ],
  description: LONG_DESCRIPTION,
  due: isoDay(-400),
  steps: LONG_STEPS,
  via: "screenshot",
  windows: [longWindow(3, LONG_DESCRIPTION), longWindow(4)],
};

/** A file without a title or a source, so its badges share the file name's line. */
const STRESS_FILE = {
  ...base(712, 40, STRESS_A),
  ...cameWith(LONG_DESCRIPTION),
  attachments: [
    heldFile({
      bytes: 2_480_000_000,
      n: 712,
      name: LONG_FILE,
      stored: `${uuid(713)}.pdf`,
    }),
  ],
  due: isoDay(-400),
  via: "file",
  windows: [longWindow(0), longWindow(1)],
};

const STRESS_ITEMS = [
  STRESS_TEXT,
  STRESS_IMAGE,
  STRESS_FILE,
  {
    ...base(714, 35, STRESS_A),
    ...cameWith(LONG_TITLE),
    attachments: [
      heldFile({
        bytes: 18_000,
        n: 714,
        name: LONG_FILE,
        stored: `${uuid(715)}.pdf`,
      }),
    ],
    via: "file",
    windows: [],
  },
  {
    ...base(716, 30, STRESS_A),
    context: {
      app: LONG_APP,
      appLink: null,
      title: LONG_WINDOW,
      url: null,
    },
    html: null,
    links: [],
    text: LONG_WORD,
    via: "selection",
  },
  {
    ...base(717, 25, STRESS_A),
    context: { app: "Safari", appLink: null, title: null, url: LONG_URL },
    done: true,
    html: null,
    links: [],
    text: `Zwischenablage wiederhergestellt: ${LONG_URL}`,
    via: "selection",
  },
  {
    ...base(718, 20, STRESS_B),
    due: isoDay(0),
    html: null,
    links: [],
    text: `**${LONG_WORD}** und ${LONG_WORD}`,
    via: "typed",
  },
];

const STRESS_DOC = {
  activeSectionId: STRESS_A,
  items: STRESS_ITEMS,
  schemaVersion: 5,
  sections: [
    { id: STRESS_A, name: SECTION_PHRASE },
    { id: STRESS_B, name: SECTION_WORD },
    { id: STRESS_C, name: "Zwischenablage wiederhergestellt" },
    { id: STRESS_D, name: "Inbox" },
  ],
};

const STRESS_STATUS = {
  ...STATUS,
  keys: "missing",
  problem: `Bildschirmaufnahme und Systemaudio konnten nicht gestartet werden, weil ${LONG_APP} die Aufnahme blockiert. ${LONG_WORD}.`,
  saveError: `Die Zwischenablage wurde wiederhergestellt, aber die Ablage konnte nicht gespeichert werden: ${LONG_URL}`,
};

/** The stress shelf with its long-named file (714) holding no words, so its open row reads the file's name in the words' place. */
const WORDLESS_FILE_DOC: typeof STRESS_DOC = {
  ...STRESS_DOC,
  items: STRESS_DOC.items.map((each) =>
    each.id === uuid(714) ? { ...each, ...cameWith("") } : each
  ),
};

const stressView = (
  doc:
    | typeof STRESS_DOC
    | typeof EMPTY_DOC
    | typeof CROWDED_DOC
    | typeof EDIT_DOC = STRESS_DOC,
  status: typeof STRESS_STATUS | typeof STATUS = STATUS
) => ({
  ...shelfView(),
  doc,
  status,
});

/** Thirty pins across the sign-in screen, every one labelled at PIN_LABEL_MAX length or with one long word. */
const MANY_PINS = Array.from({ length: 30 }, (_, index) => ({
  label: index % 2 === 0 ? LONG_PIN : LONG_WORD,
  x: 200 + ((index * 157) % 1500),
  y: 150 + ((index * 97) % 900),
}));

/** The image with thirty labelled pins, twenty steps and ten linked windows, and a plain note beside it: lists an open row and details must hold. */
const CROWDED_DOC = {
  ...STRESS_DOC,
  items: [
    {
      ...STRESS_IMAGE,
      attachments: [
        heldPicture({
          display: LONG_APP,
          image: LOGIN,
          n: 711,
          pins: MANY_PINS,
        }),
      ],
      steps: Array.from({ length: 20 }, (_, index) =>
        step(80 + index, index % 3 === 0 ? LONG_STEP : `Step ${index + 1}`)
      ),
      windows: Array.from({ length: 10 }, (_, index) =>
        longWindow(index % 5, index === 0 ? LONG_DESCRIPTION : "")
      ).map((window, index) => ({ ...window, id: uuid(760 + index) })),
    },
    // A neighbour, so the scene shows the crowded row among others.
    {
      ...base(719, 50, STRESS_A),
      html: null,
      links: [],
      text: "Book the lift for the delivery day",
      via: "typed",
    },
  ],
};

const composerField = (page: Page) =>
  page.getByRole("textbox", { name: /^New note in/u });

/** As main does when the shelf is hidden and shown again: the window loses focus, takes it back, and main says it showed the shelf. */
const hideAndShow = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
  });
  await page.evaluate('globalThis.__emit("shown", null)');
  await page.waitForTimeout(150);
};

/** A window closing over the open shelf (drawing, picker) gives it the keyboard back: focus without a hide. */
const refocus = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
  });
  await page.waitForTimeout(150);
};

const FocusOwnerSchema = z.object({
  composer: z.boolean(),
  item: z.string().nullable(),
});

const focusOwner = async (page: Page) =>
  FocusOwnerSchema.parse(
    await page.evaluate(() => {
      const active = document.activeElement;

      return {
        composer:
          active?.getAttribute("aria-label")?.startsWith("New note in") ===
          true,
        item:
          active?.closest<HTMLElement>("[data-item-id]")?.dataset.itemId ??
          null,
      };
    })
  );

const focusRowOf = async (page: Page, n: number): Promise<void> => {
  await select(page, n);
  await item(page, n).locator("[data-row-keys]").first().focus();
};

const OpacitySchema = z.object({ label: z.string(), opacity: z.number() });

/** The focused control and its least opaque ancestor: a control that takes focus unseen fails. */
const focusedOpacity = async (page: Page) =>
  OpacitySchema.parse(
    await page.evaluate(() => {
      const active = document.activeElement;
      let opacity = 1;

      for (
        let element = active;
        element !== null;
        element = element.parentElement
      ) {
        opacity = Math.min(opacity, Number(getComputedStyle(element).opacity));
      }

      return {
        label:
          active?.getAttribute("aria-label") ??
          active?.textContent?.trim() ??
          "",
        opacity,
      };
    })
  );

// Editing in place: the words stay where they are read, and the caret lands on the word clicked.

const EDIT_DOC = {
  ...STRESS_DOC,
  items: [
    {
      ...base(720, 30, STRESS_A),
      html: null,
      links: [],
      text: "Book the movers for Monday morning",
      via: "typed",
    },
    {
      ...base(721, 25, STRESS_A),
      html: null,
      links: [],
      text: "Pack the office before the move:\n\n- Desks and **chairs**\n- Lamps from the `storage` room\n- The [floor plan](https://rieder-moebel.ch/plan) for the movers",
      via: "typed",
    },
    {
      ...base(722, 20, STRESS_A),
      ...cameWith(
        "Spacing, the button and the error text all need work before the release build goes out"
      ),
      attachments: [heldPicture({ image: LOGIN, n: 722 })],
      via: "screenshot",
    },
  ],
};

/** A note long enough to wrap five times, the words the lead saw jump a line when typing started. */
const WRAP_DOC: typeof EDIT_DOC = {
  ...EDIT_DOC,
  items: [
    {
      ...base(723, 30, STRESS_A),
      html: null,
      links: [],
      text: "check the flaky login test and ask anna about the retry budget before friday and also write down which retries we allow per request so the budget stays visible",
      via: "typed",
    },
  ],
};

/** The first word of each line the words inside an element wrap to, read where they are drawn. */
const lineStarts = async (locator: Locator): Promise<string[]> =>
  z.array(z.string()).parse(
    await locator.evaluate((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const starts: string[] = [];
      let lastTop = Number.NEGATIVE_INFINITY;

      for (
        let node = walker.nextNode();
        node !== null;
        node = walker.nextNode()
      ) {
        const text = node.textContent ?? "";

        for (const match of text.matchAll(/\S+/gu)) {
          const range = document.createRange();

          range.setStart(node, match.index);
          range.setEnd(node, match.index + 1);

          const { top } = range.getBoundingClientRect();

          if (top > lastTop + 4) {
            starts.push(match[0]);
            lastTop = top;
          }
        }
      }

      return starts;
    })
  );

/** The open note's line starts at each shelf width from the narrowest to a wide one: in the editor, or as read. */
const wrapSweep = async (page: Page, editing: boolean) => {
  const words = editing
    ? page.getByRole("textbox", { name: "Edit item" })
    : item(page, 723).locator("[data-row-keys]");

  const seen = new Map<number, string>();

  for (let width = NARROWEST; width <= 460; width += 4) {
    // oxlint-disable-next-line no-await-in-loop -- one width after another.
    await page.setViewportSize({ height: 700, width });
    // oxlint-disable-next-line no-await-in-loop -- read once the row has settled at this width.
    await page.waitForTimeout(40);
    // oxlint-disable-next-line no-await-in-loop -- read at this width.
    const starts = await lineStarts(words);

    seen.set(width, starts.join(" / "));
  }

  return seen;
};

const EditBoxSchema = z.object({
  height: z.number(),
  left: z.number(),
  top: z.number(),
});

const EditStartSchema = z.object({
  box: EditBoxSchema,
  /** An editor or the note's field shows, not the words as they are read. */
  editing: z.boolean(),
  x: z.number(),
  y: z.number(),
});

/**
 * The words of item `id` as they show: the union of their glyphs, read or in
 * the editor, or the note's field. And, read, the middle of `word` in them.
 */
const wordsBox = async (page: Page, id: string, word: string | null) =>
  await page.evaluate(
    ({ id: itemId, word: target }) => {
      const row = document.querySelector(`[data-item-id="${itemId}"]`);
      const field = row?.querySelector("textarea");

      if (field instanceof HTMLTextAreaElement) {
        const { height, left, top } = field.getBoundingClientRect();

        return { box: { height, left, top }, editing: true, x: 0, y: 0 };
      }

      const editor = row?.querySelector("[aria-label='Edit item']") ?? null;

      // The open item's words: its text, or the note under its picture.
      const words =
        editor ?? row?.querySelector("[data-row-keys]:not(:has(img))") ?? null;

      if (words === null) {
        return null;
      }

      const all = document.createRange();

      all.selectNodeContents(words);

      const { height, left, top } = all.getBoundingClientRect();
      const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);

      for (
        let node = walker.nextNode();
        node !== null;
        node = walker.nextNode()
      ) {
        const at =
          target === null ? -1 : (node.textContent ?? "").indexOf(target);

        if (target !== null && at !== -1) {
          const range = document.createRange();

          range.setStart(node, at);
          range.setEnd(node, at + target.length);

          const rect = range.getBoundingClientRect();

          return {
            box: { height, left, top },
            editing: editor !== null,
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          };
        }
      }

      return {
        box: { height, left, top },
        editing: editor !== null,
        x: 0,
        y: 0,
      };
    },
    { id, word }
  );

/** The word the caret is in, in the editor or the note's field. */
const caretWord = async (page: Page): Promise<string> =>
  await page.evaluate(() => {
    const active = document.activeElement;
    let text = "";
    let at = 0;

    if (active instanceof HTMLTextAreaElement) {
      text = active.value;
      at = active.selectionStart;
    } else {
      const selection = window.getSelection();

      text = selection?.anchorNode?.textContent ?? "";
      at = selection?.anchorOffset ?? 0;
    }

    const letter = /[\p{L}\p{N}]/u;
    let start = at;
    let end = at;

    while (start > 0 && letter.test(text[start - 1] ?? "")) {
      start -= 1;
    }

    while (end < text.length && letter.test(text[end] ?? "")) {
      end += 1;
    }

    return text.slice(start, end);
  });

/** Notes where item `n`'s words are on its open row, then opens them for typing there, as main does after a capture. */
const editInPlace = async (page: Page, n: number): Promise<void> => {
  await select(page, n);
  await page.waitForTimeout(200);

  const start = EditStartSchema.parse(await wordsBox(page, uuid(n), null));

  await page.evaluate((box) => {
    Object.assign(globalThis, { __readBox: box });
  }, start.box);
  await editOnRow(page, n);
  await page.waitForTimeout(300);
};

/** Whether the caret sits at the very end of the editor that has the keyboard. */
const caretAtEnd = async (page: Page): Promise<boolean> =>
  await page.evaluate(() => {
    const editor = document.activeElement;
    const selection = window.getSelection();

    if (
      editor?.getAttribute("aria-label") !== "Edit item" ||
      selection === null
    ) {
      return false;
    }

    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let last: Node | null = null;

    for (
      let node = walker.nextNode();
      node !== null;
      node = walker.nextNode()
    ) {
      last = node;
    }

    return (
      selection.isCollapsed &&
      selection.anchorNode === last &&
      selection.anchorOffset === (last?.textContent ?? "").length
    );
  });

/** The words didn't move or change height by more than a pixel once editing started, and the caret is in `word`. */
/** Item `id`'s details show, with no edit started and no words left selected in the list behind them. */
const openedDetails = async (
  page: Page,
  id: string
): Promise<string | null> => {
  const shown = await page.evaluate(() => ({
    collapsed: window.getSelection()?.isCollapsed !== false,
    details: document.querySelector("[data-details]") !== null,
    editing: document.querySelector("[aria-label='Edit item']") !== null,
  }));

  const selected = await page
    .locator(`[data-item-id="${id}"]`)
    .getAttribute("aria-current");

  if (!shown.details || selected !== "true") {
    return "the double-click didn't open the item's details";
  }

  if (shown.editing) {
    return "the double-click started an edit";
  }

  return shown.collapsed
    ? null
    : "the double-click left words selected in the list, which Copy would copy instead of the item";
};

const editedInPlace = async (page: Page, n: number): Promise<string | null> => {
  const read = EditBoxSchema.parse(await page.evaluate("globalThis.__readBox"));

  const edited = EditStartSchema.safeParse(await wordsBox(page, uuid(n), null));

  if (!edited.success || !edited.data.editing) {
    return "the open item's words never opened for typing";
  }

  const moved = (["top", "left", "height"] as const).filter(
    (side) => Math.abs(edited.data.box[side] - read[side]) > 1
  );

  return moved.length === 0
    ? null
    : `starting the edit moved the words: ${moved.map((side) => `${side} ${read[side].toFixed(1)} → ${edited.data.box[side].toFixed(1)}`).join(", ")}`;
};

const SCREENSHOT_VIEW = {
  activeSectionId: INBOX,
  heightPx: LOGIN.heightPx,
  imageUrl: `/.fixtures/${LOGIN.file}`,
  save: { state: "idle" },
  sections: [{ id: INBOX, name: "Inbox" }],
  seq: 1,
  // The composer's + menu: its entries' keys, as main sends them.
  shortcuts: {
    attachFiles: "Shift+CommandOrControl+U",
    description: "CommandOrControl+D",
    due: "Shift+CommandOrControl+D",
    newDrawing: "Alt+CommandOrControl+N",
    newWindowLink: "Shift+CommandOrControl+L",
    steps: "Shift+CommandOrControl+S",
    takeScreenshot: "Shift+CommandOrControl+P",
    toggleShelf: "Control+Alt+S",
  },
  widthPx: LOGIN.widthPx,
};

/** A card's save as the page sends it: the screenshot's number, with the composer's words. */
const ShotSaveSchema = z.object({
  note: z.string().optional(),
  seq: z.number(),
});

/** What the card must keep in view of a long reason: the words that say what went wrong. */
const CARD_REASON = "Datenträger voll";

/** Main's reason a card's save failed: a sentence of its own, here a long one. It says what went wrong first, as main's own sentences do (save-error.ts), so a long name after it can't push that out of the card's two lines. */
const CARD_FAILURE = `${CARD_REASON}: „${LONG_WORD}“.`;

/** The card as main shows it once a save failed and the shelf holds the screenshot nowhere: with "shelf", Add to Shelf reads Retry; with null, a drop failed and another drag is its retry. */
const failedCard = (to: "shelf" | null, message = CARD_FAILURE) => ({
  ...SCREENSHOT_VIEW,
  save: { message, placed: null, state: "failed", to },
});

/** The card as main shows it once a save failed and left the screenshot on the shelf, not saved (`placed`, src/shared/contracts.ts): Retry for that place is the only add. */
const placedCard = (
  placed:
    | { readonly to: "shelf" }
    | { readonly to: "item"; readonly id: string; readonly label: string },
  message = CARD_FAILURE
) => ({
  ...SCREENSHOT_VIEW,
  save: { message, placed, state: "failed" },
});

const CardButtonSchema = z.object({
  covered: z.boolean(),
  found: z.boolean(),
  opacity: z.number(),
});

/** Whether the card's button with this name shows (not faded out) and nothing covers its middle. */
const cardButtonUsable = async (
  page: Page,
  name: string
): Promise<string | null> => {
  const state = CardButtonSchema.parse(
    await page.evaluate((label) => {
      const button = [...document.querySelectorAll("button")].find(
        (each) =>
          (each.getAttribute("aria-label") ?? each.textContent?.trim()) ===
          label
      );

      if (button === undefined) {
        return { covered: false, found: false, opacity: 0 };
      }

      let opacity = 1;

      for (
        let element: Element | null = button;
        element !== null;
        element = element.parentElement
      ) {
        opacity = Math.min(opacity, Number(getComputedStyle(element).opacity));
      }

      const box = button.getBoundingClientRect();

      const top = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2
      );

      return {
        covered: top === null || !button.contains(top),
        found: true,
        opacity,
      };
    }, name)
  );

  if (!state.found) {
    return `no “${name}” on the card`;
  }

  if (state.opacity < 0.9) {
    return `“${name}” is faded out (opacity ${state.opacity})`;
  }

  return state.covered ? `something covers “${name}”` : null;
};

/** The picture card, right of the composer in the screenshot window. */
const shotCard = (page: Page): Locator =>
  page.locator("[data-coach=screenshot-card]");

/** Puts the pointer on the card, `x` and `y` from its top left corner. */
const pointAtCard = async (page: Page, x: number, y: number): Promise<void> => {
  const card = await boxOf(shotCard(page));

  await page.mouse.move(card.left + x, card.top + y);
};

/** Add to Shelf sits in the card's middle, whatever shows beside it. */
const cardMiddle = async (
  page: Page,
  add: { readonly left: number; readonly right: number }
): Promise<string | null> => {
  const card = await boxOf(shotCard(page));
  const at = (add.left + add.right) / 2;
  const centre = (card.left + card.right) / 2;

  return Math.abs(at - centre) > 0.5
    ? `Add to Shelf sits off the card's middle (${at} ≠ ${centre})`
    : null;
};

/** The failed card: its message in two lines at most under the picture, every action in view without hover. */
const failedCardCheck = (names: readonly string[]) =>
  async function check(page: Page): Promise<string | null> {
    const lines = z.object({ height: z.number(), line: z.number() }).parse(
      await page.evaluate(() => {
        const alert = document.querySelector("[role=alert]");

        return alert === null
          ? { height: 0, line: 1 }
          : {
              height: alert.getBoundingClientRect().height,
              line: Number(
                getComputedStyle(alert).lineHeight.replace("px", "")
              ),
            };
      })
    );

    if (lines.height === 0) {
      return "the failed card doesn't say why";
    }

    if (lines.height > lines.line * 2 + 1) {
      return `the failure takes ${Math.round(lines.height / lines.line)} lines, not 2`;
    }

    for (const name of names) {
      // oxlint-disable-next-line no-await-in-loop -- one button after another.
      const problem = await cardButtonUsable(page, name);

      if (problem !== null) {
        return problem;
      }
    }

    return (await page.getByRole("img", { name: "New screenshot" }).isVisible())
      ? null
      : "the failed card lost its picture";
  };

/** The failure message shows these words now: every part of them is inside its box, and the ellipsis of a cut last line isn't over them. */
const failureShows = async (page: Page, words: string): Promise<boolean> =>
  await page.getByRole("alert").evaluate((alert, sought) => {
    const texts = document.createTreeWalker(alert, NodeFilter.SHOW_TEXT);
    const box = alert.getBoundingClientRect();

    // Clamped to its two lines, not scrolled: the last one ends in “…”, 12 px of room at 12 px type.
    const ellipsis =
      getComputedStyle(alert).overflowY !== "auto" &&
      alert.scrollHeight > alert.clientHeight + 1
        ? 12
        : 0;

    for (let text = texts.nextNode(); text !== null; text = texts.nextNode()) {
      const at = text.textContent?.indexOf(sought) ?? -1;

      if (at !== -1) {
        const range = document.createRange();

        range.setStart(text, at);
        range.setEnd(text, at + sought.length);

        return [...range.getClientRects()].every(
          (rect) =>
            rect.top >= box.top - 1 &&
            rect.bottom <= box.bottom + 1 &&
            (rect.bottom < box.bottom - rect.height ||
              rect.right <= box.right - ellipsis)
        );
      }
    }

    return false;
  }, words);

/** At rest the failure's two lines show these words, whatever name or sentence follows. */
const restingLinesShow = async (
  page: Page,
  words: string
): Promise<string | null> =>
  (await failureShows(page, words))
    ? null
    : `the failed card's two lines don't show “${words}”`;

/** At rest the failure's two lines say what went wrong. */
const reasonInView = async (page: Page): Promise<string | null> =>
  await restingLinesShow(page, CARD_REASON);

/** Tabs from the composer into the card: true once the keyboard is on one of the card's controls. */
const tabIntoCard = async (page: Page): Promise<boolean> => {
  for (let key = 0; key < 20; key += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one key after another.
    await page.keyboard.press("Tab");

    // oxlint-disable-next-line no-await-in-loop -- read after each key.
    const inCard = await page.evaluate(
      "document.activeElement?.closest('[data-coach=screenshot-card]') !== null"
    );

    if (inCard === true) {
      return true;
    }
  }

  return false;
};

/** Tabs until the keyboard is on the failure message, or says it never got there. */
const tabToFailure = async (page: Page): Promise<boolean> => {
  // The composer's controls come first, then the card's.
  for (let key = 0; key < 24; key += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one key after another.
    await page.keyboard.press("Tab");

    // oxlint-disable-next-line no-await-in-loop -- read after each key.
    const on = await page.evaluate(
      "document.activeElement?.getAttribute('role') ?? ''"
    );

    if (on === "alert") {
      return true;
    }
  }

  return false;
};

/** With the keyboard on the failure message, the End key brings its last words into view: `last` shows whole, already or once the message scrolled there. */
const failureEndReached = async (
  page: Page,
  last: string
): Promise<string | null> => {
  await page.keyboard.press("End");

  // The keyboard's scroll is animated: read until it has arrived.
  for (let tries = 0; tries < 20; tries += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one read after another.
    if (await failureShows(page, last)) {
      return null;
    }

    // oxlint-disable-next-line no-await-in-loop -- until the scroll ends.
    await page.waitForTimeout(50);
  }

  return `the keyboard on the failure message, with End pressed, doesn't show “${last}”`;
};

/** A plain note that runs to about nine lines at 300 wide, between short ones. */
const NINE_LINES = `${LONG_DESCRIPTION} Danach die Ergebnisse an das gesamte Projektteam schicken und die Zwischenablage wiederherstellen.`;

const NINE_DOC = {
  ...STRESS_DOC,
  items: [
    {
      ...base(720, 40, STRESS_A),
      html: null,
      links: [],
      text: "Ask the caretaker for the keys",
      via: "typed",
    },
    {
      ...base(721, 30, STRESS_A),
      html: null,
      links: [],
      text: NINE_LINES,
      via: "typed",
    },
    {
      ...base(722, 20, STRESS_A),
      html: null,
      links: [],
      text: "Book the lift for the delivery day",
      via: "typed",
    },
    {
      ...base(723, 10, STRESS_A),
      html: null,
      links: [],
      text: "Order boxes for the archive",
      via: "typed",
    },
  ],
};

/** An image whose words take one line more than their cap (eleven, not ten), and whose description takes one more than its own (eleven, not ten). */
const ONE_OVER_DOC = {
  ...STRESS_DOC,
  items: [
    {
      ...base(726, 30, STRESS_A),
      description: Array.from(
        { length: 11 },
        (_, line) => `Zeile ${line + 1} der Beschreibung`
      ).join("\n"),
      ...cameWith(
        Array.from(
          { length: 11 },
          (_, line) => `Zeile ${line + 1} der Notiz`
        ).join("\n")
      ),
      attachments: [heldPicture({ image: LOGIN, n: 726 })],
      via: "screenshot",
    },
  ],
};

/** A note with a code line far wider than the shelf at 300. */
const CODE_DOC = {
  ...STRESS_DOC,
  items: [
    {
      ...base(727, 30, STRESS_A),
      html: null,
      links: [],
      text: [
        "Vor dem Umzug sichern:",
        "",
        "```",
        "rsync --archive --delete --exclude node_modules /Volumes/Archiv/Projekte/ sicherung@nas.rieder-moebel.ch:/backup/projekte/",
        "```",
      ].join("\n"),
      via: "typed",
    },
  ],
};

/** An item linked to 25 windows: its open row shows three and “+22”. */
const MANY_WINDOWS_DOC = {
  ...NINE_DOC,
  items: [
    {
      ...base(724, 5, STRESS_A),
      html: null,
      links: [],
      text: "Every window of the office move",
      via: "typed",
      windows: Array.from({ length: 25 }, (_, index) => ({
        ...longWindow(index % 5),
        id: uuid(1000 + index),
      })),
    },
  ],
};

/** A long note whose only link is in its last line, well below the open row's cut. */
const LINK_BELOW_DOC = {
  ...NINE_DOC,
  items: [
    {
      ...base(725, 5, STRESS_A),
      html: null,
      links: [],
      text: `${"Die Bildschirmaufnahme und Systemaudio fehlen in der Quartalsübersicht, und die Zwischenablage wurde wiederhergestellt. ".repeat(4)}Siehe [das Protokoll](https://intranet.rieder-moebel.ch/protokoll).`,
      via: "typed",
    },
  ],
};

const OpenRowSchema = z.object({
  after: z.boolean(),
  before: z.boolean(),
  details: z.boolean(),
  last: z.boolean(),
});

/**
 * An open row shows each part under its own cap. Its Details line is its
 * last line and in view; with `neighbours`, the rows around it show too.
 */
const openRowCheck = (n: number, neighbours: boolean) =>
  async function check(page: Page): Promise<string | null> {
    const measured = OpenRowSchema.parse(
      await page.evaluate((id) => {
        const list = document.querySelector(".shelf-list");
        const row = document.querySelector(`[data-item-id="${id}"]`);
        const detailsLine = row?.querySelector("[data-details-button]");

        if (list === null || row === null || detailsLine === null) {
          return { after: false, before: false, details: false, last: false };
        }

        const view = list.getBoundingClientRect();

        const inView = (element: Element | null | undefined): boolean => {
          const inner = element?.getBoundingClientRect();

          return (
            inner !== undefined &&
            inner.bottom > view.top + 4 &&
            inner.top < view.bottom - 4
          );
        };

        const box = detailsLine?.getBoundingClientRect();

        const lines = [...row.querySelectorAll("button, [role=checkbox]")].map(
          (each) => each.getBoundingClientRect().bottom
        );

        return {
          after:
            row.nextElementSibling === null || inView(row.nextElementSibling),
          before:
            row.previousElementSibling === null ||
            inView(row.previousElementSibling),
          details:
            box !== undefined &&
            box.top >= view.top &&
            box.bottom <= view.bottom,
          last: box !== undefined && Math.max(...lines) <= box.bottom + 1,
        };
      }, uuid(n))
    );

    if (!measured.details) {
      return "the open row's Details line is out of view";
    }

    if (!measured.last) {
      return "the open row's Details line isn't its last line";
    }

    return !neighbours || (measured.before && measured.after)
      ? null
      : "the rows around the open one are out of view";
  };

/** An open row taller than the list: the keyboard reaches its Details line, which comes into view. */
const reachedDetails = (n: number) =>
  async function check(page: Page): Promise<string | null> {
    await item(page, n).getByRole("button", { name: "Show details" }).focus();

    return await openRowCheck(n, false)(page);
  };

/** A linked window's button in a row, by what reopening it does (item-meta.tsx reopenLabel). */
const REOPENS = /^(?:Open|Bring|Show in)/u;

/** The reopen mark beside a window in details: that label alone, without the window's name after a colon. */
const REOPEN_MARK = /^(?:Open|Bring|Show in)[^:]*$/u;

/**
 * Item 711 with 30 labelled pins, 20 steps and 10 windows, open: three pin
 * labels, five steps, a line of windows, each list with its own more line,
 * and Details, its last line, reached by the keyboard although the row is
 * taller than the list.
 */
const openCrowdedCheck = async (page: Page): Promise<string | null> => {
  const row = item(page, 711);

  const shown = {
    morePins: await row.getByRole("button", { name: "27 more pins" }).count(),
    moreSteps: await row.getByRole("button", { name: "15 more steps" }).count(),
    moreWindows: await row
      .getByRole("button", { name: /^\d+ more windows in details$/u })
      .count(),
    pins: await row
      .getByRole("list", { name: "Pin labels" })
      .locator("li")
      .count(),
    steps: await row.locator("[data-step-id]").count(),
    windows: await row
      .getByRole("list", { name: "Linked windows" })
      .getByRole("button", { name: REOPENS })
      .count(),
  };

  if (
    shown.pins !== 3 ||
    shown.steps !== 5 ||
    shown.windows === 0 ||
    shown.morePins + shown.moreSteps + shown.moreWindows !== 3
  ) {
    return `the crowded row must show every part under its cap: ${JSON.stringify(shown)}`;
  }

  // ⌫ and Delete on a more line open nothing and delete nothing: they belong to the row only.
  for (const name of ["27 more pins", "15 more steps"]) {
    // oxlint-disable-next-line no-await-in-loop -- one control after another, on purpose.
    await row.getByRole("button", { name }).focus();
    // oxlint-disable-next-line no-await-in-loop -- one key after another, on purpose.
    await page.keyboard.press("Backspace");
    // oxlint-disable-next-line no-await-in-loop -- one key after another, on purpose.
    await page.keyboard.press("Delete");
  }

  if ((await removes(page)) > 0) {
    return "⌫ or Delete on a more line deleted the item";
  }

  return await reachedDetails(711)(page);
};

/** In a strip of tiles that ends in “+N”: the words of “+N” start as far after the last tile as the tiles are apart, and the strip stays inside its row. */
const moreGapProblem = async (strip: Locator): Promise<string | null> => {
  const gaps = z
    .object({ between: z.number(), inside: z.boolean(), toMore: z.number() })
    .parse(
      await strip.evaluate((list) => {
        const entries = [...list.children];
        const words = entries.at(-1)?.querySelector("button");
        const tiles = entries.slice(0, -1);
        const range = document.createRange();

        // The words themselves, not the button around them.
        if (words !== null && words !== undefined) {
          range.selectNodeContents(words);
        }

        const last = tiles.at(-1)?.getBoundingClientRect();
        const first = tiles[0]?.getBoundingClientRect();
        const second = tiles[1]?.getBoundingClientRect();

        return {
          between:
            first === undefined || second === undefined
              ? -1
              : second.left - first.right,
          inside:
            range.getBoundingClientRect().right <=
            (list.parentElement?.getBoundingClientRect().right ?? 0),
          toMore:
            last === undefined
              ? -1
              : range.getBoundingClientRect().left - last.right,
        };
      })
    );

  if (!gaps.inside) {
    return "“+N” runs out of its row";
  }

  return Math.abs(gaps.toMore - gaps.between) <= 1
    ? null
    : `“+N” starts ${gaps.toMore} px after the last tile, and the tiles are ${gaps.between} px apart`;
};

/** An open row without a source: its badges sit on its foot line before Details, with no words beside them, and take no line of their own. */
const badgesOnFoot = (n: number) =>
  async function check(page: Page): Promise<string | null> {
    const row = item(page, n);
    const lines = row.locator("[data-badges]");
    const count = await lines.count();

    if (count !== 1) {
      return `the open row has ${count} badge lines, not the one on its foot`;
    }

    const badge = await boxOf(lines.locator("> *").first());
    const more = await boxOf(row.locator("[data-details-button]"));

    // The foot's words, less its badges' and Details'.
    const foot = await row
      .locator("[data-details-button]")
      .evaluate((button) => {
        const line = button.parentElement;
        const shown = line?.querySelector("[data-badges]")?.textContent ?? "";

        return (line?.textContent ?? "")
          .replace(shown, "")
          .replace(button.textContent ?? "", "")
          .trim();
      });

    if (foot !== "") {
      return `the foot says “${foot}” beside its badges; it says nothing but Details`;
    }

    return badge.right <= more.left &&
      middle(badge) < more.bottom &&
      middle(badge) > more.top
      ? null
      : `the badge isn't on the foot line before Details: ${JSON.stringify({ badge, more })}`;
  };

/** The site beside each link of an open row that names one: whether it is in view, and whether it is cut short there. */
const linkSites = async (page: Page, n: number) =>
  z.array(z.object({ cut: z.boolean(), shown: z.boolean() })).parse(
    await item(page, n).evaluate((row) =>
      [...row.querySelectorAll("[data-link-site]")].map((site) => {
        const line = site.parentElement;

        const shown =
          line !== null &&
          site.getBoundingClientRect().top <
            line.getBoundingClientRect().bottom - 1;

        return { cut: shown && site.scrollWidth > site.clientWidth, shown };
      })
    )
  );

/** A stress scene: on the shelf unless it says otherwise, and always checked for layout. */
type StressScene = Omit<Scene, "page" | "layoutCheck"> & {
  readonly page?: PageName;
};

const stress = (scene: StressScene): Scene => ({
  layoutCheck: true,
  page: "shelf",
  ...scene,
});

const STRESS_SCENES: readonly Scene[] = (
  [
    {
      data: { view: stressView() },
      name: "stress-list",
      width: NARROWEST,
    },
    {
      data: { view: stressView() },
      name: "stress-list-wide",
    },
    {
      act: async (page) => {
        await page
          .locator(".shelf-list")
          .first()
          .evaluate((element) => {
            element.scrollTop = element.scrollHeight;
          });
      },
      data: { view: stressView() },
      name: "stress-list-end",
      width: NARROWEST,
    },
    {
      // Show more comes before the link it hides; the link is reachable once it is open.
      act: async (page) => {
        await select(page, 725);
      },
      check: async (page) => {
        const words = item(page, 725).locator("[data-row-keys]").first();

        await words.focus();
        await page.keyboard.press("Tab");

        const first = await page.evaluate(
          "document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? ''"
        );

        if (first !== "Show more of the text") {
          return `the first Tab from the open row's words went to “${String(first)}”, not Show more`;
        }

        // As a user meets it: Enter on Show more, then Tab, with the keyboard left where it is.
        await page.keyboard.press("Enter");
        await page.keyboard.press("Tab");

        const next = await page.evaluate(
          "document.activeElement?.textContent ?? ''"
        );

        if (next !== "das Protokoll") {
          return `after Enter on Show more, Tab went to “${String(next)}”, not the link it revealed`;
        }

        // From the link the keyboard goes on: Show less is the next stop, so nothing is skipped and nothing traps it.
        await page.keyboard.press("Tab");

        const after = await page.evaluate(
          "document.activeElement?.getAttribute('aria-label') ?? ''"
        );

        return after === "Show less of the text"
          ? null
          : `from the revealed link, Tab went to “${String(after)}”, not Show less`;
      },
      data: { view: shelfView(LINK_BELOW_DOC) },
      keepPointer: true,
      name: "stress-open-link-below-cut",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 724);
      },
      check: async (page) => {
        const strip = item(page, 724).getByRole("list", {
          name: "Linked windows",
        });

        const shown = await strip
          .getByRole("button", { name: REOPENS })
          .count();

        const more = await strip
          .getByRole("button", {
            name: `${25 - shown} more windows in details`,
          })
          .textContent();

        if (!(shown > 0 && more === `+${25 - shown}`)) {
          return `the open row must show the windows that fit and “+N” for the other ${25 - shown}: ${String(more)}`;
        }

        return await moreGapProblem(strip);
      },
      data: { view: shelfView(MANY_WINDOWS_DOC) },
      name: "stress-open-windows-many",
      width: NARROWEST,
    },
    {
      // One line over each cap: the words show ten lines and the description ten, each with its Show more.
      act: async (page) => {
        await select(page, 726);
      },
      check: async (page) => {
        const caps = z
          .array(
            z.object({ cap: z.number(), shown: z.number(), whole: z.number() })
          )
          .parse(
            await item(page, 726).evaluate((row) =>
              [...row.querySelectorAll<HTMLElement>("[style*='--lines']")].map(
                (words) => {
                  const line =
                    Number(
                      getComputedStyle(words).lineHeight.replace("px", "")
                    ) || 20;

                  return {
                    cap: Number(words.style.getPropertyValue("--lines")),
                    shown: Math.round(
                      words.getBoundingClientRect().height / line
                    ),
                    whole: Math.round(words.scrollHeight / line),
                  };
                }
              )
            )
          );

        if (
          !isDeepStrictEqual(
            caps.map((each) => [each.cap, each.whole]),
            [
              [10, 11],
              [10, 11],
            ]
          )
        ) {
          return `the scene must hold words and a description each one line over its cap of 10: ${JSON.stringify(caps)}`;
        }

        if (caps.some((each) => each.shown !== each.cap)) {
          return `words one line over their cap must be cut to it: ${JSON.stringify(caps)}`;
        }

        const more = await item(page, 726)
          .getByRole("button", { name: /^Show more of the/u })
          .count();

        return more === 2
          ? null
          : `the words and the description must each offer Show more: ${more}`;
      },
      data: { view: shelfView(ONE_OVER_DOC) },
      height: 720,
      name: "stress-open-one-line-over",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 727);
      },
      // A code line wider than the note wraps: reading it must not take a sideways scroll.
      check: async (page) => {
        const code = await item(page, 727).evaluate((row) => {
          const block = row.querySelector("code")?.parentElement;

          return block === null || block === undefined
            ? null
            : {
                height: Math.round(block.getBoundingClientRect().height),
                inner: block.scrollWidth,
                outer: block.clientWidth,
                scrolls: getComputedStyle(block).overflowX !== "visible",
              };
        });

        if (code === null) {
          return "the scene must show a code block";
        }

        if (code.scrolls || code.inner > code.outer + 1) {
          return `a long code line must wrap, not scroll sideways: ${JSON.stringify(code)}`;
        }

        // Three lines of 16 px or more.
        return code.height >= 48
          ? null
          : `the scene's code line must be longer than the note is wide: ${JSON.stringify(code)}`;
      },
      data: { view: shelfView(CODE_DOC) },
      height: 620,
      name: "stress-open-code",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 721);
        await item(page, 721).scrollIntoViewIfNeeded();
      },
      check: openRowCheck(721, true),
      data: { view: shelfView(NINE_DOC) },
      height: 620,
      name: "stress-open-nine-lines",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 710);
      },
      // Its description passes three lines, so its link takes one line.
      check: async (page) => {
        const link = await boxOf(
          item(page, 710)
            .getByRole("button", { name: /^Angebot 2026-114/u })
            .first()
        );

        if (link.bottom - link.top > 24) {
          return `the link must fold to one line beside a long description: ${link.bottom - link.top}px`;
        }

        // At this width the site can't show its domain beside the words: it isn't shown as a few letters.
        const sites = await linkSites(page, 710);

        if (sites.some((site) => site.cut)) {
          return `a folded link shows its site cut short: ${JSON.stringify(sites)}`;
        }

        return sites.some((site) => site.shown)
          ? `the site fits beside its link at 300 wide, so this scene no longer shows it left out: ${JSON.stringify(sites)}`
          : await reachedDetails(710)(page);
      },
      data: { view: stressView() },
      height: 620,
      name: "stress-open-text",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 710);
        await item(page, 710).evaluate((element) => {
          element.scrollIntoView({ block: "end" });
        });
      },
      data: { view: stressView() },
      name: "stress-open-text-end",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 711);
        await item(page, 711).evaluate((element) => {
          element.scrollIntoView({ block: "end" });
        });
      },
      data: { view: stressView() },
      name: "stress-open-image",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 712);
        await item(page, 712).evaluate((element) => {
          element.scrollIntoView({ block: "end" });
        });
      },
      data: { view: stressView() },
      name: "stress-open-file",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 710);
      },
      data: { view: stressView() },
      name: "stress-details-text",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 710);
        await page.locator("[data-details]").evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
      },
      data: { view: stressView() },
      name: "stress-details-text-end",
      width: NARROWEST,
    },
    {
      // A linked window's actions sit over its name's end, shown for the keyboard as for the pointer.
      act: async (page) => {
        await details(page, 710);
        await page
          .getByRole("button", { name: /^More for /u })
          .first()
          .focus();
        await page.waitForTimeout(250);
      },
      check: async (page) => {
        const { label, opacity } = await focusedOpacity(page);

        return opacity > 0.5
          ? null
          : `the keyboard on “${label}” can't see it (opacity ${opacity})`;
      },
      data: { view: stressView() },
      name: "stress-details-window-keys",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 711);
      },
      data: { view: stressView() },
      name: "stress-details-image",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 711);
        await page.locator("[data-details]").evaluate((element) => {
          element.scrollTop = element.scrollHeight;
        });
      },
      data: { view: stressView() },
      name: "stress-details-image-end",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 712);
      },
      data: { view: stressView() },
      name: "stress-details-file",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 711);
      },
      // 30 pins, 20 steps, 10 windows, a long title and caption: each part under its cap, taller than the list, which scrolls; Details is its last line, and the keyboard reaches it.
      check: openCrowdedCheck,
      data: { view: stressView(CROWDED_DOC) },
      height: 620,
      name: "stress-open-crowded",
      width: NARROWEST,
    },
    {
      // Its lower half: the keyboard on Details, the row's last line.
      act: async (page) => {
        await select(page, 711);
        await item(page, 711)
          .getByRole("button", { name: "Show details" })
          .focus();
      },
      check: badgesOnFoot(711),
      data: { view: stressView(CROWDED_DOC) },
      height: 620,
      name: "stress-open-crowded-end",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 711);
      },
      check: openCrowdedCheck,
      data: { view: stressView(CROWDED_DOC) },
      name: "stress-open-crowded-wide",
    },
    {
      act: async (page) => {
        await select(page, 710);
      },
      // The link's words fill this line too, so its site stays out. With shorter words the site shows beside them, whole.
      check: async (page) => {
        const long = await linkSites(page, 710);

        await item(page, 710).evaluate((row) => {
          for (const site of row.querySelectorAll("[data-link-site]")) {
            const words = site.previousElementSibling;

            if (words !== null) {
              words.textContent = "Angebot";
            }
          }
        });

        const short = await linkSites(page, 710);

        if (long.some((site) => site.cut) || short.some((site) => site.cut)) {
          return `a folded link shows its site cut short: ${JSON.stringify({ long, short })}`;
        }

        return short.length > 0 && short.every((site) => site.shown)
          ? await reachedDetails(710)(page)
          : `a folded link with room beside its words must show its site: ${JSON.stringify(short)}`;
      },
      data: { view: stressView() },
      name: "stress-open-text-wide",
    },
    {
      act: async (page) => {
        await details(page, 711);
        await page
          .getByRole("region", { name: /^Pins/u })
          .evaluate((element) => {
            element.scrollIntoView({ block: "start" });
          });
      },
      data: { view: stressView(CROWDED_DOC) },
      name: "stress-details-crowded",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 710);
        await page.getByRole("button", { name: /Change Due$/u }).click();
        await page.getByRole("menu").waitFor();
      },
      data: { view: stressView() },
      name: "stress-due-picker",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await openMenuOn(page, 710);
      },
      data: { view: stressView() },
      name: "stress-item-menu",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await openMenuOn(page, 710);
        await page.getByRole("menuitem", { name: /^Move to/u }).click();
        await page.getByRole("menuitem", { name: SECTION_WORD }).waitFor();
      },
      data: { view: stressView() },
      name: "stress-move-to",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: SECTION_PHRASE, exact: true })
          .click({ button: "right" });
        await page.getByRole("menu").waitFor();
      },
      data: { view: stressView() },
      name: "stress-section-menu",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: "More", exact: true })
          .first()
          .click();
        await page.getByRole("menu").waitFor();
      },
      data: { view: stressView() },
      name: "stress-shelf-menu",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await page
          .getByRole("textbox", { name: "Search the shelf" })
          .fill(`${LONG_WORD} Zwischenablage wiederhergestellt`);
      },
      data: { view: stressView() },
      name: "stress-search-long",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await page.getByRole("button", { exact: true, name: "Filter" }).click();
        await page.getByRole("menuitem", { name: /^Overdue/u }).waitFor();
      },
      data: { view: stressView() },
      name: "stress-search-filter",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await page
          .getByRole("textbox", { name: "Search the shelf" })
          .fill("Zwischenablage due:");
      },
      data: { view: stressView() },
      name: "stress-search-due-typing",
      width: NARROWEST,
    },
    {
      check: async (page) => {
        const open = page.locator("[role=alert], [role=status]");
        const count = await open.count();

        if (count !== 1) {
          return `${count} banners show open; only the most severe should, the others one line`;
        }

        if (
          !((await open.textContent()) ?? "").startsWith("Not saved to disk")
        ) {
          return "a newer banner took the open slot from Not saved to disk";
        }

        return (await page
          .getByRole("button", { name: /^2 more/u })
          .count()) === 1
          ? null
          : "the folded banners don't share one “2 more” line";
      },
      data: { view: stressView(STRESS_DOC, STRESS_STATUS) },
      name: "stress-banners",
      width: NARROWEST,
    },
    {
      // Enter on “2 more” opens the others and keeps the keyboard there: on the most severe one's title, then its Show full message.
      act: async (page) => {
        await page.getByRole("button", { name: /^2 more/u }).focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(100);
      },
      check: async (page) => {
        const open = await page.locator("[role=alert], [role=status]").count();

        const on = await page.evaluate(
          "document.activeElement?.textContent ?? ''"
        );

        if (open !== 3) {
          return `“2 more” opened ${open - 1} banners, not 2`;
        }

        if (on !== "Needs your attention") {
          return `Enter on “2 more” left the keyboard on “${String(on)}”`;
        }

        await page.keyboard.press("Tab");

        const next = await page.evaluate(
          "document.activeElement?.textContent ?? ''"
        );

        return next === "Show full message"
          ? null
          : `the next Tab went to “${String(next)}”, not Show full message`;
      },
      data: { view: stressView(STRESS_DOC, STRESS_STATUS) },
      keepPointer: true,
      name: "stress-banners-more",
      width: NARROWEST,
    },
    {
      // Opened, the banners keep their order, unsaved data first; Show fewer folds them back.
      act: async (page) => {
        await page.getByRole("button", { name: /^2 more/u }).click();
        await page.waitForTimeout(100);
      },
      check: async (page) => {
        const titles = await page
          .locator(
            "[role=alert] > p:first-child, [role=status] > p:first-child"
          )
          .allTextContents();

        if (
          !isDeepStrictEqual(titles, [
            "Not saved to disk",
            "Needs your attention",
            "Double Shift is off",
          ])
        ) {
          return `opened, the banners read ${JSON.stringify(titles)}`;
        }

        await page.getByRole("button", { name: "Show fewer" }).click();

        const open = await page.locator("[role=alert], [role=status]").count();

        const more = await page
          .getByRole("button", { name: /^2 more/u })
          .count();

        return open === 1 && more === 1
          ? null
          : `Show fewer left ${open} banners open and ${more} “2 more” lines`;
      },
      data: { view: stressView(STRESS_DOC, STRESS_STATUS) },
      name: "stress-banners-more-order",
      width: NARROWEST,
    },
    {
      // Show fewer from the keyboard leaves it on “2 more”.
      act: async (page) => {
        await page.getByRole("button", { name: /^2 more/u }).focus();
        await page.keyboard.press("Enter");
        await page.getByRole("button", { name: "Show fewer" }).focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(100);
      },
      check: async (page) => {
        const on = await page.evaluate(
          "document.activeElement?.getAttribute('aria-expanded') ?? document.activeElement?.tagName"
        );

        return on === "false"
          ? null
          : `Show fewer from the keyboard left focus on ${String(on)}`;
      },
      data: { view: stressView(STRESS_DOC, STRESS_STATUS) },
      keepPointer: true,
      name: "stress-banners-fewer-key",
      width: NARROWEST,
    },
    {
      // A banner that cleared and comes back with the same words is news again: the others fold under it.
      act: async (page) => {
        await page.getByRole("button", { name: /^2 more/u }).click();
        await page.evaluate(
          `globalThis.__emit("view", ${JSON.stringify(stressView(STRESS_DOC, { ...STRESS_STATUS, saveError: null }))})`
        );
        await page.waitForTimeout(100);
        await page.evaluate(
          `globalThis.__emit("view", ${JSON.stringify(stressView(STRESS_DOC, STRESS_STATUS))})`
        );
        await page.waitForTimeout(100);
      },
      check: async (page) => {
        const open = await page.locator("[role=alert], [role=status]").count();

        const more = await page
          .getByRole("button", { name: /^2 more/u })
          .count();

        return open === 1 && more === 1
          ? null
          : `a banner back with the same words left ${open} open and ${more} “2 more” lines`;
      },
      data: { view: stressView(STRESS_DOC, STRESS_STATUS) },
      name: "stress-banners-return",
      width: NARROWEST,
    },
    {
      // A banner whose words change shows them fresh, folded to its first lines again.
      act: async (page) => {
        await page.getByRole("button", { name: "Show full message" }).click();
        await page.evaluate(
          `globalThis.__emit("view", ${JSON.stringify(stressView(STRESS_DOC, { ...STRESS_STATUS, saveError: `${STRESS_STATUS.saveError} Der Datenträger ist voll.` }))})`
        );
        await page.waitForTimeout(100);
      },
      check: async (page) => {
        const open = page.getByRole("alert");
        const text = (await open.textContent()) ?? "";

        const more = await open
          .locator("[aria-expanded]")
          .getAttribute("aria-expanded");

        return text.includes("Der Datenträger ist voll.") && more === "false"
          ? null
          : "a banner whose words changed didn't show them fresh";
      },
      data: { view: stressView(STRESS_DOC, STRESS_STATUS) },
      name: "stress-banners-new-text",
      width: NARROWEST,
    },
    {
      // The keyboard reads the whole of the open banner's message.
      act: async (page) => {
        await page.getByRole("button", { name: "Show full message" }).focus();
        await page.keyboard.press("Enter");
        await page.waitForTimeout(200);
      },
      check: async (page) => {
        const alert = page.getByRole("alert");
        const shown = (await alert.textContent()) ?? "";

        const whole = await alert.evaluate((element) => {
          const text =
            element.querySelector("[aria-expanded]")?.previousElementSibling;

          return (
            text instanceof HTMLElement &&
            text.scrollHeight <= text.clientHeight + 1
          );
        });

        return shown.includes(STRESS_STATUS.saveError) && whole
          ? null
          : "Show full message didn't show the whole failed save's message";
      },
      data: { view: stressView(STRESS_DOC, STRESS_STATUS) },
      name: "stress-banners-full",
      width: NARROWEST,
    },
    {
      data: {
        view: {
          ...stressView(STRESS_DOC, {
            ...STATUS,
            saveError: STRESS_STATUS.saveError,
          }),
          notSaved: [
            { id: uuid(710), undo: "discard" },
            { id: uuid(712), undo: "delete" },
          ],
        },
      },
      name: "stress-not-saved",
      width: NARROWEST,
    },
    {
      data: { view: shelfView(EMPTY_DOC) },
      name: "stress-empty",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await composerField(page).click();
        await page.keyboard.type(
          "# Bildschirmaufnahme und Systemaudio – Jahresübersicht"
        );
      },
      data: { view: stressView() },
      keepPointer: true,
      name: "stress-composer-section",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await composerField(page).click();
        await page.keyboard.type(`${LONG_WORD}${LONG_WORD} ${LONG_URL}`);
      },
      data: { view: stressView() },
      keepPointer: true,
      name: "stress-composer-long",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await page.evaluate(
          `globalThis.__emit("notice", ${JSON.stringify({
            message: `Zwischenablage wiederhergestellt, aber ${LONG_WORD} konnte nicht kopiert werden.`,
            tone: "failed",
          })})`
        );
        await page.locator("[data-sonner-toast]").first().waitFor();
        await page.waitForTimeout(500);
      },
      data: { view: stressView() },
      name: "stress-shelf-notice",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await focusRowOf(page, 710);
        await hideAndShow(page);
      },
      check: async (page) => {
        const owner = await focusOwner(page);

        if (!owner.composer) {
          return `opening the shelf again left the keyboard on ${owner.item ?? "nothing"}, not in the note field`;
        }

        return await reachedDetails(710)(page);
      },
      data: { view: stressView() },
      height: 620,
      name: "stress-open-focus",
      width: NARROWEST,
    },
    {
      // Esc hides the shelf from the list; whatever brings it back, it opens on the note field.
      act: async (page) => {
        await focusRowOf(page, 710);
        await page.keyboard.press("Escape");
        await refocus(page);
      },
      check: async (page) => {
        const owner = await focusOwner(page);

        return owner.composer
          ? null
          : `hidden with Esc from an item and shown again, the shelf left the keyboard on ${owner.item ?? "nothing"}, not in the note field`;
      },
      data: { view: stressView() },
      name: "stress-escape-then-open",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await focusRowOf(page, 710);
        await refocus(page);
      },
      check: async (page) => {
        const owner = await focusOwner(page);

        return owner.item === uuid(710)
          ? null
          : `a window closing over the shelf moved the keyboard off the item it was on (${owner.composer ? "to the note field" : (owner.item ?? "nowhere")})`;
      },
      data: { view: stressView() },
      name: "stress-refocus-keeps-row",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 710);
        await hideAndShow(page);
      },
      check: async (page) =>
        (await page.locator("[data-details]").count()) === 1
          ? null
          : "opening the shelf again closed the details that were open",
      data: { view: stressView() },
      name: "stress-open-keeps-details",
      width: NARROWEST,
    },
    {
      // A double-click on a closed item's words opens its details, edits nothing and leaves no word selected, so Copy still copies the item.
      act: async (page) => {
        const start = EditStartSchema.parse(
          await wordsBox(page, uuid(720), "Monday")
        );

        await page.mouse.dblclick(start.x, start.y);
        await page.waitForTimeout(300);
      },
      check: async (page) => await openedDetails(page, uuid(720)),
      data: { view: stressView(EDIT_DOC) },
      keepPointer: true,
      name: "stress-double-click-details",
    },
    {
      act: async (page) => {
        await select(page, 721);
        await page.getByRole("link", { name: "floor plan" }).click();
        await page.waitForTimeout(300);
      },
      check: async (page) => {
        const sent = await calls(page);
        const opened = sent.some((call) => call.call === "openLink");

        const editing = await page
          .getByRole("textbox", { name: "Edit item" })
          .count();

        return opened && editing === 0
          ? null
          : `a click on a link in the open item ${opened ? "opened it" : "didn't open it"} and ${editing === 0 ? "started no edit" : "started an edit"}`;
      },
      data: { view: stressView(EDIT_DOC) },
      name: "stress-edit-link-opens",
    },
    {
      // Return on the open item opens its details; Return there types in its words, the caret at the end.
      act: async (page) => {
        await focusRowOf(page, 721);
        await page.keyboard.press("Enter");
        await page.getByRole("button", { name: "Back to the list" }).waitFor();
        await page.waitForTimeout(150);
        await page.keyboard.press("Enter");
        await page.waitForTimeout(300);
      },
      check: async (page) => {
        const typed = await page
          .locator("[data-details]")
          .getByRole("textbox", { name: "Edit item" })
          .count();

        return typed === 1 && (await caretAtEnd(page))
          ? null
          : "Return on the open item and then in its details didn't type in its words there, the caret at the end";
      },
      data: { view: stressView(EDIT_DOC) },
      name: "stress-return-details-edit",
    },
    {
      act: async (page) => {
        await editInPlace(page, 722);
      },
      check: async (page) => {
        // The field's tint reaches past the text column by the field inset on both sides, as details' fields do: 6 px past the picture under it. Read first: finding the caret's word ends the edit.
        const field = await boxOf(
          item(page, 722).getByRole("textbox", { name: "Edit item" })
        );

        const picture = await boxOf(item(page, 722).locator("img").first());

        if (
          Math.abs(picture.left - field.left - 6) > 0.5 ||
          Math.abs(field.right - picture.right - 6) > 0.5
        ) {
          return `the edit field runs from ${field.left} to ${field.right}, 6 px past the picture under it, which runs from ${picture.left} to ${picture.right}`;
        }

        return await editedInPlace(page, 722);
      },
      data: { view: stressView(EDIT_DOC) },
      keepPointer: true,
      name: "stress-edit-in-place-note",
    },
    {
      // Typing starts in a note that wraps five times, at every width: each line still begins with the word it began with as read.
      act: async (page) => {
        await editInPlace(page, 723);
      },
      check: async (page) => {
        const typed = await wrapSweep(page, true);

        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);

        const read = await wrapSweep(page, false);

        const moved = [...read].filter(
          ([width, lines]) => typed.get(width) !== lines
        );

        const [first] = moved;

        return first === undefined
          ? null
          : `typing in the open note breaks its lines elsewhere at ${moved.length} widths; at ${first[0]} px it reads “${first[1]}” and edits as “${typed.get(first[0])}”`;
      },
      data: { view: stressView(WRAP_DOC) },
      keepPointer: true,
      name: "stress-edit-in-place-wrap",
    },
    {
      // An open file without words, before any click: its long name, dimmed, stands where the words would be.
      act: async (page) => {
        await select(page, 714);
      },
      check: async (page) => await standInProblem(item(page, 714), LONG_FILE),
      data: { view: stressView(WORDLESS_FILE_DOC) },
      name: "stress-open-wordless-name",
    },
    {
      // At the narrowest, a click on the long name starts the words' own editor in details.
      act: async (page) => {
        await select(page, 714);
        await standIn(item(page, 714)).click();
        await page.waitForTimeout(250);
      },
      check: async (page) => {
        const label = await focusedLabel(page);

        return label === "Edit item"
          ? null
          : `a click on the file's name put the keyboard in “${label}”, not in the words' own editor`;
      },
      data: { view: stressView(WORDLESS_FILE_DOC) },
      name: "stress-open-wordless-name-edit",
      width: NARROWEST,
    },
    {
      // The empty section new items go to says so, once; the other empty ones are just their headings.
      check: async (page) => {
        const hints = await page
          .getByText("New notes and captures land here")
          .count();

        return hints === 1
          ? null
          : `${hints} empty sections say new items land there; only the one they go to should`;
      },
      data: { view: stressView({ ...EDIT_DOC, activeSectionId: STRESS_D }) },
      name: "stress-empty-target-section",
    },
    {
      // In details, one click on the words edits them there, the caret where the click was.
      act: async (page) => {
        await details(page, 720);

        const word = page.locator("[data-details]").getByText("Monday", {
          exact: false,
        });

        const box = await word.first().evaluate((element) => {
          const walker = document.createTreeWalker(
            element,
            NodeFilter.SHOW_TEXT
          );

          for (
            let node = walker.nextNode();
            node !== null;
            node = walker.nextNode()
          ) {
            const at = (node.textContent ?? "").indexOf("Monday");

            if (at !== -1) {
              const range = document.createRange();

              range.setStart(node, at);
              range.setEnd(node, at + 6);

              const rect = range.getBoundingClientRect();

              return {
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              };
            }
          }

          return null;
        });

        if (box !== null) {
          await page.mouse.click(box.x, box.y);
        }

        await page.waitForTimeout(300);
      },
      check: async (page) => {
        const editing = await page
          .getByRole("textbox", { name: "Edit item" })
          .count();

        const at = await caretWord(page);

        return editing === 1 && at === "Monday"
          ? null
          : `one click on the words in details ${editing === 1 ? `put the caret in “${at}”` : "started no edit"}, not in “Monday”`;
      },
      data: { view: stressView(EDIT_DOC) },
      keepPointer: true,
      name: "stress-details-click-edits",
    },
    {
      // A picture's words being typed end their edit when the keyboard leaves them, as a note's do.
      act: async (page) => {
        await editInPlace(page, 722);
        await page.getByRole("textbox", { name: /^New note in/u }).focus();
        await page.waitForTimeout(250);
      },
      check: async (page) =>
        (await item(page, 722)
          .getByRole("textbox", { name: "Edit item" })
          .count()) === 0
          ? null
          : "the picture's words stayed in their editor after the keyboard left them",
      data: { view: stressView(EDIT_DOC) },
      name: "stress-edit-note-blur",
    },
    {
      data: {
        view: {
          corner: "bottom-right",
          kind: "notice",
          seq: 1,
          title: `Saved to ${SECTION_PHRASE}`,
          tone: "done",
        },
      },
      name: "stress-notice-done",
      page: "toast",
    },
    {
      data: {
        view: {
          corner: "top-left",
          kind: "notice",
          seq: 1,
          title: `Zwischenablage wiederhergestellt, aber die Bildschirmaufnahme und Systemaudio konnten nicht gespeichert werden, weil ${LONG_WORD} den Datenträger blockiert.`,
          tone: "failed",
        },
      },
      height: 72,
      name: "stress-notice-failed",
      page: "toast",
      width: 360,
    },
    {
      // At rest, with no item to name: Add to Shelf alone, in the card's middle.
      check: async (page) =>
        await cardMiddle(
          page,
          await boxOf(
            page.getByRole("button", { exact: true, name: "Add to Shelf" })
          )
        ),
      data: { view: SCREENSHOT_VIEW },
      name: "stress-screenshot-card",
      page: "screenshot",
    },
    {
      act: async (page) => {
        await page.evaluate(() => {
          const add = document.querySelector(
            "button[aria-label='Add to Shelf']"
          );

          Object.assign(globalThis, {
            __atRest: add?.getBoundingClientRect().left ?? -1,
          });
        });
        await pointAtCard(page, 140, 90);
        await page.waitForTimeout(300);
      },
      check: async (page) => {
        const add = await boxOf(
          page.getByRole("button", { exact: true, name: "Add to Shelf" })
        );

        const copy = await boxOf(
          page.getByRole("button", { exact: true, name: "Copy" })
        );

        const atRest = z
          .number()
          .parse(await page.evaluate("globalThis.__atRest"));

        // Copy shows in a slot kept for it: Add to Shelf stays under the pointer.
        if (Math.abs(add.left - atRest) > 0.5) {
          return `Add to Shelf moved from ${atRest} to ${add.left} when Copy showed`;
        }

        // Add to Shelf leads: Copy beside it, no larger.
        if (
          tall(copy) > tall(add) ||
          Math.abs(middle(add) - middle(copy)) > 0.5
        ) {
          return "Copy isn't beside Add to Shelf, or is larger";
        }

        if (copy.left < add.right) {
          return "Add to Shelf doesn't come first";
        }

        const corner = await boxOf(
          page.getByRole("button", { name: "Save to Downloads" })
        );

        if (copy.right > corner.left - 4) {
          return `Copy reaches the corner button (${copy.right} against ${corner.left})`;
        }

        return await cardMiddle(page, add);
      },
      data: { view: SCREENSHOT_VIEW },
      keepPointer: true,
      name: "stress-screenshot-hover",
      page: "screenshot",
    },
    {
      act: async (page) => {
        await page.keyboard.press("Tab");
        await page
          .getByRole("button", { name: "Saving…" })
          .click({ force: true });
      },
      check: async (page) => {
        const saving = page.getByRole("button", { name: "Saving…" });

        if ((await saving.getAttribute("aria-disabled")) !== "true") {
          return "Saving… can be pressed again";
        }

        const sent = await calls(page);

        if (sent.some((each) => each.call === "addToShelf")) {
          return "a click on Saving… saved again";
        }

        const { label } = await focusedOpacity(page);

        if (label !== "Saving…") {
          return `the keyboard left Saving… for “${label}”`;
        }

        if (
          !(await page.getByRole("img", { name: "New screenshot" }).isVisible())
        ) {
          return "the picture went while it saves";
        }

        // Saving… takes the place of Add to Shelf at its size.
        const savingBox = await boxOf(saving);

        await page.evaluate(
          `globalThis.__emit("view", ${JSON.stringify(SCREENSHOT_VIEW)})`
        );

        const idle = await boxOf(
          page.getByRole("button", { exact: true, name: "Add to Shelf" })
        );

        return isDeepStrictEqual(savingBox, idle)
          ? null
          : `Saving… is not the size of Add to Shelf: ${JSON.stringify({ idle, savingBox })}`;
      },
      data: {
        view: {
          ...SCREENSHOT_VIEW,
          save: { placed: null, state: "saving" },
        },
      },
      keepPointer: true,
      name: "stress-screenshot-saving",
      page: "screenshot",
    },
    {
      // The composer beside the card has the keyboard first; Tab goes on into the card.
      act: async (page) => {
        await tabIntoCard(page);
        await page.waitForTimeout(300);
      },
      check: async (page) => {
        const { label, opacity } = await focusedOpacity(page);

        const held = z
          .array(z.boolean())
          .parse(await page.evaluate("globalThis.__hover"))
          .at(-1);

        if (label !== "Add to Shelf") {
          return `the first Tab into the card put the keyboard on “${label}”, not on Add to Shelf`;
        }

        if (opacity <= 0.5) {
          return `Tab put the keyboard on “${label}”, which can’t be seen (opacity ${opacity})`;
        }

        return held === true
          ? null
          : "the keyboard on an action didn't keep the card on screen, as the pointer does";
      },
      data: { view: SCREENSHOT_VIEW },
      // The pointer stays off the card, so only the keyboard shows its actions.
      keepPointer: true,
      name: "stress-screenshot-focus",
      page: "screenshot",
    },
    {
      check: async (page) => {
        const problem = await failedCardCheck([
          "Retry",
          "Copy",
          "Save to Downloads",
          "Dismiss",
          "Annotate",
          "Keep on Screen",
        ])(page);

        if (problem !== null) {
          return problem;
        }

        const hidden = await reasonInView(page);

        if (hidden !== null) {
          return hidden;
        }

        await page.getByRole("button", { name: "Retry" }).click();

        const sent = await calls(page);

        return sent.some(
          (each) =>
            each.call === "addToShelf" &&
            ShotSaveSchema.safeParse(each.arg).data?.seq === 1
        )
          ? null
          : `Retry sent ${JSON.stringify(sent)}`;
      },
      data: { view: failedCard("shelf") },
      name: "stress-screenshot-add-failed",
      page: "screenshot",
    },
    {
      // The still shows what End reaches: the last sentence, under the longest reason.
      act: async (page) => {
        if (!(await tabToFailure(page))) {
          throw new Error("Tab never reached the failure message");
        }

        await page.keyboard.press("End");
      },
      check: async (page) => await failureEndReached(page, "isn’t saved yet."),
      data: { view: failedCard("shelf") },
      keepPointer: true,
      name: "stress-screenshot-add-failed-focus",
      page: "screenshot",
    },
  ] satisfies readonly StressScene[]
).map(stress);

/** The drawing window at its smallest (src/shared/geometry.ts VIEWER_MIN). */
const DRAWING_MIN = VIEWER_MIN;

const DRAWING_STRESS_SCENES: readonly Scene[] = (
  [
    {
      data: { view: BLANK_DRAWING },
      name: "stress-drawing-blank",
    },
    {
      data: { view: drawingView(MANY_PINS, false) },
      name: "stress-drawing-pins",
    },
    {
      act: async (page) => {
        await page.keyboard.press("p");
        await page.keyboard.press("2");
      },
      data: { view: drawingView(MANY_PINS, true) },
      name: "stress-drawing-pin-selected",
    },
    {
      act: async (page) => {
        await page.getByRole("button", { exact: true, name: "Text" }).click();
        await page
          .locator("canvas")
          .first()
          .click({ position: { x: 120, y: 120 } });
        await page
          .getByRole("textbox", { exact: true, name: "Text" })
          .fill(`${LONG_WORD} ${LONG_STEP}`);
      },
      data: { view: BLANK_DRAWING },
      keepPointer: true,
      name: "stress-drawing-text",
    },
    {
      // A click near the right edge: the field moves left to stay readable, and keeps 12 px from the edge.
      act: async (page) => {
        await page.getByRole("button", { exact: true, name: "Text" }).click();

        const canvas = await boxOf(page.locator("canvas").first());

        await page
          .locator("canvas")
          .first()
          .click({ position: { x: canvas.right - canvas.left - 30, y: 120 } });
        await page
          .getByRole("textbox", { exact: true, name: "Text" })
          .fill(`${LONG_WORD} ${LONG_STEP}`);
      },
      check: async (page) => {
        const field = await boxOf(
          page.getByRole("textbox", { exact: true, name: "Text" })
        );

        const width = await page.evaluate(
          "document.documentElement.clientWidth"
        );

        if (field.right - field.left < 150) {
          return `near the edge the field is ${Math.round(field.right - field.left)} px wide`;
        }

        return field.right > Number(width) - 11
          ? "the field runs into the window's edge"
          : null;
      },
      data: { view: BLANK_DRAWING },
      keepPointer: true,
      name: "stress-drawing-text-edge",
    },
    {
      act: async (page) => {
        await drawStroke(page, 160);
        await page.getByRole("button", { exact: true, name: "Save" }).click();
        await page.getByRole("alert").waitFor();
      },
      data: {
        saveFails: `Die Zeichnung konnte nicht gespeichert werden, weil der Datenträger voll ist: ${LONG_WORD}. Zwischenablage wiederhergestellt.`,
        view: BLANK_DRAWING,
      },
      name: "stress-drawing-save-failed",
    },
    {
      act: async (page) => {
        await drawStroke(page, 160);
        await page.evaluate('globalThis.__emit("openRefused", null)');
      },
      data: { view: drawingView(MANY_PINS, true) },
      name: "stress-drawing-refused",
    },
    {
      act: async (page) => {
        await drawStroke(page, 160);
        await page.evaluate('globalThis.__emit("confirmClose", "earlier")');
        await page.getByRole("alertdialog").waitFor();
      },
      data: { view: drawingView(MANY_PINS, false) },
      name: "stress-drawing-unsaved",
    },
    {
      data: { view: { ...drawingView(MANY_PINS, true), quitting: true } },
      name: "stress-drawing-locked",
    },
    {
      check: toolbarFits,
      data: { view: BLANK_DRAWING },
      name: "stress-drawing-saved-colors",
      storage: SAVED_COLORS,
    },
  ] satisfies readonly StressScene[]
).map((scene) => stress({ ...scene, ...DRAWING_MIN, page: "drawing" }));

// Pill scenes: the notice window's recall state (src/shared/pill.ts), at its sizes in src/main/toast-window.ts,
// and the shelf's from:here filter and chip (src/renderer/shelf/from-here.tsx).

/** The calls named so, with what each was sent. */
const callsTo = async (page: Page, names: readonly string[]) => {
  const sent = await calls(page);

  return sent.filter((each) => names.includes(each.call));
};

const OfferInkSchema = z.object({
  fill: z.string(),
  foreground: z.string(),
  ink: z.string(),
  muted: z.string(),
  pill: z.string(),
});

/** A pill's end control's colours: its own words and fill, the pill's fill, and the theme's muted and foreground ink. */
const inkOf = async (action: Locator) =>
  OfferInkSchema.parse(
    await action.evaluate((element) => {
      const probe = (css: string): string => {
        const span = document.createElement("span");

        span.style.color = css;
        element.append(span);
        const { color } = getComputedStyle(span);
        span.remove();

        return color;
      };

      return {
        fill: getComputedStyle(element).backgroundColor,
        foreground: probe("var(--foreground)"),
        ink: getComputedStyle(element).color,
        muted: probe("var(--muted-foreground)"),
        pill: getComputedStyle(element.parentElement ?? element)
          .backgroundColor,
      };
    })
  );

const CLEAR = "rgba(0, 0, 0, 0)";

/** The thin rules between two boxes of a pill: where each sits. */
const rulesBetween = async (
  pill: Locator,
  left: number,
  right: number
): Promise<readonly z.infer<typeof BoxSchema>[]> =>
  z.array(BoxSchema).parse(
    await pill.evaluate(
      (element, gap) =>
        [...element.querySelectorAll("*")].flatMap((child) => {
          const {
            bottom,
            left: from,
            right: to,
            top,
          } = child.getBoundingClientRect();

          return to - from > 0 &&
            to - from <= 1.5 &&
            from >= gap.left - 0.5 &&
            to <= gap.right + 0.5 &&
            getComputedStyle(child).backgroundColor !== "rgba(0, 0, 0, 0)"
            ? [{ bottom, left: from, right: to, top }]
            : [];
        }),
      { left, right }
    )
  );

/**
 * The recall pill's × as the owner chose it (release/r10/review/pill-divider-zoom.png, row B):
 * plain muted ink, no chip behind it, set off from the pill's words by a
 * short rule; pointing at it turns it the foreground ink and leaves the
 * pill's fill alone. What looks otherwise, or null.
 */
const plainOffer = async (
  page: Page,
  words: Locator,
  action: Locator
): Promise<string | null> => {
  const pill = action.locator("..");
  const box = await boxOf(pill);
  const said = await boxOf(words);
  const offer = await boxOf(action);
  const rules = await rulesBetween(pill, said.right, offer.left);
  const [rule] = rules;

  if (
    rules.length !== 1 ||
    rule === undefined ||
    tall(rule) > tall(box) * 0.6 ||
    Math.abs(middle(rule) - middle(box)) > 1
  ) {
    return `one short rule, centred, must part the words from the offer: ${JSON.stringify({ pill: box, rules })}`;
  }

  const rest = await inkOf(action);

  await action.hover();
  await page.waitForTimeout(200);

  const pointed = await inkOf(action);

  await page.mouse.move(1, 1);

  if (
    rest.fill !== CLEAR ||
    pointed.fill !== CLEAR ||
    pointed.pill !== rest.pill
  ) {
    return `the offer must have no chip, at rest or pointed at: ${JSON.stringify({ pointed, rest })}`;
  }

  return rest.ink === rest.muted && pointed.ink === pointed.foreground
    ? null
    : `the offer must be muted, and foreground when pointed at: ${JSON.stringify({ pointed, rest })}`;
};

const recallView = (count: number, label: string) => ({
  corner: "bottom-right",
  count,
  kind: "recall",
  label,
  seq: 3,
});

/** The recall pill: its words open the shelf, and × beside them dismisses it. */
const recallChecks = async (page: Page): Promise<string | null> => {
  const words = page.getByRole("button", { name: /^\d+ items? from /u });

  const close = page.getByRole("button", {
    name: "Don’t show for this place again",
  });

  const look = await plainOffer(page, words, close);

  if (look !== null) {
    return look;
  }

  await words.click();
  await close.click();

  const sent = await callsTo(page, ["open", "dismiss"]);

  return isDeepStrictEqual(sent, [
    { arg: 3, call: "open" },
    { arg: 3, call: "dismiss" },
  ])
    ? null
    : `a click must open the shelf and × dismiss: ${JSON.stringify(sent)}`;
};

/** The shelf opened beside the pull request item 14 came from; item 16 too when `both`. */
const hereView = (
  filter: boolean,
  label = "GitHub · inset/shelf #482",
  both = false
) => ({
  ...shelfView(),
  here: {
    filter,
    ids: both ? [uuid(14), uuid(16)] : [uuid(14)],
    label,
    seq: 1,
  },
});

const SEARCH_FIELD = "Search the shelf";

/** The search, and the items the list shows. */
const listed = async (page: Page) => {
  const query = await page
    .getByRole("textbox", { name: SEARCH_FIELD })
    .inputValue();

  const ids = await page
    .locator("[data-item-id]")
    .evaluateAll((rows) => rows.map((row) => row.dataset.itemId));

  return { ids, query };
};

/** The search field as it stands: the chip's words in view, the placeholder, and whether anything in it is cut (the chip, or what the field shows of its search or placeholder). */
const fieldAtWidth = async (page: Page) =>
  z
    .object({ cut: z.string(), label: z.string(), placeholder: z.string() })
    .parse(
      await page.evaluate(() => {
        const group = document.querySelector("[data-slot=input-group]");
        const input = group?.querySelector("input");
        const chip = group?.querySelector("button[aria-pressed]");

        if (
          !(group instanceof HTMLElement) ||
          !(input instanceof HTMLInputElement) ||
          !(chip instanceof HTMLElement)
        ) {
          return { cut: "no field", label: "", placeholder: "" };
        }

        const style = getComputedStyle(input);
        const pen = document.createElement("canvas").getContext("2d");

        if (pen !== null) {
          pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        }

        const words = input.value === "" ? input.placeholder : input.value;
        const needs = pen?.measureText(words).width ?? Infinity;

        // From the field's box: Chromium no longer counts an input's padding in its clientWidth.
        const room =
          input.getBoundingClientRect().width -
          Number(style.borderLeftWidth.replace("px", "")) -
          Number(style.borderRightWidth.replace("px", "")) -
          Number(style.paddingLeft.replace("px", "")) -
          Number(style.paddingRight.replace("px", ""));

        const cut = [
          ...(needs > room + 0.5
            ? [`“${words}” needs ${Math.round(needs)} of ${Math.round(room)}`]
            : []),
          ...(chip.scrollWidth > chip.clientWidth ? ["the chip"] : []),
          ...([...group.querySelectorAll("button")].some(
            (button) =>
              button.getClientRects().length > 0 &&
              button.getBoundingClientRect().right >
                group.getBoundingClientRect().right + 0.5
          )
            ? ["a button runs out of the field"]
            : []),
        ];

        return {
          cut: cut.join(", "),
          label: [...chip.querySelectorAll("span")]
            .flatMap((part) =>
              part.getClientRects().length > 0 ? [part.textContent ?? ""] : []
            )
            .join(""),
          placeholder: input.placeholder,
        };
      })
    );

const PILL_SCENES: readonly Scene[] = (
  [
    {
      check: recallChecks,
      data: { view: recallView(3, "GitHub · acme/app #12") },
      name: "pill-recall",
      platforms: ["macos", "windows"],
    },
    {
      data: { view: recallView(1, "Notes · Standup") },
      name: "pill-recall-one",
    },
    {
      data: { view: recallView(128, `Code · ${LONG_WORD}`) },
      name: "pill-recall-many",
    },
    {
      act: async (page) => {
        await page
          .getByRole("button", { name: /^12 items from Safari/u })
          .hover();
      },
      check: async (page) => {
        const named = await page
          .getByRole("button", { name: /^12 items from Safari/u })
          .getAttribute("title");

        return named?.startsWith(
          `12 items from Safari · ${LONG_TITLE.slice(0, 20)}`
        ) === true && named.length <= 300
          ? null
          : `the recall pill must name its place: ${String(named)}`;
      },
      data: { view: recallView(12, `Safari · ${LONG_TITLE}`) },
      keepPointer: true,
      name: "pill-recall-long-place",
    },
    {
      check: async (page) => {
        const shown = await listed(page);
        const sections = await page.getByText("Inbox", { exact: true }).count();

        return shown.query === "from:here" &&
          isDeepStrictEqual(shown.ids, [uuid(14)]) &&
          sections === 0
          ? null
          : `opened from the recall pill, the list must show only the item from here, without empty sections: ${JSON.stringify({ ...shown, sections })}`;
      },
      data: { view: hereView(true) },
      name: "shelf-from-here",
      page: "shelf",
    },
    {
      // On, at the shelf's narrowest: the chip keeps its words, tinted, and the field its room.
      data: { view: hereView(true, `Safari · ${LONG_TITLE}`) },
      layoutCheck: true,
      name: "shelf-from-here-narrow",
      page: "shelf",
      width: NARROWEST,
    },
    {
      check: async (page) => {
        const before = await listed(page);

        await page
          .getByRole("button", { name: "Show the 2 items from here" })
          .click();

        const after = await listed(page);

        if (
          before.ids.length <= 2 ||
          after.query !== "from:here" ||
          !isDeepStrictEqual(after.ids, [uuid(14), uuid(16)])
        ) {
          return `the chip must filter the whole list to the items from here: ${JSON.stringify({ after, before })}`;
        }

        // The chip keeps the keyboard: Return on it takes the filter off again.
        await page.keyboard.press("Enter");

        const off = await listed(page);

        return off.query === ""
          ? null
          : `Return right after the click must take the filter off: ${JSON.stringify(off)}`;
      },
      data: { view: hereView(false, undefined, true) },
      name: "shelf-from-here-chip",
      page: "shelf",
    },
    {
      // With only from:here searched, the pressed chip's × clears the search; Clear Search would be a second ×.
      act: async (page) => {
        await page
          .getByRole("button", { name: "Show the item from here" })
          .click();
      },
      check: async (page) => {
        const shown = await listed(page);

        const chip = await page
          .getByRole("button", { name: "Show the item from here" })
          .count();

        return shown.query === "" && shown.ids.length > 1 && chip === 1
          ? null
          : `clearing the search must bring every item back, and the chip: ${JSON.stringify({ ...shown, chip })}`;
      },
      data: { view: hereView(true) },
      name: "shelf-from-here-cleared",
      page: "shelf",
    },
    {
      check: async (page) => {
        const placeholder = await page
          .getByRole("textbox", { name: SEARCH_FIELD })
          .getAttribute("placeholder");

        const short = await page
          .getByText("Here · 2", { exact: true })
          .isVisible();

        const long = await page
          .getByText("2 from here", { exact: true })
          .isVisible();

        return placeholder === "Search" && short && !long
          ? null
          : `at 300 the chip reads “Here · 2” and the field “Search”: ${JSON.stringify({ long, placeholder, short })}`;
      },
      data: { view: hereView(false, `Safari · ${LONG_TITLE}`, true) },
      name: "shelf-from-here-chip-narrow",
      page: "shelf",
      width: NARROWEST,
    },
    {
      // The chip's words, the placeholder and Clear Search follow the field's own width. Swept from the narrowest shelf to a wide one, with the filter off and on, nothing in the field is cut, and the decided looks hold at 300, 340 and 440: on, the chip has no words, since the field says from:here.
      check: async (page) => {
        const sweep = async (on: boolean) => {
          const seen: {
            readonly cut: string;
            readonly label: string;
            readonly placeholder: string;
            readonly width: number;
          }[] = [];

          for (let width = NARROWEST; width <= 440; width += 10) {
            // oxlint-disable-next-line no-await-in-loop -- one width after another.
            await page.setViewportSize({ height: 600, width });
            // oxlint-disable-next-line no-await-in-loop -- the field is measured once it has settled at this width.
            await page.waitForTimeout(60);

            seen.push({
              // oxlint-disable-next-line no-await-in-loop -- read at this width.
              ...(await fieldAtWidth(page)),
              width,
            });
          }

          return seen.map((each) => ({ ...each, on }));
        };

        const off = await sweep(false);

        await page
          .getByRole("button", { name: "Show the 2 items from here" })
          .click();

        const on = await sweep(true);
        const cut = [...off, ...on].filter((each) => each.cut !== "");

        if (cut.length > 0) {
          return `the search field cuts its words at ${JSON.stringify(cut)}`;
        }

        const at = (list: typeof off, width: number) => {
          const found = list.find((each) => each.width === width);

          return found === undefined
            ? ""
            : `${found.label} | ${found.placeholder}`;
        };

        const looks = {
          off300: at(off, 300),
          off340: at(off, 340),
          off440: at(off, 440),
          on300: at(on, 300),
          on340: at(on, 340),
          on440: at(on, 440),
        };

        return isDeepStrictEqual(looks, {
          off300: "Here · 2 | Search",
          off340: "2 from here | Search",
          off440: "2 from here | Search or due:today",
          on300: " | Search",
          on340: " | Search",
          on440: " | Search or due:today",
        })
          ? null
          : `the field's words at 300, 340 and 440 changed: ${JSON.stringify(looks)}`;
      },
      data: { view: hereView(false, undefined, true) },
      name: "shelf-from-here-widths",
      page: "shelf",
    },
    {
      // With the filter on the chip stays, pressed; Return on it takes the filter off again, which is what the picture shows.
      act: async (page) => {
        const chip = page.getByRole("button", {
          name: "Show the item from here",
        });

        const pressed = await chip.getAttribute("aria-pressed");

        await page.evaluate(
          `globalThis.__pressedBefore = ${JSON.stringify(pressed)}`
        );
        await chip.focus();
        await page.keyboard.press("Enter");
      },
      check: async (page) => {
        if ((await page.evaluate("globalThis.__pressedBefore")) !== "true") {
          return "with from:here on, the chip must stay, pressed";
        }

        const shown = await listed(page);

        const pressed = await page
          .getByRole("button", { name: "Show the item from here" })
          .getAttribute("aria-pressed");

        return shown.query === "" && shown.ids.length > 1 && pressed === "false"
          ? null
          : `Return on the pressed chip must take the filter off and leave the chip, not pressed: ${JSON.stringify({ ...shown, pressed })}`;
      },
      data: { view: hereView(true) },
      keepPointer: true,
      name: "shelf-from-here-chip-off",
      page: "shelf",
    },
    {
      // The filter menu offers the items from here beside the due filters.
      act: async (page) => {
        await page.getByRole("button", { exact: true, name: "Filter" }).click();
      },
      check: async (page) => {
        await page.getByRole("menuitem", { name: /From this window/u }).click();

        const shown = await listed(page);

        return shown.query === "from:here" &&
          isDeepStrictEqual(shown.ids, [uuid(14), uuid(16)])
          ? null
          : `From this window must filter to the items from here: ${JSON.stringify(shown)}`;
      },
      data: { view: hereView(false, undefined, true) },
      name: "shelf-from-here-menu",
      page: "shelf",
    },
    {
      act: async (page) => {
        await page
          .getByRole("textbox", { name: SEARCH_FIELD })
          .fill(`from:here ${LONG_WORD}`);
      },
      data: { view: hereView(false, `Safari · ${LONG_TITLE}`, true) },
      name: "shelf-from-here-no-matches-narrow",
      page: "shelf",
      width: NARROWEST,
    },
    {
      // Filtered to the items from here, the composer names the window a note typed now goes with; × and its name are a Tab away.
      check: async (page) => {
        const field = page.getByRole("textbox", { name: /^New note in/u });

        await field.click();
        await page.keyboard.press("Tab");

        const onRemove = await page.evaluate(() =>
          document.activeElement?.getAttribute("aria-label")
        );

        await field.click();
        await page.keyboard.type("Ask about the flaky test");
        await page.keyboard.press("Enter");

        const ops = await applied(page);
        const sent = ops.filter((op) => op.type === "compose");

        if (onRemove !== "Type notes without GitHub · inset/shelf #482") {
          return `Tab from the note field must reach the chip's ×, named for its window: ${String(onRemove)}`;
        }

        return isDeepStrictEqual(sent, [
          { here: 1, text: "Ask about the flaky test", type: "compose" },
        ])
          ? null
          : `Return under the chip must send the note with its opening: ${JSON.stringify(sent)}`;
      },
      data: { view: hereView(true) },
      name: "shelf-from-here-note",
      page: "shelf",
    },
    {
      // × from the keyboard takes the chip off: the note is plain, and the field keeps the keyboard. Leaving the filter and coming back brings the chip back.
      act: async (page) => {
        await page.getByRole("textbox", { name: /^New note in/u }).click();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
      },
      check: async (page) => {
        const chip = page.getByRole("button", {
          name: "Type notes without GitHub · inset/shelf #482",
        });

        const gone = (await chip.count()) === 0;

        const inField = await page.evaluate(
          () =>
            document.activeElement
              ?.getAttribute("aria-label")
              ?.startsWith("New note in") === true
        );

        await page.keyboard.type("Ask about the flaky test");
        await page.keyboard.press("Enter");

        const ops = await applied(page);
        const sent = ops.filter((op) => op.type === "compose");

        // With only from:here searched, the pressed chip's × is the field's one way to clear it.
        await page
          .getByRole("button", { name: "Show the item from here" })
          .click();
        await page
          .getByRole("button", { name: "Show the item from here" })
          .click();

        const back = await chip.count();

        return gone &&
          inField &&
          back === 1 &&
          isDeepStrictEqual(sent, [
            { text: "Ask about the flaky test", type: "compose" },
          ])
          ? null
          : `× must take the chip off and leave the field the keyboard, the note go plain, and the filter put back bring the chip back: ${JSON.stringify({ back, gone, inField, sent })}`;
      },
      data: { view: hereView(true) },
      name: "shelf-from-here-note-off",
      page: "shelf",
    },
    {
      // The last item from here archived with the filter still on: the list is empty, and the composer still names the window, so the next note goes with it and shows.
      check: async (page) => {
        const chip = await page
          .getByRole("button", {
            name: "Type notes without GitHub · inset/shelf #482",
          })
          .count();

        const empty = await page
          .getByText("No open items came from the window in front")
          .count();

        await page.getByRole("textbox", { name: /^New note in/u }).click();
        await page.keyboard.type("Ask about the flaky test");
        await page.keyboard.press("Enter");

        const ops = await applied(page);
        const sent = ops.filter((op) => op.type === "compose");

        return chip === 1 &&
          empty === 1 &&
          isDeepStrictEqual(sent, [
            { here: 1, text: "Ask about the flaky test", type: "compose" },
          ])
          ? null
          : `with no item left from here and the filter on, the composer must keep the window's chip and send the note with its opening: ${JSON.stringify({ chip, empty, sent })}`;
      },
      data: {
        view: { ...hereView(true), here: { ...hereView(true).here, ids: [] } },
      },
      name: "shelf-from-here-note-none",
      page: "shelf",
    },
    {
      // A long German window name at the shelf's narrowest: cut with a tooltip that holds it, × still in view.
      check: async (page) => {
        const remove = page.getByRole("button", {
          name: `Type notes without Safari · ${LONG_TITLE}`,
        });

        const tooltip = await page
          .getByText(`Safari · ${LONG_TITLE}`, { exact: true })
          .getAttribute("title");

        return (await remove.isVisible()) &&
          tooltip?.includes(LONG_TITLE) === true
          ? null
          : `the chip must keep its × in view and the whole name in its tooltip: ${String(tooltip)}`;
      },
      data: { view: hereView(true, `Safari · ${LONG_TITLE}`) },
      name: "shelf-from-here-note-narrow",
      page: "shelf",
      width: NARROWEST,
    },
    {
      // A section picked with "#" under the chip: both chips at once, at the shelf's narrowest.
      act: async (page) => {
        await page.getByRole("textbox", { name: /^New note in/u }).click();
        await page.keyboard.type("#Quartalsübersicht");
        await page
          .getByRole("button", { name: /^Create section ‘Quartalsübersicht/u })
          .click();
      },
      check: async (page) => {
        const here = await page
          .getByRole("button", { name: /^Type notes without Safari/u })
          .isVisible();

        const section = await page
          .getByRole("button", { name: /^Remove section Quartalsübersicht/u })
          .isVisible();

        return here && section
          ? null
          : `a section picked with # under the chip must show both chips: ${JSON.stringify({ here, section })}`;
      },
      data: { view: hereView(true, `Safari · ${LONG_TITLE}`) },
      name: "shelf-from-here-note-section-narrow",
      page: "shelf",
      width: NARROWEST,
    },
  ] satisfies readonly StressScene[]
).map((scene) => stress({ page: "toast", ...scene }));

// Attachments on an item (release/ux-rounds/plans/attachments.md, section 6)

/** An attached picture: one of the sample windows, or a file that isn't in the data folder. */
const attachedImage = (n: number, name: string, file?: string) => {
  const win = SAMPLE_WINDOWS[n % SAMPLE_WINDOWS.length] ?? SAMPLE_WINDOWS[0];

  return {
    addedAt: ago(5),
    id: uuid(900 + n),
    image: {
      file: file ?? png(win.n),
      heightPx: 720,
      pixelsPerDip: 1,
      widthPx: 1152,
    },
    kind: "image",
    name,
    pins: [],
  };
};

const attachedFile = (n: number, name: string, bytes = 48_000) => ({
  addedAt: ago(5),
  file: { bytes, name, stored: `${uuid(900 + n)}.bin` },
  id: uuid(900 + n),
  kind: "file",
});

/** Twelve, the most an item holds: eight pictures and four files. */
const TWELVE = [
  ...Array.from({ length: 8 }, (_, index) =>
    attachedImage(index, `Screenshot ${index + 1}`)
  ),
  attachedFile(8, "quote-2026-114.pdf", 2_480_000),
  attachedFile(9, "floor-plan-level-3.dwg"),
  attachedFile(10, "budget.xlsx", 96_000),
  attachedFile(11, "notes"),
];

const LONG_NAME =
  `${"Angebot-Bueromoebel-Lieferung-und-Montage-dritter-Stock-".repeat(4)}Endfassung.pdf`.slice(
    -255
  );

/** File names at the edges: 255 characters, one word without spaces, a long extension. */
const LONG_NAMES = [
  attachedFile(20, LONG_NAME),
  attachedFile(21, `${LONG_WORD}${LONG_WORD}.txt`),
  attachedFile(22, "export.backup-before-the-move-2026"),
  attachedImage(23, LONG_TITLE),
];

const ATTACH_TEXT = {
  ...base(901, 45),
  attachments: TWELVE,
  html: null,
  links: [],
  text: "Movers' damage report: photos of every scratch, and the forms they sent",
  via: "typed",
};

/** A full image from an older shelf: its own picture first, then the twelve it held. */
const ATTACH_IMAGE = {
  ...base(902, 44),
  ...cameWith("The sign-in screen with the problems marked"),
  attachments: [
    heldPicture({
      display: LOGIN_DISPLAY,
      image: LOGIN,
      n: 912,
      pins: LOGIN_PINS,
    }),
    ...TWELVE,
  ],
  via: "screenshot",
};

const ATTACH_EVERYTHING = {
  ...FULL,
  attachments: TWELVE,
  due: isoDay(-400),
  id: uuid(903),
};

const ATTACH_LONG = {
  ...base(904, 40),
  attachments: LONG_NAMES,
  html: null,
  links: [],
  text: "The files Rieder sent with the quote",
  via: "typed",
};

/** The picture deleted by hand comes second, so it stays a tile while the open row shows the first one large. */
const ATTACH_MISSING = {
  ...base(905, 35),
  attachments: [
    attachedImage(31, "Still there"),
    attachedImage(30, "Deleted by hand", `${uuid(999)}.png`),
  ],
  html: null,
  links: [],
  text: "A picture whose file was deleted outside the app",
  via: "typed",
};

const ATTACH_TWO = {
  ...base(906, 30),
  attachments: [attachedImage(40, "Before"), attachedFile(41, "after.pdf")],
  html: null,
  links: [],
  text: "Chair arm, before and after the repair",
  via: "typed",
};

/** Two pictures and a file: the second picture and the file stay tiles while the open row shows the first picture large. */
const ATTACH_PAIR = {
  ...base(908, 30),
  attachments: [
    attachedImage(42, "Before"),
    attachedImage(43, "After"),
    attachedFile(44, "after.pdf"),
  ],
  html: null,
  links: [],
  text: "Chair arm, before and after the repair",
  via: "typed",
};

/** A screenshot attached with its pins, one labelled at length, and a file beside it. */
const ATTACH_PINNED = {
  ...base(907, 25),
  attachments: [
    {
      ...attachedImage(50, `Checkout ${LONG_WORD}`),
      pins: [
        { label: "Total is CHF 260 over the cap", x: 300, y: 200 },
        { label: `${LONG_WORD} ${LONG_WORD}`, x: 700, y: 420 },
        { x: 900, y: 600 },
      ],
    },
    attachedFile(51, "receipt.pdf"),
  ],
  html: null,
  links: [],
  text: "The checkout total doesn't match the quote",
  via: "typed",
};

const attachDoc = (items: readonly object[]) => ({
  ...DOC,
  items: [...items, ...ITEMS.filter((entry) => entry.id === uuid(12))],
});

const attachView = (items: readonly object[]) => ({
  ...shelfView(),
  doc: attachDoc(items),
});

const ROW_ATTACH_VIEW = attachView([
  ATTACH_PINNED,
  ATTACH_TEXT,
  ATTACH_TWO,
  ATTACH_MISSING,
  ATTACH_LONG,
]);

/** The row's tiles and +N: how many, on one line, inside the card. */
const stripProblem = async (
  page: Page,
  n: number,
  tiles: number,
  more: string | null
): Promise<string | null> => {
  const strip = z
    .object({
      inside: z.boolean(),
      lines: z.number(),
      more: z.string().nullable(),
      tiles: z.number(),
    })
    .parse(
      await item(page, n).evaluate((row) => {
        const entries = [
          ...row.querySelectorAll("[data-attachment-strip] > li"),
        ];

        const card = row.getBoundingClientRect();

        const boxes = entries.map((entry) => entry.getBoundingClientRect());

        return {
          inside: entries.every(
            (entry) => entry.getBoundingClientRect().right <= card.right - 1
          ),
          // One line: every entry overlaps every other vertically.
          lines:
            Math.max(...boxes.map((box) => box.top)) <
            Math.min(...boxes.map((box) => box.bottom))
              ? 1
              : 2,
          more:
            entries
              .find((entry) => entry.textContent?.startsWith("+"))
              ?.textContent?.trim() ?? null,
          tiles: entries.filter(
            (entry) =>
              entry.querySelector("img, svg") !== null &&
              !entry.textContent?.startsWith("+")
          ).length,
        };
      })
    );

  if (strip.tiles !== tiles || strip.more !== more) {
    return `the row shows ${strip.tiles} tiles and ${strip.more ?? "no +N"}, not ${tiles} and ${more ?? "no +N"}`;
  }

  if (strip.lines !== 1 || !strip.inside) {
    return "the row's tiles don't sit on one line inside the card";
  }

  return more === null
    ? null
    : await moreGapProblem(item(page, n).locator("[data-attachment-strip]"));
};

/** A closed row shows one picture at its end, counting the attachments it leaves for the open row, and no tiles. */
const previewProblem = async (
  page: Page,
  n: number,
  more: string
): Promise<string | null> => {
  const [pictures, tiles] = await Promise.all([
    preview(page, n).count(),
    item(page, n).locator("[data-attachment-strip]").count(),
  ]);

  if (pictures !== 1 || tiles !== 0) {
    return `the closed row shows ${pictures} pictures at its end and ${tiles} strips of tiles, not 1 and none`;
  }

  const count = await preview(page, n).textContent();

  return count?.trim() === more
    ? null
    : `the picture counts “${count}”, not “${more}”`;
};

/** The arguments of every call of one kind the page made, in order. */
const sentArgs = async (page: Page, call: string) => {
  const sent = await calls(page);

  return sent.filter((each) => each.call === call).map((each) => each.arg);
};

/** Whether an element's classes hold the ring files over it draw. */
const ringed = async (page: Page, selector: string): Promise<boolean> =>
  z
    .boolean()
    .parse(
      await page.evaluate(
        `document.querySelector(${JSON.stringify(selector)})?.classList.contains("ring-pin") === true`
      )
    );

/** How the shelf window looks while files are over it: ringed for the shelf, tinted too as one item's drop target, or refusing them. */
const panelLook = async (page: Page) =>
  z.object({ item: z.boolean(), pin: z.boolean(), refused: z.boolean() }).parse(
    await page.evaluate(() => {
      const panel = document.querySelector(".shelf-panel");

      return {
        item: panel?.classList.contains("bg-pin/10") === true,
        pin: panel?.classList.contains("ring-pin") === true,
        refused: panel?.classList.contains("ring-destructive/50") === true,
      };
    })
  );

/** Files dragged from outside over an element, as the system's drag would bring them. */
const dragFilesOver = async (page: Page, selector: string) =>
  z.string().parse(
    await page.evaluate((target) => {
      const element = document.querySelector(target);
      const files = new DataTransfer();

      files.items.add(
        new File(["%PDF"], "offer.pdf", { type: "application/pdf" })
      );

      const over = new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer: files,
      });

      element?.dispatchEvent(over);

      return files.dropEffect;
    }, selector)
  );

/** Drops a PDF on an element as Finder does: dragover, then drop, with the file in a DataTransfer. */
const dropFilesOn = async (page: Page, selector: string): Promise<void> => {
  await page.evaluate((target) => {
    const element = document.querySelector(target);
    const files = new DataTransfer();

    files.items.add(
      new File(["%PDF"], "offer.pdf", { type: "application/pdf" })
    );

    for (const type of ["dragenter", "dragover", "drop"]) {
      element?.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: files,
        })
      );
    }
  }, selector);
};

/** Drops a PDF in the middle of an element with its name as text, as Finder or File Explorer can bring a file: a field that takes text sees words it could type. */
const dropNamedFileOn = async (page: Page, selector: string): Promise<void> => {
  await page.evaluate((target) => {
    const element = document.querySelector(target);
    const box = element?.getBoundingClientRect();
    const files = new DataTransfer();

    files.items.add(
      new File(["%PDF"], "offer.pdf", { type: "application/pdf" })
    );
    files.setData("text/plain", "offer.pdf");

    for (const type of ["dragenter", "dragover", "drop"]) {
      element?.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: (box?.left ?? 0) + (box?.width ?? 0) / 2,
          clientY: (box?.top ?? 0) + (box?.height ?? 0) / 2,
          dataTransfer: files,
        })
      );
    }
  }, selector);
};

/** Details' Add menu, opened once the last one has gone, and one of its entries chosen. */
const chooseInAdd = async (page: Page, name: RegExp): Promise<void> => {
  await page.getByRole("menu").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Add to item" }).click();
  await page.getByRole("menuitem", { name }).click();
};

/** A picture pasted with ⌘V while the keyboard is in an element, as the system's paste would bring it. */
const pasteImageInto = async (page: Page, selector: string): Promise<void> => {
  await page.evaluate((target) => {
    const clipboard = new DataTransfer();

    clipboard.items.add(new File(["png"], "Pasted.png", { type: "image/png" }));
    (document.querySelector(target) ?? document.body).dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: clipboard,
      })
    );
  }, selector);
};

/** The card names an item by its first 40 characters, as main cuts them (src/main/index.ts). */
const CARD_LABEL = `${LONG_TITLE.slice(0, 39).trimEnd()}…`;

/** What the failure message ends with while the shelf holds the screenshot: the shelf action that brings the other add back and, on an item, where to annotate it (the keyboard never reaches the dimmed button's hover). */
const ELSEWHERE = {
  item: "The screenshot is in its item’s details, not saved yet. Annotate it there, or remove it to add it elsewhere.",
  shelf: "Delete it on the shelf to add it elsewhere.",
} as const;

/** Where the screenshot on its item is acted on: the card's two lines must hold it after any of main's ordinary reasons. */
const CARD_PLACE = "details";

/** A sentence's last three words: what the keyboard must reach under the longest reason. */
const lastWords = (sentence: string): string =>
  sentence.split(" ").slice(-3).join(" ");

/** What the dimmed Annotate says on hover while Retry is the only add. */
const ANNOTATE_OFF = "Annotate it in its item’s details";

/** How many lines the failure message takes as it shows now, and how many its words run to. */
const failureLines = async (
  page: Page
): Promise<{ readonly shown: number; readonly whole: number }> =>
  z.object({ shown: z.number(), whole: z.number() }).parse(
    await page.evaluate(() => {
      const alert = document.querySelector("[role=alert]");

      if (alert === null) {
        return { shown: 0, whole: 0 };
      }

      const line = Number(getComputedStyle(alert).lineHeight.replace("px", ""));

      return {
        shown: Math.round(alert.clientHeight / line),
        whole: Math.round(alert.scrollHeight / line),
      };
    })
  );

/**
 * What the card whose only add is Retry adding to “…” tells the user: the
 * reason, then where the screenshot is and what to do there. Its hover on the
 * dimmed Annotate says where to annotate; the keyboard never reaches a button
 * that is off, so the message says it too, and the keyboard reads it to its end.
 */
const retryOnlySays = async (
  page: Page,
  message: string
): Promise<string | null> => {
  const said = (await page.getByRole("alert").textContent()) ?? "";

  if (!said.startsWith(message) || !said.endsWith(ELSEWHERE.item)) {
    return `the failure message must start with the reason and end with “${ELSEWHERE.item}”: “${said}”`;
  }

  // After one of main's ordinary reasons the two lines name the place to act. The longest reason fills them by itself: the keyboard reads on, below.
  const placeCut =
    message === CARD_FAILURE
      ? await reasonInView(page)
      : await restingLinesShow(page, CARD_PLACE);

  if (placeCut !== null) {
    return placeCut;
  }

  await page.getByRole("button", { name: "Annotate" }).hover({ force: true });

  const tip = await page
    .getByRole("tooltip")
    .first()
    .textContent({ timeout: 2000 })
    .catch(() => null);

  if (tip !== ANNOTATE_OFF) {
    return `the dimmed Annotate must say “${ANNOTATE_OFF}” on hover: ${String(tip)}`;
  }

  // In steps: the tip closes on the moves after the pointer left the button.
  await page.mouse.move(0, 0, { steps: 4 });
  await page.getByRole("tooltip").first().waitFor({ state: "hidden" });

  if (!(await tabToFailure(page))) {
    return "Tab never reached the failure message";
  }

  return await failureEndReached(page, lastWords(ELSEWHERE.item));
};

/** The failed card once Retry adding to “…” is the only add left (`placed`, src/shared/contracts.ts): one pill, in Add to Shelf's place, and the item named under it. */
const retryOnly = (
  name: string,
  message: string,
  label: string
): StressScene => ({
  check: async (page) => {
    const retry = `Retry adding to “${label}”`;

    const problem = await failedCardCheck([
      retry,
      "Copy",
      "Save to Downloads",
      "Dismiss",
      "Keep on Screen",
    ])(page);

    if (problem !== null) {
      return problem;
    }

    const pill = page.getByRole("button", { exact: true, name: retry });

    // No empty slot above it: Retry is where Add to Shelf was, and no other add is on the card.
    if (
      (await page.getByRole("button", { name: /Add to/u }).count()) !== 0 ||
      (await page.getByRole("button", { name: /Retry/u }).count()) !== 1
    ) {
      return "Retry adding to “…” must be the card's only add";
    }

    const off = await cardMiddle(page, await boxOf(pill));

    if (off !== null) {
      return off;
    }

    // The name under it shows whole or cut, inside the card.
    const closing = await boxOf(page.getByText("”", { exact: true }));
    const card = await boxOf(shotCard(page));

    if (closing.right > card.right - 48 || closing.left < card.left + 48) {
      return "the item's name under Retry reaches a corner button";
    }

    // Annotate would add it to the shelf: it stays in its corner, off.
    const annotate = page.getByRole("button", { name: "Annotate" });

    const unsaid = await retryOnlySays(page, message);

    if (unsaid !== null) {
      return unsaid;
    }

    const before = await callCount(page);

    await annotate.click({ force: true });

    if ((await annotate.isEnabled()) || (await callCount(page)) > before) {
      return "Annotate can still be pressed while Retry is the only add";
    }

    const pillBox = await boxOf(pill);

    await pill.click();

    const sent = await calls(page, before);

    if (
      !sent.some(
        (each) =>
          each.call === "addToItem" &&
          isDeepStrictEqual(each.arg, { id: uuid(12), seq: 1 })
      )
    ) {
      return `Retry sent ${JSON.stringify(sent)}`;
    }

    // While that Retry saves, the pill reads Saving… and Add to Shelf doesn't come back.
    await page.evaluate(
      `globalThis.__emit("view", ${JSON.stringify({
        ...SCREENSHOT_VIEW,
        save: {
          placed: { id: uuid(12), label, to: "item" },
          state: "saving",
        },
      })})`
    );

    const saving = page.getByRole("button", { name: "Saving…" });

    await saving.waitFor();

    if ((await page.getByRole("button", { name: /Add to/u }).count()) > 0) {
      return "Add to Shelf came back while the only Retry saves";
    }

    // The reason under the picture went, so the pill is lower; it is no wider and no further left or right.
    const savingBox = await boxOf(saving);

    return savingBox.left === pillBox.left && savingBox.right === pillBox.right
      ? null
      : `the pill changed size when it read Saving…: ${JSON.stringify({ pillBox, savingBox })}`;
  },
  data: {
    view: placedCard({ id: uuid(12), label, to: "item" }, message),
  },
  name,
  page: "screenshot",
});

/**
 * The failed card once Add to Shelf left the screenshot a row of its own, not
 * saved: Retry is the only add, and the message says how to add it elsewhere.
 * With `whole`, its two lines hold all of it.
 */
const retryRow = (
  name: string,
  message: string,
  whole: boolean
): StressScene => ({
  check: async (page) => {
    const problem = await failedCardCheck([
      "Retry",
      "Annotate",
      "Copy",
      "Save to Downloads",
      "Dismiss",
      "Keep on Screen",
    ])(page);

    if (problem !== null) {
      return problem;
    }

    if ((await page.getByRole("button", { name: /Add to/u }).count()) !== 0) {
      return "Retry must be the card's only add while its row is on the shelf";
    }

    const said = (await page.getByRole("alert").textContent()) ?? "";

    if (!said.startsWith(message) || !said.endsWith(ELSEWHERE.shelf)) {
      return `the failure message must start with the reason and end with “${ELSEWHERE.shelf}”: “${said}”`;
    }

    const lines = await failureLines(page);

    if (whole && lines.whole > lines.shown) {
      return `at rest the message runs to ${lines.whole} lines and shows ${lines.shown}`;
    }

    return whole ? null : await reasonInView(page);
  },
  data: { view: placedCard({ to: "shelf" }, message) },
  name,
  page: "screenshot",
});

/**
 * The keyboard on the failure message of a card whose only add is Retry: it
 * reads every sentence. With `whole`, the lines the focused message has hold
 * all of it; else End scrolls it to its last words, and the still shows them.
 */
const retryRead = (
  name: string,
  view: ReturnType<typeof placedCard>,
  sentences: readonly string[],
  whole: boolean
): StressScene => ({
  act: async (page) => {
    if (!(await tabToFailure(page))) {
      throw new Error("Tab never reached the failure message");
    }

    if (!whole) {
      await page.keyboard.press("End");
    }
  },
  check: async (page) => {
    const said = (await page.getByRole("alert").textContent()) ?? "";
    const missing = sentences.find((each) => !said.includes(each));

    if (missing !== undefined) {
      return `the failure message doesn't say “${missing}”: “${said}”`;
    }

    const lines = await failureLines(page);

    if (whole && lines.whole > lines.shown) {
      return `with the keyboard on it the message runs to ${lines.whole} lines and shows ${lines.shown}`;
    }

    return await failureEndReached(page, lastWords(sentences.at(-1) ?? ""));
  },
  data: { view },
  keepPointer: true,
  name,
  page: "screenshot",
});

const CARD_ITEM = { id: uuid(12), label: CARD_LABEL };

/** A failed drop whose Retry is the only add: the screenshot is on its item, not saved. */
const CARD_SOLE = placedCard({ ...CARD_ITEM, to: "item" }, "The disk is full.");

/** The same card once the user took the screenshot off its item (Discard changes): Add to Shelf is back, and another drag is the drop's retry. */
const CARD_OFF = failedCard(null, "Saving didn’t finish in time.");

const CARD_RETRY = `Retry adding to “${CARD_LABEL}”`;

/** Main pushes the card anew, as a write's end does (screenshot-saves.ts, retarget). */
const pushCard = async (
  page: Page,
  view: ReturnType<typeof failedCard>
): Promise<void> => {
  await page.evaluate(`globalThis.__emit("view", ${JSON.stringify(view)})`);
  await page.waitForTimeout(100);
};

/** The name of the control the keyboard is on; the tag of what holds it when that has no name. */
const cardFocus = async (page: Page): Promise<string> =>
  String(
    await page.evaluate(
      "document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? ''"
    )
  );

/** The adds the card sent since `from`. */
const cardAddsSent = async (page: Page, from: number): Promise<string> => {
  const sent = await calls(page, from);

  return JSON.stringify(
    sent
      .filter((each) => each.call === "addToItem" || each.call === "addToShelf")
      .map((each) => ({ arg: each.arg, call: each.call }))
  );
};

/** What the page asked to open large since `from`: one of an item's pictures, its own one too. */
const opensSince = async (page: Page, from: number) => {
  const sent = await calls(page, from);

  return sent
    .filter((each) => each.call === "openAttachment")
    .map((each) => ({ arg: each.arg, call: each.call }));
};

let extensionless = false;

/** The app's own modules import without extensions and through the `@shared` alias, as its bundler allows; Node finds them once this has run. */
const importsWithoutExtensions = (): void => {
  if (extensionless) {
    return;
  }

  extensionless = true;
  registerHooks({
    resolve: (specifier, context, next) => {
      if (specifier.startsWith("@shared/")) {
        return next(
          new URL(
            `../src/shared/${specifier.slice("@shared/".length)}.ts`,
            import.meta.url
          ).href,
          context
        );
      }

      try {
        return next(specifier, context);
      } catch (error) {
        if (specifier.startsWith(".")) {
          return next(`${specifier}.ts`, context);
        }

        throw error;
      }
    },
  });
};

/** The open row's own picture, the button that holds it whole. */
const openRowPicture = (page: Page, n: number) =>
  item(page, n).locator("button:has(> img)");

/** The open row's attachment tile for the attachment named so. */
const stripTile = (page: Page, n: number, name: string) =>
  item(page, n)
    .locator("[data-attachment-strip]")
    .getByRole("button", { name: new RegExp(`^${name} · `, "u") });

/** The open row's tiles, with its first picture, which shows large: how many attachments it shows. */
const rowAttachmentsShown = async (page: Page, n: number): Promise<number> => {
  const [tiles, large] = await Promise.all([
    item(page, n).locator("[data-attachment-strip] button[draggable]").count(),
    openRowPicture(page, n).count(),
  ]);

  return tiles + large;
};

/**
 * Presses `target` and moves the mouse a few pixels before letting go over
 * it, as a drag out starts: whether the press became a drag, and what it
 * asked to open large.
 */
const pressAndDrag = async (page: Page, target: Locator) => {
  await target.scrollIntoViewIfNeeded();
  await target.evaluate((element) => {
    element.addEventListener("dragstart", () => {
      element.dataset.draggedOut = "";
    });
  });

  const box = await boxOf(target);
  const x = (box.left + box.right) / 2;
  const y = middle(box);
  const before = await callCount(page);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 10, y + 5, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(100);

  return {
    dragged: (await target.getAttribute("data-dragged-out")) !== null,
    opened: await opensSince(page, before),
  };
};

const ATTACHMENT_SCENES: readonly Scene[] = (
  [
    {
      // One click on the open row's picture opens it large, as in details.
      act: async (page) => {
        await select(page, 902);
      },
      check: async (page) => {
        const picture = openRowPicture(page, 902);
        const label = (await picture.getAttribute("aria-label")) ?? "";
        const title = await picture.getAttribute("title");

        if (
          !label.startsWith("Open: ") ||
          title !== "Click to open, or drag into another app"
        ) {
          return `the open row's picture must say a click opens it: ${JSON.stringify({ label, title })}`;
        }

        const before = await callCount(page);

        await picture.click();
        await page.waitForTimeout(100);

        const opened = await opensSince(page, before);

        return isDeepStrictEqual(opened, [
          {
            arg: {
              // An attachment already holds 902, so the own picture answers to another id.
              attachmentId: uuid(912),
              id: uuid(902),
              pinMode: false,
              row: true,
            },
            call: "openAttachment",
          },
        ])
          ? null
          : `one click on the open row's picture sent ${JSON.stringify(opened)}`;
      },
      data: { view: attachView([ATTACH_IMAGE]) },
      name: "open-row-picture-click",
    },
    {
      // One click on a tile in the open row selects it and opens nothing; a double-click opens it, a picture large and a file in its app.
      act: async (page) => {
        await select(page, 908);
      },
      check: async (page) => {
        const picture = stripTile(page, 908, "After");
        const file = stripTile(page, 908, "after.pdf");
        const pictureTitle = (await picture.getAttribute("title")) ?? "";
        const fileTitle = (await file.getAttribute("title")) ?? "";
        const hint = "\nDouble-click to open, or drag into another app";

        if (!pictureTitle.endsWith(hint) || !fileTitle.endsWith(hint)) {
          return `each tile must say a double-click opens it: ${JSON.stringify({ fileTitle, pictureTitle })}`;
        }

        const before = await callCount(page);

        await picture.click();
        await file.click();
        await page.waitForTimeout(100);

        const clicked = await opensSince(page, before);

        if (clicked.length > 0) {
          return `one click on the open row's picture tile, then its file tile, sent ${JSON.stringify(clicked)}`;
        }

        await picture.dblclick();
        await file.dblclick();
        await page.waitForTimeout(100);

        const opened = await opensSince(page, before);

        return isDeepStrictEqual(opened, [
          {
            arg: { attachmentId: uuid(943), id: uuid(908), pinMode: false },
            call: "openAttachment",
          },
          {
            arg: { attachmentId: uuid(944), id: uuid(908), pinMode: false },
            call: "openAttachment",
          },
        ])
          ? null
          : `a double-click on the open row's picture tile, then its file tile, sent ${JSON.stringify(opened)}`;
      },
      data: { view: attachView([ATTACH_PAIR]) },
      name: "open-row-picture-attachment-click",
    },
    {
      // A press on the open row's picture that becomes a drag out opens nothing.
      act: async (page) => {
        await select(page, 902);
      },
      check: async (page) => {
        const { dragged, opened } = await pressAndDrag(
          page,
          openRowPicture(page, 902)
        );

        return dragged && opened.length === 0
          ? null
          : `a drag from the open row's picture (dragged: ${String(dragged)}) sent ${JSON.stringify(opened)}`;
      },
      data: { view: attachView([ATTACH_IMAGE]) },
      name: "open-row-picture-drag",
    },
    {
      // A press on an attached picture's tile in the open row that becomes a drag out opens nothing.
      act: async (page) => {
        await select(page, 908);
      },
      check: async (page) => {
        const { dragged, opened } = await pressAndDrag(
          page,
          stripTile(page, 908, "After")
        );

        return dragged && opened.length === 0
          ? null
          : `a drag from the open row's picture tile (dragged: ${String(dragged)}) sent ${JSON.stringify(opened)}`;
      },
      data: { view: attachView([ATTACH_PAIR]) },
      name: "open-row-picture-attachment-drag",
    },
    {
      check: async (page) => await previewProblem(page, 901, "+11"),
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-row-12-narrow",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 901);
      },
      // The first picture shows large, so eleven are tiles: three, and 8 more.
      check: async (page) => await stripProblem(page, 901, 3, "+8"),
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-row-12-open-narrow",
      width: NARROWEST,
    },
    {
      check: async (page) => await previewProblem(page, 902, "+12"),
      data: { view: attachView([ATTACH_IMAGE]) },
      name: "attach-row-image-item-narrow",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 902);
        await item(page, 902).evaluate((element) => {
          element.scrollIntoView({ block: "end" });
        });
      },
      check: async (page) => await stripProblem(page, 902, 3, "+9"),
      data: { view: attachView([ATTACH_IMAGE]) },
      name: "attach-row-image-item-open-narrow",
      width: NARROWEST,
    },
    {
      check: async (page) => await previewProblem(page, 903, "+11"),
      data: { view: attachView([ATTACH_EVERYTHING]) },
      name: "attach-row-with-everything-narrow",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        // Open, the row shows its attachments as tiles.
        await select(page, 904);
        await item(page, 904).evaluate((element) => {
          element.scrollIntoView({ block: "end" });
        });
      },
      check: async (page) => {
        const labels = await item(page, 904)
          .locator("[data-attachment-strip] button[draggable]")
          .evaluateAll((buttons) =>
            buttons.map((button) => button.getAttribute("aria-label") ?? "")
          );

        return labels.length === 3 && labels[0]?.startsWith(LONG_NAME)
          ? null
          : `the tiles don't carry their whole names: ${JSON.stringify(labels)}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-long-names",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        // Open, the row shows its attachments as tiles.
        await select(page, 905);
        await item(page, 905).evaluate((element) => {
          element.scrollIntoView({ block: "end" });
        });
      },
      check: async (page) => {
        const shown = await item(page, 905)
          .locator("[data-attachment-strip] [data-missing]")
          .count();

        const broken = await item(page, 905)
          .locator("[data-attachment-strip] img")
          .evaluateAll(
            (images) =>
              images.filter(
                (image) =>
                  image instanceof HTMLImageElement &&
                  image.complete &&
                  image.naturalWidth === 0
              ).length
          );

        return shown === 1 && broken === 0
          ? null
          : `the missing picture shows ${shown} missing tiles and ${broken} broken images`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-missing-picture",
    },
    {
      check: async (page) =>
        (await page.locator("[data-attachment-strip]").count()) === 0
          ? null
          : "a shelf without attachments shows an attachment strip",
      data: { view: shelfView() },
      name: "attach-none-unchanged",
    },
    {
      act: async (page) => {
        await select(page, 906);
        await dragFilesOver(page, `[data-item-id="${uuid(906)}"]`);
      },
      check: async (page) => {
        const lit = await ringed(page, `[data-item-id="${uuid(906)}"]`);
        const panel = await ringed(page, ".shelf-panel");

        if (!lit || panel) {
          return "files over the open row must light the row and not the window";
        }

        await select(page, 901);

        const full = await dragFilesOver(page, `[data-item-id="${uuid(901)}"]`);

        const said = await page
          .getByText(/the most it can/u)
          .waitFor({ timeout: 2000 })
          .then(() => true)
          .catch(() => false);

        return full === "none" && said
          ? null
          : `a full open row must refuse files and say why (${full}, ${String(said)})`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-row-drop-target",
    },
    {
      // Files over a closed row are for the shelf: the window lights, the row doesn't, and a full one refuses nothing.
      act: async (page) => {
        await dragFilesOver(page, `[data-item-id="${uuid(906)}"]`);
      },
      check: async (page) => {
        const lit = await ringed(page, `[data-item-id="${uuid(906)}"]`);
        const panel = await ringed(page, ".shelf-panel");

        await dragFilesOver(page, `[data-item-id="${uuid(901)}"]`);
        await page.waitForTimeout(300);

        const fullLit = await ringed(page, `[data-item-id="${uuid(901)}"]`);
        const refused = await page.getByText(/the most it can/u).count();

        if (lit || fullLit || !panel) {
          return "files over a closed row must light the window, not the row";
        }

        return refused > 0
          ? "a closed full row refused files meant as new items"
          : null;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-row-drop-closed",
    },
    {
      // A real drop: on the open row it attaches (addFilesTo), on a closed row it makes new items (addFiles).
      check: async (page) => {
        await select(page, 906);
        await dropFilesOn(page, `[data-item-id="${uuid(906)}"]`);
        await dropFilesOn(page, `[data-item-id="${uuid(901)}"]`);
        await page.waitForTimeout(100);

        const all = await calls(page);

        const sent = all.filter(
          (each) => each.call === "addFilesTo" || each.call === "addFiles"
        );

        const expected = [
          {
            arg: { id: uuid(906), paths: ["/Users/anna/Desktop/offer.pdf"] },
            call: "addFilesTo",
          },
          { arg: ["/Users/anna/Desktop/offer.pdf"], call: "addFiles" },
        ];

        return isDeepStrictEqual(sent, expected)
          ? null
          : `the drops sent ${JSON.stringify(sent)}`;
      },
      data: { filePaths: true, view: ROW_ATTACH_VIEW },
      name: "attach-row-drop-real",
    },
    {
      // Files dropped on the note field make an item, as a drop on the list does, and the note being typed keeps only its own words.
      check: async (page) => {
        const field = composerField(page);

        await field.click();
        await page.keyboard.type("Call the movers");
        await dropNamedFileOn(page, '[aria-label^="New note in"]');
        await page.waitForTimeout(100);

        const all = await calls(page);

        const sent = all.filter(
          (each) => each.call === "addFilesTo" || each.call === "addFiles"
        );

        const typed = (await field.textContent()) ?? "";

        if (
          !isDeepStrictEqual(sent, [
            { arg: ["/Users/anna/Desktop/offer.pdf"], call: "addFiles" },
          ])
        ) {
          return `a drop on the note field must make an item: ${JSON.stringify(sent)}`;
        }

        return typed.trim() === "Call the movers"
          ? null
          : `the drop changed the note being typed: ${JSON.stringify(typed)}`;
      },
      data: { filePaths: true, view: ROW_ATTACH_VIEW },
      name: "attach-note-field-drop",
    },
    {
      // Undo on a drop takes off what that drop attached, and nothing attached after it.
      act: async (page) => {
        await select(page, 906);
        await dropFilesOn(page, `[data-item-id="${uuid(906)}"]`);
        await page.getByText("Attached 1 file").first().waitFor();
        await dropFilesOn(page, `[data-item-id="${uuid(906)}"]`);
        await page.waitForTimeout(300);
        // The first drop's notice, now under the second's.
        await page
          .locator("[data-sonner-toast][data-index='1']")
          .getByRole("button", { exact: true, name: "Undo" })
          .evaluate((button: HTMLElement) => {
            button.click();
          });
        await page.waitForTimeout(100);
      },
      check: async (page) => {
        const ops = await applied(page);
        const removed = ops.filter((op) => op.type === "removeAttachment");

        const tiles = await rowAttachmentsShown(page, 906);

        return isDeepStrictEqual(
          removed.map((op) => op.attachmentId),
          ["00000000-0000-4000-8000-000000700001"]
        ) && tiles === 3
          ? null
          : `Undo must remove only the first drop's file: ${JSON.stringify(removed)}, ${String(tiles)} tiles`;
      },
      data: { filePaths: true, view: ROW_ATTACH_VIEW },
      name: "attach-row-drop-undo",
    },
    {
      // A drop's notice names the item on the same line as its Undo, at the shelf's narrowest.
      act: async (page) => {
        await select(page, 906);
        await dropFilesOn(page, `[data-item-id="${uuid(906)}"]`);
        await page.getByText("Attached 1 file").first().waitFor();
        await page.waitForTimeout(300);
      },
      check: async (page) =>
        await undoNoticeOnOneLine(page, "Attached 1 file to “Chair arm", false),
      data: { filePaths: true, view: ROW_ATTACH_VIEW },
      name: "attach-row-drop-notice-narrow",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        // A click on the closed row's picture opens the row and leaves the keyboard in it.
        await preview(page, 906).click();
        await page.waitForFunction(
          (id) =>
            document.activeElement?.closest(`[data-item-id="${id}"]`) !== null,
          uuid(906)
        );
        await page.keyboard.press("Backspace");
      },
      check: async (page) => {
        const ops = await applied(page);

        return ops.some((op) => op.type === "remove") &&
          !ops.some((op) => op.type === "removeAttachment")
          ? null
          : `⌫ on a row tile must delete the item: ${JSON.stringify(ops)}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-row-keys",
    },
    {
      act: async (page) => {
        await details(page, 901);
      },
      check: async (page) => {
        const tiles = await page.locator("[data-attachment-grid] > li").count();

        const count = await page
          .getByRole("region", { name: "Attachments" })
          .getByText("12/12")
          .isVisible();

        await page.getByRole("button", { name: "Add to item" }).click();

        const off = await page
          .getByRole("menuitem", {
            name: /Attach Files|Paste Image|New Drawing/u,
          })
          .evaluateAll(
            (entries) =>
              entries.filter(
                (entry) => entry.getAttribute("aria-disabled") === "true"
              ).length
          );

        const said = await page
          .getByText(/12 attachments, the most an item holds/u)
          .isVisible();

        return tiles === 12 && count && off === 3 && said
          ? null
          : `details at the cap: ${tiles} tiles, 12/12 ${String(count)}, ${off} entries off, line ${String(said)}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-12-narrow",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 901);
        await page.getByRole("button", { name: "Add to item" }).click();
        await page.getByRole("menuitem", { name: /Link Window/u }).waitFor();
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-cap-menu",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 906);
        await page.getByRole("button", { name: "Add to item" }).click();
        await page.getByRole("menuitem", { name: /Attach Files/u }).waitFor();
      },
      check: async (page) => {
        const before = await callCount(page);

        await page.getByRole("menuitem", { name: /Paste Image/u }).click();
        await chooseInAdd(page, /Attach Files/u);
        await chooseInAdd(page, /New Drawing/u);
        await page.waitForTimeout(100);

        const since = await calls(page, before);
        const sent = since.map((each) => [each.call, each.arg]);

        const want = [
          ["pasteImageTo", { bytes: null, id: uuid(906) }],
          ["pickFilesFor", uuid(906)],
          ["newDrawingFor", uuid(906)],
        ];

        return want.every((entry) =>
          sent.some((each) => JSON.stringify(each) === JSON.stringify(entry))
        )
          ? null
          : `the Add entries sent ${JSON.stringify(sent)}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-add-menu",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 904);
      },
      check: async (page) => {
        const labels = await page
          .locator("[data-attachment-grid] [data-tile]")
          .evaluateAll((tiles) =>
            tiles.map((tile) => tile.getAttribute("aria-label") ?? "")
          );

        if (labels.length !== 4 || !labels[0]?.startsWith(LONG_NAME)) {
          return `the tiles in details don't carry their whole names: ${labels.length}`;
        }

        // The keyboard on a tile shows its whole name.
        await page.locator("[data-attachment-grid] [data-tile]").nth(2).focus();

        const tip = await page
          .getByRole("tooltip")
          .first()
          .textContent({ timeout: 2000 })
          .catch(() => null);

        return tip?.includes("export.backup-before-the-move-2026") === true
          ? null
          : `the keyboard on a tile must show its whole name: ${String(tip)}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-long-names-details",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 904);
        await page
          .locator("[data-attachment-grid] [data-tile]")
          .first()
          .focus();
        await page.keyboard.press("Backspace");
        await page.getByText(/Removed “/u).waitFor();
      },
      check: async (page) => {
        const line = await undoNoticeOnOneLine(page, "Removed “Angebot", true);

        if (line !== null) {
          return line;
        }

        const tile = page.locator("[data-attachment-grid] [data-tile]").first();
        const tips = page.getByRole("tooltip");

        if (!(await tile.evaluate((each) => each === document.activeElement))) {
          return "⌫ on a tile must leave the keyboard on the next one";
        }

        // The app moved the keyboard there, not the user: no name opens over Details and Add.
        if ((await tips.count()) > 0) {
          return `⌫ on a tile opened the next tile's name by itself: ${String(await tips.first().textContent())}`;
        }

        // The whole name stays a key away: the user leaving and coming back with Tab shows it.
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");

        // A name past the tooltip's 300 letters is cut there: its start is enough to know it.
        const name = ((await tile.getAttribute("aria-label")) ?? "").slice(
          0,
          40
        );

        const shown = await tips
          .filter({ hasText: name })
          .first()
          .waitFor({ timeout: 2000 })
          .then(() => true)
          .catch(() => false);

        return shown && name !== ""
          ? null
          : "Tab back onto the tile must show its whole name";
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-long-names-toast",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 905);
      },
      check: async (page) =>
        (await page
          .locator("[data-attachment-grid] [data-missing]")
          .count()) === 1
          ? null
          : "a missing picture in details doesn't show as missing",
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-missing-picture-details",
    },
    {
      act: async (page) => {
        await details(page, 906);
        // The keyboard on a tile shows its ×, as the pointer does.
        await page.keyboard.press("Tab");

        for (let tab = 0; tab < 8; tab += 1) {
          // oxlint-disable-next-line no-await-in-loop -- one key after another.
          const onTile = await page.evaluate(
            "document.activeElement?.hasAttribute('data-tile') === true"
          );

          if (onTile === true) {
            break;
          }

          // oxlint-disable-next-line no-await-in-loop -- one key after another.
          await page.keyboard.press("Tab");
        }
      },
      check: async (page) => {
        const shown = await page
          .getByRole("button", { name: "Remove Before" })
          .evaluate(
            (button) =>
              Number(getComputedStyle(button.parentElement ?? button).opacity) >
              0.9
          );

        return shown ? null : "the keyboard on a tile doesn't show its ×";
      },
      data: { view: ROW_ATTACH_VIEW },
      keepPointer: true,
      name: "attach-details-tile-focus",
    },
    {
      act: async (page) => {
        await details(page, 906);
      },
      check: async (page) => {
        const before = await callCount(page);
        const tiles = page.locator("[data-attachment-grid] [data-tile]");

        await tiles.first().click();
        await tiles.nth(1).click();

        const clicked = await opensSince(page, before);

        if (clicked.length > 0) {
          return `one click on the picture, then the file, opened ${JSON.stringify(clicked)}`;
        }

        await tiles.first().dblclick();

        const sent = await calls(page, before);
        const opened = sent.filter((each) => each.call === "openAttachment");

        return opened.length === 1 &&
          JSON.stringify(opened[0]?.arg) ===
            JSON.stringify({
              attachmentId: uuid(940),
              id: uuid(906),
              pinMode: false,
            })
          ? null
          : `a double-click on the picture sent ${JSON.stringify(sent)}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-open",
    },
    {
      act: async (page) => {
        await details(page, 906);
      },
      check: async (page) => {
        await page
          .locator("[data-attachment-grid] [data-tile]")
          .first()
          .focus();
        await page.keyboard.press("Backspace");
        await page.waitForTimeout(100);

        const tilesAfter = await page
          .locator("[data-attachment-grid] [data-tile]")
          .count();

        await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
        await page.waitForTimeout(100);

        const ops = await applied(page);

        const types = ops
          .map((op) => op.type)
          .filter((type) => type.endsWith("Attachment"));

        const tilesBack = await page
          .locator("[data-attachment-grid] [data-tile]")
          .count();

        return JSON.stringify(types) ===
          JSON.stringify(["removeAttachment", "restoreAttachment"]) &&
          tilesAfter === 1 &&
          tilesBack === 2
          ? null
          : `⌫ then ⌘Z on a tile: ${JSON.stringify(types)}, ${tilesAfter} then ${tilesBack} tiles`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-remove-undo",
    },
    {
      act: async (page) => {
        await details(page, 906);
      },
      check: async (page) => {
        await pasteImageInto(page, "[data-details]");
        await page.waitForTimeout(150);

        const attached = await sentArgs(page, "pasteImageTo");

        await page.getByRole("button", { name: "Back to the list" }).click();
        await pasteImageInto(page, ".shelf-list");
        await page.waitForTimeout(150);

        const inList = await sentArgs(page, "pasteImageTo");
        const added = await sentArgs(page, "pasteImage");

        return attached.length === 1 &&
          JSON.stringify(attached[0]).includes(uuid(906)) &&
          inList.length === 1 &&
          added.length === 1
          ? null
          : `⌘V attached ${attached.length} in details, then ${inList.length - attached.length} in the list, which added ${added.length}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-paste",
    },
    {
      // Words typed in the composer go with Add to Shelf as its caption, and with a drag of the picture, which adds them when it lands on the shelf off any item.
      act: async (page) => {
        await page
          .getByRole("textbox", { name: "Caption for screenshot" })
          .click();
        await page.keyboard.type("Login error");
        await page.waitForTimeout(100);
      },
      check: async (page) => {
        if (
          (await page.getByRole("button", { name: /^Add to “/u }).count()) > 0
        ) {
          return "the card names an item to add to";
        }

        const before = await callCount(page);

        await page
          .getByRole("button", {
            exact: true,
            name: "Drag the screenshot onto an item or into another app",
          })
          .dispatchEvent("dragstart");
        await page
          .getByRole("button", { exact: true, name: "Add to Shelf" })
          .click();

        const sent = await calls(page, before);

        const caption = (call: string) =>
          ShotSaveSchema.safeParse(sent.find((each) => each.call === call)?.arg)
            .data;

        return ["startDrag", "addToShelf"].every(
          (call) =>
            caption(call)?.seq === 1 && caption(call)?.note === "Login error"
        )
          ? null
          : `the drag and Add to Shelf sent ${JSON.stringify(sent)}, not the caption`;
      },
      data: { view: SCREENSHOT_VIEW },
      name: "screenshot-caption",
      page: "screenshot",
    },
    {
      // Files over details: they attach to the item open there, which lights as an open row does; a drop's own notice offers Undo.
      act: async (page) => {
        await details(page, 906);
        await dragFilesOver(page, "[data-details]");
      },
      check: async (page) => {
        const look = await panelLook(page);

        const refused = await page.getByText(/the most it can/u).count();

        return look.item && look.pin && !look.refused && refused === 0
          ? null
          : `files over details must light it as the item's drop target: ${JSON.stringify(look)}, ${refused} refusals said`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-drop-target",
    },
    {
      // A full item open in details refuses files and says why while they are over it.
      act: async (page) => {
        await details(page, 901);
        await dragFilesOver(page, "[data-details]");
      },
      check: async (page) => {
        const effect = await dragFilesOver(page, "[data-details]");
        const look = await panelLook(page);

        const said = await page
          .getByText(/the most it can/u)
          .waitFor({ timeout: 2000 })
          .then(() => true)
          .catch(() => false);

        return effect === "none" && said && look.refused && !look.pin
          ? null
          : `a full item in details must refuse files and say why: ${effect}, ${String(said)}, ${JSON.stringify(look)}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-drop-full",
    },
    {
      // A real drop in details attaches to that item (addFilesTo), as ⌘V there does; a full item takes nothing.
      check: async (page) => {
        await details(page, 906);
        await dropFilesOn(page, "[data-details]");
        await page.getByRole("button", { name: "Back to the list" }).click();
        await details(page, 901);
        await dropFilesOn(page, "[data-details]");
        await page.waitForTimeout(100);

        const all = await calls(page);

        const sent = all.filter(
          (each) => each.call === "addFilesTo" || each.call === "addFiles"
        );

        const expected = [
          {
            arg: { id: uuid(906), paths: ["/Users/anna/Desktop/offer.pdf"] },
            call: "addFilesTo",
          },
        ];

        return isDeepStrictEqual(sent, expected)
          ? null
          : `the drops in details sent ${JSON.stringify(sent)}`;
      },
      data: { filePaths: true, view: ROW_ATTACH_VIEW },
      name: "attach-details-drop-real",
    },
    {
      // At rest the card names no item: Add to Shelf is its only add, and dragging the picture is how it goes onto an item.
      check: async (page) => {
        const named = await page
          .getByRole("button", { name: /Add to “|Retry adding to/u })
          .count();

        if (named > 0) {
          return "the card names an item to add to";
        }

        const picture = page.getByRole("button", {
          exact: true,
          name: "Drag the screenshot onto an item or into another app",
        });

        if ((await picture.count()) !== 1) {
          return "the picture doesn't say it drags onto an item";
        }

        const before = await callCount(page);

        await picture.dispatchEvent("dragstart");

        const sent = await calls(page, before);

        return isDeepStrictEqual(
          sent.map((each) => ({ arg: each.arg, call: each.call })),
          [
            {
              arg: { note: "", sectionId: INBOX, seq: 1 },
              call: "startDrag",
            },
          ]
        )
          ? null
          : `a drag of the picture sent ${JSON.stringify(sent)}`;
      },
      data: { view: SCREENSHOT_VIEW },
      name: "screenshot-card-drag",
      page: "screenshot",
    },
    {
      // A drop whose picture file the disk refused: nothing is on the shelf, the card says why, and Add to Shelf stays; another drag is the drop's retry, so nothing reads Retry.
      check: async (page) => {
        const problem = await failedCardCheck([
          "Add to Shelf",
          "Copy",
          "Save to Downloads",
          "Dismiss",
        ])(page);

        if (problem !== null) {
          return problem;
        }

        if (
          (await page
            .getByRole("button", { name: /Retry|Add to “/u })
            .count()) > 0
        ) {
          return "a failed drop must offer no Retry and name no item";
        }

        await page
          .getByRole("button", { exact: true, name: "Add to Shelf" })
          .click();

        const sent = await calls(page);

        return sent.some(
          (each) =>
            each.call === "addToShelf" &&
            ShotSaveSchema.safeParse(each.arg).data?.seq === 1
        )
          ? null
          : `Add to Shelf after a failed drop sent ${JSON.stringify(sent)}`;
      },
      data: { view: failedCard(null, "The disk is full.") },
      name: "screenshot-card-drop-failed",
      page: "screenshot",
    },
    {
      // The item filled up before the drop reached main: no Retry, and Add to Shelf is the way left.
      check: async (page) => {
        const problem = await failedCardCheck([
          "Add to Shelf",
          "Copy",
          "Save to Downloads",
          "Dismiss",
        ])(page);

        if (problem !== null) {
          return problem;
        }

        const retries = await page
          .getByRole("button", { name: /Retry|Add to “/u })
          .count();

        return retries === 0
          ? null
          : "a full item must offer no Retry and name no item";
      },
      data: {
        view: failedCard(null, "Nothing was attached. An item holds up to 12."),
      },
      name: "screenshot-card-drop-full",
      page: "screenshot",
    },
    // A failed drop left the screenshot on its item, not saved: the shelf owns it there, so Retry is the one add and the one pill.
    retryOnly("screenshot-card-retry-only", "The disk is full.", CARD_LABEL),
    // The save gave up waiting for the disk: the same card, for the other reason.
    retryOnly(
      "screenshot-card-retry-only-slow",
      "Saving didn’t finish in time.",
      CARD_LABEL
    ),
    // Main's longest ordinary reason: the two lines still name the place to act.
    retryOnly(
      "screenshot-card-retry-only-no-access",
      "Inset can’t write to its data folder.",
      CARD_LABEL
    ),
    // One unbroken word for the item, and the longest reason.
    retryOnly(
      "stress-screenshot-retry-only",
      CARD_FAILURE,
      `${LONG_WORD.slice(0, 39)}…`
    ),
    // The keyboard on that card's message, with main's longest ordinary reason: where the screenshot is, and what to do with it there, in the four lines it has.
    retryRead(
      "screenshot-card-retry-only-read",
      placedCard(
        { id: uuid(12), label: CARD_LABEL, to: "item" },
        "Inset can’t write to its data folder."
      ),
      [ELSEWHERE.item],
      true
    ),
    // The same with the longest reason: the message scrolls to its end.
    retryRead(
      "stress-screenshot-retry-only-read",
      placedCard({
        id: uuid(12),
        label: `${LONG_WORD.slice(0, 39)}…`,
        to: "item",
      }),
      [ELSEWHERE.item],
      false
    ),
    // A failed Add to Shelf left the screenshot a row of its own, not saved: Retry alone, and the two lines say how to add it elsewhere.
    retryRow("screenshot-card-retry-row", "The disk is full.", true),
    // The longest reason: the two lines still say what went wrong, and the keyboard reads the rest.
    retryRow("stress-screenshot-retry-row", CARD_FAILURE, false),
    retryRead(
      "stress-screenshot-retry-row-read",
      placedCard({ to: "shelf" }),
      [ELSEWHERE.shelf],
      false
    ),
    {
      act: async (page) => {
        await tabIntoCard(page);
      },
      check: async (page) => {
        const problems: string[] = [];

        // Add to Shelf goes while the keyboard is on it: Enter adds nowhere, and Tab starts at the pill that took its place.
        await pushCard(page, CARD_OFF);
        await page.getByRole("button", { name: "Add to Shelf" }).focus();
        await pushCard(page, CARD_SOLE);

        const mark = await callCount(page);

        await page.keyboard.press("Enter");

        const stray = await cardAddsSent(page, mark);

        await page.keyboard.press("Tab");

        const first = await cardFocus(page);

        if (stray !== "[]" || first !== CARD_RETRY) {
          problems.push(
            `Add to Shelf went under the keyboard: Enter sent ${stray}, and Tab went to “${first}”`
          );
        }

        // Any other control keeps the keyboard through both changes.
        await pushCard(page, CARD_OFF);
        await page.getByRole("button", { name: "Copy" }).focus();
        await pushCard(page, CARD_SOLE);

        const kept = [await cardFocus(page)];

        await pushCard(page, CARD_OFF);
        kept.push(await cardFocus(page));

        if (kept.some((on) => on !== "Copy")) {
          problems.push(
            `the keyboard was on Copy and went to ${JSON.stringify(kept)}`
          );
        }

        return problems.length === 0 ? null : problems.join(" || ");
      },
      data: { view: CARD_SOLE },
      keepPointer: true,
      name: "screenshot-card-retry-focus",
      page: "screenshot",
    },
    {
      act: async (page) => {
        await details(page, 907);
        await page
          .locator("[data-attachment-grid] [data-tile]")
          .first()
          .focus();
        await page.getByRole("region", { name: /^Pins on /u }).waitFor();
      },
      check: async (page) => {
        const before = await callCount(page);
        const field = page.getByRole("textbox", { name: "Label for pin 3" });

        await field.click();
        await field.fill("Discount code field");
        await field.press("Enter");
        await page.waitForTimeout(800);
        await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
        await page.waitForTimeout(100);

        const sent = await calls(page, before);

        const pins = sent.flatMap((each) => {
          const op = z
            .looseObject({ attachmentId: z.string(), type: z.string() })
            .safeParse(each.arg);

          return op.success && op.data.type === "setAttachmentPins"
            ? [op.data.attachmentId]
            : [];
        });

        return pins.length >= 2 && pins.every((id) => id === uuid(950))
          ? null
          : `a label on an attached picture, then ⌘Z, sent ${JSON.stringify(sent)}`;
      },
      data: { view: ROW_ATTACH_VIEW },
      name: "attach-details-pin-labels-narrow",
      width: NARROWEST,
    },
  ] satisfies readonly StressScene[]
).map(stress);

// Code location as context, slice C4 (release/ux-rounds/plans/code-location.md, section 6)

/** The home folder main reports; no part of it may show on the page. */
const CODE_HOME = "/Users/anna";
const CODE_ROOT = `${CODE_HOME}/Developer/inset-shelf`;
const CODE_FILE = `${CODE_ROOT}/apps/desktop/src/shared/recall.ts`;

const CODE_TOOLTIP =
  "~/Developer/inset-shelf/apps/desktop/src/shared/recall.ts";

// A name longer than the room a tooltip keeps for a path: the line above the path must hold it whole.
const CODE_LONG_FILE = `${"verschachtelte-Komponente-".repeat(4)}Übersicht.tsx`;

const CODE_LONG_FOLDERS =
  "packages/kundenportal/src/features/rechnungen/ansichten";

const CODE_LONG_ROOT = `${CODE_HOME}/Developer/${LONG_WORD}`;

/** A thought captured from a code editor, with the file it showed, or only its title. */
const codeItem = (
  app: string,
  title: string,
  code: { file: string; line: number | null; root: string | null } | null
) => ({
  ...base(760, 5),
  context: { app, appLink: null, code, title, url: null },
  html: null,
  links: [],
  text: "The pill counts done items as open",
  via: "selection",
});

const codeView = (one: ReturnType<typeof codeItem>) => ({
  ...shelfView(),
  doc: { ...DOC, items: [one] },
  home: CODE_HOME,
});

/** The code item's source line: its words without spaces, whether it is a button, its tooltip, and whether it has a mark. */
const codeSource = async (page: Page, words: string) =>
  z
    .object({
      button: z.boolean(),
      mark: z.boolean(),
      text: z.string(),
      title: z.string().nullable(),
    })
    .nullable()
    .parse(
      await page.evaluate(
        (first) => {
          const line = [...document.querySelectorAll("p, button")].find(
            (element) =>
              element.querySelector("p, button") === null &&
              (element.textContent ?? "")
                .replaceAll(/\s/gu, "")
                .startsWith(first)
          );

          return line === undefined
            ? null
            : {
                button: line.tagName === "BUTTON",
                mark: line.querySelector("svg") !== null,
                text: (line.textContent ?? "").replaceAll(/\s/gu, ""),
                title: line.getAttribute("title"),
              };
        },
        words.split(" ")[0] ?? words
      )
    );

const CODE_PLACE = { file: CODE_FILE, line: 147, root: CODE_ROOT };

/** A file whose name an editor's address would read as a line. */
const CODE_COLON = {
  file: `${CODE_ROOT}/a:12.ts`,
  line: null,
  root: CODE_ROOT,
};

/** A file on a network share, which main opens nothing for. */
const CODE_SHARE = {
  file: "//fileserver/share/proj/a.ts",
  line: null,
  root: "//fileserver/share/proj",
};

/** A workspace file, which Code opens as a workspace, never as the file. */
const CODE_WORKSPACE = {
  file: `${CODE_ROOT}/team.code-workspace`,
  line: null,
  root: CODE_ROOT,
};

/** The archive with three items from Code: a file its address opens, and a workspace file and a path with a colon, which a click only shows in their folder. */
const CODE_ARCHIVED_DOC = {
  ...DOC,
  items: [
    { n: 761, place: CODE_PLACE, title: "recall.ts — inset-shelf" },
    {
      n: 762,
      place: CODE_WORKSPACE,
      title: "team.code-workspace — inset-shelf",
    },
    { n: 763, place: CODE_COLON, title: "a:12.ts — inset-shelf" },
  ].map(({ n, place, title }) => ({
    ...codeItem("Code", title, place),
    archivedAt: archivedFirst,
    id: uuid(n),
  })),
};

/** An archived code item's source line ends its tooltip with what a click on it does. */
const archiveSourceSays =
  (n: number, action: RegExp): Check =>
  async (page) => {
    const title = await archiveCard(page, n)
      .locator("[data-coach='item-source']")
      .getAttribute("title");

    return title !== null && action.test(title)
      ? null
      : `the tooltip of archived item ${n} is "${title}", which doesn't end ${action.source}`;
  };

/** The code item's source line, as a button: on its row, or in its details. */
const codeLink = (page: Page) =>
  page
    .getByRole("button", { name: /^recall\.ts:147/u })
    .filter({ visible: true });

/** The page asked main to open the code item once, by its id alone: never an address. */
const openedOnce = async (page: Page): Promise<string | null> => {
  const all = await calls(page);
  const sent = all.filter((call) => call.call === "openLink");

  return isDeepStrictEqual(sent, [{ arg: { id: uuid(760) }, call: "openLink" }])
    ? null
    : `the page asked main to open ${JSON.stringify(sent)}`;
};

/**
 * The source line reads `words` with a code mark and `tooltip`, and no part
 * of the home folder shows. With a file (a tooltip), it is a button whose
 * tooltip ends "Open in Code"; with only a title, plain text.
 */
const codeChecks = async (
  page: Page,
  words: string,
  tooltip: string | null,
  cut = false
): Promise<string | null> => {
  const source = await codeSource(page, words);
  const shown = await page.evaluate("document.body.innerText");

  if (source === null) {
    return `no source line reads "${words}"`;
  }

  if (source.text !== words.replaceAll(" ", "")) {
    return `the source line reads "${source.text}", not "${words}"`;
  }

  if (!source.mark) {
    return "the source line has no code mark";
  }

  if (source.button !== (tooltip !== null)) {
    return tooltip === null
      ? "a code item without a file must not open anything"
      : "a code item with a file must open it: its source line is no button";
  }

  if (tooltip !== null && source.title?.endsWith("\nOpen in Code") !== true) {
    return `the tooltip is "${source.title}", which doesn't end "Open in Code"`;
  }

  // A line that shows cut is whole in the tooltip, name and all, so the path
  // under it is the folder alone. It loses its start to "…", never its end.
  const where =
    cut && tooltip !== null
      ? tooltip.slice(0, tooltip.lastIndexOf("/") + 1)
      : tooltip;

  const pathLine = source.title
    ?.split("\n")
    .find((line) =>
      line.startsWith("…")
        ? line.length > 12 && where?.endsWith(line.slice(1)) === true
        : line === where
    );

  if (tooltip !== null && pathLine === undefined) {
    return `the tooltip is "${source.title}", which holds no line for "${where}"`;
  }

  if (cut && source.title?.split("\n").includes(words) !== true) {
    return `the tooltip is "${source.title}", which doesn't hold the whole line "${words}"`;
  }

  return String(shown).includes(CODE_HOME)
    ? "the home folder shows on the page"
    : null;
};

/** Lines selected in a code editor: indented two and four spaces, one far wider than the shelf at 300. */
const CODE_SNIPPET = [
  "export interface PlaceSource {",
  "  readonly app: string | null;",
  "    readonly title: string | null; // the window's title as the system reported it, before the shelf tidies it",
  "}",
].join("\n");

/** The snippet captured on macOS, with the file Code showed. */
const snippetMac = {
  ...codeItem("Code", "recall.ts — inset-shelf", CODE_PLACE),
  text: CODE_SNIPPET,
};

/** The snippet captured on Windows, where Code's title is all the shelf reads. */
const snippetWindows = {
  ...codeItem(
    "Visual Studio Code",
    "recall.ts - inset-shelf - Visual Studio Code",
    null
  ),
  text: CODE_SNIPPET,
};

/** The archive with the snippet captured on macOS. */
const SNIPPET_ARCHIVED_DOC = {
  ...DOC,
  items: [{ ...snippetMac, archivedAt: archivedFirst }],
};

/**
 * The snippet in `where` reads as code: in a monospace face, every line's
 * indentation kept. `open`, a line too long for it wraps and nothing
 * scrolls sideways.
 */
const snippetChecks = async (
  where: Locator,
  open: boolean
): Promise<string | null> => {
  const shown = await where.evaluate((root) => {
    // A field for code is the block itself; read text is code inside one.
    if (root instanceof HTMLTextAreaElement) {
      return {
        font: getComputedStyle(root).fontFamily,
        height: Math.round(root.getBoundingClientRect().height),
        inner: root.scrollWidth,
        outer: root.clientWidth,
        scrolls: false,
        text: root.value,
      };
    }

    const code = root.querySelector("code");
    const block = code?.parentElement;

    return code === null || block === null || block === undefined
      ? null
      : {
          font: getComputedStyle(code).fontFamily,
          height: Math.round(block.getBoundingClientRect().height),
          inner: block.scrollWidth,
          outer: block.clientWidth,
          scrolls: getComputedStyle(block).overflowX !== "visible",
          text: block.textContent,
        };
  });

  if (shown === null) {
    return "the code snippet shows in no code block";
  }

  if (!shown.font.includes("monospace")) {
    return `the code snippet is set in ${shown.font}, not a monospace face`;
  }

  if (
    !shown.text.includes("\n  readonly app") ||
    !shown.text.includes("\n    readonly title")
  ) {
    return `the code snippet lost its indentation: ${JSON.stringify(shown.text)}`;
  }

  if (!open) {
    return null;
  }

  if (shown.scrolls || shown.inner > shown.outer + 1) {
    return `a long code line must wrap, not scroll sideways: ${JSON.stringify(shown)}`;
  }

  // Five lines of 16 px or more: the long one wraps.
  return shown.height >= 80
    ? null
    : `the snippet's long line must wrap: ${JSON.stringify(shown)}`;
};

/** The edits sent for the code item: their words. */
const editedTexts = async (page: Page): Promise<readonly string[]> => {
  const ops = await applied(page);

  return ops.filter((op) => op.type === "editText").map((op) => op.text ?? "");
};

/** The code item open in its field, the caret at the end of its words. */
const editSnippet = async (page: Page): Promise<void> => {
  await editOnRow(page, 760);
  await page.waitForFunction(
    "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
  );
};

/** The code item's field saved with ⌘↩ (Ctrl+↩): null when it sent `expected` last. */
const savesAs = async (
  page: Page,
  expected: string
): Promise<string | null> => {
  await page.keyboard.press("ControlOrMeta+Enter");

  const sent = await editedTexts(page);

  return sent.at(-1) === expected
    ? null
    : `saving sent ${JSON.stringify(sent)}, not ${JSON.stringify(expected)}`;
};

/** Code as a selection brings it: a blank line first, a tab, spaces at a line's end, a last line break. */
const LOOSE_CODE = "\n\tcall()  \n";

/** Saving code left as it opened sends nothing: an edit would drop its HTML and change what Copy gives. */
const sendsNothing = async (page: Page): Promise<string | null> => {
  const sent = await editedTexts(page);

  return sent.length === 0
    ? null
    : `code left as it opened was saved as ${JSON.stringify(sent)}`;
};

/** `count` short lines of code, indented zero to four spaces, none wide enough to wrap. */
const codeLines = (count: number): string =>
  Array.from(
    { length: count },
    (_, at) => `${"  ".repeat(at % 3)}step(${at + 1});`
  ).join("\n");

/** What a scene that empties an item's words and then chooses it in the palette works on. */
interface EmptiedJump {
  readonly n: number;
  readonly original: string;
  /** Words the search finds the item by before its edit. */
  readonly search: string;
  /** Opens the item's words field, in its row or in its details. */
  readonly edit: (page: Page) => Promise<void>;
  /** Main holds its views until the scene lets them land. */
  readonly held: boolean;
}

/** The item is shown, its row has the keyboard, and the last words sent for it are its old ones: null when all hold. */
const emptiedJumpLanded = async (
  page: Page,
  { n, original }: EmptiedJump
): Promise<string | null> => {
  const ops = await applied(page);
  const sent = ops.filter((op) => op.type === "editText" && op.id === uuid(n));

  if (sent.at(-1)?.text !== original) {
    return `the emptied item was left saved as ${JSON.stringify(sent.at(-1)?.text)}, not its old words`;
  }

  if (await rowLeft(page, uuid(n))) {
    return "the chosen item left the list";
  }

  const focus = await focused(page);

  return focus.row === uuid(n) && focus.onRow
    ? null
    : `the chosen item doesn't have the keyboard: ${JSON.stringify(focus)}`;
};

/**
 * A text-only item, found by its old words: its replacement saved and on
 * the shelf, then erased, and the item chosen in the palette by the
 * replacement. Leaving it emptied gives its old words back, as ⌘↩ does; it
 * stays shown under the search with the keyboard, before main's view of
 * those words lands and after.
 */
const paletteEmptiedCheck =
  (jump: EmptiedJump) =>
  async (page: Page): Promise<string | null> => {
    await page.getByRole("textbox", { name: SEARCH_FIELD }).click();
    await page.keyboard.type(jump.search);
    await jump.edit(page);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Pack the crates");
    // The live edit saves the replacement after its pause, and main's view of it lands.
    await page.waitForTimeout(500);

    if (jump.held) {
      await page.evaluate("globalThis.__releaseViews()");
    }

    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Backspace");

    const palette = await openPalette(page);

    await page.keyboard.type("pack the crates");

    if ((await highlighted(palette)) !== `item:${uuid(jump.n)}`) {
      return `setup: "pack the crates" highlights ${await highlighted(palette)}`;
    }

    await page.keyboard.press("Enter");
    await paletteClosed(page);
    await page.waitForTimeout(200);

    const landed = await emptiedJumpLanded(page, jump);

    if (landed !== null || !jump.held) {
      return landed;
    }

    await page.evaluate("globalThis.__releaseViews()");
    await page.waitForTimeout(200);

    const after = await emptiedJumpLanded(page, jump);

    return after === null ? null : `once main's view landed: ${after}`;
  };

/** Opens the code item's words field in its details. */
const editSnippetInDetails = async (page: Page): Promise<void> => {
  await details(page, 760);
  await page.locator("[data-details-view] code").click();
  await page.waitForFunction(
    "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
  );
};

/**
 * The open code item shows `count` lines under the row's cap of ten: ten or
 * fewer whole, with no Show more; more cut after the tenth, the edge where
 * its words stop showing between the tenth line and the eleventh.
 */
const codeCap = async (page: Page, count: number): Promise<string | null> => {
  const shown = await item(page, 760).evaluate((row) => {
    const words = row.querySelector<HTMLElement>("[style*='--lines']");
    const text = words?.querySelector("code")?.firstChild;

    if (words === null || words === undefined || !(text instanceof Text)) {
      return null;
    }

    // Where each line's first character shows.
    const lines = text.data.split("\n");
    let at = 0;

    const tops = lines.map((line) => {
      const range = document.createRange();

      range.setStart(text, at);
      range.setEnd(text, at + 1);
      at += line.length + 1;

      return range.getBoundingClientRect();
    });

    const style = getComputedStyle(words);

    const edge =
      words.getBoundingClientRect().bottom -
      Number(style.borderBottomWidth.replace("px", "")) -
      (style.overflowClipMargin.includes("content-box")
        ? Number(style.paddingBottom.replace("px", ""))
        : 0);

    return {
      edge,
      eleventh: tops[10]?.top ?? null,
      more:
        row.querySelector("button[aria-label='Show more of the text']") !==
        null,
      tenth: tops[Math.min(9, tops.length - 1)]?.bottom ?? 0,
    };
  });

  if (shown === null) {
    return "the code item shows in no capped code block";
  }

  if (count <= 10) {
    return !shown.more && shown.tenth <= shown.edge + 0.5
      ? null
      : `${count} lines of code must show whole, without Show more: ${JSON.stringify(shown)}`;
  }

  if (!shown.more) {
    return `${count} lines of code must be cut after ten, with Show more`;
  }

  return shown.tenth <= shown.edge + 0.5 &&
    shown.eleventh !== null &&
    shown.eleventh >= shown.edge - 0.5
    ? null
    : `the cut must fall between the tenth line and the eleventh, not through one: ${JSON.stringify(shown)}`;
};

const CODE_SCENES: readonly Scene[] = (
  [
    {
      check: async (page) => await snippetChecks(item(page, 760), false),
      data: { view: codeView(snippetMac) },
      name: "item-code-snippet",
      platforms: ["macos", "windows"],
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await select(page, 760);
      },
      // Code's title alone, as on Windows: the editor's name says it is code.
      check: async (page) => await snippetChecks(item(page, 760), true),
      data: { view: codeView(snippetWindows) },
      height: 620,
      name: "item-code-snippet-open",
      platforms: ["macos", "windows"],
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 760);
      },
      check: async (page) =>
        await snippetChecks(page.locator("[data-details-view]"), true),
      data: { view: codeView(snippetMac) },
      name: "details-code-snippet",
      platforms: ["macos", "windows"],
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await editOnRow(page, 760);
        await page.waitForFunction(
          "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
        );
        await page.keyboard.type("x");
      },
      // Edited in place, the snippet still reads as code, and saving keeps every line's indentation: the typed letter changes only the end.
      check: async (page) => {
        const field = await snippetChecks(
          item(page, 760).getByRole("textbox", { name: "Edit item" }),
          true
        );

        if (field !== null) {
          return `while it is edited: ${field}`;
        }

        await page.keyboard.press("ControlOrMeta+Enter");

        const sent = await editedTexts(page);

        return sent.at(-1) === `${CODE_SNIPPET}x`
          ? null
          : `editing the code snippet sent ${JSON.stringify(sent)}, not its lines with an x at the end`;
      },
      data: { view: codeView(snippetMac) },
      name: "item-code-snippet-edit",
      width: NARROWEST,
    },
    {
      act: editSnippet,
      check: async (page) => {
        await page.keyboard.press("ControlOrMeta+Enter");

        return await sendsNothing(page);
      },
      data: { view: codeView({ ...snippetMac, text: LOOSE_CODE }) },
      name: "item-code-snippet-keep-submit",
      platforms: ["macos", "windows"],
      width: NARROWEST,
    },
    {
      act: editSnippet,
      check: async (page) => {
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
        });

        return await sendsNothing(page);
      },
      data: { view: codeView({ ...snippetMac, text: LOOSE_CODE }) },
      name: "item-code-snippet-keep-blur",
      platforms: ["macos", "windows"],
      width: NARROWEST,
    },
    {
      // Select All, then a paste of plain text with a blank line: the field holds exactly what was pasted. The host's ⌘A stands in for Windows' Ctrl+A: both select the whole field.
      act: async (page) => {
        await page
          .context()
          .grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.evaluate(async () => {
          await navigator.clipboard.writeText("a\n\n  b");
        });
        await editSnippet(page);
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.press("ControlOrMeta+V");
      },
      check: async (page) => await savesAs(page, "a\n\n  b"),
      data: { view: codeView(snippetWindows) },
      name: "item-code-snippet-paste",
      platforms: ["macos", "windows"],
      width: NARROWEST,
    },
    ...[10, 11, 13].map((count) => ({
      act: async (page: Page) => {
        await select(page, 760);
      },
      check: async (page: Page) => await codeCap(page, count),
      data: { view: codeView({ ...snippetWindows, text: codeLines(count) }) },
      name: `item-code-lines-${count}-open`,
      width: NARROWEST,
    })),
    {
      // ↑ at the very start stays in the code: the letter typed next goes before its first line.
      act: async (page) => {
        await editSnippet(page);
        await page.keyboard.press("ControlOrMeta+ArrowUp");
        await page.keyboard.press("ArrowUp");
        await page.keyboard.type("y");
      },
      check: async (page) => await savesAs(page, `y${CODE_SNIPPET}`),
      data: { view: codeView(snippetWindows) },
      name: "item-code-snippet-start-up",
      platforms: ["macos", "windows"],
      width: NARROWEST,
    },
    {
      // ⌫ at the very start changes nothing, and Return after it adds a line instead of saving.
      act: async (page) => {
        await editSnippet(page);
        await page.keyboard.press("ControlOrMeta+ArrowUp");
        await page.keyboard.press("Backspace");
        await page.keyboard.press("Enter");
        await page.keyboard.type("z");
      },
      check: async (page) => await savesAs(page, `\nz${CODE_SNIPPET}`),
      data: { view: codeView(snippetWindows) },
      name: "item-code-snippet-start-backspace",
      platforms: ["macos", "windows"],
      width: NARROWEST,
    },
    {
      check: async (page) =>
        await codeChecks(page, "recall.ts:147 · inset-shelf", CODE_TOOLTIP),
      data: {
        view: codeView(
          codeItem("Code", "recall.ts — inset-shelf", {
            file: CODE_FILE,
            line: 147,
            root: CODE_ROOT,
          })
        ),
      },
      name: "item-code-line",
    },
    {
      check: async (page) =>
        await codeChecks(page, "recall.ts · inset-shelf", CODE_TOOLTIP),
      data: {
        view: codeView(
          codeItem("Code", "recall.ts — inset-shelf", {
            file: CODE_FILE,
            line: null,
            root: CODE_ROOT,
          })
        ),
      },
      name: "item-code-no-line",
    },
    {
      // A workspace names no folder of the file: the title's name stands in.
      check: async (page) =>
        await codeChecks(page, "recall.ts · inset (Workspace)", CODE_TOOLTIP),
      data: {
        view: codeView(
          codeItem("Code", "recall.ts — inset (Workspace)", {
            file: CODE_FILE,
            line: null,
            root: null,
          })
        ),
      },
      name: "item-code-no-root",
    },
    {
      // Windows reads no file: the title alone, tidied, with no tooltip.
      check: async (page) =>
        await codeChecks(page, "recall.ts · inset-shelf", null),
      data: {
        view: codeView(
          codeItem(
            "Visual Studio Code",
            "recall.ts - inset-shelf - Visual Studio Code",
            null
          )
        ),
      },
      name: "item-code-title",
    },
    {
      check: async (page) =>
        await codeChecks(
          page,
          `${CODE_LONG_FILE}:9999999 · ${LONG_WORD}`,
          `~/Developer/${LONG_WORD}/${CODE_LONG_FOLDERS}/${CODE_LONG_FILE}`,
          true
        ),
      data: {
        view: codeView(
          codeItem("Code", `${CODE_LONG_FILE} — ${LONG_WORD}`, {
            file: `${CODE_LONG_ROOT}/${CODE_LONG_FOLDERS}/${CODE_LONG_FILE}`,
            line: 9_999_999,
            root: CODE_LONG_ROOT,
          })
        ),
      },
      name: "item-code-long-path",
      width: NARROWEST,
    },
    {
      act: async (page) => {
        await details(page, 760);
      },
      check: async (page) =>
        await codeChecks(page, "recall.ts:147 · inset-shelf", CODE_TOOLTIP),
      data: {
        view: codeView(
          codeItem("Code", "recall.ts — inset-shelf", {
            file: CODE_FILE,
            line: 147,
            root: CODE_ROOT,
          })
        ),
      },
      name: "details-code",
    },
    {
      act: async (page) => {
        await codeLink(page).click();
      },
      check: async (page) => await openedOnce(page),
      data: {
        view: codeView(codeItem("Code", "recall.ts — inset-shelf", CODE_PLACE)),
      },
      keepPointer: true,
      name: "item-code-open",
    },
    {
      act: async (page) => {
        await details(page, 760);
        await codeLink(page).click();
      },
      check: async (page) => await openedOnce(page),
      data: {
        view: codeView(codeItem("Code", "recall.ts — inset-shelf", CODE_PLACE)),
      },
      name: "details-code-open",
    },
    {
      act: async (page) => {
        await openMenuOn(page, 760);
      },
      check: async (page) => {
        const entries = await menuEntries(page);
        const open = entries.find((entry) => entry.startsWith("Open in Code"));

        return open?.endsWith("⌘O") === true
          ? null
          : `the menu offers ${JSON.stringify(entries)}, with no "Open in Code ⌘O"`;
      },
      data: {
        view: codeView(codeItem("Code", "recall.ts — inset-shelf", CODE_PLACE)),
      },
      name: "menu-code-open",
    },
    {
      act: async (page) => {
        await codeLink(page).click();
        await page.locator("[data-sonner-toast]").first().waitFor();
        await page.waitForTimeout(500);
      },
      check: async (page) => {
        const toast =
          (await page.locator("[data-sonner-toast]").first().textContent()) ??
          "";

        return toast.includes("recall.ts is no longer at this path")
          ? await openedOnce(page)
          : `the shelf says "${toast}", not that recall.ts is gone`;
      },
      data: {
        openNotice: { message: goneMessage(CODE_PLACE), tone: "failed" },
        view: codeView(codeItem("Code", "recall.ts — inset-shelf", CODE_PLACE)),
      },
      name: "item-code-gone",
    },
    {
      // No address opens a path with a colon as itself: the click shows it in its folder, and says so first.
      check: async (page) => {
        const source = await codeSource(page, "a:12.ts · inset-shelf");

        if (source?.button !== true) {
          return "a code file shown in its folder must still be a button";
        }

        return /\nShow in (?:Finder|Folder)$/u.test(source.title ?? "")
          ? null
          : `the tooltip is "${source.title}", which doesn't end with showing the file in its folder`;
      },
      data: {
        view: codeView(codeItem("Code", "a:12.ts — inset-shelf", CODE_COLON)),
      },
      name: "item-code-folder",
    },
    {
      act: async (page) => {
        await openMenuOn(page, 760);
      },
      check: async (page) => {
        const entries = await menuEntries(page);

        const show = entries.find((entry) =>
          /^Show in (?:Finder|Folder)/u.test(entry)
        );

        if (entries.some((entry) => entry.startsWith("Open in Code"))) {
          return `the menu offers ${JSON.stringify(entries)}: Code can't open this file by address`;
        }

        return show?.endsWith("⌘O") === true
          ? null
          : `the menu offers ${JSON.stringify(entries)}, with no "Show in Finder ⌘O"`;
      },
      data: {
        view: codeView(codeItem("Code", "a:12.ts — inset-shelf", CODE_COLON)),
      },
      name: "menu-code-folder",
    },
    {
      // Only an editor the shelf has a row for opens a file: any other app's item shows where it is from and opens nothing.
      check: async (page) => {
        const source = await codeSource(page, "recall.ts · inset-shelf");

        if (source === null) {
          return "no source line reads recall.ts · inset-shelf";
        }

        return source.button
          ? "an item from an app the shelf has no row for must not open a file"
          : null;
      },
      data: {
        view: codeView(
          codeItem("Zed", "recall.ts — inset-shelf", {
            ...CODE_PLACE,
            line: null,
          })
        ),
      },
      name: "item-code-unknown-app",
    },
    {
      // Main opens nothing for a file on a network share: its line says where the item is from and offers no click.
      check: async (page) => {
        const source = await codeSource(page, "a.ts · proj");

        if (source === null) {
          return "no source line reads a.ts · proj";
        }

        return source.button
          ? "an item whose file is on a network share must not offer to open it"
          : null;
      },
      data: {
        view: codeView(codeItem("Code", "a.ts — proj", CODE_SHARE)),
      },
      name: "item-code-share",
    },
    {
      act: async (page) => {
        await openMenuOn(page, 760);
      },
      check: async (page) => {
        const entries = await menuEntries(page);

        return entries.some((entry) =>
          /^(?:Open in Code|Show in (?:Finder|Folder))/u.test(entry)
        )
          ? `the menu offers ${JSON.stringify(entries)}: main opens nothing for a file on a network share`
          : null;
      },
      data: {
        view: codeView(codeItem("Code", "a.ts — proj", CODE_SHARE)),
      },
      name: "menu-code-share",
    },
    {
      act: async (page) => {
        await codeLink(page).click();
        await page.locator("[data-sonner-toast]").first().waitFor();
        await page.waitForTimeout(500);
      },
      check: async (page) => {
        const toast =
          (await page.locator("[data-sonner-toast]").first().textContent()) ??
          "";

        return toast.includes("so Inset tries to show it in its folder")
          ? await openedOnce(page)
          : `the shelf says "${toast}", not that Inset tries to show the file in its folder`;
      },
      data: {
        openNotice: {
          message: fellBackMessage(CODE_PLACE, "Code"),
          tone: "failed",
        },
        view: codeView(codeItem("Code", "recall.ts — inset-shelf", CODE_PLACE)),
      },
      name: "item-code-fell-back",
    },
  ] satisfies readonly StressScene[]
).map(stress);

const PlaceSchema = z.object({
  body: z.boolean(),
  field: z.boolean(),
  inDetails: z.boolean(),
  label: z.string(),
  row: z.string(),
  within: z.string(),
});

/** Holds every animation frame the page asks for until `releaseFrames`, so a key can land before a frame's handoff runs. */
const holdFrames = async (page: Page): Promise<void> => {
  await page.evaluate(`(() => {
    const held = [];
    const real = globalThis.requestAnimationFrame;

    globalThis.__releaseFrames = () => {
      globalThis.requestAnimationFrame = real;
      for (const run of held.splice(0)) run(performance.now());
    };
    globalThis.requestAnimationFrame = (run) => held.push(run);
  })()`);
};

/** Runs the frames `holdFrames` held, then waits for two more. */
const releaseFrames = async (page: Page): Promise<void> => {
  await page.evaluate(`new Promise((resolve) => {
    globalThis.__releaseFrames();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  })`);
};

/** Marks what has the keyboard, so a later look can tell whether it kept it, and names it. */
const markKeyboard = async (page: Page): Promise<string> =>
  String(
    await page.evaluate(`(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.dataset.tabbedTo = "";
      return active?.getAttribute("aria-label") || active?.tagName || "";
    })()`)
  );

const keptMark = async (page: Page): Promise<boolean> =>
  (await page.evaluate(
    "document.activeElement instanceof HTMLElement && document.activeElement.dataset.tabbedTo !== undefined"
  )) === true;

/** Where the keyboard is: a text field or not, the named part of details it sits in, and the list row. */
const keyboardPlace = async (page: Page) =>
  PlaceSchema.parse(
    await page.evaluate(() => {
      const active = document.activeElement;

      return {
        body: active === null || active === document.body,
        field:
          active instanceof HTMLTextAreaElement ||
          active instanceof HTMLInputElement ||
          (active instanceof HTMLElement && active.isContentEditable),
        inDetails: active?.closest("[data-details]") !== null,
        label: active?.getAttribute("aria-label") ?? "",
        row:
          active?.closest<HTMLElement>("[data-item-id]")?.dataset.itemId ?? "",
        within:
          active?.closest("section[aria-label]")?.getAttribute("aria-label") ??
          "",
      };
    })
  );

const placeText = (focus: z.infer<typeof PlaceSchema>): string =>
  focus.body
    ? "the page body"
    : `${focus.field ? "the text field " : ""}“${focus.label}” in “${focus.within}”`;

/**
 * Left with `key`, the field `place` in details keeps the keyboard on its
 * own place, off the text so the details' keys work: Tab goes on from there
 * to `next`, past the field and its place, Return types in it again, and a
 * second Esc goes back to the item's row.
 */
const keepsPlace = async (
  page: Page,
  key: string,
  place: string,
  next: string,
  field: () => Promise<void>
): Promise<string | null> => {
  const left = await keyboardPlace(page);

  if (left.body || left.field || !left.inDetails || left.within !== place) {
    return `${key} in ${place} left focus on ${placeText(left)}, not on ${place}'s place in details`;
  }

  await page.keyboard.press("Tab");

  const tabbed = await keyboardPlace(page);

  if (tabbed.label !== next) {
    return `Tab after ${key} in ${place} went to ${placeText(tabbed)}, not on to “${next}”`;
  }

  await field();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");

  const again = await keyboardPlace(page);

  if (!again.field || again.within !== place) {
    return `Return on ${place}'s place went to ${placeText(again)}, not back into ${place}`;
  }

  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Back to the list" }).waitFor({
    state: "hidden",
  });
  // Details put the keyboard back on the row a frame after they close.
  await page
    .waitForFunction(
      () => document.activeElement?.closest("[data-item-id]") !== null,
      null,
      { timeout: 1000 }
    )
    .catch(() => null);

  const back = await keyboardPlace(page);

  return back.row === ""
    ? `a second Esc from ${place} left focus on ${placeText(back)}, not on the item's row`
    : null;
};

/** Pin 1's label in details: a field of one line, as every pin label is. */
const pinLabelBox = (page: Page) =>
  page.getByRole("textbox", { exact: true, name: "Label for pin 1" });

/** The part of details pin 1's label is in: Pins, under the picture they mark. */
const pinsPart = async (page: Page): Promise<string> =>
  z
    .string()
    .parse(
      await pinLabelBox(page).evaluate(
        (box) =>
          box.closest("section[aria-label]")?.getAttribute("aria-label") ?? ""
      )
    );

const stepBox = (page: Page) =>
  page.getByRole("textbox", { exact: true, name: "Step 3" });

const descriptionBox = (page: Page) =>
  page.getByRole("textbox", { exact: true, name: "Description" });

/** ⌘F and words typed in the search field. */
const searchFor = async (page: Page, words: string): Promise<void> => {
  await page.evaluate(`globalThis.__emit("command", { kind: "find" })`);
  await page.waitForFunction(
    "document.activeElement?.getAttribute('aria-label') === 'Search the shelf'"
  );
  await page.keyboard.type(words);
};

/** Return on the selected words edits them, “Monday” becomes “Tuesday”, and Return ends the edit. */
/** Starts typing in the open item's words: Return in details; on the list, in its row, as main opens them after a capture. */
const startTyping = async (page: Page): Promise<void> => {
  if ((await page.locator("[data-details]").count()) > 0) {
    await page.keyboard.press("Enter");

    return;
  }

  await page.evaluate(
    "globalThis.__editOnRow(document.querySelector('[data-item-id][aria-current=true]')?.getAttribute('data-item-id'))"
  );
};

const unmatchWords = async (page: Page): Promise<void> => {
  await startTyping(page);
  await page.waitForFunction(
    "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
  );
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Book the movers for Tuesday");
  await page.keyboard.press("Enter");
};

/** A row has the keyboard after `key`, a frame after it is selected; else what went wrong. */
const rowFocus = async (
  page: Page,
  key: string,
  row: string | undefined
): Promise<string | null> => {
  await page.waitForTimeout(50);

  const place = await keyboardPlace(page);

  return place.row === row
    ? null
    : `${key} left focus on ${placeText(place)}${place.row === "" ? "" : ` in row ${place.row}`}, not on row ${String(row)}`;
};

/** A keyboard user never loses their place: a field left in details or in a row keeps the keyboard there, and ↓ goes from the search field to its results. */
const KEEPS_PLACE_SCENES: readonly Scene[] = [
  {
    // Return in a pin's label keeps the keyboard on the label's place, which shows where it is.
    act: async (page) => {
      await details(page, 11);
      await pinLabelBox(page).focus();
      await page.keyboard.type("Today: ");
      await page.keyboard.press("Enter");
    },
    check: async (page) =>
      await keepsPlace(
        page,
        "Return",
        await pinsPart(page),
        "Label for pin 2",
        async () => {
          await pinLabelBox(page).focus();
        }
      ),
    data: { view: shelfView() },
    name: "shelf-keeps-place-pin-label",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // The stop a field leaves the keyboard on is a button named for its field, so a screen reader says where the keyboard is, and pressing it types in the field again.
    act: async (page) => {
      await details(page, 11);
      await pinLabelBox(page).focus();
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const stop = await page.evaluate(() => {
        const active = document.activeElement;

        return {
          button: active instanceof HTMLButtonElement,
          name: active?.getAttribute("aria-label") ?? "",
        };
      });

      if (!stop.button || stop.name !== "Edit label for pin 1") {
        return `Return in pin 1's label left focus on ${stop.button ? "a button" : "an element"} named “${stop.name}”, not on a button named “Edit label for pin 1”`;
      }

      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.click();
        }
      });

      const again = await keyboardPlace(page);

      return again.field && again.label === "Label for pin 1"
        ? null
        : `pressing “Edit label for pin 1” left focus on ${placeText(again)}, not in pin 1's label`;
    },
    data: { view: shelfView() },
    name: "shelf-keeps-place-named-stop",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await stepBox(page).focus();
      await page.keyboard.press("Escape");
    },
    check: async (page) =>
      await keepsPlace(
        page,
        "Esc",
        "Next steps",
        "Book the lift for the delivery day",
        async () => {
          await stepBox(page).focus();
        }
      ),
    data: { view: shelfView() },
    name: "shelf-keeps-place-step",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await descriptionBox(page).focus();
      await page.keyboard.press("Escape");
    },
    check: async (page) =>
      await keepsPlace(
        page,
        "Esc",
        "Description",
        "Ask Rieder whether 21 November is possible",
        async () => {
          await descriptionBox(page).focus();
        }
      ),
    data: { view: shelfView() },
    name: "shelf-keeps-place-description",
    page: "shelf",
  },
  {
    // A step not typed yet goes as Esc leaves it; the keyboard waits on Add step, which made it.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: "Add step" }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 6"
      );
      await page.keyboard.press("Escape");
    },
    check: async (page) => {
      const left = await keyboardPlace(page);

      const onAdd = await page
        .getByRole("button", { name: "Add step" })
        .evaluate((button) => button === document.activeElement);

      const steps = await page
        .getByRole("textbox", { name: /^Step \d/u })
        .count();

      return onAdd && steps === 5
        ? null
        : `Esc in a step not typed yet left focus on ${placeText(left)} with ${steps} steps, not on Add step with the blank step gone`;
    },
    data: { view: shelfView() },
    name: "shelf-keeps-place-blank-step",
    page: "shelf",
  },
  {
    // A step that held words and was cleared stays as Esc leaves it, so the keyboard waits on its row, where Return types in it again and ⌘Z brings its words back.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("textbox", { name: "Step 1" }).focus();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.press("Backspace");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const left = await page.evaluate(() => ({
        row:
          (document.activeElement?.matches("[data-place-stop]") ?? false) &&
          document.activeElement?.closest("li[data-field-place]") !== null,
        within:
          document.activeElement
            ?.closest("section[aria-label]")
            ?.getAttribute("aria-label") ?? "",
      }));

      const steps = await page
        .getByRole("textbox", { name: /^Step \d/u })
        .count();

      if (!left.row || left.within !== "Next steps" || steps !== 5) {
        return `Esc in a cleared step left focus ${left.row ? "on a step's row" : "off its row"} in “${left.within}” with ${steps} steps, not on its row with the step kept`;
      }

      await page.keyboard.press("Enter");
      await page.keyboard.press("ControlOrMeta+Z");
      await page.waitForTimeout(150);

      const words = await page.evaluate(() =>
        document.activeElement instanceof HTMLTextAreaElement
          ? document.activeElement.value
          : null
      );

      return words === null || words === ""
        ? `Return then ⌘Z on a cleared step's row left ${words === null ? "the keyboard out of the step" : "the step blank"}, not its words back`
        : null;
    },
    data: { view: shelfView() },
    name: "shelf-keeps-place-cleared-step",
    page: "shelf",
  },
  {
    // A text item's words in details, edited with Return and left with Return.
    act: async (page) => {
      await details(page, 12);
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
      );
      await page.keyboard.press("End");
      await page.keyboard.type(" today");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const left = await keyboardPlace(page);

      if (left.body || left.field || !left.inDetails) {
        return `Return in a text item's words left focus on ${placeText(left)}, not on its words in details`;
      }

      await page.keyboard.press("Tab");

      const tabbed = await keyboardPlace(page);

      if (!tabbed.inDetails || tabbed.label === "Back to the list") {
        return `Tab after editing the words went to ${placeText(tabbed)}, not on from them`;
      }

      return null;
    },
    data: { view: shelfView() },
    name: "shelf-keeps-place-words",
    page: "shelf",
  },
  {
    // The words edited in the list's row and left with Return: the row keeps the keyboard.
    act: async (page) => {
      await editOnRow(page, 12);
      await page.waitForFunction(
        "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
      );
      await page.keyboard.press("End");
      await page.keyboard.type(" today");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const left = await keyboardPlace(page);

      return left.row === uuid(12) && !left.field
        ? null
        : `Return in a row's words left focus on ${placeText(left)}, not on the row`;
    },
    data: { view: shelfView() },
    name: "shelf-keeps-place-row-words",
    page: "shelf",
  },
  {
    // A picture's words edited in its row and left with Return: the row keeps the keyboard.
    act: async (page) => {
      await editOnRow(page, 11);
      await page.waitForFunction(
        "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
      );
      await page.keyboard.type(" today");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const left = await keyboardPlace(page);

      return left.row === uuid(11) && !left.field
        ? null
        : `Return in a picture's words in its row left focus on ${placeText(left)}, not on the row`;
    },
    data: { view: shelfView() },
    name: "shelf-keeps-place-row-note",
    page: "shelf",
  },
  {
    // A selection dragged out of the shelf carries the HTML it was copied with while its words are the captured ones, and the words as shown once they changed.
    check: async (page) => {
      const dragged = z
        .array(z.object({ html: z.string(), text: z.string() }))
        .parse(
          await page.evaluate(
            (ids) =>
              ids.map((id) => {
                const row = document.querySelector(`[data-item-id="${id}"]`);

                const source =
                  row?.closest("[draggable=true]") ??
                  row?.querySelector("[draggable=true]");

                const carried = new DataTransfer();

                source?.dispatchEvent(
                  new DragEvent("dragstart", {
                    bubbles: true,
                    cancelable: true,
                    dataTransfer: carried,
                  })
                );
                source?.dispatchEvent(
                  new DragEvent("dragend", { bubbles: true })
                );

                return {
                  html: carried.getData("text/html"),
                  text: carried.getData("text/plain"),
                };
              }),
            [uuid(60), uuid(61)]
          )
        );

      const [captured, edited] = dragged;

      if (
        captured?.html !== "<b>Bold</b> plan" ||
        captured.text !== "Bold plan"
      ) {
        return `A captured selection dragged out as ${JSON.stringify(captured)}, not with the HTML it was copied with`;
      }

      return edited?.text === "Bold plan, edited" &&
        edited.html !== "" &&
        !edited.html.includes("<b>")
        ? null
        : `An edited selection dragged out as ${JSON.stringify(edited)}, not as its words now read`;
    },
    data: {
      view: {
        ...shelfView(),
        doc: {
          ...DOC,
          items: [
            {
              ...base(60, 20),
              captured: "Bold plan",
              html: "<b>Bold</b> plan",
              links: [],
              text: "Bold plan",
              via: "selection",
            },
            {
              ...base(61, 10),
              captured: "Bold plan",
              capturedHtml: "<b>Bold</b> plan",
              html: null,
              links: [],
              text: "Bold plan, edited",
              via: "selection",
            },
          ],
        },
      },
    },
    name: "shelf-drag-out-copied-html",
    page: "shelf",
  },
  ...(
    [
      { label: "Edit item", n: 12, what: "words" },
      { label: "Edit item", n: 11, what: "note" },
    ] as const
  ).map(({ label, n, what }) => ({
    // Return in a row's ${what}, then Tab before the next frame: the keyboard stays where Tab took it, and the row's handoff doesn't take it back.
    act: async (page: Page) => {
      await editOnRow(page, n);
      await page.waitForFunction(
        `document.activeElement?.getAttribute('aria-label') === '${label}'`
      );
      await page.keyboard.type(" today");
      await holdFrames(page);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
    },
    check: async (page: Page) => {
      const tabbed = await markKeyboard(page);

      await releaseFrames(page);

      if (await keptMark(page)) {
        return null;
      }

      const left = await keyboardPlace(page);

      return `Tab after Return in a row's ${what} went to “${tabbed}”, then the row's handoff moved it to ${placeText(left)}`;
    },
    data: { view: shelfView() },
    name: `shelf-keeps-place-row-${what}-tab`,
    page: "shelf" as const,
  })),
  {
    // ⌘F, a word, ↓ selects the first result and → opens it, as the list's own keys do.
    act: async (page) => {
      await page.evaluate(`globalThis.__emit("command", { kind: "find" })`);
      await page.getByRole("textbox", { name: "Search the shelf" }).waitFor();
      await page.waitForFunction(
        "document.activeElement?.getAttribute('aria-label') === 'Search the shelf'"
      );
      await page.keyboard.type("the");
      await page.keyboard.press("ArrowDown");
    },
    check: async (page) => {
      const first = await page
        .locator("[data-item-id]")
        .first()
        .getAttribute("data-item-id");

      const current = await page
        .locator('[data-item-id][aria-current="true"]')
        .getAttribute("data-item-id", { timeout: 1000 })
        .catch(() => null);

      if (first === null || current !== first) {
        return `↓ from the search selected ${String(current)}, not the first result ${String(first)}`;
      }

      await page.keyboard.press("ArrowRight");

      const back = page.getByRole("button", { name: "Back to the list" });
      const opened = await back.isVisible();

      // The shelf no longer reports its selection to main, so the item the details opened on is the one the list selects once they close.
      if (opened) {
        await back.click();
      }

      const shown = await page
        .locator('[data-item-id][aria-current="true"]')
        .getAttribute("data-item-id", { timeout: 1000 })
        .catch(() => null);

      return opened && shown === first
        ? null
        : `→ after ↓ from the search opened ${opened ? String(shown) : "nothing"}, not ${first}`;
    },
    data: { view: shelfView() },
    name: "shelf-search-down-to-results",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Items picked before a search let go once ↓ selects the first result, so Delete then removes only that one.
    act: async (page) => {
      await select(page, 12);
      await page.evaluate(
        `globalThis.__emit("command", { kind: "selectAll" })`
      );
      await searchFor(page, "the");
      await page.keyboard.press("ArrowDown");
    },
    check: async (page) => {
      const shown = await page.locator("[data-item-id]").count();

      await page.keyboard.press("Delete");

      const removed = await removes(page);

      return shown > 1 && removed === 1
        ? null
        : `Delete after ↓ from the search removed ${removed} of the ${shown} results, not only the first`;
    },
    data: { view: shelfView() },
    name: "shelf-search-down-drops-picks",
    page: "shelf",
  },
  {
    // ↓ from the search gives the keyboard to the first result's row, and the list's own ↓ and ↑ carry it on, so Tab goes on from the result, not from the search.
    act: async (page) => {
      await searchFor(page, "the");
      await page.keyboard.press("ArrowDown");
    },
    check: async (page) => {
      const results = await page
        .locator("[data-item-id]")
        .evaluateAll((rows) => rows.map((row) => row.dataset.itemId ?? ""));

      const fromSearch = await rowFocus(page, "↓ from the search", results[0]);

      if (fromSearch !== null) {
        return fromSearch;
      }

      await page.keyboard.press("ArrowDown");

      const down = await rowFocus(page, "↓", results[1]);

      if (down !== null) {
        return down;
      }

      await page.keyboard.press("ArrowUp");

      const up = await rowFocus(page, "↑", results[0]);

      if (up !== null) {
        return up;
      }

      await page.keyboard.press("Tab");

      const tabbed = await page.evaluate(() => ({
        header: document.activeElement?.closest("header") !== null,
        row:
          document.activeElement?.closest<HTMLElement>("[data-item-id]")
            ?.dataset.itemId ?? "",
      }));

      return tabbed.row === results[0] && !tabbed.header
        ? null
        : `Tab after ↓ from the search went to ${tabbed.header ? "the search bar" : `row “${tabbed.row}”`}, not on from the first result`;
    },
    data: { view: shelfView() },
    name: "shelf-search-down-focuses-result",
    page: "shelf",
  },
  {
    // Tab or a click right after ↓ from the search, before the result's row is drawn, keeps the keyboard where it went: the row doesn't take it back a frame on.
    act: async (page) => {
      await searchFor(page, "the");
    },
    check: async (page) => {
      // ↓ and the Tab after it in one task, so no frame comes between them.
      await page.evaluate(() => {
        document
          .querySelector('[aria-label="Search the shelf"]')
          ?.dispatchEvent(
            new KeyboardEvent("keydown", {
              bubbles: true,
              cancelable: true,
              key: "ArrowDown",
            })
          );
        document
          .querySelector<HTMLElement>('[aria-label="Clear Search"]')
          ?.focus();
      });
      await page.waitForTimeout(100);

      const kept = await page.evaluate(() => {
        const active = document.activeElement;

        return {
          clear: active?.getAttribute("aria-label") === "Clear Search",
          row:
            active?.closest<HTMLElement>("[data-item-id]")?.dataset.itemId ??
            "",
          selected:
            document.querySelector<HTMLElement>(
              '[data-item-id][aria-current="true"]'
            )?.dataset.itemId ?? "",
        };
      });

      const first = await page
        .locator("[data-item-id]")
        .first()
        .getAttribute("data-item-id");

      if (kept.selected !== first) {
        return `↓ from the search selected “${kept.selected}”, not the first result “${String(first)}”`;
      }

      return kept.clear
        ? null
        : `Tab right after ↓ from the search went to Clear Search, then a frame on to row “${kept.row}”`;
    },
    data: { view: shelfView() },
    name: "shelf-search-down-yields-to-tab",
    page: "shelf",
  },
  {
    // An edit in the row that takes away the search's match: the row leaves the results, and the keyboard goes back to the search.
    act: async (page) => {
      await searchFor(page, "monday");
      await page.keyboard.press("ArrowDown");
      await unmatchWords(page);
    },
    check: async (page) => {
      await page.waitForTimeout(100);

      const left = await keyboardPlace(page);

      return left.label === "Search the shelf"
        ? null
        : `Return after an edit that left the search's results put focus on ${placeText(left)}, not on the search`;
    },
    data: { view: shelfView() },
    name: "shelf-keeps-place-unmatched-row",
    page: "shelf",
  },
  {
    // The same edit in details: Return edits the words again, and Esc back to the list gives the keyboard to the search.
    act: async (page) => {
      await searchFor(page, "monday");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowRight");
      await page.getByRole("button", { name: "Back to the list" }).waitFor();
      await unmatchWords(page);
    },
    check: async (page) => {
      await page.waitForTimeout(100);
      await page.keyboard.press("Enter");
      // The editor takes the keyboard once it is drawn.
      await page
        .waitForFunction(
          "document.activeElement?.getAttribute('aria-label') === 'Edit item'",
          null,
          { timeout: 1000 }
        )
        .catch(() => null);

      const again = await keyboardPlace(page);

      if (again.label !== "Edit item") {
        return `Return on the words in details after an edit that left the search's results went to ${placeText(again)}, not into the words`;
      }

      await page.keyboard.press("Escape");
      await page.waitForTimeout(100);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(100);

      const back = await keyboardPlace(page);

      return back.label === "Search the shelf"
        ? null
        : `Esc from details on an item that left the search's results put focus on ${placeText(back)}, not on the search`;
    },
    data: { view: shelfView() },
    name: "shelf-keeps-place-unmatched-details",
    page: "shelf",
  },
  {
    // A file's note edited in its row so it no longer matches: the row leaves the results, and the keyboard goes back to the search.
    act: async (page) => {
      await searchFor(page, "pallets");
      await page.keyboard.press("ArrowDown");
      await startTyping(page);
      await page.waitForFunction(
        "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
      );
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("Crates for the move");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      await page.waitForTimeout(100);

      const left = await keyboardPlace(page);

      return left.label === "Search the shelf"
        ? null
        : `Return after a note edit that left the search's results put focus on ${placeText(left)}, not on the search`;
    },
    data: {
      view: shelfView({
        ...DOC,
        items: ITEMS.map((each) =>
          each.id === uuid(13)
            ? {
                ...each,
                ...cameWith("Floor plan, level 3\nPallets for the move"),
              }
            : each
        ),
      }),
    },
    name: "shelf-keeps-place-unmatched-note",
    page: "shelf",
  },
  {
    // The row's edit with main's view arriving after Return gave the row the keyboard: the row leaves the results then, and the keyboard still goes back to the search.
    act: async (page) => {
      await searchFor(page, "monday");
      await page.keyboard.press("ArrowDown");
      await unmatchWords(page);
    },
    check: async (page) => {
      // Main's view arrives 250 ms after the edit (`echo: "later"`).
      await page.waitForTimeout(500);

      const left = await keyboardPlace(page);

      return left.label === "Search the shelf"
        ? null
        : `Return after an edit whose view left the search's results late put focus on ${placeText(left)}, not on the search`;
    },
    data: { echo: "later", view: shelfView() },
    name: "shelf-keeps-place-unmatched-row-late",
    page: "shelf",
  },
  {
    // The note's edit with main's view arriving after Return gave the row the keyboard.
    act: async (page) => {
      await searchFor(page, "pallets");
      await page.keyboard.press("ArrowDown");
      await startTyping(page);
      await page.waitForFunction(
        "document.activeElement?.getAttribute('aria-label') === 'Edit item'"
      );
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("Crates for the move");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      await page.waitForTimeout(500);

      const left = await keyboardPlace(page);

      return left.label === "Search the shelf"
        ? null
        : `Return after a note edit whose view left the search's results late put focus on ${placeText(left)}, not on the search`;
    },
    data: {
      echo: "later",
      view: shelfView({
        ...DOC,
        items: ITEMS.map((each) =>
          each.id === uuid(13)
            ? {
                ...each,
                ...cameWith("Floor plan, level 3\nPallets for the move"),
              }
            : each
        ),
      }),
    },
    name: "shelf-keeps-place-unmatched-note-late",
    page: "shelf",
  },
  {
    // Tab on to Show details in the same row while main's view is held: when it arrives, past two seconds, and takes the row out of the results, the keyboard goes to the search.
    act: async (page) => {
      await searchFor(page, "monday");
      await page.keyboard.press("ArrowDown");
      await unmatchWords(page);
      // Return hands the keyboard to the row a frame on.
      await page.waitForFunction(
        "document.activeElement?.closest('[data-row-keys]') !== null"
      );
      await page.keyboard.press("Tab");
    },
    check: async (page) => {
      const tabbed = await keyboardPlace(page);

      await page.waitForTimeout(2300);
      await page.evaluate("globalThis.__releaseViews()");
      await page.waitForTimeout(100);

      const left = await keyboardPlace(page);

      return tabbed.label === "Show details" &&
        left.label === "Search the shelf"
        ? null
        : `Tab went to ${placeText(tabbed)}, and when the view left the search's results focus was on ${placeText(left)}, not on the search`;
    },
    data: { echo: "held", view: shelfView() },
    name: "shelf-keeps-place-unmatched-row-tabbed",
    page: "shelf",
  },
  {
    // Delete on Show details acts on nothing, so the row keeps watching: when main's held view takes the row out of the results, the keyboard goes to the search.
    act: async (page) => {
      await searchFor(page, "monday");
      await page.keyboard.press("ArrowDown");
      await unmatchWords(page);
      await page.waitForFunction(
        "document.activeElement?.closest('[data-row-keys]') !== null"
      );
      await page.keyboard.press("Tab");
      await page.keyboard.press("Delete");
    },
    check: async (page) => {
      const pressed = await keyboardPlace(page);

      await page.evaluate("globalThis.__releaseViews()");
      await page.waitForTimeout(100);

      const left = await keyboardPlace(page);
      const removed = await removes(page);

      return pressed.label === "Show details" &&
        removed === 0 &&
        left.label === "Search the shelf"
        ? null
        : `Delete on ${placeText(pressed)} removed ${removed} rows, and when the view left the search's results focus was on ${placeText(left)}, not on the search`;
    },
    data: { echo: "held", view: shelfView() },
    name: "shelf-keeps-place-unmatched-row-tabbed-delete",
    page: "shelf",
  },
  {
    // Focus moved out of the row before main's view takes the row away stays where it went.
    act: async (page) => {
      await searchFor(page, "monday");
      await page.keyboard.press("ArrowDown");
      await unmatchWords(page);
      await page.getByRole("button", { name: "Clear Search" }).focus();
    },
    check: async (page) => {
      await page.evaluate("globalThis.__releaseViews()");
      await page.waitForTimeout(100);

      const kept = await keyboardPlace(page);

      return kept.label === "Clear Search"
        ? null
        : `focus moved to Clear Search, and the view that left the search's results put it on ${placeText(kept)}`;
    },
    data: { echo: "held", view: shelfView() },
    name: "shelf-keeps-place-unmatched-row-left",
    page: "shelf",
  },
  {
    // ↓ to a row and Delete twice, with main's view arriving late as over IPC: each Delete removes a row, which leaves the shelf, and the keyboard goes on to the next row in between, not to the search or the page.
    act: async (page) => {
      await select(page, 10);
      await page.keyboard.press("ArrowDown");
      // ↓ hands the keyboard to the row a frame on.
      await page.waitForFunction(
        "document.activeElement?.closest('[data-row-keys]') !== null"
      );
      await page.keyboard.press("Delete");
      await page.waitForTimeout(400);
    },
    check: async (page) => {
      const after = await keyboardPlace(page);
      const [first] = await removedRows(page);
      const firstLeft = first !== undefined && (await rowLeft(page, first));

      await page.keyboard.press("Delete");
      await page.waitForTimeout(400);

      const removed = await removedRows(page);
      const [, second] = removed;
      const secondLeft = second !== undefined && (await rowLeft(page, second));

      if (!firstLeft || !secondLeft) {
        return `two Deletes asked to remove ${JSON.stringify(removed)}; the first row ${firstLeft ? "left" : "stayed on"} the shelf and the second ${secondLeft ? "left" : "stayed"}`;
      }

      // The keyboard went on to another row once the first left, and the second Delete removed that one.
      return removed.length === 2 &&
        after.row !== "" &&
        after.row !== first &&
        after.row === second
        ? null
        : `after the first Delete focus was on ${placeText(after)}, row "${after.row}"; two Deletes asked to remove ${JSON.stringify(removed)}`;
    },
    data: { echo: "later", view: shelfView() },
    name: "shelf-keeps-place-delete-twice",
    page: "shelf",
  },
  {
    // ↓ to a row and A twice, with main's view arriving late as over IPC: each A archives a row, which leaves the shelf, the keyboard goes on to another row in between, and no "a" lands in the search or the note field.
    act: async (page) => {
      await select(page, 10);
      await page.keyboard.press("ArrowDown");
      // ↓ hands the keyboard to the row a frame on.
      await page.waitForFunction(
        "document.activeElement?.closest('[data-row-keys]') !== null"
      );
      await page.keyboard.press("a");
      await page.waitForTimeout(400);
    },
    check: async (page) => {
      const after = await keyboardPlace(page);
      const [first] = await archivedRows(page);
      const firstLeft = first !== undefined && (await rowLeft(page, first));

      await page.keyboard.press("a");
      await page.waitForTimeout(400);

      const archived = await archivedRows(page);
      const [, second] = archived;
      const secondLeft = second !== undefined && (await rowLeft(page, second));

      // The search, the note field and any other field that took a typed "a".
      const typed = String(
        await page.evaluate(
          "JSON.stringify([...document.querySelectorAll('input, textarea, [contenteditable]')].flatMap((field) => { const text = ('value' in field ? field.value : field.textContent ?? '').trim(); return text === 'a' || text === 'aa' ? [text] : []; }))"
        )
      );

      if (!firstLeft || !secondLeft) {
        return `two As asked to archive ${JSON.stringify(archived)}; the first row ${firstLeft ? "left" : "stayed on"} the shelf and the second ${secondLeft ? "left" : "stayed"}`;
      }

      // The keyboard went on to another row once the first left, and the second A archived that one.
      return archived.length === 2 &&
        typed === "[]" &&
        after.row !== "" &&
        after.row !== first &&
        after.row === second
        ? null
        : `after the first A focus was on ${placeText(after)}, row "${after.row}"; two As asked to archive ${JSON.stringify(archived)} and typed ${typed}`;
    },
    data: { echo: "later", view: shelfView() },
    name: "shelf-keeps-place-archive-twice",
    page: "shelf",
  },
];

/** The settings window's view: nothing changed, on a build of `version`. */
const settingsView = (version: string, channelCanChange = true) => ({
  channelCanChange,
  openAtLogin: false,
  permissions: { accessibility: true, screen: false },
  settings: {
    chatLookups: false,
    iconIn: "dockAndMenuBar",
    markDoneOnCopy: false,
    recall: true,
    screenshotCards: false,
    shortcuts: {},
    updateChannel: null,
  },
  tips: true,
  version,
});

/** What the update channel's select shows. */
const channelShown = async (page: Page, channel: string) => {
  const shown = await page
    .getByRole("combobox", { name: "Update channel" })
    .textContent();

  return shown?.trim() === channel
    ? null
    : `the update channel shows “${shown ?? ""}”, not “${channel}”`;
};

// Quick Capture and the shelf's note field: pictures waiting beside a note, and the fields saved with it

/** A screenshot's thumbnail, drawn inline: a window with a title bar and two lines. */
const SHOT_THUMB = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="224" height="140"><rect width="224" height="140" fill="#f4f6fb"/><rect width="224" height="22" fill="#2f7d4f"/><rect x="16" y="40" width="150" height="10" rx="3" fill="#1d1d1f"/><rect x="16" y="62" width="190" height="8" rx="3" fill="#c9ccd6"/><rect x="16" y="80" width="170" height="8" rx="3" fill="#c9ccd6"/></svg>'
)}`;

const WAITING_SHOT = {
  heightPx: 900,
  id: "shot-1",
  thumbUrl: SHOT_THUMB,
  widthPx: 1440,
};

const CAPTURE_KEYS = {
  attachFiles: "Shift+CommandOrControl+U",
  description: "CommandOrControl+D",
  due: "Shift+CommandOrControl+D",
  newDrawing: "Alt+CommandOrControl+N",
  newWindowLink: "Shift+CommandOrControl+L",
  steps: "Shift+CommandOrControl+S",
  takeScreenshot: "Shift+CommandOrControl+P",
  toggleShelf: "DoubleShift",
};

/** A draft Quick Capture comes back with, as main sends it. */
interface CaptureDraftFixture {
  readonly attachments: readonly (typeof WAITING_SHOT)[];
  readonly details: { readonly description: string } | null;
  readonly text: string;
}

const captureView = (draft?: CaptureDraftFixture): object => {
  const view = {
    activeSectionId: OFFICE,
    sections: DOC.sections,
    selection: null,
    seq: 1,
    shortcuts: CAPTURE_KEYS,
  };

  return draft === undefined ? view : { ...view, draft };
};

/** What Double Shift says when another app held the clipboard (src/main/selection-problem.ts). */
const CLIPBOARD_BUSY =
  "Another app was using the clipboard, so your selection wasn't copied. Try again.";

const SubmitSchema = z.object({ section: z.unknown(), text: z.string() });

/** The first note Quick Capture handed to main to save, or null before one. */
const submitted = async (
  page: Page
): Promise<z.infer<typeof SubmitSchema> | null> => {
  const sent = await calls(page);
  const first = sent.find((one) => one.call === "submit");

  return first === undefined ? null : SubmitSchema.parse(first.arg);
};

/** "+ > Next Steps" in a note field: the step takes focus once the menu has closed, and keeps it. */
const typeFirstStep = async (
  page: Page,
  note: string | RegExp
): Promise<void> => {
  await page.getByRole("button", { exact: true, name: "Add" }).click();
  await page.getByRole("menuitem", { name: /^Next Steps/u }).click();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "Step 1"
  );
  await page.keyboard.type("Send to Anna");
  await page.getByRole("textbox", { name: note }).click();
  await page.keyboard.type("Login bug #In");
};

const firstStepCheck = async (page: Page): Promise<string | null> => {
  const value = await page
    .getByRole("textbox", { name: "Step 1" })
    .inputValue();

  return value === "Send to Anna"
    ? null
    : `the first step holds “${value}”: typing must stay in the step once it has focus`;
};

/** The settings window's calls to main, by name. */
const settingsCalls = async (page: Page): Promise<string[]> => {
  const sent = await calls(page);

  return sent.map((entry) => entry.call);
};

const SETTINGS_SCENES: readonly Scene[] = [
  {
    // Esc closes Settings, as its × does; an open menu in it closes first.
    act: async (page) => {
      await page.getByRole("combobox", { name: "Show app icon in" }).click();
      await page.getByRole("listbox").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("listbox").waitFor({ state: "hidden" });
    },
    check: async (page) => {
      const menuEsc = await settingsCalls(page);

      if (menuEsc.includes("close")) {
        return `Esc in the open icon menu closed Settings (${JSON.stringify(menuEsc)})`;
      }

      await page.keyboard.press("Escape");

      const closed = await settingsCalls(page);

      return closed.includes("close")
        ? null
        : `Esc in Settings sent ${JSON.stringify(closed)}, not close`;
    },
    data: { view: settingsView("0.1.0") },
    name: "settings-escape-closes",
    page: "settings",
    platforms: ["macos"],
  },
];

// One visual system: contrast on the colours the page paints, and the shared field, card and menu looks

const RgbaSchema = z.array(z.number()).length(4);

const PaintedSchema = z.object({
  ink: RgbaSchema,
  layers: z.array(z.object({ fill: RgbaSchema, opacity: z.number() })),
});

type Rgba = z.infer<typeof RgbaSchema>;

const mix = (under: Rgba, over: Rgba, alpha: number): Rgba => [
  ...[0, 1, 2].map(
    (channel) =>
      (over[channel] ?? 0) * alpha + (under[channel] ?? 0) * (1 - alpha)
  ),
  1,
];

const luminance = (color: Rgba): number => {
  const [r = 0, g = 0, b = 0] = color.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  );

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * The WCAG contrast of an element's colour (its words, or an icon drawn in
 * currentColor) against what is painted behind it. The browser parses each
 * colour; they are composited from the root down: every background,
 * translucent or not, and every ancestor's opacity, which blends its whole
 * subtree. A backdrop blur is left out: the material behind the shelf is a
 * flat stand-in here.
 */
const contrastOf = async (locator: Locator): Promise<number> => {
  const { ink, layers } = PaintedSchema.parse(
    await locator.evaluate((element) => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });

      if (context === null) {
        throw new Error("no 2D canvas");
      }

      canvas.width = 1;
      canvas.height = 1;

      const rgba = (css: string): number[] => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = css;
        context.fillRect(0, 0, 1, 1);

        return [...context.getImageData(0, 0, 1, 1).data].map((n) => n / 255);
      };

      const chain: Element[] = [];

      for (
        let node: Element | null = element;
        node !== null;
        node = node.parentElement
      ) {
        chain.unshift(node);
      }

      return {
        ink: rgba(getComputedStyle(element).color),
        layers: chain.map((node) => {
          const style = getComputedStyle(node);

          return {
            fill: rgba(style.backgroundColor),
            opacity: Number(style.opacity),
          };
        }),
      };
    })
  );

  // Each layer paints its fill, then what it holds, and blends the lot over its backdrop at its opacity.
  const paint = (index: number, backdrop: Rgba, words: boolean): Rgba => {
    const layer = layers[index];

    if (layer === undefined) {
      return words ? mix(backdrop, ink, ink[3] ?? 0) : backdrop;
    }

    const inner = paint(
      index + 1,
      mix(backdrop, layer.fill, layer.fill[3] ?? 0),
      words
    );

    return mix(backdrop, inner, layer.opacity);
  };

  const white = [1, 1, 1, 1];
  const words = luminance(paint(0, white, true));
  const behind = luminance(paint(0, white, false));

  return (Math.max(words, behind) + 0.05) / (Math.min(words, behind) + 0.05);
};

/** Words need 4.5:1; an icon, chip or border that alone marks a control needs 3:1 (WCAG 2.2 AA). */
const WORDS_CONTRAST = 4.5;
const MARK_CONTRAST = 3;

interface ContrastPair {
  readonly what: string;
  readonly at: Locator;
  readonly min: number;
}

/** Measures each pair and prints it; what reads too faintly, or null. */
const legible = async (
  pairs: readonly ContrastPair[]
): Promise<string | null> => {
  const faint: string[] = [];

  for (const { at, min, what } of pairs) {
    // oxlint-disable-next-line no-await-in-loop -- one element at a time, in order.
    const ratio = await contrastOf(at);

    console.log(`  contrast ${what}: ${ratio.toFixed(2)} (needs ${min})`);

    if (ratio < min) {
      faint.push(`${what} ${ratio.toFixed(2)}:1 < ${min}:1`);
    }
  }

  return faint.length === 0 ? null : `too faint: ${faint.join(", ")}`;
};

const StyleSchema = z.object({
  paddingLeft: z.string(),
  radius: z.string(),
});

const styleOf = async (locator: Locator) =>
  StyleSchema.parse(
    await locator.evaluate((element) => {
      const style = getComputedStyle(element);

      return {
        paddingLeft: style.paddingLeft,
        radius: style.borderTopLeftRadius,
      };
    })
  );

/** The field radius and inset every typed-in-place field shares (textarea.tsx IN_PLACE, row-look.ts EDITING). */
const FIELD_RADIUS = "8px";
const FIELD_INSET = "6px";

/** Every entry of the open menu shows an icon before its words. */
const menuHasIcons = async (page: Page): Promise<string | null> => {
  const bare = await page
    .getByRole("menuitem")
    .evaluateAll((entries) =>
      entries
        .filter((entry) => entry.querySelector("svg") === null)
        .map((entry) => entry.textContent.trim())
    );

  return bare.length === 0
    ? null
    : `menu entries without an icon: ${bare.join(", ")}`;
};

/** A destructive menu entry: its words and its mark in the destructive red, still legible on the menu. */
const inRed = async (entry: Locator): Promise<string | null> => {
  const ink = await entry.evaluate((element) => {
    const probe = document.createElement("span");

    probe.style.color = "var(--destructive)";
    element.append(probe);

    const red = getComputedStyle(probe).color;

    probe.remove();

    const mark = element.querySelector("svg");

    return {
      mark: mark === null ? null : getComputedStyle(mark).color,
      red,
      words: getComputedStyle(element).color,
    };
  });

  if (ink.words !== ink.red || ink.mark !== ink.red) {
    return `the entry must be in the destructive red, words and mark: ${JSON.stringify(ink)}`;
  }

  return await legible([
    { at: entry, min: WORDS_CONTRAST, what: "the destructive entry" },
  ]);
};

/** The picker's action row holds its buttons and nothing else: no line explains them. */
const bareActionRow = async (page: Page): Promise<string | null> => {
  const footer = page.locator("footer");
  const words = (await footer.textContent()) ?? "";

  const labels = await footer.getByRole("button").allTextContents();
  const buttons = labels.join("");

  return words === buttons
    ? null
    : `the action row reads “${words}”, more than its buttons “${buttons}”`;
};

const QUOTE_MORE = `More for ${QUOTE_WINDOW}`;

const POLISH_SCENES: readonly Scene[] = [
  {
    // A capture's notice is one button that opens the shelf, with no Why: the capture keys pressed again while it shows do what they always do. Pointing at it tints it.
    check: async (page) => {
      const buttons = await page.getByRole("button").allTextContents();

      if (buttons.length !== 1) {
        return `a capture's notice must be one button, with no Why: ${JSON.stringify(buttons)}`;
      }

      const notice = page.getByRole("button", { name: /^Saved to Test/u });
      const rest = await inkOf(notice);

      await notice.hover();
      await page.waitForTimeout(200);

      const tinted = await inkOf(notice);

      await page.mouse.move(1, 1);

      if (tinted.fill === rest.fill) {
        return `pointing at the notice must tint it: ${rest.fill}`;
      }

      const faint = await legible([
        { at: notice.locator("span"), min: WORDS_CONTRAST, what: "the words" },
        {
          at: notice.locator("svg").first(),
          min: MARK_CONTRAST,
          what: "the tick",
        },
      ]);

      if (faint !== null) {
        return faint;
      }

      await notice.click();

      const sent = await callsTo(page, ["open"]);

      return isDeepStrictEqual(sent, [{ arg: 1, call: "open" }])
        ? null
        : `a click must open the shelf at the item: ${JSON.stringify(sent)}`;
    },
    data: {
      view: {
        corner: "bottom-right",
        kind: "notice",
        seq: 1,
        title: "Saved to Test",
        tone: "done",
      },
    },
    name: "polish-pill-capture",
    page: "toast",
    platforms: ["macos", "windows"],
  },
  {
    // From here, on: the search says from:here once, the chip marks it in the pin's tint and takes it off, and nothing in the field is faint.
    check: async (page) => {
      const chip = page.getByRole("button", { name: /from here$/u });
      const filter = page.getByRole("button", { exact: true, name: "Filter" });

      const words = ((await chip.textContent()) ?? "").trim();

      const clears = await page
        .getByRole("button", { name: "Clear Search" })
        .isVisible();

      if (words !== "" || clears) {
        return `on, the chip must not repeat the filter in words (“${words}”) and only it takes the filter off (Clear Search shown: ${clears})`;
      }

      return await legible([
        {
          at: chip.locator("svg").first(),
          min: MARK_CONTRAST,
          what: "the chip",
        },
        {
          at: filter.locator("svg"),
          min: MARK_CONTRAST,
          what: "the filter mark",
        },
        {
          at: page.getByRole("textbox", { name: SEARCH_FIELD }),
          min: WORDS_CONTRAST,
          what: "from:here",
        },
      ]);
    },
    data: { view: hereView(true) },
    name: "polish-from-here-on",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Linking to an item with a long name: one short title clear of the traffic lights, the item's name only in the window's accessible name, and the action row only its buttons.
    check: async (page) => {
      const header = page.locator("header");
      const title = header.locator("h1");
      const words = (await header.textContent()) ?? "";

      if (words !== "Link Windows") {
        return `the header reads “${words}”, not only “Link Windows”`;
      }

      const named = await page
        .getByRole("main", { name: `Link Windows to ${LONG_TITLE}` })
        .count();

      if (named !== 1) {
        return "the window does not name the item it links to for a screen reader";
      }

      const mac = await page.evaluate(() =>
        navigator.userAgent.includes("Mac")
      );

      const room = await boxOf(header);
      const box = await boxOf(title);

      // The traffic lights take the header's first 78 px on macOS.
      const clear = 78;

      if (
        mac &&
        (box.left < room.left + clear || box.right > room.right - clear)
      ) {
        return `the title must keep ${clear} px clear at both ends: ${JSON.stringify({ box, room })}`;
      }

      return await firstProblem(page, [
        bareActionRow,
        async () =>
          await legible([
            { at: title, min: WORDS_CONTRAST, what: "the title" },
          ]),
      ]);
    },
    data: {
      view: pickerView(
        { candidates: CANDIDATES, kind: "ready" },
        { kind: "item", label: LONG_TITLE }
      ),
    },
    name: "polish-picker-long-target",
    page: "picker",
    platforms: ["macos", "windows"],
  },
  {
    // Two windows picked: the cards' badges say so, and the Link button counts them. The action row holds only its buttons, picked or not.
    act: async (page) => {
      await page.getByRole("button", { name: /^Quote 2026-114/u }).click();
      await page.getByRole("button", { name: /^Office move budget/u }).click();
    },
    check: async (page) => {
      const link = await page
        .getByRole("button", { name: /^Link 2 Windows/u })
        .count();

      if (link !== 1) {
        return "no Link 2 Windows button";
      }

      const picked = await bareActionRow(page);

      if (picked !== null) {
        return `two picked, ${picked}`;
      }

      await page.getByRole("button", { name: /^Quote 2026-114/u }).click();
      await page.getByRole("button", { name: /^Office move budget/u }).click();

      const none = await bareActionRow(page);

      return none === null ? null : `none picked, ${none}`;
    },
    data: { view: pickerView({ candidates: CANDIDATES, kind: "ready" }) },
    name: "polish-picker-picked",
    page: "picker",
    platforms: ["macos", "windows"],
  },
  {
    // A linked window's description being typed: its tint sits as far from the card's edges as a field's on its own card, and its words start under the picture's edge.
    act: async (page) => {
      await details(page, 10);
      await page
        .getByRole("button", { name: /^The total is CHF 260 over the cap\./u })
        .click();
      await page
        .getByRole("textbox", { name: /^Description of Office move budget/u })
        .waitFor();
    },
    check: async (page) => {
      const windows = page.getByRole("region", { name: "Linked windows" });
      const card = await boxOf(windows.getByRole("list"));

      const field = page.getByRole("textbox", {
        name: /^Description of Office move budget/u,
      });

      const tint = await boxOf(field);

      const thumb = await boxOf(
        page.getByRole("button", { name: /: Office move budget$/u })
      );

      const look = await styleOf(field);
      const left = tint.left - card.left;
      const right = card.right - tint.right;
      const text = tint.left + Number(look.paddingLeft.replace("px", ""));

      if (
        Math.abs(left - right) > 0.5 ||
        left < 6 ||
        Math.abs(text - thumb.left) > 0.5 ||
        look.radius !== FIELD_RADIUS
      ) {
        return `the field's tint must be inset alike on both sides, as far as a field on its own card, its words under the picture's edge, its corners the field radius: ${JSON.stringify({ left, look, right, text, thumb: thumb.left })}`;
      }

      return await legible([
        { at: field, min: WORDS_CONTRAST, what: "the description" },
        {
          at: windows.getByText(/^Numbers · /u).first(),
          min: WORDS_CONTRAST,
          what: "the window's app",
        },
      ]);
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "polish-details-window-card",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // A row's words being typed in place, a picture's as a note's: one field, with the radius and inset details' fields have.
    act: async (page) => {
      await editInPlace(page, 722);
    },
    check: async (page) => {
      const typedIn = async (n: number): Promise<string | null> => {
        const field = item(page, n).getByRole("textbox", { name: "Edit item" });

        if ((await field.count()) !== 1) {
          return `row ${n}'s words must be typed in the words' own field, “Edit item”`;
        }

        const look = await styleOf(field);

        if (look.radius !== FIELD_RADIUS || look.paddingLeft !== FIELD_INSET) {
          return `row ${n}'s field must have the ${FIELD_RADIUS} field radius and ${FIELD_INSET} inset: ${JSON.stringify(look)}`;
        }

        return await legible([
          { at: field, min: WORDS_CONTRAST, what: "the words being typed" },
          {
            at: item(page, n).locator("[data-details-button]"),
            min: WORDS_CONTRAST,
            what: "Details",
          },
        ]);
      };

      const picture = await typedIn(722);

      if (picture !== null) {
        return picture;
      }

      await page.keyboard.press("Escape");
      await editInPlace(page, 720);

      return await typedIn(720);
    },
    data: { view: stressView(EDIT_DOC) },
    keepPointer: true,
    name: "polish-row-title-field",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // A linked window's ⋯ menu, its entries marked like every other menu's.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: QUOTE_MORE }).click();
      await page.getByRole("menuitem", { name: "Move Up" }).waitFor();
    },
    check: menuHasIcons,
    data: { view: shelfView() },
    name: "polish-window-menu",
    page: "shelf",
  },
  {
    // The Getting started ⋯ menu, marked the same way, its Remove Examples in the destructive red, at rest and highlighted.
    act: async (page) => {
      await page.getByRole("button", { name: "Getting started menu" }).click();
      await page.getByRole("menuitem", { name: "Remove Examples" }).waitFor();
    },
    check: async (page) =>
      await firstProblem(page, [
        menuHasIcons,
        async (on) =>
          await inRed(on.getByRole("menuitem", { name: "Remove Examples" })),
        // Highlighted by the keys or the pointer, on its red tint, it still reads.
        async (on) => {
          const entry = on.getByRole("menuitem", { name: "Remove Examples" });

          await entry.focus();
          await on.waitForTimeout(200);

          return await inRed(entry);
        },
      ]),
    data: {
      tutorial: tutorialView({ done: 0, examples: true }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "polish-checklist-menu",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Add reads as adding to the item, under the fields it adds to and apart from Due.
    act: async (page) => {
      await details(page, 10);
      await page
        .getByRole("button", { name: /Add to item/u })
        .or(page.getByRole("button", { name: "Add to item" }))
        .scrollIntoViewIfNeeded();
    },
    check: async (page) => {
      const add = page.getByRole("button", { name: "Add to item" });

      if ((await add.count()) !== 1) {
        return "no button reads and is named “Add to item”";
      }

      const windows = await boxOf(
        page.getByRole("region", { name: "Linked windows" })
      );

      const box = await boxOf(add);

      if (box.top < windows.bottom) {
        return `Add must come after the last field it adds, Linked windows: ${JSON.stringify({ add: box.top, windows: windows.bottom })}`;
      }

      return await legible([
        { at: add, min: WORDS_CONTRAST, what: "Add to item" },
        {
          at: page.getByRole("button", { name: /\. Change Due$/u }),
          min: WORDS_CONTRAST,
          what: "the Due chip",
        },
        {
          at: page.getByRole("heading", { name: "Due" }),
          min: WORDS_CONTRAST,
          what: "a field's label",
        },
        {
          at: page.getByRole("button", { name: "Reopen all" }),
          min: WORDS_CONTRAST,
          what: "Reopen all",
        },
        {
          at: page
            .getByRole("button", { name: /^Add a description of /u })
            .first(),
          min: WORDS_CONTRAST,
          what: "+ Description",
        },
        {
          at: page
            .getByRole("region", { name: "Linked windows" })
            .getByRole("button", { name: REOPEN_MARK })
            .first()
            .locator("svg"),
          min: MARK_CONTRAST,
          what: "a window's reopen mark at rest",
        },
        {
          at: page.locator("[data-details] > footer"),
          min: WORDS_CONTRAST,
          what: "when it was added",
        },
      ]);
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "polish-details-add",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
];

// One row for every kind (release/r9/trailing): a circle, the words, a second line where the item has a source or badges, and a picture filling the row's trailing end where the item has one

/** Every kind of entry in one list, each on its own row; the comments name the kind. */
const KINDS = [
  // A typed note with no source: its second line holds only its Due chip.
  {
    ...base(1100, 60),
    due: isoDay(1),
    html: null,
    links: [],
    text: "Book the movers for Monday",
    via: "typed",
  },
  // Code, its lines kept and wrapped in monospace.
  { ...snippetMac, ...base(1101, 55), context: snippetMac.context },
  // A screenshot with no words, taken on a display: no second line.
  {
    ...base(1102, 50),
    ...cameWith(""),
    attachments: [
      heldPicture({
        display: LOGIN_DISPLAY,
        image: LOGIN,
        n: 1102,
        pins: [{ x: 760, y: 380 }],
      }),
    ],
    via: "screenshot",
  },
  // A pasted picture, tall and dark: no second line.
  {
    ...base(1103, 45),
    ...cameWith("asdf"),
    attachments: [
      heldPicture({ image: DARK_PORTRAIT, n: 1103, name: "Pasted image" }),
    ],
    via: "paste",
  },
  // A file: its tile at the row's end, and no second line.
  {
    ...base(1104, 40),
    ...cameWith(""),
    attachments: [
      heldFile({
        bytes: 2_480_000,
        n: 1104,
        name: "floor-plan-level-3.pdf",
        stored: `${uuid(1104)}.pdf`,
      }),
    ],
    via: "file",
  },
  // A drawing: no second line.
  {
    ...base(1105, 35),
    ...cameWith("Reception sign sketch"),
    attachments: [
      heldPicture({
        image: {
          file: png(105),
          heightPx: 720,
          pixelsPerDip: 1,
          widthPx: 1152,
        },
        n: 1105,
        name: "Drawing",
      }),
    ],
    via: "drawing",
  },
  // A linked window: the window's picture, and no second line.
  {
    ...base(1106, 30),
    html: null,
    links: [],
    text: "Office move budget",
    via: "typed",
    windows: [windowRef(0)],
  },
  // Several attachments: the first picture, and how many more.
  {
    ...base(1107, 25),
    attachments: [
      attachedFile(1110, "damage-form.pdf"),
      attachedImage(1, "Scratch on the desk"),
      attachedImage(2, "Chair arm"),
    ],
    html: null,
    links: [],
    steps: [step(1100, "Send the form to Rieder")],
    text: "Movers' damage report",
    via: "typed",
  },
  // Done, with a page it came from.
  {
    ...base(1108, 20),
    context: {
      app: "Safari",
      appLink: null,
      title: "Key handover · Building management",
      url: "https://example.com/keys",
    },
    done: true,
    html: null,
    links: [],
    text: "Ask building management for early keys",
    via: "selection",
  },
];

/** Tall enough for every kind's row at once, as a shelf beside a tall window. */
const KINDS_HEIGHT = 900;

const kindsView = () => ({
  ...shelfView(),
  doc: { ...DOC, items: KINDS },
  home: CODE_HOME,
});

/** The rows of kindsView, by item. */
const KIND_ROWS = [1100, 1101, 1102, 1103, 1104, 1105, 1106, 1107, 1108];

/** The second line of each row of kindsView with a source: where it came from. */
const SOURCE_LINES: ReadonlyMap<number, string> = new Map([
  [1101, "recall.ts:147"],
  [1108, "example.com"],
]);

/** The rows with a picture or a file's tile at their end, and the count it shows for attachments it leaves out. */
const PREVIEWS: ReadonlyMap<number, string> = new Map([
  [1102, ""],
  [1103, ""],
  [1104, ""],
  [1105, ""],
  [1106, ""],
  [1107, "+2"],
]);

const moreOn = (page: Page, n: number) =>
  item(page, n).getByRole("button", { exact: true, name: "More" });

/** How far a row's picture sits inside the card's border: a field's inset (release/r9/spec.md). */
const ROW_INSET = 6;

/** How far ⋯'s tile and the picture's +N sit inside their corners of the picture, so each chip's corner curves evenly inside the picture's. */
const TILE_INSET = 2;

/** How far ⋯'s icon sits from the card's top and right outer edges on a row without a picture: its 24 px target 8 px inside the border, level with the tick. */
const MORE_INSET = 15;

/** ⋯'s click target. */
const MORE_TARGET = 24;

/**
 * ⋯ sits on a tile inside a picture's top-right corner, or, on a row
 * without one, near the card's top-right corner; its target stays 24 px
 * square. Prints where its glyph, and a picture's tile, land.
 */
const moreInCorner = async (page: Page): Promise<string | null> => {
  const problems: string[] = [];

  for (const n of KIND_ROWS) {
    const glyph = moreOn(page, n).locator("svg");

    // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
    const [card, more, icon, dots] = await Promise.all([
      boxOf(item(page, n)),
      boxOf(moreOn(page, n)),
      boxOf(glyph),
      glyph.evaluate((svg) => {
        const ink = [...svg.children].map((each) =>
          each.getBoundingClientRect()
        );

        return {
          right: Math.max(...ink.map((each) => each.right)),
          top: Math.min(...ink.map((each) => each.top)),
        };
      }),
    ]);

    const target = {
      height: more.bottom - more.top,
      width: more.right - more.left,
    };

    if (
      Object.values(target).some((side) => Math.abs(side - MORE_TARGET) > 0.5)
    ) {
      problems.push(
        `row ${n}'s ⋯ must be ${MORE_TARGET} px square to click: ${JSON.stringify(target)}`
      );
    }

    const logged = n === 1100 || n === 1102;

    if (logged) {
      console.log(
        `  row ${n}: ⋯'s glyph ${(icon.top - card.top).toFixed(1)} px from the card's top, ${(card.right - icon.right).toFixed(1)} px from its right; its dots ${(dots.top - card.top).toFixed(1)} and ${(card.right - dots.right).toFixed(1)}`
      );
    }

    if (PREVIEWS.has(n)) {
      // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
      const [picture, tile] = await Promise.all([
        boxOf(preview(page, n)),
        boxOf(glyph.locator("..")),
      ]);

      const corner = {
        right: picture.right - tile.right,
        top: tile.top - picture.top,
      };

      if (logged) {
        console.log(
          `  row ${n}: ⋯'s tile ${(tile.right - tile.left).toFixed(1)} × ${(tile.bottom - tile.top).toFixed(1)} px, ${corner.top.toFixed(1)} px inside the picture's top, ${corner.right.toFixed(1)} px inside its right`
        );
      }

      if (Object.values(corner).some((gap) => Math.abs(gap - TILE_INSET) > 1)) {
        problems.push(
          `row ${n}'s ⋯ must sit on a tile ${TILE_INSET} px inside its picture's top-right corner: ${JSON.stringify(corner)}`
        );
      }

      const count = PREVIEWS.get(n) ?? "";

      if (count !== "") {
        // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
        const badge = await boxOf(preview(page, n).getByText(count));

        const low = {
          bottom: picture.bottom - badge.bottom,
          right: picture.right - badge.right,
        };

        if (Object.values(low).some((gap) => Math.abs(gap - TILE_INSET) > 1)) {
          problems.push(
            `row ${n}'s ${count} must sit ${TILE_INSET} px inside its picture's bottom-right corner: ${JSON.stringify(low)}`
          );
        }
      }
    } else {
      const corner = {
        right: card.right - icon.right,
        top: icon.top - card.top,
      };

      if (Object.values(corner).some((gap) => Math.abs(gap - MORE_INSET) > 1)) {
        problems.push(
          `row ${n}'s ⋯ must sit ${MORE_INSET} px from the card's top and right edges: ${JSON.stringify(corner)}`
        );
      }
    }
  }

  return problems.length === 0 ? null : problems.join("; ");
};

/** The rows of kindsView without a picture, where ⋯ sits in the card's own corner. */
const BARE_ROWS = KIND_ROWS.filter((n) => !PREVIEWS.has(n));

/** The least room ⋯'s background keeps to the card's border, its rounded corner included, on a row without a picture. */
const MORE_GAP = 6;

const MoreGapSchema = z.object({
  corner: z.number(),
  painted: z.boolean(),
  right: z.number(),
  top: z.number(),
});

/**
 * On a row without a picture, ⋯'s background under the pointer keeps
 * clear of the card: its gaps to the inside of the card's top and right
 * border, and the least gap from its own rounded corner to the card's.
 */
const moreClearOfCard = async (
  page: Page,
  rows: readonly number[]
): Promise<string | null> => {
  const problems: string[] = [];

  for (const n of rows) {
    const more = moreOn(page, n);

    // oxlint-disable-next-line no-await-in-loop -- one row's ⋯ under the pointer at a time.
    await more.hover();
    // oxlint-disable-next-line no-await-in-loop -- its background fades in.
    await page.waitForTimeout(300);

    const gaps = MoreGapSchema.parse(
      // oxlint-disable-next-line no-await-in-loop -- read while this row's ⋯ is under the pointer.
      await more.evaluate((button) => {
        const card = button.closest("[data-item-id]");

        if (card === null) {
          throw new Error("⋯ is outside its row");
        }

        const own = getComputedStyle(button);
        const its = getComputedStyle(card);
        const border = Number(its.borderTopWidth.replace("px", ""));

        // The background shows inside ⋯'s own border when it clips there.
        const clip =
          own.backgroundClip === "padding-box"
            ? Number(own.borderTopWidth.replace("px", ""))
            : 0;

        const box = button.getBoundingClientRect();
        const cardBox = card.getBoundingClientRect();

        const top = box.top + clip - (cardBox.top + border);
        const right = cardBox.right - border - (box.right - clip);

        const radius = Math.max(
          0,
          Number(own.borderTopRightRadius.replace("px", "")) - clip
        );

        const cardRadius = Math.max(
          0,
          Number(its.borderTopRightRadius.replace("px", "")) - border
        );

        // How far a point, counted in from the inside of the card's top and right border, lies from that border, its rounded corner included.
        const fromBorder = (inX: number, inY: number): number =>
          inX < cardRadius && inY < cardRadius
            ? cardRadius - Math.hypot(cardRadius - inX, cardRadius - inY)
            : Math.min(inX, inY);

        let corner = Number.POSITIVE_INFINITY;

        for (let degree = 0; degree <= 90; degree += 1) {
          const angle = (degree * Math.PI) / 180;

          corner = Math.min(
            corner,
            fromBorder(
              right + radius - radius * Math.cos(angle),
              top + radius - radius * Math.sin(angle)
            )
          );
        }

        const colour = own.backgroundColor;

        return {
          corner,
          painted: !/^rgba\(.*,\s*0\)$|^transparent$/u.test(colour),
          right,
          top,
        };
      })
    );

    console.log(
      `  row ${n}: ⋯'s background ${gaps.top.toFixed(1)} px inside the card's top border, ${gaps.right.toFixed(1)} px inside its right, ${gaps.corner.toFixed(1)} px from its rounded corner`
    );

    if (!gaps.painted) {
      problems.push(`row ${n}'s ⋯ shows no background under the pointer`);
    }

    if (
      Math.min(gaps.top, gaps.right, gaps.corner) < MORE_GAP ||
      Math.abs(gaps.top - gaps.right) > 1
    ) {
      problems.push(
        `row ${n}'s ⋯ background must keep ${MORE_GAP} px or more inside the card's top and right border and its corner, as far from each: ${JSON.stringify(gaps)}`
      );
    }
  }

  return problems.length === 0 ? null : problems.join("; ");
};

/** The rows whose end shows a file's tile, which has no picture to fill it. */
const FILE_TILES: ReadonlySet<number> = new Set([1104]);

/**
 * Every row with a source names it on its second line; the rows with a
 * picture or a file show it one inset inside the card's top, right and
 * bottom, with a field's corners, the picture filling it and the words clear
 * of it; the others show none.
 */
const trailingRows = async (page: Page): Promise<string | null> => {
  const counts = await Promise.all(
    KIND_ROWS.map(async (n) => [n, await preview(page, n).count()] as const)
  );

  const problems = counts.flatMap(([n, count]) =>
    count === (PREVIEWS.has(n) ? 1 : 0)
      ? []
      : [`row ${n} shows ${count} pictures at its end`]
  );

  for (const [n, line] of SOURCE_LINES) {
    const second = item(page, n).getByText(line).first();

    // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
    const [words, below] = await Promise.all([
      boxOf(item(page, n).locator("[data-row-words]")),
      second.count(),
    ]);

    // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
    const box = below === 0 ? null : await boxOf(second);

    if (box === null || box.top < words.bottom - 1) {
      problems.push(`row ${n} has no second line reading “${line}”`);
    }
  }

  if (problems.length > 0) {
    return problems.join("; ");
  }

  for (const [n, more] of PREVIEWS) {
    const row = item(page, n);

    const face = FILE_TILES.has(n)
      ? preview(page, n)
      : preview(page, n).locator("img").first();

    // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
    const [card, box, picture, words] = await Promise.all([
      boxOf(row),
      boxOf(preview(page, n)),
      boxOf(face),
      boxOf(row.locator("[data-row-words]")),
    ]);

    const edges = {
      bottom: card.bottom - 1 - box.bottom,
      right: card.right - 1 - box.right,
      top: box.top - card.top - 1,
    };

    if (Object.values(edges).some((gap) => Math.abs(gap - ROW_INSET) > 1)) {
      problems.push(
        `row ${n}'s picture must sit ${ROW_INSET} px inside the card's top, right and bottom: ${JSON.stringify(edges)}`
      );
    }

    // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
    const [corner, field] = await preview(page, n).evaluate((element) => {
      const probe = document.createElement("span");

      probe.className = "rounded-md";
      document.body.append(probe);

      const radius = getComputedStyle(probe).borderTopRightRadius;

      probe.remove();

      return [getComputedStyle(element).borderTopRightRadius, radius];
    });

    if (corner !== field) {
      problems.push(
        `row ${n}'s picture must have a field's corners (${field}), not ${corner}`
      );
    }

    if (
      Math.abs(picture.left - box.left) > 1 ||
      Math.abs(picture.right - box.right) > 1 ||
      Math.abs(picture.top - box.top) > 1 ||
      Math.abs(picture.bottom - box.bottom) > 1 ||
      box.right - box.left < 48
    ) {
      problems.push(
        `row ${n}'s picture must fill its end, at least 48 px wide: ${JSON.stringify({ box, picture })}`
      );
    }

    if (words.right > box.left - 8) {
      problems.push(
        `row ${n}'s words must keep 8 px clear of its picture: ${JSON.stringify({ picture: box.left, words: words.right })}`
      );
    }

    // A file's tile also shows its extension; only the +N counts.
    // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
    const count = await preview(page, n)
      .locator("span")
      .filter({ hasText: /^\+\d+$/u })
      .allTextContents();

    if (count.join("").trim() !== more) {
      problems.push(
        `row ${n}'s picture counts “${count.join("")}”, not “${more}”`
      );
    }
  }

  return problems.length === 0 ? await moreInCorner(page) : problems.join("; ");
};

const InkSchema = z.object({
  bare: z.array(z.number()),
  ink: RgbaSchema,
  probed: z.array(z.number()),
});

/**
 * The WCAG contrast of an icon or words against the pixels painted under
 * them, a picture included, which `legible` can't see. The page is shot
 * with the ink in a colour no page uses, then without it: the pixels that
 * colour changes are its strokes, whatever the ink's own colour, and the
 * worst of what lies under them counts.
 */
const contrastOnPixels = async (page: Page, at: Locator): Promise<number> => {
  const box = await boxOf(at);

  const clip = {
    height: box.bottom - box.top,
    width: box.right - box.left,
    x: box.left,
    y: box.top,
  };

  // Only the ink changes: a chip's own fill stays behind its words.
  await at.evaluate((element) => {
    if (element instanceof HTMLElement || element instanceof SVGElement) {
      element.dataset.ink = getComputedStyle(element).color;
      element.style.color = "#ff00ff";
    }
  });

  const probedShot = await page.screenshot({ clip });

  await at.evaluate((element) => {
    if (element instanceof HTMLElement || element instanceof SVGElement) {
      element.style.color = "transparent";
    }
  });

  const bareShot = await page.screenshot({ clip });

  await at.evaluate((element) => {
    if (element instanceof HTMLElement || element instanceof SVGElement) {
      element.style.color = "";
    }
  });

  const { bare, ink, probed } = InkSchema.parse(
    await at.evaluate(
      async (element, shots) => {
        // oxlint-disable-next-line consistent-function-scoping -- it runs in the page, which sees nothing outside this function.
        const pixelsOf = async (data: string): Promise<number[]> => {
          const response = await fetch(`data:image/png;base64,${data}`);
          const bitmap = await createImageBitmap(await response.blob());
          const canvas = document.createElement("canvas");
          const context = canvas.getContext("2d", { willReadFrequently: true });

          if (context === null) {
            throw new Error("no 2D canvas");
          }

          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          context.drawImage(bitmap, 0, 0);

          return [
            ...context.getImageData(0, 0, bitmap.width, bitmap.height).data,
          ].map((n) => n / 255);
        };

        const pixel = document.createElement("canvas").getContext("2d");

        if (pixel === null) {
          throw new Error("no 2D canvas");
        }

        pixel.fillStyle =
          element instanceof HTMLElement || element instanceof SVGElement
            ? (element.dataset.ink ?? "")
            : "";
        pixel.fillRect(0, 0, 1, 1);

        return {
          bare: await pixelsOf(shots.bare),
          ink: [...pixel.getImageData(0, 0, 1, 1).data].map((n) => n / 255),
          probed: await pixelsOf(shots.probed),
        };
      },
      {
        bare: bareShot.toString("base64"),
        probed: probedShot.toString("base64"),
      }
    )
  );

  let worst = Infinity;

  for (let index = 0; index < bare.length; index += 4) {
    const under: Rgba = [
      bare[index] ?? 0,
      bare[index + 1] ?? 0,
      bare[index + 2] ?? 0,
      1,
    ];

    const stroke = [0, 1, 2].some(
      (channel) =>
        Math.abs((probed[index + channel] ?? 0) - (under[channel] ?? 0)) > 0.1
    );

    if (stroke) {
      const a = luminance(mix(under, ink, ink[3] ?? 1));
      const b = luminance(under);

      worst = Math.min(
        worst,
        (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      );
    }
  }

  if (worst === Infinity) {
    throw new Error("no ink to measure: the element draws nothing");
  }

  return worst;
};

/** Measures each pair on the pixels under it and prints it; what reads too faintly, or null. */
const legibleOnPixels = async (
  page: Page,
  pairs: readonly ContrastPair[]
): Promise<string | null> => {
  const faint: string[] = [];

  for (const { at, min, what } of pairs) {
    // oxlint-disable-next-line no-await-in-loop -- one element at a time, in order.
    const ratio = await contrastOnPixels(page, at);

    console.log(
      `  contrast ${what} (worst pixel): ${ratio.toFixed(2)} (needs ${min})`
    );

    if (ratio < min) {
      faint.push(`${what} ${ratio.toFixed(2)}:1 < ${min}:1`);
    }
  }

  return faint.length === 0 ? null : `too faint: ${faint.join(", ")}`;
};

/** How much the pixels around a focused picture must change for its ring to count as shown. */
const FOCUS_RING_CONTRAST = 1.3;

/** Two screenshots' pixels, each channel 0 to 1, in RGBA order. */
const pixelsOfShots = async (
  page: Page,
  shots: readonly [Buffer, Buffer]
): Promise<[number[], number[]]> =>
  z.tuple([z.array(z.number()), z.array(z.number())]).parse(
    await page.evaluate(
      async (data) => {
        // oxlint-disable-next-line consistent-function-scoping -- it runs in the page, which sees nothing outside this function.
        const pixelsOf = async (shot: string): Promise<number[]> => {
          const response = await fetch(`data:image/png;base64,${shot}`);
          const bitmap = await createImageBitmap(await response.blob());
          const canvas = document.createElement("canvas");
          const context = canvas.getContext("2d", { willReadFrequently: true });

          if (context === null) {
            throw new Error("no 2D canvas");
          }

          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          context.drawImage(bitmap, 0, 0);

          return [
            ...context.getImageData(0, 0, bitmap.width, bitmap.height).data,
          ].map((each) => each / 255);
        };

        return await Promise.all(data.map(pixelsOf));
      },
      shots.map((shot) => shot.toString("base64"))
    )
  );

/** How far a picture's pixels may drift between two shots, per channel, before something counts as painted over it. */
const UNTINTED = 2 / 255;

/**
 * Nothing but ⋯ paints over row n's picture while ⋯ shows: with ⋯ itself
 * hidden, the picture's pixels match those at rest, once the pointer and
 * the keyboard have left the row.
 */
const pictureUntinted = async (
  page: Page,
  n: number
): Promise<string | null> => {
  const more = moreOn(page, n);
  const box = await boxOf(preview(page, n));

  const clip = {
    height: box.bottom - box.top,
    width: box.right - box.left,
    x: box.left,
    y: box.top,
  };

  await more.evaluate((element) => {
    if (element instanceof HTMLElement) {
      element.style.visibility = "hidden";
    }
  });
  // ⋯ hides at the end of its own transition.
  await page.waitForTimeout(400);

  const shownShot = await page.screenshot({ clip });

  await page.mouse.move(1, 1);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await page.waitForTimeout(400);

  const restShot = await page.screenshot({ clip });
  const [shown, rest] = await pixelsOfShots(page, [shownShot, restShot]);

  let drift = 0;

  for (const [index, channel] of shown.entries()) {
    drift = Math.max(drift, Math.abs(channel - (rest[index] ?? 0)));
  }

  console.log(
    `  the picture's pixels under ⋯ and at rest differ by ${Math.round(drift * 255)}/255 at most`
  );

  return drift <= UNTINTED
    ? null
    : `nothing but ⋯ may paint over row ${n}'s picture while ⋯ shows: its pixels change by ${Math.round(drift * 255)}/255`;
};

/** ⋯ shows over row n's picture, inside it, reads on the pixels under it, and leaves the rest of the picture as it was. */
const moreOverPicture = async (
  page: Page,
  n: number
): Promise<string | null> => {
  const more = moreOn(page, n);

  const shown = await more.evaluate((element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      if (getComputedStyle(node).opacity !== "1") {
        return false;
      }
    }

    return true;
  });

  if (!shown) {
    return `row ${n}'s ⋯ must show`;
  }

  const [button, picture] = await Promise.all([
    boxOf(more),
    boxOf(preview(page, n)),
  ]);

  if (button.left < picture.left || button.right > picture.right) {
    return `row ${n}'s ⋯ must sit over its picture: ${JSON.stringify({ button, picture })}`;
  }

  return (
    (await legibleOnPixels(page, [
      {
        at: more.locator("svg"),
        min: MARK_CONTRAST,
        what: "⋯ over the picture",
      },
    ])) ?? (await pictureUntinted(page, n))
  );
};

/**
 * How far the keyboard's ring around row n's picture stands out: the WCAG
 * contrast, at its strongest, between the inset just left of the picture
 * with the picture focused and the same pixels once it lets go.
 */
const pictureRingContrast = async (page: Page, n: number): Promise<number> => {
  const picture = preview(page, n);
  const box = await boxOf(picture);

  const clip = {
    height: box.bottom - box.top,
    width: ROW_INSET / 2,
    x: box.left - ROW_INSET / 2,
    y: box.top,
  };

  const ringShot = await page.screenshot({ clip });

  await picture.evaluate((element) => {
    if (element instanceof HTMLElement) {
      element.blur();
    }
  });

  const bareShot = await page.screenshot({ clip });

  const [lit, bare] = await pixelsOfShots(page, [ringShot, bareShot]);

  let best = 1;

  for (let index = 0; index < bare.length; index += 4) {
    const a = luminance([
      lit[index] ?? 0,
      lit[index + 1] ?? 0,
      lit[index + 2] ?? 0,
      1,
    ]);

    const b = luminance([
      bare[index] ?? 0,
      bare[index + 1] ?? 0,
      bare[index + 2] ?? 0,
      1,
    ]);

    best = Math.max(best, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
  }

  return best;
};

/** A shelf whose rows say only where each entry came from, by item; the comments name each. */
const SOURCE_ONLY = [
  // A note from a page, with a source far longer than the row.
  {
    ...base(1300, 40),
    context: {
      app: "Safari",
      appLink: null,
      title:
        "Key handover for the new office at Seestrasse 14 · Building management tenant portal",
      url: "https://example.com/keys",
    },
    html: null,
    links: [],
    text: "Ask for early keys",
    via: "selection",
  },
  // A typed note with no source and no badges.
  {
    ...base(1301, 35),
    html: null,
    links: [],
    text: "Water the plants",
    via: "typed",
  },
  // A selection with no source.
  {
    ...base(1302, 30),
    html: null,
    links: [],
    text: "Bring the badge",
    via: "selection",
  },
  // A screenshot with no words, taken on a display.
  {
    ...base(1303, 25),
    ...cameWith(""),
    attachments: [
      heldPicture({ display: LOGIN_DISPLAY, image: LOGIN, n: 1303 }),
    ],
    via: "screenshot",
  },
  // A file with no folder it came from.
  {
    ...base(1304, 20),
    ...cameWith(""),
    attachments: [
      heldFile({
        bytes: 2_480_000,
        n: 1304,
        name: "floor-plan-level-3.pdf",
        stored: `${uuid(1304)}.pdf`,
      }),
    ],
    via: "file",
  },
];

const sourceOnlyView = () => ({
  ...shelfView(),
  doc: { ...DOC, items: SOURCE_ONLY },
  home: CODE_HOME,
});

/** The rows of sourceOnlyView with no source. */
const UNSOURCED_ROWS = [1301, 1302, 1303, 1304];

/** What a row said before it said only its source: a kind, a time, a size or a display. */
const NOT_A_SOURCE =
  /\b(?:Note|Selection|Screenshot|Screen area|Pasted image|Drawing|Pinned spot|File|Picture|Linked window|from a selection|Yesterday)\b|\d{1,2}[:.]\d{2}|\d (?:bytes?|kB|MB|GB)\b|Retina Display/u;

/**
 * Every row of sourceOnlyView, the open one's foot included, says no kind,
 * time, size or display below its words; a row without a source ends at its
 * words, with no line or gap under them; the long source keeps to one line.
 */
const sourceOnlyRows = async (page: Page): Promise<string | null> => {
  const problems: string[] = [];

  for (const n of [1300, ...UNSOURCED_ROWS]) {
    // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
    const said = await item(page, n).evaluate((row) => {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const words: string[] = [];

      for (
        let node = walker.nextNode();
        node !== null;
        node = walker.nextNode()
      ) {
        if (
          node.parentElement?.closest(
            "[data-row-words], [data-row-preview], [data-details-button]"
          ) === null
        ) {
          words.push(node.textContent ?? "");
        }
      }

      return words.join(" ").trim();
    });

    if (NOT_A_SOURCE.test(said)) {
      problems.push(`row ${n} says “${said}” below its words`);
    }
  }

  // The open screenshot's row goes on to its picture and foot.
  for (const n of UNSOURCED_ROWS.filter((each) => each !== 1303)) {
    // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
    const gap = await item(page, n)
      .locator("[data-row-words]")
      .evaluate((words) => {
        const column = words.closest(".flex-col");

        return column === null
          ? Number.POSITIVE_INFINITY
          : column.getBoundingClientRect().bottom -
              words.getBoundingClientRect().bottom;
      });

    if (gap > 1) {
      problems.push(
        `row ${n} has no source, yet takes ${gap.toFixed(1)} px under its words`
      );
    }
  }

  // A closed row's picture keeps its size when the row has one line of words.
  for (const height of await page
    .locator("[data-item-id]:not([aria-current]) [data-row-preview]")
    .evaluateAll((pictures) =>
      pictures.map((each) => each.getBoundingClientRect().height)
    )) {
    if (height < 48) {
      problems.push(
        `a one-line row's picture is ${height.toFixed(1)} px tall, under 48 px`
      );
    }
  }

  const source = item(page, 1300).locator("[data-coach=item-source]");

  const line = await source.evaluate((element) => ({
    cut: [...element.querySelectorAll("*")].some(
      (each) => each.scrollWidth > each.clientWidth + 0.5
    ),
    height: element.getBoundingClientRect().height,
  }));

  if (line.height > 17 || !line.cut) {
    problems.push(
      `the long source must keep to one line, cut: ${JSON.stringify(line)}`
    );
  }

  return problems.length === 0 ? null : problems.join("; ");
};

/** Expands every folded Done row, so checked items show among the others. */
const showDone = async (page: Page): Promise<void> => {
  const folded = page.locator('[data-done-row][aria-expanded="false"]');

  // An expanded row leaves this list, so the first one still folded is the next.
  // oxlint-disable-next-line no-await-in-loop -- one row after another.
  while ((await folded.count()) > 0) {
    // oxlint-disable-next-line no-await-in-loop -- as above.
    await folded.first().click();
  }

  await page.mouse.move(1, 1);
};

/** The pointer rests on row n's words. */
const hoverRow = (n: number) => async (page: Page) => {
  await item(page, n).locator("button:not([role=checkbox])").first().hover();
  await page.waitForTimeout(300);
};

const TRAILING_SCENES: readonly Scene[] = [
  {
    // The screenshot's row open, so its foot shows too.
    act: async (page) => {
      await select(page, 1303);
    },
    check: sourceOnlyRows,
    data: { view: sourceOnlyView() },
    layoutCheck: true,
    name: "row-source-only",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await select(page, 1303);
    },
    check: sourceOnlyRows,
    data: { view: sourceOnlyView() },
    layoutCheck: true,
    name: "row-source-only-narrow",
    page: "shelf",
    platforms: ["macos", "windows"],
    width: NARROWEST,
  },
  {
    // A titled file's row names no file on its second line, but a search for the name still finds it.
    act: async (page) => {
      await page
        .getByRole("textbox", { name: "Search the shelf" })
        .fill("floor-plan");
    },
    check: async (page) =>
      (await item(page, 13).isVisible())
        ? null
        : "a search for a titled file's name must still find its row",
    data: { view: shelfView() },
    name: "trailing-search-file-name",
    page: "shelf",
  },
  {
    // Checked items shown under their Done row, so every kind of row is here.
    act: showDone,
    check: async (page) =>
      (await trailingRows(page)) ??
      (await legibleOnPixels(page, [
        {
          at: preview(page, 1107).getByText("+2"),
          min: WORDS_CONTRAST,
          what: "the count on the picture",
        },
      ])),
    data: { view: kindsView() },
    layoutCheck: true,
    name: "trailing-kinds",
    height: KINDS_HEIGHT,
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: showDone,
    check: trailingRows,
    data: { view: kindsView() },
    layoutCheck: true,
    name: "trailing-kinds-narrow",
    height: KINDS_HEIGHT,
    page: "shelf",
    platforms: ["macos", "windows"],
    width: SHELF_MIN_WIDTH_DIP,
  },
  {
    // ⋯ under the pointer on a row without a picture: its background clear of the card's border and corner.
    act: async (page) => {
      await showDone(page);
      await moreOn(page, 1100).hover();
      await page.waitForTimeout(300);
    },
    check: async (page) => await moreClearOfCard(page, BARE_ROWS),
    data: { view: kindsView() },
    keepPointer: true,
    name: "trailing-more-clear",
    height: KINDS_HEIGHT,
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await showDone(page);
      await moreOn(page, 1100).hover();
      await page.waitForTimeout(300);
    },
    check: async (page) => await moreClearOfCard(page, BARE_ROWS),
    data: { view: kindsView() },
    keepPointer: true,
    name: "trailing-more-clear-narrow",
    height: KINDS_HEIGHT,
    page: "shelf",
    width: SHELF_MIN_WIDTH_DIP,
  },
  {
    // The open row, where ⋯ always shows.
    act: async (page) => {
      await select(page, 1100);
      await moreOn(page, 1100).hover();
      await page.waitForTimeout(300);
    },
    check: async (page) => await moreClearOfCard(page, [1100]),
    data: { view: kindsView() },
    keepPointer: true,
    name: "trailing-more-clear-open",
    height: KINDS_HEIGHT,
    page: "shelf",
  },
  {
    // The light screenshot: the hardest picture for ⋯ in the dark theme.
    act: hoverRow(1102),
    check: async (page) => await moreOverPicture(page, 1102),
    data: { view: kindsView() },
    keepPointer: true,
    layoutCheck: true,
    name: "trailing-hover-light-picture",
    height: KINDS_HEIGHT,
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // The dark pasted picture: the hardest for ⋯ in the light theme.
    act: hoverRow(1103),
    check: async (page) => await moreOverPicture(page, 1103),
    data: { view: kindsView() },
    keepPointer: true,
    layoutCheck: true,
    name: "trailing-hover-dark-picture",
    height: KINDS_HEIGHT,
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // The keyboard on a row with a picture shows its ⋯ as the pointer does.
    act: async (page) => {
      await item(page, 1106)
        .locator("button:not([role=checkbox])")
        .first()
        .focus();
      await page.waitForTimeout(300);
    },
    check: async (page) => await moreOverPicture(page, 1106),
    data: { view: kindsView() },
    name: "trailing-focus",
    height: KINDS_HEIGHT,
    page: "shelf",
  },
  {
    // The keyboard on a picture rings it in the inset around it, where the picture can't cover the ring.
    act: async (page) => {
      await preview(page, 1102).focus();
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const ratio = await pictureRingContrast(page, 1102);

      console.log(`  the picture's focus ring: ${ratio.toFixed(2)}:1`);

      return ratio >= FOCUS_RING_CONTRAST
        ? null
        : `the focused picture's ring must show around it: ${ratio.toFixed(2)}:1, under ${FOCUS_RING_CONTRAST}:1`;
    },
    data: { view: kindsView() },
    name: "trailing-focus-picture",
    height: KINDS_HEIGHT,
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Open, the screenshot keeps its first line on top and shows its whole picture under it, in place of the one at its end.
    act: async (page) => {
      await select(page, 1102);
    },
    check: async (page) => {
      const row = item(page, 1102);

      if ((await preview(page, 1102).count()) !== 0) {
        return "the open row must show its whole picture, not one at its end";
      }

      const [words, picture] = await Promise.all([
        boxOf(row.locator("[data-row-words]")),
        boxOf(row.getByRole("button", { name: /^Open: /u })),
      ]);

      return words.bottom > picture.top
        ? `the open row's first line must stay above its picture: ${JSON.stringify({ picture, words })}`
        : null;
    },
    data: { view: kindsView() },
    layoutCheck: true,
    name: "trailing-selected",
    height: KINDS_HEIGHT,
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // A double-click on a closed row's picture opens that picture large, once. Its first click opens the row and takes the picture away, so the second lands on the open row: it must neither edit a note nor open the picture twice.
    check: async (page) => {
      const problems: string[] = [];

      const wanted: readonly (readonly [number, string, unknown])[] = [
        [
          1102,
          "openAttachment",
          {
            attachmentId: uuid(1102),
            id: uuid(1102),
            pinMode: false,
            row: true,
          },
        ],
        [
          1107,
          "openAttachment",
          { attachmentId: uuid(901), id: uuid(1107), pinMode: false },
        ],
      ];

      for (const [n, call, arg] of wanted) {
        // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
        const [before, at] = await Promise.all([
          callCount(page),
          boxOf(preview(page, n)),
        ]);

        // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
        await page.mouse.dblclick(
          (at.left + at.right) / 2,
          (at.top + at.bottom) / 2
        );
        // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
        await page.waitForTimeout(300);

        // oxlint-disable-next-line no-await-in-loop -- one row at a time, in order.
        const [sent, editing] = await Promise.all([
          calls(page, before),
          item(page, n).locator('textarea, [contenteditable="true"]').count(),
        ]);

        const opened = sent.filter((each) => each.call === "openAttachment");

        if (
          opened.length !== 1 ||
          opened[0]?.call !== call ||
          JSON.stringify(opened[0]?.arg) !== JSON.stringify(arg)
        ) {
          problems.push(
            `a double-click on row ${n}'s picture must open it once with ${call}: sent ${JSON.stringify(sent)}`
          );
        }

        if (editing > 0) {
          problems.push(`a double-click on row ${n}'s picture started an edit`);
        }
      }

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: kindsView() },
    name: "trailing-double-click",
    height: KINDS_HEIGHT,
    page: "shelf",
  },
  {
    // A double-click takes both clicks on one row. A click on a closed row's picture, Down to the next row, then a click the system still counts as a second: it opens no picture, and lands on the picture under it as a first click does.
    check: async (page) => {
      const before = await callCount(page);
      const first = await boxOf(preview(page, 1102));

      await page.mouse.click(
        (first.left + first.right) / 2,
        (first.top + first.bottom) / 2
      );
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(200);

      if ((await item(page, 1102).getAttribute("aria-current")) === "true") {
        return "Down must move the selection off row 1102 before the second click";
      }

      const again = await boxOf(preview(page, 1102));

      await page.mouse.move(
        (again.left + again.right) / 2,
        (again.top + again.bottom) / 2
      );
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      await page.waitForTimeout(300);

      const [sent, selected] = await Promise.all([
        calls(page, before),
        item(page, 1102).getAttribute("aria-current"),
      ]);

      const opened = sent.filter((each) => each.call === "openAttachment");

      if (opened.length > 0) {
        return `a click after the selection moved to another row must open no picture: sent ${JSON.stringify(opened)}`;
      }

      return selected === "true"
        ? null
        : "a click after the selection moved to another row must reach the picture under it, which opens its row";
    },
    data: { view: kindsView() },
    name: "trailing-double-click-other-row",
    height: KINDS_HEIGHT,
    page: "shelf",
  },
  {
    // A selection that moves ends the double-click even when it comes back. A click on a closed row's picture, Down then Up, then a click at the same spot the system still counts as a second: it opens no picture, on a row that is open again.
    check: async (page) => {
      const before = await callCount(page);
      const at = await boxOf(preview(page, 1102));
      const x = (at.left + at.right) / 2;
      const y = (at.top + at.bottom) / 2;

      await page.mouse.click(x, y);
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(200);

      if ((await item(page, 1102).getAttribute("aria-current")) === "true") {
        return "Down must move the selection off row 1102 before the second click";
      }

      await page.keyboard.press("ArrowUp");
      await page.waitForTimeout(200);

      if ((await item(page, 1102).getAttribute("aria-current")) !== "true") {
        return "Up must bring the selection back to row 1102 before the second click";
      }

      await page.mouse.move(x, y);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      await page.waitForTimeout(300);

      const sent = await calls(page, before);

      const opened = sent.filter(
        (each) => each.call === "openImage" || each.call === "openAttachment"
      );

      return opened.length === 0
        ? null
        : `a click after the selection left row 1102 and came back must open no picture: sent ${JSON.stringify(opened)}`;
    },
    data: { view: kindsView() },
    name: "trailing-double-click-reselected",
    height: KINDS_HEIGHT,
    page: "shelf",
  },
  // Opening a closed picture or file row from its name keeps the keyboard with it: a click opens the row, with the name it was on moved inside; Return opens its details, which take the keyboard.
  ...(["click", "Enter"] as const).flatMap((how) =>
    [1103, 1104].map((n): Scene => ({
      check: async (page) => {
        const name = item(page, n).locator("[data-row-words]");

        if (how === "click") {
          await name.click();
        } else {
          await name.focus();
          await page.keyboard.press("Enter");
        }

        await page.waitForTimeout(200);

        const kept = await item(page, n).evaluate(
          (row, toDetails) =>
            row.getAttribute("aria-current") === "true" &&
            (toDetails
              ? document.activeElement?.closest("[data-details-view]") !== null
              : row.contains(document.activeElement)),
          how === "Enter"
        );

        const where = how === "Enter" ? "its details" : "it";

        return kept
          ? null
          : `a ${how} on row ${n}'s name must open ${where} with the keyboard inside: the keyboard is on ${await page.evaluate(() => document.activeElement?.tagName ?? "nothing")}`;
      },
      data: { view: kindsView() },
      name: `trailing-open-keeps-keyboard-${how.toLowerCase()}-${n}`,
      height: KINDS_HEIGHT,
      page: "shelf",
    }))
  ),
];

const ignore = (): void => undefined;

/**
 * The menu bar's plain keys that type a character on macOS, from the real
 * template, each with the command main sends the shelf for it. The bridge
 * hands them every such key a page leaves unhandled, as macOS does.
 */
const macMenuKeys = async () => {
  importsWithoutExtensions();

  const { appMenuTemplate } = await import("../src/main/app-menu.ts");

  const { resolveShortcuts } = await import("../src/shared/keybindings.ts");

  const { emptyShelf, SectionIdSchema } =
    await import("../src/shared/shelf.ts");

  const sent: ItemAction[] = [];

  // Main's Item entries reach the shelf as an item command (commandShelf in src/main/index.ts); no other entry has a plain key.
  const template = appMenuTemplate(
    {
      archiveFocused: false,
      doc: emptyShelf(SectionIdSchema.parse(INBOX)),
      floatOnTop: false,
      keys: resolveShortcuts({}, true),
      setUpPermissions: true,
      update: { kind: "idle" },
    },
    {
      attachFiles: ignore,
      changelog: ignore,
      checkForUpdates: ignore,
      clearDone: ignore,
      closeWindow: ignore,
      copy: ignore,
      copyAsList: ignore,
      downloadUpdate: ignore,
      field: ignore,
      find: ignore,
      gettingStarted: ignore,
      item: (action: ItemAction) => {
        sent.push(action);
      },
      newDrawing: ignore,
      newNote: ignore,
      newSection: ignore,
      newWindowLink: ignore,
      openArchive: ignore,
      openHelp: ignore,
      openSettings: ignore,
      redo: ignore,
      restartToUpdate: ignore,
      selectAll: ignore,
      selectSection: ignore,
      setFloatOnTop: ignore,
      setUpPermissions: ignore,
      showMeAround: ignore,
      showShortcuts: ignore,
      takeScreenshot: ignore,
      undo: ignore,
      whatsNew: ignore,
    }
  );

  type Entry = (typeof template)[number];

  const plain = (entries: readonly Entry[]): Entry[] =>
    entries.flatMap((entry) => [
      ...(entry.accelerator === "Space" || entry.accelerator?.length === 1
        ? [entry]
        : []),
      ...(Array.isArray(entry.submenu) ? plain(entry.submenu) : []),
    ]);

  return plain(template).map((entry) => {
    if (entry.click !== undefined) {
      // oxlint-disable-next-line anti-slop/no-reflect-apply -- click takes Electron's MenuItem, which exists only in Electron; the Item entries read only the event.
      Reflect.apply(entry.click, undefined, [
        {},
        undefined,
        { triggeredByAccelerator: false },
      ]);
    }

    return {
      command: { action: sent.at(-1), kind: "item" },
      key: entry.accelerator === "Space" ? " " : entry.accelerator,
    };
  });
};

const MAC_MENU_KEYS = await macMenuKeys();

const SpaceSchema = z.object({
  checked: z.string().nullable(),
  text: z.string(),
});

/**
 * "a b" typed over a field's words. Null when the space stayed in the field,
 * no menu key acted, and the item and its steps kept their done state; else
 * what went wrong.
 */
const keepsSpace = async (
  page: Page,
  checkbox: Locator
): Promise<string | null> => {
  const seen = SpaceSchema.parse(
    await checkbox.evaluate((box) => {
      const field = document.activeElement;

      const control =
        field instanceof HTMLTextAreaElement ||
        field instanceof HTMLInputElement;

      const editable = field instanceof HTMLElement && field.isContentEditable;
      let text = "";

      if (control) {
        text = field.value;
      } else if (editable) {
        text = field.textContent;
      }

      return { checked: box.getAttribute("aria-checked"), text };
    })
  );

  const menu = await callsTo(page, ["menuKey"]);

  const ops = await applied(page);

  const toggled = ops.filter(
    (op) => op.type === "toggleDone" || op.type === "toggleStep"
  );

  if (menu.length > 0 || toggled.length > 0 || seen.checked !== "false") {
    return `Space checked off instead of typing: menu ${JSON.stringify(menu)}, ops ${JSON.stringify(toggled)}, checkbox ${String(seen.checked)}`;
  }

  return seen.text === "a b"
    ? null
    : `the field holds “${seen.text}”, not “a b”`;
};

/** Words typed over a field that has the keyboard: "a b". */
const typeAB = async (page: Page): Promise<void> => {
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("a b");
  await page.waitForTimeout(100);
};

/** A row's own checkbox, the one that checks the item off. */
const rowCheck = (page: Page, n: number) =>
  item(page, n).getByRole("checkbox").first();

/** A row's words open for typing in place, as after a capture: a text's, or a picture's or file's note. */
const editRow = async (page: Page, n: number): Promise<void> => {
  await editOnRow(page, n);
  await page.waitForFunction(
    "document.activeElement instanceof HTMLTextAreaElement || document.activeElement?.isContentEditable === true"
  );
};

/** Space types a space in every field the shelf and the pill own, on macOS too, where the menu bar hears each key a page leaves alone. */
const SPACE_SCENES: readonly Scene[] = [
  ...[
    { n: 12, name: "space-row-text" },
    { n: 11, name: "space-row-image" },
    { n: 13, name: "space-row-file" },
  ].map(({ n, name }): Scene => ({
    act: async (page) => {
      await editRow(page, n);
      await typeAB(page);
    },
    check: async (page) => await keepsSpace(page, rowCheck(page, n)),
    data: { menuKeys: MAC_MENU_KEYS, view: shelfView() },
    name,
    page: "shelf",
  })),
  {
    act: async (page) => {
      await details(page, 10);
      await stepBox(page).focus();
      await typeAB(page);
    },
    check: async (page) =>
      await keepsSpace(
        page,
        page.getByRole("checkbox", { exact: true, name: "a b" })
      ),
    data: { menuKeys: MAC_MENU_KEYS, view: shelfView() },
    name: "space-details-step",
    page: "shelf",
  },
];

/** Long enough for a menu's fade (duration-100) to have played out, and for one that came back to have faded in. */
const PAST_FADE = 400;

/** Opens a menu from its button, then clicks that button again and waits past the fade. */
const clickTwice =
  (opens: (page: Page) => Promise<void>, button: (page: Page) => Locator) =>
  async (page: Page): Promise<void> => {
    await opens(page);
    await button(page).click();
    await page.getByRole("menu").waitFor();
    await button(page).click();
    await page.waitForTimeout(PAST_FADE);
  };

/**
 * The owner's report: a second click on details' ⋯ played the menu's
 * entrance again and left it open. A click on the button of an open menu
 * closes it for good and leaves focus on the button; the next click opens it
 * again, and Return and Escape still open and close it from the keyboard.
 */
const clickAgainClosesCheck = (
  button: (page: Page) => Locator,
  where: string
) =>
  async function check(page: Page): Promise<string | null> {
    const focusedOnButton = async (): Promise<boolean> =>
      await button(page).evaluate(
        (element) => element === document.activeElement
      );

    if ((await page.getByRole("menu").count()) > 0) {
      return `a second click on ${where} left its menu open`;
    }

    if (!(await focusedOnButton())) {
      return `focus left ${where} once a click on it closed its menu`;
    }

    await button(page).click();
    await page.waitForTimeout(PAST_FADE);

    if ((await page.getByRole("menu").count()) === 0) {
      return `a third click on ${where} didn't open its menu again`;
    }

    await page.keyboard.press("Escape");
    await menuClosed(page);

    if (!(await focusedOnButton())) {
      return `Escape in the menu of ${where} left focus off the button`;
    }

    await page.keyboard.press("Enter");
    await page.waitForTimeout(PAST_FADE);

    if ((await page.getByRole("menu").count()) === 0) {
      return `Return on ${where} didn't open its menu`;
    }

    await page.keyboard.press("Escape");
    await menuClosed(page);

    return null;
  };

const detailsMore = (page: Page) =>
  page
    .locator("[data-details-view]")
    .getByRole("button", { exact: true, name: "More" });

const addToItem = (page: Page) =>
  page.getByRole("button", { name: "Add to item" });

const MENU_TOGGLE_SCENES: readonly Scene[] = [
  {
    act: clickTwice(async (page) => {
      await details(page, 10);
    }, detailsMore),
    check: clickAgainClosesCheck(detailsMore, "details' ⋯"),
    data: { view: shelfView() },
    name: "shelf-menu-toggle-details",
    page: "shelf",
  },
  {
    act: clickTwice(
      async (page) => {
        await item(page, ENTRY_A).waitFor();
      },
      (page) => moreOn(page, ENTRY_A)
    ),
    check: clickAgainClosesCheck((page) => moreOn(page, ENTRY_A), "a row's ⋯"),
    data: { view: shelfView() },
    name: "shelf-menu-toggle-row",
    page: "shelf",
  },
  {
    // A menu's own trigger, which closed on a second click already.
    act: clickTwice(async (page) => {
      await details(page, 10);
    }, addToItem),
    check: clickAgainClosesCheck(addToItem, "details' Add to item"),
    data: { view: shelfView() },
    name: "shelf-menu-toggle-add",
    page: "shelf",
  },
];

/** An image entry with a file attached, and no title or caption. */
const UNIFORM_IMAGE = {
  ...IMAGE,
  ...base(920, 22),
  ...cameWith(""),
  attachments: [
    heldPicture({ display: LOGIN_DISPLAY, image: LOGIN, n: 920 }),
    attachedFile(70, "spacing-notes.pdf"),
  ],
  description: IMAGE.description,
  steps: [step(20, "Ask design about spacing")],
  windows: [windowRef(2)],
};

/** A text entry with the same fields as UNIFORM_IMAGE, and a picture attached. */
const UNIFORM_TEXT = {
  ...base(921, 21),
  attachments: [attachedImage(71, "Sign-in screen")],
  description: IMAGE.description,
  html: null,
  links: [],
  steps: [step(21, "Ask design about spacing")],
  text: "Login screen: three things to fix before release",
  via: "typed",
  windows: [windowRef(2)],
};

/** A file entry with no title, no caption and nothing else. */
const UNIFORM_FILE = {
  ...base(922, 20),
  ...cameWith(""),
  attachments: [
    heldFile({
      bytes: 2_480_000,
      n: 922,
      name: "floor-plan-level-3.pdf",
      stored: `${uuid(501)}.pdf`,
    }),
  ],
  via: "file",
};

const UNIFORM_VIEW = attachView([
  UNIFORM_IMAGE,
  UNIFORM_TEXT,
  UNIFORM_FILE,
  IMAGE,
]);

/** A pinned image entry that holds a pinned picture and a file: three tiles, two of them with pin labels. */
const PINNED_TILES_VIEW = attachView([
  {
    ...IMAGE,
    ...base(923, 23),
    attachments: [
      heldPicture({
        display: LOGIN_DISPLAY,
        image: LOGIN,
        n: 923,
        pins: LOGIN_PINS,
      }),
      {
        ...attachedImage(73, "Checkout"),
        pins: [{ label: "Total is over the cap", x: 300, y: 200 }],
      },
      attachedFile(74, "receipt.pdf"),
    ],
  },
]);

/** What has the keyboard: a tile by its name without what it is, anything else by its label or its words. */
const focusedName = async (page: Page): Promise<string> =>
  String(
    await page.evaluate(
      "(document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '').trim()"
    )
  ).replace(/ · .*$/u, "");

/** Presses `key` `times` times, and says what had the keyboard after each. */
const tabStops = async (
  page: Page,
  key: "Shift+Tab" | "Tab",
  times: number
): Promise<string[]> => {
  const stops: string[] = [];

  for (let press = 0; press < times; press += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one key after another.
    await page.keyboard.press(key);
    // oxlint-disable-next-line no-await-in-loop -- one key after another.
    stops.push(await focusedName(page));
  }

  return stops;
};

/** Details' parts from top to bottom: the words box, each field by its name, Add to item, then the footer. */
const detailsParts = async (page: Page): Promise<string[]> =>
  z.array(z.string()).parse(
    await page.locator("[data-details]").evaluate((view) =>
      [...view.children].map((part) => {
        if (part.matches("[data-field-place], [data-row-keys]")) {
          return "words";
        }

        if (part.tagName === "SECTION") {
          return part.getAttribute("aria-label") ?? "section";
        }

        return part.tagName === "BUTTON"
          ? (part.textContent ?? "").trim()
          : part.tagName.toLowerCase();
      })
    )
  );

const backToList = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Back to the list" }).click();
  await page
    .getByRole("button", { name: "Back to the list" })
    .waitFor({ state: "hidden" });
};

/** The labels of the tiles in details' Attachments, in order, and whether each has a remove button. */
const detailsTiles = async (page: Page) =>
  z.array(z.object({ label: z.string(), removable: z.boolean() })).parse(
    await page.locator("[data-attachment-grid] > li").evaluateAll((entries) =>
      entries.map((entry) => ({
        // The name, without the size after it.
        label: (
          entry.querySelector("[data-tile]")?.getAttribute("aria-label") ?? ""
        ).replace(/ · .*$/u, ""),
        removable:
          entry.querySelector('button[aria-label^="Remove "]') !== null,
      }))
    )
  );

/** The Add to item menu's entries, by name; the menu closes again after. */
const addEntries = async (page: Page): Promise<string[]> => {
  await page.getByRole("button", { name: "Add to item" }).click();
  await page.getByRole("menuitem", { name: /Link Window/u }).waitFor();

  const names = await page
    .getByRole("menuitem")
    .evaluateAll((entries) =>
      entries.map((entry) => (entry.textContent ?? "").trim())
    );

  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "hidden" });

  return names;
};

const DETAILS_ORDER = [
  "words",
  "Description",
  "Next steps",
  "Linked windows",
  "Attachments",
  "Add to item",
  "footer",
];

/** Round 11: an image or file entry's details read as a text entry's with that picture or file attached. */
const UNIFORM_DETAILS_SCENES: readonly Scene[] = [
  {
    // The same parts in the same order for an image entry and a text entry with a picture attached; Attachments come last, above Add to item.
    act: async (page) => {
      await details(page, 920);
    },
    check: async (page) => {
      const image = await detailsParts(page);

      await backToList(page);
      await details(page, 921);

      const text = await detailsParts(page);

      await backToList(page);
      await details(page, 922);

      const file = await detailsParts(page);

      const problems = [
        ...(isDeepStrictEqual(image, DETAILS_ORDER)
          ? []
          : [`the image entry's details read ${JSON.stringify(image)}`]),
        ...(isDeepStrictEqual(text, DETAILS_ORDER)
          ? []
          : [`the text entry's details read ${JSON.stringify(text)}`]),
        ...(isDeepStrictEqual(file, [
          "words",
          "Attachments",
          "Add to item",
          "footer",
        ])
          ? []
          : [`the file entry's details read ${JSON.stringify(file)}`]),
      ];

      return problems.length === 0
        ? null
        : `${problems.join("; ")}, not ${JSON.stringify(DETAILS_ORDER)}`;
    },
    data: { view: UNIFORM_VIEW },
    name: "shelf-uniform-details-order",
    page: "shelf",
  },
  {
    // The entry's own picture or file is the first tile, removable once another attachment sits beside it; a click on its picture opens it as the large one did.
    act: async (page) => {
      await details(page, 920);
    },
    check: async (page) => {
      const problems: string[] = [];
      const image = await detailsTiles(page);

      if (
        !isDeepStrictEqual(image, [
          { label: "Screenshot", removable: true },
          { label: "spacing-notes.pdf", removable: true },
        ])
      ) {
        problems.push(`the image entry's tiles are ${JSON.stringify(image)}`);
      }

      if (
        (await page
          .getByRole("button", { name: "Annotate this image" })
          .count()) > 0
      ) {
        problems.push("the large picture still shows at the top");
      }

      const before = await callCount(page);

      await page
        .locator("[data-attachment-grid] [data-tile]")
        .first()
        .dblclick();

      const sent = await calls(page, before);
      const opened = sent.filter((each) => each.call === "openAttachment");

      if (
        opened.length !== 1 ||
        !isDeepStrictEqual(opened[0]?.arg, {
          attachmentId: uuid(920),
          id: uuid(920),
          pinMode: false,
        })
      ) {
        problems.push(
          `a double-click on the own tile sent ${JSON.stringify(opened)}, not openAttachment for the entry's own picture`
        );
      }

      await backToList(page);
      await details(page, 11);

      const pinned = await page
        .locator("[data-attachment-grid] [data-tile]")
        .first()
        .getAttribute("aria-label");

      const parts = await detailsParts(page);

      if (pinned !== "Screenshot · Picture, 3 pins") {
        problems.push(`the pinned picture's tile reads “${String(pinned)}”`);
      }

      if (
        parts.findIndex((part) => part.startsWith("Pins")) !==
        parts.indexOf("Attachments") + 1
      ) {
        problems.push(
          `its pin labels don't sit under the tiles: ${JSON.stringify(parts)}`
        );
      }

      await backToList(page);
      await details(page, 922);

      const file = await detailsTiles(page);

      if (
        !isDeepStrictEqual(file, [
          { label: "floor-plan-level-3.pdf", removable: false },
        ])
      ) {
        problems.push(`the file entry's tiles are ${JSON.stringify(file)}`);
      }

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: UNIFORM_VIEW },
    name: "shelf-uniform-details-own-tile",
    page: "shelf",
  },
  {
    // A press on a picture's tile in details that becomes a drag out opens nothing; Return on the tile after it still opens the picture.
    act: async (page) => {
      await details(page, 920);
    },
    check: async (page) => {
      const problems: string[] = [];
      const own = page.locator("[data-attachment-grid] [data-tile]").first();
      const ownDrag = await pressAndDrag(page, own);

      if (!ownDrag.dragged || ownDrag.opened.length > 0) {
        problems.push(
          `a drag from the own picture's tile (dragged: ${String(ownDrag.dragged)}) sent ${JSON.stringify(ownDrag.opened)}`
        );
      }

      const before = await callCount(page);

      await own.press("Enter");
      await page.waitForTimeout(100);

      const byKey = await opensSince(page, before);

      if (
        !isDeepStrictEqual(byKey, [
          {
            arg: { attachmentId: uuid(920), id: uuid(920), pinMode: false },
            call: "openAttachment",
          },
        ])
      ) {
        problems.push(
          `Return on the own picture's tile after a drag sent ${JSON.stringify(byKey)}`
        );
      }

      await backToList(page);
      await details(page, 921);

      const attachedDrag = await pressAndDrag(
        page,
        page.locator("[data-attachment-grid] [data-tile]").first()
      );

      if (!attachedDrag.dragged || attachedDrag.opened.length > 0) {
        problems.push(
          `a drag from an attached picture's tile (dragged: ${String(attachedDrag.dragged)}) sent ${JSON.stringify(attachedDrag.opened)}`
        );
      }

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: UNIFORM_VIEW },
    name: "shelf-uniform-details-tile-drag",
    page: "shelf",
  },
  {
    // Tab from a pinned picture's tile reaches its pin labels, after its ×, though other tiles follow it, then goes on to the next tile; Shift+Tab goes back through the same stops.
    act: async (page) => {
      await details(page, 923);
    },
    check: async (page) => {
      const problems: string[] = [];
      const own = page.locator("[data-attachment-grid] [data-tile]").first();

      await own.focus();

      const forward = await tabStops(page, "Tab", 8);

      const order = [
        "Remove Screenshot",
        "Label for pin 1",
        "Label for pin 2",
        "Label for pin 3",
        "Checkout",
        "Remove Checkout",
        "Label for pin 1",
        "receipt.pdf",
      ];

      if (!isDeepStrictEqual(forward, order)) {
        problems.push(
          `Tab from the own picture's tile went through ${JSON.stringify(forward)}, not ${JSON.stringify(order)}`
        );
      }

      const back = await tabStops(page, "Shift+Tab", 8);

      const reversed = [
        "Label for pin 1",
        "Remove Checkout",
        "Checkout",
        "Label for pin 3",
        "Label for pin 2",
        "Label for pin 1",
        "Remove Screenshot",
        "Screenshot",
      ];

      if (!isDeepStrictEqual(back, reversed)) {
        problems.push(
          `Shift+Tab from the file's tile went back through ${JSON.stringify(back)}, not ${JSON.stringify(reversed)}`
        );
      }

      const checkout = page
        .locator("[data-attachment-grid] [data-tile]")
        .nth(1);

      await checkout.focus();

      const attached = [
        ...(await tabStops(page, "Tab", 2)),
        ...(await tabStops(page, "Shift+Tab", 1)),
      ];

      if (
        !isDeepStrictEqual(attached, [
          "Remove Checkout",
          "Label for pin 1",
          "Remove Checkout",
        ])
      ) {
        problems.push(
          `Tab twice from an attached picture's tile, then Shift+Tab, went through ${JSON.stringify(attached)}`
        );
      }

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: PINNED_TILES_VIEW },
    name: "shelf-uniform-details-pin-labels-tab",
    page: "shelf",
  },
  {
    // Add to item never offers Title: an entry's words name it.
    act: async (page) => {
      await details(page, 920);
    },
    check: async (page) => {
      const problems: string[] = [];
      const title = page.getByRole("textbox", { exact: true, name: "Title" });

      for (const [n, kind] of [
        [920, "image"],
        [922, "file"],
        [921, "text"],
      ] as const) {
        if (n !== 920) {
          // oxlint-disable-next-line no-await-in-loop -- one entry after another.
          await backToList(page);
          // oxlint-disable-next-line no-await-in-loop -- one entry after another.
          await details(page, n);
        }

        // oxlint-disable-next-line no-await-in-loop -- one entry after another.
        const [offered, shown] = await Promise.all([
          addEntries(page),
          title.count(),
        ]);

        if (offered.includes("Title")) {
          problems.push(`the ${kind} entry's Add to item offers Title`);
        }

        if (shown > 0) {
          problems.push(`the ${kind} entry shows an empty Title`);
        }
      }

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: UNIFORM_VIEW },
    name: "shelf-uniform-details-no-title-to-add",
    page: "shelf",
  },
  {
    // Return in an image or file entry's details types in the words box at the top, as it does for text.
    act: async (page) => {
      await details(page, 920);
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const inWords = async (): Promise<boolean> =>
        await page
          .locator("[data-details] > *")
          .first()
          .evaluate(
            (part) =>
              part.contains(document.activeElement) &&
              document.activeElement instanceof HTMLElement &&
              document.activeElement.isContentEditable
          );

      await page.waitForTimeout(100);

      const image = { label: await focusedLabel(page), words: await inWords() };

      await page.keyboard.press("Escape");
      await backToList(page);
      await details(page, 922);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(100);

      const file = { label: await focusedLabel(page), words: await inWords() };

      return isDeepStrictEqual(image, { label: "Edit item", words: true }) &&
        isDeepStrictEqual(file, { label: "Edit item", words: true })
        ? null
        : `Return in details left the keyboard on ${JSON.stringify({ file, image })}, not in the words box at the top`;
    },
    data: { view: UNIFORM_VIEW },
    name: "shelf-uniform-details-edit-words",
    page: "shelf",
  },
  {
    // A field whose words are all deleted stays, with the keyboard in it, until details close.
    act: async (page) => {
      await details(page, 11);
    },
    check: async (page) => {
      const problems: string[] = [];

      for (const name of ["Description"]) {
        const box = page.getByRole("textbox", { exact: true, name });

        // oxlint-disable-next-line no-await-in-loop -- one field after another.
        await box.focus();
        // oxlint-disable-next-line no-await-in-loop -- one field after another.
        await page.keyboard.press("ControlOrMeta+A");
        // oxlint-disable-next-line no-await-in-loop -- one field after another.
        await page.keyboard.press("Backspace");
        // oxlint-disable-next-line no-await-in-loop -- main's echo comes back.
        await page.waitForTimeout(300);

        // oxlint-disable-next-line no-await-in-loop -- one field after another.
        const label = await focusedLabel(page);

        if (label !== name) {
          problems.push(`clearing ${name} left the keyboard on “${label}”`);
        }
      }

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: UNIFORM_VIEW },
    name: "shelf-uniform-details-cleared-field",
    page: "shelf",
  },
  {
    // A click on a step's words in the open row ticks it, a second unticks it, and the row stays open.
    act: async (page) => {
      await select(page, 10);
    },
    check: async (page) => {
      const row = item(page, 10);
      const steps = row.getByRole("list", { name: "Next steps" });

      const words = steps.getByText("Book the lift for the delivery day", {
        exact: true,
      });

      const box = steps.getByRole("checkbox", {
        name: "Book the lift for the delivery day",
      });

      await words.click();

      const ticked = await box.getAttribute("aria-checked");

      // Past the double-click time, so the second click is a click of its own.
      await page.waitForTimeout(700);
      await words.click();

      const unticked = await box.getAttribute("aria-checked");

      const ops = await applied(page);
      const toggles = ops.filter((op) => op.type === "toggleStep").length;

      const open = {
        current: await row.getAttribute("aria-current"),
        details: await page.locator("[data-details-view]").count(),
        editing: await page.getByRole("textbox", { name: "Edit item" }).count(),
      };

      return ticked === "true" &&
        unticked === "false" &&
        toggles === 2 &&
        isDeepStrictEqual(open, { current: "true", details: 0, editing: 0 })
        ? null
        : `clicks on the step's words: ${JSON.stringify({ open, ticked, toggles, unticked })}`;
    },
    data: { view: shelfView() },
    name: "shelf-step-words-tick",
    page: "shelf",
  },
  // For the owner: details of a text entry with a picture attached, an image entry and a file entry, side by side.
  {
    act: async (page) => {
      await details(page, 921);
    },
    data: { view: UNIFORM_VIEW },
    layoutCheck: true,
    name: "r11-details-text",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 11);
    },
    data: { view: UNIFORM_VIEW },
    layoutCheck: true,
    name: "r11-details-image",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 13);
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "r11-details-file",
    page: "shelf",
  },
];

// Where a file came from (release/r11): its folder on the row's second line, and in details' Source as a link that shows the file in Finder or File Explorer.

/** Where each system keeps the home folder main reports; no part of it may show on the page. */
const ORIGIN_HOME: Readonly<Record<Platform, string>> = {
  macos: "/Users/anna",
  windows: "C:\\Users\\anna",
};

/** A near folder, and one deep enough that the narrowest shelf shows only its end, as each system writes them. */
const ORIGIN_FOLDERS: Readonly<
  Record<Platform, { readonly near: string; readonly far: string }>
> = {
  macos: {
    far: "/Users/anna/Documents/Kunden/Rieder Immobilien AG/Angebote 2026/Endfassung",
    near: "/Users/anna/Projects/Handover",
  },
  windows: {
    far: "C:\\Users\\anna\\Documents\\Kunden\\Rieder Immobilien AG\\Angebote 2026\\Endfassung",
    near: "C:\\Users\\anna\\Documents\\Handover",
  },
};

/** The folders as the shelf writes them, from home. */
const ORIGIN_SHOWN: Readonly<
  Record<Platform, { readonly near: string; readonly far: string }>
> = {
  macos: {
    far: "~/Documents/Kunden/Rieder Immobilien AG/Angebote 2026/Endfassung",
    near: "~/Projects/Handover",
  },
  windows: {
    far: "~\\Documents\\Kunden\\Rieder Immobilien AG\\Angebote 2026\\Endfassung",
    near: "~\\Documents\\Handover",
  },
};

const ORIGIN_ACTION: Readonly<Record<Platform, string>> = {
  macos: "Show in Finder",
  windows: "Show in File Explorer",
};

const originItem = (
  n: number,
  folder: string,
  separator: string,
  name: string
) => ({
  ...base(n, 10 + n - 1200),
  ...cameWith(""),
  attachments: [
    heldFile({
      bytes: 2_480_000,
      n,
      name,
      origin: `${folder}${separator}${name}`,
      stored: `${uuid(n)}.pdf`,
    }),
  ],
  via: "file",
});

const originView = (platform: Platform) => {
  const separator = platform === "macos" ? "/" : "\\";
  const folders = ORIGIN_FOLDERS[platform];

  return {
    ...shelfView(),
    doc: {
      ...DOC,
      items: [
        originItem(1200, folders.near, separator, "keys.pdf"),
        originItem(1201, folders.far, separator, "quote-2026-114.pdf"),
      ],
    },
    home: ORIGIN_HOME[platform],
  };
};

/** No part of the home folder shows on the page, in its words or in a tooltip. */
const noHomeShown = async (
  page: Page,
  platform: Platform
): Promise<string | null> => {
  const home = ORIGIN_HOME[platform];

  const shown = await page.evaluate(() => [
    document.body.textContent,
    ...[...document.querySelectorAll("[title]")].map(
      (each) => each.getAttribute("title") ?? ""
    ),
  ]);

  const named = shown.find((each) => each.includes(home));

  return named === undefined
    ? null
    : `the page shows the home folder ${home}: “${named}”`;
};

const OriginLineSchema = z
  .object({
    cut: z.boolean(),
    endShows: z.boolean(),
    height: z.number(),
    startShows: z.boolean(),
    title: z.string().nullable(),
  })
  .nullable();

/**
 * A folder's line inside `scope`: how high it is, whether it shows cut,
 * whether its first and last characters lie inside its box, and its
 * tooltip.
 */
const originLine = async (scope: Locator, folder: string) =>
  OriginLineSchema.parse(
    await scope.evaluate((row, words) => {
      const text = [...row.querySelectorAll("*")]
        .flatMap((each) =>
          [...each.childNodes].filter(
            (node) => node.nodeType === Node.TEXT_NODE
          )
        )
        .find((node) => node.textContent === words);

      const box = text?.parentElement?.closest("[title], span");

      if (text === undefined || box === null || box === undefined) {
        return null;
      }

      const bounds = box.getBoundingClientRect();

      const inside = (start: number) => {
        const range = new Range();

        range.setStart(text, start);
        range.setEnd(text, start + 1);

        const { left, right } = range.getBoundingClientRect();

        return left >= bounds.left - 0.5 && right <= bounds.right + 0.5;
      };

      return {
        cut: box.scrollWidth > box.clientWidth,
        endShows: inside(words.length - 1),
        height: bounds.height,
        startShows: inside(0),
        title: box.getAttribute("title"),
      };
    }, folder)
  );

/**
 * The near folder shows whole on its row's second line, alone: no size
 * follows it. The far one stays on one line and loses its start, never its
 * end, and its tooltip gives it whole. No part of home shows.
 */
const originRows = async (
  page: Page,
  platform: Platform
): Promise<string | null> => {
  const { far, near: close } = ORIGIN_SHOWN[platform];

  const [whole, cut] = await Promise.all([
    originLine(item(page, 1200), close),
    originLine(item(page, 1201), far),
  ]);

  if (whole === null || cut === null) {
    return `a row's second line doesn't say the folder its file came from: ${JSON.stringify({ cut, whole })}`;
  }

  if (whole.cut || !whole.startShows || !whole.endShows) {
    return `“${close}” must show whole: ${JSON.stringify(whole)}`;
  }

  const sized = await item(page, 1200).getByText("2.5 MB").count();

  if (sized > 0) {
    return "the row must not say the file's size after its folder";
  }

  if (cut.height > 17) {
    return `“${far}” must keep to one line: ${cut.height.toFixed(1)} px high`;
  }

  if (!cut.cut || cut.startShows || !cut.endShows) {
    return `“${far}” must lose its start, never its end: ${JSON.stringify(cut)}`;
  }

  if (cut.title !== far) {
    return `the cut line's tooltip must give the folder whole, not “${cut.title}”`;
  }

  return await noHomeShown(page, platform);
};

/** Details' Source, where a file's folder shows. */
const detailsSource = (page: Page) =>
  page
    .locator("[data-details-view]")
    .getByRole("region", { exact: true, name: "Source" });

/**
 * Details' Source shows the folder a file came from as its link, as a page's
 * source is one: named and titled for what it does, with no button beside
 * Source's label. A click, and Return on it, each ask main to show the file
 * by its ids alone.
 */
const folderLinkProblem = async (
  page: Page,
  platform: Platform,
  folder: string,
  ids: { readonly attachmentId: string; readonly id: string }
): Promise<string | null> => {
  const source = detailsSource(page);
  const action = ORIGIN_ACTION[platform];

  const beside = await source
    .locator(":scope > div")
    .first()
    .getByRole("button")
    .allTextContents();

  if (beside.length > 0) {
    return `Source must hold no button beside its label, the folder is the link: ${JSON.stringify(beside)}`;
  }

  const link = source.getByRole("button", { exact: true, name: action });

  if ((await link.count()) !== 1) {
    return `details' Source must hold one link named “${action}”, not ${await link.count()}`;
  }

  const [words, title] = await Promise.all([
    link.textContent(),
    link.getAttribute("title"),
  ]);

  if (words !== folder) {
    return `the link named “${action}” must read the folder “${folder}”, not “${words}”`;
  }

  if (title !== action) {
    return `the folder link's tooltip must be “${action}”, not “${title}”`;
  }

  const earlier = await calls(page);

  await link.click();
  await link.focus();
  await page.keyboard.press("Enter");

  const since = await calls(page, earlier.length);

  const sent = since.filter(
    (call) => call.call === "showAttachmentFile" || call.call === "openLink"
  );

  const shown = { arg: ids, call: "showAttachmentFile" };

  return isDeepStrictEqual(sent, [shown, shown])
    ? null
    : `a click and Return on the folder link must each ask main to show the file by its ids alone, not ${JSON.stringify(sent)}`;
};

/** Details' Source shows the near folder whole as the link that shows the file. */
const originDetails = async (
  page: Page,
  platform: Platform
): Promise<string | null> =>
  (await noHomeShown(page, platform)) ??
  (await folderLinkProblem(page, platform, ORIGIN_SHOWN[platform].near, {
    attachmentId: uuid(1200),
    id: uuid(1200),
  }));

/**
 * The far folder's link in details stays on one line, as a page's source
 * does, and loses its start, never its end; its tooltip gives the folder
 * whole, then what a click does.
 */
const originDetailsFar = async (
  page: Page,
  platform: Platform
): Promise<string | null> => {
  const { far } = ORIGIN_SHOWN[platform];
  const action = ORIGIN_ACTION[platform];

  const link = detailsSource(page).getByRole("button", {
    exact: true,
    name: action,
  });

  if ((await link.count()) !== 1) {
    return `details' Source must hold one link named “${action}”, not ${await link.count()}`;
  }

  const [line, title] = await Promise.all([
    originLine(link, far),
    link.getAttribute("title"),
  ]);

  if (line === null) {
    return `the link named “${action}” doesn't say “${far}”`;
  }

  if (line.height > 17) {
    return `“${far}” must keep to one line: ${line.height.toFixed(1)} px high`;
  }

  if (!line.cut || line.startShows || !line.endShows) {
    return `“${far}” must lose its start, never its end: ${JSON.stringify(line)}`;
  }

  if (title !== `${far}\n${action}`) {
    return `the cut link's tooltip must give the folder whole, then “${action}”, not “${title}”`;
  }

  return await noHomeShown(page, platform);
};

const FILE_ORIGIN_SCENES: readonly Scene[] = (
  ["macos", "windows"] as const
).flatMap((platform): Scene[] => [
  // No layoutCheck: it measures each box inside a card unclipped, and the far folder runs past the card's start by design.
  {
    check: async (page) => await originRows(page, platform),
    data: { view: originView(platform) },
    name: `file-origin-row-${platform}`,
    page: "shelf",
    platforms: [platform],
    width: NARROWEST,
  },
  {
    act: async (page) => {
      await searchFor(page, "handover");
    },
    // Only the folder holds "handover": the file is keys.pdf.
    check: async (page) => {
      const folder = ORIGIN_SHOWN[platform].near;

      const marked = await page.evaluate(
        (id) =>
          [...(CSS.highlights.get("shelf-search") ?? [])].flatMap((range) =>
            range instanceof Range &&
            range.startContainer.parentElement?.closest(
              `[data-item-id="${id}"]`
            )
              ? [
                  {
                    in: range.startContainer.textContent ?? "",
                    words: range.toString(),
                  },
                ]
              : []
          ),
        uuid(1200)
      );

      return marked.some(
        (each) => each.in === folder && each.words.toLowerCase() === "handover"
      )
        ? null
        : `a search for the folder a file came from must mark it in “${folder}”, not ${JSON.stringify(marked)}`;
    },
    data: { view: originView(platform) },
    name: `file-origin-search-${platform}`,
    page: "shelf",
    platforms: [platform],
  },
  {
    act: async (page) => {
      await details(page, 1200);
    },
    check: async (page) => await originDetails(page, platform),
    data: { view: originView(platform) },
    layoutCheck: true,
    name: `file-origin-details-${platform}`,
    page: "shelf",
    platforms: [platform],
    width: NARROWEST,
  },
  // No layoutCheck: it measures each box unclipped, and the far folder runs past the link's start by design.
  {
    act: async (page) => {
      await details(page, 1201);
    },
    check: async (page) => await originDetailsFar(page, platform),
    data: { view: originView(platform) },
    name: `file-origin-details-far-${platform}`,
    page: "shelf",
    platforms: [platform],
    width: NARROWEST,
  },
]);

// Each attached file shows where it came from (release/r14): the folder of the tile picked in details' Source, and every tile's folder in its name and its tooltip.

/** A folder outside home, as each system writes it: it shows as it is. */
const OUTSIDE_HOME: Readonly<Record<Platform, string>> = {
  macos: "/Volumes/Share/Scans",
  windows: "D:\\Scans",
};

/** The three files' folders, as stored and as the shelf writes them, in the entry's order. */
const threeFolders = (platform: Platform) => [
  {
    name: "keys.pdf",
    shown: ORIGIN_SHOWN[platform].near,
    stored: ORIGIN_FOLDERS[platform].near,
  },
  {
    name: "quote-2026-114.pdf",
    shown: ORIGIN_SHOWN[platform].far,
    stored: ORIGIN_FOLDERS[platform].far,
  },
  {
    name: "scan-0042.pdf",
    shown: OUTSIDE_HOME[platform],
    stored: OUTSIDE_HOME[platform],
  },
];

/** Three files dropped together from three folders, then a picture pasted from the clipboard, which came from none. */
const threeFoldersView = (platform: Platform) => {
  const separator = platform === "macos" ? "/" : "\\";

  return {
    ...shelfView(),
    doc: {
      ...DOC,
      items: [
        {
          ...base(1600, 10),
          ...cameWith(""),
          attachments: [
            ...threeFolders(platform).map((file, index) =>
              heldFile({
                bytes: 2_480_000,
                n: 1601 + index,
                name: file.name,
                origin: `${file.stored}${separator}${file.name}`,
                stored: `${uuid(1601 + index)}.pdf`,
              })
            ),
            heldPicture({ image: LOGIN, n: 1604, name: "Pasted image" }),
          ],
          via: "file",
        },
      ],
    },
    home: ORIGIN_HOME[platform],
  };
};

/** The folder details' Source shows as its link, or null when it shows none. */
const sourceFolder = async (
  page: Page,
  platform: Platform
): Promise<string | null> => {
  const link = detailsSource(page).getByRole("button", {
    exact: true,
    name: ORIGIN_ACTION[platform],
  });

  return (await link.count()) === 0 ? null : await link.textContent();
};

/** What details' Source should show for each tile in turn: each file by its path, and for the pasted picture, which came from none, the entry's folder, as with no tile selected. */
const foldersByTile = (platform: Platform): readonly (string | null)[] => {
  const separator = platform === "macos" ? "/" : "\\";
  const files = threeFolders(platform);

  return [
    ...files.map((file) => `${file.shown}${separator}${file.name}`),
    files[0]?.shown ?? null,
  ];
};

/**
 * A click on each tile in details, and the keyboard moving onto each with
 * Tab, makes Source name that tile's file by its path; the pasted picture
 * came from none, so Source is the entry's. Each tile's name ends with its
 * folder; the picture's names none.
 */
const sourceByTile = async (
  page: Page,
  platform: Platform
): Promise<string | null> => {
  const tiles = page.locator("[data-attachment-grid] [data-tile]");
  const expected = foldersByTile(platform);

  const labels = await tiles.evaluateAll((each) =>
    each.map((tile) => tile.getAttribute("aria-label") ?? "")
  );

  // A tile names its folder; Source names the file by its path.
  const tileFolders = [
    ...threeFolders(platform).map((file) => file.shown),
    null,
  ];

  const unnamed = labels.flatMap((label, index) => {
    const folder = tileFolders[index];

    return (
      folder === null || folder === undefined
        ? label.includes(", from ")
        : !label.endsWith(`, from ${folder}`)
    )
      ? [label]
      : [];
  });

  if (labels.length !== expected.length || unnamed.length > 0) {
    return `each tile's name must end with its folder, and the pasted picture's with none: ${JSON.stringify(labels)}`;
  }

  const clicked: (string | null)[] = [];

  for (const index of expected.keys()) {
    // oxlint-disable-next-line no-await-in-loop -- one tile after another, as a person clicks them.
    await tiles.nth(index).click();
    // oxlint-disable-next-line no-await-in-loop -- Source after that click.
    clicked.push(await sourceFolder(page, platform));
  }

  if (!isDeepStrictEqual(clicked, expected)) {
    return `a click on each tile must make Source name its file, and the entry's folder for the pasted picture: ${JSON.stringify(clicked)}`;
  }

  await tiles.first().focus();

  const keyed: (string | null)[] = [await sourceFolder(page, platform)];

  // Tab steps onto each tile, then its ×.
  for (
    let presses = 0;
    keyed.length < expected.length && presses < 12;
    presses += 1
  ) {
    // oxlint-disable-next-line no-await-in-loop -- one Tab at a time, as a person presses it.
    await page.keyboard.press("Tab");

    // oxlint-disable-next-line no-await-in-loop -- as above.
    const onTile = await page.evaluate(
      () =>
        document.activeElement instanceof HTMLElement &&
        document.activeElement.dataset.tile !== undefined
    );

    if (!onTile) {
      continue;
    }

    // oxlint-disable-next-line no-await-in-loop -- Source after that Tab.
    keyed.push(await sourceFolder(page, platform));
  }

  return isDeepStrictEqual(keyed, expected)
    ? await noHomeShown(page, platform)
    : `Tab onto each tile must make Source name its file, and the entry's folder for the pasted picture: ${JSON.stringify(keyed)}`;
};

/**
 * Each tile in the open row names its folder under its name in its tooltip
 * and at the end of its name; the pasted picture, shown large, names none.
 * Keyboard on a tile leaves the row's line on the entry's folder, and the
 * row keeps its height.
 */
const rowTileFolders = async (
  page: Page,
  platform: Platform
): Promise<string | null> => {
  const row = item(page, 1600);
  const files = threeFolders(platform);

  const tiles = await row
    .locator("[data-attachment-strip] button[draggable]")
    .evaluateAll((each) =>
      each.map((tile) => ({
        label: tile.getAttribute("aria-label") ?? "",
        title: tile.getAttribute("title") ?? "",
      }))
    );

  const named = files.map((file) => ({
    label: `${file.name} · 2.5 MB, from ${file.shown}`,
    title: `${file.name} · 2.5 MB\nFrom ${file.shown}\nDouble-click to open, or drag into another app`,
  }));

  if (!isDeepStrictEqual(tiles, named)) {
    return `each tile in the open row must name its folder: ${JSON.stringify(tiles)}`;
  }

  const picture = openRowPicture(page, 1600);

  const [pictureLabel, pictureTitle] = await Promise.all([
    picture.getAttribute("aria-label"),
    picture.getAttribute("title"),
  ]);

  if (
    pictureLabel !== "Open: Pasted image" ||
    pictureTitle !== "Click to open, or drag into another app"
  ) {
    return `the pasted picture came from no folder and must name none: ${JSON.stringify({ pictureLabel, pictureTitle })}`;
  }

  const [first] = files;
  const before = await row.boundingBox();
  const lines: boolean[] = [];

  for (const index of files.keys()) {
    // oxlint-disable-next-line no-await-in-loop -- one tile after another.
    await row
      .locator("[data-attachment-strip] button[draggable]")
      .nth(index)
      .focus();
    // oxlint-disable-next-line no-await-in-loop -- the line while that tile has the keyboard.
    lines.push((await originLine(row, first?.shown ?? "")) !== null);
  }

  const after = await row.boundingBox();

  if (lines.includes(false)) {
    return `the row's line must keep the entry's folder “${first?.shown}” while a tile has the keyboard`;
  }

  if (Math.abs((after?.height ?? 0) - (before?.height ?? 0)) > 0.5) {
    return `the row must keep its height while the keyboard moves over its tiles: ${before?.height} px, then ${after?.height} px`;
  }

  return await noHomeShown(page, platform);
};

/** The closed row's one line names the first file's folder, as #87 has it, and no other. */
const closedRowFolder = async (
  page: Page,
  platform: Platform
): Promise<string | null> => {
  const [first, ...rest] = threeFolders(platform);
  const row = item(page, 1600);
  const text = (await row.textContent()) ?? "";
  const others = rest.filter((file) => text.includes(file.shown));

  return text.includes(first?.shown ?? "") && others.length === 0
    ? null
    : `the closed row must name only the first file's folder “${first?.shown}”: ${JSON.stringify(text)}`;
};

const ATTACHMENT_SOURCE_SCENES: readonly Scene[] = (
  ["macos", "windows"] as const
).flatMap((platform) =>
  (
    [
      ["narrow", NARROWEST],
      ["normal", undefined],
    ] as const
  ).flatMap(([size, width]): Scene[] => [
    {
      check: async (page) => await closedRowFolder(page, platform),
      data: { view: threeFoldersView(platform) },
      name: `attachment-source-closed-${size}-${platform}`,
      page: "shelf",
      platforms: [platform],
      width,
    },
    {
      act: async (page) => {
        await select(page, 1600);
      },
      check: async (page) => await rowTileFolders(page, platform),
      data: { view: threeFoldersView(platform) },
      name: `attachment-source-row-${size}-${platform}`,
      page: "shelf",
      platforms: [platform],
      width,
    },
    {
      act: async (page) => {
        await details(page, 1600);
      },
      check: async (page) => await sourceByTile(page, platform),
      data: { view: threeFoldersView(platform) },
      name: `attachment-source-details-${size}-${platform}`,
      page: "shelf",
      platforms: [platform],
      width,
    },
  ])
);

// A tile selects on one click and opens on two; the selected one is outlined, Source and the pin labels name it, and pins are named in details (release/r14).

/** Two files from two folders and two pictures, the first with pins, as an entry with words holds them; and a note with one file, closed. */
const tilesView = (platform: Platform) => {
  const separator = platform === "macos" ? "/" : "\\";
  const folders = ORIGIN_FOLDERS[platform];

  return {
    ...shelfView(),
    doc: {
      ...DOC,
      items: [
        {
          ...base(1700, 10),
          attachments: [
            heldFile({
              bytes: 2_480_000,
              n: 1701,
              name: "keys.pdf",
              origin: `${folders.near}${separator}keys.pdf`,
              stored: `${uuid(1701)}.pdf`,
            }),
            heldPicture({
              image: LOGIN,
              n: 1702,
              name: "Board",
              pins: [
                { x: 240, y: 160 },
                { label: "Exit", x: 600, y: 400 },
              ],
            }),
            heldFile({
              bytes: 2_480_000,
              n: 1703,
              name: "quote-2026-114.pdf",
              origin: `${folders.far}${separator}quote-2026-114.pdf`,
              stored: `${uuid(1703)}.pdf`,
            }),
            heldPicture({ image: LOGIN, n: 1704, name: "Desk" }),
          ],
          captured: null,
          html: null,
          links: [],
          text: "Handover packet for the new office",
          via: "typed",
        },
        {
          ...base(1710, 20),
          attachments: [
            heldFile({
              bytes: 2_480_000,
              n: 1711,
              name: "floor-plan.pdf",
              origin: `${folders.near}${separator}floor-plan.pdf`,
              stored: `${uuid(1711)}.pdf`,
            }),
          ],
          captured: null,
          html: null,
          links: [],
          text: "Check the floor plan",
          via: "typed",
        },
      ],
    },
    home: ORIGIN_HOME[platform],
  };
};

/** What the page asked to open since `from`, each as it was asked. */
const openedArgs = async (page: Page, from: number) => {
  const opened = await opensSince(page, from);

  return opened.map((each) => each.arg);
};

/** Which tiles say they are selected, and which draw a ring around themselves. */
const tileMarks = async (tiles: Locator) =>
  await tiles.evaluateAll((each) =>
    each.map((tile) => ({
      ring: getComputedStyle(tile).boxShadow !== "none",
      selected: tile.getAttribute("aria-current") === "true",
    }))
  );

/** Only the tile at `index` is selected and outlined; null for none. */
const onlyMarked = (count: number, index: number | null) =>
  Array.from({ length: count }, (_, at) => ({
    ring: at === index,
    selected: at === index,
  }));

/** Nothing on the page offers to move pins: the drawing window places them, on a double-click. */
const noMovePins = async (page: Page): Promise<string | null> =>
  (await page.getByText("Move pins").count()) === 0
    ? null
    : "details still offer Move pins";

/**
 * Details of an entry with two files and two pictures. With no tile picked,
 * the picture with pins is selected for you, outlined, and its labels are
 * named in place, with nothing opened. A click on each tile outlines it
 * alone, opens nothing, and Source names it: a file by its path, a picture
 * from no folder not at all. A double-click opens a tile, and Return the
 * one the keyboard is on. Add Pins… stays in Add to item.
 */
const tilesInDetails = async (
  page: Page,
  platform: Platform
): Promise<string | null> => {
  const problems: string[] = [];
  const start = await callCount(page);
  const tiles = page.locator("[data-attachment-grid] [data-tile]");
  const separator = platform === "macos" ? "/" : "\\";
  const shownAt = ORIGIN_SHOWN[platform];

  const atStart = await tileMarks(tiles);

  if (!isDeepStrictEqual(atStart, onlyMarked(4, 1))) {
    problems.push(
      `with no tile picked, the picture with pins must be selected and outlined alone: ${JSON.stringify(atStart)}`
    );
  }

  const labels = page.getByRole("region", {
    exact: true,
    name: "Pins on Board",
  });

  const label = labels.getByRole("textbox", { name: "Label for pin 1" });

  if ((await label.count()) === 1) {
    await label.click();
    await label.fill("Front door");
    await label.press("Enter");
    await page.waitForTimeout(300);

    const ops = await applied(page);

    const named = ops.some(
      (op) =>
        op.type === "setAttachmentPins" &&
        JSON.stringify(op).includes("Front door")
    );

    if (!named) {
      problems.push("a label typed under the tiles saved no pin label");
    }
  } else {
    problems.push(
      "the pin labels of the one picture with pins must show, titled for it, with no tile picked"
    );
  }

  const expected = [
    `${shownAt.near}${separator}keys.pdf`,
    null,
    `${shownAt.far}${separator}quote-2026-114.pdf`,
    null,
  ];

  for (const [index, source] of expected.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one tile after another, as a person clicks them.
    await tiles.nth(index).click();
    // oxlint-disable-next-line no-await-in-loop -- the page after that click.
    await page.waitForTimeout(100);

    // oxlint-disable-next-line no-await-in-loop -- as above.
    const [marks, shown] = await Promise.all([
      tileMarks(tiles),
      sourceFolder(page, platform),
    ]);

    if (!isDeepStrictEqual(marks, onlyMarked(4, index))) {
      problems.push(
        `a click on tile ${index + 1} must select and outline it alone: ${JSON.stringify(marks)}`
      );
    }

    if (shown !== source) {
      problems.push(
        `with tile ${index + 1} selected, Source must name ${JSON.stringify(source)}, not ${JSON.stringify(shown)}`
      );
    }
  }

  const clicked = await opensSince(page, start);

  if (clicked.length > 0) {
    problems.push(`one click on a tile opened ${JSON.stringify(clicked)}`);
  }

  if ((await labels.count()) !== 1) {
    problems.push(
      "the one picture's pin labels must stay while another tile is selected"
    );
  }

  const beforeDouble = await callCount(page);

  for (const index of expected.keys()) {
    // oxlint-disable-next-line no-await-in-loop -- one tile after another.
    await tiles.nth(index).dblclick();
  }

  await page.waitForTimeout(100);

  const ids = [1701, 1702, 1703, 1704];

  const opened = await openedArgs(page, beforeDouble);

  const wanted = ids.map((n) => ({
    attachmentId: uuid(n),
    id: uuid(1700),
    pinMode: false,
  }));

  if (!isDeepStrictEqual(opened, wanted)) {
    problems.push(
      `a double-click on each tile must open it once: ${JSON.stringify(opened)}`
    );
  }

  const beforeKey = await callCount(page);

  await tiles.first().focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);

  const keyed = await openedArgs(page, beforeKey);

  if (!isDeepStrictEqual(keyed, wanted.slice(0, 1))) {
    problems.push(
      `Return on the file's tile must open it: ${JSON.stringify(keyed)}`
    );
  }

  const moves = await noMovePins(page);

  if (moves !== null) {
    problems.push(moves);
  }

  await page.getByRole("button", { name: "Add to item" }).click();

  const addPins = await page
    .getByRole("menuitem", { exact: true, name: "Add Pins…" })
    .waitFor({ timeout: 2000 })
    .then(() => true)
    .catch(() => false);

  await page.keyboard.press("Escape");

  if (!addPins) {
    problems.push("Add to item must still offer Add Pins…");
  }

  return problems.length === 0 ? null : problems.join("; ");
};

/**
 * The open row's tiles: the first picture shows large, so its two files and
 * the second picture are tiles. A click on each outlines it alone and opens
 * nothing; a double-click opens it once and edits no words.
 */
const tilesInRow = async (page: Page): Promise<string | null> => {
  const problems: string[] = [];
  const row = item(page, 1700);
  const tiles = row.locator("[data-attachment-strip] button[draggable]");
  const start = await callCount(page);
  const count = await tiles.count();

  if (count !== 3) {
    problems.push(`the open row must show three tiles, not ${count}`);
  }

  for (const index of Array.from({ length: count }, (_, at) => at)) {
    // oxlint-disable-next-line no-await-in-loop -- one tile after another, as a person clicks them.
    await tiles.nth(index).click();
    // oxlint-disable-next-line no-await-in-loop -- the row after that click.
    const marks = await tileMarks(tiles);

    if (!isDeepStrictEqual(marks, onlyMarked(count, index))) {
      problems.push(
        `a click on the row's tile ${index + 1} must select and outline it alone: ${JSON.stringify(marks)}`
      );
    }
  }

  const clicked = await opensSince(page, start);

  if (clicked.length > 0) {
    problems.push(
      `one click on a row's tile opened ${JSON.stringify(clicked)}`
    );
  }

  const beforeDouble = await callCount(page);

  for (const index of Array.from({ length: count }, (_, at) => at)) {
    // oxlint-disable-next-line no-await-in-loop -- one tile after another.
    await tiles.nth(index).dblclick();
  }

  await page.waitForTimeout(300);

  const opened = await openedArgs(page, beforeDouble);

  const wanted = [1701, 1703, 1704].map((n) => ({
    attachmentId: uuid(n),
    id: uuid(1700),
    pinMode: false,
  }));

  if (!isDeepStrictEqual(opened, wanted)) {
    problems.push(
      `a double-click on each of the row's tiles must open it once: ${JSON.stringify(opened)}`
    );
  }

  if ((await row.locator('textarea, [contenteditable="true"]').count()) > 0) {
    problems.push("a double-click on a row's tile started an edit");
  }

  return problems.length === 0 ? null : problems.join("; ");
};

/** A double-click on a closed row's file opens that file once, as one on its picture opens the picture. */
const closedFileOpens = async (page: Page): Promise<string | null> => {
  const before = await callCount(page);
  const at = await boxOf(preview(page, 1710));

  await page.mouse.dblclick((at.left + at.right) / 2, (at.top + at.bottom) / 2);
  await page.waitForTimeout(300);

  const opened = await openedArgs(page, before);

  return isDeepStrictEqual(opened, [
    { attachmentId: uuid(1711), id: uuid(1710), pinMode: false },
  ])
    ? null
    : `a double-click on the closed row's file must open it once: ${JSON.stringify(opened)}`;
};

/** The stops Tab makes from the first tile to Add to item: each tile and its ×, the pinned picture's labels after its own tile, and the same labels, which stay under the tiles, after the last. */
const TILE_TAB_STOPS = [
  "keys.pdf",
  "Remove keys.pdf",
  "Board",
  "Remove Board",
  "Label for pin 1",
  "Label for pin 2",
  "quote-2026-114.pdf",
  "Remove quote-2026-114.pdf",
  "Desk",
  "Remove Desk",
  "Label for pin 1",
  "Label for pin 2",
  "Add to item",
];

/**
 * Tab from the first tile goes through every tile, on from the last one
 * through the pin labels under the tiles, and out to Add to item; Shift+Tab
 * from there comes back through the same stops. The labels are the second
 * tile's, and the tiles after it have no pins.
 */
const tabsThroughTiles = async (page: Page): Promise<string | null> => {
  const [start, ...order] = TILE_TAB_STOPS;

  await page.locator("[data-attachment-grid] [data-tile]").first().focus();

  const forward = await tabStops(page, "Tab", order.length);

  if (!isDeepStrictEqual(forward, order)) {
    return `Tab from the first tile went through ${JSON.stringify(forward)}, not ${JSON.stringify(order)}`;
  }

  const back = await tabStops(page, "Shift+Tab", order.length);
  const before = [start, ...order.slice(0, -1)];
  const reversed = before.map((_, at) => before.at(-1 - at));

  return isDeepStrictEqual(back, reversed)
    ? null
    : `Shift+Tab from Add to item went back through ${JSON.stringify(back)}, not ${JSON.stringify(reversed)}`;
};

const TILE_SELECTION_SCENES: readonly Scene[] = (
  ["macos", "windows"] as const
).flatMap((platform) =>
  (
    [
      ["narrow", NARROWEST],
      ["normal", undefined],
    ] as const
  ).flatMap(([size, width]): Scene[] => [
    {
      act: async (page) => {
        await details(page, 1700);
      },
      check: async (page) => await tilesInDetails(page, platform),
      data: { view: tilesView(platform) },
      name: `attachment-tiles-details-${size}-${platform}`,
      page: "shelf",
      platforms: [platform],
      width,
    },
    {
      act: async (page) => {
        await select(page, 1700);
      },
      check: tilesInRow,
      data: { view: tilesView(platform) },
      name: `attachment-tiles-row-${size}-${platform}`,
      page: "shelf",
      platforms: [platform],
      width,
    },
    {
      check: closedFileOpens,
      data: { view: tilesView(platform) },
      name: `attachment-tiles-closed-${size}-${platform}`,
      page: "shelf",
      platforms: [platform],
      width,
    },
    {
      act: async (page) => {
        await details(page, 1700);
      },
      check: tabsThroughTiles,
      data: { view: tilesView(platform) },
      name: `attachment-tiles-details-tab-${size}-${platform}`,
      page: "shelf",
      platforms: [platform],
      width,
    },
  ])
);

/** Details' Add to item menu reads as words alone, as its fields do: no entry shows an icon, Attach Files…, Paste Image and New Drawing… included. */
const ADD_MENU_SCENES: readonly Scene[] = [
  {
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: "Attach Files…" }).waitFor();
    },
    check: async (page) => {
      const marked = await page
        .getByRole("menuitem")
        .evaluateAll((entries) =>
          entries
            .filter((entry) => entry.querySelector("svg") !== null)
            .map((entry) => entry.textContent.trim())
        );

      return marked.length === 0
        ? null
        : `Add to item's entries must show no icon: ${marked.join(", ")}`;
    },
    data: { view: shelfView() },
    name: "add-menu-no-icons",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
];

// Every entry is words plus attachments (release/r12/plan.md)

/** The tallest an open row shows its picture (row-parts.ts ROW_CAPS.picture). */
const ROW_PICTURE_MAX = 192;

/** A typed note with a pinned screenshot attached, and a file beside it. */
const R12_NOTE_SHOT = {
  ...base(1300, 30),
  attachments: [
    {
      ...attachedImage(60, "Screenshot"),
      image: LOGIN,
      pins: [
        { x: 760, y: 380 },
        { label: "Error text says nothing useful", x: 820, y: 780 },
      ],
    },
    attachedFile(61, "spacing-notes.pdf"),
  ],
  html: null,
  links: [],
  text: "Send the sign-in fixes to design",
  via: "typed",
};

/** The open row's large picture and its pins, measured: what is wrong, or null. */
const largePictureProblem = async (
  page: Page,
  n: number,
  file: string,
  pins: number
): Promise<string | null> => {
  const picture = openRowPicture(page, n);

  if ((await picture.count()) !== 1) {
    return `the open row ${n} shows no picture large`;
  }

  const [box, src, marked] = await Promise.all([
    boxOf(picture.locator("img")),
    picture.locator("img").getAttribute("src"),
    picture.locator("span[style*='--pin-x']").count(),
  ]);

  if (src?.endsWith(file) !== true) {
    return `the open row ${n}'s large picture shows ${String(src)}, not ${file}`;
  }

  if (tall(box) < 48 || tall(box) > ROW_PICTURE_MAX + 0.5) {
    return `the open row ${n}'s picture must be large and at most ${ROW_PICTURE_MAX} px high: ${tall(box).toFixed(1)} px`;
  }

  return marked === pins
    ? null
    : `the open row ${n}'s picture shows ${marked} pins, not ${pins}`;
};

/** A file name that wraps to two lines in an open row at the shelf's narrowest. */
const WRAPPING_FILE = "Quartalsübersicht_Büroumzug_dritter_Stock_final_v12.pdf";

/** The kinds shelf with its file entry (1104), which has no words, named WRAPPING_FILE. */
const wrappingFileView = () => ({
  ...kindsView(),
  doc: {
    ...DOC,
    items: KINDS.map((each) =>
      each.id === uuid(1104)
        ? {
            ...each,
            attachments: [
              heldFile({
                bytes: 2_480_000,
                n: 1104,
                name: WRAPPING_FILE,
                stored: `${uuid(1104)}.pdf`,
              }),
            ],
          }
        : each
    ),
  },
});

const R12_ROW_SCENES: readonly Scene[] = [
  {
    // An open screenshot entry reads its words as a note does, then its picture, at most 192 px high, with its three pins.
    act: async (page) => {
      await select(page, 11);
    },
    check: async (page) => {
      const words = item(page, 11).locator("[data-row-note]");

      if ((await words.count()) !== 1) {
        return "the open screenshot entry's words must show as an open note's do, in [data-row-note]";
      }

      const said = (await words.textContent()) ?? "";

      if (!said.includes(LOGIN_TITLE) || !said.includes(LOGIN_NOTE)) {
        return `the open screenshot entry's words read “${said}”, not its title and caption`;
      }

      const picture = await largePictureProblem(page, 11, LOGIN.file, 3);

      if (picture !== null) {
        return picture;
      }

      const [text, shown] = await Promise.all([
        boxOf(words),
        boxOf(openRowPicture(page, 11)),
      ]);

      return shown.top >= text.bottom - 0.5
        ? null
        : `the words must come before the picture: ${JSON.stringify({ picture: shown.top, words: text.bottom })}`;
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "r12-row-open-words",
    page: "shelf",
  },
  {
    // A closed file entry shows its file's tile at its end, as a closed row shows its picture.
    check: async (page) => {
      const tile = preview(page, 1104);

      if ((await tile.count()) !== 1) {
        return "the closed file entry shows no tile at its end";
      }

      const [label, pictures] = await Promise.all([
        tile.getAttribute("aria-label"),
        tile.locator("img").count(),
      ]);

      return label?.startsWith("floor-plan-level-3.pdf · ") === true &&
        pictures === 0
        ? null
        : `the file's tile reads “${String(label)}” with ${pictures} pictures, not the file's name and none`;
    },
    data: { view: kindsView() },
    height: KINDS_HEIGHT,
    name: "r12-row-closed-file",
    page: "shelf",
  },
  {
    // An open file entry with no words reads the file's name, dimmed, as its one line; a click there types the words in details, the name as the editor's placeholder, and saves them as words.
    act: async (page) => {
      await select(page, 1104);
    },
    check: async (page) => {
      const row = item(page, 1104);
      const problem = await standInProblem(row, "floor-plan-level-3.pdf");

      if (problem !== null) {
        return problem;
      }

      await standIn(row).click();
      await page.waitForTimeout(250);

      const label = await focusedLabel(page);

      const placeholder = await page
        .locator('[data-details] [aria-label="Edit item"] p')
        .first()
        .evaluate((element) =>
          element instanceof HTMLElement
            ? element.dataset.placeholder
            : undefined
        );

      if (label !== "Edit item" || placeholder !== "floor-plan-level-3.pdf") {
        return `a click on the name put the keyboard in “${label}” with the placeholder “${String(placeholder)}”, not in details' words editor named for the file`;
      }

      await page.keyboard.type("Pallets for the move");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(100);

      const ops = await applied(page);

      const sent = ops.filter((op) => op.type === "editText");

      return sent.length > 0 &&
        sent.every((op) => op.id === uuid(1104)) &&
        sent.at(-1)?.text === "Pallets for the move"
        ? null
        : `the file's new words sent ${JSON.stringify(sent)}, not editText with them`;
    },
    data: { view: kindsView() },
    height: KINDS_HEIGHT,
    name: "r12-row-file-no-words",
    page: "shelf",
  },
  {
    // At the narrowest, a file name that wraps to two lines in details: the editor's placeholder wraps as the name did, so the fields under it stay put.
    act: async (page) => {
      await details(page, 1104);
    },
    check: async (page) => {
      const box = page.locator("[data-details]");

      const lines = await standIn(box).evaluate(
        (element) =>
          element.getBoundingClientRect().height /
          Number(getComputedStyle(element).lineHeight.replace("px", ""))
      );

      if (lines < 1.5 || lines > 3.5) {
        return `the file's name must wrap to two or three lines for this scene: it takes ${lines.toFixed(1)}`;
      }

      return await standInEditProblem(
        box,
        WRAPPING_FILE,
        box.locator(":scope > *").nth(1)
      );
    },
    data: { view: wrappingFileView() },
    height: KINDS_HEIGHT,
    name: "r12-details-file-no-words-wrapped",
    page: "shelf",
    width: NARROWEST,
  },
  {
    // In details, the same: the file's name, dimmed, where the words would be, and a click edits right there.
    act: async (page) => {
      await details(page, 1104);
    },
    check: async (page) => {
      const box = page.locator("[data-details]");

      return await ((await standInProblem(box, "floor-plan-level-3.pdf")) ??
        standInEditProblem(
          box,
          "floor-plan-level-3.pdf",
          box.locator(":scope > *").nth(1)
        ));
    },
    data: { view: kindsView() },
    height: KINDS_HEIGHT,
    name: "r12-details-file-no-words",
    page: "shelf",
  },
  {
    // A typed note with a screenshot attached shows it large when open, with its pins; the file stays a tile.
    act: async (page) => {
      await select(page, 1300);
    },
    check: async (page) => {
      const picture = await largePictureProblem(page, 1300, LOGIN.file, 2);

      if (picture !== null) {
        return picture;
      }

      const tiles = await item(page, 1300)
        .locator("[data-attachment-strip] button[draggable]")
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute("aria-label") ?? "")
        );

      return tiles.length === 1 && tiles[0]?.startsWith("spacing-notes.pdf · ")
        ? null
        : `the open note's tiles read ${JSON.stringify(tiles)}, not the file alone`;
    },
    data: { view: attachView([R12_NOTE_SHOT]) },
    layoutCheck: true,
    name: "r12-row-note-picture",
    page: "shelf",
  },
];

/** Where a scene's fake home folder is, on each system. */
const R12_HOME: Readonly<Record<Platform, string>> = {
  macos: "/Users/someone",
  windows: "C:\\Users\\someone",
};

/** A typed note with a file attached through Attach file, which keeps the folder it came from. */
const r12NoteFile = (platform: Platform) => {
  const separator = platform === "macos" ? "/" : "\\";

  return {
    ...base(1310, 20),
    attachments: [
      {
        ...attachedFile(62, "keys.pdf", 2_480_000),
        origin: [R12_HOME[platform], "Projects", "Handover", "keys.pdf"].join(
          separator
        ),
      },
    ],
    html: null,
    links: [],
    text: "Hand the keys over on Friday",
    via: "typed",
  };
};

const R12_FOLDER_SHOWN: Readonly<Record<Platform, string>> = {
  macos: "~/Projects/Handover/keys.pdf",
  windows: "~\\Projects\\Handover\\keys.pdf",
};

const R12_DETAILS_SCENES: readonly Scene[] = [
  ...(["macos", "windows"] as const).map((platform): Scene => ({
    // A note's attached file, once its tile is picked, shows where it came from in Source, as the link that shows it, which asks main by its ids.
    act: async (page) => {
      await details(page, 1310);
      await page.locator("[data-attachment-grid] [data-tile]").first().click();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const shown = (await page.locator("body").textContent()) ?? "";

      if (shown.includes(R12_HOME[platform])) {
        return `the page shows the home folder ${R12_HOME[platform]}`;
      }

      return await folderLinkProblem(
        page,
        platform,
        R12_FOLDER_SHOWN[platform],
        {
          attachmentId: uuid(962),
          id: uuid(1310),
        }
      );
    },
    data: {
      view: {
        ...shelfView(),
        doc: { ...DOC, items: [r12NoteFile(platform)] },
        home: R12_HOME[platform],
      },
    },
    layoutCheck: true,
    name: `r12-details-attached-origin-${platform}`,
    page: "shelf",
    platforms: [platform],
  })),
  {
    // A screenshot entry's details hold its title and caption in one words box, as a note's do: no Caption, no Title, and Return types in the words' own editor.
    act: async (page) => {
      await details(page, 11);
    },
    check: async (page) => {
      const [captions, titles] = await Promise.all([
        page.getByRole("textbox", { name: /^Caption/u }).count(),
        page.getByRole("textbox", { exact: true, name: "Title" }).count(),
      ]);

      if (captions > 0 || titles > 0) {
        return `the screenshot entry's details show ${captions} Caption and ${titles} Title fields, not one words box`;
      }

      const words =
        (await page.locator("[data-details] > *").first().textContent()) ?? "";

      if (!words.includes(LOGIN_TITLE) || !words.includes(LOGIN_NOTE)) {
        return `details' words box reads “${words}”, not the title and the caption`;
      }

      await page.keyboard.press("Enter");
      await page.waitForTimeout(100);

      const editor = await focusedLabel(page);

      return editor === "Edit item"
        ? null
        : `Return in the screenshot entry's details put the keyboard in “${editor}”, not in the words' own editor`;
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "r12-details-one-words-box",
    page: "shelf",
  },
  {
    // An image entry holding 12 attachments holds 13 with its own picture: the count reads 13, never 13/12.
    act: async (page) => {
      await details(page, 902);
    },
    check: async (page) => {
      const counts = await page
        .getByRole("region", { name: "Attachments" })
        .getByText(/^\d+(?:\/\d+)?$/u)
        .allTextContents();

      return isDeepStrictEqual(counts, ["13"])
        ? null
        : `the Attachments count reads ${JSON.stringify(counts)}, not “13”`;
    },
    data: { view: attachView([ATTACH_IMAGE]) },
    name: "r12-details-count-13",
    page: "shelf",
  },
];

const R12_MENU_SCENES: readonly Scene[] = [
  {
    // A typed note with a picture attached and no source: ⌘O in its menu annotates that picture.
    act: async (page) => {
      await openMenuOn(page, 906);
    },
    check: async (page) => {
      const annotate = page.getByRole("menuitem", { name: /^Annotate/u });

      if ((await annotate.count()) !== 1) {
        return "the menu of a note with a picture attached and no source offers no Annotate";
      }

      const before = await callCount(page);

      await annotate.click();
      await page.waitForTimeout(100);

      const opened = await opensSince(page, before);

      return isDeepStrictEqual(opened, [
        {
          arg: {
            attachmentId: uuid(940),
            id: uuid(906),
            pinMode: false,
            row: true,
          },
          call: "openAttachment",
        },
      ])
        ? null
        : `Annotate in the note's menu sent ${JSON.stringify(opened)}, not openAttachment for its picture`;
    },
    data: { view: ROW_ATTACH_VIEW },
    name: "r12-menu-annotate",
    page: "shelf",
  },
  {
    // An image entry's menu edits its words as every entry's does: Edit, not Edit Caption.
    act: async (page) => {
      await openMenuOn(page, 11);
    },
    check: async (page) => {
      const entries = await page
        .getByRole("menuitem")
        .evaluateAll((items) =>
          items.map((each) => (each.textContent ?? "").trim())
        );

      const edits = entries.filter((entry) => entry.startsWith("Edit"));

      return edits.length === 1 && !edits[0]?.startsWith("Edit Caption")
        ? null
        : `the image entry's menu edits with ${JSON.stringify(edits)}, not Edit`;
    },
    data: { view: shelfView() },
    name: "r12-menu-edit",
    page: "shelf",
  },
];

/** Rows that are mostly empty space: short words alone, short words over a short source, and one line of words beside a picture. */
const CARD_CLICK_ROWS = [
  {
    ...base(1500, 30),
    html: null,
    links: [],
    text: "Call Marco",
    via: "typed",
  },
  {
    ...base(1501, 25),
    context: {
      app: "Safari",
      appLink: null,
      title: "Keys",
      url: "https://example.com/keys",
    },
    html: null,
    links: [],
    text: "Ask for early keys",
    via: "selection",
  },
  {
    ...base(1502, 20),
    attachments: [attachedImage(1, "Scratch on the desk")],
    html: null,
    links: [],
    text: "Desk damage",
    via: "typed",
  },
];

const cardClickView = () => ({
  ...shelfView(),
  doc: { ...DOC, items: CARD_CLICK_ROWS },
});

interface Point {
  readonly x: number;
  readonly y: number;
}

/** A spot on a closed card where nothing of its own takes a click. */
interface CardSpot {
  readonly where: string;
  /** Where it is on the page, read once the card is in view. */
  readonly at: () => Promise<Point>;
}

/** What a point on a card lies on that is not its empty space: null when it is empty. */
const notEmptyAt = async (card: Locator, at: Point): Promise<string | null> =>
  z
    .string()
    .nullable()
    .parse(
      await card.evaluate((element, { x, y }) => {
        const hit = document.elementFromPoint(x, y);

        if (hit === null || !element.contains(hit)) {
          return "off the card";
        }

        const control = hit.closest("button, a, [role=checkbox]");

        return control === null
          ? null
          : `on “${control.getAttribute("aria-label") ?? control.textContent}”`;
      }, at)
    );

/** Clicks a spot on a closed card: null when the spot was empty space and the click opened the card, else what went wrong. */
const opensAt = async (
  page: Page,
  card: Locator,
  spot: CardSpot,
  isOpen: () => Promise<boolean>
): Promise<string | null> => {
  await card.scrollIntoViewIfNeeded();

  const at = await spot.at();
  const taken = await notEmptyAt(card, at);

  if (taken !== null) {
    return `${spot.where} must be empty space to test a click on: it is ${taken}`;
  }

  if (await isOpen()) {
    return `the card must be closed before the click on ${spot.where}`;
  }

  await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(150);

  return (await isOpen()) ? null : `a click on ${spot.where} opened nothing`;
};

/** The empty spots of cardClickView's rows, by row: beside short words, under them, between the words and the source, beside the source, in the padding and before a picture. */
const rowSpots = (page: Page): readonly (readonly [number, CardSpot])[] => {
  const words = (n: number) => item(page, n).locator("[data-row-words]");
  const source = item(page, 1501).locator("[data-coach=item-source]");

  return [
    [
      1500,
      {
        at: async () => {
          const box = await boxOf(words(1500));

          return { x: box.right + 6, y: middle(box) };
        },
        where: "the space right of a row's short words",
      },
    ],
    [
      1500,
      {
        at: async () => {
          const card = await boxOf(item(page, 1500));

          return { x: (card.left + card.right) / 2, y: card.bottom - 4 };
        },
        where: "the padding under a row's words",
      },
    ],
    [
      1501,
      {
        at: async () => {
          const [above, below] = await Promise.all([
            boxOf(words(1501)),
            boxOf(source),
          ]);

          return { x: above.left + 24, y: (above.bottom + below.top) / 2 };
        },
        where: "the gap between a row's words and its source",
      },
    ],
    [
      1501,
      {
        at: async () => {
          const [above, line] = await Promise.all([
            boxOf(words(1501)),
            boxOf(source),
          ]);

          return { x: above.right - 8, y: middle(line) };
        },
        where: "the space right of a row's source, on its second line",
      },
    ],
    [
      1501,
      {
        at: async () => {
          const [card, line] = await Promise.all([
            boxOf(item(page, 1501)),
            boxOf(source),
          ]);

          return { x: card.left + 7, y: middle(line) };
        },
        where: "the padding under a row's checkbox",
      },
    ],
    [
      1502,
      {
        at: async () => {
          const [card, picture] = await Promise.all([
            boxOf(item(page, 1502)),
            boxOf(preview(page, 1502)),
          ]);

          return { x: picture.left - 6, y: middle(card) };
        },
        where: "the gap before a row's picture",
      },
    ],
    [
      1502,
      {
        at: async () => {
          const [card, line] = await Promise.all([
            boxOf(item(page, 1502)),
            boxOf(words(1502)),
          ]);

          return { x: line.left + 24, y: card.bottom - 10 };
        },
        where: "the space under the one line of words beside a row's picture",
      },
    ],
  ];
};

/** A click on one empty spot of a closed row opens it and puts the keyboard in it, as a click on its words does; then the row is closed again. */
const rowOpensAt = async (
  page: Page,
  n: number,
  spot: CardSpot
): Promise<string | null> => {
  const row = item(page, n);

  const problem = await opensAt(
    page,
    row,
    spot,
    async () => (await selectedRow(page)) === uuid(n)
  );

  if (problem !== null) {
    return problem;
  }

  if (
    !(await row.evaluate((element) => element.contains(document.activeElement)))
  ) {
    return `a click on ${spot.where} opened the row and left the keyboard out of it`;
  }

  await clickEmptySpace(page);
  await page.waitForTimeout(150);

  return null;
};

/**
 * The owner's report: a click on a closed row opened it only near its words.
 * A plain click anywhere on the card opens it, and the checkbox, the picture
 * and ⋯ keep their own click: the checkbox ticks and opens nothing, the
 * picture opens its row and no picture, ⋯ opens the menu.
 */
const rowCardClickCheck = async (page: Page): Promise<string | null> => {
  for (const [n, spot] of rowSpots(page)) {
    // oxlint-disable-next-line no-await-in-loop -- one click after another, each on a closed list.
    const problem = await rowOpensAt(page, n, spot);

    if (problem !== null) {
      return problem;
    }
  }

  await item(page, 1500).getByRole("checkbox").click();
  await page.waitForTimeout(150);

  const ops = await applied(page);

  const ticks = ops.filter(
    (op) => op.type === "toggleDone" && op.id === uuid(1500)
  );

  if (ticks.length !== 1 || (await selectedRow(page)) !== null) {
    return `a click on a closed row's checkbox must tick it once and open nothing: ${ticks.length} ticks, open row ${String(await selectedRow(page))}`;
  }

  const before = await callCount(page);

  await preview(page, 1502).click();
  await page.waitForTimeout(300);

  const sent = await calls(page, before);
  const pictures = sent.filter((each) => each.call === "openAttachment");

  if ((await selectedRow(page)) !== uuid(1502) || pictures.length > 0) {
    return `a click on a closed row's picture must open its row and no picture: open row ${String(await selectedRow(page))}, sent ${JSON.stringify(pictures)}`;
  }

  await clickEmptySpace(page);
  await moreOn(page, 1501).click();
  await page.waitForTimeout(PAST_FADE);

  if ((await page.getByRole("menu").count()) === 0) {
    return "a click on a closed row's ⋯ must open its menu";
  }

  await page.keyboard.press("Escape");
  await menuClosed(page);

  return null;
};

const archiveOpen = async (page: Page, n: number): Promise<boolean> =>
  (await archiveCard(page, n).locator("[data-archive-open]").count()) > 0;

/** The empty spots of two closed Archive cards, by card: the From line, the padding and the gap before a picture. */
const archiveSpots = (page: Page): readonly (readonly [number, CardSpot])[] => [
  [
    12,
    {
      at: async () => {
        const line = await boxOf(
          archiveCard(page, 12).locator("[data-archive-meta]")
        );

        return { x: (line.left + line.right) / 2, y: middle(line) };
      },
      where: "an archived card's From line",
    },
  ],
  [
    12,
    {
      at: async () => {
        const card = await boxOf(archiveCard(page, 12));

        return { x: (card.left + card.right) / 2, y: card.bottom - 4 };
      },
      where: "the padding under an archived card's From line",
    },
  ],
  [
    13,
    {
      at: async () => {
        const [card, picture] = await Promise.all([
          boxOf(archiveCard(page, 13)),
          boxOf(archiveCard(page, 13).locator("[data-archive-preview]")),
        ]);

        return { x: picture.left - 6, y: middle(card) };
      },
      where: "the gap before an archived card's picture",
    },
  ],
];

/** A click on one empty spot of a closed Archive card opens it; a click on its words then closes it again. */
const archiveOpensAt = async (
  page: Page,
  n: number,
  spot: CardSpot
): Promise<string | null> => {
  const problem = await opensAt(
    page,
    archiveCard(page, n),
    spot,
    async () => await archiveOpen(page, n)
  );

  if (problem !== null) {
    return problem;
  }

  await archiveCard(page, n)
    .locator("[data-archive-toggle]")
    .click({ position: { x: 8, y: 8 } });
  await page.waitForTimeout(150);

  return null;
};

/**
 * The Archive's closed cards had the same dead space. A plain click anywhere
 * on one opens it, and its picture, ⋯ and Restore keep their own click: the
 * picture opens the card, ⋯ opens the menu and Restore restores, neither
 * opening a card.
 */
const archiveCardClickCheck = async (page: Page): Promise<string | null> => {
  for (const [n, spot] of archiveSpots(page)) {
    // oxlint-disable-next-line no-await-in-loop -- one click after another, each on a closed card.
    const problem = await archiveOpensAt(page, n, spot);

    if (problem !== null) {
      return problem;
    }
  }

  const anyOpen = async (): Promise<number> =>
    await page.locator("[data-archive-open]").count();

  // Low on the picture: the card's Restore and ⋯, shown on hover, cover its top.
  const picture = archiveCard(page, 13).locator("[data-archive-preview]");
  const pictureBox = await picture.boundingBox();

  if (pictureBox === null) {
    return "the closed archived card's picture must show";
  }

  await picture.click({
    position: { x: pictureBox.width / 2, y: pictureBox.height - 6 },
  });
  await page.waitForTimeout(150);

  if (!(await archiveOpen(page, 13))) {
    return "a click on a closed archived card's picture must open the card";
  }

  await archiveCard(page, 13)
    .locator("[data-archive-toggle]")
    .click({ position: { x: 8, y: 8 } });
  await archiveCard(page, 12).locator("[data-archive-more]").click();
  await page.waitForTimeout(PAST_FADE);

  if ((await page.getByRole("menu").count()) === 0 || (await anyOpen()) > 0) {
    return `a click on an archived card's ⋯ must open its menu and no card: ${await anyOpen()} open`;
  }

  await page.keyboard.press("Escape");
  await menuClosed(page);
  await archiveCard(page, 12).getByRole("button", { name: "Restore" }).click();
  await page.waitForTimeout(150);

  const asked = await calls(page);

  const restored = asked.filter(
    (each) =>
      each.call === "apply" &&
      JSON.stringify(each.arg) ===
        JSON.stringify({ ids: [uuid(12)], type: "unarchive" })
  );

  return restored.length === 1 && (await anyOpen()) === 0
    ? null
    : `a click on an archived card's Restore must restore it once and open no card: ${restored.length} restores, ${await anyOpen()} open`;
};

const CARD_CLICK_SCENES: readonly Scene[] = [
  {
    check: rowCardClickCheck,
    data: { view: cardClickView() },
    name: "card-click-row",
    page: "shelf",
  },
  {
    check: archiveCardClickCheck,
    data: { view: archiveView() },
    name: "card-click-archive",
    page: "archive",
  },
];

/** A text in an open row or details, and what it is called in a problem. */
interface CueSpot {
  readonly name: string;
  readonly at: Locator;
}

/** Each text's look with the pointer away, then on it. */
const pointedLooks = async (page: Page, spots: readonly CueSpot[]) => {
  const looks: {
    readonly name: string;
    readonly rest: FieldLook;
    readonly hover: FieldLook;
  }[] = [];

  for (const { at, name } of spots) {
    // oxlint-disable-next-line no-await-in-loop -- one text after another, each from rest.
    await at.scrollIntoViewIfNeeded();
    // oxlint-disable-next-line no-await-in-loop -- the pointer away, so the text is at rest.
    await page.mouse.move(1, 1);

    // oxlint-disable-next-line no-await-in-loop -- read at rest.
    const rest = await fieldLook(at);

    // oxlint-disable-next-line no-await-in-loop -- the pointer over it.
    await at.hover();
    // oxlint-disable-next-line no-await-in-loop -- read pointed at.
    looks.push({ hover: await fieldLook(at), name, rest });
  }

  await page.mouse.move(1, 1);

  return looks;
};

/**
 * Text that edits in place shows the cue pointed at: the tint and hairline
 * its field shows typed in, and the text cursor, its box and words where
 * they were. Text that doesn't edit shows nothing new and no text cursor.
 */
const editCueProblems = (
  cue: EditCue,
  editable: Awaited<ReturnType<typeof pointedLooks>>,
  fixed: Awaited<ReturnType<typeof pointedLooks>>
): string[] => [
  ...(cue.ring === "none"
    ? [`the field typed in draws no hairline, only the tint ${cue.background}`]
    : []),
  ...editable.flatMap(({ hover, name, rest }) =>
    hoverCueProblems(name, rest, hover, cue)
  ),
  ...fixed.flatMap(({ hover, name, rest }) =>
    hover.background === rest.background &&
    hover.ring === rest.ring &&
    hover.border === rest.border &&
    hover.cursor !== "text"
      ? []
      : [
          `${name} doesn't edit, yet pointed at it shows the tint ${hover.background}, the ring ${hover.ring}, the border ${hover.border} and a ${hover.cursor} cursor`,
        ]
  ),
];

/** The cue with the keyboard on the words, after Return ends an edit and hands it back: the same as typed in. */
const keyboardCueProblems = (
  name: string,
  keyed: FieldLook,
  cue: EditCue
): string[] =>
  keyed.background === cue.background && keyed.ring === cue.ring
    ? []
    : [
        `${name} with the keyboard on them shows ${keyed.background} and ${keyed.ring}, not the field's ${cue.background} and ${cue.ring}`,
      ];

/**
 * Starts an edit with a click on `words`, reads the field typed in (the cue),
 * ends it with Return, which hands the keyboard back to the words, and reads
 * them then.
 */
const typedAndKeyed = async (
  page: Page,
  words: Locator,
  field: Locator
): Promise<{ readonly typing: FieldLook; readonly keyed: FieldLook }> => {
  await words.click();
  await field.waitFor();
  await page.mouse.move(1, 1);

  const typing = await fieldLook(field);

  await page.keyboard.press("Enter");
  await field.waitFor({ state: "detached" });
  await page.waitForTimeout(150);

  return { keyed: await fieldLook(words), typing };
};

/** The open row's words read, and are typed in details: pointed at, they show no cue, as its source line, its badges and a closed row's words show none. */
const editCueRowCheck = async (page: Page): Promise<string | null> => {
  const row = item(page, 10);

  const fixed = await pointedLooks(page, [
    { at: row.locator("[data-row-note]"), name: "the open row's words" },
    { at: row.locator("[data-coach=item-source]"), name: "its source line" },
    { at: row.locator("[data-badges] > *").first(), name: "its first badge" },
    {
      at: item(page, 12).locator("[data-row-words]"),
      name: "a closed row's words",
    },
  ]);

  const problems = fixed.flatMap(({ hover, name, rest }) =>
    hover.background === rest.background &&
    hover.ring === rest.ring &&
    hover.border === rest.border &&
    hover.cursor !== "text"
      ? []
      : [
          `${name} don't edit there, yet pointed at they show the tint ${hover.background}, the ring ${hover.ring}, the border ${hover.border} and a ${hover.cursor} cursor`,
        ]
  );

  return problems.length === 0 ? null : problems.join("; ");
};

/** The text at the top of details, as it reads: its words, or the name standing in for them. */
const detailsWords = (page: Page) =>
  page.locator("[data-details] [data-row-keys] > *").first();

/** Details: one cue on its words, Description, a step and a window's description; none on a field's label, the source or the Due chip. */
const editCueDetailsCheck = async (page: Page): Promise<string | null> => {
  await page.getByRole("heading", { name: "Details" }).focus();

  const editable = await pointedLooks(page, [
    { at: detailsWords(page), name: "details' words" },
    {
      at: page.getByRole("textbox", { exact: true, name: "Description" }),
      name: "Description",
    },
    {
      at: page.getByRole("textbox", { exact: true, name: "Step 3" }),
      name: "Step 3",
    },
    {
      at: page.getByRole("button", {
        name: /Edit the description of Office move budget$/u,
      }),
      name: "a window's description",
    },
  ]);

  const fixed = await pointedLooks(page, [
    {
      at: page.getByRole("heading", { exact: true, name: "Description" }),
      name: "Description's label",
    },
    {
      at: page
        .getByRole("list", { name: "Whole source" })
        .getByRole("listitem")
        .first(),
      name: "the source",
    },
    {
      at: page.getByRole("button", { name: /Change Due$/u }),
      name: "the Due chip",
    },
  ]);

  const { keyed, typing } = await typedAndKeyed(
    page,
    detailsWords(page),
    page.locator("[data-details]").getByRole("textbox", { name: "Edit item" })
  );

  const problems = [
    ...editCueProblems(typing, editable, fixed),
    ...typingMoves("details' words", editable[0].rest, typing),
    ...keyboardCueProblems("details' words", keyed, typing),
  ];

  return problems.length === 0 ? null : problems.join("; ");
};

/** An entry with no words: a click on the name standing in for them in the open row types its words in details, where the name takes the cue. */
const editCueNameCheck = async (page: Page): Promise<string | null> => {
  await item(page, 1102).locator("[data-row-words]").click();

  const field = page
    .locator("[data-details]")
    .getByRole("textbox", { name: "Edit item" });

  try {
    await field.and(page.locator(":focus")).waitFor({ timeout: 2000 });
  } catch {
    return "a click on the open row's stand-in name didn't start typing its words in details";
  }

  await page.mouse.move(1, 1);

  const typing = await fieldLook(field);

  await page.keyboard.press("Escape");
  await field.waitFor({ state: "detached" });
  await page.getByRole("heading", { name: "Details" }).focus();

  const detailsLooks = await pointedLooks(page, [
    { at: detailsWords(page), name: "details' stand-in name" },
  ]);

  const problems = editCueProblems(typing, detailsLooks, []);

  return problems.length === 0 ? null : problems.join("; ");
};

/** Which text edits in place shows before a click, at the shelf's usual width and its narrowest: details' words, and none on the open row's. */
const EDIT_CUE_SCENES: readonly Scene[] = ([360, 300] as const).flatMap(
  (width): Scene[] => {
    const narrow = width === 300 ? "-narrow" : "";

    return [
      {
        act: async (page) => {
          await select(page, 10);
          await item(page, 10).locator("[data-row-note]").hover();
          await page.waitForTimeout(250);
        },
        check: editCueRowCheck,
        data: { view: shelfView() },
        keepPointer: true,
        layoutCheck: true,
        name: `edit-cue-row${narrow}`,
        page: "shelf",
        platforms: ["macos", "windows"],
        width,
      },
      {
        act: async (page) => {
          await details(page, 10);
          await page.getByRole("heading", { name: "Details" }).focus();
          await detailsWords(page).hover();
          await page.waitForTimeout(250);
        },
        check: editCueDetailsCheck,
        data: { view: shelfView() },
        keepPointer: true,
        layoutCheck: true,
        name: `edit-cue-details${narrow}`,
        page: "shelf",
        platforms: ["macos", "windows"],
        width,
      },
      {
        act: async (page) => {
          await select(page, 1102);
          await item(page, 1102).locator("[data-row-words]").hover();
          await page.waitForTimeout(250);
        },
        check: editCueNameCheck,
        data: { view: kindsView() },
        height: KINDS_HEIGHT,
        keepPointer: true,
        name: `edit-cue-name${narrow}`,
        page: "shelf",
        platforms: ["macos", "windows"],
        width,
      },
    ];
  }
);

/** Office move's Done row, by its count. */
const doneRow = (page: Page, count: number) =>
  page
    .getByRole("region", { name: "Office move" })
    .getByText(`Done (${count})`, { exact: true });

/** The ids of the rows a section shows, in order. */
const shownIds = async (page: Page, section: string): Promise<string[]> =>
  await page
    .getByRole("region", { name: section })
    .locator("[data-item-id]")
    .evaluateAll((rows) => rows.map((row) => row.dataset.itemId ?? ""));

/** Office move with one item left open beside its checked one, and nothing else. */
const LAST_OPEN_DOC = {
  ...DOC,
  items: ITEMS.filter((each) => each.id === uuid(12) || each.id === uuid(15)),
};

/** Main's view once a new drawing, item 90, reaches Office move: checked off by Copy and Save, or open, with main's request to show it. */
const drawingSavedView = (
  done: boolean,
  focus: { readonly id: string; readonly seq: number } | null = null
): string => {
  const view = shelfView();

  const drawing = ITEMS.flatMap((each) =>
    each.id === uuid(12)
      ? [{ ...each, done, id: uuid(90), via: "drawing" as const }]
      : []
  );

  return JSON.stringify({
    ...view,
    doc: { ...view.doc, items: [...view.doc.items, ...drawing] },
    focus,
  });
};

/** Fails when a drawing's Copy and Save moved the list off its top: the drawing it checked off folds away with its Undo, out of view. */
const listStayed = async (page: Page): Promise<string | null> => {
  const top = z
    .number()
    .parse(
      await page.evaluate(
        "document.querySelector('.shelf-list:not([data-details])')?.scrollTop ?? -1"
      )
    );

  const undo = await page
    .locator("[data-sonner-toast]", { hasText: "Checked off" })
    .getByRole("button", { name: "Undo" })
    .count();

  if (undo !== 1) {
    return `the drawing's check-off shows ${undo} Undo buttons; it should show one`;
  }

  return top === 0
    ? null
    : `the drawing's Copy and Save scrolled the list to ${top}; it should stay where it was`;
};

/** A short shelf, so the new drawing's row starts out of view. */
const DRAWING_SAVED_HEIGHT = 360;

/** Copy and Save brings no drawing it checked off into view, with Done expanded or folded; a plain Save still shows its drawing. */
const DRAWING_SAVED_SCENES: readonly Scene[] = [
  {
    act: async (page) => {
      await doneRow(page, 1).click();
      await page.evaluate(
        "document.querySelector('.shelf-list:not([data-details])').scrollTop = 0"
      );
      await page.evaluate(
        `globalThis.__mainView(${drawingSavedView(true)}); globalThis.__emit("checkedOff", ${JSON.stringify([uuid(90)])});`
      );
      await page.waitForTimeout(300);
    },
    check: listStayed,
    data: { view: shelfView() },
    height: DRAWING_SAVED_HEIGHT,
    name: "shelf-done-drawing-expanded-stays",
    page: "shelf",
  },
  {
    // Main's view of the drawing, still open, draws before the copy checks it off.
    act: async (page) => {
      await page.evaluate(`globalThis.__mainView(${drawingSavedView(false)})`);
      await item(page, 90).waitFor();
      await page.waitForTimeout(150);
      await page.evaluate(
        `globalThis.__mainView(${drawingSavedView(true)}); globalThis.__emit("checkedOff", ${JSON.stringify([uuid(90)])});`
      );
      await page.waitForTimeout(300);
    },
    check: listStayed,
    data: { view: shelfView() },
    height: DRAWING_SAVED_HEIGHT,
    name: "shelf-done-drawing-drawn-open",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page.evaluate(
        `globalThis.__mainView(${drawingSavedView(false, { id: uuid(90), seq: 1 })})`
      );
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const seen = await item(page, 90).evaluate((row) => {
        const list = row.closest(".shelf-list")?.getBoundingClientRect();
        const box = row.getBoundingClientRect();

        return (
          list !== undefined &&
          box.top >= list.top - 1 &&
          box.bottom <= list.bottom + 1
        );
      });

      return seen
        ? null
        : "a drawing saved without a copy is out of view; Save should show it";
    },
    data: { view: shelfView() },
    height: DRAWING_SAVED_HEIGHT,
    name: "shelf-done-drawing-saved",
    page: "shelf",
  },
];

/** A section's checked items fold under its Done row (#108): their count, folded, before the click that shows them; a section with none has no Done row. */
const DONE_ROW_SCENES: readonly Scene[] = [
  {
    check: async (page) => {
      const office = await shownIds(page, "Office move");
      const folded = await doneRow(page, 1).getAttribute("aria-expanded");

      const inbox = await page
        .getByRole("region", { name: "Inbox" })
        .getByText(/^Done \(/u)
        .count();

      if (office.includes(uuid(15)) || folded !== "false") {
        return `the checked item ${office.includes(uuid(15)) ? "shows" : "is folded away"} and Done (1) is ${folded === "false" ? "folded" : "expanded"}; it should be folded away`;
      }

      return inbox === 0
        ? null
        : "Inbox has no checked items, yet shows a Done row";
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-done-row",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await doneRow(page, 1).click();
      await item(page, 15).waitFor();
    },
    check: async (page) => {
      const office = await shownIds(page, "Office move");

      return office.at(-1) === uuid(15) &&
        (await doneRow(page, 1).getAttribute("aria-expanded")) === "true"
        ? null
        : `expanded, Done (1) shows ${JSON.stringify(office)}; the checked item should come last, under it`;
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-done-row-open",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // A click on an item's circle folds it under the Done row and offers Undo; the item keeps its section.
    act: async (page) => {
      await rowCheck(page, 12).click();
      await page.getByRole("button", { name: "Undo" }).waitFor();
    },
    check: async (page) => {
      const office = await shownIds(page, "Office move");
      const ops = await applied(page);

      if (office.includes(uuid(12)) || (await doneRow(page, 2).count()) !== 1) {
        return `checked off, the movers item ${office.includes(uuid(12)) ? "still shows" : "is folded away"} and the Done row reads ${await page
          .getByText(/^Done \(/u)
          .first()
          .textContent()}`;
      }

      if (ops.some((op) => op.type !== "toggleDone")) {
        return `a check-off sent ${JSON.stringify(ops)}; it should only check the item off, where it is kept`;
      }

      return (await page.getByText("Checked off").count()) === 1
        ? null
        : "the check-off's notice doesn't say Checked off";
    },
    data: { view: shelfView() },
    name: "shelf-done-check-off",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Undo puts the item back in its section's open list, where it was.
    act: async (page) => {
      await rowCheck(page, 12).click();
      await page.getByRole("button", { name: "Undo" }).click();
      await item(page, 12).waitFor();
    },
    check: async (page) => {
      const office = await shownIds(page, "Office move");

      return isDeepStrictEqual(office, [
        uuid(10),
        uuid(11),
        uuid(12),
        uuid(13),
        uuid(14),
      ]) && (await doneRow(page, 1).count()) === 1
        ? null
        : `after Undo, Office move shows ${JSON.stringify(office)}; the movers item should be back third, above Done (1)`;
    },
    data: { view: shelfView() },
    name: "shelf-done-undo",
    page: "shelf",
  },
  {
    // ⌘Z after a check-off opens the item again, as the notice's Undo does.
    act: async (page) => {
      await select(page, 12);
      await page.keyboard.press("Space");
      await doneRow(page, 2).waitFor();
      await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      await item(page, 12).waitFor();
    },
    check: async (page) =>
      (await doneRow(page, 1).count()) === 1
        ? null
        : "⌘Z after a check-off left the item under the Done row",
    data: { view: shelfView() },
    name: "shelf-done-undo-key",
    page: "shelf",
  },
  {
    // Space checks the open item off: the next item shown opens, and the keyboard stays in the list, so ↓ and ↑ walk past the folded item.
    act: async (page) => {
      await select(page, 12);
      await page.keyboard.press("Space");
      await doneRow(page, 2).waitFor();
    },
    check: async (page) => {
      const opened = await item(page, 13).getAttribute("aria-current");
      const keyboard = await keyboardPlace(page);

      if (opened !== "true" || keyboard.row !== uuid(13)) {
        return `after Space the open item is ${opened === "true" ? "the next one" : "not the next one"} and the keyboard is on ${placeText(keyboard)}`;
      }

      await page.keyboard.press("ArrowUp");

      const above = await item(page, 11).getAttribute("aria-current");

      return above === "true"
        ? null
        : "↑ from the next item didn't skip the folded item to the one above it";
    },
    data: { view: shelfView() },
    name: "shelf-done-keyboard",
    page: "shelf",
  },
  {
    // With the Done row expanded, Space moves the open item under it: it stays open, the keyboard on it.
    act: async (page) => {
      await doneRow(page, 1).click();
      await select(page, 12);
      await page.keyboard.press("Space");
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(100);
    },
    check: async (page) => {
      const office = await shownIds(page, "Office move");
      const keyboard = await keyboardPlace(page);
      const open = await item(page, 12).getAttribute("aria-current");

      // The checked items in the section's own order: the movers item, then the early keys.
      return office.indexOf(uuid(12)) === 4 &&
        open === "true" &&
        keyboard.row === uuid(12)
        ? null
        : `checked off under an expanded Done row, the movers item shows at ${office.indexOf(uuid(12))} of ${office.length}, ${open === "true" ? "open" : "closed"}, with the keyboard on ${placeText(keyboard)}`;
    },
    data: { view: shelfView() },
    name: "shelf-done-keyboard-expanded",
    page: "shelf",
  },
  {
    // A search finds checked items and shows them under the Done row, which stays folded once the search is cleared.
    act: async (page) => {
      await page.getByPlaceholder("Search or due:today").fill("early keys");
      await item(page, 15).waitFor();
    },
    check: async (page) => {
      const found = await item(page, 15).isVisible();
      const label = await doneRow(page, 1).count();

      await page.getByPlaceholder("Search or due:today").fill("");
      await page.waitForTimeout(150);

      const after = await item(page, 15).count();

      return found && label === 1 && after === 0
        ? null
        : `searching, the checked item ${found ? "shows" : "is hidden"} under ${label === 1 ? "Done (1)" : "no Done row"}; cleared, it ${after === 0 ? "folds away" : "still shows"}`;
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-done-search",
    page: "shelf",
  },
  {
    // ⌘A and Space check every item shown off at once, with one Undo; the picks go with them.
    act: async (page) => {
      await select(page, 10);
      await page.evaluate(
        `globalThis.__emit("command", { kind: "selectAll" })`
      );
      await page.waitForTimeout(150);
      await page.keyboard.press("Space");
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const said = await page.locator("[data-sonner-toast]").allTextContents();

      if (!said.some((text) => text.startsWith("Checked off 6 items"))) {
        return `checking every item off said ${JSON.stringify(said)}, not Checked off 6 items with one Undo`;
      }

      const shown = await page.locator("[data-item-id]").count();

      return shown === 0 && (await doneRow(page, 6).count()) === 1
        ? null
        : `after checking every item off, ${shown} rows show; all should fold under their Done rows`;
    },
    data: { view: shelfView() },
    name: "shelf-done-bulk",
    page: "shelf",
  },
  {
    // A checked item opened again from under the expanded Done row goes back to the open list, and the Done row goes with the last of them.
    act: async (page) => {
      await doneRow(page, 1).click();
      await rowCheck(page, 15).click();
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const office = await shownIds(page, "Office move");
      const rows = await page.getByText(/^Done \(/u).count();

      return office.at(-1) === uuid(15) && rows === 0
        ? null
        : `opened again, the item shows at ${office.indexOf(uuid(15))} of ${office.length} and ${rows} Done rows remain`;
    },
    data: { view: shelfView() },
    name: "shelf-done-reopen",
    page: "shelf",
  },
  {
    // A checked item archives from under the Done row as any item does.
    act: async (page) => {
      await doneRow(page, 1).click();
      await select(page, 15);
      await page.keyboard.press("a");
      await item(page, 15).waitFor({ state: "detached" });
    },
    check: async (page) => {
      const ops = await applied(page);

      return isDeepStrictEqual(ops, [{ ids: [uuid(15)], type: "archive" }]) &&
        (await page.getByText(/^Done \(/u).count()) === 0
        ? null
        : `archiving the checked item sent ${JSON.stringify(ops)} and left the Done row`;
    },
    data: { view: shelfView() },
    name: "shelf-done-archive",
    page: "shelf",
  },
  {
    // Every item shown picked, then the Done row folded from the keyboard: Archive on a picked row takes only the picks still shown.
    act: async (page) => {
      await doneRow(page, 1).click();
      await select(page, 10);
      await page.evaluate(
        `globalThis.__emit("command", { kind: "selectAll" })`
      );
      await page.waitForTimeout(150);
      await doneRow(page, 1).focus();
      await page.keyboard.press("Enter");
      await item(page, 15).waitFor({ state: "detached" });
      await item(page, 10)
        .locator("button:not([role=checkbox])")
        .first()
        .click({ button: "right" });
      await page.getByRole("menu").waitFor();
    },
    check: async (page) => {
      const archive = page.getByRole("menuitem", {
        name: /^Archive \d+ Items/u,
      });

      const label = /Archive \d+ Items/u.exec(
        (await archive.textContent()) ?? ""
      )?.[0];

      if (label !== "Archive 6 Items") {
        return `after the Done row folded, the picks' menu offers ${JSON.stringify(label)}; it should name the 6 picks still shown`;
      }

      await archive.click();
      await page.waitForTimeout(200);

      const ops = await applied(page);

      return isDeepStrictEqual(ops, [
        {
          ids: [10, 11, 12, 13, 14, 16].map((n) => uuid(n)),
          type: "archive",
        },
      ])
        ? null
        : `Archive on the picks after the Done row folded sent ${JSON.stringify(ops)}; it should leave the folded checked item alone`;
    },
    data: { view: shelfView() },
    name: "shelf-done-fold-picks",
    page: "shelf",
  },
  {
    // Tab to another item's circle and Space: it folds away, and the keyboard goes on to the next item's circle; the open item stays open.
    act: async (page) => {
      await select(page, 10);
      await tabOnto(page, rowCheck(page, 12));
      await page.keyboard.press("Space");
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const keyboard = await keyboardPlace(page);
      const open = await item(page, 10).getAttribute("aria-current");

      return keyboard.row === uuid(13) &&
        keyboard.label === "Mark as done" &&
        open === "true"
        ? null
        : `after Space on another item's circle the keyboard is on ${placeText(keyboard)} in row ${keyboard.row}, and the open item is ${open === "true" ? "still open" : "closed"}; the next item's circle should have it`;
    },
    data: { view: shelfView() },
    name: "shelf-done-handoff-check",
    page: "shelf",
  },
  {
    // The last item shown checked off: the keyboard goes to the Done row it folded under.
    act: async (page) => {
      await select(page, 12);
      await page.keyboard.press("Space");
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const onDone = await page.evaluate(
        "document.activeElement?.closest('[data-done-row]') !== null"
      );

      return onDone === true
        ? null
        : `the last item checked off left the keyboard on ${placeText(await keyboardPlace(page))}; the Done row should have it`;
    },
    data: { view: shelfView(LAST_OPEN_DOC) },
    name: "shelf-done-handoff-last",
    page: "shelf",
  },
  {
    // An Undo after the keyboard left a checked-off item's circle leaves the keyboard where it went.
    act: async (page) => {
      await doneRow(page, 1).click();
      await select(page, 10);
      await rowCheck(page, 12).click();
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(150);
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      });
      await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      await doneRow(page, 1).waitFor();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const keyboard = await keyboardPlace(page);

      return keyboard.body
        ? null
        : `Undo gave the keyboard back to ${placeText(keyboard)} in row ${keyboard.row}, which it had left`;
    },
    data: { view: shelfView() },
    name: "shelf-done-undo-left-focus",
    page: "shelf",
  },
  {
    // An older check-off's Undo leaves alone an item checked off again since: it opens only what that check-off checked.
    act: async (page) => {
      await doneRow(page, 1).click();
      await select(page, 12);
      await item(page, 13)
        .locator("button:not([role=checkbox])")
        .first()
        .click({ modifiers: ["Meta"] });
      await page.keyboard.press("Space");
      await doneRow(page, 3).waitFor();
      await rowCheck(page, 12).click();
      await doneRow(page, 2).waitFor();
      await rowCheck(page, 12).click();
      await doneRow(page, 3).waitFor();
      // The older notice's Undo, behind the newer notice.
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off 2 items" })
        .getByRole("button", { name: "Undo" })
        .dispatchEvent("click");
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const ops = await applied(page);
      const after = ops.slice(4).map((op) => op.id);

      return isDeepStrictEqual(after, [uuid(13)])
        ? null
        : `the older check-off's Undo opened ${JSON.stringify(after)} again; only the item that check-off still holds checked (${uuid(13)}) should open`;
    },
    data: { view: shelfView() },
    name: "shelf-done-undo-stale",
    page: "shelf",
  },
  {
    // With the Done row expanded and an item open, an item checked off from its circle moves under the Done row, and its circle stays in view with the keyboard.
    act: async (page) => {
      await doneRow(page, 1).click();
      await select(page, 10);
      await tabOnto(page, rowCheck(page, 11));
      await page.keyboard.press("Space");
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const place = await page.evaluate(() => {
        const list = document.querySelector(".shelf-list");
        const active = document.activeElement;

        if (list === null || active === null || active === document.body) {
          return null;
        }

        const box = active.getBoundingClientRect();
        const port = list.getBoundingClientRect();

        return {
          bottom: box.bottom,
          end: port.bottom,
          label: active.getAttribute("aria-label"),
          start: port.top,
          top: box.top,
        };
      });

      if (place === null) {
        return "the item checked off from its circle lost the keyboard";
      }

      return place.top >= place.start - 0.5 && place.bottom <= place.end + 0.5
        ? null
        : `the keyboard's ${place.label} sits at ${place.top}–${place.bottom}, outside the list shown from ${place.start} to ${place.end}`;
    },
    data: { view: shelfView() },
    name: "shelf-done-handoff-in-view",
    page: "shelf",
  },
  {
    // Copy with Mark as done when copied checks the item off as a check-off does: Undo, and the next item open with the keyboard.
    act: async (page) => {
      await focusRowOf(page, 12);
      await page.evaluate(`globalThis.__emit("command", { kind: "copy" })`);
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const said = await page.locator("[data-sonner-toast]").allTextContents();
      const keyboard = await keyboardPlace(page);
      const open = await item(page, 13).getAttribute("aria-current");

      if (!said.some((text) => text.startsWith("Checked off"))) {
        return `copying checked the item off and said ${JSON.stringify(said)}, with no Undo`;
      }

      if (open !== "true" || keyboard.row !== uuid(13)) {
        return `after the copy checked the item off, the next item is ${open === "true" ? "open" : "closed"} and the keyboard is on ${placeText(keyboard)}`;
      }

      await page.getByRole("button", { exact: true, name: "Undo" }).click();
      await item(page, 12).waitFor();

      return null;
    },
    data: { copyCompletes: true, view: shelfView() },
    name: "shelf-done-copy",
    page: "shelf",
  },
  {
    // Copy as List with Mark as done when copied: one Undo for every item it checked off.
    act: async (page) => {
      await select(page, 10);
      await page.evaluate(
        `globalThis.__emit("command", { kind: "selectAll" })`
      );
      await page.waitForTimeout(150);
      await page.evaluate(
        `globalThis.__emit("command", { action: "copyList", kind: "item" })`
      );
      await doneRow(page, 6).waitFor();
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const said = await page.locator("[data-sonner-toast]").allTextContents();

      return said.some((text) => text.startsWith("Checked off 6 items"))
        ? null
        : `Copy as List checked every item off and said ${JSON.stringify(said)}, with no Undo`;
    },
    data: { copyCompletes: true, view: shelfView() },
    name: "shelf-done-copy-list",
    page: "shelf",
  },
  {
    // Select All with one item shown, then Space: that item is checked off, with Undo.
    act: async (page) => {
      await select(page, 12);
      await page.evaluate(
        `globalThis.__emit("command", { kind: "selectAll" })`
      );
      await page.waitForTimeout(150);
      await page.keyboard.press("Space");
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const ops = await applied(page);

      return isDeepStrictEqual(ops, [{ id: uuid(12), type: "toggleDone" }]) &&
        (await page.getByText("Checked off").count()) === 1
        ? null
        : `Select All and Space with one item shown sent ${JSON.stringify(ops)}; it should check that item off, with Undo`;
    },
    data: { view: shelfView(LAST_OPEN_DOC) },
    name: "shelf-done-select-all-one",
    page: "shelf",
  },
  {
    // A double-click on a circle checks off one item: the second click lands on the next item's circle, which moved up under the pointer, and leaves it alone.
    act: async (page) => {
      const box = await boxOf(rowCheck(page, 12));
      const x = (box.left + box.right) / 2;
      const y = (box.top + box.bottom) / 2;

      await page.mouse.click(x, y);
      await doneRow(page, 2).waitFor();
      // The second press of the double-click, on the circle that moved up under the pointer.
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const ops = await applied(page);

      return isDeepStrictEqual(ops, [{ id: uuid(12), type: "toggleDone" }])
        ? null
        : `a double-click on a circle sent ${JSON.stringify(ops)}; it should check off only the item it began on`;
    },
    data: { view: shelfView() },
    keepPointer: true,
    name: "shelf-done-double-click",
    page: "shelf",
  },
  {
    // Space held down checks off the open item once, not each item the selection moves on to.
    act: async (page) => {
      await select(page, 12);
      await page.keyboard.down(" ");
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(100);
      await page.keyboard.down(" ");
      await page.keyboard.down(" ");
      await page.keyboard.up(" ");
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const ops = await applied(page);

      return isDeepStrictEqual(ops, [{ id: uuid(12), type: "toggleDone" }])
        ? null
        : `holding Space sent ${JSON.stringify(ops)}; it should check off only the open item`;
    },
    data: { view: shelfView() },
    name: "shelf-done-space-held",
    page: "shelf",
  },
  {
    // Check Off from details' More leaves details on the item, and Item › Edit still types its words there.
    act: async (page) => {
      await details(page, 12);
      await page
        .locator("[data-details-view]")
        .getByRole("button", { exact: true, name: "More" })
        .click();
      await page.getByRole("menuitem", { name: "Check Off" }).click();
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .waitFor();
      await page.waitForTimeout(150);
      await page.evaluate(
        `globalThis.__emit("command", { action: "edit", kind: "item" })`
      );
      await page.waitForTimeout(250);
    },
    check: async (page) => {
      const typing = await page
        .locator("[data-details]")
        .getByRole("textbox", { name: "Edit item" })
        .count();

      return typing === 1
        ? null
        : "Item › Edit after Check Off in details didn't type in the item's words";
    },
    data: { view: shelfView() },
    name: "shelf-done-details-edit",
    page: "shelf",
  },
  {
    // ⌘Z after Check Off from details' More opens the item again, there.
    act: async (page) => {
      await details(page, 12);
      await page
        .locator("[data-details-view]")
        .getByRole("button", { exact: true, name: "More" })
        .click();
      await page.getByRole("menuitem", { name: "Check Off" }).click();
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .waitFor();
      await page.waitForTimeout(150);
      await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      await page.waitForTimeout(250);
    },
    check: async (page) => {
      const ops = await applied(page);

      return isDeepStrictEqual(ops, [
        { id: uuid(12), type: "toggleDone" },
        { id: uuid(12), type: "toggleDone" },
      ])
        ? null
        : `⌘Z in details after Check Off sent ${JSON.stringify(ops)}; it should open the item again`;
    },
    data: { view: shelfView() },
    name: "shelf-done-details-undo",
    page: "shelf",
  },
  {
    // ⌘Z in details takes back the newest first: Check Off from More, made after a step was removed, opens the item again, and the next ⌘Z puts the step back.
    act: async (page) => {
      await details(page, 14);
      await page.getByRole("button", { name: "Remove step 2" }).click();
      await page
        .locator("[data-details-view]")
        .getByRole("button", { exact: true, name: "More" })
        .click();
      await page.getByRole("menuitem", { name: "Check Off" }).click();
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .waitFor();
      await page.waitForTimeout(150);
    },
    check: async (page) =>
      await undoneInOrder(page, async () => {
        await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      }),
    data: { view: shelfView() },
    name: "shelf-done-details-undo-order",
    page: "shelf",
  },
  {
    // The same in a step, where ⌘Z right after a removal reaches the steps first: Check Off from the menu bar, then ⌘Z twice.
    act: async (page) => {
      await details(page, 14);
      await page.getByRole("button", { name: "Remove step 2" }).click();
      await page.waitForFunction(
        "document.activeElement?.closest('[data-step-removed]') !== null"
      );
      await page.evaluate(
        `globalThis.__emit("command", { action: "toggleDone", kind: "item" })`
      );
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .waitFor();
      await page.waitForTimeout(150);
    },
    check: async (page) =>
      await undoneInOrder(page, async () => {
        await page.keyboard.press("Meta+z");
      }),
    data: { view: shelfView() },
    name: "shelf-done-details-undo-order-step",
    page: "shelf",
  },
  {
    // A check-off opened again by hand leaves ⌘Z to the one before it: A, then B checked off, B opened again, and ⌘Z opens A; B's notice goes.
    act: async (page) => {
      await doneRow(page, 1).click();
      await rowCheck(page, 10).click();
      await doneRow(page, 2).waitFor();
      await rowCheck(page, 11).click();
      await doneRow(page, 3).waitFor();
      await rowCheck(page, 11).click();
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) => {
      const notices = await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .count();

      await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      await page.waitForTimeout(250);

      const ops = await applied(page);
      const sent = ops.map((op) => op.id);

      if (
        !isDeepStrictEqual(
          sent,
          [10, 11, 11, 10].map((n) => uuid(n))
        )
      ) {
        return `⌘Z after B was opened again by hand sent ${JSON.stringify(sent.slice(3))}; it should open A again`;
      }

      return notices === 1
        ? null
        : `${notices} check-off notices show after B was opened again by hand; only A's should`;
    },
    data: { view: shelfView() },
    name: "shelf-done-undo-reopened",
    page: "shelf",
  },
  {
    // Copy as List checking every pick off while their menu is open: the menu closes as the rows fold, and acts on nothing it no longer shows.
    act: async (page) => {
      await select(page, 10);
      await page.evaluate(
        `globalThis.__emit("command", { kind: "selectAll" })`
      );
      await page.waitForTimeout(150);
      await page.evaluate(
        `globalThis.__emit("command", { action: "copyList", kind: "item" })`
      );
      await item(page, 10)
        .locator("button:not([role=checkbox])")
        .first()
        .click({ button: "right" });
      await page.getByRole("menuitem", { name: /^Archive 6 Items/u }).waitFor();
      await page.evaluate("globalThis.__finishCopy()");
      await doneRow(page, 6).waitFor();
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const archive = page.getByRole("menuitem", { name: /^Archive \d+/u });

      if ((await archive.count()) === 0) {
        return null;
      }

      await archive.click();
      await page.waitForTimeout(200);

      const ops = await applied(page);

      return `the picks' menu stayed open after their rows folded away, and Archive sent ${JSON.stringify(ops.filter((op) => op.type === "archive"))}`;
    },
    data: { copyCompletes: "held", view: shelfView() },
    name: "shelf-done-copy-menu",
    page: "shelf",
  },
  ...[
    { echo: undefined, name: "shelf-done-menu-last" },
    // The menu gone before the check-off reaches the list, as over IPC.
    { echo: "later", name: "shelf-done-menu-last-late" },
  ].map(({ echo, name }): Scene => ({
    // Check Off from the last open item's More: the keyboard goes to the Done row it folded under, which stays folded.
    act: async (page) => {
      await item(page, 12).getByRole("button", { name: "More" }).click();
      await page.getByRole("menuitem", { name: "Check Off" }).click();
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(400);
    },
    check: async (page) => {
      const place = await page.evaluate(() => {
        const done = document.activeElement?.closest("[data-done-row]");

        return done === null || done === undefined
          ? null
          : done.getAttribute("aria-expanded");
      });

      return place === "false"
        ? null
        : `Check Off from the last open item's menu left the keyboard on ${place === null ? placeText(await keyboardPlace(page)) : "an expanded Done row"}; the folded Done row should have it`;
    },
    data: { echo, view: shelfView(LAST_OPEN_DOC) },
    name,
    page: "shelf",
  })),
  {
    // A copy's check-off that arrives after a click on empty space leaves the keyboard where the click left it.
    act: async (page) => {
      await focusRowOf(page, 12);
      await page.evaluate(`globalThis.__emit("command", { kind: "copy" })`);
      await clickEmptySpace(page);
      await page.evaluate("globalThis.__finishCopy()");
      await doneRow(page, 2).waitFor();
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .waitFor();
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const keyboard = await keyboardPlace(page);

      return keyboard.body
        ? null
        : `the copy's check-off took the keyboard to ${placeText(keyboard)} in row ${keyboard.row} after a click on empty space let go of it`;
    },
    data: { copyCompletes: "held", view: shelfView(LAST_OPEN_DOC) },
    name: "shelf-done-copy-left",
    page: "shelf",
  },
  {
    // The drawing window's Copy and Save checks its item off as Copy does: Undo opens it again, and the keyboard stays where it is.
    act: async (page) => {
      await focusRowOf(page, 10);
      // Main checks the item off, then tells the shelf.
      await page.evaluate(
        `globalThis.insetShelf.apply({ id: ${JSON.stringify(uuid(12))}, type: "toggleDone" }); globalThis.__applied.length = 0;`
      );
      await doneRow(page, 2).waitFor();
      await page.evaluate(
        `globalThis.__emit("checkedOff", ${JSON.stringify([uuid(12)])})`
      );
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const keyboard = await keyboardPlace(page);

      const undo = page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .getByRole("button", { name: "Undo" });

      if ((await undo.count()) !== 1) {
        return "the drawing's Copy and Save checked an item off with no Undo";
      }

      if (keyboard.row !== uuid(10)) {
        return `the drawing's check-off moved the keyboard to ${placeText(keyboard)}; it should stay on the row that had it`;
      }

      await undo.click();
      await page.waitForTimeout(200);

      const ops = await applied(page);

      return isDeepStrictEqual(ops, [{ id: uuid(12), type: "toggleDone" }])
        ? null
        : `Undo on the drawing's check-off sent ${JSON.stringify(ops)}; it should open the item again`;
    },
    data: { view: shelfView() },
    name: "shelf-done-drawing",
    page: "shelf",
  },
  {
    // Space held on the last open item checks it off and gives the keyboard to its Done row; the rest of the press leaves that row folded.
    act: async (page) => {
      await select(page, 12);
      await page.keyboard.down(" ");
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(100);
      await page.keyboard.down(" ");
      await page.keyboard.down(" ");
      await page.keyboard.up(" ");
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const expanded = await doneRow(page, 2).getAttribute("aria-expanded");
      const ops = await applied(page);

      return expanded === "false" &&
        isDeepStrictEqual(ops, [{ id: uuid(12), type: "toggleDone" }])
        ? null
        : `holding Space on the last open item sent ${JSON.stringify(ops)} and left its Done row ${expanded === "true" ? "expanded" : "folded"}`;
    },
    data: { view: shelfView(LAST_OPEN_DOC) },
    name: "shelf-done-space-held-last",
    page: "shelf",
  },
  {
    // Space held, then ↓ while it is still down: its repeats check off nothing more, not the row ↓ opened.
    act: async (page) => {
      await select(page, 12);
      await page.keyboard.down(" ");
      await doneRow(page, 2).waitFor();
      await page.waitForTimeout(100);
      await page.keyboard.press("ArrowDown");
      await page.keyboard.down(" ");
      await page.keyboard.down(" ");
      await page.keyboard.up(" ");
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const ops = await applied(page);

      return isDeepStrictEqual(ops, [{ id: uuid(12), type: "toggleDone" }])
        ? null
        : `holding Space across ↓ sent ${JSON.stringify(ops)}; it should check off only the item it began on`;
    },
    data: { view: shelfView() },
    name: "shelf-done-space-held-arrow",
    page: "shelf",
  },
  {
    // A new drawing's view and its check-off reach the shelf before it has drawn the drawing's item: the check-off still offers Undo, which brings the drawing back to the open list.
    act: async (page) => {
      const view = shelfView();

      const drawn = ITEMS.flatMap((each) =>
        each.id === uuid(12) ? [{ ...each, done: true, id: uuid(90) }] : []
      );

      await page.evaluate(
        `globalThis.__mainView(${JSON.stringify({
          ...view,
          doc: { ...view.doc, items: [...view.doc.items, ...drawn] },
        })}); globalThis.__emit("checkedOff", ${JSON.stringify([uuid(90)])});`
      );
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const undo = page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .getByRole("button", { name: "Undo" });

      if ((await undo.count()) !== 1) {
        return "a new drawing checked off as it reached the shelf got no Undo";
      }

      await undo.click();
      await item(page, 90)
        .waitFor({ timeout: 1000 })
        .catch(() => null);

      const open = await shownIds(page, "Office move");
      const folded = await doneRow(page, 1).getAttribute("aria-expanded");

      return open.includes(uuid(90)) && folded === "false"
        ? null
        : `Undo on the new drawing's check-off left the open list ${JSON.stringify(open)}; the drawing's item should be back in it`;
    },
    data: { view: shelfView() },
    name: "shelf-done-drawing-new",
    page: "shelf",
  },
  {
    // Two drawings checked off before the shelf draws either: each keeps its Undo, and ⌘Z twice opens both again.
    act: async (page) => {
      await focusRowOf(page, 10);

      const view = shelfView();

      const drawn = (ids: readonly number[]) =>
        ITEMS.flatMap((each) =>
          each.id === uuid(12)
            ? ids.map((n) => ({ ...each, done: true, id: uuid(n) }))
            : []
        );

      const viewWith = (ids: readonly number[]) =>
        JSON.stringify({
          ...view,
          doc: { ...view.doc, items: [...view.doc.items, ...drawn(ids)] },
        });

      await page.evaluate(
        `globalThis.__mainView(${viewWith([90])}); globalThis.__emit("checkedOff", ${JSON.stringify([uuid(90)])}); globalThis.__mainView(${viewWith([90, 91])}); globalThis.__emit("checkedOff", ${JSON.stringify([uuid(91)])});`
      );
      await page.waitForTimeout(300);
      await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      await page.waitForTimeout(100);
      await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const ops = await applied(page);

      return isDeepStrictEqual(ops, [
        { id: uuid(91), type: "toggleDone" },
        { id: uuid(90), type: "toggleDone" },
      ])
        ? null
        : `⌘Z twice after two drawings were checked off together sent ${JSON.stringify(ops)}; it should open the second, then the first`;
    },
    data: { view: shelfView() },
    name: "shelf-done-drawing-overlap",
    page: "shelf",
  },
  {
    // Space held to check off one item, then another item's menu opened with Archive focused: the held Space's repeats and release choose nothing in it.
    act: async (page) => {
      await select(page, 12);
      await page.keyboard.down(" ");
      await doneRow(page, 2).waitFor();
      await item(page, 10).getByRole("button", { name: "More" }).click();
      await page.getByRole("menuitem", { name: /^Archive/u }).focus();
      await page.keyboard.down(" ");
      await page.keyboard.down(" ");
      await page.keyboard.up(" ");
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const ops = await applied(page);

      return isDeepStrictEqual(ops, [{ id: uuid(12), type: "toggleDone" }])
        ? null
        : `holding Space into another item's menu sent ${JSON.stringify(ops)}; it should check off only the item it began on`;
    },
    data: { view: shelfView() },
    name: "shelf-done-space-held-menu",
    page: "shelf",
  },
  {
    // A and B checked off together, A opened again by hand: ⌘Z in A's details leaves B checked, as that Undo no longer holds A.
    act: async (page) => {
      await select(page, 12);
      await item(page, 13)
        .locator("button:not([role=checkbox])")
        .first()
        .click({ modifiers: ["Meta"] });
      await page.keyboard.press("Space");
      await doneRow(page, 3).waitFor();
      await doneRow(page, 3).click();
      await rowCheck(page, 12).click();
      await doneRow(page, 2).waitFor();
      await details(page, 12);
      await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      await page.waitForTimeout(250);
    },
    check: async (page) => {
      const ops = await applied(page);
      const sent = ops.map((op) => op.id);

      return isDeepStrictEqual(
        sent,
        [12, 13, 12].map((n) => uuid(n))
      )
        ? null
        : `⌘Z in the details of an item opened again by hand sent ${JSON.stringify(sent.slice(3))}; it should open no other item`;
    },
    data: { view: shelfView() },
    name: "shelf-done-details-undo-reopened",
    page: "shelf",
  },
  {
    // A check-off whose view main hasn't sent yet offers no Undo; once it shows, its one Undo opens the item again, and it stays open.
    check: async (page) => {
      const undo = page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .getByRole("button", { name: "Undo" });

      await rowCheck(page, 12).click();
      await page.waitForTimeout(150);

      const unseen = await undo.count();

      if (unseen !== 0) {
        return `${unseen} Undo buttons show before main's view of the check-off; there should be none`;
      }

      await page.evaluate("globalThis.__releaseViews()");
      await page.waitForTimeout(300);

      const shown = await undo.count();

      if (shown !== 1) {
        return `${shown} Undo buttons show once main's view of the check-off arrived; there should be one`;
      }

      await undo.click();
      await page.waitForTimeout(150);
      await page.evaluate("globalThis.__releaseViews()");
      await page.waitForTimeout(300);

      const ops = await applied(page);
      const open = await shownIds(page, "Office move");

      return isDeepStrictEqual(ops, [
        { id: uuid(12), type: "toggleDone" },
        { id: uuid(12), type: "toggleDone" },
      ]) && open.includes(uuid(12))
        ? null
        : `an Undo pressed as the check-off showed sent ${JSON.stringify(ops)} and left the item ${open.includes(uuid(12)) ? "open" : "checked off"}`;
    },
    data: { echo: "held", view: shelfView() },
    name: "shelf-done-undo-unseen",
    page: "shelf",
  },
  {
    // Words typed in step 1, step 2 removed and put back by its notice's Undo: the step no longer counts as removed, so ⌘Z back in step 1 undoes the words.
    act: async (page) => {
      const first = page.getByRole("textbox", { name: "Step 1" });

      await details(page, 14);
      await first.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" soon");
      await page.getByRole("button", { name: "Remove step 2" }).click();
      await page
        .locator("[data-sonner-toast]", { hasText: "Step removed" })
        .getByRole("button", { name: "Undo" })
        .click();
      await page.getByRole("textbox", { name: "Step 3" }).waitFor();
      await first.click();
      await page.keyboard.press("End");
    },
    check: async (page) => {
      const marked = await page.locator("[data-step-removed]").count();

      if (marked > 0) {
        return "step 2 still counts as removed once its notice's Undo put it back, so ⌘Z in step 1 would reach the shelf's Undo, not the typing";
      }

      // The textarea's own Undo answers the host's key, whichever platform the page plays.
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(150);

      const words = await page
        .getByRole("textbox", { name: "Step 1" })
        .inputValue();

      return words.endsWith(" soon")
        ? `⌘Z in step 1 after its neighbour came back left its words "${words}"; it should undo the typing`
        : null;
    },
    data: { view: shelfView() },
    name: "shelf-done-step-text-undo",
    page: "shelf",
  },
  {
    // In details, Check Off and then a step removed before main's view of the check-off arrives: once both show, ⌘Z puts the step back first, then opens the item.
    act: async (page) => {
      await details(page, 14);
      await page.evaluate(
        `globalThis.__emit("command", { action: "toggleDone", kind: "item" })`
      );
      await page.getByRole("button", { name: "Remove step 2" }).click();
      await page.evaluate("globalThis.__releaseViews()");
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .waitFor();
      await page.getByRole("heading", { name: "Details" }).focus();
      await page.waitForTimeout(150);
    },
    check: async (page) =>
      await undoneInOrder(
        page,
        async () => {
          await page.evaluate(
            `globalThis.__emit("command", { kind: "undo" }); globalThis.__releaseViews();`
          );
        },
        "step"
      ),
    data: { echo: "held", view: shelfView() },
    name: "shelf-done-details-undo-order-late",
    page: "shelf",
  },
  ...DRAWING_SAVED_SCENES,
];

/**
 * Two ⌘Zs in details after a step was removed and the item checked off: the
 * newer of the two goes first, then the other.
 */
const undoneInOrder = async (
  page: Page,
  undo: () => Promise<void>,
  newer: "checkOff" | "step" = "checkOff"
): Promise<string | null> => {
  const steps = page.getByRole("textbox", { name: /^Step /u });
  const before = await applied(page);

  await undo();
  await page.waitForTimeout(250);

  const afterOne = await applied(page);
  const afterFirst = await steps.count();

  await undo();
  await page.waitForTimeout(250);

  const twice = await applied(page);
  const afterSecond = await steps.count();
  const first = afterOne.slice(before.length).map((op) => op.type);
  const second = twice.slice(afterOne.length).map((op) => op.type);

  const expected =
    newer === "checkOff"
      ? [["toggleDone"], ["setSteps"]]
      : [["setSteps"], ["toggleDone"]];

  return isDeepStrictEqual([first, second], expected) &&
    afterFirst === (newer === "checkOff" ? 2 : 3) &&
    afterSecond === 3
    ? null
    : `the first ⌘Z sent ${JSON.stringify(first)} with ${afterFirst} steps shown, the second ${JSON.stringify(second)} with ${afterSecond}; the ${newer === "checkOff" ? "check-off" : "step"} should go first, then the other`;
};

/**
 * Tabs on until `target` has the keyboard, as a person tabbing through the
 * shelf does; nothing is selected on the way. A row opened just before
 * brings itself into view a frame later, which the page's fixed clock runs
 * as a timer: the first Tab waits for it, so it can't scroll the list after.
 */
const tabOnto = async (page: Page, target: Locator): Promise<void> => {
  await page.evaluate(
    "new Promise((resolve) => requestAnimationFrame(() => resolve(null)))"
  );

  for (let tab = 0; tab < 60; tab += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one Tab at a time, as a person presses it.
    await page.keyboard.press("Tab");

    // oxlint-disable-next-line no-await-in-loop -- as above.
    const reached = await target.evaluate(
      (element) => element === document.activeElement
    );

    if (reached) {
      return;
    }
  }

  throw new Error("Tab never reached the control");
};

/** Item `n`'s details show after one Return, editing nothing. */
const returnOpened = async (page: Page, n: number): Promise<string | null> => {
  const shown = await page.evaluate(() => ({
    details: document.querySelector("[data-details]") !== null,
    editing: document.querySelector("[aria-label='Edit item']") !== null,
  }));

  const selected = await item(page, n).getAttribute("aria-current");

  if (!shown.details || selected !== "true") {
    return `one Return on item ${n}'s row didn't open its details: details ${shown.details ? "show another item" : "stayed closed"}`;
  }

  return shown.editing ? "Return started an edit" : null;
};

/** Whether `text` fades where its row cuts it: a mask on it or a box around it, up to its row. */
const fadesAtCut = async (text: Locator): Promise<boolean> =>
  await text.evaluate((element) => {
    const row = element.closest("li");

    for (
      let up: Element | null = element;
      up !== null && up !== row;
      up = up.parentElement
    ) {
      if (getComputedStyle(up).maskImage !== "none") {
        return true;
      }
    }

    return false;
  });

const CUT_NAME =
  "Bildschirmfoto der Anmeldeseite mit dem neuen Hinweis zur Anmeldung in zwei Schritten, aufgenommen vor der Freigabe. ".repeat(
    2
  );

/** A note of fourteen lines, four over an open row's cap, and a picture without words whose name runs past a name's cap: the open row cuts each, with Show more. */
const CUT_DOC = {
  ...STRESS_DOC,
  items: [
    {
      ...base(728, 30, STRESS_A),
      html: null,
      links: [],
      text: Array.from(
        { length: 14 },
        (_, line) => `Zeile ${line + 1} der Notiz`
      ).join("\n"),
      via: "typed",
    },
    {
      ...base(729, 20, STRESS_A),
      ...cameWith(""),
      attachments: [
        heldPicture({ image: LOGIN, n: 729, name: CUT_NAME.trim() }),
      ],
      via: "screenshot",
    },
  ],
};

const SCENES: readonly Scene[] = [
  ...DONE_ROW_SCENES,
  {
    act: async (page) => {
      await page
        .getByRole("button", { exact: true, name: "Show in Finder" })
        .click();
      await page
        .locator("div", { hasText: /^Privacy Policy$/u })
        .locator("..")
        .getByRole("button", { name: "Open" })
        .click();
      await page
        .locator("div", { hasText: /^Accessibility/u })
        .locator("..")
        .getByRole("button", { name: "Open" })
        .first()
        .click();
    },
    check: async (page) => {
      const rowText = async (label: string) => {
        const text = await page
          .getByText(label, { exact: true })
          .locator("xpath=../..")
          .textContent();

        return text?.replaceAll(/\s+/gu, " ") ?? "";
      };

      const accessibility = await rowText("Accessibility");
      const screen = await rowText("Screen Recording");
      const automation = await rowText("Automation");
      const notes = await page.getByText(/^(?:Clipboard|Network)$/u).count();
      const sent = await calls(page);

      return (
        [
          accessibility.includes("Allowed")
            ? null
            : `Accessibility must read Allowed, it reads “${accessibility}”`,
          screen.includes("Not allowed")
            ? null
            : `Screen Recording must read Not allowed, it reads “${screen}”`,
          automation.includes("Allowed")
            ? "Automation can't be read without macOS asking, so it must show no status"
            : null,
          notes === 0
            ? null
            : "Settings must hold settings, not the Clipboard and Network notes",
          isDeepStrictEqual(sent, [
            { arg: null, call: "showDataFolder" },
            { arg: null, call: "openPrivacyPolicy" },
            { arg: "accessibility", call: "openPane" },
          ])
            ? null
            : `the data folder, privacy policy and Accessibility buttons sent ${JSON.stringify(sent)}`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: settingsView("0.3.1") },
    name: "settings-permissions",
    page: "settings",
  },
  {
    check: async (page) =>
      (await page.getByText("Permissions", { exact: true }).count()) === 0 &&
      (await page
        .getByRole("button", { exact: true, name: "Show in Explorer" })
        .isVisible())
        ? null
        : "Windows must show no macOS permissions and name Explorer for the data folder",
    data: { view: settingsView("0.3.1") },
    name: "settings-windows",
    page: "settings",
    platforms: ["windows"],
  },
  {
    act: async (page) => {
      await page.getByRole("combobox", { name: "Update channel" }).click();
      await page.getByRole("option", { name: "Nightly" }).click();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await channelShown(on, "Nightly"),
        async (on) =>
          isDeepStrictEqual(await calls(on), [
            { arg: { updateChannel: "nightly" }, call: "update" },
          ])
            ? null
            : "choosing Nightly must save it as the update channel",
        async (on) => await showsText(on, "New features first; may have bugs."),
      ]),
    data: { view: settingsView("0.3.1") },
    name: "settings-update-channel",
    page: "settings",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await page
        .getByRole("combobox", { name: "Update channel" })
        .scrollIntoViewIfNeeded();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await channelShown(on, "Nightly"),
        async (on) =>
          isDeepStrictEqual(await calls(on), [])
            ? null
            : "showing the channel must not save one",
      ]),
    data: { view: settingsView("0.3.2-nightly.20261130.1") },
    name: "settings-nightly-build",
    page: "settings",
    platforms: ["windows"],
  },
  {
    act: async (page) => {
      await page
        .getByRole("combobox", { name: "Update channel" })
        .scrollIntoViewIfNeeded();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) =>
          (await on
            .getByRole("combobox", { name: "Update channel" })
            .isDisabled())
            ? null
            : "the update channel must wait while an update check or download runs",
        async (on) =>
          await showsText(on, "Available after the current update."),
      ]),
    data: { view: settingsView("0.3.1", false) },
    name: "settings-channel-busy",
    page: "settings",
    platforms: ["macos"],
  },
  {
    check: async (page) => {
      const badges = z
        .array(z.object({ hidden: z.boolean(), wrapped: z.boolean() }))
        .parse(
          await page.evaluate(`[...document.querySelectorAll("[data-badges] > *")].map((badge) => ({
            hidden: badge.getAttribute("aria-hidden") === "true",
            wrapped: badge.getBoundingClientRect().top >= badge.parentElement.getBoundingClientRect().bottom,
          }))`)
        );

      const wrapped = badges.filter((badge) => badge.wrapped).length;
      const wrong = badges.filter((badge) => badge.hidden !== badge.wrapped);

      if (wrapped === 0) {
        return "no badge wraps out of sight in the list, so aria-hidden goes untested";
      }

      return wrong.length === 0
        ? null
        : `${wrong.length} badges are aria-hidden where they show, or read out where they don't`;
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-list",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    data: { view: shelfView(NARROW_DOC) },
    layoutCheck: true,
    name: "shelf-list-narrow",
    page: "shelf",
    platforms: ["macos", "windows"],
    width: NARROWEST,
  },
  {
    act: async (page) => {
      await select(page, 10);
    },
    check: async (page) =>
      (await detailsButtonCheck(page)) ?? (await openStepsFirst(page)),
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-expanded-full-item",
    page: "shelf",
  },
  {
    act: async (page) => {
      await select(page, 10);
    },
    check: openStepsFirst,
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-expanded-full-item-narrow",
    page: "shelf",
    width: NARROWEST,
  },
  {
    act: async (page) => {
      await select(page, 10);
      await item(page, 10)
        .getByRole("list", { name: "Next steps" })
        .getByRole("checkbox")
        .first()
        .focus();
    },
    check: async (page) => {
      await page.keyboard.press("Space");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(150);

      const ops = await applied(page);
      const sent = ops.map((op) => op.type);

      const editing = await page
        .getByRole("textbox", { name: "Edit item" })
        .count();

      if (sent.includes("toggleDone") || editing > 0) {
        return `Space or Return on a step's checkbox reached the row: ${JSON.stringify(sent)}, editing ${editing}`;
      }

      return sent.includes("toggleStep")
        ? null
        : `Space on a step's checkbox sent ${JSON.stringify(sent)}`;
    },
    data: { view: shelfView() },
    name: "shelf-expanded-step-keys",
    page: "shelf",
  },
  {
    act: async (page) => {
      await select(page, 10);
    },
    check: async (page) => {
      const row = item(page, 10);

      const controls = new Map([
        [
          "a step's checkbox",
          row
            .getByRole("list", { name: "Next steps" })
            .getByRole("checkbox")
            .first(),
        ],
        [
          "a window",
          row
            .getByRole("list", { name: "Linked windows" })
            .getByRole("button")
            .first(),
        ],
        ["Details", row.getByRole("button", { name: "Show details" })],
        ["⋯", row.getByRole("button", { exact: true, name: "More" })],
      ]);

      for (const [name, control] of controls) {
        // oxlint-disable-next-line no-await-in-loop -- one control after another, on purpose.
        await control.focus();
        // oxlint-disable-next-line no-await-in-loop -- one key after another, on purpose.
        await page.keyboard.press("Backspace");
        // oxlint-disable-next-line no-await-in-loop -- one key after another, on purpose.
        await page.keyboard.press("Delete");

        // oxlint-disable-next-line no-await-in-loop -- checked before the next control, which a deletion would hide.
        if ((await removes(page)) > 0) {
          return `⌫ or Delete on ${name} deleted the item`;
        }
      }

      await row.locator("[data-row-keys]").first().focus();
      await page.keyboard.press("Backspace");
      await page.waitForTimeout(150);

      const fromRow = await removes(page);

      return fromRow === 1
        ? null
        : `⌫ on the row itself sent ${fromRow} deletions, not 1`;
    },
    data: { view: shelfView() },
    name: "shelf-expanded-delete-keys",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page.evaluate(
        'globalThis.__emit("notice", { message: "Inset Shelf is up to date.", tone: "done" })'
      );
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) => {
      const reported = JSON.stringify(
        await page.evaluate("globalThis.__noticesShown")
      );

      const expected = JSON.stringify([
        { message: "Inset Shelf is up to date.", tone: "done" },
      ]);

      return reported === expected
        ? null
        : `the page must report the notice it showed once: ${reported}`;
    },
    data: { view: shelfView() },
    name: "shelf-notice-done",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page.evaluate(
        'globalThis.__emit("notice", { message: "Couldn\'t check for updates. The server didn\'t answer.", tone: "failed" })'
      );
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    data: { view: shelfView() },
    name: "shelf-notice-failed",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page
        .getByPlaceholder("Search or due:today")
        .fill("unmatched-search");
      await page.getByText("No matches").waitFor();
      await page.evaluate(
        `globalThis.__emit("view", ${JSON.stringify({ ...shelfView(), focus: { id: uuid(10), seq: 1 } })})`
      );
      await item(page, 10).waitFor();
    },
    check: async (page) => {
      const search = await page
        .getByPlaceholder("Search or due:today")
        .inputValue();

      const selected = await item(page, 10).getAttribute("aria-current");

      return search === "" && selected === "true"
        ? null
        : `a capture behind a search left the search ${JSON.stringify(search)} and the item ${selected === "true" ? "selected" : "not selected"}`;
    },
    data: { view: shelfView() },
    name: "shelf-focus-behind-search",
    page: "shelf",
  },
  {
    // Add to Shelf on the screenshot card, or Annotate and Save, with A's details open: they stay, and the notice offers Show.
    act: async (page) => {
      await details(page, ENTRY_A);
      await shotAdded(page);
    },
    check: async (page) => {
      const shown = await detailsShown(page);
      const show = await noticeShow(page).count();

      return shown && show === 1
        ? null
        : `the screenshot's item ${shown ? "kept" : "closed"} A's details, and its notice has ${show} Show buttons, not 1`;
    },
    data: { view: shelfView() },
    name: "shelf-screenshot-keeps-details",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, ENTRY_A);
      await shotAdded(page);
      await noticeShow(page).click();
      await page.locator("[data-details-view]").waitFor({ state: "detached" });
    },
    check: async (page) => {
      const selected = await item(page, 11).getAttribute("aria-current");

      // The frames details take to give the keyboard back, once they are gone.
      await page.evaluate(
        "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
      );

      const keyboard = await keyboardPlace(page);

      if (selected !== "true") {
        return "Show on the screenshot's notice went back to the list without selecting its item";
      }

      return keyboard.row === uuid(11)
        ? null
        : `Show on the screenshot's notice selected its item but left the keyboard on ${placeText(keyboard)}`;
    },
    data: { view: shelfView() },
    name: "shelf-screenshot-keeps-details-show",
    page: "shelf",
  },
  {
    // Back on the list, the screenshot moves to a folded section before Show: Show finds it where it is now.
    act: async (page) => {
      await details(page, ENTRY_A);
      await shotAdded(page);
      await page.getByRole("button", { name: "Back to the list" }).click();
      await page.locator("[data-details-view]").waitFor({ state: "detached" });
      await page.locator(`button[title="Fold “Inbox” away"]`).click();
      await shotChanged(page, { section: INBOX });
      await noticeShow(page).click();
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const shown = await item(page, 11).isVisible();

      const selected =
        shown && (await item(page, 11).getAttribute("aria-current")) === "true";

      return selected
        ? null
        : `Show left the screenshot's item, moved to a folded section, ${shown ? "unselected" : "out of view"}`;
    },
    data: { view: shelfView() },
    name: "shelf-screenshot-show-moved",
    page: "shelf",
  },
  {
    // The screenshot is deleted before Show: A's details stay as they are, and the shelf says it is gone.
    act: async (page) => {
      await details(page, ENTRY_A);
      await shotAdded(page);
      await shotChanged(page, null);
      await noticeShow(page).click();
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const shown = await detailsShown(page);

      const gone = await page
        .locator("[data-sonner-toast]")
        .filter({ hasText: "no longer on the shelf" })
        .count();

      return shown && gone === 1
        ? null
        : `Show on a deleted screenshot ${shown ? "kept" : "closed"} A's details, and ${gone === 1 ? "said" : "didn't say"} it is gone`;
    },
    data: { view: shelfView() },
    name: "shelf-screenshot-show-gone",
    page: "shelf",
  },
  {
    // The screenshot is archived before Show: the document still holds it, but the list doesn't, so A's details stay and the shelf says it is gone, once.
    act: async (page) => {
      await details(page, ENTRY_A);
      await shotAdded(page);
      await shotChanged(page, "archived");
      await noticeShow(page).click();
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const shown = await detailsShown(page);

      const gone = await page
        .locator("[data-sonner-toast]")
        .filter({ hasText: "no longer on the shelf" })
        .count();

      return shown && gone === 1
        ? null
        : `Show on an archived screenshot ${shown ? "kept" : "closed"} A's details, and said it is gone ${gone} times, not once`;
    },
    data: { view: shelfView() },
    name: "shelf-screenshot-show-archived",
    page: "shelf",
  },
  {
    // With no details open, the shelf shows the screenshot's item as before, and the notice needs no Show.
    act: async (page) => {
      await shotAdded(page);
    },
    check: async (page) => {
      const selected = await item(page, 11).getAttribute("aria-current");
      const show = await noticeShow(page).count();

      return selected === "true" && show === 0
        ? null
        : `on the list the screenshot's item is ${selected === "true" ? "selected" : "not selected"}, and its notice has ${show} Show buttons, not 0`;
    },
    data: { view: shelfView() },
    name: "shelf-screenshot-shows-item",
    page: "shelf",
  },
  {
    act: async (page) => {
      await select(page, 10);
      await item(page, 10).locator("[data-row-keys]").first().focus();
      await page.keyboard.press("Backspace");
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) =>
      await undoNoticeOnOneLine(page, "Deleted “Rieder’s quote", true),
    data: { view: shelfView() },
    name: "shelf-notice-undo",
    page: "shelf",
  },
  {
    // At the shelf's narrowest, the long entry's words are cut, and the notice still reads on one line.
    act: async (page) => {
      await select(page, 10);
      await item(page, 10).locator("[data-row-keys]").first().focus();
      await page.keyboard.press("Backspace");
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) =>
      await undoNoticeOnOneLine(page, "Deleted “Rieder’s quote", true),
    data: { view: shelfView() },
    name: "shelf-notice-undo-narrow",
    page: "shelf",
    platforms: ["macos", "windows"],
    width: NARROWEST,
  },
  {
    // Words on two lines: the notice shows the first, cut short, on its one line.
    act: async (page) => {
      await select(page, 11);
      await item(page, 11).locator("[data-row-keys]").first().focus();
      await page.keyboard.press("Backspace");
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) =>
      await undoNoticeOnOneLine(page, "Deleted “Login screen", true),
    data: { view: shelfView() },
    name: "shelf-notice-undo-lines",
    page: "shelf",
    width: NARROWEST,
  },
  {
    // Archive's Undo notice reads on one line, as Delete's does.
    act: async (page) => {
      await select(page, 10);
      await item(page, 10).locator("[data-row-keys]").first().focus();
      await page.keyboard.press("a");
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) =>
      await undoNoticeOnOneLine(page, "Archived “Rieder’s quote", true),
    data: { view: shelfView() },
    name: "shelf-notice-undo-archived",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await select(page, 11);
      await item(page, 11).scrollIntoViewIfNeeded();
    },
    check: badgesOnFoot(11),
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-expanded-image-pins",
    page: "shelf",
  },
  {
    act: async (page) => {
      await select(page, 11);
      await item(page, 11).scrollIntoViewIfNeeded();
    },
    check: badgesOnFoot(11),
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-expanded-image-pins-narrow",
    page: "shelf",
    width: NARROWEST,
  },
  {
    act: async (page) => {
      await details(page, 10);
    },
    check: async (page) => {
      // A box is named by its step alone, as in the open row; checked or not says the rest.
      const ticked = FULL.steps.find((entry) => entry.done)?.text ?? "";

      const named = await page
        .locator("[data-details]")
        .getByRole("checkbox", { checked: true, exact: true, name: ticked })
        .count();

      return named === 1
        ? null
        : `in details a done step's checkbox must be named by its words, “${ticked}”: ${named} found`;
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-details",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await details(page, 10);
      await page.locator("[data-details]").evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-details-windows",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 11);
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-details-image-pins",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 11);
      await page.locator("[data-details]").evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-details-pin-labels",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 11);

      const field = page.getByRole("textbox", { name: "Label for pin 1" });

      await field.click();
      await page.keyboard.press("Meta+a");
      await page.keyboard.type("Button label is cut off");
      await page.getByRole("heading", { name: "Details" }).focus();
    },
    check: async (page) => {
      const field = page.getByRole("textbox", { name: "Label for pin 1" });
      const edited = await field.inputValue();

      await page.evaluate(`globalThis.__emit("command", { kind: "undo" })`);
      await page.waitForTimeout(150);

      const after = await field.inputValue();

      return edited === "Button label is cut off" &&
        after === "Title too close to the field"
        ? null
        : `Undo after leaving a pin's label: “${edited}” became “${after}”`;
    },
    data: { view: shelfView() },
    name: "shelf-details-pin-label-undo",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: /^Due /u }).click();
      await page.getByRole("menuitem", { name: /^Tomorrow/u }).waitFor();
    },
    data: { view: shelfView() },
    name: "shelf-due-picker",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 12);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Description/u }).waitFor();
    },
    data: { view: shelfView() },
    name: "shelf-details-add-menu",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 12);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Next steps/u }).click();
      // Focus moves into the new step once the menu has closed.
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 1"
      );
      await page.keyboard.type("Confirm the date with the movers");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Send them the floor plan");
    },
    check: async (page) => {
      const first = await page
        .getByRole("textbox", { name: "Step 1" })
        .inputValue();

      const second = await page
        .getByRole("textbox", { name: "Step 2" })
        .inputValue();

      return first === "Confirm the date with the movers" &&
        second === "Send them the floor plan"
        ? null
        : `the steps read “${first}” and “${second}”`;
    },
    data: { view: shelfView() },
    name: "shelf-details-adding-steps",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 12);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Next steps/u }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 1"
      );
      // Typed in, so the step stays once the keyboard leaves it.
      await page.keyboard.type("Confirm the date");
    },
    check: stepRowCheck,
    data: { view: shelfView() },
    name: "shelf-details-step-editing",
    page: "shelf",
  },
  {
    // A click on Add step while a new step is still blank: the blank one goes once the click is done, not under the pointer, so the click adds a step.
    act: async (page) => {
      await details(page, 12);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Next steps/u }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 1"
      );

      const add = await boxOf(page.getByRole("button", { name: "Add step" }));

      await page.mouse.click((add.left + add.right) / 2, middle(add));
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const steps = await page.getByRole("textbox", { name: /^Step /u }).all();

      const focus = await page.evaluate(
        "document.activeElement?.getAttribute('aria-label') ?? ''"
      );

      return steps.length === 1 && focus === "Step 1"
        ? null
        : `after the click there are ${steps.length} steps and focus is on “${String(focus)}”`;
    },
    data: { view: shelfView() },
    name: "shelf-details-add-step-from-blank",
    page: "shelf",
  },
  {
    // A press on Add step, then Shift+Tab back into the blank step before the release elsewhere: the step the keyboard is in stays.
    act: async (page) => {
      await details(page, 12);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Next steps/u }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 1"
      );

      const add = await boxOf(page.getByRole("button", { name: "Add step" }));

      await page.mouse.move((add.left + add.right) / 2, middle(add));
      await page.mouse.down();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await page.mouse.move(add.right + 40, add.bottom + 60);
      await page.mouse.up();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const steps = await page.getByRole("textbox", { name: /^Step /u }).all();

      const focus = await page.evaluate(
        "document.activeElement?.getAttribute('aria-label') ?? ''"
      );

      return steps.length === 1 && focus === "Step 1"
        ? null
        : `after the release there are ${steps.length} steps and focus is on “${String(focus)}”`;
    },
    data: { view: shelfView() },
    name: "shelf-details-add-step-press-back",
    page: "shelf",
  },
  {
    // A press on Add step, then Shift+Tab back into the blank step, typing in it, and Tab away before the release elsewhere: the typed step stays.
    act: async (page) => {
      await details(page, 12);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Next steps/u }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 1"
      );

      const add = await boxOf(page.getByRole("button", { name: "Add step" }));

      await page.mouse.move((add.left + add.right) / 2, middle(add));
      await page.mouse.down();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.type("Call the venue");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.mouse.move(add.right + 40, add.bottom + 60);
      await page.mouse.up();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const steps = await page
        .getByRole("textbox", { name: /^Step /u })
        .evaluateAll((fields) =>
          fields.map((field) =>
            field instanceof HTMLTextAreaElement ? field.value : ""
          )
        );

      return isDeepStrictEqual(steps, ["Call the venue"])
        ? null
        : `after the release the steps are ${JSON.stringify(steps)}`;
    },
    data: { view: shelfView() },
    name: "shelf-details-add-step-press-back-typed",
    page: "shelf",
  },
  {
    // Two lines pasted into the middle of a window's description: one line, the caret after what was pasted, and one Undo takes the paste back.
    act: async (page) => {
      await page
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"]);
      await details(page, 10);
      await page
        .getByRole("button", {
          name: /Edit the description of Office move budget$/u,
        })
        .click();
      await page.evaluate(async () => {
        await navigator.clipboard.writeText("first\nsecond");
      });

      const field = page.getByRole("textbox", {
        name: "Description of Office move budget",
      });

      await field.evaluate((element) => {
        if (element instanceof HTMLTextAreaElement) {
          element.setSelectionRange(4, 4);
        }
      });
      await page.keyboard.press("ControlOrMeta+V");
    },
    check: async (page) => {
      const field = page.getByRole("textbox", {
        name: "Description of Office move budget",
      });

      const read = async () =>
        await field.evaluate((element) =>
          element instanceof HTMLTextAreaElement
            ? { caret: element.selectionStart, value: element.value }
            : null
        );

      const pasted = await read();

      await page.keyboard.press("ControlOrMeta+Z");

      const undone = await read();

      return pasted?.value ===
        "The first secondtotal is CHF 260 over the cap" &&
        pasted.caret === 16 &&
        undone?.value === "The total is CHF 260 over the cap"
        ? null
        : `pasted ${JSON.stringify(pasted)}, then Undo ${JSON.stringify(undone)}`;
    },
    data: { view: shelfView() },
    name: "shelf-details-window-description-paste",
    page: "shelf",
  },
  {
    // In forced colors no tint shows, so a window's description the keyboard is on has an outline.
    act: async (page) => {
      await page.emulateMedia({ forcedColors: "active" });
      await details(page, 10);
      await page
        .getByRole("button", {
          name: /Edit the description of Office move budget$/u,
        })
        .focus();
    },
    check: async (page) => {
      const outline = await page
        .getByRole("button", {
          name: /Edit the description of Office move budget$/u,
        })
        .evaluate((element) => {
          const style = getComputedStyle(element);

          return {
            color: style.outlineColor,
            style: style.outlineStyle,
            width: style.outlineWidth,
          };
        });

      return outline.style !== "none" &&
        outline.width !== "0px" &&
        outline.color !== "rgba(0, 0, 0, 0)"
        ? null
        : `the focused description's outline is ${JSON.stringify(outline)}`;
    },
    data: { view: shelfView() },
    name: "shelf-details-window-description-forced-focus",
    page: "shelf",
  },
  {
    // Words with runs of spaces between them wrap the same as words and as the field, so a click on them moves nothing.
    act: async (page) => {
      await details(page, 10);
      await page
        .getByRole("button", {
          name: /Edit the description of Office move budget$/u,
        })
        .click();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.insertText(
        "The     total     is     CHF     260     over     the     cap"
      );
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const words = page.getByRole("button", {
        name: /Edit the description of Office move budget$/u,
      });

      const read = tall(await boxOf(words));

      await words.click();

      const typing = tall(
        await boxOf(
          page.getByRole("textbox", {
            name: "Description of Office move budget",
          })
        )
      );

      return Math.abs(read - typing) < 1
        ? null
        : `the description is ${read}px tall as words and ${typing}px as a field`;
    },
    data: { view: shelfView() },
    name: "shelf-details-window-description-spaces",
    page: "shelf",
    width: 360,
  },
  {
    // Every field of a text item's details typed in where it is read: one tint and hairline on hover and while typing, the words where they were; Description on the same filled box as the steps, its words in line with the item's.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("textbox", { exact: true, name: "Step 3" }).focus();
    },
    check: async (page) => {
      const cue = await fieldLook(
        page.getByRole("textbox", { exact: true, name: "Step 3" })
      );

      const looks = await inPlaceLooks(page, [
        alwaysField("Description", "Description"),
        alwaysField("Step 3", "Step 3"),
        {
          name: "A window's description",
          rest: (on) =>
            on.getByRole("button", {
              name: /Edit the description of Office move budget$/u,
            }),
          start: async (on) => {
            await on
              .getByRole("button", {
                name: /Edit the description of Office move budget$/u,
              })
              .click();
          },
          typing: (on) =>
            on.getByRole("textbox", {
              name: "Description of Office move budget",
            }),
        },
      ]);

      const problems = inPlaceProblems(looks, cue);
      const description = looks.find((look) => look.name === "Description");
      const stepLook = looks.find((look) => look.name === "Step 3");

      // Where the item's own words start: inside the box at the top of details, past its border and padding.
      const wordsLeft = await page
        .locator("[data-details] > div")
        .first()
        .evaluate((element) => {
          const style = getComputedStyle(element);

          return (
            element.getBoundingClientRect().left +
            Number(style.borderLeftWidth.replace("px", "")) +
            Number(style.paddingLeft.replace("px", ""))
          );
        });

      if (description !== undefined && stepLook !== undefined) {
        if (
          description.rest.card === "" ||
          description.rest.card !== stepLook.rest.card
        ) {
          problems.push(
            `Description sits on ${description.rest.card === "" ? "the bare window" : description.rest.card}, the steps on ${stepLook.rest.card}`
          );
        }

        if (Math.abs(description.rest.textLeft - wordsLeft) > 0.5) {
          problems.push(
            `Description's words start at x ${description.rest.textLeft}, the item's at ${wordsLeft}`
          );
        }
      }

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: shelfView() },
    name: "shelf-details-in-place-fields",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // A picture's pin labels: the same tint and hairline, the words where they were, each on a filled box.
    act: async (page) => {
      await details(page, 11);
      await pinLabelBox(page).focus();
    },
    check: async (page) => {
      const cue = await fieldLook(pinLabelBox(page));

      const looks = await inPlaceLooks(page, [
        alwaysField("Pin 1's label", "Label for pin 1"),
        alwaysField("Pin 2's label", "Label for pin 2"),
      ]);

      const problems = [
        ...inPlaceProblems(looks, cue),
        ...looks
          .filter((look) => look.rest.card === "")
          .map((look) => `${look.name} sits on the bare window`),
      ];

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: shelfView() },
    name: "shelf-details-in-place-picture",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await page
        .getByRole("textbox", { exact: true, name: "Description" })
        .hover();
      await page.waitForTimeout(250);
    },
    data: { view: shelfView() },
    keepPointer: true,
    name: "shelf-details-description-hover",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await page
        .getByRole("textbox", { exact: true, name: "Description" })
        .click();
      await page.mouse.move(1, 1);
      await page.waitForTimeout(250);
    },
    data: { view: shelfView() },
    name: "shelf-details-description-typing",
    page: "shelf",
  },
  {
    // Description added and not typed yet: its placeholder says what goes there.
    act: async (page) => {
      await details(page, 12);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Description/u }).click();
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("aria-label") === "Description"
      );
      await page.getByRole("heading", { name: "Details" }).focus();
      await page.waitForTimeout(250);
    },
    check: async (page) => {
      const field = page.getByRole("textbox", {
        exact: true,
        name: "Description",
      });

      const placeholder = await field.getAttribute("placeholder");

      return (await field.isVisible()) && (placeholder ?? "") !== ""
        ? null
        : "an empty Description shows no placeholder";
    },
    data: { view: shelfView() },
    name: "shelf-details-description-empty",
    page: "shelf",
  },
  {
    // A step added and left untyped goes once the keyboard leaves its row (Tab to its ×, then on), so the list never shows a blank step beside Add step.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: "Add step" }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 6"
      );
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const steps = await page
        .getByRole("textbox", { name: /^Step \d/u })
        .count();

      return steps === 5
        ? null
        : `${steps} steps show after a blank one was left, not the 5 typed`;
    },
    data: { view: shelfView() },
    name: "shelf-details-step-left-blank",
    page: "shelf",
  },
  {
    // Next steps added from Add and left untyped: no blank step and no empty box, only Add step.
    act: async (page) => {
      await details(page, 12);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Next steps/u }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 1"
      );
      await page.getByRole("heading", { name: "Details" }).focus();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const field = page.getByRole("region", { name: "Next steps" });
      const steps = await field.getByRole("textbox").count();
      const box = await field.locator("ul").isVisible();

      return steps === 0 && !box
        ? null
        : `Next steps left untyped shows ${steps} blank step fields${box ? " and an empty box" : ""}`;
    },
    data: { view: shelfView() },
    name: "shelf-details-steps-left-blank",
    page: "shelf",
  },
  {
    // A step that held words and was cleared stays once the keyboard leaves it, and ⌘Z in it brings its words back.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("textbox", { name: "Step 1" }).focus();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.press("Backspace");
      await page.getByRole("heading", { name: "Details" }).focus();
      await page.waitForTimeout(150);
      await page.getByRole("textbox", { name: "Step 1" }).focus();
      await page.keyboard.press("ControlOrMeta+Z");
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const steps = await page
        .getByRole("textbox", { name: /^Step \d/u })
        .count();

      const first = await page
        .getByRole("textbox", { name: "Step 1" })
        .inputValue();

      return steps === 5 && first !== ""
        ? null
        : `a cleared step left and undone shows ${steps} steps, the first reading "${first}"`;
    },
    data: { view: shelfView() },
    name: "shelf-details-step-cleared-kept",
    page: "shelf",
  },
  {
    // A new step typed in and undone to blank has held words, so it stays once the keyboard leaves it.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: "Add step" }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 6"
      );
      // One insertion, so one ⌘Z takes all of it back.
      await page.keyboard.insertText("Book the room");
      await page.keyboard.press("ControlOrMeta+Z");
      await page.getByRole("heading", { name: "Details" }).focus();
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const steps = await page
        .getByRole("textbox", { name: /^Step \d/u })
        .count();

      const last = await page
        .getByRole("textbox", { name: "Step 6" })
        .inputValue()
        .catch(() => null);

      return steps === 6 && last === ""
        ? null
        : `a new step typed in and undone to blank shows ${steps} steps, the sixth reading ${last === null ? "nothing" : `"${last}"`}`;
    },
    data: { view: shelfView() },
    name: "shelf-details-step-undone-kept",
    page: "shelf",
  },
  {
    // Tab from a blank new step reaches its ×, so the keyboard can remove it.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: "Add step" }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 6"
      );
      await page.keyboard.press("Tab");
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const landed = await page.evaluate(() =>
        document.activeElement?.getAttribute("aria-label")
      );

      return landed === "Remove step 6"
        ? null
        : `Tab from a blank step lands on ${landed ?? "nothing"}, not its ×`;
    },
    data: { view: shelfView() },
    name: "shelf-details-step-blank-tab",
    page: "shelf",
  },
  {
    // Shift+Tab from a blank new step reaches its checkbox.
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: "Add step" }).click();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Step 6"
      );
      await page.keyboard.press("Shift+Tab");
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const landed = await page.evaluate(() => ({
        label: document.activeElement?.getAttribute("aria-label"),
        role: document.activeElement?.getAttribute("role"),
      }));

      return landed.role === "checkbox" && landed.label === "Step 6"
        ? null
        : `Shift+Tab from a blank step lands on ${landed.label ?? "nothing"}, not its checkbox`;
    },
    data: { view: shelfView() },
    name: "shelf-details-step-blank-shift-tab",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 12);
    },
    check: detailsFooterCheck,
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-details-footer",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await page
        .locator("[data-details-view]")
        .getByRole("button", { exact: true, name: "More" })
        .click();
      await page.getByRole("menu").waitFor();
    },
    check: detailsMenuCheck,
    data: { view: shelfView() },
    name: "shelf-details-more-menu",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 12);
      await openCalendar(page, /^Due Tomorrow/u);
    },
    check: calendarKeysCheck,
    data: { view: shelfView() },
    name: "shelf-due-calendar",
    page: "shelf",
    // The shelf at its narrowest, so the calendar must fit there.
    width: NARROWEST,
  },
  {
    act: async (page) => {
      await details(page, 13);
      await page.getByRole("button", { name: "Add to item" }).click();
      await page.getByRole("menuitem", { name: /^Due/u }).click();
      await page.getByRole("menuitem", { name: "Pick a date…" }).click();
      await calendar(page).waitFor();
    },
    check: setDueCheck,
    data: { view: shelfView() },
    name: "shelf-due-calendar-set-due",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await openCalendar(page, /^Due Today/u);
    },
    // A click on a field closes the calendar and the keyboard stays in that field, not on Due.
    check: async (page) => {
      // A CSS locator: while the calendar is open, the page around it is hidden from the a11y tree.
      const field = page
        .locator('[data-details] textarea[aria-label="Description"]')
        .first();

      await field.click();
      await calendar(page).waitFor({ state: "detached" });
      await page.waitForTimeout(150);

      const focus = await page.evaluate(
        "document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? ''"
      );

      return focus === "Description"
        ? null
        : `a click on Description closed the calendar but left focus on “${String(focus)}”`;
    },
    data: { view: shelfView() },
    name: "shelf-due-calendar-click-field",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await page
        .getByRole("button", { name: `Add a description of ${QUOTE_WINDOW}` })
        .click();
      await windowDescriptionField(page).waitFor();
      await page.keyboard.type("Signed copy, page 2");
      await page.keyboard.press("Enter");
      await page.locator("[data-details]").evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
    },
    check: windowDescriptionCheck,
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-details-window-description",
    page: "shelf",
  },
  {
    act: async (page) => {
      await select(page, ENTRY_A);
      await clickEmptySpace(page);
    },
    check: clickElsewhereCheck,
    data: { view: shelfView(SHORT_DOC) },
    name: "shelf-click-elsewhere",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page.getByRole("textbox", { name: /^New note in/u }).click();
      await page.keyboard.type("# Research");
    },
    check: async (page) => {
      const headings = await page
        .getByRole("textbox", { name: /^New note in/u })
        .locator("h1, h2, h3")
        .count();

      await page.keyboard.press("Enter");

      const sent = await applied(page);

      const section = sent.some(
        (op) => op.type === "compose" && /^\\?# Research$/u.test(op.text ?? "")
      );

      if (headings > 0) {
        return "the note field formatted “# Research” as a heading";
      }

      return section
        ? null
        : `Return sent ${JSON.stringify(sent)}, not “# Research”`;
    },
    data: { view: shelfView() },
    name: "shelf-section-hint",
    page: "shelf",
  },
  {
    act: async (page) => {
      const field = page.getByRole("textbox", { name: /^New note in/u });

      await field.click();
      await page.keyboard.type("Call Rieder");
      await page.keyboard.press("Meta+a");
    },
    check: async (page) => {
      await page.keyboard.press("Meta+Shift+s");

      const struck = await page
        .getByRole("textbox", { name: /^New note in/u })
        .locator("s")
        .count();

      return struck === 0
        ? null
        : "⇧⌘S struck the text through instead of leaving the key to Next steps";
    },
    data: { view: shelfView() },
    name: "shelf-composer-strike-key",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 10);
      await page.getByRole("button", { name: /^Due /u }).click();
      await page.getByRole("menuitem", { name: /^Tomorrow/u }).waitFor();
    },
    check: async (page) => {
      const back = page.getByRole("button", { name: "Back to the list" });

      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);

      const menuOpen = await page.getByRole("menu").count();
      const stillInDetails = await back.isVisible();

      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);

      const backInList = await page
        .getByRole("textbox", { name: "Search the shelf" })
        .isVisible();

      if (menuOpen > 0 || !stillInDetails) {
        return "the first Escape did not just close the Due menu";
      }

      return backInList
        ? null
        : "the second Escape did not go back to the list";
    },
    data: { view: shelfView() },
    name: "shelf-escape-layers",
    page: "shelf",
  },
  {
    // The list is at its top and the newest item, out of view below, is deleted: the list stays where it is. An item made then comes into view.
    act: async (page) => {
      await page.evaluate(
        `globalThis.insetShelf.apply({ id: ${JSON.stringify(uuid(15))}, type: "remove" })`
      );
      await item(page, 15).waitFor({ state: "detached" });
      await page.waitForTimeout(200);
      await page.evaluate(
        "globalThis.__afterDelete = document.querySelector('.shelf-list').scrollTop"
      );
      await page.evaluate(
        `globalThis.__emit("view", ${JSON.stringify(
          shelfView({
            ...DOC,
            items: [
              ...ITEMS.filter((each) => each.id !== uuid(15)),
              {
                ...base(60, 0),
                html: null,
                links: [],
                text: "Order the name plates",
                via: "typed",
              },
            ],
          })
        )})`
      );
      await item(page, 60).waitFor();
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const afterDelete = z
        .number()
        .parse(await page.evaluate("globalThis.__afterDelete"));

      if (afterDelete > 1) {
        return `deleting the newest item scrolled the list to ${afterDelete}`;
      }

      const list = await boxOf(page.locator(".shelf-list").first());
      const made = await boxOf(item(page, 60));

      return made.top >= list.top - 1 && made.bottom <= list.bottom + 1
        ? null
        : `an item made now must come into view: ${JSON.stringify({ list, made })}`;
    },
    data: { view: shelfView() },
    height: 400,
    name: "shelf-newest-deleted-stays",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page.evaluate(
        "{ const list = document.querySelector('.shelf-list'); list.scrollTop = list.scrollHeight; }"
      );
      await select(page, 16);
      await page.waitForTimeout(150);
      await page.evaluate(
        "globalThis.__scrollBefore = document.querySelector('.shelf-list:not([data-details])').scrollTop"
      );
      await page.keyboard.press("ArrowRight");
      await page.getByRole("button", { name: "Back to the list" }).waitFor();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const state = z
        .object({ after: z.number(), before: z.number(), row: z.string() })
        .parse(
          await page.evaluate(`({
            after: document.querySelector(".shelf-list:not([data-details])").scrollTop,
            before: globalThis.__scrollBefore,
            row: document.activeElement?.closest("[data-item-id]")?.getAttribute("data-item-id") ?? "none",
          })`)
        );

      if (state.before < 20) {
        return `the list was not scrolled before details opened (${state.before})`;
      }

      if (Math.abs(state.after - state.before) > 2) {
        return `the list scrolled from ${state.before} to ${state.after} through details`;
      }

      if (state.row !== uuid(16)) {
        return `focus came back to ${state.row}, not the item`;
      }

      await page.keyboard.press("Enter");
      await page.waitForTimeout(150);

      const editing = await page
        .getByRole("textbox", { name: "Edit item" })
        .count();

      const reopened = await page
        .getByRole("button", { name: "Back to the list" })
        .isVisible();

      return editing === 0 && reopened
        ? null
        : `Return after Back: editing ${editing}, details reopened ${reopened}; it should open details again, editing nothing`;
    },
    data: { view: shelfView() },
    name: "shelf-details-back",
    page: "shelf",
  },
  {
    act: async (page) => {
      await select(page, 16);
      await page.keyboard.press("ArrowRight");
      await page.getByRole("button", { name: "Back to the list" }).waitFor();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      await page.keyboard.press("Space");
      await page.waitForTimeout(150);
    },
    check: async (page) => {
      const ops = await applied(page);
      const sent = ops.map((op) => op.type);

      const reopened = await page
        .getByRole("button", { name: "Back to the list" })
        .isVisible();

      return sent.includes("toggleDone") && !reopened
        ? null
        : `Space after Back sent ${JSON.stringify(sent)}, details reopened ${reopened}`;
    },
    data: { view: shelfView() },
    name: "shelf-details-back-space",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 14);
      await page.getByRole("button", { name: "Remove step 2" }).click();
    },
    check: async (page) => {
      const steps = page.getByRole("textbox", { name: /^Step /u });
      const before = await steps.count();

      await page.keyboard.press("Meta+z");
      await page.waitForTimeout(200);

      const after = await steps.count();

      return before === 2 && after === 3
        ? null
        : `⌘Z after removing a step: ${before} steps before, ${after} after`;
    },
    data: { view: shelfView() },
    name: "shelf-details-step-removed",
    page: "shelf",
  },
  {
    // Edit from details' More on the item they show types its words there, and an Undo still on screen puts back the step removed before.
    act: async (page) => {
      await details(page, 14);
      await page.getByRole("button", { name: "Remove step 2" }).click();
      await page
        .locator("[data-details-view]")
        .getByRole("button", { exact: true, name: "More" })
        .click();
      await page.getByRole("menuitem", { exact: true, name: "Edit" }).click();
      await page
        .locator("[data-details]")
        .getByRole("textbox", { name: "Edit item" })
        .waitFor();
      await page.getByRole("button", { exact: true, name: "Undo" }).click();
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const steps = await page
        .getByRole("textbox", { name: /^Step /u })
        .count();

      return steps === 3
        ? null
        : `Undo after More › Edit in details left ${steps} steps, not the 3 it had before the removal`;
    },
    data: { view: shelfView() },
    name: "edit-in-details-keeps-undo",
    page: "shelf",
  },
  {
    // Return on a closed row Tab reached, with nothing selected, opens that row's details at once. Tab starts from the row's circle: from the note field it can leave the page.
    act: async (page) => {
      await rowCheck(page, 1100).focus();
      await tabOnto(page, item(page, 1100).locator("[data-row-words]"));
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
    },
    check: async (page) => await returnOpened(page, 1100),
    data: { view: kindsView() },
    height: KINDS_HEIGHT,
    name: "return-opens-closed-text",
    page: "shelf",
  },
  {
    // With another item open, Return on a closed screenshot's picture Tab reached opens that screenshot's details, not the open item's.
    act: async (page) => {
      await select(page, 1100);
      await tabOnto(page, preview(page, 1102));
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
    },
    check: async (page) => await returnOpened(page, 1102),
    data: { view: kindsView() },
    height: KINDS_HEIGHT,
    name: "return-opens-other-preview",
    page: "shelf",
  },
  {
    // Read, an open row's long note and the long name standing in for a picture's words fade where Show more cuts them.
    act: async (page) => {
      await select(page, 728);
      await item(page, 728)
        .getByRole("button", { name: "Show more of the text" })
        .waitFor();
    },
    check: async (page) => {
      const note = await fadesAtCut(
        item(page, 728).getByText("Zeile 1 der Notiz").first()
      );

      await select(page, 729);
      await item(page, 729)
        .getByRole("button", { name: "Show more of the name" })
        .waitFor();

      const name = await fadesAtCut(
        item(page, 729).getByText(CUT_NAME.slice(0, 40)).first()
      );

      return note && name
        ? null
        : `${note ? "" : "the open row's long note doesn't fade at its cut; "}${name ? "" : "the open row's long stand-in name doesn't fade at its cut"}`;
    },
    data: { view: shelfView(CUT_DOC) },
    name: "read-row-cut-fades",
    page: "shelf",
  },
  {
    act: async (page) => {
      await item(page, 10)
        .locator("button:not([role=checkbox])")
        .first()
        .click({ button: "right" });
      await page
        .getByRole("menuitem", { name: /^Copy with Details/u })
        .waitFor();
    },
    data: { view: shelfView() },
    name: "shelf-item-menu",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await openItemMenu(page, 10);
    },
    check: async (page) => {
      const menu = await page.getByRole("menu").boundingBox();

      const custom = await page
        .getByRole("menuitem", { name: "Custom Colour…" })
        .boundingBox();

      return menu !== null &&
        custom !== null &&
        custom.x + custom.width <= menu.x + menu.width
        ? null
        : "the colour row's last swatch, Custom Colour…, must fit in the menu";
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-item-menu-custom-color",
    page: "shelf",
  },
  {
    act: openCustomColor,
    check: async (page) =>
      await firstProblem(page, [
        async (on) =>
          (await colorPage(on).isVisible()) &&
          (await on.getByRole("menuitem", { name: "Back" }).isVisible())
            ? null
            : "the colour picker must show in the menu, with Back above it",
        async (on) =>
          (await on
            .getByRole("textbox", { name: "Hex colour" })
            .evaluate((field) => field === document.activeElement))
            ? null
            : "the hex field must take the keyboard when the picker shows",
        async (on) => {
          const hex = await on
            .getByRole("textbox", { name: "Hex colour" })
            .inputValue();

          return hex === "#ec4899"
            ? null
            : `the colour picker must start at the item's colour, not ${hex}`;
        },
        async (on) => {
          const sent = await calls(on);

          return sent.some((each) => each.call === "apply")
            ? "opening the colour picker must not change the item"
            : null;
        },
      ]),
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color",
    page: "shelf",
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      // From the hex field back to the saturation area: Tab moves inside the picker.
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const sent = await calls(page);
      const ops = sent.filter((each) => each.call === "apply");

      const color = z
        .object({ color: z.string().regex(/^#[\da-f]{6}$/u) })
        .safeParse(ops[0]?.arg);

      return ops.length === 1 && color.success && color.data.color !== "#ec4899"
        ? null
        : `Return in the colour picker must send one setColor with a new lowercase hex, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-return",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Escape");
    },
    check: async (page) => {
      const sent = await calls(page);

      const closed = !(await colorPage(page).isVisible());

      const onItem = await item(page, 10).evaluate((row) =>
        row.contains(document.activeElement)
      );

      return closed && onItem && !sent.some((each) => each.call === "apply")
        ? null
        : `Escape must close the colour picker unchanged and give the item focus back: closed ${closed}, focus on item ${onItem}, sent ${JSON.stringify(sent)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-escape",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#14B8A6");
      await clickAwayFromPicker(page);
    },
    check: async (page) => {
      const sent = await calls(page);
      const ops = sent.filter((each) => each.call === "apply");

      const open = await colorPage(page).isVisible();

      return !open &&
        isDeepStrictEqual(
          ops.map((each) => each.arg),
          [{ color: "#14b8a6", id: uuid(10), type: "setColor" }]
        )
        ? null
        : `a typed hex must be kept, in lowercase, once the picker is clicked away: open ${open}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-typed",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page, 12);
      await clickAwayFromPicker(page);
    },
    check: async (page) => {
      const ops = await appliedOps(page);
      const open = await colorPage(page).isVisible();

      return !open && ops.length === 0
        ? null
        : `a colour picker on an untagged item, closed untouched, must leave it untagged: open ${open}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-untouched",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      await page.keyboard.press("ArrowRight");
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#14b8");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const ops = await appliedOps(page);
      const open = await colorPage(page).isVisible();

      const invalid = await page
        .getByRole("textbox", { name: "Hex colour" })
        .getAttribute("aria-invalid");

      return open && invalid === "true" && ops.length === 0
        ? null
        : `Return on hex text that isn't a colour must keep the picker open and choose nothing: open ${open}, aria-invalid ${invalid}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-invalid-return",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      await page.keyboard.press("ArrowRight");
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#14b8");
      await clickAwayFromPicker(page);
    },
    check: async (page) => {
      const ops = await appliedOps(page);
      const open = await colorPage(page).isVisible();

      return !open && ops.length === 0
        ? null
        : `clicking away from hex text that isn't a colour must close the picker and keep the item's colour, not the last one shown: open ${open}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-invalid-away",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page, 12);
      await page.keyboard.press("ArrowRight");
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#14b8");
      await page.keyboard.press("Escape");
    },
    check: async (page) => {
      const ops = await appliedOps(page);
      const open = await colorPage(page).isVisible();

      return !open && ops.length === 0
        ? null
        : `Escape must close the picker unchanged while the hex text isn't a colour: open ${open}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-invalid-escape",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    // The row is scrolled to the list's middle first: where it sits by itself depends on how tall the rows above it are.
    act: async (page) => {
      await item(page, 12).evaluate((row) => {
        row.scrollIntoView({ block: "center" });
      });
      await openCustomColor(page, 12);
    },
    check: async (page) => {
      const size = page.viewportSize() ?? SIZES.shelf;
      const popover = await colorPage(page).boundingBox();
      const row = await item(page, 12).boundingBox();

      const parts = {
        "hex field": await page
          .getByRole("textbox", { name: "Hex colour" })
          .boundingBox(),
        "hue strip": await page.locator(".react-colorful__hue").boundingBox(),
        "saturation area": await page
          .locator(".react-colorful__saturation")
          .boundingBox(),
      };

      if (popover === null || row === null) {
        return "the colour picker and its item must show";
      }

      const rowMiddle = row.y + row.height / 2;

      if (rowMiddle < size.height / 3 || rowMiddle > (size.height * 2) / 3) {
        return `the item must sit mid-list for this scene to test anything, its middle is at ${rowMiddle} of ${size.height}`;
      }

      const window = { height: size.height, width: size.width, x: 0, y: 0 };

      const cut = Object.entries(parts).flatMap(([name, box]) =>
        box !== null &&
        box.height >= 8 &&
        within(box, popover) &&
        within(box, window)
          ? []
          : [name]
      );

      return cut.length === 0
        ? null
        : `on a small shelf the colour picker must show its ${cut.join(", ")} whole, popover ${JSON.stringify(popover)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    height: 360,
    name: "shelf-custom-color-small",
    page: "shelf",
    width: 340,
  },
  {
    act: async (page) => {
      await openItemMenu(page, 12);
    },
    check: async (page) => {
      const row = await swatchGridProblems(page, THREE_SAVED, [6, 6]);

      if (row !== null) {
        return row;
      }

      await page
        .getByRole("menuitem", { name: "Saved Colour #0D9488" })
        .click();

      const ops = await appliedOps(page);

      return isDeepStrictEqual(
        ops.map((each) => each.arg),
        [{ color: "#0d9488", id: uuid(12), type: "setColor" }]
      )
        ? null
        : `a saved colour must set the item's colour, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-saved-colors",
    page: "shelf",
    platforms: ["macos", "windows"],
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await openItemMenu(page, 12);
    },
    check: async (page) => await swatchGridProblems(page, THREE_SAVED, [6, 6]),
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-saved-colors-narrow",
    page: "shelf",
    storage: SAVED_COLORS,
    width: SHELF_MIN_WIDTH_DIP,
  },
  {
    act: async (page) => {
      await openItemMenu(page, 12);
    },
    check: async (page) => await swatchGridProblems(page, ["#0D9488"], [5, 5]),
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-saved-color-one",
    page: "shelf",
    storage: { [SAVED_COLORS_KEY]: JSON.stringify(["#0d9488"]) },
  },
  {
    act: async (page) => {
      await openItemMenu(page, 12);
    },
    check: async (page) => await swatchGridProblems(page, [], [9]),
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-saved-colors-none",
    page: "shelf",
  },
  {
    act: async (page) => {
      await openItemMenu(page, 10);
    },
    check: async (page) => {
      const rainbow = await page
        .getByRole("menuitem", { name: "Custom Colour…" })
        .locator("span")
        .evaluate((swatch) => getComputedStyle(swatch).backgroundImage);

      await page
        .getByRole("menuitem", { name: "Saved Colour #EC4899" })
        .click();

      const ops = await appliedOps(page);

      return (
        [
          rainbow.includes("conic-gradient")
            ? null
            : `with the item's colour saved, Custom Colour… must show its rainbow, not ${rainbow}`,
          ops.length === 0
            ? null
            : `the item's own saved colour must change nothing, sent ${JSON.stringify(ops)}`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-saved-color-current",
    page: "shelf",
    platforms: ["macos"],
    storage: { [SAVED_COLORS_KEY]: JSON.stringify(["#ec4899"]) },
  },
  {
    act: async (page) => {
      const mod = await commandKey(page);

      await openCustomColor(page);
      await page.keyboard.press(`${mod}+a`);
      await page.keyboard.type("#bada55");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Backspace");
      await page.keyboard.type("5");
    },
    check: async (page) => {
      const field = page.getByRole("textbox", { name: "Hex colour" });
      const value = await field.inputValue();

      const inField = await field.evaluate(
        (each) => each === document.activeElement
      );

      const open = await colorPage(page).isVisible();
      const before = await calls(page);

      await page.keyboard.press("Enter");

      const ops = await appliedOps(page);

      return (
        [
          value === "#bada55" && inField && open
            ? null
            : `typing in the hex field must stay in it: value ${value}, focused ${inField}, picker shown ${open}`,
          before.length === 0
            ? null
            : `keys typed in the picker must run no menu entry, sent ${JSON.stringify(before)}`,
          isDeepStrictEqual(
            ops.map((each) => each.arg),
            [{ color: "#bada55", id: uuid(10), type: "setColor" }]
          )
            ? null
            : `Return must set the typed colour, sent ${JSON.stringify(ops)}`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-keys",
    page: "shelf",
    // Ctrl+A on the Mac that renders the scenes moves the caret; it selects all only on Windows itself.
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#bada55");

      // ⌘A, ⌘C and ⌘Z as main answers them from the menu bar: commands to the shelf.
      await page.evaluate(`(() => {
        for (const kind of ["selectAll", "copy", "undo", "redo"]) {
          globalThis.__emit("command", { kind });
        }
      })()`);
    },
    check: async (page) => {
      const open = await colorPage(page).isVisible();

      const value = await page
        .getByRole("textbox", { name: "Hex colour" })
        .inputValue();

      const ops = await appliedOps(page);

      return open && value === "#bada55" && ops.length === 0
        ? null
        : `the menu bar's edits in the colour field must leave the picker open and the item alone: open ${open}, value ${value}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-edits",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#bada55");

      for (const key of ["Shift+Tab", "Shift+Tab", "Shift+Tab", "Tab", "Tab"]) {
        // oxlint-disable-next-line no-await-in-loop -- keys in order.
        await page.keyboard.press(key);
      }
    },
    check: async (page) => {
      const open = await colorPage(page).isVisible();
      const ops = await appliedOps(page);

      const inPage = await page.evaluate(
        "document.activeElement?.closest('[data-color-page]') !== null"
      );

      return open && inPage === true && ops.length === 0
        ? null
        : `Tab and Shift+Tab must go round the picker's controls and choose nothing: open ${open}, focus in picker ${String(inPage)}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-tab",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await moreOn(page, 10).click();
      await page.getByRole("menuitem", { name: "Custom Colour…" }).click();
      await colorPage(page).waitFor();
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#bada55");
      await moreOn(page, 10).click();
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const open = await colorPage(page).isVisible();
      const ops = await appliedOps(page);

      return !open &&
        isDeepStrictEqual(
          ops.map((each) => each.arg),
          [{ color: "#bada55", id: uuid(10), type: "setColor" }]
        )
        ? null
        : `clicking ⋯ again must close the picker and keep its colour once: open ${open}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-opener",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await moreOn(page, 10).click();
      await page.getByRole("menuitem", { name: "Custom Colour…" }).click();
      await colorPage(page).waitFor();
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#bada55");

      const more = await moreOn(page, 10).boundingBox();

      const field = await page
        .getByRole("textbox", { name: "Hex colour" })
        .boundingBox();

      if (more === null || field === null) {
        throw new Error("no ⋯ or hex field to press between");
      }

      // Pressed on ⋯, let go over the picker: no click.
      await page.mouse.move(more.x + more.width / 2, more.y + more.height / 2);
      await page.mouse.down();
      await page.mouse.move(field.x + 10, field.y + field.height / 2, {
        steps: 4,
      });
      await page.mouse.up();
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const open = await colorPage(page).isVisible();
      const sent = await appliedOps(page);

      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);

      const afterEscape = await appliedOps(page);

      return open && sent.length === 0 && afterEscape.length === 0
        ? null
        : `a press on ⋯ dragged off it must neither close the picker nor keep its colour, and Escape must then cancel: open ${open}, sent ${JSON.stringify(sent)}, after Escape ${JSON.stringify(afterEscape)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-opener-dragged",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await moreOn(page, 10).click();
      await page.getByRole("menuitem", { name: "Custom Colour…" }).click();
      await colorPage(page).waitFor();
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#bada55");

      const more = await moreOn(page, 10).boundingBox();

      const field = await page
        .getByRole("textbox", { name: "Hex colour" })
        .boundingBox();

      if (more === null || field === null) {
        throw new Error("no ⋯ or hex field to press between");
      }

      await page.mouse.move(more.x + more.width / 2, more.y + more.height / 2);
      await page.mouse.down();
      await page.mouse.move(field.x + 10, field.y + field.height / 2, {
        steps: 4,
      });
      await page.mouse.up();
      // The picker given up on: Back, then ⋯ to close the menu.
      await page.getByRole("menuitem", { name: "Back" }).click();
      await moreOn(page, 10).click();
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const open = await page
        .getByRole("menuitem", { name: "Custom Colour…" })
        .isVisible();

      const ops = await appliedOps(page);

      return !open && ops.length === 0
        ? null
        : `after a press dragged off ⋯ and Back, a click on ⋯ must close the menu and keep nothing: open ${open}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-opener-abandoned",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#bada55");

      for (const key of ["Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
        // oxlint-disable-next-line no-await-in-loop -- keys in order.
        await page.keyboard.press(key);
      }
    },
    check: async (page) => {
      const onBack = await page.evaluate(
        "document.activeElement?.hasAttribute('data-back') === true"
      );

      await page.keyboard.press("Enter");
      await page.waitForTimeout(200);

      const picker = await colorPage(page).isVisible();

      const swatches = await page
        .getByRole("menuitem", { name: "Custom Colour…" })
        .isVisible();

      const ops = await appliedOps(page);

      return onBack === true && !picker && swatches && ops.length === 0
        ? null
        : `Shift+Tab from the sliders must reach Back, and Return on it must show the swatches again and choose nothing: on Back ${String(onBack)}, picker ${picker}, swatches ${swatches}, sent ${JSON.stringify(ops)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-back-key",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page);

      const field = page.getByRole("textbox", { name: "Hex colour" });

      await field.fill("#0d9488");
      await field.fill("#0d94");
      await page.getByRole("button", { name: "Saved Colour #0D9488" }).click();
    },
    check: async (page) => {
      const field = page.getByRole("textbox", { name: "Hex colour" });
      const value = await field.inputValue();
      const invalid = await field.getAttribute("aria-invalid");

      return value === "#0d9488" && invalid === "false"
        ? null
        : `a saved colour must put its whole hex back in the field, even over the same colour half deleted: value ${value}, aria-invalid ${invalid}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-saved-text",
    page: "shelf",
    platforms: ["macos"],
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await openCustomColor(page);
      await page.keyboard.press("Tab");
    },
    check: async (page) => {
      const onSwatch = await page.evaluate(
        "document.activeElement?.getAttribute('aria-label')"
      );

      const swatchTold = await menuSignal(page);

      await page.keyboard.press("Shift+Tab");

      const fieldTold = await menuSignal(page);

      return (
        [
          onSwatch === "Saved Colour #7C3AED"
            ? null
            : `Tab from the hex field must reach the first saved colour, reached ${String(onSwatch)}`,
          // Held back, ⌘A on a swatch never reaches the shelf as Select All.
          swatchTold === true && fieldTold === false
            ? null
            : `main must hold back its keys on a swatch and give them to the hex field, told ${String(swatchTold)} on the swatch and ${String(fieldTold)} in the field`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-custom-color-swatch-keys",
    page: "shelf",
    platforms: ["macos"],
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await openCustomColor(page, 12);
      await page.getByRole("textbox", { name: "Hex colour" }).fill("#ea580c");
      await page.getByRole("button", { name: "Save Colour" }).click();
    },
    check: async (page) => {
      const stored = await storedColors(page);

      const toggle = await page
        .getByRole("button", { name: "Remove from Saved" })
        .isVisible();

      await page.keyboard.press("Enter");

      const ops = await appliedOps(page);

      await openItemMenu(page, 10);

      const saved = await page
        .getByRole("menuitem", { name: /^Saved Colour /u })
        .evaluateAll((items) => items.map((each) => each.ariaLabel));

      return (
        [
          isDeepStrictEqual(stored, ["#ea580c"]) && toggle
            ? null
            : `Save Colour must save the colour and turn into Remove from Saved, stored ${JSON.stringify(stored)}`,
          isDeepStrictEqual(
            ops.map((each) => each.arg),
            [{ color: "#ea580c", id: uuid(12), type: "setColor" }]
          )
            ? null
            : `Return after saving must still set the colour, sent ${JSON.stringify(ops)}`,
          isDeepStrictEqual(saved, ["Saved Colour #EA580C"])
            ? null
            : `the next menu must show the saved colour, showed ${JSON.stringify(saved)}`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-save-color",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    act: async (page) => {
      await openCustomColor(page, 12);
      await page.getByRole("button", { name: "Save Colour" }).hover();
      await page.getByRole("tooltip").waitFor();
    },
    check: async (page) => {
      const tip = await page.getByRole("tooltip").textContent();
      const open = await colorPage(page).isVisible();

      return tip?.includes("Save Colour") === true && open
        ? null
        : `pointing at the bookmark in the menu must say what it does and leave the picker open, it said ${JSON.stringify(tip)}, open ${open}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    keepPointer: true,
    name: "shelf-save-color-tooltip",
    page: "shelf",
  },
  {
    act: async (page) => {
      await openItemMenu(page, 12);
      // The drawing window saves a colour: this window hears of it through storage.
      await page.evaluate((key) => {
        const value = JSON.stringify(["#0d9488"]);

        localStorage.setItem(key, value);
        window.dispatchEvent(
          new StorageEvent("storage", { key, newValue: value })
        );
      }, SAVED_COLORS_KEY);
    },
    check: async (page) => {
      const saved = await page
        .getByRole("menuitem", { name: /^Saved Colour /u })
        .evaluateAll((items) => items.map((each) => each.ariaLabel));

      return isDeepStrictEqual(saved, ["Saved Colour #0D9488"])
        ? null
        : `a colour saved in another window must show in the open menu, showed ${JSON.stringify(saved)}`;
    },
    data: { view: shelfView(CUSTOM_COLOR_DOC) },
    name: "shelf-saved-colors-other-window",
    page: "shelf",
    platforms: ["macos"],
  },
  {
    // The Done row expanded first, so items checked off from a menu stay shown.
    act: async (page) => {
      await showDone(page);
      await openAThenMenuOnB(page);
    },
    check: menuOwnershipCheck,
    data: { echo: "later", view: shelfView(MENU_DOC) },
    name: "shelf-row-menu-keys",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // ↓ to Check Off: the highlighted entry, which Space or Return would choose; no entry shows Space.
    act: async (page) => {
      await openAThenMenuOnB(page);
      await walkTo(page, "Check Off");
    },
    check: async (page) => {
      await page.keyboard.press("Escape");
      await menuClosed(page);

      return (
        (await swallowedKeysCheck(page)) ??
        (await otherMenusCheck(page)) ??
        (await blurClosesMenuCheck(page))
      );
    },
    data: { echo: "later", view: shelfView(MENU_DOC) },
    name: "shelf-menu-held-keys",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      const mod = await commandKey(page);

      await openAThenMenuOnB(page);
      await page.keyboard.press(`${mod}+c`);
      await page.getByText(NOT_COPIED).waitFor();
    },
    check: copyRefusedCheck,
    data: {
      copyFails: NOT_COPIED,
      echo: "later",
      view: {
        ...shelfView(MENU_DOC),
        status: { ...STATUS, saveError: SAVE_FAILED },
      },
    },
    name: "shelf-copy-save-failed",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // A copy a newer one took the place of: B's row shows no Copied mark, and the shelf no notice.
    act: async (page) => {
      const mod = await commandKey(page);

      await openAThenMenuOnB(page);
      await page.keyboard.press(`${mod}+c`);
      await menuClosed(page);
    },
    check: copySupersededCheck,
    data: {
      copySuperseded: true,
      echo: "later",
      view: shelfView(MENU_DOC),
    },
    name: "shelf-copy-superseded",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: keepDraftsAct,
    check: keepDraftsCheck,
    data: {
      echo: "later",
      view: {
        ...shelfView(MENU_DOC),
        status: { ...STATUS, saveError: SAVE_FAILED },
      },
    },
    name: "shelf-draft-kept",
    page: "shelf",
  },
  {
    act: quitHeldAct,
    check: quitHeldCheck,
    data: {
      view: {
        ...shelfView(MENU_DOC),
        status: { ...STATUS, saveError: SAVE_FAILED },
      },
    },
    name: "shelf-quit-held",
    page: "shelf",
    width: NARROWEST,
  },
  {
    check: notSavedCheck,
    data: { echo: "later", savedDoc: MENU_DOC, view: NOT_SAVED_VIEW },
    layoutCheck: true,
    name: "shelf-not-saved",
    page: "shelf",
  },
  {
    check: notSavedOneLine,
    data: { echo: "later", savedDoc: MENU_DOC, view: NOT_SAVED_VIEW },
    layoutCheck: true,
    name: "shelf-not-saved-narrow",
    page: "shelf",
    width: NARROWEST,
  },
  {
    act: async (page) => {
      await details(page, ROW_C);
    },
    check: detailsDiscardCheck,
    data: { savedDoc: MENU_DOC, view: DETAILS_DISCARD_VIEW },
    layoutCheck: true,
    name: "shelf-details-discard",
    page: "shelf",
  },
  {
    // One click on Discard changes while A's text is open: the words sent and the ones still waiting both go (red-team round 7).
    act: async (page) => {
      await editOnRow(page, ENTRY_A);

      const field = item(page, ENTRY_A).getByRole("textbox", {
        name: "Edit item",
      });

      await field.fill("A changed once more");
      await page.waitForTimeout(350);
      await field.pressSequentially(" and more");
      await page.evaluate("globalThis.__mark = globalThis.__calls.length");
      await item(page, ENTRY_A)
        .getByRole("button", { name: /^Discard changes:/u })
        .click();
      await page.waitForTimeout(400);
    },
    check: async (page) => {
      const from = Number(await page.evaluate("globalThis.__mark"));
      const sent = await calls(page, from);
      const row = (await item(page, ENTRY_A).textContent()) ?? "";

      const editors = await item(page, ENTRY_A)
        .getByRole("textbox", { name: "Edit item" })
        .count();

      const expected = [{ arg: uuid(ENTRY_A), call: "discardChanges" }];

      if (!isDeepStrictEqual(sent, expected)) {
        return `one click on Discard changes sent ${JSON.stringify(sent)}, not ${JSON.stringify(expected)}`;
      }

      return editors === 0 &&
        row.includes("Book the movers for Monday") &&
        !row.includes("changed once more")
        ? null
        : `after Discard changes the row shows ${JSON.stringify(row)} with ${editors} editor open`;
    },
    data: { savedDoc: MENU_DOC, view: NOT_SAVED_VIEW },
    name: "shelf-discard-while-editing",
    page: "shelf",
  },
  {
    act: async (page) => {
      const mod = await commandKey(page);

      await openAThenMenuOnB(page);
      await page.keyboard.press(`${mod}+c`);
      await page
        .locator("[data-sonner-toast]")
        .getByRole("button", { name: "Retry" })
        .waitFor();
    },
    check: copyRetryCheck,
    data: {
      copyFails: NOT_COPIED,
      echo: "later",
      retryWorks: true,
      view: {
        ...shelfView(MENU_DOC),
        status: { ...STATUS, saveError: SAVE_FAILED },
      },
    },
    name: "shelf-copy-refused-retry",
    page: "shelf",
  },
  {
    act: typeInEntryA,
    check: liveEditCheck,
    data: { echo: "later", view: shelfView(MENU_DOC) },
    name: "shelf-inline-live-edit",
    page: "shelf",
  },
  {
    act: escapeWhileTyping(930, "row"),
    check: escapeKeepsCheck,
    data: { view: ESCAPE_VIEW },
    name: "shelf-escape-wordless-row",
    page: "shelf",
  },
  {
    act: escapeWhileTyping(930, "details"),
    check: escapeKeepsCheck,
    data: { view: ESCAPE_VIEW },
    name: "shelf-escape-wordless-details",
    page: "shelf",
  },
  {
    act: escapeUntyped,
    check: escapeUntypedCheck,
    data: { view: ESCAPE_VIEW },
    name: "shelf-escape-wordless-untyped",
    page: "shelf",
  },
  {
    act: escapeWhileTyping(WORDED_FILE, "row"),
    check: escapeRevertsCheck,
    data: { view: ESCAPE_VIEW },
    name: "shelf-escape-words-row",
    page: "shelf",
  },
  {
    act: escapeWhileTyping(WORDED_FILE, "details"),
    check: escapeRevertsCheck,
    data: { view: ESCAPE_VIEW },
    name: "shelf-escape-words-details",
    page: "shelf",
  },
  {
    act: typeInEntryA,
    check: pendingEditCheck,
    data: { echo: "later", view: shelfView(MENU_DOC) },
    name: "shelf-copy-pending-edit",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // The ⋯ at the top: New Section, Settings and Help, which opens the docs; a window link and Keyboard Shortcuts have their own ways in.
    act: async (page) => {
      await page
        .locator("header")
        .getByRole("button", { name: "More" })
        .click();
      await page.getByRole("menu").waitFor();
    },
    check: async (page) => {
      const entries = await page.getByRole("menuitem").allTextContents();

      const gone = entries.filter((entry) =>
        /^(?:New Window Link|Keyboard Shortcuts)/u.test(entry)
      );

      if (gone.length > 0) {
        return `the ⋯ menu still lists ${gone.join(", ")}`;
      }

      await page.getByRole("menuitem", { name: /^Help/u }).click();
      await page.waitForTimeout(150);

      const sent = await calls(page);

      return sent.some((call) => call.call === "openHelp")
        ? null
        : "Help in the ⋯ menu didn't open the docs";
    },
    data: { view: shelfView() },
    name: "shelf-menu-help",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // With the ⋯ or a right-click on empty space open, ⇧⌘L and ⌘/ still start a window link and show Keyboard Shortcuts: the menu closes and the key runs, though no entry shows it.
    act: async (page) => {
      await page
        .locator("header")
        .getByRole("button", { name: "More" })
        .click();
      await page.getByRole("menu").waitFor();
    },
    check: async (page) => {
      await page.keyboard.press("Escape");
      await menuClosed(page);

      return (
        (await shelfMenuChordsCheck(page, "the ⋯ at the top", async () => {
          await page
            .locator("header")
            .getByRole("button", { name: "More" })
            .click();
        })) ??
        (await shelfMenuChordsCheck(
          page,
          "the menu on empty space",
          async () => {
            const list = await boxOf(page.locator(".shelf-list").first());

            const last = await boxOf(
              page.locator(".shelf-list > section").last()
            );

            await page.mouse.click(
              list.left + 60,
              Math.min(last.bottom + 24, list.bottom - 8),
              { button: "right" }
            );
          }
        ))
      );
    },
    data: { view: shelfView(SHORT_DOC) },
    name: "shelf-menu-chords",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // ⌘K: the shelf's actions with the user's keys, then its items.
    act: async (page) => {
      await openPalette(page);
    },
    check: paletteOpenCheck,
    data: {
      shortcuts: { keys: { newNote: "Alt+CommandOrControl+J" } },
      view: shelfView(),
    },
    name: "shelf-palette",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // With an item selected, its actions come first, as its menu offers them.
    act: async (page) => {
      await select(page, ROW_B);
      await openPalette(page);
    },
    check: async (page) => {
      const palette = page.getByRole("dialog", { name: "Command Palette" });

      return (await palette
        .getByRole("option", { name: /^Copy with Link/u })
        .count()) === 1
        ? null
        : "an item from a page has no Copy with Link";
    },
    data: { view: shelfView() },
    name: "shelf-palette-selected",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await openPalette(page);
      await page.keyboard.type("zzqx");
    },
    data: { view: shelfView() },
    name: "shelf-palette-empty",
    page: "shelf",
  },
  {
    // Items from every section, found by the shelf's own search, each with its section.
    act: async (page) => {
      await openPalette(page);
      await page.keyboard.type("marco");
    },
    check: async (page) =>
      (await page
        .getByRole("dialog", { name: "Command Palette" })
        .getByRole("option", { name: /Inbox$/u })
        .count()) === 1
        ? null
        : "Call Marco, in Inbox, isn't found",
    data: { view: shelfView() },
    name: "shelf-palette-items",
    page: "shelf",
  },
  {
    check: paletteKeysCheck,
    data: { view: shelfView() },
    name: "shelf-palette-keys",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Main brings an item forward, as after a capture: the palette closes so it doesn't cover it.
    check: async (page) => {
      await openPalette(page);
      await page.evaluate(
        `globalThis.__emit("view", ${JSON.stringify({ ...shelfView(), focus: { id: uuid(ENTRY_A), seq: 1 } })})`
      );
      await paletteClosed(page);

      return (await selectedRow(page)) === uuid(ENTRY_A)
        ? null
        : "the item main brought forward isn't selected";
    },
    data: { view: shelfView() },
    name: "shelf-palette-main-focus",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Take Screenshot from the palette, opened while a note is being written, goes into that note as ⇧⌘P does.
    check: async (page) => {
      const note = page.getByRole("textbox", { name: /^New note in/u });

      await note.click();
      await page.keyboard.type("Call the caretaker");
      await openPalette(page);
      await page.keyboard.type("screenshot");
      await page.keyboard.press("Enter");
      await paletteClosed(page);

      return (await page.getByRole("img", { name: /^Picture 1/u }).count()) > 0
        ? null
        : "Take Screenshot from the palette didn't go into the note being written";
    },
    data: {
      screenshot: { attachment: WAITING_SHOT, ok: true },
      view: shelfView(),
    },
    name: "shelf-palette-note-screenshot",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // The window losing focus closes the palette, as it closes a menu: to a file dialog, the drawing window or another app.
    check: async (page) => {
      await openPalette(page);
      await page.evaluate("window.dispatchEvent(new Event('blur'))");
      await paletteClosed(page);

      return null;
    },
    data: { view: shelfView() },
    name: "shelf-palette-blur",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: paletteFromMenuCheck,
    data: { view: shelfView() },
    name: "shelf-palette-from-menu",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: paletteFromMenuSelectedCheck,
    data: { view: shelfView() },
    name: "shelf-palette-from-menu-selected",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: paletteFromMenuPickedCheck,
    data: { view: shelfView() },
    name: "shelf-palette-from-menu-picked",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: menuKeepsSelectionCheck,
    data: { view: shelfView(SHORT_DOC) },
    name: "shelf-menu-keeps-selection",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: menuKeepsPicksCheck,
    data: { view: shelfView(SHORT_DOC) },
    name: "shelf-menu-keeps-picks",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Check Off from the palette is a check-off as Space makes it: the item folds away with its notice, the next item opens with the keyboard, and Undo puts it back.
    act: async (page) => {
      await select(page, 12);
      await openPalette(page);
      await page.keyboard.type("check off");
      await page.keyboard.press("Enter");
      await paletteClosed(page);
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .waitFor();
      await doneRow(page, 2).waitFor();
    },
    check: async (page) => {
      const opened = await item(page, 13).getAttribute("aria-current");
      const keyboard = await keyboardPlace(page);

      if (opened !== "true" || keyboard.row !== uuid(13)) {
        return `after Check Off from the palette the next item is ${opened === "true" ? "open" : "not open"} and the keyboard is on ${placeText(keyboard)}`;
      }

      await page.getByRole("button", { name: "Undo" }).click();
      await item(page, 12).waitFor();

      const office = await shownIds(page, "Office move");
      const ops = await applied(page);

      return isDeepStrictEqual(
        office,
        [10, 11, 12, 13, 14].map((n) => uuid(n))
      ) &&
        (await doneRow(page, 1).count()) === 1 &&
        isDeepStrictEqual(ops, [
          { id: uuid(12), type: "toggleDone" },
          { id: uuid(12), type: "toggleDone" },
        ])
        ? null
        : `the check-off notice's Undo left Office move showing ${JSON.stringify(office)} after sending ${JSON.stringify(ops)}; the movers item should be back third, above Done (1)`;
    },
    data: { view: shelfView() },
    name: "shelf-palette-check-off",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Every item shown picked, then the Done row folded: the palette's picked-items actions name and act on the picks still shown.
    act: async (page) => {
      await doneRow(page, 1).click();
      await select(page, 10);
      await page.evaluate(
        `globalThis.__emit("command", { kind: "selectAll" })`
      );
      await page.waitForTimeout(150);
      await doneRow(page, 1).focus();
      await page.keyboard.press("Enter");
      await item(page, 15).waitFor({ state: "detached" });
      await openPalette(page);
    },
    check: async (page) => {
      const palette = paletteDialog(page);

      if (
        (await palette.getByText("6 Picked Items", { exact: true }).count()) !==
        1
      ) {
        return "after the Done row folded, the palette doesn't offer the 6 picks still shown";
      }

      await palette.getByRole("option", { name: /^Archive 6 Items/u }).click();
      await paletteClosed(page);

      const ops = await applied(page);

      return isDeepStrictEqual(ops, [
        {
          ids: [10, 11, 12, 13, 14, 16].map((n) => uuid(n)),
          type: "archive",
        },
      ])
        ? null
        : `Archive from the palette after the Done row folded sent ${JSON.stringify(ops)}; it should leave the folded checked item alone`;
    },
    data: { view: shelfView() },
    name: "shelf-palette-done-picks",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Check Off from the palette in details is More › Check Off there: details stay on the item, and ⌘Z takes back the check-off, then the step removed before it.
    act: async (page) => {
      await details(page, 14);
      await page.getByRole("button", { name: "Remove step 2" }).click();
      await openPalette(page);
      await page.keyboard.type("check off");
      await page.keyboard.press("Enter");
      await paletteClosed(page);
      await page
        .locator("[data-sonner-toast]", { hasText: "Checked off" })
        .waitFor();
      await page.waitForTimeout(150);
    },
    check: async (page) =>
      (await page.locator(`[data-details-view="${uuid(14)}"]`).count()) === 1
        ? await undoneInOrder(page, async () => {
            await page.evaluate(
              `globalThis.__emit("command", { kind: "undo" })`
            );
          })
        : "Check Off from the palette in details left the item's details",
    data: { view: shelfView() },
    name: "shelf-palette-details-check-off",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // A checked item chosen in the palette opens under its Done row, which expands, with the keyboard on it.
    act: async (page) => {
      await openPalette(page);
      await page.keyboard.type("early keys");
      await paletteDialog(page)
        .getByRole("option", { name: /early keys/u })
        .waitFor();
      await page.keyboard.press("Enter");
      await paletteClosed(page);
    },
    check: async (page) => {
      const open = await item(page, 15).getAttribute("aria-current");
      const keyboard = await keyboardPlace(page);
      const expanded = await doneRow(page, 1).getAttribute("aria-expanded");

      return open === "true" && keyboard.row === uuid(15) && expanded === "true"
        ? null
        : `the checked item chosen in the palette is ${open === "true" ? "open" : "not shown open"}, the keyboard on ${placeText(keyboard)}, its Done row ${expanded === "true" ? "expanded" : "folded"}`;
    },
    data: { view: shelfView() },
    name: "shelf-palette-done-item",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: paletteExactArchiveCheck,
    data: { view: shelfView() },
    name: "shelf-palette-exact-archive",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  ...(
    [
      [
        "right-click",
        async (page) => {
          await item(page, ROW_B)
            .locator("button:not([role=checkbox])")
            .first()
            .click({ button: "right" });
          await page.getByRole("menu").waitFor();
        },
      ],
      [
        "more",
        async (page) => {
          await moreOn(page, ROW_B).click();
          await page.getByRole("menu").waitFor();
        },
      ],
    ] as const satisfies readonly (readonly [
      string,
      (page: Page) => Promise<void>,
    ])[]
  ).map(([name, open]): Scene => ({
    check: paletteFromItemMenuCheck(open),
    data: { view: shelfView() },
    name: `shelf-palette-from-item-menu-${name}`,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  ...(
    [
      ["link-window", "link window", () => null],
      [
        "description",
        "add description",
        (page) =>
          page.getByRole("textbox", { exact: true, name: "Description" }),
      ],
      [
        "steps",
        "add next steps",
        (page) => page.getByRole("textbox", { name: "Step 1" }),
      ],
      ["due", "set due", (page) => page.getByRole("heading", { name: "Due" })],
    ] as const satisfies readonly (readonly [
      string,
      string,
      (page: Page) => Locator | null,
    ])[]
  ).map(([name, label, field]): Scene => ({
    check: palettePickedOneCheck(label, field),
    data: { view: shelfView() },
    name: `shelf-palette-picked-one-${name}`,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  ...(
    [
      ["shelf-palette-edit-escape", paletteEditEscapeCheck],
      ["shelf-palette-edit-while-editing", paletteEditWhileEditingCheck],
    ] as const
  ).map(([name, check]): Scene => ({
    check,
    data: { view: shelfView() },
    name,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  {
    check: paletteFadeCommandCheck,
    data: {
      screenshot: { attachment: WAITING_SHOT, ok: true },
      view: shelfView(),
    },
    name: "shelf-palette-fade-command",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: paletteOverDialogCheck,
    data: { view: shelfView() },
    name: "shelf-palette-over-dialog",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: paletteDraftFieldsCheck,
    data: { view: shelfView() },
    name: "shelf-palette-draft-fields",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: paletteDraftBeforePickedCheck,
    data: { view: shelfView() },
    name: "shelf-palette-draft-before-picked",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  ...(
    [
      ["shelf-palette-fade-field", paletteFadeFieldCheck],
      ["shelf-palette-from-details", paletteFromDetailsCheck],
      ["shelf-palette-edited-out-of-search", paletteEditedOutOfSearchCheck],
      ["shelf-palette-quit-closes", paletteQuitClosesCheck],
    ] as const
  ).map(([name, check]): Scene => ({
    check,
    data: { view: shelfView() },
    name,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  ...(
    [
      [
        "shelf-palette-toggle-twice-after-choice",
        paletteToggleTwiceAfterChoiceCheck,
      ],
      ["shelf-palette-open-close-batched", paletteOpenCloseBatchedCheck],
      ["shelf-palette-choice-at-once", paletteChoiceAtOnceCheck],
      ["shelf-palette-command-then-reopen", paletteCommandThenReopenCheck],
      [
        "shelf-palette-chosen-deleted-field",
        paletteChosenDeletedCheck(
          "{ kind: 'field', field: 'description' }",
          async (page) => {
            const opened = await detailsId(page);

            return opened === null
              ? null
              : `Add Description after the chosen item was deleted opened details on ${opened}`;
          }
        ),
      ],
      [
        "shelf-palette-chosen-deleted-link",
        paletteChosenDeletedCheck(
          "{ kind: 'item', action: 'linkWindow' }",
          async (page, from) => {
            const sent = await calls(page, from);
            const linked = sent.filter((call) => call.call === "linkWindows");

            return linked.length === 0
              ? null
              : `Link Window after the chosen item was deleted asked main for ${JSON.stringify(linked)}`;
          }
        ),
      ],
      ["shelf-palette-details-undo", paletteDetailsUndoCheck],
    ] as const
  ).map(([name, check]): Scene => ({
    check,
    data: { view: shelfView() },
    name,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  ...(
    [
      ["shelf-palette-emptied-code-row", editSnippet, false],
      ["shelf-palette-emptied-code-details", editSnippetInDetails, false],
      ["shelf-palette-emptied-code-row-held", editSnippet, true],
    ] as const
  ).map(([name, edit, held]): Scene => ({
    check: paletteEmptiedCheck({
      edit,
      held,
      n: 760,
      original: CODE_SNIPPET,
      search: "PlaceSource",
    }),
    data: held
      ? { echo: "held", view: codeView(snippetMac) }
      : { view: codeView(snippetMac) },
    name,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  ...[false, true].map((held): Scene => ({
    check: paletteEmptiedCheck({
      edit: async (page) => {
        await editRow(page, ENTRY_A);
      },
      held,
      n: ENTRY_A,
      original: "Book the movers for Monday",
      search: "movers",
    }),
    data: held ? { echo: "held", view: shelfView() } : { view: shelfView() },
    name: `shelf-palette-emptied-note${held ? "-held" : ""}`,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  {
    check: paletteDetailsScrolledCheck,
    data: { view: shelfView() },
    height: 400,
    name: "shelf-palette-details-scrolled",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  ...(
    [
      ["shelf-palette-edited-unechoed", paletteEditedUnechoedCheck],
      ["shelf-palette-edited-twice", paletteEditedTwiceCheck],
    ] as const
  ).map(([name, check]): Scene => ({
    check,
    data: { echo: "held", view: shelfView() },
    name,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  ...(
    [
      ["shelf-palette-details-out-of-search", paletteDetailsOutOfSearchCheck],
      ["shelf-palette-jump-then-edit", paletteJumpThenEditCheck],
      ["shelf-palette-shortcuts-escape", paletteShortcutsEscapeCheck],
    ] as const
  ).map(([name, check]): Scene => ({
    check,
    data: { view: shelfView() },
    name,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  ...(
    [
      ["shelf-palette-jump-then-other-window", false],
      ["shelf-palette-edit-unchanged-then-other-window", true],
    ] as const
  ).map(([name, editing]): Scene => ({
    check: paletteJumpThenOtherWindowCheck(editing),
    data: { view: hereView(true) },
    name,
    page: "shelf",
    platforms: ["macos", "windows"],
  })),
  {
    check: paletteReopenDismissedCheck(async (page) => {
      await page.evaluate("window.dispatchEvent(new Event('blur'))");
    }),
    data: { view: shelfView() },
    name: "shelf-palette-reopen-blur",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    check: paletteReopenDismissedCheck(async (page) => {
      await page.evaluate(
        `globalThis.__emit("view", ${JSON.stringify({ ...shelfView(), focus: { id: uuid(ENTRY_A), seq: 1 } })})`
      );
    }),
    data: { view: shelfView() },
    name: "shelf-palette-reopen-main-focus",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await page.getByRole("button", { exact: true, name: "Add" }).click();
      await page.getByRole("menuitem", { name: /^New Window Link/u }).waitFor();
    },
    data: { view: shelfView() },
    name: "shelf-add-menu",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page.getByRole("button", { exact: true, name: "Add" }).click();
      await page.getByRole("menuitem", { name: /^Take Screenshot/u }).click();
      await page.getByRole("img", { name: /^Picture 1/u }).waitFor();
      await page.getByRole("button", { exact: true, name: "Add" }).waitFor();
      await page.waitForTimeout(300);
      await typeFirstStep(page, /^New note/u);
    },
    check: firstStepCheck,
    // Take Screenshot answers with the picture, which waits beside the note.
    data: {
      screenshot: { attachment: WAITING_SHOT, ok: true },
      view: shelfView(),
    },
    name: "shelf-composer-picture-steps",
    page: "shelf",
  },
  {
    data: { view: captureView() },
    name: "capture-empty",
    page: "capture",
  },
  {
    data: {
      view: captureView({
        attachments: [WAITING_SHOT, { ...WAITING_SHOT, id: "shot-2" }],
        details: { description: "Spacing between the fields is off" },
        text: "Login screen",
      }),
    },
    name: "capture-pictures",
    page: "capture",
  },
  {
    act: async (page) => {
      await typeFirstStep(page, "Quick capture note");
    },
    check: firstStepCheck,
    data: {
      view: captureView({
        attachments: [WAITING_SHOT],
        details: null,
        text: "",
      }),
    },
    name: "capture-picture-steps",
    page: "capture",
  },
  {
    act: async (page) => {
      // A Double Shift that couldn't read the clipboard, with Quick Capture open on a draft: main says why in the page it shows.
      await page.keyboard.type("Ask Anna about the invoice");
      await page.evaluate(
        `globalThis.__emit("command", ${JSON.stringify({ kind: "say", line: CLIPBOARD_BUSY })})`
      );
    },
    check: async (page) => {
      const said = await page
        .getByRole("alert")
        .textContent({ timeout: 2000 })
        .catch(() => null);

      const draft = await page
        .getByRole("textbox", { name: "Quick capture note" })
        .textContent();

      return said === CLIPBOARD_BUSY &&
        draft?.trim() === "Ask Anna about the invoice"
        ? null
        : `an open Quick Capture must say “${CLIPBOARD_BUSY}” in its own line and keep its draft (said ${JSON.stringify(said)}, draft ${JSON.stringify(draft)})`;
    },
    data: { view: captureView() },
    name: "capture-says-while-open",
    page: "capture",
  },
  {
    act: async (page) => {
      // A busy Double Shift said why in the open Quick Capture; the retry worked, so main takes that line back. Another line stays.
      await page.keyboard.type("Ask Anna about the invoice");
      await page.evaluate(
        `globalThis.__emit("command", ${JSON.stringify({ kind: "say", line: CLIPBOARD_BUSY })})`
      );
      await page.getByRole("alert").waitFor();
      await page.evaluate(
        `globalThis.__emit("command", ${JSON.stringify({ kind: "unsay", line: CLIPBOARD_BUSY })})`
      );
    },
    check: async (page) => {
      const cleared = await page
        .getByRole("alert")
        .waitFor({ state: "detached", timeout: 2000 })
        .then(() => true)
        .catch(() => false);

      const draft = await page
        .getByRole("textbox", { name: "Quick capture note" })
        .textContent();

      await page.evaluate(
        `globalThis.__emit("command", ${JSON.stringify({ kind: "say", line: "Something else went wrong." })})`
      );
      await page.evaluate(
        `globalThis.__emit("command", ${JSON.stringify({ kind: "unsay", line: CLIPBOARD_BUSY })})`
      );

      const other = await page
        .getByRole("alert")
        .textContent({ timeout: 2000 })
        .catch(() => null);

      return cleared &&
        draft?.trim() === "Ask Anna about the invoice" &&
        other === "Something else went wrong."
        ? null
        : `a retry that worked must take back only its own line and keep the draft (cleared ${cleared}, draft ${JSON.stringify(draft)}, other line ${JSON.stringify(other)})`;
    },
    data: { view: captureView() },
    name: "capture-unsays-after-retry",
    page: "capture",
  },
  {
    act: async (page) => {
      // "#" then a few letters: ↩ picks the section for this note, and the next ↩ saves.
      await page.keyboard.type("Call Rieder #Lat");
      await page.getByRole("button", { name: /^Later/u }).waitFor();
      await page.keyboard.press("Enter");
      await page
        .getByRole("button", { name: "Section for this note: Later" })
        .waitFor();
    },
    check: async (page) => {
      const text = await page
        .getByRole("textbox", { name: "Quick capture note" })
        .textContent();

      await page.keyboard.press("Enter");

      const sent = await submitted(page);

      return text.trim() === "Call Rieder" &&
        isDeepStrictEqual(sent?.section, { sectionId: LATER })
        ? null
        : `the # pick must leave “Call Rieder” and save it to Later only (${text}, ${JSON.stringify(sent)})`;
    },
    data: { view: captureView() },
    name: "capture-hash-section",
    page: "capture",
  },
  {
    check: async (page) => {
      // A "#" that matches no section closes at the space and stays in the words.
      await page.keyboard.type("#123 fails on Safari");

      const listOpen = await page
        .getByRole("button", { name: /^Create section/u })
        .isVisible();

      await page.keyboard.press("Enter");

      const arg = await submitted(page);

      return !listOpen &&
        arg?.section === null &&
        arg.text.includes("#123 fails on Safari")
        ? null
        : `“#123 fails on Safari” must save as typed to the default section (${JSON.stringify(sent)})`;
    },
    data: { view: captureView() },
    name: "capture-hash-literal",
    page: "capture",
  },
  {
    check: async (page) => {
      // Section, Add, note: ⇧⇥ twice from the note reaches the section button.
      await page.getByRole("textbox", { name: "Quick capture note" }).focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");

      const label = await page.evaluate(() =>
        document.activeElement?.getAttribute("aria-label")
      );

      return label?.startsWith("Section for this note") === true
        ? null
        : `⇧⇥ twice from the note reached “${label}”, not the section button`;
    },
    data: { view: captureView() },
    name: "capture-tab-order",
    page: "capture",
  },
  {
    act: async (page) => {
      await page.getByRole("textbox", { name: /^New note/u }).click();
      await page.keyboard.type("Boxes for the archive #Lat");
      await page.keyboard.press("Enter");
      await page
        .getByRole("button", { name: /^Remove section Later/u })
        .waitFor();
    },
    check: async (page) => {
      // Backspace at the very start of the note takes the chip off again.
      const chip = page.getByRole("button", { name: /^Remove section Later/u });

      await page.keyboard.press("Control+Home");
      // The editor takes the caret's move on the next selection change, as it does for a person.
      await page.waitForTimeout(100);
      await page.keyboard.press("Backspace");

      return (await chip.count()) === 0
        ? null
        : "Backspace at the start of the note must take the section chip off";
    },
    data: { view: shelfView() },
    name: "shelf-composer-hash-chip",
    page: "shelf",
  },
  {
    act: async (page) => {
      await details(page, 13);
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-details-file",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page
        .getByRole("textbox", { name: "Search the shelf" })
        .fill("quote");
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-search",
    page: "shelf",
  },
  {
    // Out of focus, the field keeps a visible edge on the material, light and dark.
    act: async (page) => {
      const field = page.getByRole("textbox", { name: "Search the shelf" });

      await field.fill("quote");
      await field.blur();
    },
    check: boundaryCheck({ "search field": "[data-slot=input-group]" }),
    data: { view: shelfView() },
    name: "shelf-search-contrast",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page.getByRole("button", { exact: true, name: "Filter" }).click();
      await page.getByRole("menuitem", { name: /^Overdue/u }).waitFor();
    },
    data: { view: shelfView() },
    name: "shelf-search-filter-menu",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page
        .getByRole("textbox", { name: "Search the shelf" })
        .fill("due:week");
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-search-due-week",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page
        .getByRole("textbox", { name: "Search the shelf" })
        .fill("due:o");
    },
    check: async (page) => {
      const empty = await page.getByText(/^No matches/u).count();

      const suggested = await page
        .getByRole("button", { name: /\(due:overdue\)$/u })
        .count();

      await page
        .getByRole("textbox", { name: "Search the shelf" })
        .press("Enter");

      const query = await page
        .getByRole("textbox", { name: "Search the shelf" })
        .inputValue();

      if (empty > 0 || suggested === 0) {
        return `a partial due: showed ${empty} empty states and ${suggested} suggestions`;
      }

      return query === "due:overdue"
        ? null
        : `Return on a partial due: left “${query}”`;
    },
    data: { view: shelfView() },
    name: "shelf-search-due-partial",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page
        .getByRole("textbox", { name: "Search the shelf" })
        .fill("due:");
    },
    data: { view: shelfView() },
    layoutCheck: true,
    name: "shelf-search-due-all",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page
        .getByRole("textbox", { name: "Search the shelf" })
        .fill("zebra crossing");
    },
    data: { view: shelfView() },
    name: "shelf-search-empty",
    page: "shelf",
  },
  ...[
    {
      marked: ["mir", "mir"],
      name: "suffix",
      query: "mir",
      text: "\u0130zmir 😀\u0130zmir",
    },
    {
      marked: ["\u0130", "i"],
      name: "expanded",
      query: "i",
      text: "\u0130zmir",
    },
    { marked: ["ΟΣ"], name: "context", query: "ος", text: "ΟΣ \u0130" },
  ].map(({ marked, name, query, text }): Scene => ({
    act: async (page) => {
      await page.getByRole("textbox", { name: "Search the shelf" }).fill(query);
    },
    check: async (page) => {
      const matches = await page.evaluate(() =>
        [...(CSS.highlights.get("shelf-search") ?? [])].flatMap((range) =>
          range instanceof Range &&
          range.startContainer.parentElement?.closest("[data-item-id]")
            ? [range.toString()]
            : []
        )
      );

      return isDeepStrictEqual(matches, marked)
        ? null
        : `Unicode search highlighted ${JSON.stringify(matches)}, not ${JSON.stringify(marked)}`;
    },
    data: {
      view: shelfView({
        ...DOC,
        items: [{ ...FULL, ...META, context: null, text }],
      }),
    },
    name: `shelf-search-unicode-${name}`,
    page: "shelf",
  })),
  {
    act: async (page) => {
      await page.evaluate(
        "globalThis.__emit('command', { kind: 'shortcuts' })"
      );
      await page.getByRole("dialog").waitFor();
    },
    data: { view: shelfView() },
    name: "shelf-shortcuts",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Round 13: the drawing rows in the sheet's Pins section fit the shelf's width, keys and all.
    act: async (page) => {
      await page.evaluate(
        "globalThis.__emit('command', { kind: 'shortcuts' })"
      );
      await page.getByRole("dialog").waitFor();
      await page
        .getByRole("dialog")
        .getByText("Pins", { exact: true })
        .evaluate((heading) => {
          heading.scrollIntoView({ block: "start" });
        });
    },
    check: async (page) => {
      const outside = await page.getByRole("dialog").evaluate((dialog) => {
        const edge = dialog.getBoundingClientRect().right;

        return [...dialog.querySelectorAll("*")].flatMap((node) =>
          node.getBoundingClientRect().right > edge + 0.5
            ? [node.textContent?.trim().slice(0, 30) ?? ""]
            : []
        );
      });

      return outside.length === 0
        ? null
        : `sticks out of the sheet: ${JSON.stringify(outside)}`;
    },
    data: { view: shelfView() },
    name: "shelf-shortcuts-drawing",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Keyboard Shortcuts records new keys: a click on New note's keys, then ⌘J (Ctrl+J).
    act: async (page) => {
      await openShortcuts(page);
      await shortcutButton(page, "newNote").click();
      await page.getByText("Press keys…").waitFor();
      await page.keyboard.press(`${await commandKey(page)}+J`);
      await shortcutRow(page, "newNote")
        .getByRole("button", { name: /^Reset New note/u })
        .waitFor();
    },
    check: async (page) => {
      const sent = await calls(page);

      const wanted = [
        { arg: true, call: "recordingShortcut" },
        {
          arg: { binding: "CommandOrControl+J", id: "newNote" },
          call: "setShortcut",
        },
        { arg: false, call: "recordingShortcut" },
      ];

      if (!isDeepStrictEqual(sent, wanted)) {
        return `recording sent ${JSON.stringify(sent)}`;
      }

      const shown = await shortcutButton(page, "newNote").textContent();
      const expected = (await isMacPage(page)) ? "⌘J" : "Ctrl+J";

      if (shown !== expected) {
        return `New note shows ${String(shown)}, not ${expected}`;
      }

      return (await page.getByRole("button", { name: "Reset All" }).isEnabled())
        ? null
        : "Reset All stays off after a change";
    },
    data: { view: shelfView() },
    name: "shelf-shortcuts-recorded",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Keys another shortcut has are refused, recording goes on, and Esc only stops it.
    act: async (page) => {
      await openShortcuts(page);
      await shortcutButton(page, "newNote").click();
      await page.keyboard.press(`Shift+${await commandKey(page)}+N`);
      await page.getByRole("alert").waitFor();
    },
    check: async (page) => {
      const alert = await page.getByRole("alert").textContent();

      if (alert?.includes("already used") !== true) {
        return `the refusal says ${String(alert)}`;
      }

      if ((await page.getByText("Press keys…").count()) !== 1) {
        return "recording stopped after the refusal";
      }

      await page.keyboard.press("Escape");
      await page.getByText("Press keys…").waitFor({ state: "detached" });

      if (!(await page.getByRole("dialog").isVisible())) {
        return "Escape while recording closed the sheet";
      }

      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });

      const sentCalls = await calls(page);

      const sent = sentCalls.filter(
        (call) => call.call === "recordingShortcut"
      );

      return isDeepStrictEqual(
        sent.map((call) => call.arg),
        [true, false]
      )
        ? null
        : `recording told main ${JSON.stringify(sent)}`;
    },
    data: { view: shelfView() },
    name: "shelf-shortcuts-refused",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // A global shortcut takes a double tap: Control twice for Save the selection.
    act: async (page) => {
      await openShortcuts(page);
      await shortcutButton(page, "captureSelection").click();
      await page.getByText("Press keys…").waitFor();

      for (let tap = 0; tap < 2; tap += 1) {
        // oxlint-disable-next-line no-await-in-loop -- the two taps come one after the other.
        await page.keyboard.down("Control");
        // oxlint-disable-next-line no-await-in-loop -- as above.
        await page.keyboard.up("Control");
      }

      await page.getByText("Press keys…").waitFor({ state: "detached" });
    },
    check: async (page) => {
      const setCalls = await calls(page);
      const set = setCalls.find((call) => call.call === "setShortcut");

      if (
        !isDeepStrictEqual(set?.arg, {
          binding: "DoubleControl",
          id: "captureSelection",
        })
      ) {
        return `the double tap sent ${JSON.stringify(set)}`;
      }

      const shown = await shortcutButton(
        page,
        "captureSelection"
      ).textContent();

      const expected = (await isMacPage(page)) ? "⌃ ⌃" : "Ctrl Ctrl";

      return shown === expected
        ? null
        : `Save shows ${String(shown)}, not ${expected}`;
    },
    data: { view: shelfView() },
    name: "shelf-shortcuts-double-tap",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // Changed keys show Reset, a removed shortcut shows None, and keys another app holds say so; Reset All puts them back.
    act: async (page) => {
      await openShortcuts(page);
    },
    check: async (page) => {
      const warning = await shortcutRow(page, "toggleShelf")
        .getByRole("alert")
        .textContent();

      if (warning?.includes("Another app") !== true) {
        return `the held shortcut says ${String(warning)}`;
      }

      if ((await shortcutButton(page, "find").textContent()) !== "None") {
        return "a removed shortcut doesn't say None";
      }

      await page.getByRole("button", { name: "Reset All" }).click();
      await page
        .getByRole("button", { name: "Reset All" })
        .and(page.locator(":disabled"))
        .waitFor();

      const resetCalls = await calls(page);
      const reset = resetCalls.find((call) => call.call === "resetShortcut");

      return reset?.arg === null
        ? null
        : `Reset All sent ${JSON.stringify(reset)}`;
    },
    data: {
      shortcuts: {
        keys: {
          find: null,
          newDrawing: "Alt+CommandOrControl+J",
          toggleShelf: "Control+Alt+K",
        },
        unavailable: ["toggleShelf"],
      },
      view: shelfView(),
    },
    name: "shelf-shortcuts-changed",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // With other capture keys, the sheet names them once: pressed again while a capture notice shows they do what they always do, so no row says so.
    act: async (page) => {
      await openShortcuts(page);
    },
    check: async (page) => {
      const capture = await shortcutButton(
        page,
        "captureSelection"
      ).textContent();

      const again = await page
        .locator("kbd", { hasText: /again$/u })
        .allTextContents();

      return capture !== null && again.length === 0
        ? null
        : `the sheet presses the capture keys “${String(capture)}” again: ${JSON.stringify(again)}`;
    },
    data: {
      shortcuts: { keys: { captureSelection: "Control+Alt+C" } },
      view: shelfView(),
    },
    name: "shelf-shortcuts-capture-once",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    // The ⋯ menu shows the user's keys, and they choose its entry while it is open.
    act: async (page) => {
      await page
        .locator("header")
        .getByRole("button", { name: "More" })
        .click();
      await page.getByRole("menu").waitFor();
    },
    check: async (page) => {
      const entry = await page
        .getByRole("menuitem", { name: /^New Section/u })
        .textContent();

      const expected = (await isMacPage(page)) ? "⌥⌘K" : "Ctrl+Alt+K";

      return entry?.includes(expected) === true
        ? null
        : `New Section shows ${String(entry)}, not ${expected}`;
    },
    data: {
      shortcuts: { keys: { newSection: "Alt+CommandOrControl+K" } },
      view: shelfView(),
    },
    name: "shelf-menu-custom-keys",
    page: "shelf",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      const modifier = "Meta";

      await item(page, 12)
        .locator("button:not([role=checkbox])")
        .first()
        .click({ modifiers: [modifier] });
      await item(page, 14)
        .locator("button:not([role=checkbox])")
        .first()
        .click({ modifiers: [modifier] });
      await page.keyboard.press("ArrowRight");
      await page.getByText("Pick one item to see its details").waitFor();
    },
    data: { view: shelfView() },
    name: "shelf-pick-one-hint",
    page: "shelf",
  },
  {
    data: { view: shelfView(EMPTY_DOC) },
    name: "shelf-first-run",
    page: "shelf",
  },
  {
    data: { view: pickerView({ candidates: CANDIDATES, kind: "ready" }) },
    name: "picker",
    page: "picker",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await page.getByRole("button", { name: /^Quote 2026-114/u }).click();
      await page.getByRole("button", { name: /^Office move budget/u }).click();
    },
    data: { view: pickerView({ candidates: CANDIDATES, kind: "ready" }) },
    name: "picker-picked",
    page: "picker",
  },
  {
    act: async (page) => {
      await page.getByRole("button", { name: /^Calendar: November/u }).click();
    },
    data: {
      view: pickerView(
        { candidates: CANDIDATES, kind: "ready" },
        { kind: "item", label: "Book the movers for Monday" }
      ),
    },
    name: "picker-link-to-item",
    page: "picker",
  },
  {
    check: async (page) => {
      const instructions = page.locator("[data-slot=empty-description]");
      const text = (await instructions.textContent()) ?? "";

      const button = page.getByRole("button", {
        name: "Set Up Screen Recording…",
      });

      await button.click();

      return text.includes("needs Screen Recording") &&
        (await instructions.isVisible()) &&
        isDeepStrictEqual(await calls(page), [
          { arg: null, call: "setUpScreenRecording" },
        ])
        ? null
        : "the permission scene must say why, and Set Up Screen Recording… must open the onboarding";
    },
    data: { view: pickerView({ kind: "permission" }) },
    name: "picker-permission",
    page: "picker",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await compact(on, 300),
        async (on) => await dotsMatch(on, 3, "Step 1 of 3"),
        async (on) => await shows(on, "button", "Get Started"),
        async (on) => await shows(on, "button", "Not now"),
      ]),
    data: { view: onboardingView("welcome", NOTHING_ALLOWED) },
    name: "onboarding-welcome",
    page: "onboarding",
  },
  {
    act: async (page) => {
      await page.getByRole("button", { name: "Allow Accessibility" }).click();
      await page.getByRole("button", { name: "Back" }).click();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await compact(on, 480),
        async (on) => await dotsMatch(on, 3, "Step 2 of 3"),
        async (on) =>
          isDeepStrictEqual(await calls(on), [
            { arg: "accessibility", call: "allow" },
            { arg: null, call: "back" },
          ])
            ? null
            : "Allow must ask main for that permission, and Back go back",
      ]),
    data: { view: onboardingView("access", NOTHING_ALLOWED) },
    name: "onboarding-access",
    page: "onboarding",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await shows(on, "button", /^Waiting for Accessibility/u),
        async (on) =>
          await showsText(on, "↑ Drag Inset Shelf into the Accessibility list"),
        async (on) => await compact(on, 560),
        pulseRespectsMotion,
      ]),
    data: {
      view: onboardingView("access", {
        accessibility: "waiting",
        screen: "allow",
      }),
    },
    name: "onboarding-waiting",
    page: "onboarding",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await compact(on, 480),
        async (on) => await shows(on, "status", "Accessibility allowed"),
        async (on) => await shows(on, "button", "Not now"),
      ]),
    data: {
      view: onboardingView("access", {
        accessibility: "allowed",
        screen: "allow",
      }),
    },
    name: "onboarding-allowed",
    page: "onboarding",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await shows(on, "button", "Reopen to finish"),
        async (on) =>
          await showsText(
            on,
            "↑ Drag Inset Shelf into the Screen & System Audio Recording list"
          ),
        async (on) => await compact(on, 600),
      ]),
    data: {
      view: onboardingView("access", {
        accessibility: "allowed",
        screen: "reopen",
      }),
    },
    name: "onboarding-reopen",
    page: "onboarding",
  },
  {
    act: async (page) => {
      await page.getByRole("button", { name: "Show Me Around" }).click();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await compact(on, 300),
        async (on) => await dotsMatch(on, 3, "Step 3 of 3"),
        async (on) => await shows(on, "button", "Start Using Inset Shelf"),
        async (on) =>
          isDeepStrictEqual(await calls(on), [
            { arg: "showAround", call: "finish" },
          ])
            ? null
            : "Show Me Around must hand over to the walkthrough",
      ]),
    data: { view: onboardingView("done", ALL_ALLOWED) },
    name: "onboarding-done",
    page: "onboarding",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await compact(on, 340),
        async (on) =>
          await showsText(on, "Allow Accessibility to use Double Shift."),
      ]),
    data: { view: onboardingView("done", NOTHING_ALLOWED) },
    name: "onboarding-done-skipped",
    page: "onboarding",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await compact(on, 300),
        async (on) => await dotsMatch(on, 2, "Step 2 of 2"),
      ]),
    data: { view: onboardingView("done", ALL_ALLOWED, ["welcome", "done"]) },
    name: "onboarding-done-nothing-missing",
    page: "onboarding",
  },
  {
    act: async (page) => {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      });
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Shift+ArrowLeft");
    },
    check: async (page) =>
      isDeepStrictEqual(await calls(page), [
        { arg: null, call: "back" },
        { arg: "start", call: "finish" },
      ])
        ? null
        : `← and Return must move through the pages, → and ⇧← nothing on Done (${JSON.stringify(await calls(page))})`,
    data: { view: onboardingView("done", ALL_ALLOWED) },
    name: "onboarding-keys",
    page: "onboarding",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await bubbleSays(on, "Pick windows"),
        async (on) =>
          isDeepStrictEqual(await calls(on), [
            { arg: { id: "picker", kind: "hintShown" }, call: "tutorial" },
          ])
            ? null
            : `a drawn hint must say it was seen (${JSON.stringify(await calls(on))})`,
      ]),
    data: {
      tutorial: tutorialView({
        active: grantedHint(PICKER_HINT),
        checklist: false,
      }),
      view: pickerView({ candidates: CANDIDATES, kind: "ready" }),
    },
    name: "tutorial-picker-hint",
    page: "picker",
  },
  {
    // After an update: What's new takes the checklist's place until it is closed.
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "What’s new"),
        async (on) => await showsText(on, "· 0.2.0"),
        async (on) => await showsText(on, "Show Me"),
        async (on) => await showsText(on, "All Releases"),
        // Fixes and security changes fold away under what's new.
        async (on) => await showsText(on, "Also 2 security changes"),
        async (on) =>
          (await on.getByText("Safer Double Shift").isVisible())
            ? "folded security changes must stay hidden until opened"
            : null,
        async (on) =>
          (await on.getByText("Getting started").count()) === 0
            ? null
            : "the checklist must wait while What’s new shows",
      ]),
    data: {
      tutorial: tutorialView({ done: 2, whatsNew: "one" }),
      view: shelfView(EXAMPLE_DOC),
    },
    layoutCheck: true,
    name: "tutorial-whats-new",
    page: "shelf",
  },
  {
    // Help › What's New during a search: the search clears, so the card shows at once.
    act: async (page) => {
      await page.getByPlaceholder("Search or due:today").fill("zzz");
      await page.waitForTimeout(150);

      const asked = tutorialView({ checklist: false, whatsNew: "one" });

      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify({
          ...asked,
          whatsNew: { ...asked.whatsNew, request: 1 },
        })})`
      );
      await page.waitForTimeout(300);
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "Updates when you choose"),
        async (on) =>
          (await on.getByPlaceholder("Search or due:today").inputValue()) === ""
            ? null
            : "asking for What’s New must clear the search",
      ]),
    data: {
      tutorial: tutorialView({ checklist: false }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-whats-new-from-search",
    page: "shelf",
  },
  ...([false, true] as const).map((fromDetails) => ({
    // Help › What's New with the card up but scrolled past (and an item's details open): the card comes back into view.
    act: async (page: Page) => {
      await page.evaluate(
        "{ const list = document.querySelector('.shelf-list'); list.scrollTop = list.scrollHeight; }"
      );

      if (fromDetails) {
        await details(page, 10);
      }

      await page.waitForTimeout(150);

      const asked = tutorialView({ checklist: false, whatsNew: "one" });

      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify({
          ...asked,
          whatsNew: { ...asked.whatsNew, request: 1 },
        })})`
      );
      await page.waitForTimeout(400);
    },
    check: async (page: Page) => {
      const seen = z
        .object({ inside: z.boolean(), scrolled: z.number() })
        .parse(
          await page.evaluate(`(() => {
            const list = document.querySelector(".shelf-list:not([data-details])");
            const card = document.querySelector("[data-coach='whats-new']");
            if (list === null || card === null) return { inside: false, scrolled: -1 };
            const box = card.getBoundingClientRect();
            const view = list.getBoundingClientRect();
            return { inside: box.top >= view.top - 1 && box.top < view.bottom, scrolled: list.scrollTop };
          })()`)
        );

      return seen.inside
        ? null
        : `the What’s new card must be in view after the menu asks for it (list at ${seen.scrolled})`;
    },
    data: {
      tutorial: tutorialView({ checklist: false, whatsNew: "one" }),
      view: shelfView(),
    },
    name: fromDetails
      ? "tutorial-whats-new-from-details"
      : "tutorial-whats-new-scrolled-past",
    page: "shelf" as const,
  })),
  {
    // Releases skipped: each one under its version, newest first.
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "Version 0.2.0"),
        async (on) => await showsText(on, "Version 0.1.22"),
      ]),
    data: {
      tutorial: tutorialView({ checklist: false, whatsNew: "several" }),
      view: shelfView(EXAMPLE_DOC),
    },
    layoutCheck: true,
    name: "tutorial-whats-new-several",
    page: "shelf",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "Getting started"),
        async (on) => await showsText(on, "· 0 of 5"),
        async (on) =>
          (await on.getByText("Example", { exact: true }).count()) === 4
            ? null
            : "every example item must be tagged Example",
      ]),
    data: {
      tutorial: tutorialView({ done: 0, examples: true }),
      view: shelfView(EXAMPLE_DOC),
    },
    layoutCheck: true,
    name: "tutorial-checklist-start",
    page: "shelf",
  },
  {
    // The shelf loads first and opens on its newest item; the checklist arriving after brings the list back to it.
    act: async (page) => {
      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify(tutorialView({ done: 0 }))})`
      );
      await page.waitForTimeout(300);
    },
    check: async (page) => await opensOnChecklist(page),
    data: { view: shelfView() },
    name: "tutorial-opens-on-checklist-shelf-first",
    page: "shelf",
  },
  {
    // The tutorial loads first: the shelf's items arriving after leave the list on the checklist.
    act: async (page) => {
      await page.evaluate(
        `globalThis.__emit("view", ${JSON.stringify(shelfView())})`
      );
      await page.waitForTimeout(300);
    },
    check: async (page) => await opensOnChecklist(page),
    data: {
      tutorial: tutorialView({ done: 0 }),
      view: shelfView(EMPTY_DOC),
    },
    name: "tutorial-opens-on-checklist-tutorial-first",
    page: "shelf",
  },
  {
    data: {
      tutorial: tutorialView({ done: 0, examples: true }),
      view: shelfView(EXAMPLE_DOC),
    },
    layoutCheck: true,
    name: "tutorial-examples-narrow",
    page: "shelf",
    width: NARROWEST,
  },
  {
    act: async (page) => {
      await page.getByRole("button", { name: /^Link a window/u }).click();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "· 3 of 5"),
        async (on) =>
          isDeepStrictEqual(await calls(on), [
            { arg: { id: "window-link", kind: "taskHint" }, call: "tutorial" },
          ])
            ? null
            : `a task's row must ask for its how-to, and tick nothing off (${JSON.stringify(await calls(on))})`,
      ]),
    data: {
      tutorial: tutorialView({ done: 3, examples: true }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-checklist-progress",
    page: "shelf",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await bubbleSays(on, "Click each one to link."),
      ]),
    data: {
      tutorial: tutorialView({
        active: {
          anchor: "add-button",
          id: "window-link",
          kind: "task",
          placement: "below",
          text: "⇧⌘L, or + › New Window Link, lists your open windows. Click each one to link.",
          title: "Link a window",
        },
        done: 3,
        examples: true,
      }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-task-hint",
    page: "shelf",
  },
  {
    // On an empty shelf there is no item's circle to point at: the how-to points at its own row instead.
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await bubbleSays(on, "Click an item's circle"),
      ]),
    data: {
      tutorial: tutorialView({
        active: {
          anchor: "item-check",
          id: "check-or-copy",
          kind: "task",
          placement: "below",
          text: "Click an item's circle or press Space to check it off.",
          title: "Check off or copy an item back",
        },
        done: 0,
      }),
      view: shelfView(EMPTY_DOC),
    },
    name: "tutorial-task-hint-row",
    page: "shelf",
  },
  {
    // A how-to with nothing to point at, the checklist closed: the page lets it go, so it never holds back the tips.
    act: async (page) => {
      await page.waitForTimeout(1600);
    },
    check: async (page) => {
      const asked = await tutorialAsks(page);

      return asked.includes(
        JSON.stringify({ id: "check-or-copy", kind: "dismissHint" })
      )
        ? null
        : `a how-to that can't show must be let go (${asked.join(", ")})`;
    },
    data: {
      tutorial: tutorialView({
        active: {
          anchor: "item-check",
          id: "check-or-copy",
          kind: "task",
          placement: "below",
          text: "Click an item's circle or press Space to check it off.",
          title: "Check off or copy an item back",
        },
        checklist: false,
      }),
      view: shelfView(EMPTY_DOC),
    },
    name: "tutorial-task-hint-released",
    page: "shelf",
  },
  {
    check: async (page) =>
      await firstProblem(page, [async (on) => await showsText(on, "· Done")]),
    data: {
      tutorial: tutorialView({ complete: true, done: 5 }),
      view: shelfView(),
    },
    name: "tutorial-checklist-done",
    page: "shelf",
  },
  {
    act: async (page) => {
      // An item picked first, so Space and ⌫ would act on it if they got through.
      await page
        .getByText("Check me off: click the circle or press Space", {
          exact: true,
        })
        .click();
      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify(tutorialView({ examples: true, spotlight: 1 }))})`
      );
      await page.waitForSelector("[data-spotlight-dimmer]");
    },
    check: async (page) => {
      const picked = await selectedRow(page);
      const before = await callCount(page);

      // The walk takes the keys the list would act on: Space presses the bubble's focused Next instead.
      for (const key of [" ", "Backspace", "ArrowDown"]) {
        // oxlint-disable-next-line no-await-in-loop -- one key after another.
        await page.keyboard.press(key);
      }

      await page.waitForTimeout(300);

      const problem = await bubbleSays(page, "2 of 6");

      if (problem !== null) {
        return problem;
      }

      const duringCalls = await calls(page, before);
      const during = duringCalls.filter((each) => each.call === "apply");

      const stillPicked = await selectedRow(page);

      // The same keys once the walk is over do reach the list: the check above can fail.
      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify(tutorialView({ examples: true }))})`
      );
      await page.waitForSelector("[data-spotlight-dimmer]", {
        state: "detached",
      });
      await page.keyboard.press(" ");
      // The check off reaches main a moment after the key; a busy machine must not read the calls before it.
      await page
        .waitForFunction(
          `globalThis.__calls.slice(${before}).some((each) => each.call === "apply")`,
          null,
          { timeout: 1000 }
        )
        .catch(() => null);

      const afterCalls = await calls(page, before);
      const after = afterCalls.filter((each) => each.call === "apply");

      if (picked === null || during.length > 0 || stillPicked !== picked) {
        return `keys during the walkthrough reached the shelf: ${JSON.stringify({ during, picked, stillPicked })}`;
      }

      return after.length === 1
        ? null
        : `without the walkthrough Space must check the item off (${JSON.stringify(after)})`;
    },
    data: {
      tutorial: tutorialView({ examples: true }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-spotlight-list",
    page: "shelf",
  },
  {
    check: async (page) => {
      const asked = await tutorialAsks(page);

      return isDeepStrictEqual(asked, [
        JSON.stringify({ id: "picker", kind: "requestHint" }),
      ])
        ? null
        : `the picker must ask for its tip once its first window shows (${asked.join(", ")})`;
    },

    data: {
      tutorial: tutorialView({ checklist: false, hints: [PICKER_HINT] }),
      view: pickerView({ candidates: CANDIDATES, kind: "ready" }),
    },
    name: "tutorial-picker-hint-request",
    page: "picker",
  },
  {
    act: async (page) => {
      await page
        .getByText("Check me off: click the circle or press Space", {
          exact: true,
        })
        .click();
      await page.keyboard.press("ArrowRight");
      await page.getByRole("button", { name: "Add to item" }).waitFor();
      await page.waitForTimeout(500);

      const asked = await tutorialAsks(page);

      if (
        !isDeepStrictEqual(asked, [
          JSON.stringify({ id: "details-add", kind: "requestHint" }),
        ])
      ) {
        throw new Error(
          `details must ask for the Add tip (${asked.join(", ")})`
        );
      }

      // Main grants it: the bubble shows at Add.
      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify(tutorialView({ active: grantedHint(DETAILS_HINT), checklist: false, examples: true }))})`
      );
      await page.waitForTimeout(400);
    },
    check: async (page) =>
      await bubbleSays(page, "None of it is needed when you capture."),
    data: {
      tutorial: tutorialView({
        checklist: false,
        examples: true,
        hints: [DETAILS_HINT],
      }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-details-hint",
    page: "shelf",
  },
  {
    // A tip shows while a control has focus; Got it takes focus to its button, and the control must get it back.
    act: async (page) => {
      await page
        .getByText("Check me off: click the circle or press Space", {
          exact: true,
        })
        .click();
      await page.keyboard.press("ArrowRight");
      await page.getByRole("button", { name: "Add to item" }).waitFor();
      await page.getByRole("button", { name: "Back to the list" }).focus();
      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify(tutorialView({ active: grantedHint(DETAILS_HINT), checklist: false, examples: true }))})`
      );
      await page.waitForTimeout(400);
      await page.getByRole("button", { name: "Got it" }).click();
      // Main lets go of the bubble.
      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify(tutorialView({ checklist: false, examples: true }))})`
      );
      await page.waitForTimeout(300);
    },
    check: async (page) => {
      const label = z
        .string()
        .nullable()
        .parse(
          await page.evaluate(
            () => document.activeElement?.getAttribute("aria-label") ?? null
          )
        );

      return label === "Back to the list"
        ? null
        : `Got it must give focus back to the control that had it, not ${label ?? "the page"}`;
    },
    data: {
      tutorial: tutorialView({
        checklist: false,
        examples: true,
        hints: [DETAILS_HINT],
      }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-got-it-focus",
    page: "shelf",
  },
  {
    // A tip inside its control covers it, as on the screenshot card: pointing at the control puts it away.
    act: async (page) => {
      await page.waitForSelector("[data-coach-bubble]");
      await page.waitForTimeout(300);

      const free = await page.evaluate(() => {
        const list = document
          .querySelector("[data-coach='shelf-list']")
          ?.getBoundingClientRect();

        const bubble = document
          .querySelector("[data-coach-bubble]")
          ?.getBoundingClientRect();

        if (list === undefined || bubble === undefined) {
          return null;
        }

        const inBubble = (x: number, y: number): boolean =>
          x >= bubble.left &&
          x <= bubble.right &&
          y >= bubble.top &&
          y <= bubble.bottom;

        const corners = [
          [list.left + 12, list.top + 12],
          [list.right - 12, list.bottom - 12],
          [list.left + 12, list.bottom - 12],
          [list.right - 12, list.top + 12],
        ];

        return corners.find(([x = 0, y = 0]) => !inBubble(x, y)) ?? null;
      });

      if (free === null) {
        throw new Error("no point on the list outside the tip");
      }

      const [x = 0, y = 0] = free;

      await page.mouse.move(x, y, { steps: 3 });
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const asked = await tutorialAsks(page);

      return asked.includes(
        JSON.stringify({ id: "inside-tip", kind: "dismissHint" })
      )
        ? null
        : `pointing at the control must put an inside tip away (${asked.join(", ")})`;
    },
    data: {
      tutorial: tutorialView({
        active: {
          anchor: "shelf-list",
          id: "inside-tip",
          kind: "hint",
          placement: "inside",
          text: "Hover for Copy and Add to Shelf.",
          title: null,
        },
        checklist: false,
      }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-inside-tip-pointed-at",
    page: "shelf",
  },
  {
    // Started from the ⋯ menu, as on Windows: its item is gone when the walk ends, so focus goes back to the ⋯ button.
    act: async (page) => {
      await page.locator("[data-coach='shelf-menu']").click();
      await page.getByRole("menuitem", { name: "Show Me Around" }).click();
      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify(tutorialView({ examples: true, spotlight: 1 }))})`
      );
      await page.waitForSelector("[data-spotlight-dimmer]");
      await page.waitForTimeout(400);
      await page.keyboard.press("Escape");
      await page.evaluate(
        `globalThis.__emit("tutorial", ${JSON.stringify(tutorialView({ examples: true }))})`
      );
      await page.waitForSelector("[data-spotlight-dimmer]", {
        state: "detached",
      });
      await page.waitForTimeout(200);
    },
    check: async (page) => {
      const label = z
        .string()
        .nullable()
        .parse(
          await page.evaluate(() => {
            const active = document.activeElement;

            return active instanceof HTMLElement
              ? (active.dataset.coach ?? null)
              : null;
          })
        );

      return label === "shelf-menu"
        ? null
        : `focus must go back to the ⋯ button that opened the walk, not ${label ?? "the page"}`;
    },
    data: {
      tutorial: tutorialView({ examples: true }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-walk-from-menu-focus",
    page: "shelf",
    platforms: ["windows"],
  },
  {
    act: async (page) => {
      await page.waitForSelector("[data-spotlight-dimmer]");
      await page.waitForTimeout(200);

      const first = await bubbleFocus(page);

      // The note field takes focus as the page loads: the walk must take it back.
      if (first !== "Next") {
        throw new Error(
          `focus must start on the bubble's Next, not ${first ?? "outside the bubble"}`
        );
      }

      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(200);
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await bubbleSays(on, "2 of 6"),
        async (on) => await bubbleSays(on, "Where it came from"),
        async (on) => {
          const label = await bubbleFocus(on);

          return label === "Next"
            ? null
            : `focus must stay on the bubble's Next at step 2, not ${label ?? "outside the bubble"}`;
        },
      ]),
    data: {
      tutorial: tutorialView({ examples: true, spotlight: 1 }),
      view: shelfView(EXAMPLE_DOC),
    },
    name: "tutorial-spotlight-source",
    page: "shelf",
  },
  {
    act: async (page) => {
      await page.keyboard.press("p");
      await page.keyboard.press("2");
    },
    // Round 8: a quit locking and unlocking the page pushes the view again; that is no change to the marks.
    check: async (page) => {
      const before = await dirtyReports(page);

      for (const quitting of [true, false]) {
        // oxlint-disable-next-line no-await-in-loop -- lock, then unlock.
        await page.evaluate(
          `globalThis.__emit("view", ${JSON.stringify({ ...drawingView(LOGIN_PINS, false), quitting })})`
        );
        // oxlint-disable-next-line no-await-in-loop -- each push renders before the next.
        await page.waitForTimeout(100);
      }

      const after = await dirtyReports(page);
      const pins = await drawingPins(page).count();

      return after === before && pins === 3
        ? null
        : `locking and unlocking the page reported ${after - before} changes and left ${pins} of 3 pins`;
    },
    data: { view: drawingView(LOGIN_PINS, false) },
    name: "drawing-pins",
    page: "drawing",
  },
  {
    act: async (page) => {
      await page.keyboard.press("p");
      await page.keyboard.press("2");
    },
    // The selected pin's line names the delete key as the system writes it: ⌫ on a Mac, Del on Windows.
    check: async (page) => {
      const mac = await page.evaluate(() =>
        navigator.userAgent.includes("Mac")
      );

      const line = `Pin 2: drag or use the arrow keys to move, ${mac ? "⌫" : "Del"} removes it`;

      return (await page.getByText(line, { exact: true }).isVisible())
        ? null
        : `the selected pin's line must read “${line}”`;
    },
    data: { view: drawingView(LOGIN_PINS, false) },
    name: "drawing-pin-selected",
    page: "drawing",
    platforms: ["macos", "windows"],
  },
  {
    data: { view: drawingView([], true) },
    name: "drawing-pin-hint",
    page: "drawing",
  },
  {
    act: async (page) => {
      await page.keyboard.press("p");
      await page.keyboard.press("2");
      await page.getByRole("button", { name: "Pen" }).focus();
    },
    check: async (page) => {
      // The toolbar restyles what is selected, so focus there keeps the pin (feedback round 13).
      const keptOnToolbar = await selectedPin(page).count();

      // The window losing focus lets go of it, so ⌫ typed on coming back never removes it.
      await page.evaluate("window.dispatchEvent(new FocusEvent('blur'))");

      const selectedAfterLeaving = await selectedPin(page).count();

      await page.keyboard.press("Backspace");
      await page.keyboard.press("Delete");

      const pinsAfterLeaving = await drawingPins(page).count();

      await page.keyboard.press("2");
      await page.keyboard.press("Backspace");

      const pinsAfterRemoving = await drawingPins(page).count();

      if (
        keptOnToolbar !== 1 ||
        selectedAfterLeaving > 0 ||
        pinsAfterLeaving !== 3
      ) {
        return `focus on the toolbar kept ${keptOnToolbar} pins selected; after the window blurred ${selectedAfterLeaving} were, and ⌫ left ${pinsAfterLeaving} of 3`;
      }

      if (pinsAfterRemoving !== 2) {
        return `2 then ⌫ left ${pinsAfterRemoving} pins, not 2`;
      }

      // Round 7: Retry in a held quit saves the marks, as Save does.
      await page.evaluate('globalThis.__emit("saveForQuit", null)');
      await page.waitForTimeout(200);

      const sent = await calls(page);

      return isDeepStrictEqual(sent, [
        { arg: { copy: false, forQuit: true, pins: 2 }, call: "save" },
      ])
        ? null
        : `saveForQuit with a pin removed sent ${JSON.stringify(sent)}, not one save of 2 pins`;
    },
    data: { view: drawingView(LOGIN_PINS, false) },
    name: "drawing-pin-focus",
    page: "drawing",
  },
  {
    act: async (page) => {
      await page.keyboard.press("p");
      await page.keyboard.press("2");
    },
    check: async (page) => {
      const before = await selectedPin(page).getAttribute("style");

      for (const key of ["ArrowRight", "ArrowRight", "ArrowRight"]) {
        // oxlint-disable-next-line no-await-in-loop -- a key held down repeats, one after another.
        await page.keyboard.down(key);
      }

      await page.keyboard.up("ArrowRight");

      const held = await selectedPin(page).getAttribute("style");

      await page.keyboard.press("Meta+z");

      const undone = await drawingPins(page).nth(1).getAttribute("style");

      if (held === before) {
        return "holding → did not move the pin";
      }

      return undone === before
        ? null
        : `one Undo after holding →: ${undone}, not ${before}`;
    },
    data: { view: drawingView(LOGIN_PINS, false) },
    name: "drawing-held-nudge",
    page: "drawing",
  },
  {
    // Review: its pin key pressed again while → repeats picks the same pin, so one Undo still takes the whole hold back.
    act: async (page) => {
      await page.keyboard.press("p");
      await page.keyboard.press("2");
    },
    check: async (page) => {
      const before = await selectedPin(page).getAttribute("style");

      await page.keyboard.down("ArrowRight");
      await page.keyboard.down("ArrowRight");
      await page.keyboard.press("2");
      await page.keyboard.down("ArrowRight");
      await page.keyboard.up("ArrowRight");

      const held = await selectedPin(page).getAttribute("style");

      await page.keyboard.press("Meta+z");

      const undone = await drawingPins(page).nth(1).getAttribute("style");

      if (held === before) {
        return "holding → did not move the pin";
      }

      return undone === before
        ? null
        : `one Undo after holding → and pressing 2 again: ${undone}, not ${before}`;
    },
    data: { view: drawingView(LOGIN_PINS, false) },
    name: "drawing-held-nudge-reselect",
    page: "drawing",
  },
  {
    // Words still in the open text field are a mark the quit counts and Retry saves (red-team round 7).
    act: async (page) => {
      await page.getByRole("button", { exact: true, name: "Text" }).click();
      await page
        .locator("canvas")
        .first()
        .click({ position: { x: 150, y: 100 } });
      await page
        .getByRole("textbox", { exact: true, name: "Text" })
        .fill("Words still being typed");
    },
    check: async (page) => {
      const dirty = await page.evaluate("globalThis.__dirty.at(-1)");
      const field = await page.evaluate("document.activeElement?.value");

      if (dirty !== true || field !== "Words still being typed") {
        return `with words in the open text field the page reported dirty ${String(dirty)}, field ${String(field)}`;
      }

      await page.evaluate('globalThis.__emit("saveForQuit", null)');
      await page.waitForTimeout(200);
      const retry = await calls(page);

      // The user's own Save is not one a cancelled quit can stop.
      await page.getByRole("button", { exact: true, name: "Save" }).click();
      await page.waitForTimeout(200);
      const both = await calls(page);

      const expected = [
        { arg: { copy: false, forQuit: true, pins: 0 }, call: "save" },
        { arg: { copy: false, forQuit: false, pins: 0 }, call: "save" },
      ];

      return isDeepStrictEqual(retry, expected.slice(0, 1)) &&
        isDeepStrictEqual(both, expected)
        ? null
        : `saveForQuit then Save sent ${JSON.stringify(both)}, not ${JSON.stringify(expected)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-text-draft",
    page: "drawing",
  },
  {
    // Round 8: while a quit is under way the page is locked; Retry still saves it, words being typed included.
    act: async (page) => {
      await drawStroke(page, 160);
      await page.getByRole("button", { exact: true, name: "Text" }).click();
      await page
        .locator("canvas")
        .first()
        .click({ position: { x: 150, y: 100 } });
      await page
        .getByRole("textbox", { exact: true, name: "Text" })
        .fill("Words still being typed");
      await page.evaluate(
        `globalThis.__emit("view", ${JSON.stringify({ ...BLANK_DRAWING, quitting: true })})`
      );
      await page
        .getByRole("status")
        .getByText("Locked while Inset asks about quitting")
        .waitFor();
    },
    check: async (page) => {
      const locked = await lockedPageCheck(page);

      if (locked !== null) {
        return locked;
      }

      await page.evaluate('globalThis.__emit("saveForQuit", null)');
      await retrySent(page);
      const sent = await calls(page);

      const expected = [
        { arg: { copy: false, forQuit: true, pins: 0 }, call: "save" },
      ];

      return isDeepStrictEqual(sent, expected)
        ? null
        : `Retry on the locked page sent ${JSON.stringify(sent)}, not ${JSON.stringify(expected)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-quit-locked",
    page: "drawing",
  },
  {
    // Round 8: the page is locked while its own save is on its way, and unlocks when it ends.
    act: async (page) => {
      await drawStroke(page, 160);
      await page.getByRole("button", { exact: true, name: "Text" }).click();
      await page
        .locator("canvas")
        .first()
        .click({ position: { x: 150, y: 100 } });
      await page
        .getByRole("textbox", { exact: true, name: "Text" })
        .fill("Saving these words");
      await page.getByRole("button", { exact: true, name: "Save" }).click();
    },
    check: async (page) => {
      const locked = await lockedPageCheck(page);

      if (locked !== null) {
        return `during the save, ${locked}`;
      }

      await page.evaluate("globalThis.__releaseSave()");
      await page.waitForTimeout(200);

      const saveEnabled = await page
        .getByRole("button", { exact: true, name: "Save" })
        .isEnabled();

      return saveEnabled ? null : "Save stayed disabled once the save ended";
    },
    data: { holdSave: true, view: BLANK_DRAWING },
    name: "drawing-save-locked",
    page: "drawing",
  },
  {
    // Red-team round 8: a stroke still held down counts before a quit decides, and a quit's lock stops it changing.
    act: async (page) => {
      await page.mouse.move(200, 160);
      await page.mouse.down();
      await page.mouse.move(320, 200, { steps: 6 });
      await page.waitForTimeout(100);
      await page.evaluate(
        "globalThis.__held = globalThis.__dirty.at(-1) === true"
      );
      await page.evaluate(
        `globalThis.__emit("view", ${JSON.stringify({ ...BLANK_DRAWING, quitting: true })})`
      );
      await page
        .getByRole("status")
        .getByText("Locked while Inset asks about quitting")
        .waitFor();
      await page.waitForTimeout(100);
    },
    check: async (page) => {
      const held = await page.evaluate("globalThis.__held");
      const canvas = "document.querySelector('canvas').toDataURL()";

      const before = {
        picture: await page.evaluate(canvas),
        reports: await dirtyReports(page),
      };

      await page.mouse.move(440, 300, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(150);

      const after = {
        picture: await page.evaluate(canvas),
        reports: await dirtyReports(page),
      };

      const problems = [
        held === true
          ? null
          : "the page reported its stroke still held down as no change",
        isDeepStrictEqual(after, before)
          ? null
          : `moving and letting go on the locked page changed ${after.picture === before.picture ? "nothing drawn" : "the drawing"} and reported ${after.reports - before.reports} changes`,
      ].filter((problem) => problem !== null);

      if (problems.length > 0) {
        return problems.join("; ");
      }

      await page.evaluate('globalThis.__emit("saveForQuit", null)');
      await retrySent(page);
      const sent = await calls(page);

      const expected = [
        { arg: { copy: false, forQuit: true, pins: 0 }, call: "save" },
      ];

      return isDeepStrictEqual(sent, expected)
        ? null
        : `Retry sent ${JSON.stringify(sent)}, not ${JSON.stringify(expected)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-quit-mid-stroke",
    page: "drawing",
  },
  {
    // Red-team round 8: the menu bar's Undo and the keys change nothing behind the Discard confirm.
    act: async (page) => {
      await drawStroke(page, 160);
      await page.evaluate('globalThis.__emit("confirmClose", "none")');
      await page.getByRole("alertdialog").waitFor();
    },
    check: async (page) => {
      const mod = await commandKey(page);
      const before = await dirtyReports(page);

      await page.evaluate('globalThis.__emit("edit", "undo")');
      await page.keyboard.press(`${mod}+z`);
      await page.waitForTimeout(150);

      const after = await dirtyReports(page);
      const open = await page.getByRole("alertdialog").count();

      return after === before && open === 1
        ? null
        : `behind the Discard confirm the page reported ${after - before} changes, and ${open} confirms are open`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-confirm-locked",
    page: "drawing",
  },
  {
    // Opus round 8: New Drawing or Annotate brought this unsaved drawing forward instead, and the page says why.
    act: async (page) => {
      await drawStroke(page, 160);
      await page.evaluate('globalThis.__emit("openRefused", null)');
      await page.getByRole("status").waitFor();
    },
    check: async (page) => {
      const said = await page.getByRole("status").textContent();
      const expected = "Save or discard this drawing to open another";

      return said === expected
        ? null
        : `the page said ${JSON.stringify(said)}, not ${JSON.stringify(expected)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-open-refused",
    page: "drawing",
  },
  {
    // Opus and Sol round 8: the close confirm says what the shelf holds of the drawing.
    act: async (page) => {
      await drawStroke(page, 160);
      await page.evaluate('globalThis.__emit("confirmClose", "asIs")');
      await page.getByRole("alertdialog").waitFor();
    },
    check: async (page) => {
      const said: Record<string, string | null> = {};

      for (const onShelf of ["asIs", "earlier", "none"]) {
        // oxlint-disable-next-line no-await-in-loop -- one confirm after another.
        await page.evaluate(
          `globalThis.__emit("confirmClose", ${JSON.stringify(onShelf)})`
        );
        // oxlint-disable-next-line no-await-in-loop -- one confirm after another.
        await page.getByRole("alertdialog").waitFor();
        // oxlint-disable-next-line no-await-in-loop -- one confirm after another.
        said[onShelf] = await page
          .getByRole("alertdialog")
          .locator("[data-slot=alert-dialog-description]")
          .textContent();
        // oxlint-disable-next-line no-await-in-loop -- one confirm after another.
        await page.getByRole("button", { name: "Keep Drawing" }).click();
        // oxlint-disable-next-line no-await-in-loop -- one confirm after another.
        await page.getByRole("alertdialog").waitFor({ state: "detached" });
      }

      const expected = {
        asIs: "It is already on the shelf.",
        earlier: "The shelf keeps it without your latest changes.",
        none: "It is not on the shelf yet.",
      };

      return isDeepStrictEqual(said, expected)
        ? null
        : `the confirm said ${JSON.stringify(said)}, not ${JSON.stringify(expected)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-confirm-on-shelf",
    page: "drawing",
  },
  {
    // Opus and Sol round 8: on an image, the confirm says when the shelf's picture already has the marks.
    act: async (page) => {
      await drawStroke(page, 160);
      await page.evaluate('globalThis.__emit("confirmClose", "asIs")');
      await page.getByRole("alertdialog").waitFor();
    },
    check: async (page) => {
      const said = await page
        .getByRole("alertdialog")
        .locator("[data-slot=alert-dialog-description]")
        .textContent();

      const expected = "The image on the shelf already has these marks.";

      return said === expected
        ? null
        : `the confirm said ${JSON.stringify(said)}, not ${JSON.stringify(expected)}`;
    },
    data: { view: drawingView(LOGIN_PINS, false) },
    name: "drawing-confirm-image-on-shelf",
    page: "drawing",
  },
  {
    // Feedback round 13: a box drawn picks Select and shows its eight handles; a corner resizes it, ⌘Z takes it back, an arrow has its two ends.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [300, 250], [560, 400]);
      await page.keyboard.press("a");
      await dragCanvas(page, [760, 160], [600, 270]);
      await clickCanvas(page, 430, 251);
    },
    check: async (page) => {
      const mod = await commandKey(page);

      const selectTool = await page
        .getByRole("button", { exact: true, name: "Select" })
        .getAttribute("aria-pressed");

      const handles = await page.locator("[data-handle]").count();
      const corner = page.locator('[data-handle="1,1"]');
      const before = await corner.boundingBox();

      if (selectTool !== "true" || handles !== 8 || before === null) {
        return `after drawing a box Select was pressed ${String(selectTool)} and the box had ${handles} handles, not 8`;
      }

      // 10 px off the handle's middle on both axes: inside its 24 px target, outside the 8 px reach it had.
      const grab = {
        x: before.x + before.width / 2 + 10,
        y: before.y + before.height / 2 + 10,
      };

      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + 60, grab.y + 40, { steps: 6 });
      await page.mouse.up();

      const resized = await corner.boundingBox();

      await page.keyboard.press(`${mod}+z`);
      await clickCanvas(page, 430, 251);

      const undone = await corner.boundingBox();

      await clickCanvas(page, 680, 215);

      const ends = await attributes(page, "[data-handle]", "data-handle");

      const moved = (box: typeof before | null, dx: number, dy: number) =>
        box !== null &&
        Math.abs(box.x - before.x - dx) < 2 &&
        Math.abs(box.y - before.y - dy) < 2;

      if (!moved(resized, 60, 40) || !moved(undone, 0, 0)) {
        return `the corner went from ${JSON.stringify(before)} to ${JSON.stringify(resized)}, and after ⌘Z to ${JSON.stringify(undone)}`;
      }

      return isDeepStrictEqual(ends, ["from", "to"])
        ? null
        : `the arrow showed handles ${JSON.stringify(ends)}, not its two ends`;
    },
    data: { view: drawingView(LOGIN_PINS, false) },
    name: "drawing-select-handles",
    page: "drawing",
  },
  {
    // Feedback round 13: a marquee picks the marks it holds whole; ⌘D copies them, ⌫ deletes, and ⌘Z brings each step back.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [120, 120], [280, 230]);
      await page.keyboard.press("o");
      await dragCanvas(page, [330, 140], [480, 250]);
      await typeText(page, 600, 190, "Left out");
      await page.keyboard.press("x");
      await dragCanvas(page, [150, 400], [420, 440]);
      await page.keyboard.press("v");
      await dragCanvas(page, [90, 90], [520, 300], false);
    },
    check: async (page) => {
      const mod = await commandKey(page);
      const marquee = await page.locator("[data-marquee]").count();

      const held = await attributes(
        page,
        "[data-selected-mark]",
        "data-selected-mark"
      );

      await page.mouse.up();

      const group = await page.locator("[data-selection-group]").count();
      const before = await canvasPicture(page);

      await page.keyboard.press(`${mod}+d`);

      const copies = await attributes(
        page,
        "[data-selected-mark]",
        "data-selected-mark"
      );

      const duplicated = await canvasPicture(page);

      await page.keyboard.press("Backspace");

      const left = await page.locator("[data-selected-mark]").count();
      const deleted = await canvasPicture(page);

      await page.keyboard.press(`${mod}+z`);

      const back = await canvasPicture(page);

      await page.keyboard.press(`${mod}+z`);

      const first = await canvasPicture(page);

      const problems = [
        marquee === 1 && isDeepStrictEqual(held, ["0", "1"])
          ? null
          : `the marquee showed ${marquee} times and held ${JSON.stringify(held)}, not the box and the ellipse`,
        group === 1 ? null : `${group} group outlines after letting go`,
        isDeepStrictEqual(copies, ["4", "5"]) && duplicated !== before
          ? null
          : `⌘D selected ${JSON.stringify(copies)}, not the two copies`,
        left === 0 && deleted === before
          ? null
          : `⌫ left ${left} selected and ${deleted === before ? "the drawing as before" : "another drawing"}`,
        back === duplicated && first === before
          ? null
          : "⌘Z did not bring back the copies, then the drawing before them",
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    keepPointer: true,
    name: "drawing-marquee",
    page: "drawing",
  },
  {
    // Feedback round 13: text is in Excalifont while it is typed, on the canvas, and in the saved picture; a double-click edits it in place.
    act: async (page) => {
      await typeText(page, 200, 200, "Fix this");
      const at = await onCanvas(page, 240, 200);
      await page.mouse.dblclick(at.x, at.y);
      await page.keyboard.press("End");
      await page.keyboard.type(" first");
    },
    check: async (page) => {
      const field = page.getByRole("textbox", { exact: true, name: "Text" });
      const value = await field.inputValue();

      const family = await field.evaluate(
        (node) => getComputedStyle(node).fontFamily
      );

      const loaded = await page.evaluate(
        "[...document.fonts].some((face) => face.family.replaceAll('\"', '') === 'Excalifont' && face.status === 'loaded')"
      );

      if (
        value !== "Fix this first" ||
        !family.replaceAll('"', "").startsWith("Excalifont") ||
        loaded !== true
      ) {
        return `the field held ${JSON.stringify(value)} in ${family}, Excalifont loaded ${String(loaded)}`;
      }

      await page.keyboard.press("Enter");
      await keepSavedPng(page);
      await page.getByRole("button", { exact: true, name: "Save" }).click();
      await page.waitForFunction("globalThis.__png !== undefined");

      const saved = PngSchema.parse(await page.evaluate("globalThis.__png"));

      if (saved === null) {
        return "the save sent no picture";
      }

      const bytes = Buffer.from(saved);

      await writeFile(
        path.join(
          OUT,
          `drawing-text-edit-export-${(await isDark(page)) ? "dark" : "light"}.png`
        ),
        bytes
      );

      const widths = WidthsSchema.parse(
        await page.evaluate(`(async () => {
          const text = "Fix this first";
          await document.fonts.load('20px "Inter Variable"', text);
          const context = new OffscreenCanvas(1, 1).getContext("2d");
          context.font = '400 20px "Excalifont"';
          const sketch = context.measureText(text).width;
          context.font = '400 20px "Inter Variable"';
          const plain = context.measureText(text).width;
          return { plain, sketch };
        })()`)
      );

      // The export trims to the text plus 24 px each side, at twice the size: its width tells which face it measured.
      const width = bytes.readUInt32BE(16) / 2 - 48;

      const sketched =
        width >= widths.sketch - 0.5 && width <= widths.sketch + 2;

      return sketched && Math.abs(width - widths.plain) > 4
        ? null
        : `the saved picture is ${width} px of text wide; Excalifont makes ${widths.sketch}, Inter ${widths.plain}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-text-edit",
    page: "drawing",
  },
  {
    // Review 4501523118: the menu bar's Undo and Redo with a text reopened act in its field; they never move the drawing's history under it.
    act: async (page) => {
      await typeText(page, 200, 200, "Hello");
      await page.evaluate(
        "globalThis.__hello = document.querySelector('canvas').toDataURL()"
      );
      const at = await onCanvas(page, 215, 200);
      await page.mouse.dblclick(at.x, at.y);

      for (const kind of ["undo", "redo"]) {
        // oxlint-disable-next-line no-await-in-loop -- each renders before the next, or React would merge them into no change.
        await page.evaluate(`globalThis.__emit("edit", "${kind}")`);
        // oxlint-disable-next-line no-await-in-loop -- as above.
        await page.waitForTimeout(100);
      }
    },
    check: async (page) => {
      const field = page.getByRole("textbox", { exact: true, name: "Text" });

      const words = async (): Promise<string | null> =>
        (await field.count()) > 0 ? await field.inputValue() : null;

      const reopened = await words();

      await page.keyboard.press("End");
      await page.keyboard.type(" world");
      await page.evaluate('globalThis.__emit("edit", "undo")');

      const undone = await words();

      await page.evaluate('globalThis.__emit("edit", "redo")');

      const redone = await words();

      await page.keyboard.press("Enter");

      const helloWorld = await canvasPicture(page);
      const hello = String(await page.evaluate("globalThis.__hello"));
      const at = await onCanvas(page, 215, 200);

      // The toolbar's Undo takes focus from the field, which keeps its words as one step; Undo then takes that step back.
      await page.mouse.dblclick(at.x, at.y);
      await page.keyboard.press("End");
      await page.keyboard.type("!");
      await page.getByRole("button", { exact: true, name: "Undo" }).click();

      const toolbarUndo = await canvasPicture(page);
      const openAfterToolbar = await field.count();

      await page.evaluate('globalThis.__emit("edit", "undo")');
      await page.waitForTimeout(100);

      const menuUndo = await canvasPicture(page);

      const problems = [
        reopened === "Hello"
          ? null
          : `menu Undo and Redo on the reopened text left the field ${JSON.stringify(reopened)}`,
        undone === "Hello" && redone === "Hello world"
          ? null
          : `menu Undo then Redo after typing left ${JSON.stringify(undone)}, then ${JSON.stringify(redone)}`,
        helloWorld === hello
          ? "Return after the field's Undo and Redo did not keep “Hello world”"
          : null,
        toolbarUndo === helloWorld && openAfterToolbar === 0
          ? null
          : `the toolbar's Undo with the field open left it open ${openAfterToolbar} times and ${toolbarUndo === helloWorld ? "“Hello world”" : "another drawing"}`,
        menuUndo === hello
          ? null
          : "menu Undo with the field closed did not take the drawing back to “Hello”",
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-text-native-undo",
    page: "drawing",
  },
  {
    // Sol review, round 13: a saved image opens on its bare picture with the marks it was saved with, each selectable and editable again, and saves them drawn in once.
    act: async (page) => {
      await keepSavedMarks(page);
      const edge = await onImage(page, 480, 160);
      await page.mouse.click(edge.x, edge.y);
    },
    check: async (page) => {
      const selectTool = await page
        .getByRole("button", { exact: true, name: "Select" })
        .getAttribute("aria-pressed");

      const picked = await attributes(
        page,
        "[data-selected-mark]",
        "data-selected-mark"
      );

      const handles = await page.locator("[data-handle]").count();
      const under = await page.locator("img").first().getAttribute("src");
      const words = await onImage(page, 340, 315);

      await page.mouse.dblclick(words.x, words.y);

      const field = page.getByRole("textbox", { exact: true, name: "Text" });
      const reopened = await field.inputValue();

      await page.keyboard.press("End");
      await page.keyboard.type(" first");
      await page.keyboard.press("Enter");
      await page.getByRole("button", { exact: true, name: "Save" }).click();

      const kept = await takeKept(page);
      const [box, text] = KEPT;

      const problems = [
        selectTool === "true" &&
        isDeepStrictEqual(picked, ["0"]) &&
        handles === 8
          ? null
          : `opening with kept marks pressed Select ${String(selectTool)}; a click on the box picked ${JSON.stringify(picked)} with ${handles} handles`,
        under === `/.fixtures/${LOGIN.file}`
          ? null
          : `the picture under the marks was ${String(under)}, not the bare screenshot`,
        reopened === "Fix this"
          ? null
          : `a double-click on the kept text opened ${JSON.stringify(reopened)}`,
        isDeepStrictEqual(kept, {
          marks: [box, { ...text, text: "Fix this first" }],
          pins: [],
          width: LOGIN.widthPx,
        })
          ? null
          : `Save kept ${JSON.stringify(kept)}, not the box and the edited text drawn into the ${LOGIN.widthPx} px screenshot`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { pictureBytes: true, view: drawingView([], false, KEPT) },
    name: "drawing-reopen-editable",
    page: "drawing",
  },
  {
    // Round 13: a new drawing keeps its marks at its trimmed picture's corner and its pin in that picture's pixels, and opens blank again with both editable.
    act: async (page) => {
      await keepSavedMarks(page);
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      // Inside the box, so moving the pin later doesn't change the picture's frame.
      await page.keyboard.press("p");
      await clickCanvas(page, 300, 300);
      await page.getByRole("button", { exact: true, name: "Save" }).click();

      const kept = await takeKept(page);
      const [pin] = kept.pins;

      await page.evaluate(`(() => {
        globalThis.__first = ${JSON.stringify(kept)};
        globalThis.__emit("view", ${JSON.stringify({
          ...BLANK_DRAWING,
          marks: [
            ...kept.marks,
            {
              at: { x: (pin?.x ?? 0) / 2, y: (pin?.y ?? 0) / 2 },
              kind: "pin",
            },
          ],
          seq: 2,
        })});
      })()`);
      await page.waitForTimeout(200);

      const box = KeptBoxSchema.parse(kept.marks[0]);

      await clickCanvas(page, (box.from.x + box.to.x) / 2, box.from.y);
    },
    check: async (page) => {
      const first = KeptSchema.parse(await page.evaluate("globalThis.__first"));
      const box = KeptBoxSchema.parse(first.marks[0]);
      const [pin] = first.pins;
      const title = await page.locator("h1").textContent();

      const selectTool = await page
        .getByRole("button", { exact: true, name: "Select" })
        .getAttribute("aria-pressed");

      const handles = await page.locator("[data-handle]").count();

      // The picture is trimmed to everything on it plus 24 px, so the box's outer edge sits 24 to 25 px from its corner.
      const left = Math.min(box.from.x, box.to.x) - box.width / 2;
      const top = Math.min(box.from.y, box.to.y) - box.width / 2;
      // The box was drawn from 200, 200 on the page: the pin, at 300, 300, moved with it, in the picture's pixels (2 per px).
      const shift = { x: 200 - box.from.x, y: 200 - box.from.y };
      const pinAt = { x: (300 - shift.x) * 2, y: (300 - shift.y) * 2 };

      await page.keyboard.press("1");
      await page.keyboard.press("ArrowRight");
      await page.getByRole("button", { exact: true, name: "Save" }).click();

      const second = await takeKept(page);

      const problems = [
        first.marks.length === 1 && isDeepStrictEqual(first.pins, [pinAt])
          ? null
          : `the first save kept ${first.marks.length} marks and pins ${JSON.stringify(first.pins)}, not the box and a pin at ${JSON.stringify(pinAt)}`,
        left >= 24 && left <= 25 && top >= 24 && top <= 25
          ? null
          : `the kept drawing's nearest edges are ${left}, ${top} from its corner, not 24 to 25`,
        title === "Drawing" && selectTool === "true" && handles === 8
          ? null
          : `opened again it read ${JSON.stringify(title)}, pressed Select ${String(selectTool)}, and a click on the box showed ${handles} handles`,
        isDeepStrictEqual(second, {
          marks: first.marks,
          pins: [{ x: (pin?.x ?? 0) + 1, y: pin?.y ?? 0 }],
          width: first.width,
        })
          ? null
          : `nudging the pin 1 px and saving again kept ${JSON.stringify(second)}, after ${JSON.stringify(first)}`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-reopen-blank",
    page: "drawing",
  },
  {
    // Round 13: Tab from a selected box to an ink and the stroke width keeps it selected, so Return and Space restyle it. Space opens the strokes on the one shown, Tab goes to the next one, and Return picks it and goes back to the stroke button.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await tabTo(page, "Red");
      await page.keyboard.press("Enter");
      await tabTo(page, "Stroke Width: Bold");
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const red = (await isDark(page)) ? "#f87171" : "#dc2626";
      const selected = await page.locator("[data-selected-mark]").count();

      const pressed = await attributes(
        page,
        "[aria-pressed=true]",
        "aria-label"
      );

      const edge = await inkDown(page, 320, 190, 210);

      const focusedOn = await page.evaluate(
        "document.activeElement?.getAttribute('aria-label') ?? null"
      );

      const problems = [
        selected === 1
          ? null
          : `${selected} marks stayed selected with focus in the toolbar`,
        isDeepStrictEqual(pressed, ["Select", "Red"])
          ? null
          : `the toolbar pressed ${JSON.stringify(pressed)}`,
        focusedOn === "Stroke Width: Extra Bold"
          ? null
          : `after picking Extra Bold, focus was on ${String(focusedOn)}, not the stroke button showing it`,
        near(edge.color, red) && edge.run >= 5
          ? null
          : `Return on Red and on Extra Bold drew ${JSON.stringify(edge)}, not a thick ${red} edge`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-keyboard-restyle",
    page: "drawing",
  },
  {
    // Feedback round 13: picking an ink and a stroke width with a box selected restyles it, one ⌘Z step each.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await page.getByRole("button", { exact: true, name: "Red" }).click();
      await page
        .getByRole("button", { exact: true, name: "Stroke Width: Bold" })
        .click();
      await page
        .getByRole("button", { exact: true, name: "Extra Bold" })
        .click();
    },
    check: async (page) => {
      const mod = await commandKey(page);
      const red = (await isDark(page)) ? "#f87171" : "#dc2626";
      const ink = (await isDark(page)) ? "#f5f5f5" : "#171717";

      const pressed = await attributes(
        page,
        "[aria-pressed=true]",
        "aria-label"
      );

      const thick = await inkDown(page, 320, 190, 210);

      const shown = await page
        .getByRole("button", { name: /^Stroke Width\b/u })
        .getAttribute("aria-label");

      const textSize = await page
        .getByRole("button", { name: /^Text Size\b/u })
        .count();

      await page.keyboard.press(`${mod}+z`);

      const thin = await inkDown(page, 320, 190, 210);

      await page.keyboard.press(`${mod}+z`);

      const before = await inkDown(page, 320, 190, 210);

      const problems = [
        isDeepStrictEqual(pressed, ["Select", "Red"])
          ? null
          : `the toolbar pressed ${JSON.stringify(pressed)}`,
        shown === "Stroke Width: Extra Bold" && textSize === 0
          ? null
          : `the stroke button showed ${String(shown)} for the restyled box, with ${textSize} text size buttons`,
        near(thick.color, red) && thick.run >= 5
          ? null
          : `the restyled box drew ${JSON.stringify(thick)}, not a thick ${red} edge`,
        near(thin.color, red) && thin.run <= 3
          ? null
          : `one ⌘Z left ${JSON.stringify(thin)}, not a thin red edge`,
        near(before.color, ink)
          ? null
          : `two ⌘Z left ${JSON.stringify(before)}, not the ink it was drawn in`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-restyle",
    page: "drawing",
  },
  {
    // With text selected, the text size button, and no stroke button, opens S, M, L and XL above it. Extra Large grows the selected text, one ⌘Z step, and new words start in it; Small picked while they are typed leaves the field open and shrinks them, and ⌘⇧> grows them a step, to no size of the four.
    act: async (page) => {
      await typeText(page, 300, 260, "Grow me");
      await page
        .getByRole("button", { exact: true, name: "Text Size: Medium" })
        .click();
    },
    check: async (page) => {
      const mod = await commandKey(page);
      const outline = page.locator("[data-selected-mark]");
      const field = page.getByRole("textbox", { exact: true, name: "Text" });
      const sizeButton = page.getByRole("button", { name: /^Text Size\b/u });

      const strokeButtons = await page
        .getByRole("button", { name: /^Stroke Width\b/u })
        .count();

      const pressed = await page
        .getByRole("dialog", { name: "Text Size" })
        .locator("[aria-pressed=true]")
        .allTextContents();

      const before = await outline.boundingBox();

      await page
        .getByRole("button", { exact: true, name: "Extra Large" })
        .click();
      await page.waitForTimeout(100);

      const grown = await outline.boundingBox();
      const shown = await sizeButton.getAttribute("aria-label");

      await page.keyboard.press(`${mod}+z`);
      // Undo lets go of the selection; a click on the words selects them again.
      await clickCanvas(page, 310, 260);

      const undone = await outline.boundingBox();

      // The words' own height: the outline stands 6 px off them on every side.
      const ratio = (box: Box): number =>
        before === null || box === null
          ? 0
          : (box.height - 12) / (before.height - 12);

      const fontSize = async (): Promise<number> =>
        await field.evaluate((node) =>
          Number(getComputedStyle(node).fontSize.replace("px", ""))
        );

      await page.keyboard.press("Escape");
      await page.keyboard.press("t");
      await clickCanvas(page, 300, 420);
      await page.keyboard.type("Typing");

      const typed = await fontSize();

      await sizeButton.click();
      await page.getByRole("button", { exact: true, name: "Small" }).click();
      await page.waitForTimeout(100);

      const picked = {
        focused: await field.evaluate(
          (node) => node === document.activeElement
        ),
        open: await field.count(),
        size: await fontSize(),
        value: await field.inputValue(),
      };

      await page.keyboard.press(`${mod}+Shift+Period`);

      const stepped = {
        shown: await sizeButton.getAttribute("aria-label"),
        size: await fontSize(),
      };

      // Esc closes only the sizes: the words stay open.
      await sizeButton.click();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);

      const escaped = {
        field: await field.count(),
        sizes: await page.getByRole("dialog", { name: "Text Size" }).count(),
      };

      const problems = [
        isDeepStrictEqual(pressed, ["Medium"]) && strokeButtons === 0
          ? null
          : `the open sizes pressed ${JSON.stringify(pressed)}, not Medium, beside ${strokeButtons} stroke buttons`,
        Math.abs(ratio(grown) - 1.8) < 0.1 && shown === "Text Size: Extra Large"
          ? null
          : `Extra Large made the text ${ratio(grown).toFixed(2)}× as tall, not 1.8×, and the button showed ${String(shown)}`,
        Math.abs(ratio(undone) - 1) < 0.02
          ? null
          : `one ⌘Z left the text ${ratio(undone).toFixed(2)}× as tall as it was`,
        Math.abs(typed - 36) < 0.5 &&
        picked.open === 1 &&
        picked.focused &&
        picked.value === "Typing" &&
        Math.abs(picked.size - 16) < 0.5
          ? null
          : `Small picked while typing left ${JSON.stringify(picked)}, from ${typed}px, not 16px from 36px`,
        Math.abs(stepped.size / picked.size - 1.1) < 0.02 &&
        stepped.shown === "Text Size"
          ? null
          : `⌘⇧> while typing left ${JSON.stringify(stepped)}, from ${picked.size}px`,
        isDeepStrictEqual(escaped, { field: 1, sizes: 0 })
          ? null
          : `Esc with the sizes open over typed words left ${JSON.stringify(escaped)}`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-size-text",
    page: "drawing",
  },
  {
    // Pullfrog: Text Size clicked while typing, then Tab, moves into the sizes and leaves the words open; Space on Large sizes them and hands the keyboard back, so typing goes on; Esc in the sizes does too. Focus leaving the sizes for another control, as a click on Pen, keeps the words, as focus leaving them does.
    act: async (page) => {
      await page.keyboard.press("t");
      await clickCanvas(page, 300, 260);
      await page.keyboard.type("Typing");
      await page
        .getByRole("button", { exact: true, name: "Text Size: Medium" })
        .click();
    },
    check: async (page) => {
      const field = page.getByRole("textbox", { exact: true, name: "Text" });
      const sizes = page.getByRole("dialog", { name: "Text Size" });

      const state = async () => {
        await page.waitForTimeout(150);

        return {
          field: (await field.count()) === 0 ? null : await field.inputValue(),
          focused: await page.evaluate(
            "document.activeElement?.getAttribute('aria-label') ?? null"
          ),
          sizes: await sizes.count(),
        };
      };

      await page.keyboard.press("Tab");
      const entered = await state();

      if (
        !isDeepStrictEqual(entered, {
          field: "Typing",
          focused: "Medium",
          sizes: 1,
        })
      ) {
        return `Tab from the words with the sizes open left ${JSON.stringify(entered)}`;
      }

      await page.keyboard.press("Tab");
      await page.keyboard.press("Space");

      const picked = {
        ...(await state()),
        shown: await page
          .getByRole("button", { name: /^Text Size\b/u })
          .getAttribute("aria-label"),
      };

      await page.keyboard.type(" on");
      const typed = await state();

      await page
        .getByRole("button", { exact: true, name: "Text Size: Large" })
        .click();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Escape");
      const escaped = await state();

      const reports = await dirtyReports(page);

      await page
        .getByRole("button", { exact: true, name: "Text Size: Large" })
        .click();
      await page.keyboard.press("Tab");
      await page.getByRole("button", { exact: true, name: "Pen" }).click();

      const left = {
        ...(await state()),
        kept: (await dirtyReports(page)) > reports,
      };

      const problems = [
        isDeepStrictEqual(picked, {
          field: "Typing",
          focused: "Text",
          shown: "Text Size: Large",
          sizes: 0,
        })
          ? null
          : `Space on Large left ${JSON.stringify(picked)}`,
        isDeepStrictEqual(typed, {
          field: "Typing on",
          focused: "Text",
          sizes: 0,
        })
          ? null
          : `typing after the pick left ${JSON.stringify(typed)}`,
        isDeepStrictEqual(escaped, {
          field: "Typing on",
          focused: "Text",
          sizes: 0,
        })
          ? null
          : `Esc in the sizes left ${JSON.stringify(escaped)}`,
        left.field === null && left.sizes === 0 && left.kept
          ? null
          : `a click on Pen from the sizes left ${JSON.stringify(left)}`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-size-keys-over-words",
    page: "drawing",
  },
  {
    // Review: Space let go on Extra Large as a quit locks the page changes nothing, though the sizes are still closing.
    act: async (page) => {
      await typeText(page, 300, 260, "Grow me");
      await tabTo(page, "Text Size: Medium");
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
    },
    check: async (page) => {
      const outline = page.locator("[data-selected-mark]");
      const before = await outline.boundingBox();
      const reports = await dirtyReports(page);

      await page.keyboard.down("Space");
      await page.evaluate(
        `globalThis.__emit("view", ${JSON.stringify({ ...BLANK_DRAWING, quitting: true })})`
      );
      await page.waitForTimeout(20);
      await page.keyboard.up("Space");
      await page.waitForTimeout(200);

      const after = {
        box: await outline.boundingBox(),
        reports: await dirtyReports(page),
        shown: await page
          .getByRole("button", { name: /^Text Size\b/u })
          .getAttribute("aria-label"),
      };

      return isDeepStrictEqual(after, {
        box: before,
        reports,
        shown: "Text Size: Medium",
      })
        ? null
        : `Space let go on Extra Large once a quit locked the page left ${JSON.stringify(after)}, from ${JSON.stringify({ before, reports })}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-size-locked",
    page: "drawing",
  },
  {
    // Review: focus leaving the open strokes for something outside the page lets go of the selection, so ⌫ there removes nothing.
    act: async (page) => {
      await drawStroke(page, 160);
      await page.getByRole("button", { exact: true, name: "Save" }).click();
      await page.getByRole("alert").waitFor();
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 260], [440, 380]);
      await tabTo(page, "Stroke Width: Bold");
      await page.keyboard.press("Space");
      await page.getByRole("button", { name: "Show full message" }).click();
    },
    check: async (page) => {
      const selected = await page.locator("[data-selected-mark]").count();
      const reports = await dirtyReports(page);

      await page.keyboard.press("Delete");
      await page.waitForTimeout(100);

      const removed = (await dirtyReports(page)) - reports;

      return selected === 0 && removed === 0
        ? null
        : `with focus on Show full message, ${selected} marks stayed selected and Delete made ${removed} changes`;
    },
    data: {
      saveFails: `The drawing could not be saved because the disk is full: ${"The shelf kept its last copy. ".repeat(30)}`,
      view: BLANK_DRAWING,
    },
    name: "drawing-size-focus-leaves",
    page: "drawing",
  },
  {
    // Review: the menu bar's Duplicate and Undo leave the marks alone while focus is in the open strokes, the custom colour or a saved colour's menu, as their keys do.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await tabTo(page, "Stroke Width: Bold");
      await page.keyboard.press("Space");
    },
    check: async (page) => {
      const reports = await dirtyReports(page);

      const menuEdits = async () => {
        await page.evaluate('globalThis.__emit("edit", "duplicate")');
        await page.evaluate('globalThis.__emit("edit", "undo")');
        await page.waitForTimeout(100);

        return {
          changes: (await dirtyReports(page)) - reports,
          selected: await page.locator("[data-selected-mark]").count(),
        };
      };

      const strokes = {
        ...(await menuEdits()),
        focused: await page.evaluate(
          "document.activeElement?.getAttribute('aria-label') ?? null"
        ),
      };

      // The custom colour picker keeps its keys as well.
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { exact: true, name: "Custom Colour" })
        .click();
      await colorPicker(page).waitFor();

      const colour = await menuEdits();

      // So does a saved colour's right-click menu.
      await page.keyboard.press("Escape");
      await page
        .getByRole("button", { exact: true, name: "Saved Colour #7C3AED" })
        .click({ button: "right" });
      await page.getByRole("menuitem", { name: "Remove from Saved" }).waitFor();

      const saved = await menuEdits();

      const problems = [
        isDeepStrictEqual(strokes, { changes: 0, focused: "Bold", selected: 1 })
          ? null
          : `the menu's Duplicate and Undo with focus on Bold left ${JSON.stringify(strokes)}`,
        isDeepStrictEqual(colour, { changes: 0, selected: 1 })
          ? null
          : `the menu's Duplicate and Undo with the custom colour open left ${JSON.stringify(colour)}`,
        isDeepStrictEqual(saved, { changes: 0, selected: 1 })
          ? null
          : `the menu's Duplicate and Undo with a saved colour's menu open left ${JSON.stringify(saved)}`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-size-menu-edit",
    page: "drawing",
    storage: SAVED_COLORS,
  },
  {
    // Owner: lines and shapes take Excalidraw's three stroke widths, shown as lines, apart from the text sizes. A selected box shows only the stroke button; Thin restyles it and the next box, and with nothing selected the toolbar shows the text size for Text and the stroke width for every other tool.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await page
        .getByRole("button", { exact: true, name: "Stroke Width: Bold" })
        .click();
    },
    check: async (page) => {
      const strokes = page.getByRole("dialog", { name: "Stroke Width" });

      const offered = await attributes(
        page,
        '[role="dialog"][aria-label="Stroke Width"] button',
        "aria-label"
      );

      const pressed = await attributes(
        page,
        '[role="dialog"][aria-label="Stroke Width"] [aria-pressed=true]',
        "aria-label"
      );

      const textSizes = await page
        .getByRole("button", { name: /^Text Size\b/u })
        .count();

      await strokes.getByRole("button", { exact: true, name: "Thin" }).click();
      await page.waitForTimeout(100);

      const thin = await inkCover(page, 320, 190, 210);

      // A click off the box lets go of it: the toolbar shows the next mark's, for each tool.
      await clickCanvas(page, 800, 600);

      const pickers = async (key: string) => {
        await page.keyboard.press(key);

        return await attributes(page, PRESET_BUTTONS, "aria-label");
      };

      const byTool = {
        pen: await pickers("x"),
        pin: await pickers("p"),
        select: await pickers("v"),
        text: await pickers("t"),
      };

      await page.keyboard.press("r");
      await dragCanvas(page, [520, 200], [760, 340]);

      const next = await inkCover(page, 640, 190, 210);

      const problems = [
        isDeepStrictEqual(offered, ["Thin", "Bold", "Extra Bold"]) &&
        isDeepStrictEqual(pressed, ["Bold"]) &&
        textSizes === 0
          ? null
          : `a selected box offered ${JSON.stringify(offered)}, pressed ${JSON.stringify(pressed)}, beside ${textSizes} text size buttons`,
        Math.abs(thin - 1.5) < 0.3
          ? null
          : `Thin left the box's edge ${thin.toFixed(2)} px, not 1.5`,
        isDeepStrictEqual(byTool, {
          pen: ["Stroke Width: Thin"],
          pin: ["Stroke Width: Thin"],
          select: ["Stroke Width: Thin"],
          text: ["Text Size: Medium"],
        })
          ? null
          : `with nothing selected the toolbar showed ${JSON.stringify(byTool)}`,
        Math.abs(next - 1.5) < 0.3
          ? null
          : `the next box drew a ${next.toFixed(2)} px edge, not Thin`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-stroke-picker",
    page: "drawing",
  },
  {
    // A thin box and a bold one, and words a step key grew, selected together: neither button shows a preset, and neither picker presses one.
    act: async (page) => {
      const mod = await commandKey(page);

      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await page
        .getByRole("button", { exact: true, name: "Stroke Width: Bold" })
        .click();
      await page.getByRole("button", { exact: true, name: "Thin" }).click();
      await page.keyboard.press("r");
      await dragCanvas(page, [520, 200], [760, 340]);
      await page
        .getByRole("button", { exact: true, name: "Stroke Width: Thin" })
        .click();
      await page.getByRole("button", { exact: true, name: "Bold" }).click();
      await typeText(page, 220, 420, "In between");
      await page.keyboard.press(`${mod}+Shift+Period`);
      await page.keyboard.press("v");
      await dragCanvas(page, [150, 150], [800, 520]);
    },
    check: async (page) => {
      const shown = await attributes(page, PRESET_BUTTONS, "aria-label");

      const pressedIn = async (name: string) => {
        await page.getByRole("button", { exact: true, name }).click();

        const pressed = await attributes(
          page,
          `[role="dialog"][aria-label="${name}"] [aria-pressed=true]`,
          "aria-label"
        );

        await page.keyboard.press("Escape");
        await page.waitForTimeout(150);

        return pressed;
      };

      const pressed = {
        size: await pressedIn("Text Size"),
        stroke: await pressedIn("Stroke Width"),
      };

      const problems = [
        isDeepStrictEqual(shown, ["Stroke Width", "Text Size"])
          ? null
          : `marks in between showed ${JSON.stringify(shown)}`,
        isDeepStrictEqual(pressed, { size: [], stroke: [] })
          ? null
          : `the pickers pressed ${JSON.stringify(pressed)}`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-pickers-in-between",
    page: "drawing",
  },
  {
    // Review: opening one picker while the other is open leaves the new one open and the box and words selected: a click on Text Size with the strokes open from the keyboard, a click on Stroke Width with the sizes open, Tab and Space on Text Size with the strokes open, and the strokes from the custom colour and back.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await typeText(page, 220, 420, "Both kinds");
      await page.keyboard.press("v");
      await dragCanvas(page, [150, 150], [520, 500]);
      await tabTo(page, "Stroke Width: Bold");
      await page.keyboard.press("Space");
    },
    check: async (page) => {
      const shown = async () => {
        await page.waitForTimeout(400);

        return {
          focused: await page.evaluate(
            "document.activeElement?.getAttribute('aria-label') ?? null"
          ),
          open: await attributes(page, '[role="dialog"]', "aria-label"),
          selected: await page.locator("[data-selected-mark]").count(),
        };
      };

      const click = async (name: string) => {
        await page.getByRole("button", { exact: true, name }).click();

        return await shown();
      };

      // Focus was in the strokes, so it goes to the sizes.
      const fromKeys = await click("Text Size: Medium");

      if (
        !isDeepStrictEqual(fromKeys, {
          focused: "Medium",
          open: ["Text Size"],
          selected: 2,
        })
      ) {
        return `a click on Text Size with the strokes open from the keyboard left ${JSON.stringify(fromKeys)}`;
      }

      // The page keeps focus, as after any click in the toolbar.
      await page.keyboard.press("Escape");
      await click("Text Size: Medium");
      const clicked = await click("Stroke Width: Bold");

      if (
        !isDeepStrictEqual(clicked, {
          focused: "Pins",
          open: ["Stroke Width"],
          selected: 2,
        })
      ) {
        return `a click on Stroke Width with the sizes open left ${JSON.stringify(clicked)}`;
      }

      await tabTo(page, "Text Size: Medium");
      await page.keyboard.press("Space");
      const pressed = await shown();

      if (
        !isDeepStrictEqual(pressed, {
          focused: "Medium",
          open: ["Text Size"],
          selected: 2,
        })
      ) {
        return `Space on Text Size with the strokes open left ${JSON.stringify(pressed)}`;
      }

      // The custom colour, modal, takes focus from the strokes as it opens; left untouched, it changes nothing.
      const reports = await dirtyReports(page);

      await page.keyboard.press("Escape");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Space");

      const colour = {
        changes: 0,
        strokes: await shown(),
        opened: await click("Custom Colour"),
      };

      await page.keyboard.press("Escape");
      colour.changes = (await dirtyReports(page)) - reports;

      if (
        !isDeepStrictEqual(colour, {
          changes: 0,
          opened: { focused: "Color", open: ["Custom Colour"], selected: 2 },
          strokes: { focused: "Bold", open: ["Stroke Width"], selected: 2 },
        })
      ) {
        return `switching with the custom colour left ${JSON.stringify(colour)}`;
      }

      // Back from the colour: a click on Stroke Width closes it, as any click away does, and leaves focus on Custom Colour; the next click opens the strokes, and they stay open as the page takes focus back.
      await click("Custom Colour");

      const strokeButton = await page
        .locator('[aria-label="Stroke Width: Bold"]')
        .boundingBox();

      await page.mouse.click(
        (strokeButton?.x ?? 0) + 8,
        (strokeButton?.y ?? 0) + 8
      );

      const back = {
        away: await shown(),
        strokes: await click("Stroke Width: Bold"),
      };

      return isDeepStrictEqual(back, {
        away: { focused: "Custom Colour", open: [], selected: 2 },
        strokes: { focused: "Pins", open: ["Stroke Width"], selected: 2 },
      })
        ? null
        : `switching back from the custom colour left ${JSON.stringify(back)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-pickers-switch",
    page: "drawing",
  },
  // A box and words selected together show both buttons, and the toolbar still fits the stress scenes' 600, and the window's least width with three saved colours. Extra Bold thickens only the box, one ⌘Z step.
  ...[1040, 960, 760, 680, 600].map((width): Scene => ({
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await typeText(page, 220, 420, "Both kinds");
      await page.keyboard.press("v");
      await dragCanvas(page, [150, 150], [520, 500]);
    },
    check: async (page) => {
      const mod = await commandKey(page);
      // The words' own outline, after the box's.
      const outline = page.locator("[data-selected-mark]").last();

      const toolbar = await page
        .getByRole("toolbar", { name: "Drawing tools" })
        .boundingBox();

      const zoom = await page
        .getByRole("toolbar", { name: "Zoom" })
        .boundingBox();

      const shown = await attributes(page, PRESET_BUTTONS, "aria-label");

      const before = await outline.boundingBox();

      await page
        .getByRole("button", { exact: true, name: "Stroke Width: Bold" })
        .click();
      await page
        .getByRole("button", { exact: true, name: "Extra Bold" })
        .click();
      await page.waitForTimeout(100);

      const thick = await inkDown(page, 320, 190, 210);
      const after = await outline.boundingBox();

      const restyled = await attributes(page, PRESET_BUTTONS, "aria-label");

      await page.keyboard.press(`${mod}+z`);

      const undone = await inkDown(page, 320, 190, 210);

      // The words keep their size.
      const grew =
        before === null || after === null
          ? Number.NaN
          : after.height - before.height;

      const problems = [
        toolbar !== null &&
        toolbar.x >= 8 &&
        toolbar.x + toolbar.width <= width - 8 &&
        toolbar.height < 48
          ? null
          : `the toolbar must fit the window on one line: it spans ${JSON.stringify(toolbar)} in ${width}`,
        // Beside the toolbar, the zoom buttons keep clear of it; above it, they never meet.
        toolbar !== null &&
        zoom !== null &&
        (zoom.y + zoom.height <= toolbar.y ||
          zoom.x + zoom.width + 8 <= toolbar.x)
          ? null
          : `the zoom buttons ${JSON.stringify(zoom)} crowd the toolbar ${JSON.stringify(toolbar)}`,
        isDeepStrictEqual(shown, ["Stroke Width: Bold", "Text Size: Medium"])
          ? null
          : `a box and words selected showed ${JSON.stringify(shown)}`,
        thick.run >= 5 &&
        isDeepStrictEqual(restyled, [
          "Stroke Width: Extra Bold",
          "Text Size: Medium",
        ]) &&
        Math.abs(grew) < 0.5
          ? null
          : `Extra Bold drew the box ${JSON.stringify(thick)}, showed ${JSON.stringify(restyled)}, and grew the outline ${grew} px`,
        undone.run > 0 && undone.run <= 3
          ? null
          : `one ⌘Z left the box ${JSON.stringify(undone)}, not Bold`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: `drawing-mixed-pickers-${width}`,
    page: "drawing",
    // Three saved colours, the toolbar at its widest, from the window's least width up: they need more than 600.
    storage: width >= VIEWER_MIN.width ? SAVED_COLORS : {},
    width,
  })),
  {
    // Review: widening the window past 1040 moves the zoom buttons beside the toolbar, and Zoom In keeps focus, so Return still zooms and the selection stays.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await tabTo(page, "Zoom In");
    },
    check: async (page) => {
      await page.setViewportSize({
        height: page.viewportSize()?.height ?? 560,
        width: 1040,
      });
      await page.waitForTimeout(200);

      const zoom = await page
        .getByRole("toolbar", { name: "Zoom" })
        .boundingBox();

      const focusedOn = await page.evaluate(
        "document.activeElement?.getAttribute('aria-label') ?? null"
      );

      const selected = await page.locator("[data-selected-mark]").count();
      const before = await zoomShown(page);

      await page.keyboard.press("Enter");

      const after = await zoomShown(page);
      const height = page.viewportSize()?.height ?? 0;

      const problems = [
        zoom !== null && zoom.x <= 16 && zoom.y + zoom.height >= height - 16
          ? null
          : `at 1040 the zoom buttons sat at ${JSON.stringify(zoom)}, not bottom-left`,
        focusedOn === "Zoom In" && selected === 1
          ? null
          : `crossing 1040 left focus on ${String(focusedOn)} and ${selected} marks selected`,
        after > before ? null : `Return then zoomed ${before}% to ${after}%`,
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-zoom-crossing",
    page: "drawing",
    width: 1039,
  },
  {
    // Review: a held ⌘⇧> starts a new step when the selection changes under it, so one Undo takes back only what it did to the new selection.
    act: async (page) => {
      await typeText(page, 200, 160, "Alpha");
      await typeText(page, 200, 360, "Beta");
    },
    check: async (page) => {
      const mod = await commandKey(page);
      const outline = page.locator("[data-selected-mark]");

      // The words' height, the one selected alone; the outline stands 6 px off them.
      const heightOf = async (y: number): Promise<number> => {
        await page.keyboard.press("Escape");
        await clickCanvas(page, 210, y);

        const box = await outline.boundingBox();

        return (box?.height ?? 12) - 12;
      };

      const alpha = await heightOf(160);
      const beta = await heightOf(360);

      await heightOf(160);
      await page.keyboard.down(mod);
      await page.keyboard.down("Shift");
      await page.keyboard.down("Period");
      await clickCanvas(page, 210, 360);
      await page.keyboard.down("Period");
      await page.keyboard.up("Period");
      await page.keyboard.up("Shift");
      await page.keyboard.up(mod);
      await page.keyboard.press(`${mod}+z`);

      const ratios = [
        (await heightOf(160)) / alpha,
        (await heightOf(360)) / beta,
      ].map((ratio) => Math.round(ratio * 100) / 100);

      return Math.abs((ratios[0] ?? 0) - 1.1) < 0.03 &&
        Math.abs((ratios[1] ?? 0) - 1) < 0.02
        ? null
        : `one Undo after holding ⌘⇧> on Alpha, then on Alpha and Beta, left them ${JSON.stringify(ratios)}× as tall, not [1.1, 1]`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-held-grow-selection",
    page: "drawing",
  },
  // The zoom buttons sit in the top-right corner when the window is too narrow for them beside the toolbar, clear of the header and the pill: at the window's least width (VIEWER_MIN, 680) and the stress scenes' 600.
  ...[600, 680].map((width): Scene => ({
    act: async (page) => {
      // The Pin tool's longest hint, a pin selected, is the widest the pill gets.
      await page.keyboard.press("1");
    },
    check: async (page) => {
      const toolbar = await page
        .getByRole("toolbar", { name: "Drawing tools" })
        .first()
        .boundingBox();

      const zoom = await page
        .getByRole("toolbar", { name: "Zoom" })
        .first()
        .boundingBox();

      const header = await page.locator("header").first().boundingBox();

      const pill = await page
        .locator("main p.rounded-full")
        .first()
        .boundingBox();

      const problems = [
        toolbar !== null &&
        toolbar.x >= 8 &&
        toolbar.x + toolbar.width <= width - 8 &&
        toolbar.height < 48
          ? null
          : `the toolbar must fit the window on one line: it spans ${JSON.stringify(toolbar)} in ${width}`,
        zoom !== null &&
        header !== null &&
        zoom.y >= header.y + header.height &&
        zoom.x + zoom.width <= width - 8 &&
        zoom.x + zoom.width >= width - 16
          ? null
          : `the zoom buttons must sit in the top-right corner, under the header: ${JSON.stringify({ header, zoom })}`,
        pill === null ? "the Pin tool's hint must show" : null,
        ...(
          [
            ["toolbar", toolbar],
            ["header", header],
            ["pill", pill],
          ] as const
        ).map(([name, other]) =>
          overlaps(zoom, other)
            ? `the zoom buttons ${JSON.stringify(zoom)} cover the ${name} ${JSON.stringify(other)}`
            : null
        ),
      ].filter((problem) => problem !== null);

      return problems.length === 0 ? null : problems.join("; ");
    },
    data: { view: drawingView(LOGIN_PINS, true) },
    name: `drawing-narrowest-${width}`,
    page: "drawing",
    // Three saved colours, the toolbar at its widest, from the window's least width up: they need more than 600.
    storage: width >= VIEWER_MIN.width ? SAVED_COLORS : {},
    platforms: ["macos", "windows"],
    width,
  })),
  {
    // An endless page, as in Excalidraw: a pinch zooms at the pointer, ⌘0 goes back to 100%, ⇧1 fits the drawing, and Space with a drag or a scroll pans without drawing.
    act: async (page) => {
      await drawStroke(page, 200);
      await typeText(page, 420, 300, "Zoomed in");
      await page.keyboard.press("x");
      await pinchCanvas(page, 320, 260, -10, 6);
    },
    check: async (page) => {
      const mod = await commandKey(page);
      const zoomed = await zoomShown(page);

      const toolbar = await page
        .getByRole("toolbar", { name: "Drawing tools" })
        .boundingBox();

      const zoom = await page
        .getByRole("toolbar", { name: "Zoom" })
        .boundingBox();

      await page.keyboard.press(`${mod}+0`);

      const reset = await zoomShown(page);

      await page.keyboard.press(`${mod}+=`);

      const stepped = await zoomShown(page);

      await page.keyboard.press("Shift+Digit1");

      const fitted = await canvasPicture(page);
      const fit = await zoomShown(page);
      const start = await onCanvas(page, 600, 400);

      await page.keyboard.down("Space");
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x - 150, start.y - 90, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.up("Space");

      const panned = await canvasPicture(page);

      // Chromium divides a synthetic wheel's turn by the device scale; a real one comes in page pixels.
      const ratio = Number(await page.evaluate("devicePixelRatio"));

      await page.mouse.wheel(-150 * ratio, -90 * ratio);
      await page.waitForTimeout(100);

      const back = await canvasPicture(page);

      await page.keyboard.press("Shift+Digit1");

      const refitted = await canvasPicture(page);

      return (
        [
          zoomed > 100
            ? null
            : `a pinch out must zoom in, the page shows ${zoomed}%`,
          overlaps(toolbar, zoom)
            ? "the zoom buttons must not cover the toolbar"
            : null,
          reset === 100 && stepped === 110
            ? null
            : `⌘0 showed ${reset}% and ⌘= then ${stepped}%, not 100% and 110%`,
          fit === 100 ? null : `⇧1 showed ${fit}%, not 100% for a small sketch`,
          panned === fitted ? "Space and a drag must pan the page" : null,
          back === fitted
            ? null
            : "a scroll as far back must show the page as before the drag",
          refitted === fitted
            ? null
            : "Space and a drag with the pen must not draw",
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-zoomed",
    page: "drawing",
  },
  {
    // A toolbar button clicked gives the keyboard back: Space with a drag pans rather than drawing, while Space on a tool reached with Tab still presses it.
    act: async (page) => {
      await drawStroke(page, 200);
      await page.keyboard.press("Shift+Digit1");
    },
    check: async (page) => {
      const tool = (name: string) =>
        page.getByRole("button", { exact: true, name });

      const before = await canvasPicture(page);

      await tool("Pen").click();

      const start = await onCanvas(page, 500, 300);

      await page.keyboard.down("Space");
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x - 120, start.y - 60, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.up("Space");
      await page.keyboard.press("Shift+Digit1");

      const after = await canvasPicture(page);

      // Any toolbar button clicked does the same: Undo, then Space with a drag, still pans.
      await tool("Undo").click();

      const undone = await canvasPicture(page);

      await page.keyboard.down("Space");
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x - 120, start.y - 60, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.up("Space");
      await page.keyboard.press("Shift+Digit1");

      const afterUndo = await canvasPicture(page);

      await tool("Rectangle").focus();
      await page.keyboard.press("Space");

      const pressedByKey = await tool("Rectangle").getAttribute("aria-pressed");

      // Words being typed close as a tool is clicked, and the tool clicked stays picked.
      await page.keyboard.press("t");
      await clickCanvas(page, 300, 420);
      await page.keyboard.type("Typed");
      await tool("Ellipse").click();

      const pressedAfterText =
        await tool("Ellipse").getAttribute("aria-pressed");

      return (
        [
          after === before
            ? null
            : "Space and a drag after clicking the Pen tool must pan, not draw",
          afterUndo === undone
            ? null
            : "Space and a drag after clicking Undo must pan, not draw",
          pressedByKey === "true"
            ? null
            : "Space on a tool reached by keyboard must pick it",
          pressedAfterText === "true"
            ? null
            : "a tool clicked while typing words must stay picked",
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-tool-click-space",
    page: "drawing",
  },
  {
    // Zoomed on an image, the screenshot moves and grows with the marks and pins on it.
    act: async (page) => {
      await pinchCanvas(page, 700, 300, -10, 8);
    },
    check: async (page) => {
      const mod = await commandKey(page);

      /** The first pin's tip as a share of the image's width and height. */
      const pinOnImage = async () => {
        const image = await page.locator("img").first().boundingBox();
        const pin = await drawingPins(page).first().boundingBox();

        return image === null || pin === null
          ? null
          : {
              width: image.width,
              x: Math.round(
                ((pin.x + pin.width / 2 - image.x) / image.width) * 100
              ),
            };
      };

      const zoomed = await pinOnImage();

      await page.keyboard.press(`${mod}+0`);

      const fitted = await pinOnImage();

      return zoomed !== null &&
        fitted !== null &&
        zoomed.width > fitted.width * 1.3 &&
        Math.abs(zoomed.x - fitted.x) <= 1
        ? null
        : `zoomed, the image and its pin must grow together: ${JSON.stringify({ fitted, zoomed })}`;
    },
    data: { view: drawingView(LOGIN_PINS, false) },
    name: "drawing-annotate-zoomed",
    page: "drawing",
  },
  {
    // Words running off the screenshot's right edge: their corner handle out there grabs that corner, not the one across from it. The drag itself stays on the screenshot, so the words shrink toward their top-left.
    act: async (page) => {
      const mod = await commandKey(page);

      // Zoomed out, so the handle off the screenshot is still in the window.
      for (let notch = 0; notch < 4; notch += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one step after another.
        await page.keyboard.press(`${mod}+-`);
      }

      const image = await page.locator("img").first().boundingBox();
      const perDip = (image?.width ?? 0) / (LOGIN.widthPx / LOGIN.pixelsPerDip);

      await page.keyboard.press("v");
      await page.mouse.click(
        (image?.x ?? 0) + 930 * perDip,
        (image?.y ?? 0) + 572 * perDip
      );
    },
    check: async (page) => {
      const image = await page.locator("img").first().boundingBox();
      const outline = page.locator("[data-selected-mark]");
      const before = await outline.boundingBox();
      const corner = await page.locator('[data-handle="1,1"]').boundingBox();

      if (image === null || before === null || corner === null) {
        return "the words off the screenshot's edge must be selected, with a bottom-right handle";
      }

      const grab = {
        x: corner.x + corner.width / 2,
        y: corner.y + corner.height / 2,
      };

      if (grab.x <= image.x + image.width + 12) {
        return `the handle must sit off the screenshot for this check, at ${JSON.stringify(grab)}`;
      }

      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(before.x + 10, before.y + 10, { steps: 6 });
      await page.mouse.up();

      const after = await outline.boundingBox();

      return after !== null &&
        Math.abs(after.x - before.x) < 2 &&
        Math.abs(after.y - before.y) < 2 &&
        after.width < before.width - 20
        ? null
        : `the corner off the screenshot must scale the words from their top-left: ${JSON.stringify({ after, before })}`;
    },
    data: {
      view: drawingView([], false, [
        {
          at: { x: 900, y: 560 },
          color: "red",
          kind: "text",
          size: 24,
          text: "Off the edge",
        },
      ]),
    },
    name: "drawing-annotate-edge-handle",
    page: "drawing",
  },
  {
    // A click off the screenshot adds nothing: panned out of view, Pin, Pen and Text on the empty page leave the marks as they were, and ⇧P there drops its pin in the screenshot's middle.
    act: async (page) => {
      await keepSavedMarks(page);

      const at = await onCanvas(page, 400, 300);
      // Chromium divides a synthetic wheel's turn by the device scale; a real one comes in page pixels.
      const ratio = Number(await page.evaluate("devicePixelRatio"));

      await page.mouse.move(at.x, at.y);
      await page.mouse.wheel(4000 * ratio, 0);
      await page.waitForTimeout(100);
    },
    check: async (page) => {
      const image = await page.locator("img").first().boundingBox();
      const canvas = await page.locator("canvas").first().boundingBox();

      if (image === null || canvas === null || overlaps(image, canvas)) {
        return `the screenshot must be out of view for this check: it spans ${JSON.stringify(image)} over the page's ${JSON.stringify(canvas)}`;
      }

      await page.keyboard.press("p");
      await clickCanvas(page, 400, 300);
      await page.keyboard.press("x");
      await dragCanvas(page, [300, 200], [500, 320]);
      // The pointer is still off the screenshot, where the drag ended.
      await page.keyboard.press("Shift+P");
      await page.keyboard.press("t");
      await clickCanvas(page, 600, 240);

      const fields = await page
        .getByRole("textbox", { exact: true, name: "Text" })
        .count();

      await page.getByRole("button", { exact: true, name: "Save" }).click();

      const kept = await takeKept(page);

      const expected = {
        marks: KEPT,
        pins: [
          ...LOGIN_PINS.map(({ x, y }) => ({ x, y })),
          // The screenshot's middle, in its pixels.
          { x: LOGIN.widthPx / 2, y: LOGIN.heightPx / 2 },
        ],
        width: LOGIN.widthPx,
      };

      return (
        [
          fields === 0
            ? null
            : "a click with Text off the screenshot must not open a field",
          isDeepStrictEqual(kept, expected)
            ? null
            : `Save kept ${JSON.stringify(kept)}, not the marks as they were and one pin in the screenshot's middle`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: {
      pictureBytes: true,
      view: drawingView(LOGIN_PINS, false, KEPT),
    },
    name: "drawing-annotate-off-image",
    page: "drawing",
  },
  {
    // A scroll or ⌘= while a handle is held leaves the view where it is, so the box grows only by the pointer's own move; let go, a scroll pans again.
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
    },
    check: async (page) => {
      const mod = await commandKey(page);
      const outline = page.locator("[data-selected-mark]");
      const before = await outline.boundingBox();
      const corner = await page.locator('[data-handle="1,1"]').boundingBox();

      if (before === null || corner === null) {
        return "the box just drawn must be selected, with a bottom-right handle";
      }

      const grab = {
        x: corner.x + corner.width / 2,
        y: corner.y + corner.height / 2,
      };

      // Chromium divides a synthetic wheel's turn by the device scale; a real one comes in page pixels.
      const ratio = Number(await page.evaluate("devicePixelRatio"));

      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + 10, grab.y + 10, { steps: 2 });
      await page.mouse.wheel(200 * ratio, 0);
      await page.keyboard.press(`${mod}+=`);
      await page.waitForTimeout(100);
      await page.mouse.move(grab.x + 11, grab.y + 10);
      await page.mouse.up();

      const held = await zoomShown(page);
      const after = await outline.boundingBox();

      await page.mouse.wheel(200 * ratio, 0);
      await page.waitForTimeout(100);

      const panned = await outline.boundingBox();

      return (
        [
          after !== null &&
          held === 100 &&
          Math.abs(after.width - before.width - 11) < 3 &&
          Math.abs(after.height - before.height - 10) < 3
            ? null
            : `a scroll and ⌘= with the handle held must leave the view at 100% and grow the box only by the pointer's 11 × 10 px: it showed ${held}%, ${JSON.stringify({ after, before })}`,
          after !== null &&
          panned !== null &&
          Math.abs(after.x - 200 - panned.x) < 2
            ? null
            : `let go, a scroll must pan the page again: the box went from ${JSON.stringify(after)} to ${JSON.stringify(panned)}`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-resize-scroll-held",
    page: "drawing",
  },
  {
    // As in Excalidraw, a pen stroke has a box's eight handles: a corner scales it, its stroke as wide as before.
    act: async (page) => {
      await drawStroke(page, 200);
      await page.keyboard.press("v");
      await page.mouse.click(260, 220);
    },
    check: async (page) => {
      const handles = await page.locator("[data-handle]").count();
      const outline = page.locator("[data-selected-mark]");
      const before = await outline.boundingBox();
      const corner = await page.locator('[data-handle="1,1"]').boundingBox();

      if (handles !== 8 || before === null || corner === null) {
        return `a selected pen stroke showed ${handles} handles, not 8`;
      }

      const grab = {
        x: corner.x + corner.width / 2,
        y: corner.y + corner.height / 2,
      };

      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + 120, grab.y + 40, { steps: 6 });
      await page.mouse.up();

      const after = await outline.boundingBox();

      return after !== null &&
        Math.abs(after.width - before.width - 120) < 3 &&
        Math.abs(after.height - before.height - 40) < 3
        ? null
        : `dragging its corner must grow the stroke by the drag: ${JSON.stringify({ after, before })}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-resize-pen",
    page: "drawing",
  },
  {
    // Selected text has four corner handles; a corner drag scales its words from the opposite corner.
    act: async (page) => {
      await typeText(page, 300, 260, "Resize me");
    },
    check: async (page) => {
      const handles = await attributes(page, "[data-handle]", "data-handle");
      const outline = page.locator("[data-selected-mark]");
      const before = await outline.boundingBox();
      const corner = await page.locator('[data-handle="1,1"]').boundingBox();

      if (handles.length !== 4 || before === null || corner === null) {
        return `selected text showed handles ${JSON.stringify(handles)}, not its four corners`;
      }

      const grab = {
        x: corner.x + corner.width / 2,
        y: corner.y + corner.height / 2,
      };

      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      // The words' own box: the outline stands 6 px off it on every side.
      const words = { height: before.height - 12, width: before.width - 12 };

      await page.mouse.move(grab.x + words.width, grab.y + words.height, {
        steps: 6,
      });
      await page.mouse.up();

      const after = await outline.boundingBox();

      // Twice as large, within a few pixels of how the face measures, and still from the same top-left corner.
      return after !== null &&
        Math.abs(after.x - before.x) < 2 &&
        Math.abs(after.y - before.y) < 2 &&
        Math.abs((after.height - 12) / words.height - 2) < 0.1 &&
        Math.abs((after.width - 12) / words.width - 2) < 0.1
        ? null
        : `dragging a corner must scale the text from the opposite one: ${JSON.stringify({ after, before })}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-resize-text",
    page: "drawing",
  },
  {
    // Just wider than where the buttons draw smaller: the widest the toolbar gets for its window.
    check: toolbarFits,
    data: { view: BLANK_DRAWING },
    name: "drawing-saved-colors-wide-buttons",
    page: "drawing",
    storage: SAVED_COLORS,
    width: 721,
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowUp");
    },
    check: async (page) => {
      const swatch = await page
        .locator("[aria-label='Custom Colour'][aria-haspopup]")
        .boundingBox();

      const popover = await colorPicker(page).boundingBox();
      const { drawnInk, edge } = await boxInk(page);

      const handles = await page.locator("[data-handle]").count();

      return (
        [
          popover !== null &&
          swatch !== null &&
          popover.y + popover.height <= swatch.y
            ? null
            : `the colour picker must open above its swatch, at ${JSON.stringify(popover)}`,
          drawnInk
            ? null
            : `moving in the picker must not restyle the box before it is chosen, drew ${JSON.stringify(edge)}`,
          handles > 0
            ? null
            : "the box must stay selected while the picker is open",
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-custom-color",
    page: "drawing",
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await hexField(page).fill("#7C3AED");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const open = await colorPicker(page).isVisible();
      const edge = await inkDown(page, 320, 190, 210);

      const pressed = await attributes(
        page,
        "[aria-pressed=true]",
        "aria-label"
      );

      const saved = await savedSwatches(page);

      await page.getByRole("button", { exact: true, name: "Save" }).click();

      const { marks } = await takeKept(page);

      return (
        [
          open ? "Return must close the colour picker" : null,
          near(edge.color, "#7c3aed")
            ? null
            : `Return must restyle the selected box in the colour, it drew ${JSON.stringify(edge)}`,
          isDeepStrictEqual(pressed, ["Select", "Custom Colour"])
            ? null
            : `the toolbar must press Custom Colour, it pressed ${JSON.stringify(pressed)}`,
          saved.length === 0
            ? null
            : `choosing a colour must not save it unasked, saved ${JSON.stringify(saved)}`,
          z
            .tuple([
              z.object({
                color: z.literal("blue"),
                customColor: z.literal("#7c3aed"),
              }),
            ])
            .safeParse(marks).success
            ? null
            : `Save must keep the colour beside its nearest preset, kept ${JSON.stringify(marks)}`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-custom-color-return",
    page: "drawing",
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await hexField(page).fill("#EA580C");
      await page.getByRole("button", { name: "Save Colour" }).click();
    },
    check: async (page) => {
      const inPicker = await pickerSwatches(page);

      const toggle = await page
        .getByRole("button", { name: "Remove from Saved" })
        .count();

      await page.keyboard.press("Enter");

      const swatches = await savedSwatches(page);
      const stored = await storedColors(page);

      const pressed = await attributes(
        page,
        "[role=toolbar] [aria-pressed=true]",
        "aria-label"
      );

      return (
        [
          isDeepStrictEqual(inPicker, ["Saved Colour #EA580C"]) && toggle === 1
            ? null
            : `Save Colour must add the colour to the picker's saved colours and turn into Remove from Saved, showed ${JSON.stringify(inPicker)}`,
          isDeepStrictEqual(swatches, ["Saved Colour #EA580C"]) &&
          isDeepStrictEqual(stored, ["#ea580c"])
            ? null
            : `the saved colour must join the toolbar and storage, showed ${JSON.stringify(swatches)}, stored ${JSON.stringify(stored)}`,
          isDeepStrictEqual(pressed, ["Select", "Saved Colour #EA580C"])
            ? null
            : `Return must choose it and press its swatch, pressed ${JSON.stringify(pressed)}`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-save-color",
    page: "drawing",
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await hexField(page).fill("#ea580c");
    },
    check: async (page) => {
      const save = page.getByRole("button", { name: "Save Colour" });
      const disabled = await save.isDisabled();

      const hint = await page
        .getByText("Three colours are saved. Remove one to save another.")
        .isVisible();

      return disabled && hint
        ? null
        : `with three saved, Save Colour must be off and say why: disabled ${disabled}, hint ${hint}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-save-color-full",
    page: "drawing",
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await colorPicker(page)
        .getByRole("button", { name: "Saved Colour #0D9488" })
        .click();
      await page.getByRole("button", { name: "Remove from Saved" }).hover();
      await page.getByRole("tooltip").waitFor();
    },
    check: async (page) => {
      const tip = await page.getByRole("tooltip").textContent();

      return tip?.includes("Remove from Saved") === true
        ? null
        : `pointing at the bookmark must say what it does, it said ${JSON.stringify(tip)}`;
    },
    data: { view: BLANK_DRAWING },
    keepPointer: true,
    name: "drawing-save-color-tooltip",
    page: "drawing",
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await colorPicker(page)
        .getByRole("button", { name: "Saved Colour #0D9488" })
        .click();
    },
    check: async (page) => {
      const field = await hexField(page).inputValue();

      await page.getByRole("button", { name: "Remove from Saved" }).click();

      const inPicker = await pickerSwatches(page);
      const swatches = await savedSwatches(page);
      const stored = await storedColors(page);
      const open = await colorPicker(page).isVisible();

      return (
        [
          field === "#0d9488"
            ? null
            : `a saved colour in the picker must move the picker to it, the field read ${field}`,
          isDeepStrictEqual(inPicker, [
            "Saved Colour #7C3AED",
            "Saved Colour #1E1B4B",
          ]) &&
          isDeepStrictEqual(swatches, inPicker) &&
          isDeepStrictEqual(stored, ["#7c3aed", "#1e1b4b"])
            ? null
            : `Remove from Saved must drop teal everywhere, picker ${JSON.stringify(inPicker)}, toolbar ${JSON.stringify(swatches)}, stored ${JSON.stringify(stored)}`,
          open ? null : "removing a saved colour must leave the picker open",
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-unsave-color",
    page: "drawing",
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await page
        .getByRole("button", { exact: true, name: "Saved Colour #0D9488" })
        .click();
    },
    check: async (page) => {
      const edge = await inkDown(page, 320, 190, 210);

      const pressed = await attributes(
        page,
        "[aria-pressed=true]",
        "aria-label"
      );

      return near(edge.color, "#0d9488") &&
        isDeepStrictEqual(pressed, ["Select", "Saved Colour #0D9488"])
        ? null
        : `a saved colour must restyle the selected box and be pressed, drew ${JSON.stringify(edge)}, pressed ${JSON.stringify(pressed)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-saved-colors",
    page: "drawing",
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await page
        .getByRole("button", { exact: true, name: "Saved Colour #0D9488" })
        .click({ button: "right" });
      await page.getByRole("menuitem", { name: "Remove from Saved" }).waitFor();
    },
    check: async (page) => {
      const heldWhileOpen = await page.locator("[data-handle]").count();

      await page.getByRole("menuitem", { name: "Remove from Saved" }).click();
      await page.waitForTimeout(200);

      const swatches = await savedSwatches(page);
      const stored = await storedColors(page);
      const held = await page.locator("[data-handle]").count();

      return (
        [
          isDeepStrictEqual(swatches, [
            "Saved Colour #7C3AED",
            "Saved Colour #1E1B4B",
          ]) && isDeepStrictEqual(stored, ["#7c3aed", "#1e1b4b"])
            ? null
            : `Remove from Saved must remove teal and keep the rest in place, showed ${JSON.stringify(swatches)}, stored ${JSON.stringify(stored)}`,
          heldWhileOpen > 0 && held > 0
            ? null
            : `the box must stay selected through the menu, ${heldWhileOpen} handles while open, ${held} after`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-saved-color-remove",
    page: "drawing",
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await page.keyboard.press("r");
      await dragCanvas(page, [200, 200], [440, 340]);
      await page
        .getByRole("button", { exact: true, name: "Saved Colour #0D9488" })
        .click({ button: "right" });
      await page.getByRole("menuitem", { name: "Remove from Saved" }).waitFor();
      await page.keyboard.press("Delete");
      await page.keyboard.press("Backspace");
    },
    check: async (page) => {
      const told = await menuSignal(page);
      const selected = await page.locator("[data-selected-mark]").count();

      const open = await page
        .getByRole("menuitem", { name: "Remove from Saved" })
        .isVisible();

      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);

      const toldClosed = await menuSignal(page);

      return (
        [
          toldClosed === false
            ? null
            : `main must hear the swatch menu closed, told ${String(toldClosed)}`,
          selected === 1 && open
            ? null
            : `Delete and Backspace in the swatch menu must leave the selected box alone: ${selected} selected, menu open ${open}`,
          told === true
            ? null
            : `main must hear the swatch menu is open, so it holds back Undo, told ${String(told)}`,
        ]
          .filter((problem) => problem !== null)
          .join("; ") || null
      );
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-saved-color-menu-keys",
    page: "drawing",
    platforms: ["macos"],
    storage: SAVED_COLORS,
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      // Switching to another app to copy a hex value, then back.
      await page.evaluate(() => {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      });
      await hexField(page).fill("#7c3aed");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const edge = await inkDown(page, 320, 190, 210);

      return near(edge.color, "#7c3aed")
        ? null
        : `leaving the window while the picker is open must keep the box it colours, it drew ${JSON.stringify(edge)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-custom-color-blur",
    page: "drawing",
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await hexField(page).fill("#7c3aed");
      await page.keyboard.press("Enter");
      await page.getByRole("button", { exact: true, name: "Red" }).click();
    },
    check: async (page) => {
      const red = (await isDark(page)) ? "#f87171" : "#dc2626";
      const edge = await inkDown(page, 320, 190, 210);

      await page.getByRole("button", { exact: true, name: "Save" }).click();

      const { marks } = await takeKept(page);

      return near(edge.color, red) &&
        z
          .tuple([
            z.strictObject({ ...KeptBoxSchema.shape, color: z.literal("red") }),
          ])
          .safeParse(marks).success
        ? null
        : `a preset after a custom colour must restyle the box and drop the custom colour, drew ${JSON.stringify(edge)}, kept ${JSON.stringify(marks)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-custom-color-then-preset",
    page: "drawing",
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Escape");
    },
    check: async (page) => {
      const open = await colorPicker(page).isVisible();
      const { drawnInk, edge } = await boxInk(page);

      const swatches = await savedSwatches(page);

      return !open && drawnInk && swatches.length === 0
        ? null
        : `Escape must close the picker and leave the box and the toolbar as they were: open ${open}, drew ${JSON.stringify(edge)}, saved ${JSON.stringify(swatches)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-custom-color-escape",
    page: "drawing",
  },
  {
    act: async (page) => {
      await pickInkForBox(page);
      await page.keyboard.press("ArrowRight");
      await hexField(page).fill("#7c3");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const openAfterReturn = await colorPicker(page).isVisible();

      await page.mouse.click(40, 40);
      await page.waitForTimeout(300);

      const open = await colorPicker(page).isVisible();
      const { drawnInk, edge } = await boxInk(page);

      return openAfterReturn && !open && drawnInk
        ? null
        : `hex text that isn't a colour must keep the picker open on Return and choose nothing when clicked away: open after Return ${openAfterReturn}, open after the click ${open}, drew ${JSON.stringify(edge)}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-custom-color-invalid",
    page: "drawing",
  },
  {
    act: async (page) => {
      await page.keyboard.press("t");
      await clickCanvas(page, 300, 300);
      await page.keyboard.type("Fix this");
      await page
        .getByRole("button", { exact: true, name: "Custom Colour" })
        .click();
      await hexField(page).fill("#7c3aed");
      await page.keyboard.press("Enter");
    },
    check: async (page) => {
      const field = await page
        .getByRole("textbox", { exact: true, name: "Text" })
        .count();

      return field === 0 && (await canvasHas(page, "#7c3aed"))
        ? null
        : `a colour picked while typing must keep the words and draw them in it: text field still open ${field > 0}`;
    },
    data: { view: BLANK_DRAWING },
    name: "drawing-custom-color-text",
    page: "drawing",
  },
  {
    check: async (page) =>
      (await canvasHas(page, "#7c3aed"))
        ? null
        : "a kept box in a custom colour must open in that colour, not its preset",
    data: {
      view: {
        ...BLANK_DRAWING,
        marks: [
          {
            color: "blue",
            customColor: "#7c3aed",
            from: { x: 100, y: 100 },
            kind: "rect",
            to: { x: 400, y: 260 },
            width: 3,
          },
        ],
      },
    },
    name: "drawing-custom-color-reopen",
    page: "drawing",
  },
  {
    // Round 13: a lock that ends a stroke still held, then lifts, leaves it ended: moving on and letting go add nothing, and one ⌘Z clears it.
    act: async (page) => {
      await page.evaluate(
        "globalThis.__blank = document.querySelector('canvas').toDataURL()"
      );
      await dragCanvas(page, [200, 200], [320, 260], false);

      for (const quitting of [true, false]) {
        // oxlint-disable-next-line no-await-in-loop -- lock, then unlock.
        await page.evaluate(
          `globalThis.__emit("view", ${JSON.stringify({ ...BLANK_DRAWING, quitting })})`
        );
        // oxlint-disable-next-line no-await-in-loop -- each push renders before the next.
        await page.waitForTimeout(100);
      }
    },
    check: async (page) => {
      const mod = await commandKey(page);
      const ended = await canvasPicture(page);
      const further = await onCanvas(page, 440, 330);

      await page.mouse.move(further.x, further.y, { steps: 6 });
      await page.mouse.up();

      const after = await canvasPicture(page);

      await page.keyboard.press(`${mod}+z`);

      const undone = await canvasPicture(page);
      const blank = String(await page.evaluate("globalThis.__blank"));

      if (after !== ended) {
        return "moving on and letting go after the lock lifted changed the drawing";
      }

      return undone === blank
        ? null
        : "one ⌘Z after the lock did not leave the page blank";
    },
    data: { view: BLANK_DRAWING },
    keepPointer: true,
    name: "drawing-lock-lifts-mid-stroke",
    page: "drawing",
  },
  {
    // Every release, newest first: what's new and improved lead, fixes and security under them.
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "Version 0.2.0"),
        async (on) => await showsText(on, "Version 0.1.22"),
        async (on) => await showsText(on, "Installed"),
        async (on) => await showsText(on, "Safer Double Shift"),
        async (on) => {
          const kinds = await on
            .locator("[aria-label='Version 0.2.0'] [data-change-kind]")
            .evaluateAll((all) => all.map((each) => each.dataset.changeKind));

          return kinds.join(",") === "feature,security"
            ? null
            : `the changes must lead with features (${kinds.join(",")})`;
        },
      ]),
    data: {
      view: { current: "0.2.0", releases: WHATS_NEW_RELEASES },
    },
    name: "changelog",
    page: "changelog",
  },
  {
    check: async (page) => await showsText(page, "No release notes yet."),
    data: { view: { current: "0.2.0", releases: [] } },
    name: "changelog-empty",
    page: "changelog",
  },
  {
    // The archive page shares the shelf's card parts: a module that needs the shelf's own bridge left this window blank.
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "Book the movers for Monday"),
        async (on) =>
          (await on.getByRole("heading", { name: "Today" }).isVisible()) &&
          (await on.getByRole("heading", { name: "Yesterday" }).isVisible())
            ? null
            : "the cards should be grouped under Today and Yesterday",
        async (on) =>
          (await on
            .getByRole("textbox", { name: "Search archive" })
            .isVisible())
            ? null
            : "no search field “Search archive”",
        async (on) => {
          const meta = await archiveCard(on, 16)
            .locator("[data-archive-meta]")
            .textContent();

          return meta.startsWith("From Inbox")
            ? null
            : "a card should say which section it came from";
        },
        async (on) => {
          const badges = await archiveCard(on, 11)
            .locator("[data-badges]")
            .boundingBox();

          const meta = await archiveCard(on, 11)
            .locator("[data-archive-meta]")
            .boundingBox();

          return badges !== null &&
            meta !== null &&
            badges.y < meta.y + meta.height &&
            meta.y < badges.y + badges.height
            ? null
            : "a card's badges should share the line with where it came from";
        },
        async (on) =>
          (await on.getByRole("checkbox").count()) === 0
            ? null
            : "an archived card has no checkbox to tick",
        async (on) =>
          (await on.getByRole("button", { name: "Upload test" }).count()) === 0
            ? null
            : "an item still on the shelf shows in the Archive",
      ]),
    data: { view: archiveView() },
    name: "archive",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await page.getByRole("button", { name: /^Rieder’s quote/u }).click();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) =>
          await showsText(on, "Tell Marco the cap needs CHF 260 more"),
        async (on) =>
          (await archiveCard(on, 10).getByRole("checkbox").count()) === 0
            ? null
            : "an open archived card's steps can't be ticked",
        async (on) =>
          (await archiveCard(on, 10)
            .getByRole("button", { name: "Restore" })
            .evaluate(
              // Its wrapper fades it in on hover and focus.
              (button) =>
                getComputedStyle(button.parentElement ?? button).opacity
            )) === "1"
            ? null
            : "the open card shows Restore",
        contrastCheck({
          description: "[data-archive-item] [data-archive-open] ~ div p",
          "meta line": "[data-archive-item] [data-archive-meta]",
          "step text":
            "[data-archive-item] ul[aria-label='Next steps'] li > span:last-child",
          words: "[data-archive-item] [data-archive-open]",
        }),
      ]),
    data: { view: archiveView() },
    name: "archive-open-text",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // An archived code item's tooltip says what its click does, as the shelf's does: Code opens a file by its address, and a file no address opens as itself is shown in its folder.
    check: async (page) =>
      await firstProblem(page, [
        archiveSourceSays(761, /\nOpen in Code$/u),
        archiveSourceSays(762, /\nShow in (?:Finder|Folder)$/u),
        archiveSourceSays(763, /\nShow in (?:Finder|Folder)$/u),
      ]),
    data: { view: archiveView(CODE_ARCHIVED_DOC) },
    name: "archive-code-source",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // A closed archived card shows captured code as the shelf's closed row does: one block of code, every line's indentation kept.
    check: async (page) => await snippetChecks(archiveCard(page, 760), false),
    data: { view: archiveView(SNIPPET_ARCHIVED_DOC) },
    name: "archive-code-closed",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // Open, the card shows the code whole: a long line wraps and nothing scrolls sideways.
    act: async (page) => {
      await openArchiveCard(page, 760);
    },
    check: async (page) => await snippetChecks(archiveCard(page, 760), true),
    data: { view: archiveView(SNIPPET_ARCHIVED_DOC) },
    name: "archive-code-open",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // An open file card keeps its title and file name clear of Restore and ⋯, which stay over its corner.
    act: async (page) => {
      await openArchiveCard(page, 13);
    },
    check: async (page) => {
      const covered = await page.evaluate(`(() => {
        const card = document.querySelector('[data-archive-item="${uuid(13)}"]');
        const bar = card.querySelector("[data-archive-more]").parentElement.getBoundingClientRect();
        const words = document.createTreeWalker(card.querySelector("[data-archive-open]"), NodeFilter.SHOW_TEXT);
        const hits = [];

        while (words.nextNode()) {
          const box = words.currentNode.parentElement.getBoundingClientRect();
          const range = document.createRange();

          range.selectNodeContents(words.currentNode);

          for (const line of range.getClientRects()) {
            // A truncated name shows only what fits in its own box.
            const right = Math.min(line.right, box.right);

            if (right > bar.left && line.left < bar.right && line.bottom > bar.top && line.top < bar.bottom) {
              hits.push(words.currentNode.textContent);
            }
          }
        }

        return hits.join(" | ");
      })()`);

      return covered === ""
        ? null
        : `Restore and ⋯ cover the open file card's words: ${String(covered)}`;
    },
    data: { view: archiveView(LONG_FILE_ARCHIVED_DOC) },
    name: "archive-open-file-long-title",
    page: "archive",
  },
  {
    act: async (page) => {
      await page
        .getByRole("button", {
          name: /Login screen: three things to fix before release/u,
        })
        .click();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "Title too close to the field"),
        async (on) =>
          (await archiveCard(on, 11)
            .locator("[data-archive-open] span[style*='--pin-x']")
            .count()) === 3
            ? null
            : "the open picture shows its three pins",
      ]),
    data: { view: archiveView() },
    name: "archive-open-image",
    page: "archive",
  },
  {
    act: async (page) => {
      await page.getByRole("button", { name: /Login screen/u }).click();
    },
    check: async (page) => {
      const off = await page.evaluate(() => {
        const image = document.querySelector("[data-archive-open] img");

        const pins = [
          ...document.querySelectorAll(
            "[data-archive-open] span[style*='--pin-x']"
          ),
        ];

        if (!(image instanceof HTMLImageElement) || pins.length === 0) {
          return ["no open picture with pins"];
        }

        const box = image.getBoundingClientRect();

        return pins.flatMap((pin, index) => {
          if (!(pin instanceof HTMLElement) || pin.offsetParent === null) {
            return [`pin ${index + 1} is not placed`];
          }

          const parent = pin.offsetParent.getBoundingClientRect();
          const x = parent.left + pin.offsetLeft;
          const y = parent.top + pin.offsetTop;

          const wantX =
            box.left + (index === 0 ? 1100 / 1200 : 100 / 1200) * box.width;

          const wantY =
            box.top + (index === 0 ? 300 / 1920 : 1800 / 1920) * box.height;

          return Math.abs(x - wantX) > 1 || Math.abs(y - wantY) > 1
            ? [`pin ${index + 1} is ${Math.round(x - wantX)}px off its point`]
            : [];
        });
      });

      return off.length === 0 ? null : off.join("; ");
    },
    data: { view: archiveView(TALL_ARCHIVED_DOC) },
    name: "archive-tall-image-pins",
    page: "archive",
  },
  {
    // Closed, as the shelf's closed row: two lines of words, the picture at the end with +1 for the file.
    check: async (page) =>
      await firstProblem(page, [
        archiveEntryProblem,
        async (on) =>
          (await archiveCard(on, 1400).getByText("+1").count()) === 1
            ? null
            : "the closed card's picture counts the file it leaves for the open card",
      ]),
    data: { view: archiveView(ENTRY_ARCHIVED_DOC) },
    name: "archive-entry",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // Open: the words whole, the picture large with its pin, then the file as a tile beside its name.
    act: async (page) => {
      await openArchiveCard(page, 1400);
    },
    check: async (page) =>
      await firstProblem(page, [
        archiveEntryProblem,
        async (on) =>
          (await archiveCard(on, 1400)
            .locator("[data-archive-open] span[style*='--pin-x']")
            .count()) === 1
            ? null
            : "the open card's picture shows its pin",
        async (on) =>
          (await archiveCard(on, 1400)
            .getByRole("list", { name: "Attachments" })
            .getByText(ENTRY_FILE)
            .count()) === 1
            ? null
            : "the open card lists the file by its name",
      ]),
    data: { view: archiveView(ENTRY_ARCHIVED_DOC) },
    name: "archive-entry-open",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // The pointer stays on the card, so its Restore and ⋯ show as they do under it.
    act: async (page) => {
      await archiveCard(page, 12).hover();
    },
    check: async (page) =>
      await firstProblem(page, [
        async (on) =>
          (await archiveCard(on, 12)
            .getByRole("button", { name: "Restore" })
            .evaluate(
              // Its wrapper fades it in on hover and focus.
              (button) =>
                getComputedStyle(button.parentElement ?? button).opacity
            )) === "1"
            ? null
            : "hovering a card shows its Restore",
        async (on) =>
          (await archiveCard(on, 13)
            .getByRole("button", { name: "Restore" })
            .evaluate(
              // Its wrapper fades it in on hover and focus.
              (button) =>
                getComputedStyle(button.parentElement ?? button).opacity
            )) === "0"
            ? null
            : "a card the pointer is not on keeps Restore out of sight",
        contrastCheck({
          Restore: `[data-archive-item="${uuid(12)}"] button[aria-label=Restore]`,
        }),
      ]),
    data: { view: archiveView() },
    keepPointer: true,
    name: "archive-hover-restore",
    page: "archive",
  },
  {
    // ↓ from nowhere reaches the first card, ↓ again the next; Return opens it; Restore shows on the focused card.
    act: async (page) => {
      await archiveDownTo(page, 10);
      await page.keyboard.press("ArrowDown");
    },
    check: async (page) => {
      const second = archiveCard(page, 11);

      const onSecond = await second.evaluate((card) =>
        card.contains(document.activeElement)
      );

      if (!onSecond) {
        return "↓↓ should put the keyboard on the second card";
      }

      if (
        (await second.getByRole("button", { name: "Restore" }).evaluate(
          // Its wrapper fades it in on hover and focus.
          (button) => getComputedStyle(button.parentElement ?? button).opacity
        )) !== "1"
      ) {
        return "the focused card shows its Restore";
      }

      await page.keyboard.press("Enter");

      if (!(await page.getByText("Title too close to the field").isVisible())) {
        return "Return should open the focused card";
      }

      await page.keyboard.press("ArrowUp");

      return (await archiveCard(page, 10)
        .getByText("Tell Marco the cap needs CHF 260 more")
        .isVisible()) &&
        (await page.locator("[data-archive-open]").count()) === 1
        ? null
        : "↑ with a card open should open the card above instead";
    },
    data: { view: archiveView() },
    name: "archive-focus-restore",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // With one card open, Escape on another card's menu hands the keyboard back to that card: ⌘C copies it, not the open one.
    act: async (page) => {
      await openArchiveCard(page, 10);
      await archiveCard(page, 12).getByRole("button", { name: "More" }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menu").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("menu").waitFor({ state: "detached" });
      await page.waitForTimeout(100);
    },
    check: async (page) => {
      await page.evaluate(`globalThis.__emit("command", { kind: "copy" })`);

      const sent = await calls(page);

      const copied = sent
        .filter((each) => each.call === "copy")
        .map((each) => each.arg);

      if (!isDeepStrictEqual(copied, [uuid(12)])) {
        return `⌘C after Escape on a card's menu should copy that card, copied ${JSON.stringify(copied)}`;
      }

      // Restore from the menu still hands the keyboard to the card after it.
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Restore" }).click();
      await page.getByRole("menu").waitFor({ state: "detached" });
      await page.waitForTimeout(100);

      return (await archiveCard(page, 13).evaluate((card) =>
        card.contains(document.activeElement)
      ))
        ? null
        : "Restore from a card's menu should put the keyboard on the next card";
    },
    data: { view: archiveView() },
    name: "archive-menu-escape",
    page: "archive",
  },
  {
    // While a dismissed menu fades out, the keys are already the card's: ⌘C the moment main lets it through copies the menu's card, and Return can't choose Restore.
    act: async (page) => {
      await openArchiveCard(page, 10);
      await archiveCard(page, 12).getByRole("button", { name: "More" }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menu").waitFor();
    },
    check: async (page) => {
      await page.keyboard.press("Escape");
      await page.waitForFunction("globalThis.__menuOpen.at(-1) === false");
      await page.evaluate(`globalThis.__emit("command", { kind: "copy" })`);

      const afterEscape = await calls(page);

      const copied = afterEscape
        .filter((each) => each.call === "copy")
        .map((each) => each.arg);

      if (!isDeepStrictEqual(copied, [uuid(12)])) {
        return `⌘C as a dismissed menu fades should copy its card, copied ${JSON.stringify(copied)}`;
      }

      await page.getByRole("menu").waitFor({ state: "detached" });
      await archiveCard(page, 12).getByRole("button", { name: "More" }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menu").waitFor();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);

      const afterReturn = await calls(page);

      const sent = afterReturn
        .filter((each) => each.call === "apply")
        .map((each) => JSON.stringify(each.arg));

      if (sent.length > 0) {
        return `Return as a dismissed menu fades should not choose from it, sent ${sent.join(", ")}`;
      }

      // That Return opened the menu again, over the one still fading: it takes the keyboard, and Down moves within it.
      await page.keyboard.press("ArrowDown");

      const onItem =
        (await page.evaluate(
          `document.activeElement?.getAttribute("role") === "menuitem"`
        )) === true;

      return onItem && (await page.getByRole("menu").isVisible())
        ? null
        : "a menu reopened as it fades should take the keyboard, so Down moves to its first item";
    },
    data: { view: archiveView() },
    name: "archive-menu-fade",
    page: "archive",
  },
  {
    // A key typed in Search finds the card with the keyboard in one step, not one lookup per card.
    act: async (page) => {
      await page.getByRole("textbox", { name: "Search archive" }).click();
      await page.evaluate(`{
        globalThis.__lookups = 0;

        for (const name of ["querySelector", "querySelectorAll"]) {
          const original = Document.prototype[name];

          Document.prototype[name] = function count(selectors) {
            globalThis.__lookups += 1;

            return original.call(this, selectors);
          };
        }
      }`);
      await page.keyboard.press("r");
    },
    check: async (page) => {
      const lookups = Number(await page.evaluate("globalThis.__lookups"));

      return lookups < ARCHIVED_AT.size
        ? null
        : `one key in Search looked up the document ${lookups} times, once per card`;
    },
    data: { view: archiveView() },
    name: "archive-search-lookups",
    page: "archive",
  },
  {
    // ↓ from Search goes to the first card, whichever card was open.
    act: async (page) => {
      await archiveCard(page, 11).locator("[data-archive-toggle]").click();
      await page.getByRole("textbox", { name: "Search archive" }).click();
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(100);
    },
    check: async (page) =>
      (await archiveCard(page, 10).evaluate((card) =>
        card.contains(document.activeElement)
      ))
        ? null
        : "↓ from Search should put the keyboard on the first card",
    data: { view: archiveView() },
    name: "archive-search-down",
    page: "archive",
  },
  {
    act: async (page) => {
      await archiveCard(page, 12).hover();
      await archiveCard(page, 12).getByRole("button", { name: "More" }).click();
    },
    check: async (page) => {
      const items = await page.getByRole("menuitem").allInnerTexts();
      const names = items.map((text) => text.split("\n")[0]?.trim());

      if (!isDeepStrictEqual(names, ["Restore", "Copy", "Delete…"])) {
        return `the card's menu should be Restore, Copy, Delete…, not ${names.join(", ")}`;
      }

      return (await page.locator("[role=menuitem] svg").count()) === 0
        ? null
        : "menus have no icons";
    },
    data: { view: archiveView() },
    keepPointer: true,
    name: "archive-item-menu",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // Delete asks first; only Delete in the dialog removes the item, and Undo is offered.
    act: async (page) => {
      await archiveCard(page, 12).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Delete…" }).click();
    },
    check: async (page) => {
      const dialog = page.getByRole("alertdialog");

      if (!(await dialog.getByText("Delete this item?").isVisible())) {
        return "Delete should ask first";
      }

      const asked = await calls(page);

      if (asked.some((each) => each.call === "apply")) {
        return "nothing is deleted before the answer";
      }

      await dialog.getByRole("button", { name: "Delete" }).click();

      const answered = await calls(page);

      const removed = answered
        .filter((each) => each.call === "apply")
        .map((each) => JSON.stringify(each.arg));

      return isDeepStrictEqual(removed, [
        JSON.stringify({ id: uuid(12), type: "remove" }),
      ])
        ? null
        : `Delete should remove the one card, sent ${removed.join(", ")}`;
    },
    data: { view: archiveView() },
    name: "archive-delete-confirm",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // ⌫ on the focused card asks too.
    act: async (page) => {
      await archiveDownTo(page, 10);
      await page.keyboard.press("Backspace");
    },
    check: async (page) =>
      (await page
        .getByRole("alertdialog")
        .getByText(/^“Rieder’s quote/u)
        .isVisible())
        ? null
        : "⌫ should ask to delete the focused card",
    data: { view: archiveView() },
    name: "archive-delete-key",
    page: "archive",
  },
  {
    // The Archive's Delete notice reads on one line, as the shelf's does.
    act: async (page) => {
      await archiveDownTo(page, 10);
      await page.keyboard.press("Backspace");
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Delete" })
        .click();
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) =>
      await undoNoticeOnOneLine(page, "Deleted “Rieder’s quote", true),
    data: { view: archiveView() },
    name: "archive-delete-undo",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // Code whose words look like HTML still names itself in the Delete notice.
    act: async (page) => {
      await archiveDownTo(page, 760);
      await page.keyboard.press("Backspace");
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Delete" })
        .click();
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) => {
      const said = await page
        .locator("[data-sonner-toast] [data-title]")
        .first()
        .textContent();

      return said.startsWith("Deleted “<Button")
        ? null
        : `the notice must name the code, not say “${said}”`;
    },
    data: {
      view: archiveView({
        ...DOC,
        items: [
          {
            ...snippetMac,
            archivedAt: archivedFirst,
            text: '<Button variant="quiet" />',
          },
        ],
      }),
    },
    name: "archive-delete-undo-code",
    page: "archive",
  },
  {
    // Code from an editor the user added names itself in the Delete notice too.
    act: async (page) => {
      await select(page, 760);
      await item(page, 760).locator("[data-row-keys]").first().focus();
      await page.keyboard.press("Backspace");
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) => {
      const said = await page
        .locator("[data-sonner-toast] [data-title]")
        .first()
        .textContent();

      return said.startsWith("Deleted “<Button")
        ? null
        : `the notice must name the code, not say “${said}”`;
    },
    data: {
      view: {
        ...codeView({
          ...codeItem("Fancy Editor", "recall.ts - inset-shelf", null),
          text: '<Button variant="quiet" />',
        }),
        // An editor the user added, read as Cursor is: file, then project.
        editors: [
          {
            apps: ["Fancy Editor"],
            document: null,
            open: null,
            title: ["file", "project"],
          },
        ],
      },
    },
    name: "shelf-delete-undo-added-editor-code",
    page: "shelf",
  },
  {
    // In the Archive too, code from an editor the user added reads as code on its card and names itself in the Delete notice.
    act: async (page) => {
      await archiveDownTo(page, 760);
      await page.keyboard.press("Backspace");
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Delete" })
        .click();
      await page.locator("[data-sonner-toast]").first().waitFor();
      await page.waitForTimeout(500);
    },
    check: async (page) => {
      const card = await archiveCard(page, 760).locator("code").count();

      const said = await page
        .locator("[data-sonner-toast] [data-title]")
        .first()
        .textContent();

      return card > 0 && said.startsWith("Deleted “<Button")
        ? null
        : `the card must show the code as code (${card} code blocks) and the notice must name it, not say “${said}”`;
    },
    data: {
      view: {
        ...archiveView({
          ...DOC,
          items: [
            {
              ...codeItem("Fancy Editor", "recall.ts - inset-shelf", null),
              archivedAt: archivedFirst,
              text: '<Button variant="quiet" />',
            },
          ],
        }),
        editors: [
          {
            apps: ["Fancy Editor"],
            document: null,
            open: null,
            title: ["file", "project"],
          },
        ],
      },
    },
    name: "archive-delete-undo-added-editor-code",
    page: "archive",
  },
  {
    act: async (page) => {
      await archiveCard(page, 12).hover();
      await archiveCard(page, 12)
        .getByRole("button", { name: "Restore" })
        .click();
    },
    check: async (page) => {
      const restored = await calls(page);

      const sent = restored
        .filter((each) => each.call === "apply")
        .map((each) => JSON.stringify(each.arg));

      if (
        !isDeepStrictEqual(sent, [
          JSON.stringify({ ids: [uuid(12)], type: "unarchive" }),
        ])
      ) {
        return `Restore should restore the one card, sent ${sent.join(", ")}`;
      }

      return await showsText(page, "Restored to shelf");
    },
    data: { view: archiveView() },
    name: "archive-restore",
    page: "archive",
  },
  {
    act: async (page) => {
      await page.getByRole("button", { name: "Archive options" }).click();
      await page.getByRole("menuitem", { name: "Empty Archive…" }).click();
    },
    check: async (page) =>
      (await page
        .getByRole("alertdialog")
        .getByText("Empty Archive?")
        .isVisible())
        ? null
        : "Empty Archive should ask first",
    data: { view: archiveView() },
    name: "archive-empty-confirm",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // Typing on the list goes to the search field; the section a card came from is searched too.
    act: async (page) => {
      await page.keyboard.type("inbox");
    },
    check: async (page) => {
      const value = await page
        .getByRole("textbox", { name: "Search archive" })
        .inputValue();

      if (value !== "inbox") {
        return `typing on the list should search, the field holds “${value}”`;
      }

      return (await page.locator("[data-archive-item]").count()) === 1
        ? null
        : "searching “inbox” should leave the one card from Inbox";
    },
    data: { view: archiveView() },
    name: "archive-search",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    act: async (page) => {
      await page.getByRole("textbox", { name: "Search archive" }).fill("zebra");
    },
    check: async (page) => await showsText(page, "No matches for “zebra”"),
    data: { view: archiveView() },
    name: "archive-no-results",
    page: "archive",
  },
  {
    check: async (page) =>
      await firstProblem(page, [
        async (on) => await showsText(on, "Nothing archived"),
        contrastCheck({ note: "[data-slot=empty-description]" }),
      ]),
    data: { view: archiveView(EMPTY_DOC) },
    name: "archive-empty",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  {
    // Cards and the search field on the material: the shelf's own contrast, light and dark.
    check: async (page) =>
      await firstProblem(page, [
        contrastCheck({
          "card words": `[data-archive-item="${uuid(12)}"] [data-archive-toggle]`,
          "day heading": "main section > h2",
          "done words": `[data-archive-item="${uuid(15)}"] [data-archive-toggle]`,
          "meta line": "[data-archive-meta]",
          source: `[data-archive-item="${uuid(10)}"] [data-coach=item-source]`,
        }),
        boundaryCheck({ "search field": "[data-slot=input-group]" }),
      ]),
    data: { view: archiveView() },
    name: "archive-contrast",
    page: "archive",
    platforms: ["macos", "windows"],
  },
  ...STRESS_SCENES,
  ...DRAWING_STRESS_SCENES,
  ...PILL_SCENES,
  ...CODE_SCENES,
  ...ATTACHMENT_SCENES,
  ...KEEPS_PLACE_SCENES,
  ...SETTINGS_SCENES,
  ...POLISH_SCENES,
  ...TRAILING_SCENES,
  ...SPACE_SCENES,
  ...MENU_TOGGLE_SCENES,
  ...UNIFORM_DETAILS_SCENES,
  ...FILE_ORIGIN_SCENES,
  ...ATTACHMENT_SOURCE_SCENES,
  ...ADD_MENU_SCENES,
  ...TILE_SELECTION_SCENES,
  ...R12_ROW_SCENES,
  ...R12_DETAILS_SCENES,
  ...R12_MENU_SCENES,
  ...CARD_CLICK_SCENES,
  ...EDIT_CUE_SCENES,
];

const SIZES: Readonly<Record<PageName, { width: number; height: number }>> = {
  archive: { height: 620, width: 420 },
  changelog: { height: 600, width: 520 },
  drawing: { height: 720, width: 1040 },
  onboarding: { height: 640, width: 460 },
  picker: { height: 520, width: 600 },
  // src/main/screenshot-window.ts: the card beside its composer, at its lowest.
  screenshot: {
    height: SCREENSHOT_MIN_HEIGHT_DIP + 2 * SCREENSHOT_PAD_DIP,
    width:
      SCREENSHOT_CARD_WIDTH_DIP +
      SCREENSHOT_PANE_GAP_DIP +
      SCREENSHOT_COMPOSER_WIDTH_DIP +
      2 * SCREENSHOT_PAD_DIP,
  },
  settings: { height: 1000, width: 420 },
  // What users get by default: the width the shelf opens at, and the height it always opens at.
  shelf: { height: SHELF_HEIGHT_DIP, width: SHELF_WIDTH_DIP },
  // src/main/toast-window.ts: a done notice's window; a failed one is 360×72.
  toast: { height: 44, width: 260 },
  capture: { height: 460, width: 444 },
};

/** The macOS sidebar material, which Chrome cannot draw, as a flat stand-in. */
const MATERIAL = { dark: "#2b2a2e", light: "#ececee" } as const;

const CONTENT_TYPES = new Map([
  [".css", "text/css"],
  [".html", "text/html"],
  [".js", "text/javascript"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
]);

const ListeningSchema = z.object({ port: z.number().int() });

const answer = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const url = new URL(request.url ?? "/", "http://localhost");

  const file = url.pathname.startsWith("/.fixtures/")
    ? path.join(OUT, url.pathname)
    : path.join(RENDERER, url.pathname);

  try {
    const body = await readFile(file);

    response.writeHead(200, {
      "content-type":
        CONTENT_TYPES.get(path.extname(file)) ?? "application/octet-stream",
    });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
};

const serve = async () => {
  const server = createServer((request, response) => {
    void answer(request, response);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const { port } = ListeningSchema.parse(server.address());

  return { origin: `http://127.0.0.1:${port}`, server };
};

/**
 * What overflows: a list or details that scroll sideways, anything that
 * sticks out of its card, badges that wrap onto a second line.
 */
const layoutProblems = async (page: Page): Promise<readonly string[]> =>
  await page.evaluate((nameLength) => {
    const problems: string[] = [];

    const describe = (element: Element): string => {
      const name =
        element.getAttribute("aria-label") ??
        element.textContent?.trim().slice(0, nameLength) ??
        "";

      return `<${element.tagName.toLowerCase()}> “${name}”`;
    };

    for (const scroller of document.querySelectorAll(".shelf-list")) {
      if (
        scroller instanceof HTMLElement &&
        scroller.offsetParent !== null &&
        scroller.scrollWidth > scroller.clientWidth + 1
      ) {
        problems.push(
          `${Object.hasOwn(scroller.dataset, "details") ? "details" : "the list"} scroll sideways (${scroller.scrollWidth} > ${scroller.clientWidth})`
        );
      }
    }

    for (const card of document.querySelectorAll("[data-item-id]")) {
      const box = card.getBoundingClientRect();

      for (const child of card.querySelectorAll("*")) {
        const inner = child.getBoundingClientRect();

        if (
          inner.width > 0 &&
          (inner.right > box.right + 0.5 || inner.left < box.left - 0.5)
        ) {
          problems.push(`${describe(child)} sticks out of its item`);
        }
      }
    }

    for (const badges of document.querySelectorAll("[data-badges]")) {
      if (badges.getBoundingClientRect().height > 22) {
        problems.push("badges wrap onto a second line");
      }
    }

    const panel = document.querySelector("[data-details]");

    if (panel !== null) {
      const box = panel.getBoundingClientRect();

      for (const child of panel.querySelectorAll("*")) {
        const inner = child.getBoundingClientRect();

        if (inner.width > 0 && inner.right > box.right + 0.5) {
          problems.push(`${describe(child)} sticks out of details`);
        }
      }
    }

    return [...new Set(problems)];
  }, 30);

/** A badge on its line shows whole, its icon included; one that doesn't fit wraps out of sight. */
const cutBadges = async (page: Page): Promise<readonly string[]> =>
  await page.evaluate(() =>
    [...document.querySelectorAll("[data-badges]")].flatMap((badges) => {
      const line = badges.getBoundingClientRect();

      return [...badges.children].flatMap((badge) => {
        const box = badge.getBoundingClientRect();

        return box.top < line.bottom &&
          (box.left < line.left - 0.5 || box.right > line.right + 0.5)
          ? [`“${badge.textContent ?? ""}” is cut off`]
          : [];
      });
    })
  );

/** The pages whose every label must truncate, wrap or show whole: the shelf, the capture notice, the screenshot card and the drawing window. */
const STRICT_PAGES: ReadonlySet<PageName> = new Set([
  "drawing",
  "shelf",
  "toast",
  "screenshot",
]);

const LAYOUT = path.join(ROOT, "scripts", "fixtures", "screens-layout.js");

const ProblemsSchema = z.array(z.string());

/**
 * What breaks at the edges, anywhere on the page, menus and notices
 * included (scripts/fixtures/screens-layout.js): a box past the window's
 * sides, a menu entry outside its menu, words cut off sideways without an
 * ellipsis, an ellipsis with no title that holds the whole text, a field the
 * keyboard isn't in that hides part of its words, words squeezed into a
 * column under 4ch, and two controls that partly cover each other.
 */
const strictProblems = async (page: Page): Promise<readonly string[]> =>
  ProblemsSchema.parse(await page.evaluate("globalThis.__strictProblems()"));

/** Words under a line cap (clamp.tsx Clamp) show no more lines than it says, until Show more opens them. A message may show one more (its `spare`). */
const capProblems = async (page: Page): Promise<readonly string[]> =>
  z.array(z.string()).parse(
    await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[style*='--lines']")].flatMap(
        (words) => {
          const cap =
            Number(words.style.getPropertyValue("--lines")) +
            (words.dataset.spare === undefined ? 0 : 1);

          const style = getComputedStyle(words);
          const line = Number(style.lineHeight.replace("px", "")) || 20;

          // The cap counts lines of the box's content: code keeps its padding.
          const shown = Math.round(
            (words.getBoundingClientRect().height -
              Number(style.paddingTop.replace("px", "")) -
              Number(style.paddingBottom.replace("px", ""))) /
              line
          );

          // Show more follows the words, or the box that holds them (clamp.tsx `renderFrame`).
          const more =
            words.nextElementSibling ?? words.parentElement?.nextElementSibling;

          const opened = more?.getAttribute("aria-expanded") === "true";

          return opened || shown <= cap
            ? []
            : [
                `words capped at ${cap} lines show ${shown}: “${(words.textContent ?? "").slice(0, 30)}”`,
              ];
        }
      )
    )
  );

const shoot = async (
  browser: Browser,
  origin: string,
  scene: Scene,
  platform: Platform,
  theme: Theme
): Promise<string> => {
  const size = {
    height: scene.height ?? SIZES[scene.page].height,
    width: scene.width ?? SIZES[scene.page].width,
  };

  const context = await browser.newContext({
    colorScheme: theme,
    deviceScaleFactor: 2,
    locale: "en-US",
    reducedMotion: scene.reducedMotion === true ? "reduce" : "no-preference",
    timezoneId: TIME_ZONE,
    userAgent: USER_AGENT[platform],
    viewport: size,
  });

  // A scene whose control is missing fails in seconds, not half a minute.
  context.setDefaultTimeout(5000);

  const page = await context.newPage();
  const errors: string[] = [];

  // The page's clock stands still at the fixtures' moment; its timers still run.
  await page.clock.setFixedTime(now);

  page.on("pageerror", (error) => {
    errors.push(error.message);
  });

  await page.addInitScript(
    `globalThis.__screens = ${JSON.stringify({ data: scene.data, page: scene.page })};`
  );
  await page.addInitScript({ path: BRIDGE });

  if (scene.storage !== undefined) {
    await page.addInitScript(
      `for (const [key, value] of Object.entries(${JSON.stringify(scene.storage)})) localStorage.setItem(key, value);`
    );
  }

  if (STRICT_PAGES.has(scene.page)) {
    await page.addInitScript({ path: LAYOUT });
  }

  await page.goto(`${origin}/${scene.page}.html`);

  if (platform === "macos") {
    await page.addStyleTag({
      content: `html { background: ${MATERIAL[theme]}; }`,
    });
  }

  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(250);

  if (scene.act !== undefined) {
    await scene.act(page);
    await page.waitForTimeout(350);
  }

  if (errors.length > 0) {
    await context.close();
    throw new Error(`the page threw: ${errors.join("; ")}`);
  }

  // No hover left over from the scene's clicks.
  if (scene.keepPointer !== true) {
    await page.mouse.move(1, 1);
    await page.waitForTimeout(100);
  }

  const file = path.join(OUT, `${scene.name}-${platform}-${theme}.png`);

  await page.screenshot({ path: file });

  const problems =
    scene.layoutCheck === true
      ? [
          ...(await layoutProblems(page)),
          ...(await cutBadges(page)),
          ...(STRICT_PAGES.has(scene.page) ? await strictProblems(page) : []),
          ...(await capProblems(page)),
        ]
      : [];

  const failed = scene.check === undefined ? null : await scene.check(page);

  await context.close();

  // Both, when both fail: a layout problem must not hide what the scene itself checks.
  const reasons = [
    ...(problems.length > 0 ? [`layout: ${problems.join("; ")}`] : []),
    ...(failed === null ? [] : [`check: ${failed}`]),
  ];

  if (reasons.length > 0) {
    throw new Error(reasons.join(" | "));
  }

  return path.relative(OUT, file);
};

interface Shot {
  readonly scene: Scene;
  readonly platform: Platform;
  readonly theme: Theme;
}

/** SCREENS=details renders only the scenes whose name holds that word. */
const only = process.env.SCREENS ?? "";

const SHOTS: readonly Shot[] = SCENES.filter((scene) =>
  scene.name.includes(only)
).flatMap((scene) =>
  (scene.platforms ?? (["macos"] as const)).flatMap((platform) =>
    (["light", "dark"] as const).map((theme) => ({ platform, scene, theme }))
  )
);

const main = async (): Promise<void> => {
  if (only === "") {
    await rm(OUT, { force: true, recursive: true });
  }

  await mkdir(OUT, { recursive: true });

  const browser = await chromium.launch();

  await renderFixtures(browser);

  const { origin, server } = await serve();
  const taken: string[] = [];
  const failed: string[] = [];

  // One at a time: scenes wait on timers, and a loaded machine would change what they catch.
  for (const { platform, scene, theme } of SHOTS) {
    const name = `${scene.name}-${platform}-${theme}`;

    try {
      // oxlint-disable-next-line no-await-in-loop -- one shot at a time, on purpose.
      taken.push(await shoot(browser, origin, scene, platform, theme));
      console.log(`ok ${name}`);
    } catch (error) {
      failed.push(name);
      console.error(`${name}: ${String(error)}`);
    }
  }

  await writeFile(
    path.join(OUT, "index.json"),
    `${JSON.stringify(taken, null, 2)}\n`
  );
  await browser.close();
  server.close();
  console.log(`${taken.length} screenshots in ${OUT}`);

  if (failed.length > 0) {
    console.error(`${failed.length} failed: ${failed.join(", ")}`);
    process.exitCode = 1;
  }
};

await main();

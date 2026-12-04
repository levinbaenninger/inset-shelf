import { spawn } from "node:child_process";
import { once } from "node:events";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isLocalAbsolutePath } from "@shared/local-path";
import { fitText, WINDOW_TITLE_MAX } from "@shared/shelf";
import type { WindowRef } from "@shared/shelf";
import { openWindows } from "get-windows";
import { z } from "zod";

/**
 * Windows' side of linked windows: the page a browser window shows and the
 * file an app window was opened with, read when the window is linked, and
 * the window brought to the front again when it is still open. Each runs a
 * small Windows PowerShell script, as clipboard-sequence.ts does; what a
 * script is asked about goes in on stdin, never on its command line.
 */

/** Browsers whose address bar is read through UI Automation: Chromium's and Firefox's kin. */
const BROWSERS = new Set([
  "arc.exe",
  "brave.exe",
  "chrome.exe",
  "chromium.exe",
  "firefox.exe",
  "floorp.exe",
  "librewolf.exe",
  "msedge.exe",
  "opera.exe",
  "thorium.exe",
  "vivaldi.exe",
  "waterfox.exe",
  "zen.exe",
]);

export const isBrowserApp = (appPath: string | null): boolean =>
  appPath !== null && BROWSERS.has(path.win32.basename(appPath).toLowerCase());

const MAX_URL = 2000;
const MAX_PATH = 1024;

/**
 * A page address as the browser reported it, only with its own http or
 * https scheme. Chromium's address bar leaves out "http://" as well as
 * "https://", so an address without a scheme can't be told apart and is no
 * page. Words typed into the bar (a search, anything with a space) are none
 * either.
 */
export const reportedPage = (raw: string): string | null => {
  const text = raw.trim();

  if (
    text === "" ||
    text.length > MAX_URL ||
    /\s/u.test(text) ||
    !/^https?:\/\//iu.test(text)
  ) {
    return null;
  }

  try {
    const url = new URL(text);

    return url.href.length <= MAX_URL ? url.href : null;
  } catch {
    return null;
  }
};

/** A local file a browser shows, such as a PDF, from its file:// address; null for anything else. */
export const reportedFile = (raw: string): string | null => {
  const text = raw.trim();

  if (!/^file:\/\//iu.test(text)) {
    return null;
  }

  try {
    const file = fileURLToPath(text, { windows: true });

    return file.length <= MAX_PATH && isLocalAbsolutePath(file) ? file : null;
  } catch {
    return null;
  }
};

/** A Windows command line split into its arguments, as CommandLineToArgvW does for the common cases. */
export const commandLineArgs = (line: string): readonly string[] => {
  const args: string[] = [];
  let current = "";
  let quoted = false;
  let started = false;

  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && (char === " " || char === "\t")) {
      if (started) {
        args.push(current);
        current = "";
        started = false;
      }
    } else {
      current += char;
      started = true;
    }
  }

  if (started) {
    args.push(current);
  }

  return args;
};

/** Characters that can stand right before a file's name in a title: none of a name's own, so "test-plan.txt" never shows "plan.txt". */
const BEFORE_NAME = new Set([
  " ",
  "\t",
  '"',
  "'",
  "(",
  "[",
  "*",
  "•",
  "\\",
  "/",
]);

/** Whether a title shows `name` whole: at its start or after a separator, and at its end or before a space or bracket. */
export const titleShowsName = (title: string, name: string): boolean => {
  const shown = title.toLowerCase();
  const wanted = name.toLowerCase();

  for (
    let at = shown.indexOf(wanted);
    at !== -1;
    at = shown.indexOf(wanted, at + 1)
  ) {
    const before = at === 0 ? " " : shown.charAt(at - 1);
    const after = shown.charAt(at + wanted.length);

    if (
      BEFORE_NAME.has(before) &&
      (after === "" || [" ", "\t", '"', "'", ")", "]", "*"].includes(after))
    ) {
      return true;
    }
  }

  return false;
};

const isFileOnDisk = async (file: string): Promise<boolean> => {
  try {
    const found = await stat(file);

    return found.isFile();
  } catch {
    return false;
  }
};

/**
 * The file a window was opened with: the one argument of its app's command
 * line that is an absolute local path, whose whole name the window's title
 * shows, and that is a file. Where two arguments fit, it can't be told which
 * the window shows, so there is none. Editors that open files in a running
 * window (VS Code, most of Office once open) have none, and give nothing.
 */
export const commandLineDocument = async (
  commandLine: string,
  title: string | null,
  isFile: (file: string) => Promise<boolean> = isFileOnDisk
): Promise<string | null> => {
  if (title === null || title.trim() === "") {
    return null;
  }

  // The first argument is the app itself.
  const named = commandLineArgs(commandLine)
    .slice(1)
    .filter((arg) => {
      const name = path.win32.basename(arg);

      return (
        arg.length <= MAX_PATH &&
        !arg.startsWith("-") &&
        isLocalAbsolutePath(arg) &&
        name !== "" &&
        titleShowsName(title, name)
      );
    });

  const checked = await Promise.all(
    named.map(async (arg) => ((await isFile(arg)) ? [arg] : []))
  );

  const files = checked.flat();

  return files.length === 1 ? (files[0] ?? null) : null;
};

/** What every script starts with: UTF-8 both ways, so names in any script survive, and errors kept quiet. */
const PRELUDE = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$q = [Console]::In.ReadToEnd() | ConvertFrom-Json
`;

/**
 * Reads what a browser window shows, breadth first through its UI
 * Automation tree: the addresses of its pages (each Document's value, which
 * Chromium and Firefox give as the page's whole address; Chrome's Split View
 * has two), and its address
 * bar (Firefox's urlbar-input, else the first Edit outside any page, as
 * Chromium's), never a field on the page. Also the command line of the
 * window's process.
 */
const ORIGIN_SCRIPT = `${PRELUDE}
$pages = @()
$bar = ''
$cmd = ''
function ValueOf($element) {
  $pattern = $null
  if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
    return [string]$pattern.Current.Value
  }
  return ''
}
if ($q.browser) {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $types = [System.Windows.Automation.ControlType]
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][long]$q.hwnd)
  $queue = New-Object System.Collections.Queue
  if ($root) { $queue.Enqueue($root) }
  $seen = 0
  $firstEdit = ''
  while ($queue.Count -gt 0 -and $seen -lt 2000) {
    $element = $queue.Dequeue()
    $seen++
    $type = $element.Current.ControlType
    if ($type -eq $types::Document) {
      $value = ValueOf $element
      if ($value -ne '' -and $pages.Count -lt 4) { $pages += $value }
      continue
    }
    if ($bar -eq '' -and $element.Current.AutomationId -eq 'urlbar-input') {
      $bar = ValueOf $element
    }
    if ($firstEdit -eq '' -and $type -eq $types::Edit) {
      $firstEdit = ValueOf $element
    }
    $child = $walker.GetFirstChild($element)
    while ($child) {
      $queue.Enqueue($child)
      $child = $walker.GetNextSibling($child)
    }
  }
  if ($bar -eq '') { $bar = $firstEdit }
}
$process = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + [int]$q.pid)
if ($process) { $cmd = [string]$process.CommandLine }
[Console]::Out.Write((@{ pages = @($pages); bar = [string]$bar; commandLine = $cmd } | ConvertTo-Json -Compress))
`;

/**
 * Brings a window to the front: restored if minimized, then made the
 * foreground window. Windows allows that to a process the foreground app
 * (Inset, just clicked) started. Answers front, missed (Windows only
 * flashed its taskbar button) or gone.
 */
const FRONT_SCRIPT = `${PRELUDE}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class InsetFront {
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
}
'@
$window = [IntPtr][long]$q.hwnd
$answer = 'gone'
if ([InsetFront]::IsWindow($window)) {
  if ([InsetFront]::IsIconic($window)) { [void][InsetFront]::ShowWindow($window, 9) }
  [void][InsetFront]::SetForegroundWindow($window)
  Start-Sleep -Milliseconds 50
  if ([InsetFront]::GetForegroundWindow() -ne $window) {
    # A press of Alt lifts Windows' lock on the foreground, as after Reopen all brought another window forward.
    [InsetFront]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
    [InsetFront]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [void][InsetFront]::SetForegroundWindow($window)
    Start-Sleep -Milliseconds 50
  }
  $answer = if ([InsetFront]::GetForegroundWindow() -eq $window) { 'front' } else { 'missed' }
}
[Console]::Out.Write($answer)
`;

/** PowerShell, by absolute path so nothing on PATH stands in for it. */
const powerShell = (): string =>
  path.win32.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe"
  );

/** Starting PowerShell, and compiling a type for FRONT_SCRIPT, takes a moment. */
const TIMEOUT_MS = 6000;

/** What a script is asked about: the window, and for ORIGIN_SCRIPT its process and whether it is a browser. */
interface ScriptInput {
  readonly hwnd: number;
  readonly pid?: number;
  readonly browser?: boolean;
}

/** Runs a script with `input` as JSON on stdin; what it printed, or null when it failed or timed out. */
const runScript = async (
  script: string,
  input: ScriptInput
): Promise<string | null> => {
  try {
    const child = spawn(
      powerShell(),
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      {
        stdio: ["pipe", "pipe", "ignore"],
        timeout: TIMEOUT_MS,
        windowsHide: true,
      }
    );

    child.on("error", () => {
      // Answered below: no output, or no clean exit.
    });
    child.stdin.on("error", () => {
      // The script ended before reading; it then has nothing to say.
    });
    child.stdin.end(JSON.stringify(input), "utf-8");
    child.stdout.setEncoding("utf-8");

    let output = "";

    for await (const chunk of child.stdout) {
      output += String(chunk);
    }

    if (child.exitCode === null) {
      await once(child, "close");
    }

    return child.exitCode === 0 ? output.trim() : null;
  } catch {
    return null;
  }
};

const OriginAnswerSchema = z.object({
  bar: z.string().max(4000).catch(""),
  commandLine: z.string().max(32_768).catch(""),
  pages: z.array(z.string().max(4000)).max(4).catch([]),
});

export interface WindowsOrigin {
  readonly url: string | null;
  readonly document: string | null;
}

const NONE: WindowsOrigin = { document: null, url: null };

/** `text` with its %-escapes decoded, as Chromium's address bar shows them; as it is where they don't decode. */
const decoded = (text: string): string => {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
};

/**
 * An address as the address bar shows it: decoded ("Café", not "Caf%C3%A9"),
 * with no scheme and no "www.", a file as its drive path with forward
 * slashes, and no trailing slash after a bare host (the only one Chromium
 * leaves out). The path and query are kept as they are otherwise.
 */
export const barForm = (address: string): string => {
  const text = decoded(address.trim()).replaceAll("\\", "/");
  const file = /^file:\/\/\/(?<drive>[a-z]:\/.*)$/iu.exec(text);

  const shown =
    file?.groups?.drive ??
    text.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "").replace(/^www\./iu, "");

  const bareHost = /^[^/?#]+\/$/u.test(shown);

  return (bareHost ? shown.slice(0, -1) : shown).toLowerCase();
};

/**
 * The page the window has active: its one page, or, where it shows two
 * (Chrome's Split View), the one the address bar names. Null where that
 * can't be told.
 */
export const activePage = (
  pages: readonly string[],
  bar: string
): string | null => {
  const distinct = [...new Set(pages.map((page) => page.trim()))].filter(
    (page) => page !== ""
  );

  if (distinct.length <= 1) {
    return distinct[0] ?? null;
  }

  const named = distinct.filter(
    (page) => bar.trim() !== "" && barForm(page) === barForm(bar)
  );

  return named.length === 1 ? (named[0] ?? null) : null;
};

/**
 * What the script read, as a link's page and file. The active page's own
 * address comes first, as a web page or a local file (a PDF); the address
 * bar, which can hold an address being typed, only where no page could be
 * read, and only when it names its scheme. Else the file the app was opened
 * with.
 */
export const originFrom = async (
  answer: z.infer<typeof OriginAnswerSchema>,
  title: string | null,
  browser: boolean,
  isFile: (file: string) => Promise<boolean> = isFileOnDisk
): Promise<WindowsOrigin> => {
  if (browser) {
    const page = activePage(answer.pages, answer.bar);
    const shown = page ?? (answer.pages.length === 0 ? answer.bar : "");
    const url = reportedPage(shown);

    if (url !== null) {
      return { document: null, url };
    }

    const file = reportedFile(shown);

    if (file !== null && (await isFile(file))) {
      return { document: file, url: null };
    }
  }

  return {
    document: await commandLineDocument(answer.commandLine, title, isFile),
    url: null,
  };
};

/** The page a browser window shows and the file an app window was opened with; nothing where neither can be read. */
export const readWindowsOrigin = async (window: {
  readonly hwnd: number;
  readonly pid: number;
  readonly appPath: string | null;
  readonly title: string | null;
}): Promise<WindowsOrigin> => {
  const browser = isBrowserApp(window.appPath);

  const output = await runScript(ORIGIN_SCRIPT, {
    browser,
    hwnd: window.hwnd,
    pid: window.pid,
  });

  if (output === null) {
    return NONE;
  }

  try {
    const answer = OriginAnswerSchema.parse(JSON.parse(output));

    return await originFrom(answer, window.title, browser);
  } catch {
    return NONE;
  }
};

/** An open window, as get-windows lists it. */
export interface OpenWindow {
  readonly id: number;
  readonly title: string;
  readonly owner: { readonly name: string; readonly path: string };
}

/**
 * The open window a link was made from: the one window of the same app (its
 * file, else its name) with the same title, as the link keeps it.
 */
export const matchingWindow = <Listed extends OpenWindow>(
  listed: readonly Listed[],
  link: Pick<WindowRef, "app" | "appPath" | "title">
): Listed | null => {
  if (link.title === null) {
    return null;
  }

  const found = listed.filter((window) => {
    const sameApp =
      link.appPath === null
        ? link.app !== null && window.owner.name === link.app
        : window.owner.path.toLowerCase() === link.appPath.toLowerCase();

    return (
      sameApp &&
      window.title.trim() !== "" &&
      fitText(window.title.trim(), WINDOW_TITLE_MAX) === link.title
    );
  });

  // Two alike (the same file name in two folders) can't be told apart: the saved page or file is used instead.
  return found.length === 1 ? (found[0] ?? null) : null;
};

/**
 * Brings a window to the front. True while the window is open, even when
 * Windows only flashed its taskbar button instead, so a second copy of its
 * page or file is never opened beside it.
 */
export const bringWindowForward = async (hwnd: number): Promise<boolean> => {
  const answer = await runScript(FRONT_SCRIPT, { hwnd });

  return answer === "front" || answer === "missed";
};

/**
 * Brings the window a link was made from to the front, when it is still
 * open; false when it is gone or could not be brought forward.
 */
export const bringLinkedWindowForward = async (
  link: Pick<WindowRef, "app" | "appPath" | "title">
): Promise<boolean> => {
  let listed: readonly OpenWindow[];

  try {
    const all = await openWindows();

    listed = all.filter((window) => window.owner.processId !== process.pid);
  } catch {
    return false;
  }

  const open = matchingWindow(listed, link);

  // get-windows reports a HWND as signed; the script takes it unsigned.
  return (
    open !== null &&
    (await bringWindowForward(open.id < 0 ? open.id + 2 ** 32 : open.id))
  );
};

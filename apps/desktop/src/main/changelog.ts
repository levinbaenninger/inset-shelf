import type { ReleaseNotes } from "@shared/tutorial";

/**
 * Inset Shelf's changelog: one entry for every release, newest first. The
 * Changelog window lists every release up to the installed one; the What's
 * new card on the shelf shows the ones since the last update, and its Show Me
 * spotlights the new controls (anchors marked with `data-coach`, on the
 * shelf). A stable release's GitHub notes start with the same entries.
 * changelog.test.ts fails while package.json's version has no entry, so a
 * release can't ship without one.
 *
 * Write for someone glancing at a card between tasks:
 * - A title of two to four words that names the change, and makes sense
 *   without its text: What's new lists titles alone, and opens a change's
 *   text only when it is clicked.
 * - One short sentence: what they can do now, and where. Name the control,
 *   not the implementation. No "now", no marketing words.
 * - Give each change its kind: a `feature` (something new to try), an
 *   `improvement` (something that works better), a `fix`, or a `security`
 *   change. Features and improvements lead; fixes and security changes are
 *   folded below them. Leave out what nobody would notice.
 */
export const changelog = (mac: boolean): readonly ReleaseNotes[] => [
  {
    changes: [
      {
        kind: "feature",
        text: mac
          ? "Tap Shift twice in another app to open Quick Capture with your selected text, or start from a blank note. Add a description, next steps or a due date, then press Return to save. Select files in Finder and tap Shift twice to save them directly."
          : "Tap Shift twice in another app to open Quick Capture with your selected text, or start from a blank note. Add a description, next steps or a due date, then press Enter to save. Select files in File Explorer and tap Shift twice to save them directly.",
        title: "Quick Capture window",
      },
      {
        kind: "feature",
        text: "Type # in the shelf’s note field or in Quick Capture to pick or create a section for just that note. Quick Capture also has a section button at the top. A # you leave as text stays in the note.",
        title: "Save straight to a section",
      },
      {
        kind: "improvement",
        text: mac
          ? "Click a section’s dot to choose where new items go. This replaces ⌘1–9 and the “# Name” command for switching sections."
          : "Click a section’s dot to choose where new items go. This replaces Ctrl+1–9 and the “# Name” command for switching sections.",
        title: "Simpler sections",
      },
      {
        kind: "improvement",
        text: "The note field at the foot of the shelf now works like Quick Capture: its + takes a screenshot and adds a description, next steps or a due date, and # picks the section for that note.",
        title: "One note field everywhere",
      },
      {
        kind: "feature",
        text: mac
          ? "Drop files, attach them with ⇧⌘U, paste images, or take a screenshot with ⇧⌘P in Quick Capture. Save keeps your words and attachments together. You can also add a caption and choose a section on the screenshot card."
          : "Drop files, attach them with Ctrl+Shift+U, paste images, or take a screenshot with Ctrl+Shift+P in Quick Capture. Save keeps your words and attachments together. You can also add a caption and choose a section on the screenshot card.",
        title: "Screenshots and files in Quick Capture",
      },
      {
        kind: "feature",
        text: "Every shelf item can hold text and up to 12 attachments, including screenshots, drawings and files. Drop files or drag a screenshot card onto an open row or its Details. A drop on the shelf’s note field creates a separate item and keeps your draft. Copy includes the item’s text and attachments.",
        title: "Attachments on any item",
      },
      {
        kind: "improvement",
        text: mac
          ? "Click anywhere on a card to expand it, then click its text to edit it. Click an attachment to select it, or double-click to open it. In Details, click the selected file’s path under Source to show it in Finder, and edit pin labels under the attachments."
          : "Click anywhere on a card to expand it, then click its text to edit it. Click an attachment to select it, or double-click to open it. In Details, click the selected file’s path under Source to show it in File Explorer, and edit pin labels under the attachments.",
        title: "Open and edit items in place",
      },
      {
        kind: "feature",
        text: mac
          ? "Code captures keep their indentation and show the file and project when available. Click the source line on a VS Code capture to open its file, at the captured line when it can be found. Copy with Details includes the code as a code block and names its file."
          : "Code captures keep their indentation and show the file and project when the editor’s title identifies them. Copy with Details includes the code as a code block and names its file.",
        title: "Code captures keep their context",
      },
      {
        kind: "feature",
        text: "When you return to a window with open items, click the items-from-here notice or the From here chip in shelf search. A note you write while that filter is active is saved with that window as its source.",
        title: "Pick up where you left off",
      },
      {
        kind: "feature",
        text: "Open Custom Colour in an item’s ⋯ menu or in the drawing toolbar. Click the bookmark beside the hex code to save a colour. Up to three saved colours appear in both places, including after you quit.",
        title: "Save your own colours",
      },
      {
        kind: "feature",
        text: mac
          ? "Choose All Releases on this card, or Changelog in the Help menu or the menu bar icon’s menu. The window shows the release notes that ship with the app, newest first, grouped by kind."
          : "Choose All Releases on this card, or Changelog in the shelf’s ⋯ menu or the notification area icon’s menu. The window shows the release notes that ship with the app, newest first, grouped by kind.",
        title: "Changelog",
      },
      {
        kind: "improvement",
        text: "Open Archive from the shelf’s More menu to see cards grouped by the day you archived them. Search the list, click a card to read it, or use its Restore button to move it back to the shelf. Each card has its own Copy and Delete actions.",
        title: "A simpler Archive",
      },
      {
        kind: "fix",
        text: "When the clipboard is busy or unreadable, Double Shift opens Quick Capture and explains what happened. Capture leaves newer clipboard contents alone, and bringing Quick Capture forward keeps the draft you already started.",
        title: "More reliable capture and clipboard handling",
      },
      {
        kind: "fix",
        text: mac
          ? "Quick Capture tells you when screenshots need Screen Recording permission. Saving from the screenshot card while an item’s Details are open keeps them in view and offers Show to jump to the screenshot."
          : "Snipping Tool shows one screenshot card per snip, even with autosave off. A normal snip from Quick Capture waits beside your draft. Saving from the screenshot card while Details are open offers Show and leaves your place intact.",
        title: "More reliable screenshots",
      },
    ],
    spotlight: [
      {
        anchor: "composer",
        id: "one-note-section",
        text: "Type # here to choose or create a section for this note.",
        title: "Choose a section for this note",
      },
      {
        anchor: "add-button",
        id: "shelf-note-extras",
        text: "Use + to take a screenshot or add a description, next steps or a due date to your note.",
        title: "Add to your note",
      },
      {
        anchor: "shelf-list",
        id: "item-colour-picker",
        text: "Open an item’s ⋯ menu and choose Custom Colour. Click the bookmark beside the hex code to keep that colour in your palette.",
        title: "Save a custom colour",
      },
      {
        anchor: "item-source",
        id: "open-item-source",
        text: mac
          ? "This line names where the item came from. On a VS Code capture, click it to go back to the file."
          : "This line names where the item came from. Code captures can show the file and project here.",
        title: "Find an item’s source",
      },
      {
        anchor: "shelf-menu",
        id: "shelf-help-and-archive",
        text: mac
          ? "Open More for Archive, New Section, Settings or Help. Help opens the user guide in your browser."
          : "Open More for Archive, New Section, Settings, Changelog or Help. Help opens the user guide in your browser.",
        title: "Find the shelf’s tools",
      },
    ],
    version: "0.5.0",
  },
  {
    changes: [
      {
        kind: "feature",
        text: mac
          ? "Archive notes you’re done with: they leave the shelf but stay searchable. Open it from the ⋯ menu or with ⇧⌘A."
          : "Archive notes you’re done with: they leave the shelf but stay searchable. Open it from the ⋯ menu or with Shift+Ctrl+A.",
        title: "Archive",
      },
      {
        kind: "feature",
        text: "Get new features first: choose Nightly under Updates in Settings.",
        title: "Nightly builds",
      },
      {
        kind: "improvement",
        text: "Inset Shelf checks for updates every hour and asks when you next open the shelf.",
        title: "Hourly update checks",
      },
      {
        kind: "improvement",
        text: "Updated core components for speed, stability and security.",
        title: "Under-the-hood updates",
      },
    ],
    spotlight: [
      {
        anchor: "shelf-menu",
        id: "open-archive",
        text: "The Archive is in this menu: search, restore or delete archived notes.",
        title: "Archive",
      },
    ],
    version: "0.4.0",
  },
  {
    changes: [
      {
        kind: "feature",
        text: "Hover an item’s source to see it in full, or choose Copy Source in its menu.",
        title: "Copy Source",
      },
      {
        kind: "improvement",
        text: "Double Shift with nothing selected opens the shelf ready for a note.",
        title: "Faster notes",
      },
      {
        kind: "improvement",
        text: "Drag the shelf by the strip above its header.",
        title: "Easier to move",
      },
      {
        kind: "fix",
        text: mac
          ? "Typing in a caption no longer triggers item actions, and long notes keep their scroll position."
          : "Long notes keep their scroll position when you edit them.",
        title: "Steadier editing",
      },
    ],
    spotlight: [
      {
        anchor: "composer",
        id: "quick-note-capture",
        text: "Double Shift with nothing selected opens the shelf here, ready to type.",
        title: "Faster notes",
      },
      {
        anchor: "item-source",
        id: "copy-source",
        text: "Hover a source to see it in full, or use Copy Source in the item’s menu.",
        title: "Copy Source",
      },
    ],
    version: "0.3.1",
  },
  {
    changes: [
      {
        kind: "feature",
        text: mac
          ? "Change any shortcut in Keyboard Shortcuts (⌘/): click a key and press a new one."
          : "Change any shortcut in Keyboard Shortcuts (Ctrl+/): click a key and press a new one.",
        title: "Custom shortcuts",
      },
    ],
    spotlight: [
      {
        anchor: "shelf-menu",
        id: "custom-shortcuts",
        text: mac
          ? "Open Keyboard Shortcuts here, or press ⌘/."
          : "Open Keyboard Shortcuts here, or press Ctrl+/.",
        title: "Keyboard Shortcuts",
      },
    ],
    version: "0.3.0",
  },
  {
    changes: [
      {
        kind: "feature",
        text: mac
          ? "This card shows what changed after each update. Help › What’s New brings it back."
          : "This card shows what changed after each update. What’s New in the ⋯ menu brings it back.",
        title: "What’s new",
      },
      {
        kind: "feature",
        text: "Inset Shelf asks before it downloads or installs an update.",
        title: "Updates, your choice",
      },
      {
        kind: "security",
        text: "Chat title lookups and screenshot cards stay off until you turn them on in Settings.",
        title: "Privacy settings",
      },
      {
        kind: "security",
        text: "Double Shift skips text a password manager marks as private.",
        title: "Safer Double Shift",
      },
    ],
    spotlight: [
      {
        anchor: "whats-new",
        id: "whats-new",
        text: mac
          ? "What changed shows here once after each update. Help › What’s New brings it back."
          : "What changed shows here once after each update. What’s New in the ⋯ menu brings it back.",
        title: "What’s new",
      },
      {
        anchor: "shelf-menu",
        id: "privacy-settings",
        text: "Turn on chat lookups and screenshot cards in Settings, here.",
        title: "Privacy settings",
      },
    ],
    version: "0.2.0",
  },
];

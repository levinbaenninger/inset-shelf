// Checks the agent's work/digest.json, opens one digest issue in this private
// repo with a checkbox per proposal, and records in the inbox which theme each
// entry joined (digested) or that it is noise. Nothing reaches the target repo here.
import { readFileSync } from "node:fs";

import { config, embed, github, inbox, need } from "./lib.mjs";

const KINDS = new Set(["new-issue", "comment", "ignore"]);
const FACES = ["good", "okay", "bad"];

const entries = JSON.parse(readFileSync("work/new.json", "utf-8"));
const known = new Set(entries.map((entry) => entry.id));
const digest = JSON.parse(readFileSync("work/digest.json", "utf-8"));

const fail = (message) => {
  throw new Error(`digest.json: ${message}`);
};

const text = (value, max, what) => {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    fail(`${what} must be text of at most ${max} characters.`);
  }

  return value.trim();
};

if (!Array.isArray(digest.themes) || !Array.isArray(digest.noise ?? [])) {
  fail("needs themes[] and noise[].");
}

const used = new Set();

const ids = (list, what) => {
  if (!Array.isArray(list)) {
    fail(`${what} must be a list of entry ids.`);
  }

  for (const id of list) {
    if (!known.has(id) || used.has(id)) {
      fail(`${what}: ${id} is unknown or used twice.`);
    }

    used.add(id);
  }

  return list;
};

const themes = digest.themes.map((theme, index) => {
  const what = `themes[${index}]`;
  const entryIds = ids(theme.entryIds, `${what}.entryIds`);
  const proposal = theme.proposal ?? {};

  if (!KINDS.has(proposal.kind)) {
    fail(`${what}.proposal.kind must be new-issue, comment or ignore.`);
  }

  const picked = entries.filter((entry) => entryIds.includes(entry.id));
  // Every entry of a submission carries its face, so a face counts once per
  // submission in a theme. A submission whose notes land in two themes counts
  // in both: its face goes with each.
  const faceOf = new Map(
    picked.map((entry) => [entry.submission_id, entry.face])
  );
  const faces = Object.fromEntries(
    FACES.map((face) => [
      face,
      [...faceOf.values()].filter((each) => each === face).length,
    ])
  );
  const codes = [...new Set(picked.flatMap((entry) => entry.codes))];
  const base = {
    codes,
    count: entryIds.length,
    entryIds,
    faces,
    summary: text(theme.summary, 1000, `${what}.summary`),
    title: text(theme.title, 120, `${what}.title`),
  };

  if (proposal.kind === "comment") {
    if (!Number.isInteger(proposal.issue)) {
      fail(`${what}.proposal.issue must be an issue number.`);
    }

    return {
      ...base,
      proposal: {
        body: text(proposal.body, 4000, `${what}.proposal.body`),
        issue: proposal.issue,
        kind: "comment",
      },
    };
  }

  if (proposal.kind === "new-issue") {
    const labels = (proposal.labels ?? []).filter((label) =>
      config.labels.includes(label)
    );

    return {
      ...base,
      proposal: {
        body: text(proposal.body, 6000, `${what}.proposal.body`),
        effort: ["High", "Medium", "Low"].includes(proposal.effort)
          ? proposal.effort
          : "Medium",
        kind: "new-issue",
        labels,
        priority: ["High", "Medium", "Low"].includes(proposal.priority)
          ? proposal.priority
          : "Low",
        title: text(proposal.title, 120, `${what}.proposal.title`),
        type: config.issueTypes.includes(proposal.type)
          ? proposal.type
          : "Feature",
      },
    };
  }

  return { ...base, proposal: { kind: "ignore" } };
});

const noise = ids(digest.noise ?? [], "noise");
const untouched = entries
  .filter((entry) => !used.has(entry.id))
  .map((entry) => entry.id);

const faceLine = ({ bad, good, okay }) => `🙂 ${good} · 😐 ${okay} · 🙁 ${bad}`;

const proposalLine = (theme, index) => {
  const { proposal } = theme;
  const action =
    proposal.kind === "new-issue"
      ? `**New issue** in ${config.targetRepo}: “${proposal.title}” (${proposal.type}, Priority ${proposal.priority}, Effort ${proposal.effort})`
      : proposal.kind === "comment"
        ? `**Comment** on ${config.targetRepo}#${proposal.issue}`
        : "**Ignore** (mark entries as read, no action)";

  return `- [ ] <!-- p:${index} --> ${action}`;
};

const today = new Date().toISOString().slice(0, 10);
const body = [
  `${entries.length} new feedback entries: ${themes.length} themes, ${noise.length} noise${untouched.length > 0 ? `, ${untouched.length} left for the next run` : ""}.`,
  "",
  "Tick the proposals to carry out, then comment `/apply`. Unticked proposals stay here; their entries stay `digested` in the inbox.",
  "",
  ...themes.flatMap((theme, index) => [
    `### ${index + 1}. ${theme.title} — ${theme.count} ${theme.count === 1 ? "note" : "notes"}`,
    "",
    `${faceLine(theme.faces)}${theme.codes.length > 0 ? ` · codes ${theme.codes.join(", ")}` : ""}`,
    "",
    theme.summary,
    "",
    proposalLine(theme, index),
    "",
    ...(theme.proposal.kind === "ignore"
      ? []
      : [
          "<details><summary>Text that would be posted</summary>",
          "",
          theme.proposal.body,
          "",
          "</details>",
          "",
        ]),
  ]),
  embed({ themes }),
].join("\n");

const token = need("GITHUB_TOKEN");
const repo = need("GITHUB_REPOSITORY");
const issue = await github(token, `repos/${repo}/issues`, {
  body: JSON.stringify({
    body,
    labels: ["feedback-digest"],
    title: `Feedback digest ${today}`,
  }),
  method: "POST",
});

const updates = [
  ...themes.flatMap((theme) =>
    theme.entryIds.map((id) => ({ id, status: "digested", theme: theme.title }))
  ),
  ...noise.map((id) => ({ id, status: "noise" })),
];

for (let index = 0; index < updates.length; index += 500) {
  await inbox("/triage", {
    body: JSON.stringify({ entries: updates.slice(index, index + 500) }),
    method: "POST",
  });
}

console.log(`Opened ${issue.html_url}`);

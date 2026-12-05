import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { beforeEach, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import type { FeedbackDeps, FeedbackEnv } from "./feedback";
import { handleFeedback } from "./feedback";
import { sqliteD1 } from "./sqlite-d1";

const TOKEN = "t".repeat(40);

const AUTH = { Authorization: `Bearer ${TOKEN}` };

const ReplySchema = z.object({
  entries: z
    .array(
      z.object({
        codes: z.array(z.string()),
        id: z.string(),
        notes: z.string(),
        submission_id: z.string(),
      })
    )
    .optional(),
  error: z.string().optional(),
  next: z.number().nullable().optional(),
  submissionId: z.string().optional(),
  updated: z.number().optional(),
});

/** A JSON body: strings, or lists of string records. */
type Fields = Readonly<
  Record<string, string | readonly Readonly<Record<string, string>>[]>
>;

const post = (
  route: string,
  body: Fields,
  headers: Readonly<Record<string, string>> = {}
) =>
  new Request(`https://inset.test${route}`, {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", ...headers },
    method: "POST",
  });

const get = (route: string, token: string | null = TOKEN) =>
  new Request(`https://inset.test${route}`, {
    headers: token === null ? {} : { Authorization: `Bearer ${token}` },
  });

describe(handleFeedback, () => {
  let db = sqliteD1();
  let env: FeedbackEnv = { FEEDBACK_DB: db };
  let ids = 0;
  let checks = 0;

  const deps: FeedbackDeps = {
    newId: () => {
      ids += 1;

      return `id-${ids}`;
    },
    now: () => new Date("2026-12-05T12:00:00.000Z"),
    verifyTurnstile: async (token) => {
      checks += 1;

      return await Promise.resolve(token === "good-token");
    },
  };

  /** Rows as plain objects: node:sqlite gives them no prototype. */
  const rows = (query: string) =>
    db.raw
      .prepare(query)
      .all()
      .map((row) => ({ ...row }));

  const call = async (request: Request) => {
    const response = await handleFeedback(request, env, deps);

    if (response === null) {
      throw new Error("not a feedback route");
    }

    const body: unknown = await response.json();

    return { body: ReplySchema.parse(body), status: response.status };
  };

  const send = async (fields: Fields) =>
    await call(post("/api/feedback", { turnstile: "good-token", ...fields }));

  const statusOf = async (request: Request) => {
    const { status } = await call(request);

    return status;
  };

  beforeEach(() => {
    db = sqliteD1();
    env = {
      FEEDBACK_DB: db,
      FEEDBACK_INBOX_TOKEN: TOKEN,
      TURNSTILE_SECRET_KEY: "secret",
    };
    ids = 0;
    checks = 0;
  });

  describe("submitting feedback", () => {
    it("stores each note as its own entry with its own code, from one bot check", async () => {
      const result = await send({
        channel: "nightly",
        face: "bad",
        notes: [
          { code: "fb-7k3q9m", text: "  Quick Capture opens slowly  " },
          { code: "nope", text: "Add a dark theme" },
          { code: "FB-X2C4VB", text: "Love the shelf" },
        ],
        os: "macOS 15.2",
        version: "0.5.0-nightly.20261205.1",
      });

      const details = {
        app_version: "0.5.0-nightly.20261205.1",
        channel: "nightly",
        created_at: "2026-12-05T12:00:00.000Z",
        face: "bad",
        linked_issue: null,
        os: "macOS 15.2",
        submission_id: "id-1",
        theme: null,
        triage_status: "new",
        triaged_at: null,
      };

      expect(result).toStrictEqual({
        body: { submissionId: "id-1" },
        status: 201,
      });
      expect(checks).toBe(1);
      expect(rows("SELECT * FROM feedback ORDER BY seq")).toStrictEqual([
        {
          ...details,
          codes: '["FB-7K3Q9M"]',
          id: "id-2",
          notes: "Quick Capture opens slowly",
          seq: 1,
        },
        {
          ...details,
          codes: "[]",
          id: "id-3",
          notes: "Add a dark theme",
          seq: 2,
        },
        {
          ...details,
          codes: '["FB-X2C4VB"]',
          id: "id-4",
          notes: "Love the shelf",
          seq: 3,
        },
      ]);
    });

    it("leaves out notes left empty, and gives a repeated code to its first note only", async () => {
      await send({
        notes: [
          { code: "FB-7K3Q9M", text: "   " },
          { code: "FB-X2C4VB", text: "one" },
          { code: "FB-X2C4VB", text: "two" },
        ],
      });

      expect(
        rows("SELECT notes, codes FROM feedback ORDER BY seq")
      ).toStrictEqual([
        { codes: '["FB-X2C4VB"]', notes: "one" },
        { codes: "[]", notes: "two" },
      ]);
    });

    it("takes a face alone, as one entry with no text", async () => {
      const { status } = await send({ face: "good" });

      expect(status).toBe(201);
      expect(rows("SELECT face, notes, codes FROM feedback")).toStrictEqual([
        { codes: "[]", face: "good", notes: "" },
      ]);
    });

    it("needs a face or some text", async () => {
      await expect(
        send({ notes: [{ code: "FB-7K3Q9M", text: "   " }] })
      ).resolves.toStrictEqual({
        body: { error: "Pick a face or write a few words." },
        status: 400,
      });
    });

    it("refuses too much text, in one note or all together, and too many notes", async () => {
      const results = await Promise.all([
        send({ notes: [{ text: "a".repeat(8001) }] }),
        send({
          notes: [{ text: "a".repeat(5000) }, { text: "b".repeat(3001) }],
        }),
        send({ notes: Array.from({ length: 51 }, () => ({ text: "hi" })) }),
        send({ notes: "a plain string" }),
      ]);

      expect(results.map(({ status }) => status)).toStrictEqual([
        400, 400, 400, 400,
      ]);
      expect(results[1]?.body.error).toBe(
        "Please keep it under 8,000 characters."
      );
      expect(checks).toBe(0);
      expect(rows("SELECT id FROM feedback")).toStrictEqual([]);
    });

    it("drops details that don't look like the app's", async () => {
      await send({
        channel: "beta",
        notes: [{ text: "hi" }],
        os: "<script>",
        version: "1 0",
      });

      expect(
        rows("SELECT app_version, os, channel FROM feedback")
      ).toStrictEqual([{ app_version: null, channel: null, os: null }]);
    });

    it("refuses a failed or missing bot check", async () => {
      await expect(
        statusOf(
          post("/api/feedback", { notes: [{ text: "hi" }], turnstile: "bad" })
        )
      ).resolves.toBe(403);
      await expect(
        statusOf(post("/api/feedback", { notes: [{ text: "hi" }] }))
      ).resolves.toBe(403);
      expect(rows("SELECT id FROM feedback")).toStrictEqual([]);
    });

    it("says so when Turnstile isn't set up", async () => {
      env = { FEEDBACK_DB: db };

      const { status } = await send({ notes: [{ text: "hi" }] });

      expect(status).toBe(503);
    });

    it("only takes JSON", async () => {
      const request = new Request("https://inset.test/api/feedback", {
        body: "notes=hi",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        method: "POST",
      });

      await expect(statusOf(request)).resolves.toBe(415);
    });
  });

  describe("reading the inbox", () => {
    beforeEach(async () => {
      await send({
        notes: [{ code: "FB-AAAA", text: "one" }, { text: "two" }],
      });
      await send({ notes: [{ text: "three" }] });
    });

    it("needs the inbox token", async () => {
      await expect(statusOf(get("/api/feedback", null))).resolves.toBe(401);
      await expect(statusOf(get("/api/feedback", "wrong"))).resolves.toBe(401);
    });

    it("refuses every request when no token is set", async () => {
      env = { FEEDBACK_DB: db };

      await expect(statusOf(get("/api/feedback", ""))).resolves.toBe(401);
    });

    it("pages through entries oldest first", async () => {
      const first = await call(get("/api/feedback?limit=2"));

      expect(first.status).toBe(200);
      expect(
        first.body.entries?.map(({ codes, notes, submission_id }) => ({
          codes,
          notes,
          submission_id,
        }))
      ).toStrictEqual([
        { codes: ["FB-AAAA"], notes: "one", submission_id: "id-1" },
        { codes: [], notes: "two", submission_id: "id-1" },
      ]);
      expect(first.body.next).toBe(2);

      const second = await call(get("/api/feedback?after=2&limit=2"));

      expect(second.body.entries?.map(({ notes }) => notes)).toStrictEqual([
        "three",
      ]);
      expect(second.body.next).toBeNull();
    });

    it("reads an entry stored without a submission as its own submission", async () => {
      db.raw.exec(
        "INSERT INTO feedback (id, created_at, notes) VALUES ('old', 'x', 'four')"
      );

      const { body, status } = await call(get("/api/feedback?after=3"));

      expect(status).toBe(200);
      expect(
        body.entries?.map(({ id, submission_id }) => ({ id, submission_id }))
      ).toStrictEqual([{ id: "old", submission_id: "old" }]);
    });

    it("records triage and filters by it", async () => {
      const triaged = await call(
        post(
          "/api/feedback/triage",
          {
            entries: [
              { id: "id-2", status: "digested", theme: "Slow capture" },
              { id: "id-3", status: "noise" },
            ],
          },
          AUTH
        )
      );

      expect(triaged).toStrictEqual({ body: { updated: 2 }, status: 200 });

      await call(
        post(
          "/api/feedback/triage",
          {
            entries: [
              {
                id: "id-2",
                issue: "levinbaenninger/inset-shelf#200",
                status: "linked",
              },
            ],
          },
          AUTH
        )
      );

      expect(
        rows(
          "SELECT id, triage_status, theme, linked_issue FROM feedback ORDER BY seq"
        )
      ).toStrictEqual([
        {
          id: "id-2",
          linked_issue: "levinbaenninger/inset-shelf#200",
          theme: "Slow capture",
          triage_status: "linked",
        },
        {
          id: "id-3",
          linked_issue: null,
          theme: null,
          triage_status: "noise",
        },
        { id: "id-5", linked_issue: null, theme: null, triage_status: "new" },
      ]);

      const fresh = await call(get("/api/feedback?status=new"));

      expect(fresh.body.entries?.map(({ id }) => id)).toStrictEqual(["id-5"]);
    });

    it("refuses a triage update in the wrong shape or without the token", async () => {
      await expect(
        statusOf(
          post(
            "/api/feedback/triage",
            { entries: [{ id: "id-2", status: "done" }] },
            AUTH
          )
        )
      ).resolves.toBe(400);
      await expect(
        statusOf(
          post(
            "/api/feedback/triage",
            { entries: [{ id: "id-2", issue: "#1", status: "linked" }] },
            AUTH
          )
        )
      ).resolves.toBe(400);
      await expect(
        statusOf(
          post("/api/feedback/triage", {
            entries: [{ id: "id-2", status: "noise" }],
          })
        )
      ).resolves.toBe(401);
    });
  });

  it("leaves other addresses to the static site", async () => {
    await expect(
      handleFeedback(new Request("https://inset.test/docs"), env, deps)
    ).resolves.toBeNull();
  });
});

const migration = (file: string) =>
  readFileSync(
    path.join(import.meta.dirname, "..", "migrations", file),
    "utf-8"
  );

describe("migration 0002", () => {
  it("makes each entry stored before it a submission of its own", () => {
    const db = new DatabaseSync(":memory:");

    db.exec(migration("0001_feedback.sql"));
    db.exec(
      "INSERT INTO feedback (id, created_at, notes) VALUES ('old-1', 'x', 'a'), ('old-2', 'x', 'b')"
    );
    db.exec(migration("0002_feedback_submissions.sql"));

    expect(
      db
        .prepare("SELECT id, submission_id FROM feedback ORDER BY seq")
        .all()
        .map((row) => ({ ...row }))
    ).toStrictEqual([
      { id: "old-1", submission_id: "old-1" },
      { id: "old-2", submission_id: "old-2" },
    ]);
  });
});

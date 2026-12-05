import { z } from "zod";

import { CodesSchema, FeedbackSchema } from "../lib/feedback";
import type { D1Database } from "./d1";

/** What the feedback routes need from the Worker's bindings (wrangler.jsonc). */
export interface FeedbackEnv {
  readonly FEEDBACK_DB: D1Database;
  /** Turnstile's secret key, a Worker secret. */
  readonly TURNSTILE_SECRET_KEY?: string;
  /** The bearer token the triage workflow reads and updates the inbox with, a Worker secret. */
  readonly FEEDBACK_INBOX_TOKEN?: string;
}

export interface FeedbackDeps {
  /** Asks Turnstile whether the form's token is good. */
  readonly verifyTurnstile: (
    token: string,
    secret: string,
    ip: string | null
  ) => Promise<boolean>;
  readonly now: () => Date;
  readonly newId: () => string;
}

const MAX_BODY_BYTES = 64 * 1024;

const PAGE_DEFAULT = 100;

const PAGE_MAX = 500;

const TRIAGE_STATUSES = [
  "new",
  "digested",
  "linked",
  "ignored",
  "noise",
] as const;

type ResponseBody =
  | { readonly error: string }
  | { readonly submissionId: string }
  | { readonly updated: number }
  | { readonly entries: readonly Entry[]; readonly next: number | null };

const json = (status: number, body: ResponseBody): Response =>
  Response.json(body, {
    headers: { "Cache-Control": "no-store" },
    status,
  });

const fail = (status: number, error: string): Response =>
  json(status, { error });

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const SiteverifySchema = z.object({ success: z.boolean() });

export const verifyWithCloudflare: FeedbackDeps["verifyTurnstile"] = async (
  token,
  secret,
  ip
) => {
  const form = new FormData();
  form.set("secret", secret);
  form.set("response", token);

  if (ip !== null) {
    form.set("remoteip", ip);
  }

  try {
    const response = await fetch(SITEVERIFY, { body: form, method: "POST" });

    if (!response.ok) {
      return false;
    }

    const reply: unknown = await response.json();
    const result = SiteverifySchema.safeParse(reply);

    return result.success && result.data.success;
  } catch {
    // Turnstile unreachable: refuse rather than store unchecked feedback.
    return false;
  }
};

/** The request's JSON body, parsed with `schema`; an empty or oversized body counts as {}. */
const readBody = async <T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<z.ZodSafeParseResult<T>> => {
  const text =
    Number(request.headers.get("Content-Length") ?? "0") > MAX_BODY_BYTES
      ? ""
      : await request.text();

  try {
    return schema.safeParse(
      text === "" || text.length > MAX_BODY_BYTES ? {} : JSON.parse(text)
    );
  } catch {
    return schema.safeParse({});
  }
};

const sha256 = async (text: string): Promise<Uint8Array> =>
  new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  );

/**
 * Whether the request carries the inbox token. Both sides are hashed first, so
 * how long the comparison takes says nothing about the secret itself.
 */
const authorized = async (
  request: Request,
  secret: string | undefined
): Promise<boolean> => {
  if (secret === undefined || secret.length < 32) {
    return false;
  }

  const header = request.headers.get("Authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const [a, b] = await Promise.all([sha256(given), sha256(secret)]);

  return a.every((byte, index) => byte === b[index]);
};

const TurnstileSchema = z.object({ turnstile: z.string().min(1).max(2048) });

/** POST /api/feedback: the /feedback page's submission, checked by Turnstile, into the inbox. */
const submit = async (
  request: Request,
  env: FeedbackEnv,
  deps: FeedbackDeps
): Promise<Response> => {
  if (
    !(request.headers.get("Content-Type") ?? "").includes("application/json")
  ) {
    return fail(415, "Send the form as JSON.");
  }

  const body = await readBody(request, z.looseObject({}));
  const feedback = FeedbackSchema.safeParse(body.data);

  if (!feedback.success) {
    return fail(
      400,
      feedback.error.issues[0]?.message ?? "The form sent nothing."
    );
  }

  if (env.TURNSTILE_SECRET_KEY === undefined) {
    return fail(503, "Feedback isn’t set up on this site yet.");
  }

  const check = TurnstileSchema.safeParse(body.data);

  if (
    !check.success ||
    !(await deps.verifyTurnstile(
      check.data.turnstile,
      env.TURNSTILE_SECRET_KEY,
      request.headers.get("CF-Connecting-IP")
    ))
  ) {
    return fail(403, "The check that you’re not a bot didn’t pass. Try again.");
  }

  const { channel, face, notes, os, version } = feedback.data;
  const submissionId = deps.newId();
  const createdAt = deps.now().toISOString();

  // One row per note, so triage can put each in its own theme; a face alone
  // is one row with no text. All rows go in one batch, so all or none land.
  await env.FEEDBACK_DB.batch(
    (notes.length === 0 ? [{ code: null, text: "" }] : notes).map((note) =>
      env.FEEDBACK_DB.prepare(
        "INSERT INTO feedback (id, submission_id, created_at, face, notes, app_version, os, channel, codes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        deps.newId(),
        submissionId,
        createdAt,
        face,
        note.text,
        version,
        os,
        channel,
        JSON.stringify(note.code === null ? [] : [note.code])
      )
    )
  );

  return json(201, { submissionId });
};

/**
 * An inbox entry as the triage workflow reads it: one note, with the code it
 * came with (codes are stored as JSON text). Entries from one Send share a
 * submission_id and its face.
 */
const RowSchema = z
  .object({
    app_version: z.string().nullable(),
    channel: z.string().nullable(),
    codes: z.string().transform((text) => {
      try {
        return CodesSchema.parse(JSON.parse(text));
      } catch {
        return [];
      }
    }),
    created_at: z.string(),
    face: z.string().nullable(),
    id: z.string(),
    linked_issue: z.string().nullable(),
    notes: z.string(),
    os: z.string().nullable(),
    seq: z.number(),
    submission_id: z.string().nullable(),
    theme: z.string().nullable(),
    triage_status: z.enum(TRIAGE_STATUSES),
    triaged_at: z.string().nullable(),
  })
  // A row the previous Worker stored after migration 0002 ran, while it was
  // still live, has no submission: it is one of its own, as 0002 made older rows.
  .transform((row) => ({ ...row, submission_id: row.submission_id ?? row.id }));

type Entry = z.infer<typeof RowSchema>;

const ListQuerySchema = z.object({
  after: z.coerce.number().int().min(0).catch(0),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX).catch(PAGE_DEFAULT),
  status: z.enum(TRIAGE_STATUSES).nullable(),
});

/** GET /api/feedback?after=<seq>&status=<status>&limit=<n>: entries for the triage workflow, oldest first. */
const list = async (url: URL, env: FeedbackEnv): Promise<Response> => {
  const query = ListQuerySchema.safeParse({
    after: url.searchParams.get("after") ?? 0,
    limit: url.searchParams.get("limit") ?? PAGE_DEFAULT,
    status: url.searchParams.get("status"),
  });

  if (!query.success) {
    return fail(400, `status is one of ${TRIAGE_STATUSES.join(", ")}.`);
  }

  const { after, limit, status } = query.data;

  const statement =
    status === null
      ? env.FEEDBACK_DB.prepare(
          "SELECT * FROM feedback WHERE seq > ? ORDER BY seq LIMIT ?"
        ).bind(after, limit)
      : env.FEEDBACK_DB.prepare(
          "SELECT * FROM feedback WHERE seq > ? AND triage_status = ? ORDER BY seq LIMIT ?"
        ).bind(after, status, limit);

  const { results } = await statement.all();
  const entries = z.array(RowSchema).parse(results);

  return json(200, {
    entries,
    next: entries.length === limit ? (entries.at(-1)?.seq ?? null) : null,
  });
};

const TriageSchema = z.object({
  entries: z
    .array(
      z.object({
        id: z.string().max(64),
        // e.g. levinbaenninger/inset-shelf#151
        issue: z
          .string()
          .regex(/^[\w.-]+\/[\w.-]+#\d+$/u)
          .nullish()
          .transform((issue) => issue ?? null),
        status: z.enum(TRIAGE_STATUSES),
        theme: z
          .string()
          .max(200)
          .nullish()
          .transform((theme) => theme ?? null),
      })
    )
    .min(1)
    .max(500),
});

/**
 * POST /api/feedback/triage: what triage did with each entry. A theme or
 * issue left out keeps the one stored, so /apply can add the issue later.
 */
const triage = async (
  request: Request,
  env: FeedbackEnv,
  deps: FeedbackDeps
): Promise<Response> => {
  const body = await readBody(request, TriageSchema);

  if (!body.success) {
    return fail(
      400,
      "Send { entries: [{ id, status, theme?, issue? }] }, at most 500."
    );
  }

  const at = deps.now().toISOString();

  await env.FEEDBACK_DB.batch(
    body.data.entries.map((update) =>
      env.FEEDBACK_DB.prepare(
        "UPDATE feedback SET triage_status = ?, theme = COALESCE(?, theme), linked_issue = COALESCE(?, linked_issue), triaged_at = ? WHERE id = ?"
      ).bind(update.status, update.theme, update.issue, at, update.id)
    )
  );

  return json(200, { updated: body.data.entries.length });
};

/** The feedback routes, or null for any other address. */
export const handleFeedback = async (
  request: Request,
  env: FeedbackEnv,
  deps: FeedbackDeps
): Promise<Response | null> => {
  const url = new URL(request.url);

  if (url.pathname === "/api/feedback") {
    if (request.method === "POST") {
      return await submit(request, env, deps);
    }

    if (request.method === "GET") {
      return (await authorized(request, env.FEEDBACK_INBOX_TOKEN))
        ? await list(url, env)
        : fail(401, "Unauthorized.");
    }

    return fail(405, "Method not allowed.");
  }

  if (url.pathname === "/api/feedback/triage") {
    if (request.method !== "POST") {
      return fail(405, "Method not allowed.");
    }

    return (await authorized(request, env.FEEDBACK_INBOX_TOKEN))
      ? await triage(request, env, deps)
      : fail(401, "Unauthorized.");
  }

  return null;
};

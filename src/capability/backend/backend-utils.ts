import { z } from "zod";
import { cut, terminalLine } from "../../text/text-utils.ts";
import { backendAccess, problemBody } from "./schemas/backend-schema.ts";
import type { AnswerOf, BackendSettingsResult } from "./types/backend.ts";

const SHOWN_ERRORS = 5;

const SHOWN_CHARS = 1_000;

/** `name` gives the words for a key of the settings that is wrong; the key is empty for the settings as a whole. */
export function checkedAccess(value: unknown, name: (key: string) => string): BackendSettingsResult {
  const parsed = backendAccess.safeParse(value);

  if (parsed.success) return { kind: "set", access: parsed.data };

  const problem = parsed.error.issues.map((issue) => `${name(issue.path.join("."))} ${issue.message}`).join("; ");

  return { kind: "invalid", problem };
}

/** The settings in the text of a backend.json at `path`. */
export function accessFromFile(text: string, path: string): BackendSettingsResult {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return { kind: "invalid", problem: `${path}: not valid JSON` };
  }

  return checkedAccess(value, (key) => (key === "" ? path : `${path}: ${key}`));
}

/** Why a review does not start with a backend that cannot be used. */
export function unusableBackend(url: string, reason: string): string {
  return `the backend at ${url} cannot be used, so the review did not start and no model was called: ${reason}; check its address and token and run again, or unset both to review without a backend`;
}

/** What an answer that is no success says: the fields of the backend's problem, or the text as it came. */
export function answerText(status: number, answer: string): string {
  const head = `HTTP ${status}`;
  const body = answer.trim();

  if (body === "") return head;

  let value: unknown;

  try {
    value = JSON.parse(body);
  } catch {
    return `${head}: ${body}`;
  }

  const parsed = problemBody.safeParse(value);

  if (!parsed.success) return `${head}: ${body}`;

  const { code, detail, errors = [] } = parsed.data;
  const listed = errors.slice(0, SHOWN_ERRORS).map((error) => `${error.path} ${error.message}`);
  const more = errors.length > listed.length ? [`and ${errors.length - listed.length} more`] : [];
  const parts = [code, detail, [...listed, ...more].join("; ")].filter((part) => part !== undefined && part !== "");

  return `${head}: ${parts.length === 0 ? body : parts.join(": ")}`;
}

/** One line of outside text without the token; a text that is cut says so. */
export function shownAnswer(text: string, token: string): string {
  const shown = cut(text.replaceAll(token, "[token]"), SHOWN_CHARS);
  const line = terminalLine(shown.text);

  return shown.cut ? `${line} [cut at ${SHOWN_CHARS} characters]` : line;
}

/** The value in a successful answer of the backend; `what` names it when the answer holds something else. */
export function answerOf<T>(body: string, schema: z.ZodType<T>, what: string): AnswerOf<T> {
  let value: unknown;

  try {
    value = JSON.parse(body);
  } catch {
    return { ok: false, reason: "the answer is not valid JSON" };
  }

  const parsed = schema.safeParse(value);

  if (parsed.success) return { ok: true, value: parsed.data };

  return { ok: false, reason: `the answer is no ${what}: ${z.prettifyError(parsed.error)}` };
}

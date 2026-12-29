import { issueMessages } from "../../validation/validation-utils.ts";
import { runRecordSchema } from "./schemas/run-record-schema.ts";
import type { RunRecordRead } from "./types/run-record.ts";

/** Whether the text of the file at `path` is a run record, and of which run. */
export function readRunRecord(text: string, path: string): RunRecordRead {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: `${path}: not valid JSON` };
  }

  const parsed = runRecordSchema.safeParse(value);

  if (parsed.success) return { ok: true, runId: parsed.data.run_id, text };

  return { ok: false, error: `${path}: not a run record: ${issueMessages(parsed.error.issues, value).join("; ")}` };
}

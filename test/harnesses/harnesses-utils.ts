import { type Class, IocApplication } from "@asenajs/ioc";
import { KitNames } from "@kerpetensh/harness-kit";
import { Names } from "../../src/app/Names.ts";
import { Telemetry } from "../../src/capability/telemetry/Telemetry.ts";
import { otlpExporters } from "../../src/capability/telemetry/telemetry-utils.ts";
import { JudgeContext } from "../../src/harnesses/judge/JudgeContext.ts";
import { patchChangesFile } from "../../src/harnesses/judge/judge-utils.ts";
import type { JudgeRequest } from "../../src/harnesses/judge/types/judge.ts";
import { Prompts } from "../../src/harnesses/Prompts.ts";
import { ReviewerContext } from "../../src/harnesses/review/ReviewerContext.ts";
import { knownByFile } from "../../src/harnesses/review/review-utils.ts";
import type { ChangeInput } from "../../src/harnesses/review/types/review.ts";
import { Logger } from "../../src/log/Logger.ts";
import { quietLogger } from "../test-utils.ts";
import { CapturingLogger } from "./CapturingLogger.ts";
import type { CapturedLine, SessionInputText } from "./types/harnesses.ts";

export const log = new Logger({ level: "error", write: () => {} });

export function capturingLogger(): { readonly log: Logger; readonly lines: CapturedLine[] } {
  const lines: CapturedLine[] = [];

  return { log: new CapturingLogger(lines), lines };
}

export async function component<T>(target: Class<T>, components: readonly Class[]): Promise<T> {
  const app = await IocApplication.create({
    components: [Prompts, Logger, Telemetry, ...components],
    instances: {
      [Names.ENV]: {},
      [Names.TELEMETRY_EXPORTERS]: otlpExporters,
      [KitNames.IO]: { out: () => {}, err: () => {} },
    },
    logger: quietLogger(),
  });

  await app.start();

  return app.resolve(target);
}

/** The line a reviewer session with one part gets after the diff. */
export const REVIEW_TASK =
  "Review the change now: its diff is above. Write every defect you suspect into the notebook. When you are done, end with a short reply without a tool call, as your instructions describe.";

/**
 * What a reviewer session with one part is given about `change`: what the change is, in the next message its diff,
 * and then the line that tells it to review the diff.
 */
export function reviewerInput(change: ChangeInput, nonce: string): SessionInputText {
  const split = { parts: change.part?.count ?? 1, oneSession: false };
  const head = new ReviewerContext({ kind: "change", change, split }, nonce);
  const diff = new ReviewerContext({ kind: "diff", change, split }, nonce);

  return { text: `${head.text}\n${diff.text}\n${REVIEW_TASK}`, notes: [...head.notes, ...diff.notes] };
}

/** What a judge session with one finding is given: what the change is, its diff, and then the finding. */
export function judgeInput(request: JudgeRequest, nonce: string): SessionInputText {
  const { change, finding } = request;
  const split = { parts: change.part?.count ?? 1, oneSession: false };
  const limit = change.part?.cut?.limit ?? ReviewerContext.SPEC.MAX_PATCH_CHARS;

  const messages = [
    new JudgeContext({ kind: "change", change, split }, nonce),
    new JudgeContext({ kind: "diff", change, split }, nonce),
    new JudgeContext(
      {
        kind: "finding",
        finding,
        key: "finding-1",
        diffShowsFile: patchChangesFile(change.patch.slice(0, limit), finding.file),
        known: knownByFile(change.known).get(finding.file) ?? [],
      },
      nonce,
    ),
  ];

  return {
    text: messages.map((message) => message.text).join("\n"),
    notes: messages.flatMap((message) => message.notes),
  };
}

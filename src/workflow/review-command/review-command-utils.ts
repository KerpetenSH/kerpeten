import { terminalLine } from "../../text/text-utils.ts";
import { planFailureMessage } from "../workflow-utils.ts";

/** The line for a review the ChatGPT plan stopped, after an error or after a result. */
export function planStopMessage(failure: Error): string {
  return `the review stopped and gave no result: ${terminalLine(planFailureMessage(failure))}`;
}

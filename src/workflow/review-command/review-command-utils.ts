import { terminalLine } from "../../text/text-utils.ts";
import { planFailureMessage } from "../workflow-utils.ts";

export function planStopMessage(failure: Error): string {
  return `the review stopped and gave no result: ${terminalLine(planFailureMessage(failure))}`;
}

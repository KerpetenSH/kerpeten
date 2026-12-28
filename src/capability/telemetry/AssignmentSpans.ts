import type { Assignment, HarnessEvents } from "@kerpetensh/harness-kit";
import { SpanStatusCode } from "@opentelemetry/api";
import { assignmentSpan, usageAttributes } from "./telemetry-utils.ts";
import type { ActiveSpan, AgentCall, TelemetryAttributes } from "./types/telemetry.ts";

/** Gives each finding or part a span of its own in a session that does several, below the span of the session. */
export class AssignmentSpans implements HarnessEvents {
  public readonly name = "telemetry assignments";

  public readonly isolate = true;

  private readonly call: AgentCall;
  private readonly session: ActiveSpan;
  private readonly start: (name: string, attributes: TelemetryAttributes) => ActiveSpan;

  public constructor(
    call: AgentCall,
    session: ActiveSpan,
    start: (name: string, attributes: TelemetryAttributes) => ActiveSpan,
  ) {
    this.call = call;
    this.session = session;
    this.start = start;
  }

  public onAssignment(assignment: Assignment): void {
    this.close();

    const described = assignmentSpan(this.call, assignment);

    if (described !== undefined) this.session.assignment = this.start(described.name, described.attributes);
  }

  /** `failure` is why the session ended while the finding or part was still open. */
  public close(failure?: string): void {
    const { assignment } = this.session;

    this.session.assignment = undefined;

    if (assignment?.agent === undefined) return;

    assignment.span.setAttributes(usageAttributes(assignment.agent));

    if (failure !== undefined) {
      assignment.span.setAttribute("error.type", failure).setStatus({ code: SpanStatusCode.ERROR });
    }

    assignment.span.end();
  }
}

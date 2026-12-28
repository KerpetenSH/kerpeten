import type { Counter, Histogram, Meter } from "@opentelemetry/api";
import { definedAttributes } from "./telemetry-utils.ts";
import type { CallTokens, ReportedFinding, TelemetryAttributes } from "./types/telemetry.ts";

/** The metrics of a review. Every attribute value comes from a bounded set: no commit, path, number or id. */
export class ReviewInstruments {
  private static readonly MODEL_CALL_SECONDS = [
    0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, 1.28, 2.56, 5.12, 10.24, 20.48, 40.96, 81.92,
  ];

  private static readonly TOKENS = [
    1, 4, 16, 64, 256, 1024, 4096, 16_384, 65_536, 262_144, 1_048_576, 4_194_304, 16_777_216, 67_108_864,
  ];

  private static readonly TOOL_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60];

  private static readonly REVIEW_SECONDS = [5, 10, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600];

  private readonly modelCallDuration: Histogram;
  private readonly inputTokens: Histogram;
  private readonly outputTokens: Histogram;
  private readonly cacheReadTokens: Counter;
  private readonly cacheWriteTokens: Counter;
  private readonly toolDuration: Histogram;
  private readonly reviewDuration: Histogram;
  private readonly findings: Counter;

  public constructor(meter: Meter) {
    this.modelCallDuration = meter.createHistogram("gen_ai.client.inference.duration", {
      description: "GenAI client inference operation duration.",
      unit: "s",
      advice: { explicitBucketBoundaries: ReviewInstruments.MODEL_CALL_SECONDS },
    });

    this.inputTokens = meter.createHistogram("gen_ai.client.inference.operation.input_tokens", {
      description: "The number of input (prompt) tokens used per inference operation.",
      unit: "{token}",
      advice: { explicitBucketBoundaries: ReviewInstruments.TOKENS },
    });

    this.outputTokens = meter.createHistogram("gen_ai.client.inference.operation.output_tokens", {
      description: "The number of output (completion) tokens used per inference operation.",
      unit: "{token}",
      advice: { explicitBucketBoundaries: ReviewInstruments.TOKENS },
    });

    this.cacheReadTokens = meter.createCounter("gen_ai.client.inference.usage.cache_read.input_tokens", {
      description: "The number of input tokens served from a provider-managed cache.",
      unit: "{token}",
    });

    this.cacheWriteTokens = meter.createCounter("gen_ai.client.inference.usage.cache_write.input_tokens", {
      description: "The number of input tokens written to a provider-managed cache.",
      unit: "{token}",
    });

    this.toolDuration = meter.createHistogram("kerpeten.tool.duration", {
      description: "Duration of the tool calls of the reviewer, the judge and the guide.",
      unit: "s",
      advice: { explicitBucketBoundaries: ReviewInstruments.TOOL_SECONDS },
    });

    this.reviewDuration = meter.createHistogram("kerpeten.review.duration", {
      description: "Duration of a review, by its outcome.",
      unit: "s",
      advice: { explicitBucketBoundaries: ReviewInstruments.REVIEW_SECONDS },
    });

    this.findings = meter.createCounter("kerpeten.review.findings", {
      description: "Findings of the reviews.",
      unit: "{finding}",
    });
  }

  /** A count the provider did not give, as for a call that failed, is not recorded as 0. */
  public modelCall(seconds: number, tokens: CallTokens, attributes: TelemetryAttributes): void {
    const defined = definedAttributes(attributes);

    this.modelCallDuration.record(seconds, defined);

    if (tokens.input !== undefined) this.inputTokens.record(tokens.input, defined);
    if (tokens.output !== undefined) this.outputTokens.record(tokens.output, defined);

    const cached = { ...defined, "gen_ai.token.modality": "text" };

    if (tokens.cacheRead) this.cacheReadTokens.add(tokens.cacheRead, cached);
    if (tokens.cacheWrite) this.cacheWriteTokens.add(tokens.cacheWrite, cached);
  }

  public toolCall(seconds: number, attributes: TelemetryAttributes): void {
    this.toolDuration.record(seconds, definedAttributes(attributes));
  }

  public review(seconds: number, attributes: TelemetryAttributes): void {
    this.reviewDuration.record(seconds, definedAttributes(attributes));
  }

  public finding({ category, priority, action, extra_review }: ReportedFinding): void {
    this.findings.add(1, {
      ...(extra_review === undefined ? {} : { "kerpeten.extra_review.name": extra_review }),
      "kerpeten.finding.category": category,
      "kerpeten.finding.priority": priority ?? "none",
      "kerpeten.finding.action": action,
    });
  }
}

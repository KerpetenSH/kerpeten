import { cut } from "../../text/text-utils.ts";
import { withoutTokens } from "../mcp/mcp-utils.ts";
import type { AttributeValue, CaptureGroup, TelemetrySettings } from "./types/telemetry.ts";

/** Turns content into attributes, but only that of the groups the user opened, and never with a credential in it. */
export class Capture {
  public static readonly MAX_CHARS = 16_384;

  private readonly groups: ReadonlySet<CaptureGroup>;
  private readonly secrets: readonly string[];

  public constructor({ capture, secrets }: Pick<TelemetrySettings, "capture" | "secrets">) {
    this.groups = capture;
    this.secrets = secrets;
  }

  public opens(group: CaptureGroup): boolean {
    return this.groups.has(group);
  }

  /** `values` by attribute name. One that is cut has a second attribute, `kerpeten.truncated.<name>`, with its whole length. */
  public attributes(group: CaptureGroup, values: Readonly<Record<string, unknown>>): Record<string, AttributeValue> {
    const attributes: Record<string, AttributeValue> = {};

    if (!this.opens(group)) return attributes;

    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) continue;

      if (typeof value === "number") {
        attributes[name] = value;
        continue;
      }

      const text = withoutTokens(typeof value === "string" ? value : JSON.stringify(value), this.secrets);
      const shown = cut(text, Capture.MAX_CHARS);

      attributes[name] = shown.text;

      if (shown.cut) attributes[`kerpeten.truncated.${name}`] = text.length;
    }

    return attributes;
  }

  public redacted(text: string): string {
    return withoutTokens(text, this.secrets);
  }
}

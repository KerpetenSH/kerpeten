import type { GuideFinding, GuideStop, ReviewGuide } from "../../harnesses/guide/types/guide.ts";
import { shortLine } from "../../text/text-utils.ts";
import type { SkippedFile } from "../change/types/change.ts";
import type { Priority } from "../scoring/types/scoring.ts";
import { CommentTexts } from "./CommentTexts.ts";
import { guideCommentMarker, safeBlock, safeLine, safePath } from "./comment-utils.ts";
import { GuideWords } from "./GuideWords.ts";
import type { GuideComment, GuideWordSet } from "./types/comment.ts";

/** The guide comment: no longer than `CommentTexts.MAX_COMMENT`, its stops in order until the room ends, the marker last. */
export class GuideTexts {
  private static readonly MAX_ITEMS = 30;

  private static readonly MAX_LIST = 8_000;

  private static readonly MAX_RULE = 200;

  private static readonly MAX_TITLE = 200;

  private static readonly PARAGRAPH = "\n\n";

  private static readonly RULE = "---";

  private static readonly SEPARATOR = " · ";

  private readonly words: GuideWordSet = GuideWords.ENGLISH;

  public comment(guide: ReviewGuide): GuideComment {
    const { words } = this;

    const head = [
      words.heading,
      words.describes(guide.headSha),
      safeBlock(guide.summary.trim()),
      `${words.flow}\n\n${guide.stages.map((stage, index) => `${index + 1}. ${safeLine(stage.name)}${GuideTexts.SEPARATOR}${words.stages[stage.status]}`).join("\n")}`,
    ];

    const tail = [
      ...this.section(
        words.mechanical,
        words.mechanicalNote,
        guide.mechanical.map((file) => this.skipped(file)),
      ),
      ...this.section(
        words.notReviewed,
        words.notReviewedNote,
        guide.notReviewed.map((path) => `- ${this.path(path)}`),
      ),
      ...this.section(
        words.otherFindings,
        "",
        guide.otherFindings.map((finding) => this.finding(finding)),
      ),
      GuideTexts.RULE,
      words.blindSpot,
      guideCommentMarker(guide.headSha).line(),
    ];

    const stops = guide.stops.map((stop, index) => this.joined([GuideTexts.RULE, this.stop(stop, index + 1)]));
    const shown = this.shown(this.joined([...head, ...tail]).length, stops);
    const omittedStops = stops.length - shown;

    return {
      body: this.joined([
        ...head,
        ...stops.slice(0, shown),
        ...(omittedStops > 0 ? [words.stopsOmitted(omittedStops)] : []),
        ...tail,
      ]),
      omittedStops,
    };
  }

  private stop(stop: GuideStop, number: number): string {
    const { words } = this;
    const title = safeLine(shortLine(stop.title, GuideTexts.MAX_TITLE));

    return this.joined([
      `### ${number}. ${title}${GuideTexts.SEPARATOR}${words.depths[stop.depth]}`,
      `${words.files} ${this.limited(stop.files.map((file) => this.path(file))).join(", ")}`,
      `${words.check} ${safeLine(stop.check)}`,
      stop.findings.length === 0
        ? ""
        : `${words.findings}\n\n${this.limited(stop.findings.map((finding) => this.finding(finding))).join("\n")}`,
    ]);
  }

  private section(heading: string, note: string, items: readonly string[]): string[] {
    if (items.length === 0) return [];

    return [GuideTexts.RULE, heading, ...(note === "" ? [] : [note]), this.limited(items).join("\n")];
  }

  private finding(finding: GuideFinding): string {
    const { file, start_line: start, end_line: end, priority, score } = finding;

    const place = safePath(file, start === end ? `:${start}` : `:${start}-${end}`);

    const title = safeLine(shortLine(finding.title, GuideTexts.MAX_TITLE));

    return `- ${[`${this.badge(priority)} ${priority}`, `score ${score}`, place, title].join(GuideTexts.SEPARATOR)}`;
  }

  private skipped(file: SkippedFile): string {
    const why = file.pattern === undefined ? file.rule : `${file.rule}: ${file.pattern}`;

    return `- ${this.path(file.path)} (${safeLine(shortLine(why, GuideTexts.MAX_RULE))})`;
  }

  private path(path: string): string {
    return safePath(path);
  }

  private limited(items: readonly string[]): string[] {
    let length = 0;
    let shown = 0;

    for (const item of items) {
      length += item.length;

      if (shown === GuideTexts.MAX_ITEMS || (shown > 0 && length > GuideTexts.MAX_LIST)) break;

      shown++;
    }

    const more = items.length - shown;

    return more > 0 ? [...items.slice(0, shown), this.words.more(more)] : [...items];
  }

  private badge(priority: Priority): string {
    const badge: string | undefined = CommentTexts.PRIORITY_BADGES[priority];

    if (badge === undefined) throw new RangeError(`a finding has an unknown priority: ${String(priority)}`);

    return badge;
  }

  private shown(fixed: number, stops: readonly string[]): number {
    const gap = GuideTexts.PARAGRAPH.length;
    let length = stops.reduce((sum, stop) => sum + stop.length + gap, fixed);

    for (let shown = stops.length; shown >= 0; shown--) {
      const omitted = stops.length - shown;
      const note = omitted === 0 ? 0 : this.words.stopsOmitted(omitted).length + gap;

      if (length + note <= CommentTexts.MAX_COMMENT) return shown;

      length -= (stops[shown - 1]?.length ?? 0) + gap;
    }

    throw new RangeError("the guide comment has no room for its own text");
  }

  private joined(parts: readonly string[]): string {
    return parts.filter((part) => part !== "").join(GuideTexts.PARAGRAPH);
  }
}

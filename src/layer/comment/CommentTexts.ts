import type { ReviewerFinding } from "../../harnesses/review/types/review.ts";
import { cut, oneLine, shortLine } from "../../text/text-utils.ts";
import type { CutText } from "../../text/types/text.ts";
import { countedVerdict } from "../scoring/scoring-utils.ts";
import type { Priority } from "../scoring/types/scoring.ts";
import { CommentWords } from "./CommentWords.ts";
import { findingCommentMarker, safeBlock, safeCode, safeLine, summaryCommentMarker } from "./comment-utils.ts";
import type {
  CommentWordSet,
  ConfigNotice,
  ExtraReviewCounts,
  ExtraReviewFacts,
  LineComment,
  RankedFinding,
  ReviewedCommits,
  SummaryComment,
  SummaryFacts,
} from "./types/comment.ts";

/** No text is longer than `MAX_COMMENT`, and the hidden marker is never cut. */
export class CommentTexts {
  public static readonly MAX_COMMENT = 60_000;

  public static readonly MAX_TITLE = 300;

  public static readonly MAX_FIX = 10_000;

  public static readonly MAX_SUMMARY_BODY = 10_000;

  public static readonly MAX_QUESTION = 1_000;

  private static readonly MAX_REASON = 100;

  private static readonly PARAGRAPH = "\n\n";

  public static readonly RULE = "---";

  public static readonly THUMBS_DOWN_NOTE = `<sub>${CommentWords.ENGLISH.thumbsDown}</sub>`;

  private static readonly TITLE_CUT = "…";

  private static readonly LABEL_SEPARATOR = " · ";

  private static readonly SHORT_COMMIT = 12;

  public static readonly PRIORITY_BADGES: Readonly<Record<Priority, string>> = {
    P0: "🔴",
    P1: "🟠",
    P2: "🟡",
    P3: "⚪",
  };

  private static readonly CATEGORY_NAMES: Readonly<Record<ReviewerFinding["category"], string>> = {
    bug: "🐛 Bug",
    security: "🔒 Security",
    concurrency: "🔀 Concurrency",
    error_handling: "⚠️ Error handling",
    contract: "📜 Contract",
    performance: "⚡ Performance",
    convention: "📏 Convention",
  };

  private readonly words: CommentWordSet = CommentWords.ENGLISH;
  private readonly headSha: string;
  private readonly reviewed: ReviewedCommits;
  private readonly wholeMarker: string;
  private readonly heldMarker: string;

  public constructor(headSha: string, reviewed: ReviewedCommits) {
    this.headSha = headSha;
    this.reviewed = reviewed;
    this.wholeMarker = summaryCommentMarker(headSha).line();
    this.heldMarker = summaryCommentMarker(reviewed.fromSha).line();
  }

  public lineComment(finding: RankedFinding): LineComment {
    const { file, start_line: startLine, end_line: endLine } = finding;
    const marker = findingCommentMarker(this.headSha, file, startLine, endLine, finding.fingerprint).line();
    const title = this.title(finding);
    const head = [this.lineLabels(finding), `**${title.text}**`];
    const fix = this.fix(finding);
    const note = `${CommentTexts.THUMBS_DOWN_NOTE}\n${marker}`;
    const tail = [...this.ruled(fix.text), ...this.ruled(note)];
    const taken = this.joined([...head, ...tail]).length + CommentTexts.PARAGRAPH.length;
    const body = this.fitted(finding.body, CommentTexts.MAX_COMMENT - taken);

    return {
      file,
      startLine,
      endLine,
      body: this.joined([...head, body.text, ...tail]),
      cut: title.cut || body.cut || fix.cut,
    };
  }

  public summary(listed: readonly RankedFinding[], facts: SummaryFacts): SummaryComment {
    const { words, reviewed } = this;
    const unwritten = facts.unwritten ?? 0;
    const unjudged = facts.unjudged ?? 0;
    const limited = facts.summaryLimited ?? 0;
    const known = facts.known ?? 0;
    const extras = facts.extras ?? [];

    const empty =
      listed.length === 0 && facts.lineComments === 0 && facts.alreadyWritten === 0 && known === 0 && limited === 0;

    const quiet = empty && unwritten === 0 && unjudged === 0 && extras.every((extra) => extra.counts.unjudged === 0);

    const notReviewed = facts.notReviewed ?? 0;

    const whole =
      unwritten === 0 &&
      unjudged === 0 &&
      facts.partialReason === undefined &&
      notReviewed === 0 &&
      extras.every((extra) => extra.report.status === "completed");

    const marker = whole ? this.wholeMarker : this.heldMarker;

    const intro = (left: readonly RankedFinding[]) => [
      words.heading,
      words.reviewed(this.headSha, facts.lineComments, facts.alreadyWritten, known),
      ...(reviewed.incremental ? [words.since(reviewed.fromSha.slice(0, CommentTexts.SHORT_COMMIT))] : []),
      ...(facts.replay === undefined ? [] : [words.replayed(facts.replay)]),
      ...(facts.config === undefined ? [] : [this.configLine(facts.config)]),
      ...(unwritten > 0 ? [words.unwritten(unwritten)] : []),
      ...(unjudged > 0 ? [words.unjudged(unjudged)] : []),
      ...(facts.partialReason === undefined ? [] : [words.partial(this.reason(facts.partialReason))]),
      ...(notReviewed > 0 ? [words.notReviewed(notReviewed)] : []),
      ...extras.flatMap((extra) => this.extraWarnings(extra)),
      ...(quiet ? [words.nothing] : []),
      ...extras.flatMap((extra) => this.extraLine(extra, left)),
    ];

    const limitedNote = limited > 0 ? this.limitedNote(limited) : "";
    const items = listed.map((finding) => this.joined(this.ruled(this.summaryItem(finding))));

    const body = (shown: number) =>
      this.joined([
        ...intro(listed.slice(shown)),
        ...items.slice(0, shown),
        ...(shown < items.length ? [this.omittedNote(items.length - shown)] : []),
        limitedNote,
        marker,
      ]);

    const shown = this.shown(this.fitting(items), body);
    const omitted = items.length - shown;

    return {
      body: body(shown),
      omitted,
      ...(limited > 0 ? { limited } : {}),
    };
  }

  private extraWarnings({ report, counts }: ExtraReviewFacts): string[] {
    const name = safeCode(report.name);
    const { reviewerReason, judgeReason } = report;

    const reviewer =
      reviewerReason === undefined
        ? []
        : [
            report.status === "failed"
              ? this.words.extraFailed(name, this.reason(reviewerReason))
              : this.words.extraPartial(name, this.reason(reviewerReason)),
          ];

    const judge =
      judgeReason === undefined ? [] : [this.words.extraUnjudged(name, counts.unjudged, this.reason(judgeReason))];

    return [...reviewer, ...judge];
  }

  /** `left` holds the findings that the length of the comment leaves out. */
  private extraLine({ report, counts: planned }: ExtraReviewFacts, left: readonly RankedFinding[]): string[] {
    if (report.status === "failed") return [];

    const cutOff = left.filter((finding) => "extra_review" in finding && finding.extra_review === report.name).length;
    const counts = { ...planned, summary: planned.summary - cutOff, not_written: planned.not_written + cutOff };

    const outcomes = (Object.keys(this.words.extraOutcomes) as (keyof ExtraReviewCounts)[])
      .filter((outcome) => counts[outcome] > 0)
      .map((outcome) => this.words.extraOutcomes[outcome](counts[outcome]));

    const outcome = outcomes.length === 0 ? this.words.extraNothing : outcomes.join(", ");

    return [this.words.extraReview(safeCode(report.name), outcome)];
  }

  private configLine(notice: ConfigNotice): string {
    const commit = notice.targetSha.slice(0, CommentTexts.SHORT_COMMIT);

    return notice.kind === "not_in_force" ? this.words.configNotInForce(commit) : this.words.configFromChange(commit);
  }

  private joined(parts: readonly string[]): string {
    return parts.filter((part) => part !== "").join(CommentTexts.PARAGRAPH);
  }

  private ruled(text: string): string[] {
    return text === "" ? [] : [CommentTexts.RULE, text];
  }

  private categoryName(finding: RankedFinding): string {
    const name: string | undefined = CommentTexts.CATEGORY_NAMES[finding.category];

    if (name === undefined) throw new RangeError(`a finding has an unknown category: ${String(finding.category)}`);

    return name;
  }

  private lineLabels(finding: RankedFinding): string {
    const category = this.categoryName(finding);

    if ("judge_error" in finding) return category;

    if ("extra_review" in finding)
      return [`**${safeLine(finding.extra_review)}**`, category].join(CommentTexts.LABEL_SEPARATOR);

    const priority = `${this.priorityBadge(finding.priority)} **${finding.priority}**`;

    return [priority, category].join(CommentTexts.LABEL_SEPARATOR);
  }

  private summaryHeading(finding: RankedFinding, title: string): string {
    if ("judge_error" in finding) return `### ${title}`;

    if ("extra_review" in finding)
      return `### ${[safeLine(finding.extra_review), title].join(CommentTexts.LABEL_SEPARATOR)}`;

    const priority = `${this.priorityBadge(finding.priority)} ${finding.priority}`;

    return `### ${[priority, title].join(CommentTexts.LABEL_SEPARATOR)}`;
  }

  private priorityBadge(priority: Priority): string {
    const badge: string | undefined = CommentTexts.PRIORITY_BADGES[priority];

    if (badge === undefined) throw new RangeError(`a finding has an unknown priority: ${String(priority)}`);

    return badge;
  }

  private place(finding: RankedFinding): string {
    const { file, start_line: start, end_line: end } = finding;

    return safeCode(start === end ? `${file}:${start}` : `${file}:${start}-${end}`);
  }

  private reason(reason: string): string {
    return safeCode(shortLine(reason, CommentTexts.MAX_REASON));
  }

  private trimmed(text: string): string {
    return text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
  }

  private summaryItem(finding: RankedFinding): string {
    const place = [this.place(finding), this.categoryName(finding)].join(CommentTexts.LABEL_SEPARATOR);
    const body = this.fitted(finding.body, CommentTexts.MAX_SUMMARY_BODY);

    return this.joined([
      this.summaryHeading(finding, this.title(finding).text),
      place,
      body.text,
      this.question(finding),
      this.fix(finding).text,
    ]);
  }

  private omittedNote(omitted: number): string {
    return this.joined(this.ruled(this.words.omitted(omitted)));
  }

  private limitedNote(limited: number): string {
    return this.joined(this.ruled(this.words.summaryLimited(limited)));
  }

  private question(finding: RankedFinding): string {
    if ("judge_error" in finding || "extra_review" in finding || finding.open_question === undefined) return "";

    if (countedVerdict(finding) !== "unverified") return "";

    const question = oneLine(finding.open_question);

    if (question === "") return "";

    return this.fitted(`${this.words.openQuestion} ${question}`, CommentTexts.MAX_QUESTION).text;
  }

  /** How many items fit in a comment that holds nothing else. */
  private fitting(items: readonly string[]): number {
    let length = 0;

    const first = items.findIndex((item) => {
      length += item.length;

      return length > CommentTexts.MAX_COMMENT;
    });

    return first === -1 ? items.length : first;
  }

  private shown(count: number, body: (shown: number) => string): number {
    for (let shown = count; shown >= 0; shown--) {
      if (body(shown).length <= CommentTexts.MAX_COMMENT) return shown;
    }

    throw new RangeError("the summary comment has no room for its own text");
  }

  private title(finding: RankedFinding): CutText {
    const line = oneLine(finding.title);

    if (line === "") return { text: this.words.untitled, cut: false };

    const short = cut(line, CommentTexts.MAX_TITLE);

    return {
      text: safeLine(short.cut ? `${short.text}${CommentTexts.TITLE_CUT}` : short.text),
      cut: short.cut,
    };
  }

  private fix(finding: RankedFinding): CutText {
    const fix = finding.fix.trim();

    if (fix === "") return { text: "", cut: false };

    const heading = this.words.fix;
    const fitted = this.fitted(fix, CommentTexts.MAX_FIX - heading.length - CommentTexts.PARAGRAPH.length);

    return { text: this.joined([heading, fitted.text]), cut: fitted.cut };
  }

  private fitted(text: string, room: number): CutText {
    const source = this.trimmed(text);
    const whole = safeBlock(source);

    if (whole.length <= room) return { text: whole, cut: false };

    const left = room - this.words.cut.length - CommentTexts.PARAGRAPH.length;

    if (left < 0) throw new RangeError("a comment has no room for the text of its finding");

    let fits = 0;
    let tooLong = source.length;

    while (tooLong - fits > 1) {
      const middle = Math.floor((fits + tooLong) / 2);

      if (this.start(source, middle).length <= left) fits = middle;
      else tooLong = middle;
    }

    return { text: this.joined([this.start(source, fits), this.words.cut]), cut: true };
  }

  private start(source: string, length: number): string {
    return safeBlock(cut(source, length).text.trimEnd());
  }
}

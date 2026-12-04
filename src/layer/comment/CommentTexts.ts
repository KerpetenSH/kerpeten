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
  LineComment,
  RankedFinding,
  ReviewedCommits,
  SummaryComment,
  SummaryFacts,
} from "./types/comment.ts";

/**
 * Writes the texts of the comments of one review: the comment on the lines of a finding and the one summary comment.
 * Its fixed texts are those of `CommentWords`, English in every comment language. Every text ends with its hidden
 * marker as the last line, and the text a model wrote goes through `SafeMarkdown` first.
 *
 * No text is longer than `MAX_COMMENT`, counted as a string's length, which is never less than its characters; GitHub
 * takes 65,536 characters. A text that would be longer is cut where a reader sees it: a title ends with `…`, a body
 * and a fix end with a note that says they were cut, and the summary lists the findings that fit and says how many it
 * does not show. The marker is never cut.
 *
 * A text shows the category of its finding and the priority the scorer derived, `P0` to `P3`, each with its badge.
 * The badges and the names of the categories are fixed texts of this class, the same in every comment language;
 * nothing a model wrote chooses one. A finding the judge could not judge has no priority, so it shows no priority badge. The
 * parts of a line comment and the findings of the summary are kept apart by rules, `---`, and every rule has an empty
 * line before it, so that Markdown never takes the line above it for a heading.
 *
 * A finding of the summary that counts as unverified shows its open question, when the judge named one: that
 * question is why the finding is in the summary, and its answer settles the finding. A line comment never has one,
 * because no unverified finding gets a line comment.
 *
 * The review is of the commit `headSha`, and `reviewed` says which commits it looked at. The marker of a line comment
 * names `headSha`. The marker of the summary names the last reviewed commit of the merge request: `headSha` when the
 * run was whole, and the commit the run started from when it was not, which is so for a partial run, for a run that
 * left a changed file not reviewed, for a run with a finding the judge could not judge and for one with a
 * line comment whose write failed. The next run then reviews
 * that part again. The summary of an incremental run says that it lists only the findings of the commits after the
 * last reviewed one.
 */
export class CommentTexts {
  public static readonly MAX_COMMENT = 60_000;

  public static readonly MAX_TITLE = 300;

  public static readonly MAX_FIX = 10_000;

  public static readonly MAX_SUMMARY_BODY = 10_000;

  public static readonly MAX_QUESTION = 1_000;

  private static readonly MAX_REASON = 100;

  private static readonly PARAGRAPH = "\n\n";

  private static readonly RULE = "---";

  private static readonly TITLE_CUT = "…";

  private static readonly LABEL_SEPARATOR = " · ";

  private static readonly SHORT_COMMIT = 12;

  private static readonly PRIORITY_BADGES: Readonly<Record<Priority, string>> = {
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

  /**
   * The comment on the lines of `finding`: its priority and category, its title, its body, a rule and its fix under
   * its heading, a rule and the small note that asks for a thumbs-down, and the marker.
   */
  public lineComment(finding: RankedFinding): LineComment {
    const { file, start_line: startLine, end_line: endLine } = finding;
    const marker = findingCommentMarker(this.headSha, file, startLine, endLine).line();
    const title = this.title(finding);
    const head = [this.lineLabels(finding), `**${title.text}**`];
    const fix = this.fix(finding);
    const note = `<sub>${this.words.thumbsDown}</sub>\n${marker}`;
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

  /**
   * The summary comment: the heading, the commit and the count of line comments, the note of an incremental review,
   * the count of findings whose comment failed to be written, the count of findings the judge could not judge, the
   * note of a partial review, the note that counts the changed files that were not reviewed, the findings of `listed`
   * in their order, each after a rule, and the marker. A finding is its priority and title, its place and category,
   * its body, its open question when it counts as unverified, and its fix under its heading. With nothing listed,
   * nothing on a line, nothing already written, no failed write and no finding the judge could not judge it says that
   * the review found nothing to report; it never says so while a finding is left without its comment or without its
   * judgement.
   *
   * The marker names the reviewed commit only when the run was whole: no failed write, no finding the judge could not
   * judge, no early end and no changed file left not reviewed. Otherwise it names the commit the run started from.
   */
  public summary(listed: readonly RankedFinding[], facts: SummaryFacts): SummaryComment {
    const { words, reviewed } = this;
    const unwritten = facts.unwritten ?? 0;
    const unjudged = facts.unjudged ?? 0;
    const empty = listed.length === 0 && facts.lineComments === 0 && facts.alreadyWritten === 0;
    const quiet = empty && unwritten === 0 && unjudged === 0;
    const notReviewed = facts.notReviewed ?? 0;
    const whole = unwritten === 0 && unjudged === 0 && facts.partialReason === undefined && notReviewed === 0;
    const marker = whole ? this.wholeMarker : this.heldMarker;

    const intro = [
      words.heading,
      words.reviewed(this.headSha, facts.lineComments, facts.alreadyWritten),
      ...(reviewed.incremental ? [words.since(reviewed.fromSha.slice(0, CommentTexts.SHORT_COMMIT))] : []),
      ...(facts.config === undefined ? [] : [this.configLine(facts.config)]),
      ...(unwritten > 0 ? [words.unwritten(unwritten)] : []),
      ...(unjudged > 0 ? [words.unjudged(unjudged)] : []),
      ...(facts.partialReason === undefined ? [] : [words.partial(this.reason(facts.partialReason))]),
      ...(notReviewed > 0 ? [words.notReviewed(notReviewed)] : []),
      ...(quiet ? [words.nothing] : []),
    ];

    const items = listed.map((finding) => this.joined(this.ruled(this.summaryItem(finding))));
    const shown = this.shown(this.joined([...intro, marker]).length, items);
    const omitted = items.length - shown;

    return {
      body: this.joined([
        ...intro,
        ...items.slice(0, shown),
        ...(omitted > 0 ? [this.omittedNote(omitted)] : []),
        marker,
      ]),
      omitted,
    };
  }

  private configLine(notice: ConfigNotice): string {
    const commit = notice.targetSha.slice(0, CommentTexts.SHORT_COMMIT);

    return notice.kind === "not_in_force" ? this.words.configNotInForce(commit) : this.words.configFromChange(commit);
  }

  private joined(parts: readonly string[]): string {
    return parts.filter((part) => part !== "").join(CommentTexts.PARAGRAPH);
  }

  /** A rule and `text` after it, as two parts to join with an empty line between them; nothing for an empty text. */
  private ruled(text: string): string[] {
    return text === "" ? [] : [CommentTexts.RULE, text];
  }

  private categoryName(finding: RankedFinding): string {
    const name: string | undefined = CommentTexts.CATEGORY_NAMES[finding.category];

    if (name === undefined) throw new RangeError(`a finding has an unknown category: ${String(finding.category)}`);

    return name;
  }

  /** The first line of a line comment: the priority with its badge and the category, or the category alone for a finding the judge could not judge. */
  private lineLabels(finding: RankedFinding): string {
    const category = this.categoryName(finding);

    if ("judge_error" in finding) return category;

    const priority = `${this.priorityBadge(finding.priority)} **${finding.priority}**`;

    return [priority, category].join(CommentTexts.LABEL_SEPARATOR);
  }

  /** The heading of a finding of the summary: the priority with its badge and the title, or the title alone for a finding the judge could not judge. */
  private summaryHeading(finding: RankedFinding, title: string): string {
    if ("judge_error" in finding) return `### ${title}`;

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

  /** The text without the empty lines before it and the space after it. */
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

  /** The note that counts the findings the summary does not show, after a rule. */
  private omittedNote(omitted: number): string {
    return this.joined(this.ruled(this.words.omitted(omitted)));
  }

  /**
   * The open question of a finding that counts as unverified, on one line behind its label; empty for every other
   * finding and when the judge named no question.
   */
  private question(finding: RankedFinding): string {
    if ("judge_error" in finding || finding.open_question === undefined) return "";

    if (countedVerdict(finding) !== "unverified") return "";

    const question = oneLine(finding.open_question);

    if (question === "") return "";

    return this.fitted(`${this.words.openQuestion} ${question}`, CommentTexts.MAX_QUESTION).text;
  }

  /** How many of `items` the summary shows, from the first on, so that it stays in the limit with its fixed text of `fixed` characters. */
  private shown(fixed: number, items: readonly string[]): number {
    const gap = CommentTexts.PARAGRAPH.length;
    let length = items.reduce((sum, item) => sum + item.length + gap, fixed);

    for (let shown = items.length; shown >= 0; shown--) {
      const omitted = items.length - shown;
      const note = omitted === 0 ? 0 : this.omittedNote(omitted).length + gap;

      if (length + note <= CommentTexts.MAX_COMMENT) return shown;

      length -= (items[shown - 1]?.length ?? 0) + gap;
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

  /**
   * The fix under its heading, as a paragraph of its own, so a list or a code block in it starts at the start of a
   * line. The heading counts toward `MAX_FIX`.
   */
  private fix(finding: RankedFinding): CutText {
    const fix = finding.fix.trim();

    if (fix === "") return { text: "", cut: false };

    const heading = this.words.fix;
    const fitted = this.fitted(fix, CommentTexts.MAX_FIX - heading.length - CommentTexts.PARAGRAPH.length);

    return { text: this.joined([heading, fitted.text]), cut: fitted.cut };
  }

  /**
   * `text` made safe, in at most `room` characters. A text that is longer is cut and ends with the note that says so:
   * the longest start of it is kept that, made safe, leaves room for the note.
   */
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

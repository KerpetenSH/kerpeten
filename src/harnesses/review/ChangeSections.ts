import { cut, splitLines } from "../../text/text-utils.ts";
import { ToolLimits } from "../../tools/ToolLimits.ts";
import { skillListHeading } from "../harnesses-utils.ts";
import { RuleFiles } from "./RuleFiles.ts";
import {
  changedFilesBlock,
  commentsBlock,
  discussedBlock,
  knownByFile,
  knownFilesBlock,
  skippedFilesBlock,
} from "./review-utils.ts";
import type {
  ChangeHead,
  ChangeInput,
  ChangeReader,
  ChangeSplit,
  DataBlock,
  DiscussedFinding,
  PartCut,
  ReviewComment,
  ReviewedSince,
  ReviewerContextSpec,
  ReviewerPart,
  RuleFile,
} from "./types/review.ts";

/**
 * The blocks that say what the change is, the same for the reviewer, the judge and the guide but the comments of the
 * merge request, which only the reviewer gets: first everything but the diff, then the diff of each part in a message.
 */
export class ChangeSections {
  private static readonly COMMIT = /^[0-9a-f]{40}$/;

  private readonly spec: ReviewerContextSpec;
  private readonly dataBlock: DataBlock;
  private readonly reader: ChangeReader;

  public constructor(spec: ReviewerContextSpec, dataBlock: DataBlock, reader: ChangeReader) {
    this.spec = spec;
    this.dataBlock = dataBlock;
    this.reader = reader;
  }

  /**
   * Everything about the change but its diff: what a session is given first. `split` says how many parts the diff
   * comes in and whether this session gets all of them.
   */
  public head(request: ChangeHead, split: ChangeSplit, notes: string[]): readonly string[] {
    const title = cut(request.title, this.spec.MAX_TEXT_CHARS);
    const description = cut(request.description, this.spec.MAX_TEXT_CHARS);

    if (title.cut || description.cut) notes.push("merge request text cut");

    const changed = changedFilesBlock(request.changedFiles);

    if (changed.omitted > 0) notes.push(`${changed.omitted} changed files left out`);

    const since = request.since === undefined ? [] : this.sinceBlock(request.since, notes);
    const skipped = skippedFilesBlock(request.skippedFiles);

    if (skipped.omitted > 0) notes.push(`${skipped.omitted} skipped files left out`);

    const rules =
      request.rules.length === 0
        ? [
            "Project rule files (AGENTS.md and CLAUDE.md in the repository root):",
            this.dataBlock("rules", "(none)"),
            "",
          ]
        : request.rules.flatMap((file) => this.ruleBlock(file, notes));

    const skills = request.skills === undefined || request.skills.listed.length === 0 ? undefined : request.skills;

    if (request.skills !== undefined && request.skills.leftOut > 0) {
      notes.push(`${request.skills.leftOut} skills left out`);
    }

    const onePart = split.parts > 1 && !split.oneSession;

    return [
      "Merge request title:",
      this.dataBlock("title", title.text),
      "",
      "Merge request description:",
      this.dataBlock("description", description.text),
      "",
      ...since,
      changed.omitted > 0
        ? `Changed files (first ${request.changedFiles.length - changed.omitted} of ${request.changedFiles.length}; ${onePart ? "the rest are not listed, and the diff that follows holds only the files of one part" : "the diff that follows and the tools show the rest"}):`
        : "Changed files:",
      this.dataBlock("changed-files", changed.text),
      "",
      ...(request.skippedFiles.length === 0
        ? []
        : [
            skipped.omitted > 0
              ? `Skipped files (first ${request.skippedFiles.length - skipped.omitted} of ${request.skippedFiles.length}; they changed too, but their diff is not shown; each line is a path and the rule that skipped it):`
              : "Skipped files (they changed too, but their diff is not shown; each line is a path and the rule that skipped it):",
            this.dataBlock("skipped-files", skipped.text),
            "",
          ]),
      ...this.knownBlock(request, notes),
      ...this.writtenBlock(request.written ?? [], notes),
      ...(this.reader === "reviewer" && request.comments !== undefined
        ? this.commentsBlock(request.comments, notes)
        : []),
      ...rules,
      ...(skills === undefined ? [] : [skillListHeading(skills), this.dataBlock("skills", skills.text), ""]),
      ...(request.extraContext === undefined
        ? []
        : [
            "Extra context, given by the person who started the review:",
            this.dataBlock("extra-context", request.extraContext),
            "",
          ]),
    ];
  }

  /** The diff of the change, or of one part of it, with the note that says which part it is. */
  public diff(request: ChangeInput, split: ChangeSplit, notes: string[]): readonly string[] {
    const limit = request.part?.cut?.limit ?? this.spec.MAX_PATCH_CHARS;
    const patch = cut(request.patch, limit);

    if (patch.cut) notes.push(`diff cut at ${limit} characters`);

    const oldSide = request.since === undefined ? "the base" : "the last reviewed commit";
    const omitted = changedFilesBlock(request.changedFiles).omitted;

    const part =
      request.part === undefined ? [] : this.partBlock(request.part, split, omitted, request.changedFiles.length);

    return [
      ...part,
      patch.cut
        ? `Diff (${request.since === undefined ? "" : `a/ is ${oldSide}; `}cut at ${limit} characters; ${request.part?.cut === undefined ? "the files at the head commit hold the new code of the cut part but not its removed lines, read only the lines you need" : "the note above says how to read the rest"}):`
        : `Diff (unified, a/ is ${oldSide}, b/ is the head):`,
      this.dataBlock("diff", patch.text),
      "",
    ];
  }

  private partBlock(part: ReviewerPart, split: ChangeSplit, omitted: number, total: number): readonly string[] {
    const note = part.count > 1 ? [this.splitNote(part, split, omitted, total)] : [];

    return [...note, ...(part.cut === undefined ? [] : [this.cutNote(part.cut)]), ""];
  }

  private splitNote(part: ReviewerPart, split: ChangeSplit, omitted: number, total: number): string {
    if (split.oneSession) {
      return `This is part ${part.number} of ${part.count} of the change: the diff below holds only the files of this part.`;
    }

    const listed =
      omitted > 0
        ? `The changed files are cut at the input limit, so ${omitted} of the ${total} changed files are not listed: the diff below shows the paths of the files of this part, and a file of another part that is not listed is not shown to this session at all`
        : "The changed files list every file of the change";

    if (this.reader === "reviewer") {
      return `This review is split into ${part.count} parts by files, each reviewed in a session of its own. This is part ${part.number} of ${part.count}: the diff below holds only the files of this part. ${listed}; the other parts review the diffs of the other files, and the tools read any file at the head commit.`;
    }

    return `The change is split into ${part.count} parts by files. The finding comes from part ${part.number} of ${part.count}: the diff below holds only the files of this part. ${listed}; the tools read any file at the head commit.`;
  }

  private cutNote(cut: PartCut): string {
    const head = `The diff of the file of this part is longer than the input limit, so the diff below is cut at ${cut.limit} characters.`;

    if (this.reader !== "reviewer") return `${head}${this.readerCutNote(cut)}`;

    if (cut.lines === undefined) {
      return `${head} The cut part has no line in the file at the head commit, so nothing of it can be read; the file counts as not reviewed whole.${cut.removedLines ? " The lines the cut part removes are not shown anywhere: no tool reads the old side of the file." : ""}`;
    }

    const { from, to } = cut.lines;

    const removed = cut.removedLines
      ? " The cut part also removes lines, which are not shown anywhere: no tool reads the old side of the file, so the file counts as not reviewed whole however much of it you read."
      : cut.metaLines
        ? " The cut part also holds diff lines that are no lines of the file, such as the no-newline marker, which are not shown anywhere, so the file counts as not reviewed whole however much of it you read."
        : ` A line you do not read, or one longer than ${ToolLimits.READ_FILE_MAX_LINE_CHARS} characters that read_file cuts, leaves the file not reviewed whole.`;

    return `${head} The rest of its changes are on lines ${from} to ${to} of the file at the head commit. Read those lines with read_file page by page before you finish, from start_line ${from} on; each call returns at most ${ToolLimits.READ_FILE_MAX_LINES} lines, and its notice gives the start_line to continue with.${removed}`;
  }

  private readerCutNote(cut: PartCut): string {
    const removed = cut.removedLines
      ? " The lines the cut part removes are not shown anywhere: no tool reads the old side of the file."
      : "";

    if (cut.lines === undefined) {
      return ` The cut part has no line in the file at the head commit, so nothing of it can be read.${removed}`;
    }

    return ` The rest of its changes are on lines ${cut.lines.from} to ${cut.lines.to} of the file at the head commit: read the lines you need with read_file.${removed}`;
  }

  private sinceBlock(since: ReviewedSince, notes: string[]): readonly string[] {
    if (!ChangeSections.COMMIT.test(since.sha)) {
      throw new Error(`the last reviewed commit is no commit id: ${JSON.stringify(since.sha.slice(0, 80))}`);
    }

    const messages = cut(since.commitMessages, this.spec.MAX_TEXT_CHARS);

    if (messages.cut) notes.push("commit messages since the last review cut");

    const scope =
      this.reader === "reviewer"
        ? "The changed files below and the diff that follows hold only the commits after that commit: review what these commits change, not the earlier part of the merge request."
        : "The changed files below and the diff that follows hold only the commits after that commit.";

    return [
      `This merge request was reviewed before, up to commit ${since.sha}. ${scope} The tools still read the whole files at the head commit.`,
      "",
      "Messages of the commits since the last review:",
      this.dataBlock("commits-since-last-review", messages.text.trim() === "" ? "(none)" : messages.text),
      "",
    ];
  }

  /** The judge gets the known findings of a file with the finding on it, so its first message holds none. */
  private knownBlock(request: ChangeHead, notes: string[]): readonly string[] {
    if (this.reader === "judge") return [];

    if (this.reader === "guide") {
      const discussed = discussedBlock(request.known);

      if (discussed.omitted > 0) notes.push(`${discussed.omitted} known findings left out`);

      return ["Already discussed or known findings:", this.dataBlock("discussed", discussed.text), ""];
    }

    if (request.known.length === 0) return [];

    const listed = knownFilesBlock(request.known, request.changedFiles);
    const files = knownByFile(request.known);
    const others = files.size - request.changedFiles.filter((file) => files.has(file)).length + listed.omitted;

    if (listed.omitted > 0) notes.push(`${listed.omitted} changed files with known findings not listed`);

    return [
      `Known findings (each line is a changed file and how many findings on it the team marked as not wanted${others === 0 ? "" : `; ${others} more ${others === 1 ? "file has" : "files have"} known findings`}):`,
      this.dataBlock("known-files", listed.text),
      "Before you write a finding on a file with known findings, read them with read_known_findings: write_note refuses the finding until then. Do not report a known finding again, also not in other words or on other lines. Another defect in the same file is still a finding.",
      "",
    ];
  }

  private writtenBlock(written: readonly DiscussedFinding[], notes: string[]): readonly string[] {
    if (written.length === 0) return [];

    const block = discussedBlock(written);

    if (block.omitted > 0) notes.push(`${block.omitted} findings of an earlier session left out`);

    return [
      "Findings an earlier session of this review wrote (do not report these again):",
      this.dataBlock("written", block.text),
      "",
    ];
  }

  private commentsBlock(comments: readonly ReviewComment[], notes: string[]): readonly string[] {
    const block = commentsBlock(comments);
    const shown = block.total - block.omitted;

    if (block.omitted > 0) notes.push(`${block.omitted} merge request comments left out`);

    if (block.cut > 0) {
      notes.push(`${block.cut} merge request comments cut at ${this.spec.MAX_COMMENT_CHARS} characters`);
    }

    const newest = block.omitted > 0 ? `the newest ${shown} of ${block.total}; ` : "";

    return [
      `Comments on the merge request (${newest}each reply stands under the comment it answers; "by Kerpeten" marks a comment this tool wrote in an earlier review, every other comment is by a person):`,
      this.dataBlock("comments", block.text),
      "",
    ];
  }

  private ruleBlock(file: RuleFile, notes: string[]): readonly string[] {
    const max = this.spec.MAX_RULE_FILE_CHARS;
    const text = cut(file.text, max);

    if (text.cut) notes.push(`${file.name} cut at ${max} characters`);

    const lines = splitLines(text.text).map((line, index) => `${index + 1}\t${line}`);

    const review = file.name === RuleFiles.REVIEW;
    const organization = file.name === RuleFiles.ORGANIZATION;

    const details = [
      ...(organization
        ? [
            "set by the organization; they say what to emphasize, always report or leave out, and hold where another file disagrees",
          ]
        : []),
      ...(review ? ["as on the branch the change goes into"] : []),
      ...(file.sameText.length === 0 ? [] : [`${file.sameText.join(" and ")} has the same text`]),
      "each line starts with its number and a tab",
      ...(text.cut
        ? [
            review || organization
              ? `cut at ${max} characters`
              : `cut at ${max} characters; read the rest with read_file`,
          ]
        : []),
    ];

    const kind = organization
      ? "Review instructions of the organization"
      : review
        ? "Project review instructions"
        : "Project rule file";

    return [
      `${kind} ${file.name} (${details.join("; ")}):`,
      this.dataBlock(`rules-${file.name}`, lines.join("\n")),
      "",
    ];
  }
}

import { Context, ContextBase, contextSpec } from "@kerpetensh/harness-kit";
import type { SkippedFile } from "../../layer/change/types/change.ts";
import { LineSplitter } from "../../text/LineSplitter.ts";
import { cut, shortLine, terminalLine } from "../../text/text-utils.ts";
import { ToolLimits } from "../../tools/ToolLimits.ts";
import type {
  DiscussedFinding,
  ListBlock,
  PartCut,
  ReviewedSince,
  ReviewerContextSpec,
  ReviewerPart,
  ReviewerRequest,
  RuleFile,
} from "./types/review.ts";

/**
 * The text the reviewer gets with its instructions: the title and the description of the merge request, the changed
 * files, the diff, the known findings, the rule files and the extra context, each piece of outside text in a data
 * block. Whatever is cut to a limit is said in the heading of its block and in the notes.
 *
 * The files the change filter skipped stand in a block of their own after the changed files, one line each with the
 * path and the rule, so the reviewer knows that the change holds more than its diff shows. The block is there only
 * when a file was skipped. A path is written on one line with no control character in it, so each line is one file.
 *
 * For an incremental review the diff holds only the commits after the last reviewed one. The reviewer is told so here,
 * not in its instructions: one sentence before the changed files, the messages of those commits in a data block, and
 * a heading of the diff that says its old side is the last reviewed commit. Its tools still read the whole files at
 * the head commit.
 *
 * A request with a part note is one session of a split review. The note stands before the changed files: which part
 * of how many it is, that the diff holds the files of this part alone while the changed files are all of them or,
 * when their list is cut at its limit, that the paths of some files of the other parts are not shown, and, when the
 * diff of the part's one file is cut at the input limit, which lines of that file at the head commit hold the rest of
 * its changes and that they are to be read with `read_file` page by page; a cut part that removes lines leaves the
 * file not reviewed whole, since no tool reads them, and the note says so. A request without a part note gets no
 * such text, so the review of one part whose diff fits is the review of the whole diff.
 */
@Context({
  MAX_PATCH_CHARS: 400_000,
  MAX_DISCUSSED_ITEMS: 200,
  MAX_DISCUSSED_CHARS: 40_000,
  MAX_TEXT_CHARS: 20_000,
  MAX_CHANGED_FILES: 2_000,
  MAX_CHANGED_FILES_CHARS: 100_000,
  MAX_SKIPPED_FILES: 200,
  MAX_SKIPPED_FILES_CHARS: 10_000,
  MAX_RULE_FILE_CHARS: 40_000,
})
export class ReviewerContext extends ContextBase<ReviewerContextSpec, ReviewerRequest> {
  private static readonly COMMIT = /^[0-9a-f]{40}$/;

  protected sections(request: ReviewerRequest, notes: string[]): readonly string[] {
    const title = cut(request.title, this.spec.MAX_TEXT_CHARS);
    const description = cut(request.description, this.spec.MAX_TEXT_CHARS);
    const patch = cut(request.patch, this.spec.MAX_PATCH_CHARS);

    if (title.cut || description.cut) notes.push("merge request text cut");
    if (patch.cut) notes.push(`diff cut at ${this.spec.MAX_PATCH_CHARS} characters`);

    const discussed = ReviewerContext.discussedBlock(request.known);

    if (discussed.omitted > 0) notes.push(`${discussed.omitted} known findings left out`);

    const changed = ReviewerContext.changedFilesBlock(request.changedFiles);

    if (changed.omitted > 0) notes.push(`${changed.omitted} changed files left out`);

    const oldSide = request.since === undefined ? "the base" : "the last reviewed commit";
    const since = request.since === undefined ? [] : this.sinceBlock(request.since, notes);

    const part =
      request.part === undefined
        ? []
        : ReviewerContext.partBlock(request.part, changed.omitted, request.changedFiles.length);

    const skipped = ReviewerContext.skippedFilesBlock(request.skippedFiles);

    if (skipped.omitted > 0) notes.push(`${skipped.omitted} skipped files left out`);

    const rules =
      request.rules.length === 0
        ? [
            "Project rule files (AGENTS.md and CLAUDE.md in the repository root):",
            this.dataBlock("rules", "(none)"),
            "",
          ]
        : request.rules.flatMap((file) => this.ruleBlock(file, notes));

    return [
      "Merge request title:",
      this.dataBlock("title", title.text),
      "",
      "Merge request description:",
      this.dataBlock("description", description.text),
      "",
      ...since,
      ...part,
      changed.omitted > 0
        ? `Changed files (first ${request.changedFiles.length - changed.omitted} of ${request.changedFiles.length}; ${(request.part?.count ?? 1) > 1 ? "the rest are not listed, and the diff below holds only the files of this part" : "the diff and the tools show the rest"}):`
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
      patch.cut
        ? `Diff (${request.since === undefined ? "" : `a/ is ${oldSide}; `}cut at ${this.spec.MAX_PATCH_CHARS} characters; ${request.part?.cut === undefined ? "the files at the head commit hold the new code of the cut part but not its removed lines, read only the lines you need" : "the note above says how to read the rest"}):`
        : `Diff (unified, a/ is ${oldSide}, b/ is the head):`,
      this.dataBlock("diff", patch.text),
      "",
      "Already discussed or known findings (do not report these again):",
      this.dataBlock("discussed", discussed.text),
      "",
      ...rules,
      ...(request.extraContext === undefined
        ? []
        : [
            "Extra context, given by the person who started the review:",
            this.dataBlock("extra-context", request.extraContext),
            "",
          ]),
      "Review the change now. Use a tool only to settle a concrete suspicion. When you are done, reply briefly without a tool call; you are then asked for the findings as a structured result.",
    ];
  }

  /**
   * The limit the diff `patch` is cut at in the reviewer's input, or `undefined` when the whole diff fits. The part
   * after the limit is not in the input, so a review of such a diff did not read all of it.
   */
  public static diffCutAt(patch: string): number | undefined {
    const max = contextSpec(ReviewerContext).MAX_PATCH_CHARS;

    return cut(patch, max).cut ? max : undefined;
  }

  public static discussedBlock(known: readonly DiscussedFinding[]): ListBlock {
    const spec = contextSpec(ReviewerContext);
    const lines: string[] = [];
    let size = 0;

    for (const item of known) {
      if (lines.length >= spec.MAX_DISCUSSED_ITEMS) break;

      const reason = item.reason === undefined ? "" : ` (marked as not a defect: ${shortLine(item.reason, 500)})`;
      const line = `- known: ${shortLine(item.file, 500)}: ${shortLine(item.title, 500)}${reason}`;

      if (size + line.length + 1 > spec.MAX_DISCUSSED_CHARS) break;

      lines.push(line);
      size += line.length + 1;
    }

    return { text: lines.length === 0 ? "(none)" : lines.join("\n"), omitted: known.length - lines.length };
  }

  public static changedFilesBlock(files: readonly string[]): ListBlock {
    const spec = contextSpec(ReviewerContext);
    const lines: string[] = [];
    let size = 0;

    for (const file of files) {
      if (lines.length >= spec.MAX_CHANGED_FILES) break;

      const added = lines.length === 0 ? file.length : file.length + 1;

      if (size + added > spec.MAX_CHANGED_FILES_CHARS) break;

      lines.push(file);
      size += added;
    }

    return { text: lines.length === 0 ? "(none)" : lines.join("\n"), omitted: files.length - lines.length };
  }

  public static skippedFilesBlock(files: readonly SkippedFile[]): ListBlock {
    const spec = contextSpec(ReviewerContext);
    const lines: string[] = [];
    let size = 0;

    for (const file of files) {
      if (lines.length >= spec.MAX_SKIPPED_FILES) break;

      const line = `${terminalLine(file.path)} (${file.rule})`;
      const added = lines.length === 0 ? line.length : line.length + 1;

      if (size + added > spec.MAX_SKIPPED_FILES_CHARS) break;

      lines.push(line);
      size += added;
    }

    return { text: lines.length === 0 ? "(none)" : lines.join("\n"), omitted: files.length - lines.length };
  }

  /**
   * The note of one part of a split review: which part it is, that the diff below holds only the files of this part,
   * whether the changed files list every file of the change or `omitted` of the `total` changed files are left out at
   * the input limit, and what to read of a diff cut at the input limit. The note does not know whose files are left out,
   * so it names no part as their owner: the diff shows the paths of this part's files, and only a left-out file of
   * another part is hidden from the session.
   */
  private static partBlock(part: ReviewerPart, omitted: number, total: number): readonly string[] {
    const listed =
      omitted > 0
        ? `The changed files are cut at the input limit, so ${omitted} of the ${total} changed files are not listed: the diff below shows the paths of the files of this part, and a file of another part that is not listed is not shown to this session at all`
        : "The changed files list every file of the change";

    const split =
      part.count > 1
        ? [
            `This review is split into ${part.count} parts by files, each reviewed in a session of its own. This is part ${part.number} of ${part.count}: the diff below holds only the files of this part. ${listed}; the other parts review the diffs of the other files, and the tools read any file at the head commit.`,
          ]
        : [];

    return [...split, ...(part.cut === undefined ? [] : [ReviewerContext.cutNote(part.cut)]), ""];
  }

  /** What a part whose one file has a diff longer than the input limit is told about the part of the diff it cannot see. */
  private static cutNote(cut: PartCut): string {
    const head = `The diff of the file of this part is longer than the input limit, so the diff below is cut at ${cut.limit} characters.`;

    if (cut.lines === undefined) {
      return `${head} The cut part has no line in the file at the head commit, so nothing of it can be read; the file counts as not reviewed whole.${cut.removedLines ? " The lines the cut part removes are not shown anywhere: no tool reads the old side of the file." : ""}`;
    }

    const { from, to } = cut.lines;

    const removed = cut.removedLines
      ? " The cut part also removes lines, which are not shown anywhere: no tool reads the old side of the file, so the file counts as not reviewed whole however much of it you read."
      : ` A line you do not read, or one longer than ${ToolLimits.READ_FILE_MAX_LINE_CHARS} characters that read_file cuts, leaves the file not reviewed whole.`;

    return `${head} The rest of its changes are on lines ${from} to ${to} of the file at the head commit. Read those lines with read_file page by page before you finish, from start_line ${from} on; each call returns at most ${ToolLimits.READ_FILE_MAX_LINES} lines, and its notice gives the start_line to continue with.${removed}`;
  }

  /**
   * What an incremental review says before its changed files: that the diff holds only the commits after the last
   * reviewed one, and the messages of those commits as data. The commit is named outside a data block, so anything
   * but a commit id is refused.
   */
  private sinceBlock(since: ReviewedSince, notes: string[]): readonly string[] {
    if (!ReviewerContext.COMMIT.test(since.sha)) {
      throw new Error(`the last reviewed commit is no commit id: ${JSON.stringify(since.sha.slice(0, 80))}`);
    }

    const messages = cut(since.commitMessages, this.spec.MAX_TEXT_CHARS);

    if (messages.cut) notes.push("commit messages since the last review cut");

    return [
      `This merge request was reviewed before, up to commit ${since.sha}. The diff and the changed files below hold only the commits after that commit: review what these commits change, not the earlier part of the merge request. The tools still read the whole files at the head commit.`,
      "",
      "Messages of the commits since the last review:",
      this.dataBlock("commits-since-last-review", messages.text.trim() === "" ? "(none)" : messages.text),
      "",
    ];
  }

  private ruleBlock(file: RuleFile, notes: string[]): readonly string[] {
    const max = this.spec.MAX_RULE_FILE_CHARS;
    const text = cut(file.text, max);

    if (text.cut) notes.push(`${file.name} cut at ${max} characters`);

    const lines = LineSplitter.split(text.text).map((line, index) => `${index + 1}\t${line}`);

    const details = [
      ...(file.sameText.length === 0 ? [] : [`${file.sameText.join(" and ")} has the same text`]),
      "each line starts with its number and a tab",
      ...(text.cut ? [`cut at ${max} characters; read the rest with read_file`] : []),
    ];

    return [
      `Project rule file ${file.name} (${details.join("; ")}):`,
      this.dataBlock(`rules-${file.name}`, lines.join("\n")),
      "",
    ];
  }
}

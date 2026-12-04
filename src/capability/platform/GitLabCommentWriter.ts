import { Capability } from "@kerpetensh/harness-kit";
import { CommentRef } from "./CommentRef.ts";
import { GitLabCli } from "./GitLabCli.ts";
import { GitLabDiffLines } from "./GitLabDiffLines.ts";
import { LimitedOutput } from "./LimitedOutput.ts";
import { PlatformError } from "./PlatformError.ts";
import {
  gitlabDoneAnswer,
  gitlabDraftAnswer,
  gitlabFailedWrite,
  gitlabFailure,
  gitlabNoteAnswer,
  gitlabStopped,
  parseCommentRef,
} from "./platform-utils.ts";
import {
  gitlabDiffFileSchema,
  gitlabDiffTargetSchema,
  gitlabDraftSchema,
  gitlabPublishedDiscussionSchema,
} from "./schemas/gitlab-schema.ts";
import type {
  GitLabDiff,
  GitLabDiffFile,
  GitLabDiffLine,
  GitLabDiffRefs,
  GitLabDraft,
  GitLabDrafted,
  GitLabDrafting,
  GitLabDraftPosition,
  GitLabPublishedDiscussion,
  GitLabPublishedNote,
  GitLabRangeEnd,
  GitLabUnwritten,
  GitLabWriteTarget,
} from "./types/gitlab.ts";
import type {
  FailedWrite,
  LineCommentOutcome,
  LineCommentWrite,
  OwnText,
  PlatformLineComment,
  PlatformList,
  PlatformRead,
  PlatformWriter,
  SummaryWrite,
} from "./types/platform.ts";

/**
 * Writes the comments of a review to a GitLab merge request with `glab api`, as draft notes published together. Comment
 * text goes only as JSON on standard input, and the capability declares no permission, so no model tool can take it.
 */
@Capability({
  name: "gitlab-comment-writer",
  description:
    "Writes the line comments of a review, as draft notes it publishes together, and its one summary note to a merge request on GitLab with glab api, in the project the origin remote names, through typed methods that build their own requests and send the text on standard input; no tool can take it.",
  scope: "run",
})
export class GitLabCommentWriter extends GitLabCli implements PlatformWriter {
  private static readonly CREATE: readonly string[] = ["--method", "POST"];

  private static readonly UPDATE: readonly string[] = ["--method", "PUT"];

  private static readonly REMOVE: readonly string[] = ["--method", "DELETE"];

  private static readonly AS_LINES: readonly string[] = ["--output", "ndjson"];

  private static readonly FROM_STDIN: readonly string[] = ["--input", "-"];

  private static readonly SHA = /^[0-9a-f]{40}$/;

  private static readonly NOT_DRAFTED: FailedWrite = {
    kind: "failed",
    message: "not written: no draft comment was made for it",
  };

  private assertLineComment(comment: PlatformLineComment): void {
    const { file, startLine, endLine, body, marker } = comment;
    const lines = Number.isSafeInteger(startLine) && Number.isSafeInteger(endLine) && startLine >= 1;

    if (file === "" || !lines || startLine > endLine) {
      throw new RangeError(`not the place of a line comment: ${JSON.stringify(file)} ${startLine}-${endLine}`);
    }

    if (marker.trim() === "" || !body.trimEnd().endsWith(marker)) {
      throw new RangeError(`the text of the line comment on ${JSON.stringify(file)} does not end with its marker`);
    }
  }

  private summaryRef(existing: string): CommentRef {
    const ref = parseCommentRef(existing);

    if (ref.platform !== "gitlab" || !ref.inConversation) {
      throw new RangeError(`the summary comment of a merge request is a note of it, which ${ref.text} is not`);
    }

    return ref;
  }

  private unsent(error: unknown): FailedWrite {
    if (!(error instanceof PlatformError)) throw error;

    return { kind: "failed", message: `not written: ${error.message}` };
  }

  private held(target: GitLabWriteTarget, count: number): string {
    const { project, number } = target;
    const drafts = count === 1 ? "1 draft comment" : `${count} draft comments`;

    return `the account glab is signed in to ${project.host} with has ${drafts} on merge request ${number} that Kerpeten did not write and that ${count === 1 ? "is" : "are"} not published yet; Kerpeten publishes its line comments together, and GitLab would publish ${count === 1 ? "that draft" : "those drafts"} with them: publish or delete ${count === 1 ? "it" : "them"} on the page of the merge request and run again, or run Kerpeten with another account`;
  }

  private rangeEnd(line: number, at: GitLabDiffLine): GitLabRangeEnd {
    return at.kind === "added" ? { type: "new", new_line: line } : { old_line: at.oldLine, new_line: line };
  }

  private position(diff: GitLabDiff, comment: PlatformLineComment): GitLabDraftPosition | string {
    const file = diff.files.get(comment.file);

    if (file === undefined) return "GitLab does not show the file in the diff of the merge request";

    if (file.collapsed === true || file.too_large === true) {
      return "GitLab shows the diff of the file collapsed or as too large, so it gives no lines to comment on";
    }

    let lines: GitLabDiffLines;

    try {
      lines = new GitLabDiffLines(file.diff);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;

      return `the diff GitLab gives for the file cannot be read: ${error.message}`;
    }

    if (lines.empty) return "GitLab shows no line of the file in the diff of the merge request";

    const first = lines.at(comment.startLine);
    const last = lines.at(comment.endLine);

    if (first === undefined || last === undefined) {
      const missing = first === undefined ? comment.startLine : comment.endLine;

      return `line ${missing} is in no hunk of the diff GitLab shows for the file`;
    }

    return {
      base_sha: diff.refs.base_sha,
      start_sha: diff.refs.start_sha,
      head_sha: diff.refs.head_sha,
      position_type: "text",
      old_path: file.old_path,
      new_path: file.new_path,
      ...(last.kind === "unchanged" ? { old_line: last.oldLine } : {}),
      new_line: comment.endLine,
      ...(comment.startLine < comment.endLine
        ? {
            line_range: {
              start: this.rangeEnd(comment.startLine, first),
              end: this.rangeEnd(comment.endLine, last),
            },
          }
        : {}),
    };
  }

  private matched(
    comments: readonly PlatformLineComment[],
    notes: readonly GitLabPublishedNote[],
  ): (number | undefined)[] {
    const left = [...notes];
    const found: (number | undefined)[] = comments.map(() => undefined);

    const take = (same: (comment: PlatformLineComment, candidate: GitLabPublishedNote) => boolean): void => {
      for (const [index, comment] of comments.entries()) {
        const at = found[index] === undefined ? left.findIndex((candidate) => same(comment, candidate)) : -1;

        if (at >= 0) found[index] = left.splice(at, 1)[0]?.id;
      }
    };

    take((comment, candidate) => candidate.body.trimEnd() === comment.body.trimEnd());
    take((comment, candidate) => candidate.body.trimEnd().endsWith(comment.marker));

    return found;
  }

  private unpublished(stopped: GitLabUnwritten): FailedWrite {
    if (stopped.kind !== "unknown") return { kind: "failed", message: `not written: ${stopped.reason}` };

    return {
      kind: "failed",
      message: `not written: no draft comment was published, so no line comment of this run is on the merge request; it is not known whether GitLab made the draft of one of them (${stopped.reason}); run again: a draft that is left is deleted first`,
    };
  }

  private outcomes(drafting: GitLabDrafting, drafted: (index: number) => LineCommentOutcome): LineCommentOutcome[] {
    return drafting.placed.map((placed, index) =>
      placed !== undefined && "refused" in placed ? { kind: "refused", reason: placed.refused } : drafted(index),
    );
  }

  private unfound(problems: readonly string[], still: ReadonlySet<number> | string): string {
    if (problems.length > 0) {
      return `the notes could not all be read back to find the comment among them: ${problems.join("; ")}`;
    }

    return typeof still === "string"
      ? `the note of this comment is not among the discussions of the merge request, and the drafts could not be read to see whether it is still one: ${still}`
      : "the note of this comment is not among the discussions of the merge request, and its draft is gone";
  }

  private drafts(drafting: GitLabDrafting): number[] {
    return drafting.placed.flatMap((placed) => (placed !== undefined && "draft" in placed ? [placed.draft] : []));
  }

  private leftBehind(target: GitLabWriteTarget, reasons: readonly string[]): string[] {
    if (reasons.length === 0) return [];

    const stay =
      reasons.length === 1 ? "1 draft comment of this run stays" : `${reasons.length} draft comments of this run stay`;

    return [
      `${stay} on merge request ${target.number}, unpublished, because the delete failed; the next run deletes what is left: ${reasons[0]}`,
    ];
  }

  public async blocked(number: number, own: OwnText): Promise<string | undefined> {
    this.assertNumber(number);

    const target: GitLabWriteTarget = { project: await this.project(), number };
    const foreign = (await this.pending(target)).filter((draft) => !own(draft.note)).length;

    return foreign === 0 ? undefined : this.held(target, foreign);
  }

  public async writeLineComments(
    number: number,
    headSha: string,
    comments: readonly PlatformLineComment[],
    own: OwnText,
  ): Promise<LineCommentWrite> {
    this.assertNumber(number);

    if (!GitLabCommentWriter.SHA.test(headSha)) {
      throw new RangeError(`a review is written at a commit of 40 hex characters, not ${JSON.stringify(headSha)}`);
    }

    for (const comment of comments) this.assertLineComment(comment);

    if (comments.length === 0) return { outcomes: [], problems: [] };

    let target: GitLabDiff;
    let account: string;

    try {
      const project = await this.project();
      const refs = await this.diffRefs({ project, number }, headSha);

      account = await this.signedIn(project);
      await this.clearDrafts({ project, number }, own);
      target = { project, number, refs, files: await this.diffFiles({ project, number }) };
    } catch (error) {
      const failed = this.unsent(error);

      return { outcomes: comments.map(() => failed), problems: [] };
    }

    const drafting = await this.draft(target, comments);
    const made = this.drafts(drafting);

    if (drafting.stopped !== undefined) {
      const failed = this.unpublished(drafting.stopped);
      const left = await this.remove(target, made);

      return {
        outcomes: this.outcomes(drafting, () => failed),
        problems: this.leftBehind(target, left),
      };
    }

    if (made.length === 0) {
      return {
        outcomes: this.outcomes(drafting, () => GitLabCommentWriter.NOT_DRAFTED),
        problems: [],
      };
    }

    const publish = await this.send(
      target,
      GitLabCommentWriter.CREATE,
      "draft_notes/bulk_publish",
      undefined,
      gitlabDoneAnswer,
    );

    if (publish.kind !== "written") {
      const failed = gitlabFailedWrite(publish);
      const left = publish.kind === "unknown" ? [] : await this.remove(target, made);

      return {
        outcomes: this.outcomes(drafting, () => failed),
        problems: this.leftBehind(target, left),
      };
    }

    return this.readBack(target, account, comments, drafting);
  }

  public async writeSummary(number: number, body: string, existing?: string): Promise<SummaryWrite> {
    this.assertNumber(number);

    const ref = existing === undefined ? undefined : this.summaryRef(existing);
    let target: GitLabWriteTarget;

    try {
      target = { project: await this.project(), number };
    } catch (error) {
      return this.unsent(error);
    }

    const answer =
      ref === undefined
        ? await this.send(target, GitLabCommentWriter.CREATE, "notes", { body }, gitlabNoteAnswer)
        : await this.send(target, GitLabCommentWriter.UPDATE, `notes/${ref.id}`, { body }, gitlabNoteAnswer);

    if (answer.kind === "written") {
      return {
        kind: "written",
        ref: new CommentRef("gitlab", "note", answer.answer.id).text,
        updated: ref !== undefined,
      };
    }

    const failed = gitlabFailedWrite(answer);

    return answer.kind === "denied" && ref !== undefined ? { kind: "refused", reason: failed.message } : failed;
  }

  private async diffRefs(target: GitLabWriteTarget, headSha: string): Promise<GitLabDiffRefs> {
    const { project, number } = target;
    const result = await this.get(project, [`projects/${project.segment}/merge_requests/${number}`]);

    if (result.kind !== "exited") {
      throw new PlatformError("failed", `merge request ${number} was not read: ${gitlabStopped(result)}`);
    }

    if (result.exitCode !== 0) throw gitlabFailure(result, number, project);

    let answer: unknown;

    try {
      answer = JSON.parse(result.stdout.toString("utf8"));
    } catch {
      answer = undefined;
    }

    const parsed = gitlabDiffTargetSchema.safeParse(answer);

    if (!parsed.success || parsed.data.iid !== number) {
      throw new PlatformError(
        "failed",
        `the answer of glab for merge request ${number} cannot be read, so the commits of its diff are not known`,
      );
    }

    const refs = parsed.data.diff_refs;

    if (refs === null) {
      throw new PlatformError(
        "failed",
        `GitLab names no commits for the diff of merge request ${number} yet, which is so for a moment after a merge request is made: run again`,
      );
    }

    if (refs.head_sha !== headSha) {
      throw new PlatformError(
        "failed",
        `merge request ${number} is at commit ${refs.head_sha} now, and the review is of commit ${headSha}: run again to review the new commit`,
      );
    }

    return refs;
  }

  private async pending(target: GitLabWriteTarget): Promise<readonly GitLabDraft[]> {
    const { project, number } = target;
    const path = `projects/${project.segment}/merge_requests/${number}/draft_notes`;
    const read = await this.list(project, path, number, gitlabDraftSchema);

    if (read.problems.length > 0) {
      throw new PlatformError(
        "failed",
        `the draft comments of the account glab is signed in to ${project.host} with on merge request ${number} could not all be read, so it is not known what a publish would publish: ${read.problems.join("; ")}`,
      );
    }

    return read.items;
  }

  private async clearDrafts(target: GitLabWriteTarget, own: OwnText): Promise<void> {
    const drafts = await this.pending(target);
    const foreign = drafts.filter((draft) => !own(draft.note)).length;

    if (foreign > 0) throw new PlatformError("failed", this.held(target, foreign));

    const [reason] = await this.remove(
      target,
      drafts.map((draft) => draft.id),
    );

    if (reason !== undefined) {
      throw new PlatformError(
        "failed",
        `a draft comment that an earlier run of Kerpeten left on merge request ${target.number} could not be deleted, and a publish would publish it: ${reason}`,
      );
    }
  }

  private async diffFiles(target: GitLabWriteTarget): Promise<ReadonlyMap<string, GitLabDiffFile>> {
    const { project, number } = target;
    const path = `projects/${project.segment}/merge_requests/${number}/diffs`;
    const read = await this.list(project, path, number, gitlabDiffFileSchema);

    if (read.problems.length > 0) {
      throw new PlatformError(
        "failed",
        `the diff of merge request ${number} could not all be read from GitLab, so the places of the comments are not known: ${read.problems.join("; ")}`,
      );
    }

    return new Map(read.items.map((file) => [file.new_path, file]));
  }

  private async draft(target: GitLabDiff, comments: readonly PlatformLineComment[]): Promise<GitLabDrafting> {
    const placed: (GitLabDrafted | undefined)[] = comments.map(() => undefined);

    for (const [index, comment] of comments.entries()) {
      const position = this.position(target, comment);

      if (typeof position === "string") {
        placed[index] = { refused: position };

        continue;
      }

      const request = { note: comment.body, position };

      const answer = await this.send(target, GitLabCommentWriter.CREATE, "draft_notes", request, gitlabDraftAnswer);

      if (answer.kind === "written") {
        placed[index] = { draft: answer.answer.id };

        continue;
      }

      if (answer.kind !== "unplaced") return { placed, stopped: answer };

      const [reason] = await this.remove(target, [answer.draft]);

      if (reason !== undefined) {
        placed[index] = { draft: answer.draft };

        return {
          placed,
          stopped: {
            kind: "rejected",
            reason: `a draft comment GitLab made without a place in the diff could not be deleted: ${reason}`,
          },
        };
      }

      placed[index] = { refused: "GitLab did not find these lines in the diff of the merge request" };
    }

    return { placed };
  }

  private async remove(target: GitLabWriteTarget, drafts: readonly number[]): Promise<string[]> {
    const reasons: string[] = [];

    for (const draft of drafts) {
      const removed = await this.send(
        target,
        GitLabCommentWriter.REMOVE,
        `draft_notes/${draft}`,
        undefined,
        gitlabDoneAnswer,
      );

      if (removed.kind !== "written") reasons.push(removed.reason);
    }

    return reasons;
  }

  private async readBack(
    target: GitLabWriteTarget,
    account: string,
    comments: readonly PlatformLineComment[],
    drafting: GitLabDrafting,
  ): Promise<LineCommentWrite> {
    const { project, number } = target;
    const path = `projects/${project.segment}/merge_requests/${number}/discussions`;
    let read: PlatformList<GitLabPublishedDiscussion>;

    try {
      read = await this.list(project, path, number, gitlabPublishedDiscussionSchema);
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      read = { items: [], problems: [`${path}: ${error.message}`] };
    }

    const name = account.toLowerCase();

    const notes = read.items
      .flatMap((discussion) => discussion.notes)
      .filter((note) => note.author?.username.toLowerCase() === name)
      .sort((one, other) => other.id - one.id);

    const sent = comments.flatMap((comment, index) => {
      const placed = drafting.placed[index];

      return placed !== undefined && "draft" in placed ? [{ index, comment, draft: placed.draft }] : [];
    });

    const found = this.matched(
      sent.map((entry) => entry.comment),
      notes,
    );

    const written = new Map<number, LineCommentOutcome>();
    const problems: string[] = [];
    const still = found.includes(undefined) ? await this.stillDrafts(target) : new Set<number>();

    for (const [position, entry] of sent.entries()) {
      const id = found[position];

      if (id !== undefined) {
        written.set(entry.index, { kind: "written", ref: new CommentRef("gitlab", "note", id).text });
      } else if (typeof still !== "string" && still.has(entry.draft)) {
        problems.push(...this.leftBehind(target, await this.remove(target, [entry.draft])));

        written.set(entry.index, {
          kind: "failed",
          message:
            "not written: GitLab published the other drafts and left the draft of this comment unpublished, as it does with a draft it has no place for",
        });
      } else {
        written.set(
          entry.index,
          gitlabFailedWrite({
            kind: "unknown",
            reason: `GitLab published the drafts, but ${this.unfound(read.problems, still)}`,
          }),
        );
      }
    }

    return {
      outcomes: this.outcomes(drafting, (index) => written.get(index) ?? GitLabCommentWriter.NOT_DRAFTED),
      problems,
    };
  }

  private async stillDrafts(target: GitLabWriteTarget): Promise<ReadonlySet<number> | string> {
    try {
      return new Set((await this.pending(target)).map((draft) => draft.id));
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      return error.message;
    }
  }

  private async send<T>(
    target: GitLabWriteTarget,
    method: readonly string[],
    endpoint: string,
    body: object | undefined,
    answer: (read: PlatformRead, target: GitLabWriteTarget) => T,
  ): Promise<T | GitLabUnwritten> {
    const { project, number } = target;
    const limits = this.readLimits();
    const output = new LimitedOutput(limits.bytes);
    const path = `projects/${project.segment}/merge_requests/${number}/${endpoint}`;
    const from = body === undefined ? [] : GitLabCommentWriter.FROM_STDIN;
    const write = [...method, ...GitLabCommentWriter.AS_LINES, "--hostname", project.host, path, ...from];
    const input = body === undefined ? undefined : new TextEncoder().encode(JSON.stringify(body));
    let read: PlatformRead;

    try {
      read = this.ended(await this.stream(write, (chunk) => output.take(chunk), limits.ms, input), output, limits);
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      return { kind: "rejected", reason: error.message };
    }

    return answer(read, target);
  }
}

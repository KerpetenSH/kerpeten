import { Capability } from "@kerpetensh/harness-kit";
import { CommentRef } from "./CommentRef.ts";
import { GitLabCli } from "./GitLabCli.ts";
import { GitLabDiffLines } from "./GitLabDiffLines.ts";
import { GitLabWriteAnswer } from "./GitLabWriteAnswer.ts";
import { LimitedOutput } from "./LimitedOutput.ts";
import { PlatformError } from "./PlatformError.ts";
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
 * Writes the comments of a review to a merge request on GitLab with `glab api`, behind the `PlatformWriter` interface.
 * It is a capability of its own beside `GitLabPlatform`, which only reads: a review that only shows its plan reads
 * through that one and never calls this one. How glab is started, and for which project, is what `GitLabCli` says.
 *
 * `glab api` can do whatever the sign-in can, and a comment is sent from the account of that sign-in. So the same
 * rules hold as for the reads:
 *
 * - Every public method is typed and builds its own endpoint and arguments. No argument comes from a caller as text.
 * - The project is the one of the `origin` remote, named in the path, and the host is given with `--hostname`.
 * - A number in a path is checked to be one: the merge request, and the id of a note or of a draft, which is digits.
 * - It makes five requests and no other, all under `projects/<project>/merge_requests/<n>/`: `POST draft_notes`,
 *   `DELETE draft_notes/<id>`, `POST draft_notes/bulk_publish`, `POST notes` and `PUT notes/<id>`; and the reads it
 *   needs for them: the merge request, the account, the drafts of the account, the diffs and the discussions.
 * - The text of a comment is never an argument: the request body is JSON on glab's standard input (`--input -`). A
 *   request without a body gets no input.
 * - The capability declares no permission, so no tool of a model can take it.
 * - What glab answers is outside data: nothing of it is run, and what is shown of it is made safe for a terminal.
 * - Every call has the budget of a read, `PlatformLimits`.
 *
 * The line comments go to GitLab as draft notes, which nobody else sees, and one request publishes them together, so
 * the merge request gets them as one review. Before a draft is made, the merge request is read: it must have its diff
 * and be at the commit the review was of. The place of a comment is the one GitLab's own diff gives: an added line by
 * its new number, an unchanged line with its old number too, which `GitLabDiffLines` reads from that diff. A comment
 * on a file GitLab shows collapsed, as too large or without lines, or on a line that is in no hunk, is `refused`
 * without a request; so is one GitLab answers with a draft without a place, and that draft is deleted. Any other
 * failure of a draft ends the write with nothing published: the drafts made so far are deleted, and every comment
 * that was not refused is `failed`. After the publish the notes are read back from the discussions, because the
 * publish gives no ids; a comment is known among the notes of the account by its text, or by the marker its text ends
 * with. A comment whose note is not found is `failed`, and its draft is deleted when it is still one.
 *
 * The one request that publishes takes every draft the account has on the merge request, also those a person wrote
 * by hand and did not publish yet. So a write is refused while such a draft is there: `blocked` says so before a
 * review starts, and the write looks again right before it makes its drafts. Which draft is the review's own is what
 * the caller's `OwnText` says. A draft of the review that an earlier run left is deleted first. A limit: a draft the
 * account makes by hand between that look and the publish is published with the others.
 *
 * A summary note that is there is updated. When GitLab does not let the account change that note, or the note is
 * gone, the write is `refused` and nothing is written: the caller may then try another or make a new one.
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

  private static assertLineComment(comment: PlatformLineComment): void {
    const { file, startLine, endLine, body, marker } = comment;
    const lines = Number.isSafeInteger(startLine) && Number.isSafeInteger(endLine) && startLine >= 1;

    if (file === "" || !lines || startLine > endLine) {
      throw new RangeError(`not the place of a line comment: ${JSON.stringify(file)} ${startLine}-${endLine}`);
    }

    if (marker.trim() === "" || !body.trimEnd().endsWith(marker)) {
      throw new RangeError(`the text of the line comment on ${JSON.stringify(file)} does not end with its marker`);
    }
  }

  /** The ref of the summary note to update; a ref of another platform is refused. */
  private static summaryRef(existing: string): CommentRef {
    const ref = CommentRef.parse(existing);

    if (ref.platform !== "gitlab" || !ref.inConversation) {
      throw new RangeError(`the summary comment of a merge request is a note of it, which ${ref.text} is not`);
    }

    return ref;
  }

  /** The outcome of a write that could not be sent at all; an error that is no platform error is thrown again. */
  private static unsent(error: unknown): FailedWrite {
    if (!(error instanceof PlatformError)) throw error;

    return { kind: "failed", message: `not written: ${error.message}` };
  }

  /** Why nothing is written while the account has `count` drafts of its own on the merge request, and what to do. */
  private static held(target: GitLabWriteTarget, count: number): string {
    const { project, number } = target;
    const drafts = count === 1 ? "1 draft comment" : `${count} draft comments`;

    return `the account glab is signed in to ${project.host} with has ${drafts} on merge request ${number} that Kerpeten did not write and that ${count === 1 ? "is" : "are"} not published yet; Kerpeten publishes its line comments together, and GitLab would publish ${count === 1 ? "that draft" : "those drafts"} with them: publish or delete ${count === 1 ? "it" : "them"} on the page of the merge request and run again, or run Kerpeten with another account`;
  }

  /**
   * One end of the lines of a comment on more than one line. An added line is given as GitLab was seen to take it,
   * with the type `new` and its new number. For an unchanged line the form is the one GitLab's documentation gives
   * and no call has confirmed yet: no type, and both numbers.
   */
  private static rangeEnd(line: number, at: GitLabDiffLine): GitLabRangeEnd {
    return at.kind === "added" ? { type: "new", new_line: line } : { old_line: at.oldLine, new_line: line };
  }

  /**
   * Where `comment` sits in the diff `diff`, as GitLab takes the place of a draft note, or as a text why GitLab has
   * no place for it: the file is not in the diff, GitLab does not show its lines, or a line of the comment is in no
   * hunk.
   */
  private static position(diff: GitLabDiff, comment: PlatformLineComment): GitLabDraftPosition | string {
    const file = diff.files.get(comment.file);

    if (file === undefined) return "GitLab does not show the file in the diff of the merge request";

    if (file.collapsed === true || file.too_large === true) {
      return "GitLab shows the diff of the file collapsed or as too large, so it gives no lines to comment on";
    }

    let lines: GitLabDiffLines;

    try {
      lines = GitLabDiffLines.of(file.diff);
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
              start: GitLabCommentWriter.rangeEnd(comment.startLine, first),
              end: GitLabCommentWriter.rangeEnd(comment.endLine, last),
            },
          }
        : {}),
    };
  }

  /**
   * The id of the note among `notes` that each of `comments` is, in the order of `comments`, or `undefined` for one
   * that is not there. A note stands for one comment only. A comment is found by its whole text first, and by the
   * marker its text ends with when the platform changed the text. So two comments on the same lines, which share a
   * marker, each get their own id as long as their texts differ.
   */
  private static matched(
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

  /**
   * What a write that ended before the publish says for every comment that was to be published. Nothing of the run is
   * on the merge request then, whatever became of the draft the write ended at.
   */
  private static unpublished(stopped: GitLabUnwritten): FailedWrite {
    if (stopped.kind !== "unknown") return { kind: "failed", message: `not written: ${stopped.reason}` };

    return {
      kind: "failed",
      message: `not written: no draft comment was published, so no line comment of this run is on the merge request; it is not known whether GitLab made the draft of one of them (${stopped.reason}); run again: a draft that is left is deleted first`,
    };
  }

  /**
   * The outcome of each comment, in the order of the comments: `refused` for one without a place, and for every other
   * what `drafted` gives for its place in the list.
   */
  private static outcomes(
    drafting: GitLabDrafting,
    drafted: (index: number) => LineCommentOutcome,
  ): LineCommentOutcome[] {
    return drafting.placed.map((placed, index) =>
      placed !== undefined && "refused" in placed ? { kind: "refused", reason: placed.refused } : drafted(index),
    );
  }

  /**
   * Why the note of a published comment was not found: the discussions could not all be read, for the reasons
   * `problems`, or the note is not among them; `still` is the drafts that are left, or why they could not be read.
   */
  private static unfound(problems: readonly string[], still: ReadonlySet<number> | string): string {
    if (problems.length > 0) {
      return `the notes could not all be read back to find the comment among them: ${problems.join("; ")}`;
    }

    return typeof still === "string"
      ? `the note of this comment is not among the discussions of the merge request, and the drafts could not be read to see whether it is still one: ${still}`
      : "the note of this comment is not among the discussions of the merge request, and its draft is gone";
  }

  /** The ids of the drafts that were made. */
  private static drafts(drafting: GitLabDrafting): number[] {
    return drafting.placed.flatMap((placed) => (placed !== undefined && "draft" in placed ? [placed.draft] : []));
  }

  /** One line for drafts of this write that could not be deleted, for the reasons `reasons`; none when all were. */
  private static leftBehind(target: GitLabWriteTarget, reasons: readonly string[]): string[] {
    if (reasons.length === 0) return [];

    const stay =
      reasons.length === 1 ? "1 draft comment of this run stays" : `${reasons.length} draft comments of this run stay`;

    return [
      `${stay} on merge request ${target.number}, unpublished, because the delete failed; the next run deletes what is left: ${reasons[0]}`,
    ];
  }

  public async blocked(number: number, own: OwnText): Promise<string | undefined> {
    GitLabCli.assertNumber(number);

    const target: GitLabWriteTarget = { project: await this.project(), number };
    const foreign = (await this.pending(target)).filter((draft) => !own(draft.note)).length;

    return foreign === 0 ? undefined : GitLabCommentWriter.held(target, foreign);
  }

  public async writeLineComments(
    number: number,
    headSha: string,
    comments: readonly PlatformLineComment[],
    own: OwnText,
  ): Promise<LineCommentWrite> {
    GitLabCli.assertNumber(number);

    if (!GitLabCommentWriter.SHA.test(headSha)) {
      throw new RangeError(`a review is written at a commit of 40 hex characters, not ${JSON.stringify(headSha)}`);
    }

    for (const comment of comments) GitLabCommentWriter.assertLineComment(comment);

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
      const failed = GitLabCommentWriter.unsent(error);

      return { outcomes: comments.map(() => failed), problems: [] };
    }

    const drafting = await this.draft(target, comments);
    const made = GitLabCommentWriter.drafts(drafting);

    if (drafting.stopped !== undefined) {
      const failed = GitLabCommentWriter.unpublished(drafting.stopped);
      const left = await this.remove(target, made);

      return {
        outcomes: GitLabCommentWriter.outcomes(drafting, () => failed),
        problems: GitLabCommentWriter.leftBehind(target, left),
      };
    }

    if (made.length === 0) {
      return {
        outcomes: GitLabCommentWriter.outcomes(drafting, () => GitLabCommentWriter.NOT_DRAFTED),
        problems: [],
      };
    }

    const publish = await this.send(
      target,
      GitLabCommentWriter.CREATE,
      "draft_notes/bulk_publish",
      undefined,
      GitLabWriteAnswer.done,
    );

    if (publish.kind !== "written") {
      const failed = GitLabWriteAnswer.failure(publish);
      const left = publish.kind === "unknown" ? [] : await this.remove(target, made);

      return {
        outcomes: GitLabCommentWriter.outcomes(drafting, () => failed),
        problems: GitLabCommentWriter.leftBehind(target, left),
      };
    }

    return this.readBack(target, account, comments, drafting);
  }

  public async writeSummary(number: number, body: string, existing?: string): Promise<SummaryWrite> {
    GitLabCli.assertNumber(number);

    const ref = existing === undefined ? undefined : GitLabCommentWriter.summaryRef(existing);
    let target: GitLabWriteTarget;

    try {
      target = { project: await this.project(), number };
    } catch (error) {
      return GitLabCommentWriter.unsent(error);
    }

    const answer =
      ref === undefined
        ? await this.send(target, GitLabCommentWriter.CREATE, "notes", { body }, GitLabWriteAnswer.note)
        : await this.send(target, GitLabCommentWriter.UPDATE, `notes/${ref.id}`, { body }, GitLabWriteAnswer.note);

    if (answer.kind === "written") {
      return {
        kind: "written",
        ref: CommentRef.of("gitlab", "note", answer.answer.id).text,
        updated: ref !== undefined,
      };
    }

    const failed = GitLabWriteAnswer.failure(answer);

    return answer.kind === "denied" && ref !== undefined ? { kind: "refused", reason: failed.message } : failed;
  }

  /**
   * The three commits of the diff of the merge request, read from GitLab now. A merge request that cannot be read,
   * one GitLab has made no diff for yet and one that is no longer at `headSha`, the reviewed commit, throw a
   * `PlatformError`: nothing can be placed in its diff then.
   */
  private async diffRefs(target: GitLabWriteTarget, headSha: string): Promise<GitLabDiffRefs> {
    const { project, number } = target;
    const result = await this.get(project, [`projects/${project.segment}/merge_requests/${number}`]);

    if (result.kind !== "exited") {
      throw new PlatformError("failed", `merge request ${number} was not read: ${GitLabCli.stopped(result)}`);
    }

    if (result.exitCode !== 0) throw GitLabCli.failure(result, number, project);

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

  /**
   * The draft notes the account has on the merge request and did not publish yet. A list that could not be read to
   * its end throws a `PlatformError`: what a publish would publish is not known then.
   */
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

  /**
   * Makes the merge request free of drafts before the write makes its own: a draft of the review that an earlier run
   * left is deleted. A draft that is not the review's stops the write, and so does a draft that cannot be deleted:
   * both throw a `PlatformError`, and no draft is touched while a draft of somebody is there.
   */
  private async clearDrafts(target: GitLabWriteTarget, own: OwnText): Promise<void> {
    const drafts = await this.pending(target);
    const foreign = drafts.filter((draft) => !own(draft.note)).length;

    if (foreign > 0) throw new PlatformError("failed", GitLabCommentWriter.held(target, foreign));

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

  /**
   * The files of the diff of the merge request as GitLab shows it, by their paths after the change, read to the last
   * page. A diff that could not be read to its end throws a `PlatformError`.
   */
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

  /**
   * Makes a draft note for each of `comments` that has a place in the diff, one after the other, and says what became
   * of each. A comment without a place gets no request. A draft GitLab made without a place is deleted, and its
   * comment has no place either. The first draft that fails for another reason ends it: `stopped` says why, and the
   * comments after it are not tried.
   */
  private async draft(target: GitLabDiff, comments: readonly PlatformLineComment[]): Promise<GitLabDrafting> {
    const placed: (GitLabDrafted | undefined)[] = comments.map(() => undefined);

    for (const [index, comment] of comments.entries()) {
      const position = GitLabCommentWriter.position(target, comment);

      if (typeof position === "string") {
        placed[index] = { refused: position };

        continue;
      }

      const request = { note: comment.body, position };

      const answer = await this.send(
        target,
        GitLabCommentWriter.CREATE,
        "draft_notes",
        request,
        GitLabWriteAnswer.draft,
      );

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

  /** Deletes the draft notes `drafts`, each with one request, and gives the reason for each that was not deleted. */
  private async remove(target: GitLabWriteTarget, drafts: readonly number[]): Promise<string[]> {
    const reasons: string[] = [];

    for (const draft of drafts) {
      const removed = await this.send(
        target,
        GitLabCommentWriter.REMOVE,
        `draft_notes/${draft}`,
        undefined,
        GitLabWriteAnswer.done,
      );

      if (removed.kind !== "written") reasons.push(removed.reason);
    }

    return reasons;
  }

  /**
   * The outcomes of the comments after a publish GitLab answered well: each published comment with the ref of its
   * note, found among the notes of `account` in the discussions by its text or by the marker its text ends with; of
   * two notes that fit, the newer one is taken. A comment whose note is not found is `failed`: when its draft is
   * still a draft, GitLab did not publish it, and the draft is deleted; else it is not known whether the comment is
   * written.
   */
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

    const found = GitLabCommentWriter.matched(
      sent.map((entry) => entry.comment),
      notes,
    );

    const written = new Map<number, LineCommentOutcome>();
    const problems: string[] = [];
    const still = found.includes(undefined) ? await this.stillDrafts(target) : new Set<number>();

    for (const [position, entry] of sent.entries()) {
      const id = found[position];

      if (id !== undefined) {
        written.set(entry.index, { kind: "written", ref: CommentRef.of("gitlab", "note", id).text });
      } else if (typeof still !== "string" && still.has(entry.draft)) {
        problems.push(...GitLabCommentWriter.leftBehind(target, await this.remove(target, [entry.draft])));

        written.set(entry.index, {
          kind: "failed",
          message:
            "not written: GitLab published the other drafts and left the draft of this comment unpublished, as it does with a draft it has no place for",
        });
      } else {
        written.set(
          entry.index,
          GitLabWriteAnswer.failure({
            kind: "unknown",
            reason: `GitLab published the drafts, but ${GitLabCommentWriter.unfound(read.problems, still)}`,
          }),
        );
      }
    }

    return {
      outcomes: GitLabCommentWriter.outcomes(
        drafting,
        (index) => written.get(index) ?? GitLabCommentWriter.NOT_DRAFTED,
      ),
      problems,
    };
  }

  /** The ids of the drafts the account still has on the merge request, or as a text why they could not be read. */
  private async stillDrafts(target: GitLabWriteTarget): Promise<ReadonlySet<number> | string> {
    try {
      return new Set((await this.pending(target)).map((draft) => draft.id));
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      return error.message;
    }
  }

  /**
   * Sends one write of glab for the merge request `target` to `endpoint` under it, with `body` as JSON on glab's
   * standard input when the request has one, inside the budget of a call, and gives what `answer` reads from how
   * glab ended. A glab that cannot be started wrote nothing.
   */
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

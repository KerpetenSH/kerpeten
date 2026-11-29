import { Capability } from "@kerpetensh/harness-kit";
import { terminalLine } from "../../text/text-utils.ts";
import { CommentRef } from "./CommentRef.ts";
import { GitLabCli } from "./GitLabCli.ts";
import { PlatformError } from "./PlatformError.ts";
import { gitlabDiscussionSchema, gitlabMergeRequestSchema } from "./schemas/gitlab-schema.ts";
import type { GitLabDiscussion, GitLabMergeRequest, GitLabNote, GitLabPlace, GitLabPosition } from "./types/gitlab.ts";
import type {
  MergeRequest,
  MergeRequestState,
  Platform,
  PlatformComment,
  PlatformComments,
  PlatformLines,
  PlatformSide,
} from "./types/platform.ts";

/**
 * GitLab behind the `Platform` interface: reads a merge request and its comments with `glab api` in the run's
 * repository, so the sign-in is the one of the GitLab CLI and Kerpeten holds no GitLab token. It also reads the name
 * of the account of that sign-in, which the `Platform` interface does not ask for. How glab is started, and for which
 * project, is what `GitLabCli` says: the project of the `origin` remote, named in every call, so the merge request of
 * another project with the same number is never read. The answer is checked to be of that project all the same.
 *
 * `glab api` can do whatever the sign-in can. So every public method is typed and builds its own arguments, each call
 * is a GET, and no method takes arguments from its caller. This class only reads: it has no call that writes, and the
 * capability that writes comments is another one, which a review that only shows its plan never calls. The capability
 * declares no permission, so no tool of a model can take it. What it reads is outside data: nothing of it is run.
 *
 * Every read has a budget, `PlatformLimits`: the bytes glab may print and the time it may take. A read that reaches
 * either is stopped. For the merge request that is an error; for the discussions the result is incomplete and says
 * which limit stopped it.
 */
@Capability({
  name: "gitlab-platform",
  description:
    "Reads a merge request and its comments from GitLab with glab api, from the project the origin remote names, and the name of the account glab is signed in with, through typed methods that only read; no tool can take it.",
  scope: "run",
})
export class GitLabPlatform extends GitLabCli implements Platform {
  private static readonly STATES: Readonly<Record<"opened" | "closed" | "merged", MergeRequestState>> = {
    opened: "open",
    closed: "closed",
    merged: "merged",
  };

  private static readonly WEB_PATH = /^\/(.+?)(?:\/-)?\/merge_requests\/[0-9]+\/?$/;

  private static unreadable(number: number, reason: string): PlatformError {
    return new PlatformError("failed", `the answer of glab for merge request ${number} cannot be read: ${reason}`);
  }

  /** The address of the merge request on the web, which names its host and the path of its project. */
  private static web(mergeRequest: GitLabMergeRequest): URL {
    let url: URL;

    try {
      url = new URL(mergeRequest.web_url);
    } catch {
      throw GitLabPlatform.unreadable(mergeRequest.iid, "web_url is no URL");
    }

    if (url.host === "") throw GitLabPlatform.unreadable(mergeRequest.iid, "web_url has no host");

    return url;
  }

  private static state(mergeRequest: GitLabMergeRequest): MergeRequestState {
    if (mergeRequest.state === "locked") {
      throw new PlatformError(
        "failed",
        `merge request ${mergeRequest.iid} is locked: GitLab is merging it right now, so run again when the merge is done`,
      );
    }

    return GitLabPlatform.STATES[mergeRequest.state];
  }

  /** The side a position is on: the file before the change only for a line the change removed. */
  private static side(position: GitLabPosition): PlatformSide {
    const removed = position.position_type === "text" && (position.new_line ?? undefined) === undefined;

    return removed && (position.old_line ?? undefined) !== undefined ? "old" : "new";
  }

  /**
   * The lines of a position on its side: the range when it has one, else its one line, and none for a position on a
   * whole file. An end of the range that has no line on that side takes the position's own line, which is the last
   * line of the range; so a range whose first line is on the other side gives its last line alone.
   */
  private static lines(position: GitLabPosition, side: PlatformSide): PlatformLines | null {
    const own = (side === "old" ? position.old_line : position.new_line) ?? undefined;

    if (position.position_type !== "text" || own === undefined) return null;

    const range = position.line_range ?? undefined;

    if (range === undefined) return { start: own, end: own };

    const first = (side === "old" ? range.start.old_line : range.start.new_line) ?? own;
    const last = (side === "old" ? range.end.old_line : range.end.new_line) ?? own;

    return { start: Math.min(first, last), end: Math.max(first, last) };
  }

  /**
   * Where a note with a position sits, in the fields of a platform comment: the file by its path after the change,
   * the old path only when GitLab gives no new one; the head commit of the diff the note was written on; and the
   * lines with their side, the old side for a note on a line the change removed. A note on a whole file has no lines
   * and no side.
   */
  private static place(position: GitLabPosition): GitLabPlace {
    const side = GitLabPlatform.side(position);
    const lines = GitLabPlatform.lines(position, side);

    return {
      file: position.new_path ?? position.old_path ?? null,
      lines,
      side: lines === null ? null : side,
      commit: position.head_sha,
    };
  }

  private static comment(note: GitLabNote, replyTo: string | null): PlatformComment {
    const position = note.position ?? undefined;
    const none: GitLabPlace = { file: null, lines: null, side: null, commit: null };
    const place = position === undefined ? none : GitLabPlatform.place(position);

    return {
      id: String(note.id),
      ref: CommentRef.of("gitlab", "note", note.id).text,
      kind: position === undefined ? "general" : "line",
      author: note.author?.username ?? null,
      body: note.body,
      ...place,
      replyTo,
      createdAt: note.created_at,
    };
  }

  /** The comments of one discussion: its notes without GitLab's own event lines; every note after the first answers the first. */
  private static thread(discussion: GitLabDiscussion): PlatformComment[] {
    const notes = discussion.notes.filter((note) => !note.system);
    const first = notes[0];

    if (first === undefined) return [];

    return notes.map((note, index) => GitLabPlatform.comment(note, index === 0 ? null : String(first.id)));
  }

  /**
   * The merge request `number` of the project, where `number` is the one inside the project, its `iid`. A read that
   * fails throws a `PlatformError`, and so do an answer that is not the merge request asked for, a merge request
   * GitLab is merging right now and one that has no diff yet. The project is the one of the `origin` remote, and an
   * answer of another project is an error too.
   */
  public async mergeRequest(number: number): Promise<MergeRequest> {
    GitLabCli.assertNumber(number);

    const project = await this.project();
    const result = await this.get(project, [`projects/${project.segment}/merge_requests/${number}`]);

    if (result.kind !== "exited") {
      throw new PlatformError("failed", `merge request ${number} was not read: ${GitLabCli.stopped(result)}`);
    }

    if (result.exitCode !== 0) throw GitLabCli.failure(result, number, project);

    let answer: unknown;

    try {
      answer = JSON.parse(result.stdout.toString("utf8"));
    } catch {
      throw GitLabPlatform.unreadable(number, "it is no JSON");
    }

    const parsed = gitlabMergeRequestSchema.safeParse(answer);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];

      throw GitLabPlatform.unreadable(number, `${issue?.path.join(".") ?? ""}: ${issue?.message ?? "not as expected"}`);
    }

    const mergeRequest = parsed.data;

    if (mergeRequest.iid !== number) {
      throw GitLabPlatform.unreadable(number, `it is merge request ${mergeRequest.iid}`);
    }

    const web = GitLabPlatform.web(mergeRequest);
    const webPath = GitLabPlatform.WEB_PATH.exec(web.pathname)?.[1];

    if (webPath === undefined) throw GitLabPlatform.unreadable(number, "web_url names no project");

    if (!project.is(webPath)) {
      throw new PlatformError(
        "failed",
        `glab answered with a merge request of ${JSON.stringify(terminalLine(webPath))}, not of ${project.path}, the project of the origin remote; when the project was renamed or moved, point the origin remote at its new address and run again`,
      );
    }

    const state = GitLabPlatform.state(mergeRequest);

    if (mergeRequest.sha === null || mergeRequest.diff_refs === null) {
      throw new PlatformError(
        "failed",
        `merge request ${number} has no diff yet, GitLab names no commits for it: push a commit to its branch, or wait until GitLab has made the diff, and run again`,
      );
    }

    return {
      kind: "gitlab",
      host: web.host.toLowerCase(),
      projectId: String(mergeRequest.target_project_id),
      number: mergeRequest.iid,
      title: mergeRequest.title,
      description: mergeRequest.description ?? "",
      state,
      headSha: mergeRequest.sha,
      baseSha: mergeRequest.diff_refs.base_sha,
      baseRef: mergeRequest.target_branch,
    };
  }

  /**
   * The name of the account glab is signed in with on the host of the `origin` remote: the account a review writes its
   * comments from, and the author GitLab names for them. A read that fails throws a `PlatformError`, and so does an
   * answer without a name. The name is outside data.
   */
  public async account(): Promise<string> {
    return this.signedIn(await this.project());
  }

  /**
   * The comments of merge request `number`, discussion by discussion in GitLab's order. The discussions are read to
   * their last page. The lines GitLab writes itself about events are no comments and are left out. A note in the diff
   * is a line comment, every other note a general one; in a discussion, every note after the first answers the first.
   * A list that glab did not read to its end, or whose entries cannot all be read, makes the result incomplete: it
   * holds what was read, and `problems` names the list. So does a list that is larger than the byte limit of a read
   * or takes longer than its time limit: the entries that stand whole before the stop are kept. A missing glab, a
   * sign-in GitLab does not accept, an unknown merge request and an `origin` remote that names no GitLab project
   * throw a `PlatformError`, because then nothing can be read.
   */
  public async comments(number: number): Promise<PlatformComments> {
    GitLabCli.assertNumber(number);

    const project = await this.project();

    const discussions = await this.list(
      project,
      `projects/${project.segment}/merge_requests/${number}/discussions`,
      number,
      gitlabDiscussionSchema,
    );

    return {
      comments: discussions.items.flatMap((discussion) => GitLabPlatform.thread(discussion)),
      complete: discussions.problems.length === 0,
      problems: discussions.problems,
    };
  }
}

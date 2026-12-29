import { Capability } from "@kerpetensh/harness-kit";
import { terminalLine } from "../../text/text-utils.ts";
import { CommentRef } from "./CommentRef.ts";
import { GitLabCli } from "./GitLabCli.ts";
import { PlatformError } from "./PlatformError.ts";
import { gitlabFailure, gitlabStopped, readThumbsDowns } from "./platform-utils.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import { gitlabAwardSchema, gitlabDiscussionSchema, gitlabMergeRequestSchema } from "./schemas/gitlab-schema.ts";
import type { GitLabDiscussion, GitLabMergeRequest, GitLabNote, GitLabPlace, GitLabPosition } from "./types/gitlab.ts";
import type {
  MergeRequest,
  MergeRequestState,
  Platform,
  PlatformComment,
  PlatformComments,
  PlatformLines,
  PlatformList,
  PlatformReaction,
  PlatformSide,
  PlatformThumbsDowns,
} from "./types/platform.ts";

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

  private static readonly THUMBS_DOWN = /^thumbsdown(?:_tone[1-5])?$/;

  private static readonly WEB_PATH = /^\/(.+?)(?:\/-)?\/merge_requests\/[0-9]+\/?$/;

  private unreadable(number: number, reason: string): PlatformError {
    return new PlatformError("failed", `the answer of glab for merge request ${number} cannot be read: ${reason}`);
  }

  private web(mergeRequest: GitLabMergeRequest): URL {
    let url: URL;

    try {
      url = new URL(mergeRequest.web_url);
    } catch {
      throw this.unreadable(mergeRequest.iid, "web_url is no URL");
    }

    if (url.host === "") throw this.unreadable(mergeRequest.iid, "web_url has no host");

    return url;
  }

  private state(mergeRequest: GitLabMergeRequest): MergeRequestState {
    if (mergeRequest.state === "locked") {
      throw new PlatformError(
        "failed",
        `merge request ${mergeRequest.iid} is locked: GitLab is merging it right now, so run again when the merge is done`,
      );
    }

    return GitLabPlatform.STATES[mergeRequest.state];
  }

  private side(position: GitLabPosition): PlatformSide {
    const removed = position.position_type === "text" && (position.new_line ?? undefined) === undefined;

    return removed && (position.old_line ?? undefined) !== undefined ? "old" : "new";
  }

  private lines(position: GitLabPosition, side: PlatformSide): PlatformLines | null {
    const own = (side === "old" ? position.old_line : position.new_line) ?? undefined;

    if (position.position_type !== "text" || own === undefined) return null;

    const range = position.line_range ?? undefined;

    if (range === undefined) return { start: own, end: own };

    const first = (side === "old" ? range.start.old_line : range.start.new_line) ?? own;
    const last = (side === "old" ? range.end.old_line : range.end.new_line) ?? own;

    return { start: Math.min(first, last), end: Math.max(first, last) };
  }

  private place(position: GitLabPosition): GitLabPlace {
    const side = this.side(position);
    const lines = this.lines(position, side);

    return {
      file: position.new_path ?? position.old_path ?? null,
      lines,
      side: lines === null ? null : side,
      commit: position.head_sha,
    };
  }

  private comment(note: GitLabNote, replyTo: string | null): PlatformComment {
    const position = note.position ?? undefined;
    const none: GitLabPlace = { file: null, lines: null, side: null, commit: null };
    const place = position === undefined ? none : this.place(position);

    return {
      id: String(note.id),
      ref: new CommentRef("gitlab", "note", note.id).text,
      kind: position === undefined ? "general" : "line",
      author: note.author?.username ?? null,
      body: note.body,
      ...place,
      replyTo,
      createdAt: note.created_at,
    };
  }

  private thread(discussion: GitLabDiscussion): PlatformComment[] {
    const notes = discussion.notes.filter((note) => !note.system);
    const first = notes[0];

    if (first === undefined) return [];

    return notes.map((note, index) => this.comment(note, index === 0 ? null : String(first.id)));
  }

  private async awards(
    project: RemoteProject,
    number: number,
    comment: PlatformComment,
  ): Promise<PlatformList<PlatformReaction>> {
    const list = await this.list(
      project,
      `projects/${project.segment}/merge_requests/${number}/notes/${comment.id}/award_emoji`,
      number,
      gitlabAwardSchema,
    );

    return {
      items: list.items
        .filter((award) => GitLabPlatform.THUMBS_DOWN.test(award.name))
        .map((award) => ({ user: award.user?.username ?? null, createdAt: award.created_at })),
      problems: list.problems,
    };
  }

  /**
   * The merge request whose `iid` is `number`. A failed read, an answer for another merge request or project, a merge
   * in progress or a missing diff throws a `PlatformError`.
   */
  public async mergeRequest(number: number): Promise<MergeRequest> {
    this.assertNumber(number);

    const project = await this.repository();
    const result = await this.get(project, [`projects/${project.segment}/merge_requests/${number}`]);

    if (result.kind !== "exited") {
      throw new PlatformError("failed", `merge request ${number} was not read: ${gitlabStopped(result)}`);
    }

    if (result.exitCode !== 0) throw gitlabFailure(result, number, project);

    let answer: unknown;

    try {
      answer = JSON.parse(result.stdout.toString("utf8"));
    } catch {
      throw this.unreadable(number, "it is no JSON");
    }

    const parsed = gitlabMergeRequestSchema.safeParse(answer);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];

      throw this.unreadable(number, `${issue?.path.join(".") ?? ""}: ${issue?.message ?? "not as expected"}`);
    }

    const mergeRequest = parsed.data;

    if (mergeRequest.iid !== number) {
      throw this.unreadable(number, `it is merge request ${mergeRequest.iid}`);
    }

    const web = this.web(mergeRequest);
    const webPath = GitLabPlatform.WEB_PATH.exec(web.pathname)?.[1];

    if (webPath === undefined) throw this.unreadable(number, "web_url names no project");

    if (!project.is(webPath)) {
      throw new PlatformError(
        "failed",
        `glab answered with a merge request of ${JSON.stringify(terminalLine(webPath))}, not of ${project.path}, the project of the origin remote; when the project was renamed or moved, point the origin remote at its new address and run again`,
      );
    }

    const state = this.state(mergeRequest);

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
      baseSha: mergeRequest.diff_refs.start_sha,
      baseRef: mergeRequest.target_branch,
      closedAt: mergeRequest.merged_at ?? mergeRequest.closed_at ?? null,
    };
  }

  public async account(): Promise<string> {
    return this.signedIn(await this.repository());
  }

  /**
   * The comments of merge request `number`, discussion by discussion, without GitLab's event lines. A list that cannot
   * be read whole makes the result incomplete; a failure that reads nothing throws a `PlatformError`.
   */
  public async comments(number: number): Promise<PlatformComments> {
    this.assertNumber(number);

    const project = await this.repository();

    const discussions = await this.list(
      project,
      `projects/${project.segment}/merge_requests/${number}/discussions`,
      number,
      gitlabDiscussionSchema,
    );

    return {
      comments: discussions.items.flatMap((discussion) => this.thread(discussion)),
      complete: discussions.problems.length === 0,
      problems: discussions.problems,
    };
  }

  /** The 👎 of line comments of merge request `number`, in every skin tone; a comment that cannot be read is unread. */
  public async thumbsDowns(number: number, comments: readonly PlatformComment[]): Promise<PlatformThumbsDowns> {
    this.assertNumber(number);

    const project = await this.repository();

    return readThumbsDowns(comments, (comment) => this.awards(project, number, comment));
  }
}

import { Inject, Scope, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import pkg from "../../../package.json" with { type: "json" };
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import type { PostedFinding } from "../../capability/backend/types/backend.ts";
import { PlatformChoice } from "../../capability/platform/PlatformChoice.ts";
import { PlatformError } from "../../capability/platform/PlatformError.ts";
import type { MergeRequest, PlatformFile, PlatformReaction } from "../../capability/platform/types/platform.ts";
import { closingThreads, linesChanged } from "../../layer/closing/closing-utils.ts";
import type { EndedFinding } from "../../layer/closing/types/closing.ts";
import { storable } from "../../text/text-utils.ts";
import { findingThread, ownLineComments } from "../review/review-utils.ts";
import type { ClosingRequest, ReadClosing, WrittenPlace } from "./types/collect.ts";

/**
 * Reads what became of the findings of a merge request that ended. A read that misses anything gives no record: the
 * backend forgets a known finding that a record leaves out.
 */
@Service({ name: "kerpeten:closing-reader", scope: Scope.PROTOTYPE })
export class ClosingReader {
  private static readonly NOBODY = "unknown";

  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Use(PlatformChoice)
  private readonly platforms!: PlatformChoice;

  private readonly files = new Map<string, Promise<PlatformFile>>();

  /** A platform that cannot be used at all throws its `PlatformError`; what is wrong with one merge request is a result. */
  public async read(request: ClosingRequest): Promise<ReadClosing> {
    try {
      return await this.closing(request);
    } catch (error) {
      if (!(error instanceof PlatformError) || error.kind === "cli_missing" || error.kind === "signed_out") throw error;

      return { kind: "incomplete", reason: error.message };
    } finally {
      this.files.clear();
    }
  }

  private async closing({ mr, posted }: ClosingRequest): Promise<ReadClosing> {
    const platform = await this.platforms.platform();
    const mergeRequest = await platform.mergeRequest(mr);

    if (mergeRequest.state === "open") return { kind: "open" };

    if (mergeRequest.closedAt === null)
      return { kind: "incomplete", reason: "the platform does not say when it ended" };

    const comments = await platform.comments(mr);
    const own = ownLineComments(comments.comments);

    const thumbs = await platform.thumbsDowns(
      mr,
      own.map((item) => item.comment),
    );

    const resolved = await (await this.platforms.closing()).resolved(mr);
    const problems = [...comments.problems, ...thumbs.problems, ...resolved.problems];

    if (!comments.complete || problems.length > 0) return { kind: "incomplete", reason: problems.join("; ") };

    const reactions = new Map(thumbs.read.map((entry) => [entry.id, entry.reactions]));
    const settled = new Set(resolved.items);
    const found: EndedFinding[] = [];

    for (const { comment, mark } of own) {
      const fingerprint = mark.fingerprint ?? posted.find((item) => item.comment_ref === comment.ref)?.fingerprint;

      if (fingerprint === undefined) continue;

      const given = reactions.get(comment.id) ?? [];
      const place = { file: mark.file, start: mark.startLine, end: mark.endLine, sha: mark.headSha };

      found.push({
        fingerprint,
        comment_ref: comment.ref,
        signals: {
          resolved: settled.has(comment.id),
          thumbs_down: given.length > 0,
          lines_changed: await this.changed(place, mergeRequest),
        },
        ...(given.length === 0
          ? {}
          : {
              known: {
                ...findingThread(comment, comments.comments),
                file: mark.file,
                ...this.marked(given, mergeRequest.closedAt),
              },
            }),
      });
    }

    const read = new Set(found.map((finding) => finding.fingerprint));
    const unread = posted.filter((item) => !read.has(item.fingerprint));

    for (const item of unread) found.push(await this.withoutThread(item, mergeRequest));

    return {
      kind: "ended",
      unmarked: own.length - (found.length - unread.length),
      record: storable({
        identity: {
          platform: { kind: mergeRequest.kind, host: mergeRequest.host },
          project: { id: mergeRequest.projectId },
          mr,
        },
        merged: mergeRequest.state === "merged",
        closed_at: new Date(mergeRequest.closedAt).toISOString(),
        final_head_sha: mergeRequest.headSha,
        collected_at: new Date(this.now()).toISOString(),
        harness_version: pkg.version,
        ...closingThreads(found),
      }),
    };
  }

  /** A finding of the summary, or one whose comment was deleted: only its lines say something. */
  private async withoutThread(item: PostedFinding, mergeRequest: MergeRequest): Promise<EndedFinding> {
    const place = { file: item.file, start: item.start_line, end: item.end_line, sha: item.head_sha };

    return {
      fingerprint: item.fingerprint,
      comment_ref: item.comment_ref,
      signals: { resolved: false, thumbs_down: false, lines_changed: await this.changed(place, mergeRequest) },
    };
  }

  /** The first 👎 counts. */
  private marked(reactions: readonly PlatformReaction[], closedAt: string) {
    const [first] = [...reactions].sort((one, other) =>
      (one.createdAt ?? closedAt).localeCompare(other.createdAt ?? closedAt),
    );

    return {
      marked_by: first?.user ?? ClosingReader.NOBODY,
      marked_at: new Date(first?.createdAt ?? closedAt).toISOString(),
    };
  }

  /** Without the commit the finding was written on nobody can tell, and that counts as not changed. */
  private async changed(place: WrittenPlace, mergeRequest: MergeRequest): Promise<boolean> {
    if (place.sha === mergeRequest.headSha) return false;

    const before = await this.file(place.file, place.sha);

    if (before.kind !== "text") return false;

    const now = await this.file(place.file, mergeRequest.headSha);

    if (now.kind === "no_commit") {
      throw new PlatformError("failed", `the platform does not have the last commit ${mergeRequest.headSha}`);
    }

    return now.kind === "missing" || linesChanged({ text: before.text, start: place.start, end: place.end }, now.text);
  }

  private async file(path: string, sha: string): Promise<PlatformFile> {
    const key = `${sha}:${path}`;
    const known = this.files.get(key);

    if (known !== undefined) return known;

    const read = (await this.platforms.closing()).file(path, sha);

    this.files.set(key, read);

    return read;
  }
}

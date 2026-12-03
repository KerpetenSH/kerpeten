import { RunService, Use } from "@kerpetensh/harness-kit";
import { Git } from "../../capability/git/Git.ts";
import { HeadCommit } from "../../capability/git/HeadCommit.ts";
import type { TreeEntry } from "../../capability/git/types/git.ts";
import { RepoJail } from "../../capability/repo/RepoJail.ts";
import { RepoLimits } from "../../capability/repo/RepoLimits.ts";
import { ReviewInputError } from "./ReviewInputError.ts";
import type { RuleFile, RuleFileSet, RuleFileText, SkippedRuleFile } from "./types/review.ts";

/**
 * Reads the project's rule files, `AGENTS.md` and `CLAUDE.md` in the repository root, as the tools see them: a file
 * only when it is tracked at the run's HEAD, and a link only when it ends at a tracked file inside the repository. The
 * text is the one at HEAD. Rule files with the same text come back as one file that names the others.
 *
 * `REVIEW.md` in the repository root holds the project's own instructions for its reviews. It is read from the commit
 * of the branch the change goes into, never from HEAD, so a change cannot set the instructions of its own review. When
 * that commit has the file, it is the one file that comes back and the rule files are not read. A `REVIEW.md` there
 * that is no regular file, is too large, is not UTF-8 text or is longer than the reviewer's input takes stops the
 * review with a `ReviewInputError`: the review does not go on without it, does not cut it and does not fall back to
 * the rule files. `reviewChanged` says that HEAD holds another `REVIEW.md` than that commit, which is then not in
 * force.
 */
@RunService("kerpeten:rule-files")
export class RuleFiles {
  public static readonly NAMES: readonly string[] = ["AGENTS.md", "CLAUDE.md"];

  public static readonly REVIEW = "REVIEW.md";

  @Use(RepoJail)
  private readonly jail!: RepoJail;

  @Use(Git)
  private readonly git!: Git;

  @Use(HeadCommit)
  private readonly head!: HeadCommit;

  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  /**
   * The files of a review whose change goes into the commit `target`. `reviewLimit` is the most characters of a
   * `REVIEW.md` the reviewer's input takes.
   */
  public async read(target: string, reviewLimit: number): Promise<RuleFileSet> {
    const entry = await this.git.treeEntry(target, RuleFiles.REVIEW);
    const atHead = await this.git.treeEntry(this.head.sha, RuleFiles.REVIEW);
    const reviewChanged = entry?.kind !== atHead?.kind || entry?.id !== atHead?.id;

    if (entry !== undefined) {
      return { files: [await this.review(target, entry, reviewLimit)], skipped: [], reviewChanged };
    }

    const files: RuleFile[] = [];
    const skipped: SkippedRuleFile[] = [];

    for (const name of RuleFiles.NAMES) {
      if (!this.jail.trackedFile(name)) continue;

      const read = await this.text(name);

      if (!read.ok) {
        skipped.push({ name, reason: read.reason });

        continue;
      }

      const index = files.findIndex((file) => file.text === read.text);
      const same = files[index];

      if (same === undefined) files.push({ name, sameText: [], text: read.text });
      else files[index] = { ...same, sameText: [...same.sameText, name] };
    }

    return { files, skipped, reviewChanged };
  }

  private async review(target: string, entry: TreeEntry, limit: number): Promise<RuleFile> {
    if (entry.kind !== "file") throw this.unreadable(target, "not a regular file");

    const blob = await this.git.readBlob(target, RuleFiles.REVIEW, RepoLimits.MAX_FILE_BYTES);

    if (blob.kind === "missing") throw this.unreadable(target, "not a file");
    if (blob.kind === "too_large") throw this.unreadable(target, `larger than ${RepoLimits.MAX_FILE_BYTES} bytes`);

    let text: string;

    try {
      text = this.decoder.decode(blob.bytes);
    } catch {
      throw this.unreadable(target, "not UTF-8 text");
    }

    if (text.length > limit) {
      throw new ReviewInputError(
        `${RuleFiles.REVIEW} at the base commit ${target} is ${text.length} characters long and a review takes at most ${limit}; shorten the file on the branch the change goes into`,
      );
    }

    return { name: RuleFiles.REVIEW, sameText: [], text };
  }

  private unreadable(target: string, reason: string): ReviewInputError {
    return new ReviewInputError(
      `${RuleFiles.REVIEW} at the base commit ${target} cannot be read: ${reason}; fix the file on the branch the change goes into, or remove it there`,
    );
  }

  private async text(name: string): Promise<RuleFileText> {
    const resolved = this.jail.resolve(name);

    if (!resolved.ok) return { ok: false, reason: resolved.error };

    const blob = await this.git.readBlob(this.head.sha, resolved.relative, RepoLimits.MAX_FILE_BYTES);

    if (blob.kind === "missing") return { ok: false, reason: "not a file at HEAD" };
    if (blob.kind === "too_large") return { ok: false, reason: `larger than ${RepoLimits.MAX_FILE_BYTES} bytes` };

    try {
      return { ok: true, text: this.decoder.decode(blob.bytes) };
    } catch {
      return { ok: false, reason: "not UTF-8 text" };
    }
  }
}

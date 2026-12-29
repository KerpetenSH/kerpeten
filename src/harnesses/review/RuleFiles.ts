import { Scope, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Git } from "../../capability/git/Git.ts";
import { HeadCommit } from "../../capability/git/HeadCommit.ts";
import type { TreeEntry } from "../../capability/git/types/git.ts";
import { RepoJail } from "../../capability/repo/RepoJail.ts";
import { RepoLimits } from "../../capability/repo/RepoLimits.ts";
import { ReviewInputError } from "./ReviewInputError.ts";
import type { CentralRules, RuleFile, RuleFileSet, RuleFileText, SkippedRuleFile } from "./types/review.ts";

/**
 * Reads `AGENTS.md` and `CLAUDE.md` at HEAD. `REVIEW.md` is read from the commit the change goes into, never from HEAD.
 */
@Service({ name: "kerpeten:rule-files", scope: Scope.PROTOTYPE })
export class RuleFiles {
  public static readonly NAMES: readonly string[] = ["AGENTS.md", "CLAUDE.md"];

  public static readonly REVIEW = "REVIEW.md";

  /** The name the review rules of the organization have in the input of a model. */
  public static readonly ORGANIZATION = "org:REVIEW.md";

  private static readonly NONE: RuleFileSet = { files: [], skipped: [], reviewChanged: false };

  @Use(RepoJail)
  private readonly jail!: RepoJail;

  @Use(Git)
  private readonly git!: Git;

  @Use(HeadCommit)
  private readonly head!: HeadCommit;

  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  /**
   * `reviewLimit` is the most characters of a `REVIEW.md` the reviewer's input takes. The rules of the organization,
   * when it has some, come first; with `alone` those of the repository are not read.
   */
  public async read(target: string, reviewLimit: number, central?: CentralRules): Promise<RuleFileSet> {
    const text = central?.text;
    const own = central?.alone === true ? RuleFiles.NONE : await this.own(target, reviewLimit);

    if (text === undefined) return own;

    if (text.length > reviewLimit) {
      throw new ReviewInputError(
        `the review rules of the organization are ${text.length} characters long and a review takes at most ${reviewLimit}; shorten them in the backend`,
      );
    }

    return { ...own, files: [{ name: RuleFiles.ORGANIZATION, sameText: [], text }, ...own.files] };
  }

  private async own(target: string, reviewLimit: number): Promise<RuleFileSet> {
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

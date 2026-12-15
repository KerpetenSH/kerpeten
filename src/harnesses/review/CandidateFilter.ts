import { Inject, Scope, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { RunKeys } from "../../app/RunKeys.ts";
import { Git } from "../../capability/git/Git.ts";
import { HeadCommit } from "../../capability/git/HeadCommit.ts";
import { RepoLimits } from "../../capability/repo/RepoLimits.ts";
import { FindingFingerprint } from "../../layer/finding/FindingFingerprint.ts";
import type { Logger } from "../../log/Logger.ts";
import { splitLines } from "../../text/text-utils.ts";
import { checkCandidate, normalizeFindingPath } from "./review-utils.ts";
import type {
  CandidateFile,
  CandidateFinding,
  DropReason,
  FilteredCandidates,
  ReviewerFinding,
} from "./types/review.ts";

@Service({ name: "kerpeten:candidate-filter", scope: Scope.PROTOTYPE })
export class CandidateFilter {
  public static readonly MAX_FINDING_LINES = 50;

  @Use(Git)
  private readonly git!: Git;

  @Use(HeadCommit)
  private readonly head!: HeadCommit;

  @Use(RunKeys.LOG)
  private readonly log!: Logger;

  @Inject(FindingFingerprint)
  private readonly fingerprint!: FindingFingerprint;

  private readonly files = new Map<string, CandidateFile>();
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  public async filter(findings: readonly ReviewerFinding[]): Promise<FilteredCandidates> {
    const kept: CandidateFinding[] = [];
    const dropped: Partial<Record<DropReason, number>> = {};
    let clipped = 0;

    for (const finding of findings) {
      const path = normalizeFindingPath(finding.file);
      let reason: DropReason | undefined;

      if (path === undefined) {
        reason = "bad_path";
      } else {
        const lines = await this.lines(path);
        const check = checkCandidate({ ...finding, file: path }, lines, CandidateFilter.MAX_FINDING_LINES);

        if (check.kind === "keep") {
          kept.push(this.fingerprinted(check.finding, lines));

          if (check.clipped) clipped++;
        } else {
          reason = check.reason;
        }
      }

      if (reason !== undefined) {
        dropped[reason] = (dropped[reason] ?? 0) + 1;

        this.log.info("candidate finding dropped", {
          reason,
          file: finding.file,
          start: finding.start_line,
          end: finding.end_line,
        });
      }
    }

    return { kept, dropped, clipped };
  }

  private fingerprinted(finding: ReviewerFinding, lines: CandidateFile): CandidateFinding {
    const { file, category, start_line: start, end_line: end } = finding;
    const read = typeof lines === "string" ? [] : lines.slice(start - 1, end);

    if (read.length !== end - start + 1) {
      throw new Error(`the lines ${start}-${end} of ${file} cannot be read at the head commit ${this.head.sha}`);
    }

    return { ...finding, fingerprint: this.fingerprint.of(file, category, read) };
  }

  private async lines(path: string): Promise<CandidateFile> {
    const cached = this.files.get(path);

    if (cached !== undefined) return cached;

    const blob = await this.git.readBlob(this.head.sha, path, RepoLimits.MAX_FILE_BYTES);
    let lines: CandidateFile = blob.kind === "missing" ? "missing" : "unreadable";

    if (blob.kind === "blob") {
      try {
        lines = splitLines(this.decoder.decode(blob.bytes));
      } catch {
        lines = "unreadable";
      }
    }

    this.files.set(path, lines);

    return lines;
  }
}

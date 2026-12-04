import { Inject } from "@asenajs/ioc";
import { ProcessCapability, type ProcessOutcome, type ProcessSettings, RunValue, Use } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { terminalLine } from "../../text/text-utils.ts";
import { LimitedOutput } from "./LimitedOutput.ts";
import { OriginProject } from "./OriginProject.ts";
import { PlatformError } from "./PlatformError.ts";
import { PlatformLimits } from "./PlatformLimits.ts";
import { githubFailure, githubStopped } from "./platform-utils.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import { SlurpedPages } from "./SlurpedPages.ts";
import type { PlatformList, PlatformRead, PlatformReadLimits } from "./types/platform.ts";

/**
 * Shared base of the GitHub capabilities: it runs `gh api` for the repository of the `origin` remote, which every call
 * names, and makes only GET requests.
 */
export abstract class GitHubCli extends ProcessCapability {
  public static readonly COMMAND = "gh";

  private static readonly FIXED_ARGS: readonly string[] = ["api"];

  private static readonly READ: readonly string[] = ["--method", "GET"];

  private static readonly ALL_PAGES: readonly string[] = ["--paginate", "--slurp"];

  private static readonly PAGE_SIZE = 100;

  private static readonly COLOR_FORCING: readonly string[] = ["CLICOLOR_FORCE", "GH_FORCE_TTY"];

  private static readonly REPOSITORY_NAMES = 2;

  @Use(OriginProject)
  private readonly origin!: OriginProject;

  @Inject(Names.ENV)
  protected readonly env!: Instances[Names.ENV];

  @RunValue("repo")
  private readonly repo!: string;

  protected assertNumber(number: number): void {
    if (!Number.isSafeInteger(number) || number < 1) {
      throw new Error(`not a pull request number: ${JSON.stringify(number)}`);
    }
  }

  protected processSettings(): ProcessSettings {
    return {
      command: GitHubCli.COMMAND,
      fixedArgs: GitHubCli.FIXED_ARGS,
      cwd: this.repo,
      env: this.processEnv(),
    };
  }

  protected async repository(): Promise<RemoteProject> {
    const project = await this.origin.project();

    if (project.names.length !== GitHubCli.REPOSITORY_NAMES) {
      throw new PlatformError(
        "no_repository",
        `the origin remote names ${project.name}, which is no GitHub repository: a repository is an owner and a name, <owner>/<name>`,
      );
    }

    return project;
  }

  protected readLimits(): PlatformReadLimits {
    return { bytes: PlatformLimits.READ_BYTES, ms: PlatformLimits.READ_MS };
  }

  /** Runs one GET of gh on the host of `project`; a gh that cannot be started throws a `PlatformError`. */
  protected async get(project: RemoteProject, args: readonly string[]): Promise<PlatformRead> {
    const limits = this.readLimits();
    const output = new LimitedOutput(limits.bytes);
    const read = [...GitHubCli.READ, "--hostname", project.host, ...args];

    return this.ended(await this.stream(read, (chunk) => output.take(chunk), limits.ms), output, limits);
  }

  /**
   * The entries of the list at `path`, read to its last page, with what could not be read in `problems`. A missing
   * sign-in or pull request throws a `PlatformError`.
   */
  protected async list<T>(
    project: RemoteProject,
    path: string,
    number: number,
    schema: z.ZodType<T>,
  ): Promise<PlatformList<T>> {
    const result = await this.get(project, [...GitHubCli.ALL_PAGES, `${path}?per_page=${GitHubCli.PAGE_SIZE}`]);

    const failure =
      result.kind !== "exited" || result.exitCode === 0 ? undefined : githubFailure(result, number, project);

    if (failure !== undefined && failure.kind !== "failed") throw failure;

    const pages = new SlurpedPages(result.stdout.toString("utf8"));
    const items: T[] = [];
    const problems: string[] = [];

    for (const entry of pages.items) {
      const parsed = schema.safeParse(entry);

      if (parsed.success) items.push(parsed.data);
    }

    const unread = pages.items.length - items.length;

    if (result.kind !== "exited") problems.push(`${path}: ${githubStopped(result)}`);
    else if (failure !== undefined) problems.push(`${path}: ${failure.message}`);
    else if (!pages.whole) problems.push(`${path}: the answer of gh is not the list of pages it should be`);

    if (unread > 0) problems.push(`${path}: ${unread} of ${pages.items.length} entries cannot be read`);

    return { items, problems };
  }

  protected ended(outcome: ProcessOutcome, output: LimitedOutput, limits: PlatformReadLimits): PlatformRead {
    switch (outcome.kind) {
      case "not_started": {
        const reason = terminalLine(outcome.error);

        if (outcome.code !== "ENOENT") throw new PlatformError("failed", `gh cannot be run: ${reason}`);

        throw new PlatformError(
          "cli_missing",
          `gh, the GitHub CLI, is not found (${reason}): install it from https://cli.github.com and run again`,
        );
      }
      case "timed_out":
        return { kind: "timed_out", stdout: output.bytes, ms: limits.ms };
      case "stopped":
        return { kind: "too_large", stdout: output.bytes, bytes: limits.bytes };
      case "exited":
        return { kind: "exited", exitCode: outcome.exitCode, stdout: output.bytes, stderr: outcome.stderr };
    }
  }

  private processEnv(): Record<string, string> {
    const env: Record<string, string> = {};

    for (const [name, value] of Object.entries(this.env)) {
      if (value !== undefined && !GitHubCli.COLOR_FORCING.includes(name)) env[name] = value;
    }

    return env;
  }
}

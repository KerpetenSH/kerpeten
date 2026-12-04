import { Inject } from "@asenajs/ioc";
import { ProcessCapability, type ProcessOutcome, type ProcessSettings, RunValue, Use } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { terminalLine } from "../../text/text-utils.ts";
import { JsonLines } from "./JsonLines.ts";
import { LimitedOutput } from "./LimitedOutput.ts";
import { OriginProject } from "./OriginProject.ts";
import { PlatformError } from "./PlatformError.ts";
import { PlatformLimits } from "./PlatformLimits.ts";
import { gitlabFailure, gitlabSaid, gitlabStopped } from "./platform-utils.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import { gitlabAccountSchema } from "./schemas/gitlab-schema.ts";
import type { PlatformList, PlatformRead, PlatformReadLimits } from "./types/platform.ts";

/**
 * Shared base of the GitLab capabilities: it runs `glab api` for the project of the `origin` remote, which every call
 * names, and makes only GET requests.
 */
export abstract class GitLabCli extends ProcessCapability {
  public static readonly COMMAND = "glab";

  private static readonly FIXED_ARGS: readonly string[] = ["api"];

  private static readonly READ: readonly string[] = ["--method", "GET", "--output", "ndjson"];

  private static readonly ALL_PAGES: readonly string[] = ["--paginate"];

  private static readonly PAGE_SIZE = 100;

  private static readonly SETTINGS: Readonly<Record<string, string>> = {
    GLAB_COLOR: "never",
    GLAB_CHECK_UPDATE: "false",
  };

  private static readonly PROJECT_NAMES = 2;

  private static readonly ACCOUNT = "user";

  @Use(OriginProject)
  private readonly origin!: OriginProject;

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  @RunValue("repo")
  private readonly repo!: string;

  protected assertNumber(number: number): void {
    if (!Number.isSafeInteger(number) || number < 1) {
      throw new Error(`not a merge request number: ${JSON.stringify(number)}`);
    }
  }

  private unreadableAccount(reason: string): PlatformError {
    return new PlatformError(
      "failed",
      `the answer of glab for the account it is signed in with cannot be read: ${reason}`,
    );
  }

  protected processSettings(): ProcessSettings {
    return {
      command: GitLabCli.COMMAND,
      fixedArgs: GitLabCli.FIXED_ARGS,
      cwd: this.repo,
      env: this.processEnv(),
    };
  }

  protected readLimits(): PlatformReadLimits {
    return { bytes: PlatformLimits.READ_BYTES, ms: PlatformLimits.READ_MS };
  }

  protected async project(): Promise<RemoteProject> {
    const project = await this.origin.project();

    if (project.names.length < GitLabCli.PROJECT_NAMES) {
      throw new PlatformError(
        "no_repository",
        `the origin remote names ${project.name}, which is no GitLab project: a project is a namespace and a name, <namespace>/<name>`,
      );
    }

    return project;
  }

  /** Runs one GET of glab on the host of `project`; a glab that cannot be started throws a `PlatformError`. */
  protected async get(project: RemoteProject, args: readonly string[]): Promise<PlatformRead> {
    const limits = this.readLimits();
    const output = new LimitedOutput(limits.bytes);
    const read = [...GitLabCli.READ, "--hostname", project.host, ...args];

    return this.ended(await this.stream(read, (chunk) => output.take(chunk), limits.ms), output, limits);
  }

  /**
   * The entries of the list at `path`, read to its last page, with what could not be read in `problems`. A sign-in
   * GitLab does not accept or a missing merge request throws a `PlatformError`.
   */
  protected async list<T>(
    project: RemoteProject,
    path: string,
    number: number,
    schema: z.ZodType<T>,
  ): Promise<PlatformList<T>> {
    const result = await this.get(project, [...GitLabCli.ALL_PAGES, `${path}?per_page=${GitLabCli.PAGE_SIZE}`]);

    const failure =
      result.kind !== "exited" || result.exitCode === 0 ? undefined : gitlabFailure(result, number, project);

    if (failure !== undefined && failure.kind !== "failed") throw failure;

    const lines = new JsonLines(result.stdout.toString("utf8"));
    const items: T[] = [];
    const problems: string[] = [];

    for (const entry of lines.items) {
      const parsed = schema.safeParse(entry);

      if (parsed.success) items.push(parsed.data);
    }

    const unread = lines.items.length - items.length;

    if (result.kind !== "exited") problems.push(`${path}: ${gitlabStopped(result)}`);
    else if (failure !== undefined) problems.push(`${path}: ${failure.message}`);
    else if (!lines.whole) problems.push(`${path}: the answer of glab is not the lines of entries it should be`);

    if (unread > 0) problems.push(`${path}: ${unread} of ${lines.items.length} entries cannot be read`);

    return { items, problems };
  }

  /**
   * The name of the account glab is signed in with on the host of `project`; a failed read or an answer without a name
   * throws a `PlatformError`.
   */
  protected async signedIn(project: RemoteProject): Promise<string> {
    const result = await this.get(project, [GitLabCli.ACCOUNT]);

    if (result.kind !== "exited") {
      throw new PlatformError("failed", `the account of glab was not read: ${gitlabStopped(result)}`);
    }

    if (result.exitCode !== 0) {
      const stderr = gitlabSaid(result);

      throw new PlatformError(
        "failed",
        `the account glab is signed in to ${project.host} with was not read: glab api failed (exit ${result.exitCode}): ${stderr === "" ? "it gave no error text" : stderr}`,
      );
    }

    let answer: unknown;

    try {
      answer = JSON.parse(result.stdout.toString("utf8"));
    } catch {
      throw this.unreadableAccount("it is no JSON");
    }

    const parsed = gitlabAccountSchema.safeParse(answer);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];

      throw this.unreadableAccount(`${issue?.path.join(".") ?? ""}: ${issue?.message ?? "not as expected"}`);
    }

    return parsed.data.username;
  }

  protected ended(outcome: ProcessOutcome, output: LimitedOutput, limits: PlatformReadLimits): PlatformRead {
    switch (outcome.kind) {
      case "not_started": {
        const reason = terminalLine(outcome.error);

        if (outcome.code !== "ENOENT") throw new PlatformError("failed", `glab cannot be run: ${reason}`);

        throw new PlatformError(
          "cli_missing",
          `glab, the GitLab CLI, is not found (${reason}): install it from https://gitlab.com/gitlab-org/cli and run again`,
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
      if (value !== undefined) env[name] = value;
    }

    return { ...env, ...GitLabCli.SETTINGS };
  }
}

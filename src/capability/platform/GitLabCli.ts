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
import type { RemoteProject } from "./RemoteProject.ts";
import { gitlabAccountSchema } from "./schemas/gitlab-schema.ts";
import type { PlatformExit, PlatformList, PlatformRead, PlatformReadLimits, PlatformStop } from "./types/platform.ts";

/**
 * What the two GitLab capabilities share, the one that reads a merge request and the one that writes its comments: how
 * `glab api` is started, which project it is asked about, the budget of a call, one GET, one list read to its last
 * page, the read of the account of the sign-in, and what a call that failed means. Nothing here writes: the only
 * request it makes is a GET.
 *
 * The project is the one the `origin` remote names, and glab chooses nothing: every call names the host with
 * `--hostname` and the full path of the project, as one encoded segment, in its path. glab's own choice among several
 * remotes, which takes the one it was told is the base, else a remote named `upstream`, then `gitlab`, then `origin`,
 * plays no part. The host and the path of the origin remote are the one outside data that becomes part of an argument,
 * and `RemoteProject` lets through only what a host name and the path of a project can be.
 *
 * glab gets the program's environment with two settings of its own. `GLAB_COLOR=never` keeps color codes out of what
 * it prints, whatever its configuration says. `GLAB_CHECK_UPDATE=false` turns off its daily look for a new version,
 * which writes a notice to stderr and, when the look itself fails, can write a hint to stdout after the answer. Every
 * answer is asked for as lines of JSON, a form glab neither colors nor indents. So the sign-in is the one of the
 * GitLab CLI and Kerpeten holds no GitLab token.
 *
 * Every call has a budget, `PlatformLimits`: the bytes glab may print and the time it may take. A call that reaches
 * either is stopped.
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

  private static readonly ERROR_TITLE = /^ERROR /;

  private static readonly MS_PER_SECOND = 1000;

  private static readonly PROJECT_NAMES = 2;

  private static readonly ACCOUNT = "user";

  @Use(OriginProject)
  private readonly origin!: OriginProject;

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  @RunValue("repo")
  private readonly repo!: string;

  /**
   * Why a call of glab failed. glab sends the request without a sign-in to a host it is not signed in to, and keeps
   * a token of the environment from a host it does not know; GitLab answers that with 401, or with 404 for a project
   * that is not public.
   */
  public static failure(result: PlatformExit, number: number, project: RemoteProject): PlatformError {
    const stderr = GitLabCli.said(result);
    const signIn = `\`glab auth login --hostname ${project.host}\``;

    if (stderr.includes("HTTP 401")) {
      return new PlatformError(
        "signed_out",
        `GitLab at ${project.host} did not accept the sign-in of glab (HTTP 401): run ${signIn}, or correct the token in GITLAB_TOKEN when that variable is set, and run again`,
      );
    }

    if (stderr.includes("HTTP 404")) {
      return new PlatformError(
        "not_found",
        `merge request ${number} was not found in ${project.name}, the project of the origin remote: check the number; GitLab gives the same answer for a private project that glab cannot read, so check too that glab is signed in to ${project.host} (${signIn}) with an account that can read the project; a merge request of another project, such as the one a fork was made from, is not read`,
      );
    }

    return new PlatformError(
      "failed",
      `glab api failed (exit ${result.exitCode}): ${stderr === "" ? "it gave no error text" : stderr}`,
    );
  }

  /** What glab wrote to stderr for a call that ended, on one line that is safe for a terminal, without its error title. */
  public static said(result: PlatformExit): string {
    return terminalLine(result.stderr).replace(GitLabCli.ERROR_TITLE, "");
  }

  /** What a call that was stopped at a limit says, after the name of what was asked for. */
  public static stopped(read: PlatformStop): string {
    if (read.kind === "too_large") return `glab printed more than ${read.bytes} bytes, and the read stopped there`;

    return `glab did not finish within ${read.ms / GitLabCli.MS_PER_SECOND} seconds, and the read stopped there`;
  }

  protected static assertNumber(number: number): void {
    if (!Number.isSafeInteger(number) || number < 1) {
      throw new Error(`not a merge request number: ${JSON.stringify(number)}`);
    }
  }

  private static unreadableAccount(reason: string): PlatformError {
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

  /** The budget of one call of glab. */
  protected readLimits(): PlatformReadLimits {
    return { bytes: PlatformLimits.READ_BYTES, ms: PlatformLimits.READ_MS };
  }

  /** The project of the `origin` remote, which on GitLab is a namespace and a name at least. */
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

  /**
   * Runs one GET of glab on the host of `project`, inside the budget of a call, and gives what it printed and how it
   * ended. A glab that cannot be started throws a `PlatformError`.
   */
  protected async get(project: RemoteProject, args: readonly string[]): Promise<PlatformRead> {
    const limits = this.readLimits();
    const output = new LimitedOutput(limits.bytes);
    const read = [...GitLabCli.READ, "--hostname", project.host, ...args];

    return this.ended(await this.stream(read, (chunk) => output.take(chunk), limits.ms), output, limits);
  }

  /**
   * The entries of the list at `path` of merge request `number`, read to its last page. A list that glab did not read
   * to its end, or whose entries cannot all be read, gives what was read and says in `problems` what was not. A
   * sign-in GitLab does not accept and a merge request that is not found throw a `PlatformError`.
   */
  protected async list<T>(
    project: RemoteProject,
    path: string,
    number: number,
    schema: z.ZodType<T>,
  ): Promise<PlatformList<T>> {
    const result = await this.get(project, [...GitLabCli.ALL_PAGES, `${path}?per_page=${GitLabCli.PAGE_SIZE}`]);

    const failure =
      result.kind !== "exited" || result.exitCode === 0 ? undefined : GitLabCli.failure(result, number, project);

    if (failure !== undefined && failure.kind !== "failed") throw failure;

    const lines = JsonLines.read(result.stdout.toString("utf8"));
    const items: T[] = [];
    const problems: string[] = [];

    for (const entry of lines.items) {
      const parsed = schema.safeParse(entry);

      if (parsed.success) items.push(parsed.data);
    }

    const unread = lines.items.length - items.length;

    if (result.kind !== "exited") problems.push(`${path}: ${GitLabCli.stopped(result)}`);
    else if (failure !== undefined) problems.push(`${path}: ${failure.message}`);
    else if (!lines.whole) problems.push(`${path}: the answer of glab is not the lines of entries it should be`);

    if (unread > 0) problems.push(`${path}: ${unread} of ${lines.items.length} entries cannot be read`);

    return { items, problems };
  }

  /**
   * The name of the account glab is signed in with on the host of `project`: the account a review writes its comments
   * from, and the author GitLab names for them. One GET of `user`. A read that fails throws a `PlatformError`, and so
   * does an answer without a name. The name is outside data.
   */
  protected async signedIn(project: RemoteProject): Promise<string> {
    const result = await this.get(project, [GitLabCli.ACCOUNT]);

    if (result.kind !== "exited") {
      throw new PlatformError("failed", `the account of glab was not read: ${GitLabCli.stopped(result)}`);
    }

    if (result.exitCode !== 0) {
      const stderr = GitLabCli.said(result);

      throw new PlatformError(
        "failed",
        `the account glab is signed in to ${project.host} with was not read: glab api failed (exit ${result.exitCode}): ${stderr === "" ? "it gave no error text" : stderr}`,
      );
    }

    let answer: unknown;

    try {
      answer = JSON.parse(result.stdout.toString("utf8"));
    } catch {
      throw GitLabCli.unreadableAccount("it is no JSON");
    }

    const parsed = gitlabAccountSchema.safeParse(answer);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];

      throw GitLabCli.unreadableAccount(`${issue?.path.join(".") ?? ""}: ${issue?.message ?? "not as expected"}`);
    }

    return parsed.data.username;
  }

  /**
   * How a call of glab ended, with what it printed into `output`, in the words of a platform read. A glab that could
   * not be started throws a `PlatformError`.
   */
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

import { Capability } from "@kerpetensh/harness-kit";
import { z } from "zod";
import { terminalLine } from "../../text/text-utils.ts";
import { GitHubCli } from "./GitHubCli.ts";
import { LimitedOutput } from "./LimitedOutput.ts";
import { PlatformError } from "./PlatformError.ts";
import { githubFailure, githubStopped } from "./platform-utils.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import { githubRepositorySchema, githubThreadPageSchema } from "./schemas/github-schema.ts";
import type { PlatformClosing, PlatformFile, PlatformList, PlatformProject, PlatformRead } from "./types/platform.ts";

/** GitHub says only in GraphQL whether a thread is resolved, and GraphQL takes no GET: the one query is fixed here. */
@Capability({
  name: "github-closing",
  description:
    "Reads from GitHub with gh api what became of a pull request that ended: which review threads are resolved, the text of a file at a commit and the id of the repository the origin remote names. It writes nothing; no tool can take it.",
  scope: "run",
})
export class GitHubClosing extends GitHubCli implements PlatformClosing {
  private static readonly THREADS =
    "query($owner:String!,$name:String!,$number:Int!,$endCursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$endCursor){nodes{isResolved comments(first:1){nodes{fullDatabaseId}}}pageInfo{hasNextPage endCursor}}}}}";

  private static readonly RAW: readonly string[] = ["--header", "Accept: application/vnd.github.raw+json"];

  private static readonly NOT_FOUND = "HTTP 404";

  private static readonly NO_COMMIT = "No commit found";

  public async project(): Promise<PlatformProject> {
    const project = await this.repository();
    const answer = this.answered(await this.get(project, [`repos/${project.path}`]), "the repository", project);
    const { id, html_url } = this.parsed(answer, githubRepositorySchema, "the repository");

    return { kind: "github", host: new URL(html_url).host.toLowerCase(), id: String(id) };
  }

  public async resolved(number: number): Promise<PlatformList<string>> {
    this.assertNumber(number);

    const what = `the threads of pull request ${number}`;
    const project = await this.repository();
    const answer = this.answered(await this.threads(project, number), what, project, number);
    const pages = this.parsed(answer, z.array(githubThreadPageSchema), what);
    const threads = pages.flatMap((page) => page.data.repository.pullRequest.reviewThreads.nodes);

    return {
      items: threads.flatMap((thread) =>
        thread.isResolved ? thread.comments.nodes.map((comment) => comment.fullDatabaseId) : [],
      ),
      problems: [],
    };
  }

  public async file(path: string, sha: string): Promise<PlatformFile> {
    const project = await this.repository();
    const encoded = path.split("/").map(encodeURIComponent).join("/");

    const read = await this.get(project, [
      ...GitHubClosing.RAW,
      `repos/${project.path}/contents/${encoded}?ref=${sha}`,
    ]);

    if (read.kind === "exited" && read.exitCode !== 0 && read.stderr.includes(GitHubClosing.NOT_FOUND)) {
      return { kind: read.stderr.includes(GitHubClosing.NO_COMMIT) ? "no_commit" : "missing" };
    }

    return { kind: "text", text: this.answered(read, `${terminalLine(path)} at ${sha}`, project) };
  }

  private async threads(project: RemoteProject, number: number): Promise<PlatformRead> {
    const limits = this.readLimits();
    const output = new LimitedOutput(limits.bytes);
    const [owner, name] = project.names;

    const read = [
      ...["--hostname", project.host, "graphql", "--paginate", "--slurp"],
      ...["--raw-field", `query=${GitHubClosing.THREADS}`],
      ...["--raw-field", `owner=${owner}`, "--raw-field", `name=${name}`, "--field", `number=${number}`],
    ];

    return this.ended(await this.stream(read, (chunk) => output.take(chunk), limits.ms), output, limits);
  }

  private answered(read: PlatformRead, what: string, project: RemoteProject, number = 0): string {
    if (read.kind !== "exited") throw new PlatformError("failed", `${what}: ${githubStopped(read)}`);
    if (read.exitCode === 0) return read.stdout.toString("utf8");

    const failure = githubFailure(read, number, project);

    if (failure.kind === "signed_out") throw failure;

    throw new PlatformError("failed", `${what}: gh api failed: ${terminalLine(read.stderr)}`);
  }

  private parsed<T>(text: string, schema: z.ZodType<T>, what: string): T {
    let value: unknown;

    try {
      value = JSON.parse(text);
    } catch {
      throw new PlatformError("failed", `${what}: the answer of gh is no JSON`);
    }

    const parsed = schema.safeParse(value);

    if (parsed.success) return parsed.data;

    throw new PlatformError("failed", `${what}: the answer of gh cannot be read: ${z.prettifyError(parsed.error)}`);
  }
}

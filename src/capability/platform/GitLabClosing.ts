import { Capability } from "@kerpetensh/harness-kit";
import { z } from "zod";
import { terminalLine } from "../../text/text-utils.ts";
import { GitLabCli } from "./GitLabCli.ts";
import { PlatformError } from "./PlatformError.ts";
import { gitlabFailure, gitlabSaid, gitlabStopped } from "./platform-utils.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import { gitlabDiscussionSchema, gitlabFileSchema, gitlabProjectSchema } from "./schemas/gitlab-schema.ts";
import type { PlatformClosing, PlatformFile, PlatformList, PlatformProject, PlatformRead } from "./types/platform.ts";

@Capability({
  name: "gitlab-closing",
  description:
    "Reads from GitLab with glab api what became of a merge request that ended: which discussions are resolved, the text of a file at a commit and the id of the project the origin remote names. It writes nothing; no tool can take it.",
  scope: "run",
})
export class GitLabClosing extends GitLabCli implements PlatformClosing {
  private static readonly NOT_FOUND = "HTTP 404";

  private static readonly NO_COMMIT = "404 Commit Not Found";

  private static readonly NO_FILE = "404 File Not Found";

  public async project(): Promise<PlatformProject> {
    const project = await this.repository();
    const answer = this.answered(await this.get(project, [`projects/${project.segment}`]), "the project", project);
    const { id, web_url } = this.parsed(answer, gitlabProjectSchema, "the project");

    return { kind: "gitlab", host: new URL(web_url).host.toLowerCase(), id: String(id) };
  }

  public async resolved(number: number): Promise<PlatformList<string>> {
    this.assertNumber(number);

    const project = await this.repository();

    const list = await this.list(
      project,
      `projects/${project.segment}/merge_requests/${number}/discussions`,
      number,
      gitlabDiscussionSchema,
    );

    return {
      items: list.items.flatMap(({ notes }) => {
        const first = notes.find((note) => !note.system);

        return first?.resolved === true ? [String(first.id)] : [];
      }),
      problems: list.problems,
    };
  }

  public async file(path: string, sha: string): Promise<PlatformFile> {
    const project = await this.repository();
    const what = `${terminalLine(path)} at ${sha}`;

    const read = await this.get(project, [
      `projects/${project.segment}/repository/files/${encodeURIComponent(path)}?ref=${sha}`,
    ]);

    if (read.kind === "exited" && read.exitCode !== 0 && read.stderr.includes(GitLabClosing.NOT_FOUND)) {
      if (read.stderr.includes(GitLabClosing.NO_COMMIT)) return { kind: "no_commit" };
      if (read.stderr.includes(GitLabClosing.NO_FILE)) return { kind: "missing" };
    }

    const { content } = this.parsed(this.answered(read, what, project), gitlabFileSchema, what);

    return { kind: "text", text: Buffer.from(content, "base64").toString("utf8") };
  }

  private answered(read: PlatformRead, what: string, project: RemoteProject): string {
    if (read.kind !== "exited") throw new PlatformError("failed", `${what}: ${gitlabStopped(read)}`);
    if (read.exitCode === 0) return read.stdout.toString("utf8");

    const failure = gitlabFailure(read, 0, project);

    if (failure.kind === "signed_out") throw failure;

    throw new PlatformError("failed", `${what}: glab api failed: ${gitlabSaid(read)}`);
  }

  private parsed<T>(text: string, schema: z.ZodType<T>, what: string): T {
    let value: unknown;

    try {
      value = JSON.parse(text);
    } catch {
      throw new PlatformError("failed", `${what}: the answer of glab is no JSON`);
    }

    const parsed = schema.safeParse(value);

    if (parsed.success) return parsed.data;

    throw new PlatformError("failed", `${what}: the answer of glab cannot be read: ${z.prettifyError(parsed.error)}`);
  }
}

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  FakeGitHubRequest,
  FakeGitHubState,
  FakeIssueComment,
  FakeLineComment,
  FakeReviewRequest,
} from "./types/fake-github.ts";
import type { CliAnswer } from "./types/platform.ts";

export class FakeGitHub {
  public static readonly STATE_FILE = "github.json";

  public static readonly USER = "the-user";

  public static readonly NOW = "2026-11-28T10:00:00Z";

  public static readonly NOT_IN_DIFF = "Line could not be resolved";

  public static readonly REVIEW_DOCS = "https://docs.github.com/rest/pulls/reviews#create-a-review-for-a-pull-request";

  public static readonly PENDING = "User can only have one pending review per pull request";

  public static readonly NOT_YOURS = "Resource not accessible by personal access token";

  private static readonly UNKNOWN_EXIT = 97;

  private static readonly HANG_MS = 30_000;

  private readonly state: FakeGitHubState;

  private constructor(state: FakeGitHubState) {
    this.state = state;
  }

  public static read(dir: string): FakeGitHubState {
    return JSON.parse(readFileSync(join(dir, FakeGitHub.STATE_FILE), "utf8"));
  }

  public static async main(dir: string, argv: readonly string[]): Promise<number> {
    const github = new FakeGitHub(FakeGitHub.read(dir));
    const input = argv.includes("--input") ? await Bun.stdin.text() : undefined;

    github.state.calls.push({ args: argv, ...(input === undefined ? {} : { input }) });

    const answer = github.answer(FakeGitHub.request(argv, input));

    writeFileSync(join(dir, FakeGitHub.STATE_FILE), JSON.stringify(github.state));
    process.stdout.write(answer.stdout ?? "");
    process.stderr.write(answer.stderr ?? "");

    if (answer.hangs === true) await Bun.sleep(FakeGitHub.HANG_MS);

    return answer.exitCode ?? 0;
  }

  public static refusal(status: number, message: string, errors: readonly string[] = []): CliAnswer {
    return {
      stdout: JSON.stringify({
        message,
        ...(errors.length === 0 ? {} : { errors }),
        documentation_url: FakeGitHub.REVIEW_DOCS,
        status: String(status),
      }),
      stderr: `gh: ${message} (HTTP ${status})\n`,
      exitCode: 1,
    };
  }

  private static request(argv: readonly string[], input: string | undefined): FakeGitHubRequest {
    const valued = ["--method", "--hostname", "--input", "--header", "--raw-field", "--field"];
    const words: string[] = [];
    let method = "GET";

    for (let at = 1; at < argv.length; at++) {
      const word = argv[at] ?? "";

      if (word === "--method") method = argv[at + 1] ?? "";

      if (valued.includes(word)) at++;
      else if (!word.startsWith("--")) words.push(word);
    }

    return {
      method,
      path: (words[0] ?? "").replace(/^repos\/[^/]+\/[^/]+\//, "").replace(/\?.*$/, ""),
      slurp: argv.includes("--slurp"),
      ref: /\?ref=(.*)$/.exec(words[0] ?? "")?.[1] ?? "",
      input,
    };
  }

  private answer(request: FakeGitHubRequest): CliAnswer {
    const { state } = this;
    const { method, path } = request;
    const route = `${method} ${path.replace(/[0-9]+/g, "N")}`;
    const id = Number(/([0-9]+)(?:\/comments)?$/.exec(path)?.[1]);

    const list = (items: readonly unknown[]): CliAnswer => ({
      stdout: JSON.stringify(request.slurp ? [items] : items),
    });

    if (path.startsWith("contents/")) return this.file(request.ref, decodeURIComponent(path.slice("contents/".length)));

    switch (route) {
      case "GET repos/Acme/Shop":
        return { stdout: JSON.stringify({ id: 4242, html_url: "https://github.com/Acme/Shop" }) };
      case "GET graphql":
        return state.ending?.threads ?? this.threads();
      case "GET user":
        return state.rules.account ?? { stdout: JSON.stringify({ login: state.user, id: 1 }) };
      case "GET pulls/N":
        return { stdout: this.pull() };
      case "GET pulls/N/comments":
        return list(state.lineComments.map((comment) => this.counted(comment)));
      case "GET pulls/comments/N/reactions":
        return state.rules.reactions ?? list(state.reactions[/comments\/([0-9]+)\//.exec(path)?.[1] ?? ""] ?? []);
      case "GET pulls/N/reviews":
        return list(state.reviews);
      case "GET issues/N/comments":
        return list(state.conversation);
      case "GET pulls/N/reviews/N/comments":
        return state.rules.readBack ?? list(this.commentsOf(id));
      case "POST pulls/N/reviews":
        return this.review(JSON.parse(request.input ?? ""));
      case "POST issues/N/comments":
        return state.rules.summary ?? this.comment(JSON.parse(request.input ?? "").body);
      case "PATCH issues/comments/N":
        return state.rules.summary ?? this.update(id, JSON.parse(request.input ?? "").body);
      default:
        return { stderr: `the fake gh has no answer for: ${route}\n`, exitCode: FakeGitHub.UNKNOWN_EXIT };
    }
  }

  private file(sha: string, path: string): CliAnswer {
    const files = this.state.ending?.files ?? {};
    const text = files[`${sha}:${path}`];

    if (text !== undefined) return { stdout: text };

    const known = Object.keys(files).some((key) => key.startsWith(`${sha}:`));

    return FakeGitHub.refusal(404, known ? "Not Found" : `No commit found for the ref ${sha}`);
  }

  private threads(): CliAnswer {
    const nodes = this.state.lineComments
      .filter((comment) => comment.in_reply_to_id === undefined)
      .map((comment) => ({
        isResolved: this.state.ending?.resolved.includes(comment.id) ?? false,
        comments: { nodes: [{ fullDatabaseId: String(comment.id) }] },
      }));

    const pageInfo = { hasNextPage: false, endCursor: null };

    return {
      stdout: JSON.stringify([{ data: { repository: { pullRequest: { reviewThreads: { nodes, pageInfo } } } } }]),
    };
  }

  private counted(comment: FakeLineComment): FakeLineComment {
    const thumbsDowns = this.state.reactions[String(comment.id)]?.length ?? 0;

    return comment.reactions === undefined ? { ...comment, reactions: { "+1": 0, "-1": thumbsDowns } } : comment;
  }

  private pull(): string {
    const { state } = this;
    const moved = state.pullReads++ > 0 ? state.rules.movesTo : undefined;

    if (moved === undefined) return state.pull;

    const pull = JSON.parse(state.pull);

    return JSON.stringify({ ...pull, head: { ...pull.head, sha: moved } });
  }

  private commentsOf(review: number): unknown[] {
    return this.state.lineComments
      .filter((comment) => comment.pull_request_review_id === review)
      .map(({ id, pull_request_review_id, user, body, path, commit_id }) => ({
        id,
        pull_request_review_id,
        user,
        body,
        path,
        commit_id,
      }));
  }

  private review(request: FakeReviewRequest): CliAnswer {
    const { rules } = this.state;

    if (rules.review !== undefined && rules.keepsReview !== true) return rules.review;

    if (rules.pendingReview === true) return FakeGitHub.refusal(422, "Unprocessable Entity", [FakeGitHub.PENDING]);

    if (request.comments.some((comment) => rules.refusedLines?.includes(comment.line))) {
      return FakeGitHub.refusal(422, "Unprocessable Entity", [FakeGitHub.NOT_IN_DIFF]);
    }

    const id = this.state.nextId++;
    const user = { login: this.state.user };

    this.state.reviews.push({
      id,
      user,
      body: "",
      state: "COMMENTED",
      commit_id: request.commit_id,
      submitted_at: FakeGitHub.NOW,
    });

    for (const comment of request.comments) {
      const line: FakeLineComment = {
        id: this.state.nextId++,
        pull_request_review_id: id,
        user,
        body: comment.body,
        path: comment.path,
        subject_type: "line",
        side: comment.side,
        start_side: comment.start_side ?? null,
        line: comment.line,
        start_line: comment.start_line ?? null,
        original_line: comment.line,
        original_start_line: comment.start_line ?? null,
        commit_id: request.commit_id,
        original_commit_id: request.commit_id,
        created_at: FakeGitHub.NOW,
      };

      this.state.lineComments.push(line);
    }

    return rules.review ?? { stdout: JSON.stringify({ id, user, state: "COMMENTED", commit_id: request.commit_id }) };
  }

  private comment(body: string): CliAnswer {
    const comment: FakeIssueComment = {
      id: this.state.nextId++,
      user: { login: this.state.user },
      body,
      created_at: FakeGitHub.NOW,
    };

    this.state.conversation.push(comment);

    return { stdout: JSON.stringify(comment) };
  }

  private update(id: number, body: string): CliAnswer {
    const comment = this.state.conversation.find((candidate) => candidate.id === id);

    if (comment === undefined) return FakeGitHub.refusal(404, "Not Found");

    if (this.state.rules.foreignComments?.includes(id) === true) return FakeGitHub.refusal(403, FakeGitHub.NOT_YOURS);

    comment.body = body;

    return { stdout: JSON.stringify(comment) };
  }
}

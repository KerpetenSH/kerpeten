import type { CliAnswer } from "./platform.ts";

export interface FakeReview {
  readonly id: number;
  readonly user: { readonly login: string };
  readonly body: string;
  readonly state: string;
  readonly commit_id: string;
  readonly submitted_at: string;
}

export interface FakeLineComment {
  readonly id: number;
  readonly pull_request_review_id: number;
  readonly user: { readonly login: string };
  readonly body: string;
  readonly path: string;
  readonly subject_type: string;
  readonly side: string;
  readonly start_side: string | null;
  readonly line: number;
  readonly start_line: number | null;
  readonly original_line: number;
  readonly original_start_line: number | null;
  readonly commit_id: string;
  readonly original_commit_id: string;
  readonly created_at: string;
  readonly in_reply_to_id?: number;
  readonly reactions?: { readonly "+1": number; readonly "-1": number };
}

export interface FakeReaction {
  readonly id: number;
  readonly content: string;
  readonly created_at: string;
  readonly user: { readonly login: string } | null;
}

export interface FakeIssueComment {
  readonly id: number;
  readonly user: { readonly login: string };
  body: string;
  readonly created_at: string;
}

export interface FakeGitHubRules {
  readonly refusedLines?: readonly number[];
  readonly pendingReview?: boolean;
  readonly review?: CliAnswer;
  readonly summary?: CliAnswer;
  readonly readBack?: CliAnswer;
  readonly keepsReview?: boolean;
  readonly foreignComments?: readonly number[];
  readonly movesTo?: string;
  readonly account?: CliAnswer;
  readonly reactions?: CliAnswer;
}

/** `files` holds the text of a file under `<commit>:<path>`; a commit no entry names is one the platform does not have. */
export interface FakeEnding {
  readonly files: Readonly<Record<string, string>>;
  readonly resolved: readonly number[];
  readonly threads?: CliAnswer;
}

export interface FakeGitHubCall {
  readonly args: readonly string[];
  readonly input?: string;
}

export interface FakeGitHubState {
  readonly user: string;
  pull: string;
  pullReads: number;
  nextId: number;
  readonly reviews: FakeReview[];
  readonly lineComments: FakeLineComment[];
  readonly conversation: FakeIssueComment[];
  readonly reactions: Record<string, FakeReaction[]>;
  readonly rules: FakeGitHubRules;
  readonly ending?: FakeEnding;
  readonly calls: FakeGitHubCall[];
}

export interface FakeGitHubStart {
  readonly user?: string;
  readonly pull?: string;
  readonly rules?: FakeGitHubRules;
  readonly lineComments?: readonly FakeLineComment[];
  readonly conversation?: readonly FakeIssueComment[];
}

export interface FakeReviewRequest {
  readonly commit_id: string;
  readonly event: string;
  readonly comments: readonly {
    readonly path: string;
    readonly line: number;
    readonly side: string;
    readonly start_line?: number;
    readonly start_side?: string;
    readonly body: string;
  }[];
}

export interface FakeGitHubRequest {
  readonly method: string;
  readonly path: string;
  readonly slurp: boolean;
  readonly ref: string;
  readonly input: string | undefined;
}

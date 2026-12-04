export type CliName = "gh" | "glab";

export interface CliAnswer {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly exitCode?: number;
  readonly hangs?: boolean;
}

export type GhAnswer = CliAnswer;

export interface GhPaths {
  readonly pull: string;
  readonly comments: string;
  readonly reviews: string;
  readonly conversation: string;
}

export interface PullFields {
  readonly number?: number;
  readonly headSha?: string;
  readonly baseSha?: string;
  readonly title?: string;
  readonly body?: string | null;
  readonly state?: string;
  readonly merged?: boolean;
  readonly htmlUrl?: string;
  readonly repoId?: number;
  readonly fullName?: string;
}

export interface GlabPaths {
  readonly mergeRequest: string;
  readonly discussions: string;
}

/**
 * `baseSha` is the commit of the target branch, GitLab's `diff_refs.start_sha`; the merge base is always `SHA_C`. A
 * `sha` or `baseSha` of null is a merge request without a diff.
 */
export interface MergeRequestFields {
  readonly iid?: number;
  readonly sha?: string | null;
  readonly baseSha?: string | null;
  readonly title?: string;
  readonly description?: string | null;
  readonly state?: string;
  readonly webUrl?: string;
  readonly projectId?: number;
}

export interface PositionFields {
  readonly position_type?: string;
  readonly old_path?: string | null;
  readonly new_path?: string | null;
  readonly old_line?: number | null;
  readonly new_line?: number | null;
  readonly head_sha?: string;
  readonly base_sha?: string;
  readonly line_range?: unknown;
}

export interface NoteFields {
  readonly type?: string | null;
  readonly body?: string;
  readonly author?: unknown;
  readonly created_at?: string;
  readonly system?: boolean;
  readonly position?: unknown;
}

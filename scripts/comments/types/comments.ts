export interface CommentPosition {
  readonly line: number;
  readonly column: number;
}

export interface DocCommentLength extends CommentPosition {
  readonly length: number;
}

export interface SourceScan {
  readonly comments: number[];
  readonly docs: [number, number][];
  readonly strings: [number, number][];
}

export type OtlpValue = string | number | boolean | Uint8Array | OtlpMessage | readonly OtlpValue[];

export interface OtlpMessage {
  readonly [field: string]: OtlpValue;
}

export type OtlpKind = "text" | "bytes" | "int" | "double" | "fixed64" | "signed64" | "fixed32" | "bool" | OtlpSchema;

export type OtlpField = readonly [name: string, kind: OtlpKind | (() => OtlpSchema), repeated?: "repeated"];

export type OtlpSchema = Readonly<Record<number, OtlpField>>;

export interface ReceivedSpan {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentId: string;
  readonly name: string;
  readonly kind: number;
  readonly start: number;
  readonly end: number;
  readonly status: number;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly scope: string;
  readonly resource: Readonly<Record<string, unknown>>;
}

export interface ReceivedPoint {
  readonly metric: string;
  readonly unit: string;
  readonly temporality: number;
  readonly value: number;
  readonly count: number;
  readonly attributes: Readonly<Record<string, unknown>>;
}

export interface ReceivedLog {
  readonly severity: string;
  readonly body: unknown;
  readonly traceId: string;
  readonly spanId: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

export interface OtlpRequest {
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly bytes: Uint8Array;
}

export type ReceiverMode = "ok" | "refuse" | "silent";

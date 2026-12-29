export type RunRecordRead =
  | { readonly ok: true; readonly runId: string; readonly text: string }
  | { readonly ok: false; readonly error: string };

import { Capability } from "@kerpetensh/harness-kit";

@Capability({
  name: "backend-timer",
  description: "Gives a request to the Kerpeten backend its time limit and the waits before it is tried again.",
})
export class BackendTimer {
  private static readonly TIMEOUT_MS = 10_000;

  private static readonly CONTEXT_TIMEOUT_MS = 5_000;

  private static readonly WAITS_MS: readonly number[] = [1_000, 3_000];

  public get timeoutMs(): number {
    return BackendTimer.TIMEOUT_MS;
  }

  /** The limit of the request the review waits for before it starts. */
  public get contextTimeoutMs(): number {
    return BackendTimer.CONTEXT_TIMEOUT_MS;
  }

  /** One wait before each further try, so their number is the number of further tries. */
  public get waitsMs(): readonly number[] {
    return BackendTimer.WAITS_MS;
  }
}

import { Capability } from "@kerpetensh/harness-kit";
import { BackendTimer } from "../../../src/capability/backend/BackendTimer.ts";

@Capability({ name: "backend-timer", description: "The backend timer of a test: short limits and waits." })
export class TestBackendTimer extends BackendTimer {
  public override get timeoutMs(): number {
    return 200;
  }

  public override get contextTimeoutMs(): number {
    return 100;
  }

  public override get waitsMs(): readonly number[] {
    return [1, 2];
  }
}

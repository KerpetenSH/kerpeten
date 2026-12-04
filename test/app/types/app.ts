import type { Class } from "@asenajs/ioc";
import type { PermissionGrant, Run } from "@kerpetensh/harness-kit";

export interface TestRunOptions {
  readonly grant?: PermissionGrant;
  readonly components?: readonly Class[];
  readonly give?: (run: Run) => void;
}

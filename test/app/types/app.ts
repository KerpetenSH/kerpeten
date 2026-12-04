import type { Class } from "@asenajs/ioc";
import type { PermissionGrant, Run } from "@kerpetensh/harness-kit";

/** How `openRun` opens a test run; left out, the grant is every permission and the components are the CLI's. */
export interface TestRunOptions {
  readonly grant?: PermissionGrant;
  readonly components?: readonly Class[];
  readonly give?: (run: Run) => void;
}

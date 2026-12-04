import type { Class } from "@asenajs/ioc";
import type { Env, Stdin } from "../../../src/app/types/app.ts";

export interface InitRun {
  readonly cwd: string;
  readonly home: string;
  readonly path: string;
  readonly env?: Env;
  readonly stdin: Stdin;
  readonly components?: readonly Class[];
}

export interface InitResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly lines: readonly string[];
}

export interface CountedStdin {
  readonly stdin: Stdin;
  readonly opened: () => number;
}

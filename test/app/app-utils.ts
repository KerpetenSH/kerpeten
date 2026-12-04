import type { Class } from "@asenajs/ioc";
import { PermissionGroupSet, Run, type RunClass, RunScope } from "@kerpetensh/harness-kit";
import { startKerpeten } from "../../src/app/app-utils.ts";
import { KerpetenApp } from "../../src/app/KerpetenApp.ts";
import type { StartedApp } from "../../src/app/types/app.ts";
import type { TestRunOptions } from "./types/app.ts";

const started = new Map<readonly Class[], Promise<StartedApp>>();

function container(components: readonly Class[]): Promise<StartedApp> {
  let app = started.get(components);

  if (app === undefined) {
    app = startKerpeten({ io: { out: () => {}, err: () => {} }, env: {} }, components);
    started.set(components, app);
  }

  return app;
}

export async function openRun(values: object, options: TestRunOptions = {}): Promise<Run> {
  const { app } = await container(options.components ?? KerpetenApp.COMPONENTS);

  const run = new Run(options.grant ?? { group: PermissionGroupSet.ALL, every: true }, {
    values,
    container: app.container,
    test: true,
  });

  options.give?.(run);

  return run;
}

export async function runComponent<T extends object>(
  target: RunClass<T>,
  values: object,
  options: TestRunOptions = {},
): Promise<T> {
  return (await openRun(values, options)).ready(target);
}

export async function runStep<S extends object, T>(
  step: { execute(state: S): T },
  state: S,
  options: TestRunOptions = {},
): Promise<Awaited<T>> {
  const run = await openRun(state, options);

  await run.prepare(step);

  return RunScope.enter(run, async (): Promise<Awaited<T>> => await step.execute(state));
}

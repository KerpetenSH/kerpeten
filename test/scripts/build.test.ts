import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBinary, hostTarget, runBuild } from "../../scripts/build/build-utils.ts";
import { Targets } from "../../scripts/build/Targets.ts";
import type { Target } from "../../scripts/build/types/build.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function otherTarget(): Target {
  const host = hostTarget();
  const target = Targets.ALL.find((candidate) => candidate !== host);

  if (target === undefined) throw new Error("expected another target beside the host target");

  return target;
}

describe("build scripts", () => {
  test("buildBinary refuses a target other than the host platform", () => {
    const dir = mkdtempSync(join(tmpdir(), "kerpeten-build-"));

    dirs.push(dir);

    const target = otherTarget();

    expect(() => buildBinary(dir, target, join(dir, "kerpeten"))).toThrow(
      `cannot build ${target} on ${hostTarget()}: Bun --aot compiles only for the host platform`,
    );
  });

  test("runBuild refuses an unknown target or a cross-platform target before creating dist", () => {
    const dir = mkdtempSync(join(tmpdir(), "kerpeten-build-"));

    dirs.push(dir);

    expect(runBuild(dir, ["--target", "windows-x64"])).toBe(2);
    expect(runBuild(dir, ["--target", otherTarget()])).toBe(2);
    expect(existsSync(join(dir, "dist"))).toBe(false);
  });
});

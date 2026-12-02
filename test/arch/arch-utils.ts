import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";
import { type ClassDeclaration, ModifierFlags } from "typescript/unstable/ast";
import {
  isClassDeclaration,
  isClassStaticBlockDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
} from "typescript/unstable/ast/is";
import { API } from "typescript/unstable/async";
import type { StaticsReport } from "./types/arch.ts";

export const ROOT = join(import.meta.dir, "..", "..");

/** The decorators that mark a class as a component the container or a run builds. */
export const COMPONENT_DECORATORS: readonly string[] = [
  "CLI",
  "Service",
  "Component",
  "Harness",
  "Tool",
  "FlowStep",
  "Workflow",
  "Capability",
  "RunService",
];

/** Every source file under `src/`, sorted, with its path from the repository root and its text. */
export function sources(): readonly [string, string][] {
  return [...new Bun.Glob("src/**/*.ts").scanSync({ cwd: ROOT })]
    .sort()
    .map((path) => [path, readFileSync(join(ROOT, path), "utf8")]);
}

/**
 * Every class declared in the files `paths` of the TypeScript project in `root`, and each static member it declares
 * that is not a `static readonly` field: a `#` name counts as any other. `paths` are relative to `root`. A class
 * without a name fails loudly.
 */
export async function classStatics(root: string, paths: readonly string[]): Promise<StaticsReport> {
  const real = realpathSync(root);
  const config = join(real, "tsconfig.json");
  const api = new API({ cwd: real });

  try {
    const snapshot = await api.updateSnapshot({ openProject: config });
    const project = snapshot.getProject(config);

    if (project === undefined) throw new Error(`${config} did not open a project`);

    const checked: string[] = [];
    const statics: string[] = [];

    for (const path of paths) {
      const source = await project.program.getSourceFile(join(real, path));

      if (source === undefined) throw new Error(`${path} is not in the program of ${config}`);

      for (const node of source.statements.filter(isClassDeclaration)) {
        const name = node.name?.text;

        if (name === undefined) throw new Error(`${path}: a class has no name`);

        checked.push(`${path}:${name}`);
        statics.push(...forbiddenStatics(node, source.text).map((member) => `${path}: class ${name} has ${member}`));
      }
    }

    return { checked, statics };
  } finally {
    await api.close();
  }
}

/**
 * `classStatics` over `files`, pairs of a path and a text that are written into a new temporary project and removed
 * again afterwards.
 */
export async function fixtureStatics(files: readonly (readonly [string, string])[]): Promise<StaticsReport> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "kerpeten-statics-")));

  try {
    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { types: [] }, include: ["src"] }));

    for (const [path, text] of files) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    return await classStatics(
      root,
      files.map(([path]) => path),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function forbiddenStatics(node: ClassDeclaration, text: string): readonly string[] {
  return node.members.flatMap((member) => {
    if (isClassStaticBlockDeclaration(member)) return ["static block"];

    if (
      !isPropertyDeclaration(member) &&
      !isMethodDeclaration(member) &&
      !isGetAccessorDeclaration(member) &&
      !isSetAccessorDeclaration(member)
    ) {
      return [];
    }

    const isStatic = (member.modifierFlags & ModifierFlags.Static) !== 0;
    const isReadonly = (member.modifierFlags & ModifierFlags.Readonly) !== 0;

    if (!isStatic || (isPropertyDeclaration(member) && isReadonly)) return [];

    return [`static ${text.slice(member.name.pos, member.name.end).trim()}`];
  });
}

export function markedClasses(source: string, decorators: readonly string[]): readonly string[] {
  const names = decorators.join("|");

  const pattern = new RegExp(
    `^@(?:${names})\\((?:(?!^@(?:${names})\\()[\\s\\S])*?^export (?:abstract )?class (\\w+)`,
    "gm",
  );

  return [...source.matchAll(pattern)].flatMap((found) => (found[1] === undefined ? [] : [found[1]]));
}

export function markedHarnesses(source: string): readonly string[] {
  return markedClasses(source, ["Harness"]);
}

const KIT = "@kerpetensh/harness-kit";

const KIT_ENTRIES: readonly string[] = [KIT, `${KIT}/ai-sdk`];

const KIT_FOLDERS: readonly string[] = ["src/harness-kit", "test/harness-kit", `node_modules/${KIT}`];

/**
 * Why the file `file` may not import `specifier`, or `undefined` when it may: the kit is taken as the package, through
 * its two entry points, never as a folder of this repository and never by a path into the package.
 */
export function kitImportProblem(file: string, specifier: string): string | undefined {
  if (specifier === KIT || specifier.startsWith(`${KIT}/`)) {
    return KIT_ENTRIES.includes(specifier) ? undefined : `${file} imports a path inside the kit package: ${specifier}`;
  }

  const target = specifier.startsWith(".") ? normalize(join(dirname(file), specifier)) : specifier;

  for (const folder of KIT_FOLDERS) {
    if (target === folder || target.startsWith(`${folder}/`) || target.includes(`/${folder}/`)) {
      return `${file} imports the kit by a file path: ${specifier}`;
    }
  }

  return undefined;
}

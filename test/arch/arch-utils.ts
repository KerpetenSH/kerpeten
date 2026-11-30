import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize, relative } from "node:path";
import { type ClassDeclaration, type Expression, ModifierFlags, type Node, SyntaxKind } from "typescript/unstable/ast";
import {
  isCallExpression,
  isClassDeclaration,
  isClassStaticBlockDeclaration,
  isDecorator,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
} from "typescript/unstable/ast/is";
import { API, type Project, SymbolFlags } from "typescript/unstable/async";
import type { ClassFacts, StaticsReport } from "./types/arch.ts";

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
 * The classes that the static rule covers among the files `paths` of the TypeScript project in `root`, and each static
 * member they declare that is not a `static readonly` field: a `#` name counts as any other. The rule covers a class
 * that a component decorator marks and every class it extends, directly or through other classes, as long as that
 * class is declared in `paths`. The compiler resolves each base, so it is found through any import, alias or re-export;
 * a base declared outside `paths`, in a package or the standard library, ends the chain. Every other class, also one in
 * the file of a component, is not checked. `paths` are relative to `root`. A covered class whose base the compiler
 * cannot resolve to a class, such as a missing import or a mixin call, fails loudly.
 */
export async function componentStatics(root: string, paths: readonly string[]): Promise<StaticsReport> {
  const classes = new Map((await parsedClasses(realpathSync(root), paths)).map((facts) => [facts.key, facts]));
  const covered = new Set<string>();

  for (const facts of classes.values()) {
    let key = facts.component ? facts.key : undefined;

    while (key !== undefined && !covered.has(key)) {
      const current = classes.get(key);

      if (current === undefined) throw new Error(`the base class ${key} is not declared in the checked files`);

      if (current.problem !== undefined) throw new Error(current.problem);

      covered.add(key);
      key = current.base;
    }
  }

  return {
    checked: [...covered],
    statics: [...covered].flatMap((key) => {
      const [path, name] = key.split(":");

      return (classes.get(key)?.statics ?? []).map((member) => `${path}: class ${name} has ${member}`);
    }),
  };
}

/**
 * `componentStatics` over `files`, pairs of a path and a text that are written into a new temporary project and removed
 * again afterwards. The project sees the packages of the repository, so a base from a package resolves.
 */
export async function fixtureStatics(files: readonly (readonly [string, string])[]): Promise<StaticsReport> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "kerpeten-statics-")));
  const packages = join(root, "node_modules");

  try {
    symlinkSync(join(ROOT, "node_modules"), packages);
    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { types: [] }, include: ["src"] }));

    for (const [path, text] of files) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    return await componentStatics(
      root,
      files.map(([path]) => path),
    );
  } finally {
    rmSync(packages, { force: true });
    rmSync(root, { recursive: true, force: true });
  }
}

async function parsedClasses(root: string, paths: readonly string[]): Promise<readonly ClassFacts[]> {
  const config = join(root, "tsconfig.json");
  const checked: ReadonlySet<string> = new Set(paths);
  const api = new API({ cwd: root });

  try {
    const snapshot = await api.updateSnapshot({ openProject: config });
    const project = snapshot.getProject(config);

    if (project === undefined) throw new Error(`${config} did not open a project`);

    const found: ClassFacts[] = [];

    for (const path of paths) {
      const source = await project.program.getSourceFile(join(root, path));

      if (source === undefined) throw new Error(`${path} is not in the program of ${config}`);

      for (const node of source.statements.filter(isClassDeclaration)) {
        const name = node.name?.text;

        if (name === undefined) throw new Error(`${path}: a class has no name`);

        const base = node.heritageClauses?.find((clause) => clause.token === SyntaxKind.ExtendsKeyword)?.types[0]
          ?.expression;

        found.push({
          key: `${path}:${name}`,
          component: (node.modifiers ?? []).some((modifier) => isComponentDecorator(modifier)),
          ...(base === undefined
            ? {}
            : await baseFacts(
                project,
                root,
                checked,
                base,
                `${path}: class ${name} extends ${source.text.slice(base.pos, base.end).trim()}`,
              )),
          statics: forbiddenStatics(node, source.text),
        });
      }
    }

    return found;
  } finally {
    await api.close();
  }
}

async function baseFacts(
  project: Project,
  root: string,
  checked: ReadonlySet<string>,
  base: Expression,
  described: string,
): Promise<Pick<ClassFacts, "base" | "problem">> {
  const unresolved = { problem: `${described}, which the check cannot resolve to a class` };
  const found = await project.checker.getSymbolAtLocation(base);

  if (found === undefined) return unresolved;

  const symbol = (found.flags & SymbolFlags.Alias) !== 0 ? await project.checker.getAliasedSymbol(found) : found;

  if (await project.checker.isUnknownSymbol(symbol)) return unresolved;

  const inside = symbol.declarations.filter((declaration) => checked.has(relative(root, declaration.path)));

  if (inside.length === 0) return {};

  for (const declaration of inside) {
    const node = await declaration.resolve();

    if (node !== undefined && isClassDeclaration(node) && node.name !== undefined) {
      return { base: `${relative(root, declaration.path)}:${node.name.text}` };
    }
  }

  return unresolved;
}

function isComponentDecorator(modifier: Node): boolean {
  return (
    isDecorator(modifier) &&
    isCallExpression(modifier.expression) &&
    isIdentifier(modifier.expression.expression) &&
    COMPONENT_DECORATORS.includes(modifier.expression.expression.text)
  );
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

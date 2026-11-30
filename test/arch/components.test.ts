import { expect, test } from "bun:test";
import { KerpetenApp } from "../../src/app/KerpetenApp.ts";
import { COMPONENT_DECORATORS, markedClasses, sources } from "./arch-utils.ts";

test("the container's component list holds every class of the program marked as a component, run components included", () => {
  const marked = sources().flatMap(([, source]) => markedClasses(source, COMPONENT_DECORATORS));

  expect(KerpetenApp.COMPONENTS.map((component) => component.name)).toEqual(expect.arrayContaining([...marked]));
});

test("no file under src/ builds a container component with new, apart from a class building its own copies", () => {
  const names = KerpetenApp.COMPONENTS.map((component) => component.name);

  const building = sources().flatMap(([path, source]) =>
    names
      .filter((name) => !path.endsWith(`/${name}.ts`) && new RegExp(`\\bnew ${name}\\(`).test(source))
      .map((name) => `${path}: new ${name}(`),
  );

  expect(building).toEqual([]);
});

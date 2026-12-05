import { Patch } from "../../capability/git/Patch.ts";

export function patchChangesFile(patch: string, file: string): boolean {
  return new Patch(patch).sections().some((section) => section.path === file);
}

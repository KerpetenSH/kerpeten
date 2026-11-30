import { isAbsolute } from "node:path";

/** Whether a path relative to the repository root has a `.git` part, in any case. */
export function touchesGit(relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some((part) => part.toLowerCase() === ".git");
}

/** Whether `input` is an absolute path, a Windows drive path or starts with a backslash. */
export function absolutePath(input: string): boolean {
  return isAbsolute(input) || /^[A-Za-z]:/.test(input) || input.startsWith("\\");
}

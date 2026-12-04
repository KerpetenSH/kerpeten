import { isAbsolute } from "node:path";

export function touchesGit(relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some((part) => part.toLowerCase() === ".git");
}

export function absolutePath(input: string): boolean {
  return isAbsolute(input) || /^[A-Za-z]:/.test(input) || input.startsWith("\\");
}

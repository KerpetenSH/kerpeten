import { platformSchema } from "./schemas/platform-schema.ts";
import type { ConfiguredPlatform } from "./types/config.ts";

/**
 * The `platform` key of `data`, the parsed content of a `.kerpeten.yml` that was refused, when that key alone names a
 * platform; `undefined` when the file has no such key or another value there.
 */
export function configuredPlatform(data: object): ConfiguredPlatform | undefined {
  const platform = platformSchema.safeParse("platform" in data ? data.platform : undefined);

  return platform.success ? platform.data : undefined;
}

/** Whether `text` holds no control character, no character below a space. */
export function noControlCharacters(text: string): boolean {
  return ![...text].some((character) => character < " ");
}

/**
 * Why `text` is refused as a folder of `skills.paths`, or `undefined` when it names one directory inside the
 * repository. The text is checked as it is written and in its NFKC form, so a full-width `．．`, `／` or `＼` that a
 * tool may fold into `..`, `/` or `\` is refused as well.
 */
export function skillFolderFault(text: string): string | undefined {
  return writtenFolderFault(text) ?? writtenFolderFault(text.normalize("NFKC"));
}

/** Why `text`, taken as it is written, is refused as a folder of `skills.paths`, or `undefined`. */
function writtenFolderFault(text: string): string | undefined {
  if (/\p{Cc}/u.test(text)) return "must not contain control characters";

  if (/[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(text)) {
    return "must not contain invisible characters, line or paragraph separators or lone surrogates";
  }

  if (text.includes("\\")) return "must not contain a backslash";

  if (text.startsWith("~")) return "must not start with ~: it is a directory from the repository root";

  if (/^[A-Za-z]:/u.test(text)) return "must not start with a drive letter: it is a directory from the repository root";

  const parts = text.split("/");

  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    return "must be a directory from the repository root, without a leading or trailing /, an empty part or a . or .. part";
  }

  if (parts.some((part) => /^\s|[\s.]$/u.test(part))) {
    return "must not have a part that starts with a space or ends with a space or a dot";
  }

  if (parts.some((part) => part.toLowerCase() === ".git")) return "must not have a .git part";

  return undefined;
}

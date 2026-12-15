import { Service } from "@asenajs/ioc";
import type { ReviewerFinding } from "../../harnesses/review/types/review.ts";

/**
 * SHA-256 hex of the JSON of [path, category, lines]; each line trimmed, inner whitespace runs one space. Changing
 * this breaks the marks in old comments and the stored memory.
 */
@Service("kerpeten:finding-fingerprint")
export class FindingFingerprint {
  public of(path: string, category: ReviewerFinding["category"], lines: readonly string[]): string {
    const text = JSON.stringify([path, category, lines.map((line) => line.replace(/\s+/g, " ").trim())]);

    return new Bun.CryptoHasher("sha256").update(text).digest("hex");
  }
}

/**
 * The entries `glab api --paginate --output ndjson` printed; `whole` is false when the text was cut or a line is no
 * JSON.
 */
export class JsonLines {
  public readonly items: readonly unknown[];
  public readonly whole: boolean;

  public constructor(text: string) {
    const lines = text.split("\n");
    const tail = lines.pop() ?? "";
    const items: unknown[] = [];
    let whole = tail === "";

    for (const line of lines) {
      try {
        items.push(JSON.parse(line));
      } catch {
        whole = false;
      }
    }

    this.items = items;
    this.whole = whole;
  }
}

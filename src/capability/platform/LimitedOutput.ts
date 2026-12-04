/** What a program printed, kept up to a byte limit; `take` says whether the program may go on. */
export class LimitedOutput {
  private readonly limit: number;

  private readonly chunks: Uint8Array[] = [];

  private size = 0;

  private exceeded = false;

  public constructor(limit: number) {
    this.limit = limit;
  }

  public get over(): boolean {
    return this.exceeded;
  }

  public get bytes(): Buffer {
    return Buffer.concat(this.chunks);
  }

  public take(chunk: Uint8Array): boolean {
    const room = this.limit - this.size;

    if (chunk.length > room) {
      this.chunks.push(chunk.subarray(0, room));
      this.size = this.limit;
      this.exceeded = true;

      return false;
    }

    this.chunks.push(chunk);
    this.size += chunk.length;

    return true;
  }
}

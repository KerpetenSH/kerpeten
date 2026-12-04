export class PlatformChoiceError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "PlatformChoiceError";
  }
}

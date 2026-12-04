import type { IocLogger } from "@asenajs/ioc";

export class WiringLogger implements IocLogger {
  public info(): void {}

  public debug(): void {}

  public error(): void {}

  public warn(message: string): void {
    throw new Error(`the container warned: ${message}`);
  }
}

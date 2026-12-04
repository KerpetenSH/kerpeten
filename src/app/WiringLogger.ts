import type { IocLogger } from "@asenajs/ioc";

/**
 * The container's logger. A warning is a wiring mistake and stops the start; an error is not written, because the
 * failure of `start()` reports it.
 */
export class WiringLogger implements IocLogger {
  public info(): void {}

  public debug(): void {}

  public error(): void {}

  public warn(message: string): void {
    throw new Error(`the container warned: ${message}`);
  }
}

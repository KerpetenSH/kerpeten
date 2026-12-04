import { terminalLine } from "../../text/text-utils.ts";
import { PlatformError } from "./PlatformError.ts";

/**
 * The host and the project path a git remote URL names. The URL is outside data, so anything but a plain host name and
 * path throws a `PlatformError`, which never shows a password.
 */
export class RemoteProject {
  private static readonly NEEDS =
    "a review of a pull request or merge request reads it from the project of the origin remote, so the remote must be the address of a project on GitHub or GitLab";

  private static readonly HELPER = /^([A-Za-z][A-Za-z0-9+.-]*)::(.*)$/s;

  private static readonly SCP_LIKE = /^(?:[^@/\s]+@)?([^:/\s]+):(.*)$/s;

  private static readonly HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

  private static readonly NAME = /^[A-Za-z0-9._-]+$/;

  private static readonly AFTER_PATH = /[?#]/;

  private static readonly SPACE = 0x20;

  private static readonly DELETE = 0x7f;

  private static readonly AUTHORITY = "://";

  private static readonly SHOWN_CHARS = 200;

  public readonly host: string;
  public readonly path: string;

  public constructor(url: string) {
    const [host, path] = this.read(url);

    this.host = host;
    this.path = path;
  }

  private read(url: string): readonly [string, string] {
    const helper = RemoteProject.HELPER.exec(url);
    const address = helper === null ? url : (helper[2] ?? "");

    if (helper !== null && !address.includes(RemoteProject.AUTHORITY)) {
      throw this.refused(
        `the origin remote uses git's remote helper ${helper[1] ?? ""}, whose address is no URL with a host`,
      );
    }

    if (this.hasBlank(address)) {
      throw this.refused("the URL of the origin remote has a space or a control character in it");
    }

    if (address.includes(RemoteProject.AUTHORITY)) return this.fromUrl(address);

    const scp = RemoteProject.SCP_LIKE.exec(address);

    if (scp === null) throw this.refused("the origin remote is a path on this machine");

    const [, host = "", path = ""] = scp;

    if (RemoteProject.AFTER_PATH.test(path)) throw this.withQuery();

    return this.checked(host, path);
  }

  private hasBlank(text: string): boolean {
    for (let at = 0; at < text.length; at++) {
      const code = text.charCodeAt(at);

      if (code <= RemoteProject.SPACE || code === RemoteProject.DELETE) return true;
    }

    return false;
  }

  private fromUrl(text: string): readonly [string, string] {
    let url: URL;

    try {
      url = new URL(text);
    } catch {
      throw this.refused("the URL of the origin remote cannot be read");
    }

    if (url.hostname === "") throw this.refused("the origin remote is a path on this machine");
    if (url.search !== "" || url.hash !== "") throw this.withQuery();

    const path = text.indexOf("/", text.indexOf(RemoteProject.AUTHORITY) + RemoteProject.AUTHORITY.length);

    return this.checked(url.hostname, path < 0 ? "" : text.slice(path));
  }

  private checked(rawHost: string, rawPath: string): readonly [string, string] {
    const host = rawHost.toLowerCase();

    const path = rawPath
      .replace(/^\/+/, "")
      .replace(/\/+$/, "")
      .replace(/\.git$/, "");

    if (!RemoteProject.HOST.test(host)) {
      throw this.refused(
        `the origin remote is on ${this.shown(host)}, which is no host name of letters, digits, \`.\` and \`-\``,
      );
    }

    const names = path.split("/");

    if (names.some((name) => !RemoteProject.NAME.test(name) || name === "." || name === "..")) {
      throw this.refused(
        `the origin remote names ${host}/${this.shown(path)}, which cannot be the path of a project: a path is names of letters, digits, \`.\`, \`_\` and \`-\` joined by \`/\``,
      );
    }

    return [host, path];
  }

  private withQuery(): PlatformError {
    return this.refused(
      "the URL of the origin remote has a query or a fragment, which the address of a project does not have",
    );
  }

  private refused(reason: string): PlatformError {
    return new PlatformError("no_repository", `${reason}: ${RemoteProject.NEEDS}`);
  }

  private shown(text: string): string {
    return JSON.stringify(terminalLine(text).slice(0, RemoteProject.SHOWN_CHARS));
  }

  /** The project as a message shows it: `<host>/<path>`. */
  public get name(): string {
    return `${this.host}/${this.path}`;
  }

  public get names(): readonly string[] {
    return this.path.split("/");
  }

  /** The path as one segment of a URL path, as GitLab's API takes a project. */
  public get segment(): string {
    return encodeURIComponent(this.path);
  }

  /** Whether `path` is the path of this project, ignoring case as the platforms do. */
  public is(path: string): boolean {
    return path.toLowerCase() === this.path.toLowerCase();
  }
}

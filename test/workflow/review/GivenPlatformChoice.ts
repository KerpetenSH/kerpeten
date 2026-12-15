import { PlatformChoice } from "../../../src/capability/platform/PlatformChoice.ts";
import type {
  MergeRequest,
  Platform,
  PlatformComment,
  PlatformComments,
  PlatformKind,
  PlatformThumbsDowns,
  PlatformWriter,
} from "../../../src/capability/platform/types/platform.ts";

export class GivenPlatformChoice extends PlatformChoice implements Platform {
  public reads = 0;

  public accountReads = 0;

  private readonly given: PlatformWriter | undefined;
  private readonly current: MergeRequest | Error | undefined;
  private readonly login: string | Error | undefined;

  public constructor(given?: PlatformWriter, current?: MergeRequest | Error, login?: string | Error) {
    super();
    this.given = given;
    this.current = current;
    this.login = login;
  }

  public override async account(): Promise<string> {
    this.accountReads++;

    if (this.login === undefined) throw new Error("no account was given");

    if (this.login instanceof Error) throw this.login;

    return this.login;
  }

  public override async kind(): Promise<PlatformKind> {
    return this.given === undefined ? "gitlab" : "github";
  }

  public override async writer(): Promise<PlatformWriter> {
    if (this.given === undefined) throw new Error("no writer was given");

    return this.given;
  }

  public override async platform(): Promise<Platform> {
    return this;
  }

  public async mergeRequest(number: number): Promise<MergeRequest> {
    this.reads++;

    if (this.current === undefined) throw new Error(`no merge request ${number} was given`);

    if (this.current instanceof Error) throw this.current;

    return this.current;
  }

  public async comments(number: number): Promise<PlatformComments> {
    throw new Error(`the comments of merge request ${number} are not read here`);
  }

  public async thumbsDowns(number: number, comments: readonly PlatformComment[]): Promise<PlatformThumbsDowns> {
    throw new Error(`the thumbs-downs of ${comments.length} comments of merge request ${number} are not read here`);
  }
}

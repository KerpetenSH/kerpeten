import { Scope, Service } from "@asenajs/ioc";
import {
  type ListedSkill,
  type SkillEntry,
  type SkillFile,
  SkillLibrary,
  type SkillListing,
  type SkillSource,
  type SkippedSkill,
  skillDigest,
  skillFrontmatter,
  Use,
} from "@kerpetensh/harness-kit";
import { Git } from "../git/Git.ts";
import type { TreeFile } from "../git/types/git.ts";
import type { RepoListedSkill, RepoSkillPlace, RepoSkillRead } from "./types/skills.ts";

/** Read from the commit of the branch the change goes into, never from HEAD or the working copy. */
@Service({ name: "kerpeten:repo-skill-source", scope: Scope.PROTOTYPE })
export class RepoSkillSource implements SkillSource {
  public static readonly ORIGIN = "repo";

  public readonly origin = RepoSkillSource.ORIGIN;

  @Use(Git)
  private readonly git!: Git;

  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  private listed: RepoListedSkill[] = [];

  private place: RepoSkillPlace | undefined;

  /** A skill whose name is in `taken` is left out: the one of the organization holds. */
  public at(commit: string, folders: readonly string[], taken: ReadonlySet<string> = new Set()): void {
    this.place = { commit, folders: [...folders], taken };
  }

  public async list(): Promise<SkillListing> {
    const { commit, folders, taken } = this.expectPlace();
    const listed: RepoListedSkill[] = [];
    const skipped: SkippedSkill[] = [];

    for (const folder of folders) {
      for (const [name, entries] of this.skillFolders(folder, await this.git.treeFiles(commit, folder))) {
        const root = `${folder}/${name}`;
        const manifest = entries.find((entry) => entry.path === `${root}/${SkillLibrary.MANIFEST}`);

        if (manifest === undefined) continue;

        if (taken.has(name)) {
          skipped.push({ origin: this.origin, path: name, reason: "the organization has a skill of this name" });

          continue;
        }

        const read = await this.skill(commit, root, name, manifest, entries);

        if (read.ok) listed.push({ root, skill: read.skill });
        else skipped.push({ origin: this.origin, path: name, reason: read.reason });
      }
    }

    this.listed = listed;

    return { skills: listed.map((entry) => entry.skill), skipped };
  }

  public async read(skill: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    const { commit } = this.expectPlace();
    const root = this.listed.find((entry) => this.same(entry.skill, skill))?.root;

    if (root === undefined) throw new Error(`the repository lists no skill ${skill.path} with these files`);

    const path = `${root}/${file.path}`;
    const max = SkillLibrary.LIMITS.maxSkillBytes;
    const blob = await this.git.readBlob(commit, path, max);

    if (blob.kind === "missing") throw new Error(`${path} is not a file at the commit ${commit}`);
    if (blob.kind === "too_large") throw new Error(`${path} is larger than ${max} bytes`);

    return blob.bytes;
  }

  private expectPlace(): RepoSkillPlace {
    if (this.place === undefined) {
      throw new Error("the skills of the repository are read before the run set their commit and folders");
    }

    return this.place;
  }

  private skillFolders(folder: string, entries: readonly TreeFile[]): Map<string, TreeFile[]> {
    const prefix = `${folder}/`;
    const folders = new Map<string, TreeFile[]>();

    for (const entry of entries) {
      if (!entry.path.startsWith(prefix)) throw new Error(`git listed ${entry.path}, which is not below ${folder}`);

      const slash = entry.path.indexOf("/", prefix.length);

      if (slash < 0) continue;

      const name = entry.path.slice(prefix.length, slash);
      const held = folders.get(name);

      if (held === undefined) folders.set(name, [entry]);
      else held.push(entry);
    }

    return folders;
  }

  private async skill(
    commit: string,
    root: string,
    name: string,
    manifest: TreeFile,
    entries: readonly TreeFile[],
  ): Promise<RepoSkillRead> {
    const { path } = manifest;

    if (manifest.kind !== "file") return { ok: false, reason: `${path} is not a regular file` };

    const max = SkillLibrary.LIMITS.maxSkillBytes;
    const blob = await this.git.readBlob(commit, path, max);

    if (blob.kind === "missing") return { ok: false, reason: `${path} is not a file at the commit ${commit}` };
    if (blob.kind === "too_large") return { ok: false, reason: `${path} is larger than ${max} bytes` };

    let text: string;

    try {
      text = this.decoder.decode(blob.bytes);
    } catch {
      return { ok: false, reason: `${path} is not UTF-8 text` };
    }

    const frontmatter = skillFrontmatter(text);

    if (!frontmatter.ok) return { ok: false, reason: `${path}: ${frontmatter.reason}` };

    if (frontmatter.name !== name) {
      return {
        ok: false,
        reason: `${path}: the name ${JSON.stringify(frontmatter.name)} is not the name of its folder, ${JSON.stringify(name)}`,
      };
    }

    const digest = skillDigest(blob.bytes);

    const files: SkillFile[] = entries
      .filter((entry) => entry.kind === "file")
      .map((entry) => ({
        path: entry.path.slice(root.length + 1),
        size: entry.size,
        ...(entry === manifest ? { digest } : {}),
      }));

    return { ok: true, skill: { path: name, name: frontmatter.name, description: frontmatter.description, files } };
  }

  private same(listed: ListedSkill, taken: SkillEntry): boolean {
    if (listed.path !== taken.path || listed.files.length !== taken.files.length) return false;

    return listed.files.every((file, index) => {
      const other = taken.files[index];

      return file.path === other?.path && file.size === other.size && file.digest === other.digest;
    });
  }
}

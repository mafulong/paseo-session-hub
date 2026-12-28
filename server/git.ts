import { execFile } from "node:child_process";
import fsp from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { FilesService, ProjectListLike, ProjectRoot } from "./files";

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 8000;
const GIT_MAX_BUFFER = 2 * 1024 * 1024;
const DIFF_MAX_CHARS = 200000;
const UNTRACKED_MAX_BYTES = 1024 * 1024;
const MAX_STATUS_ENTRIES = 300;
const MAX_COMMIT_FILES = 500;
const DEFAULT_COMMITS = 30;
const MAX_COMMITS = 50;
const FILE_PREVIEW_MAX_BYTES = 65536;
const FILE_REF_MAX_BLOB_BYTES = 1024 * 1024;
const MAX_CONCURRENT_GIT = 4;

let activeGitCommands = 0;
const gitWaiters: Array<() => void> = [];

async function acquireGitSlot(): Promise<void> {
  if (activeGitCommands < MAX_CONCURRENT_GIT) {
    activeGitCommands++;
    return;
  }
  await new Promise<void>((resolve) => gitWaiters.push(resolve));
}

function releaseGitSlot(): void {
  const next = gitWaiters.shift();
  if (next) next();
  else activeGitCommands--;
}

export interface GitProject {
  key: string;
  name: string;
  root: string;
}

export interface GitChange {
  path: string;
  origPath: string | null;
  code: string;
}

export interface GitStatusResult {
  branch: string;
  detached: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  noCommits: boolean;
  staged: GitChange[];
  unstaged: GitChange[];
  untracked: GitChange[];
  truncated: boolean;
}

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  authoredAt: string;
  parents: string[];
}

export interface GitCommitDetail extends GitCommitSummary {
  body: string;
  files: GitChange[];
  filesTruncated: boolean;
}

export interface GitDiffResult {
  diff: string;
  truncated: boolean;
}

interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

interface RunOptions {
  allowExitCodes?: number[];
  maxBuffer?: number;
}

async function runGit(root: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  const fullArgs = ["--no-pager", "-c", "core.quotepath=false", "-c", "color.ui=false", "--literal-pathspecs", ...args];
  await acquireGitSlot();
  try {
    try {
      const { stdout, stderr } = await execFileAsync("git", fullArgs, {
        cwd: root,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: options.maxBuffer ?? GIT_MAX_BUFFER,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: "0",
          GIT_PAGER: "cat",
          GIT_TERMINAL_PROMPT: "0",
        },
      });
      return { stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), code: 0 };
    } catch (error) {
      const err = error as {
        code?: number | string;
        stdout?: string | Buffer;
        stderr?: string | Buffer;
        killed?: boolean;
        signal?: string | null;
        message?: string;
      };
      if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        throw new Error("Git 输出过大，已停止读取");
      }
      const code = typeof err.code === "number" ? err.code : 1;
      if (options.allowExitCodes?.includes(code)) {
        return { stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? ""), code };
      }
      if (err.killed || err.signal) throw new Error("Git 命令超时");
      const raw = String(err.stderr ?? "") || String(err.stdout ?? "") || err.message || "Git 命令失败";
      const line = raw.trim().split(/\r?\n/).find((item) => item.trim().length > 0) ?? "Git 命令失败";
      throw new Error(line.replace(/^fatal:\s*/i, ""));
    }
  } finally {
    releaseGitSlot();
  }
}

function cutDiff(text: string): GitDiffResult {
  if (text.length <= DIFF_MAX_CHARS) return { diff: text, truncated: false };
  let cut = DIFF_MAX_CHARS;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut--;
  return { diff: text.slice(0, cut), truncated: true };
}

interface RepoScope {
  repoRoot: string;
  projectRoot: string;
  /** Project path relative to repoRoot ("" when the project is the repo root). */
  prefix: string;
}

const scopeCache = new Map<string, { at: number; scope: RepoScope }>();

function isInsideDir(dir: string, candidate: string): boolean {
  return candidate === dir || candidate.startsWith(dir + path.sep);
}

function inPrefix(prefix: string, filePath: string): boolean {
  if (!prefix) return true;
  return filePath === prefix || filePath.startsWith(prefix + "/");
}

async function resolveScope(projectRoot: string): Promise<RepoScope> {
  const resolved = path.resolve(projectRoot);
  const cached = scopeCache.get(resolved);
  if (cached && Date.now() - cached.at < 15000) return cached.scope;
  let top = "";
  try {
    const res = await runGit(resolved, ["rev-parse", "--show-toplevel"]);
    top = res.stdout.trim().split(/\r?\n/)[0] ?? "";
  } catch {
    top = "";
  }
  if (!top) throw new Error("该目录不是 Git 仓库");
  const repoRoot = path.resolve(top);
  const projectReal = await fsp.realpath(resolved).catch(() => resolved);
  const rel = path.relative(repoRoot, projectReal).split(path.sep).join("/");
  const prefix = rel === "" || rel === "." ? "" : rel;
  const scope: RepoScope = { repoRoot, projectRoot: projectReal, prefix };
  if (scopeCache.size >= 20) scopeCache.clear();
  scopeCache.set(resolved, { at: Date.now(), scope });
  return scope;
}

function normalizeScopedPath(scope: RepoScope, relPath: string): string {
  if (!relPath || relPath.includes("\0")) throw new Error("路径无效");
  if (path.isAbsolute(relPath)) throw new Error("路径必须在项目目录内");
  const target = path.resolve(scope.repoRoot, relPath);
  if (!isInsideDir(scope.projectRoot, target)) throw new Error("路径必须在项目目录内");
  return path.relative(scope.repoRoot, target).split(path.sep).join("/");
}

export function validateHash(hash: string): string {
  const value = hash.trim();
  if (!/^[0-9a-fA-F]{4,64}$/.test(value)) throw new Error("无效的 commit hash");
  return value;
}

export function validateRefName(ref: string): string {
  const value = ref.trim();
  if (!value || value.length > 200) throw new Error("无效的分支名");
  if (value.startsWith("-") || /\s/.test(value) || value.includes("\0")) throw new Error("无效的分支名");
  if (value.includes("..") || value.startsWith("/") || value.endsWith("/") || value.includes("//") || value === "@") {
    throw new Error("无效的分支名");
  }
  if (!/^[A-Za-z0-9._\/@{}~^:+-]+$/.test(value)) throw new Error("无效的分支名");
  return value;
}

function truncateList<T>(target: T[], item: T, cap: number, truncated: { value: boolean }): void {
  if (target.length >= cap) {
    truncated.value = true;
    return;
  }
  target.push(item);
}

export async function getGitStatus(projectRoot: string): Promise<GitStatusResult> {
  const scope = await resolveScope(projectRoot);
  const res = await runGit(scope.repoRoot, ["status", "--porcelain=v1", "-z", "--branch", "-unormal"]);
  const tokens = res.stdout.split("\0");
  const staged: GitChange[] = [];
  const unstaged: GitChange[] = [];
  const untracked: GitChange[] = [];
  const truncated = { value: false };
  let branch = "HEAD";
  let detached = false;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  let noCommits = false;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (!token) continue;
    if (token.startsWith("## ")) {
      const header = token.slice(3);
      if (header.startsWith("HEAD (no branch)")) {
        detached = true;
        branch = "HEAD";
        continue;
      }
      if (header.startsWith("No commits yet on ")) {
        noCommits = true;
        branch = header.slice("No commits yet on ".length);
        continue;
      }
      if (header.startsWith("Initial commit on ")) {
        noCommits = true;
        branch = header.slice("Initial commit on ".length);
        continue;
      }
      let base = header;
      const bracket = / \[([^\]]+)\]$/.exec(header);
      if (bracket) {
        const detail = bracket[1]!;
        const aheadMatch = /ahead (\d+)/.exec(detail);
        if (aheadMatch) ahead = Number(aheadMatch[1]);
        const behindMatch = /behind (\d+)/.exec(detail);
        if (behindMatch) behind = Number(behindMatch[1]);
        base = header.slice(0, bracket.index);
      }
      const dot = base.indexOf("...");
      if (dot >= 0) {
        branch = base.slice(0, dot) || "HEAD";
        upstream = base.slice(dot + 3) || null;
      } else {
        branch = base || "HEAD";
      }
      continue;
    }
    if (token.startsWith("?? ")) {
      const untrackedPath = token.slice(3);
      if (inPrefix(scope.prefix, untrackedPath)) {
        truncateList(untracked, { path: untrackedPath, origPath: null, code: "?" }, MAX_STATUS_ENTRIES, truncated);
      }
      continue;
    }
    if (token.length < 4) continue;
    const x = token[0]!;
    const y = token[1]!;
    const filePath = token.slice(3);
    let origPath: string | null = null;
    if (x === "R" || x === "C" || y === "R" || y === "C") {
      origPath = tokens[i + 1] ?? null;
      i++;
    }
    if (!inPrefix(scope.prefix, filePath)) continue;
    if (x !== " " && x !== "?") {
      truncateList(staged, { path: filePath, origPath: x === "R" || x === "C" ? origPath : null, code: x }, MAX_STATUS_ENTRIES, truncated);
    }
    if (y !== " " && y !== "?") {
      truncateList(unstaged, { path: filePath, origPath: y === "R" || y === "C" ? origPath : null, code: y }, MAX_STATUS_ENTRIES, truncated);
    }
  }

  return { branch, detached, upstream, ahead, behind, noCommits, staged, unstaged, untracked, truncated: truncated.value };
}

export async function getDiff(
  projectRoot: string,
  input: { path?: string; staged?: boolean; untracked?: boolean },
): Promise<GitDiffResult> {
  const scope = await resolveScope(projectRoot);
  const relPath = input.path ? normalizeScopedPath(scope, input.path) : null;
  if (input.untracked) {
    if (!relPath) throw new Error("请选择一个未跟踪文件");
    if ((input.path ?? "").endsWith("/")) throw new Error("未跟踪目录暂不显示 diff，可在文件浏览器中查看内容");
    const abs = path.resolve(scope.repoRoot, relPath);
    const stat = await fsp.stat(abs).catch(() => null);
    if (!stat) throw new Error("文件不存在");
    if (!stat.isFile()) throw new Error("仅支持查看文件 diff");
    if (stat.size > UNTRACKED_MAX_BYTES) throw new Error("文件大于 1 MB，暂不显示 diff");
    const res = await runGit(scope.repoRoot, ["diff", "--no-color", "--no-ext-diff", "--no-index", "--", "/dev/null", relPath], {
      allowExitCodes: [1],
    });
    return cutDiff(res.stdout);
  }
  const args = ["diff", "--no-color", "--no-ext-diff", "--unified=3"];
  if (input.staged) args.push("--cached");
  if (relPath) args.push("--", relPath);
  else if (scope.prefix) args.push("--", scope.prefix);
  const res = await runGit(scope.repoRoot, args);
  return cutDiff(res.stdout);
}

function parseNameStatusZ(stdout: string): { files: GitChange[]; truncated: boolean } {
  const tokens = stdout.split("\0");
  const files: GitChange[] = [];
  let truncated = false;
  for (let i = 0; i < tokens.length; i++) {
    const status = tokens[i]!;
    if (!status) continue;
    const kind = status[0]!;
    let origPath: string | null = null;
    let filePath = tokens[i + 1] ?? "";
    if (kind === "R" || kind === "C") {
      origPath = filePath;
      filePath = tokens[i + 2] ?? "";
      i += 2;
    } else {
      i += 1;
    }
    if (!filePath) continue;
    if (files.length >= MAX_COMMIT_FILES) {
      truncated = true;
      break;
    }
    files.push({ path: filePath, origPath, code: kind });
  }
  return { files, truncated };
}

function parseCommitFields(raw: string): GitCommitSummary | null {
  const parts = raw.split("\x1f");
  if (parts.length < 6) return null;
  const [hash, shortHash, subject, author, authoredAt, parentsRaw] = parts;
  if (!hash) return null;
  return {
    hash,
    shortHash: shortHash || hash.slice(0, 7),
    subject: subject || "",
    author: author || "",
    authoredAt: authoredAt || "",
    parents: (parentsRaw || "").split(" ").filter(Boolean),
  };
}

export async function listCommits(projectRoot: string, limitInput?: number): Promise<GitCommitSummary[]> {
  const scope = await resolveScope(projectRoot);
  const limit = Math.min(MAX_COMMITS, Math.max(1, Math.trunc(limitInput ?? DEFAULT_COMMITS) || DEFAULT_COMMITS));
  try {
    const args = ["log", "-n" + limit, "--date=iso-strict", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI%x1f%P%x1e"];
    if (scope.prefix) args.push("--", scope.prefix);
    const res = await runGit(scope.repoRoot, args);
    const commits: GitCommitSummary[] = [];
    for (const record of res.stdout.split("\x1e")) {
      const cleaned = record.replace(/^\r?\n/, "").trim();
      if (!cleaned) continue;
      const parsed = parseCommitFields(cleaned);
      if (parsed) commits.push(parsed);
    }
    return commits;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/does not have any commits yet|bad default revision|unknown revision|ambiguous argument 'HEAD'/i.test(message)) return [];
    throw error;
  }
}

export async function getCommit(projectRoot: string, hashInput: string): Promise<GitCommitDetail> {
  const scope = await resolveScope(projectRoot);
  const hash = validateHash(hashInput);
  const metaRes = await runGit(scope.repoRoot, ["show", "-s", "--date=iso-strict", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI%x1f%P%x1f%b", hash]);
  const parts = metaRes.stdout.split("\x1f");
  const meta = parseCommitFields(parts.slice(0, 6).join("\x1f"));
  if (!meta) throw new Error("无法读取提交信息");
  const body = parts.slice(6).join("\x1f").trim();
  const filesArgs = ["diff-tree", "--no-commit-id", "--name-status", "-r", "-M", "--root", "-z", hash];
  if (scope.prefix) filesArgs.push("--", scope.prefix);
  const filesRes = await runGit(scope.repoRoot, filesArgs);
  const { files, truncated } = parseNameStatusZ(filesRes.stdout);
  return { ...meta, body, files, filesTruncated: truncated };
}

export async function getCommitDiff(projectRoot: string, hashInput: string, pathInput?: string): Promise<GitDiffResult> {
  const scope = await resolveScope(projectRoot);
  const hash = validateHash(hashInput);
  const relPath = pathInput ? normalizeScopedPath(scope, pathInput) : null;
  const args = ["show", "--format=", "--no-color", "--no-ext-diff", "-M", hash];
  if (relPath) args.push("--", relPath);
  else if (scope.prefix) args.push("--", scope.prefix);
  const res = await runGit(scope.repoRoot, args);
  return cutDiff(res.stdout);
}

export interface GitBranchesResult {
  current: string;
  detached: boolean;
  branches: string[];
}

export async function listBranches(projectRoot: string): Promise<GitBranchesResult> {
  const scope = await resolveScope(projectRoot);
  let current = "HEAD";
  let detached = false;
  try {
    const res = await runGit(scope.repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
    const name = res.stdout.trim();
    if (name) {
      current = name;
      detached = name === "HEAD";
    }
  } catch {
    // Empty repository (no HEAD yet): keep default branch name.
  }
  const res = await runGit(scope.repoRoot, ["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"], {
    maxBuffer: 512 * 1024,
  });
  const branches: string[] = [];
  const seen = new Set<string>();
  for (const line of res.stdout.split(/\r?\n/)) {
    const name = line.trim();
    if (!name || name.endsWith("/HEAD")) continue;
    if (seen.has(name)) continue;
    if (branches.length >= 100) break;
    seen.add(name);
    branches.push(name);
  }
  branches.sort((a, b) => a.localeCompare(b));
  return { current, detached, branches };
}

async function resolveBranchBase(
  scope: RepoScope,
  baseInput: string,
): Promise<{ base: string; baseCommit: string; mergeBase: string }> {
  const base = validateRefName(baseInput);
  let baseCommit = "";
  try {
    const res = await runGit(scope.repoRoot, ["rev-parse", "--verify", "--quiet", base + "^{commit}"]);
    baseCommit = res.stdout.trim().split(/\r?\n/)[0] ?? "";
  } catch {
    baseCommit = "";
  }
  if (!baseCommit) throw new Error("基线分支不存在：" + base);
  let mergeBase = "";
  try {
    const res = await runGit(scope.repoRoot, ["merge-base", baseCommit, "HEAD"]);
    mergeBase = res.stdout.trim().split(/\r?\n/)[0] ?? "";
  } catch {
    mergeBase = "";
  }
  return { base, baseCommit, mergeBase: mergeBase || baseCommit };
}

export async function getBranchChanges(
  projectRoot: string,
  baseInput: string,
): Promise<{ base: string; mergeBase: string; files: GitChange[]; filesTruncated: boolean }> {
  const scope = await resolveScope(projectRoot);
  const { base, baseCommit, mergeBase } = await resolveBranchBase(scope, baseInput);
  const args = ["diff", "--name-status", "-M", "-z", baseCommit, "HEAD"];
  if (scope.prefix) args.push("--", scope.prefix);
  const res = await runGit(scope.repoRoot, args);
  const { files, truncated } = parseNameStatusZ(res.stdout);
  return { base, mergeBase, files, filesTruncated: truncated };
}

export async function getBranchDiff(
  projectRoot: string,
  baseInput: string,
  pathInput?: string,
): Promise<{ base: string; mergeBase: string; diff: string; truncated: boolean }> {
  const scope = await resolveScope(projectRoot);
  const { base, baseCommit, mergeBase } = await resolveBranchBase(scope, baseInput);
  const relPath = pathInput ? normalizeScopedPath(scope, pathInput) : null;
  const args = ["diff", "--no-color", "--no-ext-diff", "-M", "--unified=3", baseCommit, "HEAD"];
  if (relPath) args.push("--", relPath);
  else if (scope.prefix) args.push("--", scope.prefix);
  const res = await runGit(scope.repoRoot, args);
  const cut = cutDiff(res.stdout);
  return { base, mergeBase, diff: cut.diff, truncated: cut.truncated };
}

export interface GitFileResult {
  path: string;
  ref: string | null;
  name: string;
  size: number;
  truncated: boolean;
  binary: boolean;
  content: string;
}

export async function getGitFile(projectRoot: string, pathInput: string, refInput?: string): Promise<GitFileResult> {
  const scope = await resolveScope(projectRoot);
  const relPath = normalizeScopedPath(scope, pathInput);
  if (!relPath) throw new Error("请选择一个文件");
  const name = path.posix.basename(relPath);
  if (refInput) {
    const ref = refInput === "HEAD" ? "HEAD" : validateHash(refInput);
    const spec = ref + ":" + relPath;
    let size = 0;
    try {
      const sizeRes = await runGit(scope.repoRoot, ["cat-file", "-s", spec]);
      size = Number(sizeRes.stdout.trim());
      if (!Number.isFinite(size) || size < 0) throw new Error("bad size");
    } catch {
      throw new Error("该版本中不存在该文件（可能已被删除）");
    }
    if (size > FILE_REF_MAX_BLOB_BYTES) throw new Error("文件大于 1 MB，暂不查看完整内容");
    const res = await runGit(scope.repoRoot, ["show", spec], { maxBuffer: FILE_REF_MAX_BLOB_BYTES + 4096 });
    const binary = res.stdout.slice(0, Math.min(8000, res.stdout.length)).includes("\0");
    const truncated = size > FILE_PREVIEW_MAX_BYTES;
    return {
      path: relPath,
      ref,
      name,
      size,
      truncated,
      binary,
      content: binary ? "" : truncated ? res.stdout.slice(0, FILE_PREVIEW_MAX_BYTES) : res.stdout,
    };
  }
  const abs = path.resolve(scope.repoRoot, relPath);
  const stat = await fsp.stat(abs).catch(() => null);
  if (!stat) throw new Error("文件不存在（可能已被删除）");
  if (!stat.isFile()) throw new Error("仅支持查看文件");
  const limit = Math.min(stat.size, FILE_PREVIEW_MAX_BYTES);
  const handle = await fsp.open(abs, "r");
  try {
    const buffer = Buffer.alloc(limit);
    const { bytesRead } = await handle.read(buffer, 0, limit, 0);
    const slice = buffer.subarray(0, bytesRead);
    const binary = slice.subarray(0, Math.min(8000, slice.length)).includes(0);
    return {
      path: relPath,
      ref: null,
      name,
      size: stat.size,
      truncated: stat.size > FILE_PREVIEW_MAX_BYTES,
      binary,
      content: binary ? "" : slice.toString("utf8"),
    };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function isGitRepository(root: string): Promise<boolean> {
  const stat = await fsp.stat(path.join(root, ".git")).catch(() => null);
  return !!stat;
}

export class GitService {
  constructor(private readonly files: FilesService) {}

  async listProjects(paseo: ProjectListLike): Promise<GitProject[]> {
    const all = await this.files.listProjects(paseo);
    const projects: GitProject[] = [];
    for (const project of all) {
      if (project.kind !== "git" && !(await isGitRepository(project.root))) continue;
      projects.push({ key: project.key, name: project.name, root: project.root });
    }
    return projects;
  }

  async status(paseo: ProjectListLike, projectKey: string): Promise<GitStatusResult & { projectKey: string }> {
    const project: ProjectRoot = await this.files.requireProject(paseo, projectKey);
    const status = await getGitStatus(project.root);
    return { projectKey, ...status };
  }

  async diff(
    paseo: ProjectListLike,
    projectKey: string,
    input: { path?: string; staged?: boolean; untracked?: boolean },
  ): Promise<GitDiffResult & { projectKey: string }> {
    const project = await this.files.requireProject(paseo, projectKey);
    const result = await getDiff(project.root, input);
    return { projectKey, ...result };
  }

  async commits(paseo: ProjectListLike, projectKey: string, limit?: number): Promise<{ projectKey: string; commits: GitCommitSummary[] }> {
    const project = await this.files.requireProject(paseo, projectKey);
    return { projectKey, commits: await listCommits(project.root, limit) };
  }

  async commit(paseo: ProjectListLike, projectKey: string, hash: string): Promise<{ projectKey: string; commit: GitCommitDetail }> {
    const project = await this.files.requireProject(paseo, projectKey);
    return { projectKey, commit: await getCommit(project.root, hash) };
  }

  async commitDiff(
    paseo: ProjectListLike,
    projectKey: string,
    hash: string,
    pathInput?: string,
  ): Promise<{ projectKey: string; hash: string; path: string | null; diff: string; truncated: boolean }> {
    const project = await this.files.requireProject(paseo, projectKey);
    const result = await getCommitDiff(project.root, hash, pathInput);
    return { projectKey, hash, path: pathInput ?? null, diff: result.diff, truncated: result.truncated };
  }

  async branches(paseo: ProjectListLike, projectKey: string): Promise<GitBranchesResult & { projectKey: string }> {
    const project = await this.files.requireProject(paseo, projectKey);
    const result = await listBranches(project.root);
    return { projectKey, ...result };
  }

  async branchChanges(
    paseo: ProjectListLike,
    projectKey: string,
    base: string,
  ): Promise<{ projectKey: string; base: string; mergeBase: string; files: GitChange[]; filesTruncated: boolean }> {
    const project = await this.files.requireProject(paseo, projectKey);
    const result = await getBranchChanges(project.root, base);
    return { projectKey, ...result };
  }

  async branchDiff(
    paseo: ProjectListLike,
    projectKey: string,
    base: string,
    pathInput?: string,
  ): Promise<{ projectKey: string; base: string; mergeBase: string; path: string | null; diff: string; truncated: boolean }> {
    const project = await this.files.requireProject(paseo, projectKey);
    const result = await getBranchDiff(project.root, base, pathInput);
    return { projectKey, base: result.base, mergeBase: result.mergeBase, path: pathInput ?? null, diff: result.diff, truncated: result.truncated };
  }

  async file(
    paseo: ProjectListLike,
    projectKey: string,
    pathInput: string,
    refInput?: string,
  ): Promise<GitFileResult & { projectKey: string }> {
    const project = await this.files.requireProject(paseo, projectKey);
    const result = await getGitFile(project.root, pathInput, refInput);
    return { projectKey, ...result };
  }
}

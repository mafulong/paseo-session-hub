import fsp from "node:fs/promises";
import path from "node:path";
import { escapeRegExp } from "./core";

export interface ProjectRoot {
  key: string;
  name: string;
  root: string;
  kind: string | null;
}

export interface TreeEntry {
  name: string;
  path: string;
  type: "dir" | "file";
  ext: string | null;
}

export interface FilesSearchMatch {
  line: number;
  text: string;
  highlights: Array<{ start: number; end: number }>;
}

export interface FilesSearchHit {
  projectKey: string;
  projectName: string;
  path: string;
  name: string;
  ext: string;
  size: number;
  matchCount: number;
  matches: FilesSearchMatch[];
}

export interface FilesSearchResult {
  query: string;
  totalFiles: number;
  truncated: boolean;
  tookMs: number;
  files: FilesSearchHit[];
}

export interface FilesExtensionsResult {
  extensions: Array<{ ext: string; count: number }>;
  truncated: boolean;
}

export interface ProjectListLike {
  projects?: {
    list(): Promise<{
      projects: Array<{
        projectId?: string;
        projectKey?: string;
        projectDisplayName?: string;
        projectCustomName?: string | null;
        projectRootPath?: string;
        projectKind?: string;
      }>;
    }>;
  };
}

const IGNORED_TREE_NAMES = new Set([".git", ".DS_Store"]);
const IGNORED_SEARCH_DIRS = new Set([
  ".git", "node_modules", ".next", ".nuxt", "dist", "build", "out", "target", "vendor",
  ".venv", "venv", "__pycache__", ".cache", "coverage", ".turbo", ".parcel-cache",
  ".pytest_cache", ".mypy_cache", ".tox", ".eggs", "Library", ".Trash", ".Spotlight-V100", ".fseventsd",
]);
const MAX_TREE_ENTRIES = 800;
const MAX_READ_BYTES = 65536;
const SEARCH_MAX_FILE_BYTES = 1024 * 1024;
const SEARCH_MAX_FILES_SCANNED = 5000;
const SEARCH_MAX_RESULTS = 80;
const SEARCH_TIME_BUDGET_MS = 4000;
const SEARCH_MAX_MATCHES_PER_FILE = 3;
const SEARCH_LINE_MAX_CHARS = 240;
const SEARCH_MAX_DIRS = 8000;
const SEARCH_CONCURRENCY = 4;
const EXTENSIONS_SCAN_MAX_FILES = 2500;
const EXTENSIONS_MAX_DIRS = 4000;

export function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf(".");
  if (index <= 0 || index === fileName.length - 1) return "";
  const ext = fileName.slice(index + 1).toLowerCase();
  return /^[a-z][a-z0-9+_-]{0,15}$/.test(ext) ? ext : "";
}

function resolveInside(root: string, relPath: string): string | null {
  const cleanRoot = path.resolve(root);
  const target = path.resolve(cleanRoot, relPath || ".");
  if (target !== cleanRoot && !target.startsWith(cleanRoot + path.sep)) return null;
  return target;
}

function isInside(realRoot: string, candidate: string): boolean {
  return candidate === realRoot || candidate.startsWith(realRoot + path.sep);
}

function toRelativePosix(root: string, target: string): string {
  return path.relative(path.resolve(root), target).split(path.sep).join("/");
}

async function resolveRealTarget(project: ProjectRoot, relPath: string): Promise<{ rel: string; real: string }> {
  const target = resolveInside(project.root, relPath);
  if (!target) throw new Error("路径不在项目目录内");
  const realRoot = await fsp.realpath(project.root).catch(() => null);
  if (!realRoot) throw new Error("项目目录不存在");
  const real = await fsp.realpath(target).catch(() => null);
  if (!real) throw new Error("路径不存在");
  if (!isInside(realRoot, real)) throw new Error("路径不在项目目录内");
  return { rel: toRelativePosix(project.root, target), real };
}

export async function listProjectDirectory(
  project: ProjectRoot,
  relPath = "",
  showHidden = false,
): Promise<{ projectKey: string; path: string; entries: TreeEntry[]; truncated: boolean }> {
  const { rel, real } = await resolveRealTarget(project, relPath);
  const stat = await fsp.stat(real);
  if (!stat.isDirectory()) throw new Error("不是目录");
  const entries: TreeEntry[] = [];
  let truncated = false;
  let dir: Awaited<ReturnType<typeof fsp.opendir>> | null = null;
  try {
    dir = await fsp.opendir(real);
    for await (const dirent of dir) {
      if (dirent.isSymbolicLink()) continue;
      if (IGNORED_TREE_NAMES.has(dirent.name)) continue;
      if (!showHidden && dirent.name.startsWith(".")) continue;
      if (entries.length >= MAX_TREE_ENTRIES) {
        truncated = true;
        break;
      }
      const childRel = rel ? rel + "/" + dirent.name : dirent.name;
      if (dirent.isDirectory()) {
        entries.push({ name: dirent.name, path: childRel, type: "dir", ext: null });
      } else if (dirent.isFile()) {
        entries.push({ name: dirent.name, path: childRel, type: "file", ext: extensionOf(dirent.name) || null });
      }
    }
  } catch {
    // Unreadable directories yield an empty listing instead of failing the whole tree.
  } finally {
    if (dir) await dir.close().catch(() => undefined);
  }
  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return { projectKey: project.key, path: rel, entries, truncated };
}

export async function readProjectFile(
  project: ProjectRoot,
  relPath: string,
): Promise<{
  projectKey: string;
  path: string;
  name: string;
  ext: string;
  size: number;
  truncated: boolean;
  binary: boolean;
  content: string;
}> {
  const { rel, real } = await resolveRealTarget(project, relPath);
  if (!rel) throw new Error("请选择一个文件");
  const stat = await fsp.stat(real);
  if (!stat.isFile()) throw new Error("不是文件");
  const limit = Math.min(stat.size, MAX_READ_BYTES);
  const handle = await fsp.open(real, "r");
  try {
    const buffer = Buffer.alloc(limit);
    const { bytesRead } = await handle.read(buffer, 0, limit, 0);
    const slice = buffer.subarray(0, bytesRead);
    const probe = slice.subarray(0, Math.min(8000, slice.length));
    const binary = probe.includes(0);
    const name = path.posix.basename(rel);
    return {
      projectKey: project.key,
      path: rel,
      name,
      ext: extensionOf(name),
      size: stat.size,
      truncated: stat.size > MAX_READ_BYTES,
      binary,
      content: binary ? "" : slice.toString("utf8"),
    };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

function buildLineMatch(lineText: string, needleLower: string, lineNumber: number): FilesSearchMatch {
  const lower = lineText.toLowerCase();
  const first = lower.indexOf(needleLower);
  let start = Math.max(0, first - 60);
  let end = Math.min(lineText.length, start + SEARCH_LINE_MAX_CHARS);
  if (end - start < SEARCH_LINE_MAX_CHARS) start = Math.max(0, end - SEARCH_LINE_MAX_CHARS);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < lineText.length ? "…" : "";
  const text = prefix + lineText.slice(start, end) + suffix;
  const ranges: Array<{ start: number; end: number }> = [];
  const re = new RegExp(escapeRegExp(needleLower), "gi");
  let match: RegExpExecArray | null;
  let guard = 0;
  while ((match = re.exec(text)) !== null && guard < 40) {
    guard++;
    if (match[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      if (range.end > last.end) last.end = range.end;
    } else merged.push({ ...range });
  }
  return { line: lineNumber, text, highlights: merged.slice(0, 24) };
}

type WorkItem =
  | { kind: "dir"; project: ProjectRoot; rel: string; abs: string }
  | { kind: "file"; project: ProjectRoot; rel: string; abs: string; name: string; ext: string };

export async function searchProjectFiles(
  projects: ProjectRoot[],
  input: { query: string; projectKeys?: string[]; extensions?: string[]; limit?: number },
): Promise<FilesSearchResult> {
  const started = Date.now();
  const query = input.query.trim();
  const needle = query.toLowerCase();
  const limit = Math.min(200, Math.max(1, input.limit ?? SEARCH_MAX_RESULTS));
  if (!needle || projects.length === 0) {
    return { query, totalFiles: 0, truncated: false, tookMs: Date.now() - started, files: [] };
  }
  const extSet = input.extensions && input.extensions.length > 0
    ? new Set(input.extensions.map((ext) => ext.replace(/^\./, "").toLowerCase()).filter(Boolean))
    : null;
  const queue: WorkItem[] = projects.map((project) => ({ kind: "dir", project, rel: "", abs: project.root }));
  const files: FilesSearchHit[] = [];
  let scanned = 0;
  let dirsSeen = 0;
  let stopped = false;
  let truncated = false;

  const pushChildren = async (item: Extract<WorkItem, { kind: "dir" }>) => {
    dirsSeen++;
    let dir: Awaited<ReturnType<typeof fsp.opendir>> | null = null;
    try {
      dir = await fsp.opendir(item.abs);
      for await (const dirent of dir) {
        if (stopped) break;
        if (dirent.isSymbolicLink()) continue;
        const rel = item.rel ? item.rel + "/" + dirent.name : dirent.name;
        const abs = path.join(item.abs, dirent.name);
        if (dirent.isDirectory()) {
          if (IGNORED_SEARCH_DIRS.has(dirent.name)) continue;
          if (dirsSeen >= SEARCH_MAX_DIRS) {
            truncated = true;
            stopped = true;
            continue;
          }
          dirsSeen++;
          queue.push({ kind: "dir", project: item.project, rel, abs });
        } else if (dirent.isFile()) {
          const ext = extensionOf(dirent.name);
          if (extSet && !extSet.has(ext)) continue;
          queue.push({ kind: "file", project: item.project, rel, abs, name: dirent.name, ext });
        }
      }
    } catch {
      // Unreadable directories are skipped.
    } finally {
      if (dir) await dir.close().catch(() => undefined);
    }
  };

  const processFile = async (item: Extract<WorkItem, { kind: "file" }>) => {
    if (scanned >= SEARCH_MAX_FILES_SCANNED) {
      truncated = true;
      stopped = true;
      return;
    }
    scanned++;
    const stat = await fsp.stat(item.abs).catch(() => null);
    if (!stat || !stat.isFile() || stat.size > SEARCH_MAX_FILE_BYTES) return;
    const buffer = await fsp.readFile(item.abs).catch(() => null);
    if (!buffer) return;
    if (buffer.subarray(0, Math.min(8000, buffer.length)).includes(0)) return;
    const text = buffer.toString("utf8");
    let count = 0;
    const matches: FilesSearchMatch[] = [];
    let lineNumber = 0;
    let cursor = 0;
    while (cursor <= text.length && count < 999) {
      let end = text.indexOf("\n", cursor);
      if (end === -1) end = text.length;
      const lineEnd = end > cursor && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
      const line = text.slice(cursor, lineEnd);
      lineNumber++;
      if (line.toLowerCase().includes(needle)) {
        count++;
        if (matches.length < SEARCH_MAX_MATCHES_PER_FILE) matches.push(buildLineMatch(line, needle, lineNumber));
      }
      if (end === text.length) break;
      cursor = end + 1;
    }
    if (count === 0) return;
    files.push({
      projectKey: item.project.key,
      projectName: item.project.name,
      path: item.rel,
      name: item.name,
      ext: item.ext,
      size: stat.size,
      matchCount: count,
      matches,
    });
    if (files.length >= limit) {
      truncated = true;
      stopped = true;
    }
  };

  await new Promise<void>((resolve) => {
    let active = 0;
    let head = 0;
    const finish = () => {
      if (active === 0 && (head >= queue.length || stopped)) resolve();
    };
    const pump = () => {
      if (!stopped && Date.now() - started > SEARCH_TIME_BUDGET_MS) {
        truncated = true;
        stopped = true;
      }
      while (!stopped && active < SEARCH_CONCURRENCY && head < queue.length) {
        const item = queue[head]!;
        queue[head] = undefined as unknown as WorkItem;
        head++;
        active++;
        const run = item.kind === "dir" ? pushChildren(item) : processFile(item);
        void run.catch(() => undefined).finally(() => {
          active--;
          pump();
          finish();
        });
      }
      finish();
    };
    pump();
  });

  files.sort((a, b) => a.projectName.localeCompare(b.projectName) || a.path.localeCompare(b.path));
  const sliced = files.slice(0, limit);
  return { query, totalFiles: sliced.length, truncated, tookMs: Date.now() - started, files: sliced };
}

export async function collectProjectExtensions(projects: ProjectRoot[]): Promise<FilesExtensionsResult> {
  const counts = new Map<string, number>();
  const queue: Array<{ abs: string }> = projects.map((project) => ({ abs: project.root }));
  let scanned = 0;
  let dirsSeen = projects.length;
  let stopped = false;
  let truncated = false;
  await new Promise<void>((resolve) => {
    let active = 0;
    let head = 0;
    const finish = () => {
      if (active === 0 && (head >= queue.length || stopped)) resolve();
    };
    const pump = () => {
      while (!stopped && active < SEARCH_CONCURRENCY && head < queue.length) {
        const item = queue[head]!;
        queue[head] = undefined as unknown as { abs: string };
        head++;
        active++;
        const run = (async () => {
          let dir: Awaited<ReturnType<typeof fsp.opendir>> | null = null;
          try {
            dir = await fsp.opendir(item.abs);
            for await (const dirent of dir) {
              if (stopped) break;
              if (dirent.isSymbolicLink()) continue;
              const abs = path.join(item.abs, dirent.name);
              if (dirent.isDirectory()) {
                if (IGNORED_SEARCH_DIRS.has(dirent.name)) continue;
                if (dirsSeen >= EXTENSIONS_MAX_DIRS) {
                  truncated = true;
                  stopped = true;
                  break;
                }
                dirsSeen++;
                queue.push({ abs });
              } else if (dirent.isFile()) {
                if (scanned >= EXTENSIONS_SCAN_MAX_FILES) {
                  truncated = true;
                  stopped = true;
                  break;
                }
                scanned++;
                const ext = extensionOf(dirent.name);
                if (ext) counts.set(ext, (counts.get(ext) ?? 0) + 1);
              }
            }
          } catch {
            // Unreadable directories are skipped.
          } finally {
            if (dir) await dir.close().catch(() => undefined);
          }
        })();
        void run.catch(() => undefined).finally(() => {
          active--;
          pump();
          finish();
        });
      }
      finish();
    };
    pump();
  });
  const extensions = Array.from(counts.entries())
    .map(([ext, count]) => ({ ext, count }))
    .sort((a, b) => b.count - a.count || a.ext.localeCompare(b.ext))
    .slice(0, 80);
  return { extensions, truncated };
}

export class FilesService {
  private cache: { at: number; projects: ProjectRoot[] } | null = null;
  private extensionCache = new Map<string, { at: number; value: FilesExtensionsResult }>();

  async listProjects(paseo: ProjectListLike, force = false): Promise<ProjectRoot[]> {
    if (!force && this.cache && Date.now() - this.cache.at < 10000) return this.cache.projects;
    const projects: ProjectRoot[] = [];
    try {
      const result = await paseo.projects?.list?.();
      for (const item of result?.projects ?? []) {
        const root = item.projectRootPath;
        const key = item.projectId ?? item.projectKey;
        if (!root || !key) continue;
        const stat = await fsp.stat(root).catch(() => null);
        if (!stat || !stat.isDirectory()) continue;
        projects.push({
          key,
          name: item.projectCustomName?.trim() || item.projectDisplayName?.trim() || path.basename(root),
          root,
          kind: item.projectKind ?? null,
        });
      }
    } catch {
      if (this.cache) return this.cache.projects;
    }
    projects.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    this.cache = { at: Date.now(), projects };
    return projects;
  }

  async requireProject(paseo: ProjectListLike, projectKey: string): Promise<ProjectRoot> {
    const projects = await this.listProjects(paseo);
    const project = projects.find((item) => item.key === projectKey);
    if (!project) throw new Error("未找到项目或项目目录不存在");
    const stat = await fsp.stat(project.root).catch(() => null);
    if (!stat || !stat.isDirectory()) {
      this.cache = null;
      throw new Error("项目目录不存在");
    }
    return project;
  }

  async searchProjects(paseo: ProjectListLike, projectKeys?: string[]): Promise<ProjectRoot[]> {
    const all = await this.listProjects(paseo);
    if (!projectKeys || projectKeys.length === 0) return all;
    const selected = new Set(projectKeys);
    return all.filter((project) => selected.has(project.key));
  }

  async extensions(paseo: ProjectListLike, projectKeys?: string[]): Promise<FilesExtensionsResult> {
    const projects = await this.searchProjects(paseo, projectKeys);
    const cacheKey = projects.map((project) => project.key).sort().join("|");
    const hit = this.extensionCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 30000) return hit.value;
    const value = await collectProjectExtensions(projects);
    const now = Date.now();
    if (this.extensionCache.size >= 16) {
      for (const [key, entry] of this.extensionCache) {
        if (now - entry.at >= 30000) this.extensionCache.delete(key);
      }
      while (this.extensionCache.size >= 16) {
        const oldest = this.extensionCache.keys().next().value;
        if (oldest === undefined) break;
        this.extensionCache.delete(oldest);
      }
    }
    this.extensionCache.set(cacheKey, { at: now, value });
    return value;
  }
}

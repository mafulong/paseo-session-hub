import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzip } from "node:zlib";
import {
  applyOlderPage,
  applyTailPage,
  collapseWhitespace,
  collectFileTypes,
  collectToolFileTypes,
  DAY_MS,
  DEFAULT_SEARCH_DAYS,
  projectNameFromCwd,
  searchDocs,
  type IndexedMessage,
  type RawTimelineEntry,
  type SyncState,
  type TimelinePage,
} from "./core";

export const PLUGIN_ID = "session-hub";
const DEFAULT_PAGE_SIZE = 300;
const DEFAULT_MAX_PAGES_PER_CALL = 6;
const MAX_AGENT_LIST_PAGES = 20;
const ERROR_BACKOFF_MS = 15000;

export interface AgentSnapshotLike {
  id: string;
  title?: string | null;
  cwd?: string | null;
  workspaceId?: string | null;
  provider?: string | null;
  status?: string | null;
  archivedAt?: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
  lastUserMessageAt?: string | null;
}

export interface ProjectSnapshotLike {
  projectKey?: string | null;
  projectName?: string | null;
}

export interface AgentListEntryLike {
  agent: AgentSnapshotLike;
  project?: ProjectSnapshotLike | null;
}

export interface PaseoLike {
  agents: {
    list(options?: unknown): Promise<{
      entries: AgentListEntryLike[];
      pageInfo?: { hasMore?: boolean; nextCursor?: string | null } | null;
    }>;
    ref(id: string): { timeline: { refetch(options?: unknown): Promise<TimelinePage> } };
  };
}

export interface HubOptions {
  dataDir?: string;
  pageSize?: number;
  maxPagesPerCall?: number;
}

interface Msg extends IndexedMessage {
  lower: string;
}

interface AgentRecord {
  id: string;
  title: string | null;
  cwd: string | null;
  projectKey: string | null;
  projectName: string | null;
  workspaceId: string | null;
  provider: string | null;
  status: string | null;
  archivedAt: string | null;
  updatedAt: string | null;
  createdAt: string | null;
  lastUserMessageAt: string | null;
  epoch: string | null;
  maxSeq: number;
  fullyIndexed: boolean;
  olderCursor: { seq: number; epoch?: string } | null;
  syncedUpdatedAt: string | null;
  syncedArchivedAt: string | null;
  lastError: string | null;
  retryAfter: number | null;
  /** Extensions found in tool calls of this session (persisted; unioned with message types). */
  toolFileTypes: string[];
  /** Extensions of files mentioned in the session messages or tool calls. */
  fileTypes: string[];
  messages: Msg[];
}

interface FavoriteRecord {
  agentId: string;
  note: string;
  createdAt: string;
  updatedAt: string;
  titleSnapshot: string | null;
}

export interface TemplateRecord {
  id: string;
  title: string;
  text: string;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_TEMPLATES: ReadonlyArray<{ title: string; text: string }> = [
  { title: "代码 Review", text: "代码review, 不要过度设计和改动，确保逻辑正确。" },
];

function newTemplateId(): string {
  return "tpl_" + randomUUID();
}

export interface FavoriteView {
  agentId: string;
  title: string;
  cwd: string | null;
  project: string;
  provider: string | null;
  status: string | null;
  archived: boolean;
  updatedAt: string | null;
  note: string;
  favoritedAt: string;
  messageCount: number;
  lastUserMessageAt: string | null;
}

export interface SyncOutcome {
  pending: number;
  totalAgents: number;
  indexedAgents: number;
  totalMessages: number;
  changed: boolean;
}

export interface HubStats {
  totalAgents: number;
  indexedAgents: number;
  totalMessages: number;
  pending: number;
  syncing: boolean;
  lastSyncAt: string | null;
}

export interface SearchInput {
  query: string;
  favoritesOnly?: boolean;
  limit?: number;
  /** Days back to filter by session activity. Undefined uses the default (3), null means no time limit. */
  days?: number | null;
  /** Project keys to include. Empty or omitted includes every project. */
  projects?: string[];
  /** Working directories (cwd values) to include. Empty or omitted includes every directory. */
  directories?: string[];
  /** File extensions (without dot) to include; a session matches when any of its file types is selected. */
  fileTypes?: string[];
}

export interface ProjectView {
  key: string;
  name: string;
  cwd: string | null;
  sessionCount: number;
  lastActiveAt: string | null;
}

export interface SessionSummary {
  agentId: string;
  title: string;
  cwd: string | null;
  project: string;
  provider: string | null;
  status: string | null;
  archived: boolean;
  updatedAt: string | null;
  lastReplyAt: string | null;
  lastReplyPreview: string | null;
  fileTypes: string[];
  favorited: boolean;
  note: string;
  messageCount: number;
}

export interface SessionsInput {
  favoritesOnly?: boolean;
  days?: number | null;
  projects?: string[];
  directories?: string[];
  fileTypes?: string[];
  limit?: number;
}

export interface DirectoryFacet {
  key: string;
  label: string;
  cwd: string;
  sessionCount: number;
  lastActiveAt: string | null;
}

export interface FileTypeFacet {
  type: string;
  sessionCount: number;
  lastActiveAt: string | null;
}

export interface FacetsOutput {
  directories: DirectoryFacet[];
  fileTypes: FileTypeFacet[];
}

export interface SearchOutput {
  query: string;
  terms: string[];
  totalSessions: number;
  tookMs: number;
  sessions: import("./core").SearchSessionHit[];
}

function resolvePaseoHome(): string {
  const fromEnv = process.env.PASEO_HOME?.trim();
  if (fromEnv) return fromEnv;
  return path.join(os.homedir(), ".paseo");
}

function metaFromSnap(snap: AgentSnapshotLike) {
  const title = typeof snap.title === "string" && snap.title.trim() ? snap.title.trim() : null;
  return {
    title,
    cwd: snap.cwd ?? null,
    workspaceId: snap.workspaceId ?? null,
    provider: snap.provider ?? null,
    status: snap.status ?? null,
    archivedAt: snap.archivedAt ?? null,
    updatedAt: snap.updatedAt ?? null,
    createdAt: snap.createdAt ?? null,
    lastUserMessageAt: snap.lastUserMessageAt ?? null,
  };
}

type AgentMeta = ReturnType<typeof metaFromSnap>;

function cleanStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const found = new Set<string>();
  for (const item of value) {
    if (typeof item === "string" && item.trim()) found.add(item.trim().toLowerCase());
  }
  return Array.from(found).sort();
}

function mergeFileTypes(messageTypes: string[], toolTypes: string[]): string[] {
  return Array.from(new Set([...messageTypes, ...toolTypes])).sort();
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function normalizeCursor(cursor: unknown): { seq: number; epoch?: string } | null {
  if (!cursor || typeof cursor !== "object") return null;
  const value = cursor as { seq?: unknown; epoch?: unknown };
  if (typeof value.seq !== "number") return null;
  return typeof value.epoch === "string" ? { seq: value.seq, epoch: value.epoch } : { seq: value.seq };
}

function normalizeRecord(raw: Partial<AgentRecord> & { id: string }): AgentRecord {
  const messages: Msg[] = [];
  if (Array.isArray(raw.messages)) {
    for (const item of raw.messages) {
      if (!item || typeof item.seq !== "number" || typeof item.text !== "string") continue;
      if (item.role !== "user" && item.role !== "assistant") continue;
      messages.push({ seq: item.seq, role: item.role, text: item.text, ts: item.ts ?? null, lower: item.text.toLowerCase() });
    }
  }
  messages.sort((a, b) => a.seq - b.seq);
  const messageTypes = collectFileTypes(messages);
  const hasToolFileTypes = Array.isArray(raw.toolFileTypes);
  const toolFileTypes = hasToolFileTypes ? cleanStringArray(raw.toolFileTypes) : [];
  return {
    id: raw.id,
    title: raw.title ?? null,
    cwd: raw.cwd ?? null,
    projectKey: raw.projectKey ?? null,
    projectName: raw.projectName ?? null,
    workspaceId: raw.workspaceId ?? null,
    provider: raw.provider ?? null,
    status: raw.status ?? null,
    archivedAt: raw.archivedAt ?? null,
    updatedAt: raw.updatedAt ?? null,
    createdAt: raw.createdAt ?? null,
    lastUserMessageAt: raw.lastUserMessageAt ?? null,
    // Older caches without toolFileTypes keep their messages but re-walk the timeline once so
    // tool call file types (for example .go files opened by a tool) are collected.
    epoch: hasToolFileTypes ? (raw.epoch ?? null) : null,
    maxSeq: hasToolFileTypes && typeof raw.maxSeq === "number" ? raw.maxSeq : 0,
    fullyIndexed: hasToolFileTypes && raw.fullyIndexed === true,
    olderCursor: hasToolFileTypes ? normalizeCursor(raw.olderCursor) : null,
    syncedUpdatedAt: raw.syncedUpdatedAt ?? null,
    syncedArchivedAt: raw.syncedArchivedAt ?? null,
    lastError: raw.lastError ?? null,
    retryAfter: typeof raw.retryAfter === "number" ? raw.retryAfter : null,
    toolFileTypes,
    fileTypes: mergeFileTypes(messageTypes, toolFileTypes),
    messages,
  };
}

async function atomicWrite(file: string, data: string): Promise<void> {
  const tmp = file + "." + process.pid + "." + Math.random().toString(36).slice(2) + ".tmp";
  await fsp.writeFile(tmp, data, "utf8");
  await fsp.rename(tmp, file);
}

async function atomicWriteBuffer(file: string, data: Buffer): Promise<void> {
  const tmp = file + "." + process.pid + "." + Math.random().toString(36).slice(2) + ".tmp";
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

function gzipBuffer(data: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    gzip(data, { level: 4 }, (error, result) => {
      if (error) reject(error);
      else resolve(result);
    });
  });
}

function ensureLower(messages: IndexedMessage[]): Msg[] {
  const output: Msg[] = new Array(messages.length);
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]!;
    const existing = (message as Msg).lower;
    output[i] = typeof existing === "string" ? (message as Msg) : { ...message, lower: message.text.toLowerCase() };
  }
  return output;
}

function toSyncState(rec: AgentRecord): SyncState {
  return {
    epoch: rec.epoch,
    maxSeq: rec.maxSeq,
    fullyIndexed: rec.fullyIndexed,
    olderCursor: rec.olderCursor,
    messages: rec.messages,
  };
}

function applySyncState(rec: AgentRecord, state: SyncState): void {
  rec.epoch = state.epoch;
  rec.maxSeq = state.maxSeq;
  rec.fullyIndexed = state.fullyIndexed;
  rec.olderCursor = state.olderCursor;
  rec.messages = ensureLower(state.messages);
}

function compareIsoDesc(a: string | null, b: string | null): number {
  const av = a ?? "";
  const bv = b ?? "";
  if (av === bv) return 0;
  return av < bv ? 1 : -1;
}

function firstUserText(rec: AgentRecord): string {
  for (const message of rec.messages) {
    if (message.role === "user") {
      const text = collapseWhitespace(message.text).slice(0, 72);
      if (text) return text;
    }
  }
  return "";
}

function displayTitle(rec: AgentRecord): string {
  return rec.title?.trim() || firstUserText(rec) || "未命名会话";
}

function projectKeyOf(rec: AgentRecord): string | null {
  if (rec.projectKey && rec.projectKey.trim()) return rec.projectKey;
  if (rec.cwd && rec.cwd.trim()) return "cwd:" + rec.cwd;
  return null;
}

function projectNameOf(rec: AgentRecord): string {
  const fromProject = rec.projectName?.trim();
  if (fromProject) return fromProject;
  return projectNameFromCwd(rec.cwd) || "未知项目";
}

function displayDirectory(cwd: string, homeDir: string): string {
  if (!homeDir) return cwd;
  if (cwd === homeDir) return "~";
  if (cwd.startsWith(homeDir + path.sep)) return "~" + cwd.slice(homeDir.length);
  return cwd;
}

/** Latest message timestamp, falling back to lastUserMessageAt and then updatedAt. */
function activityTimestamp(rec: AgentRecord): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const message of rec.messages) {
    if (!message.ts) continue;
    const time = Date.parse(message.ts);
    if (Number.isFinite(time) && time > bestMs) {
      bestMs = time;
      best = message.ts;
    }
  }
  if (best) return best;
  return rec.lastUserMessageAt ?? rec.updatedAt ?? null;
}

/** Time and text of the latest assistant reply; falls back to session activity time. */
function lastReplyInfo(rec: AgentRecord): { at: string | null; preview: string | null } {
  let bestAt: string | null = null;
  let bestMs = -Infinity;
  let bestText: string | null = null;
  let lastAssistantText: string | null = null;
  for (const message of rec.messages) {
    if (message.role !== "assistant") continue;
    if (message.text) lastAssistantText = message.text;
    if (!message.ts) continue;
    const time = Date.parse(message.ts);
    if (Number.isFinite(time) && time > bestMs) {
      bestMs = time;
      bestAt = message.ts;
      bestText = message.text;
    }
  }
  const previewSource = bestText ?? lastAssistantText;
  const preview = previewSource ? collapseWhitespace(previewSource).slice(0, 220) : null;
  if (bestAt) return { at: bestAt, preview };
  return { at: activityTimestamp(rec), preview };
}

export class SessionHub {
  private readonly agents = new Map<string, AgentRecord>();
  private readonly favorites = new Map<string, FavoriteRecord>();
  private readonly templates: TemplateRecord[] = [];
  private readonly dirty = new Set<string>();
  private readonly dataDir: string;
  private readonly agentsDir: string;
  private readonly legacyIndexPath: string;
  private readonly favoritesPath: string;
  private readonly templatesPath: string;
  private seededTemplates = false;
  private readonly pageSize: number;
  private readonly maxPagesPerCall: number;
  private syncChain: Promise<unknown> = Promise.resolve();
  private inFlightSyncs = 0;
  private readonly dirtyAgents = new Set<string>();
  private readonly removedAgents = new Set<string>();
  private legacyIndexNeedsCleanup = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private savePromise: Promise<void> | null = null;
  private favoriteWrites: Promise<unknown> = Promise.resolve();
  private templateWrites: Promise<unknown> = Promise.resolve();
  private lastSyncAt: string | null = null;
  private closed = false;

  constructor(options: HubOptions = {}) {
    this.dataDir = options.dataDir ?? path.join(resolvePaseoHome(), "plugin-data", PLUGIN_ID);
    this.agentsDir = path.join(this.dataDir, "agents");
    this.legacyIndexPath = path.join(this.dataDir, "index.json");
    this.favoritesPath = path.join(this.dataDir, "favorites.json");
    this.templatesPath = path.join(this.dataDir, "templates.json");
    this.pageSize = Math.max(1, options.pageSize ?? DEFAULT_PAGE_SIZE);
    this.maxPagesPerCall = Math.max(1, options.maxPagesPerCall ?? DEFAULT_MAX_PAGES_PER_CALL);
    fs.mkdirSync(this.agentsDir, { recursive: true });
    this.load();
    if (this.seededTemplates) void this.queueTemplateWrite().catch(() => undefined);
    if (this.legacyIndexNeedsCleanup || this.dirtyAgents.size > 0) this.scheduleSave();
  }

  private shardPath(agentId: string): string {
    // "." is encoded too so an id like ".." can never escape the agents directory.
    const safe = encodeURIComponent(agentId).replace(/\./g, "%2E");
    return path.join(this.agentsDir, safe + ".json.gz");
  }

  private loadShards(): number {
    let count = 0;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(this.agentsDir, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json.gz")) continue;
      const file = path.join(this.agentsDir, entry.name);
      try {
        const text = gunzipSync(fs.readFileSync(file)).toString("utf8");
        const parsed = JSON.parse(text) as { version?: number; agent?: Partial<AgentRecord> & { id?: string } };
        if (parsed?.version !== 2 || !parsed.agent || typeof parsed.agent.id !== "string" || !parsed.agent.id) {
          this.backupCorrupt(file);
          continue;
        }
        const rec = normalizeRecord(parsed.agent as Partial<AgentRecord> & { id: string });
        if (this.agents.has(rec.id)) continue;
        this.agents.set(rec.id, rec);
        count++;
      } catch {
        this.backupCorrupt(file);
      }
    }
    return count;
  }

  private loadLegacyIndex(): number {
    let count = 0;
    try {
      const raw = JSON.parse(fs.readFileSync(this.legacyIndexPath, "utf8")) as {
        version?: number;
        agents?: Record<string, Partial<AgentRecord> & { id: string }>;
      };
      if (raw?.version === 1 && raw.agents && typeof raw.agents === "object") {
        for (const [id, record] of Object.entries(raw.agents)) {
          if (!record || record.id !== id) continue;
          this.agents.set(id, normalizeRecord(record));
          this.dirtyAgents.add(id);
          count++;
        }
        if (count > 0) this.legacyIndexNeedsCleanup = true;
      }
    } catch (error) {
      // Missing legacy index: nothing to migrate. A corrupt one is preserved before rebuilding.
      if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") this.backupCorrupt(this.legacyIndexPath);
    }
    return count;
  }

  private load(): void {
    // Sharded gzip files are the current index format. Fall back to the legacy single index.json
    // only when no shard exists, then migrate it into shards on the next save.
    const shardCount = this.loadShards();
    if (shardCount === 0) this.loadLegacyIndex();
    try {
      const raw = JSON.parse(fs.readFileSync(this.favoritesPath, "utf8")) as {
        version?: number;
        favorites?: Record<string, Partial<FavoriteRecord>>;
      };
      if (raw?.version === 1 && raw.favorites && typeof raw.favorites === "object") {
        for (const [id, favorite] of Object.entries(raw.favorites)) {
          if (!favorite || typeof favorite.note !== "string") continue;
          const now = new Date().toISOString();
          this.favorites.set(id, {
            agentId: id,
            note: favorite.note,
            createdAt: favorite.createdAt ?? now,
            updatedAt: favorite.updatedAt ?? now,
            titleSnapshot: favorite.titleSnapshot ?? null,
          });
        }
      }
    } catch (error) {
      // Missing favorites file: start empty. A corrupt one is preserved before it can be overwritten.
      if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") this.backupCorrupt(this.favoritesPath);
    }
    let templatesLoaded = false;
    try {
      const raw = JSON.parse(fs.readFileSync(this.templatesPath, "utf8")) as {
        version?: number;
        templates?: Array<Partial<TemplateRecord>>;
      };
      if (raw?.version === 1 && Array.isArray(raw.templates)) {
        for (const item of raw.templates) {
          if (!item || typeof item.title !== "string" || typeof item.text !== "string") continue;
          if (!item.title.trim() || !item.text.trim()) continue;
          const now = new Date().toISOString();
          this.templates.push({
            id: typeof item.id === "string" && item.id ? item.id : newTemplateId(),
            title: item.title,
            text: item.text,
            createdAt: typeof item.createdAt === "string" ? item.createdAt : now,
            updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : now,
          });
        }
        templatesLoaded = true;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") this.backupCorrupt(this.templatesPath);
    }
    if (!templatesLoaded) {
      // First run (or a corrupt file that was just backed up): start with the starter template.
      const now = new Date().toISOString();
      for (const seed of DEFAULT_TEMPLATES) {
        this.templates.push({ id: newTemplateId(), title: seed.title, text: seed.text, createdAt: now, updatedAt: now });
      }
      this.seededTemplates = true;
    }
  }

  private backupCorrupt(file: string): void {
    try {
      fs.renameSync(file, file + ".corrupt-" + Date.now());
    } catch {
      // Best effort only; the plugin still starts with an empty store.
    }
  }

  private serializeAgentShard(rec: AgentRecord): string {
    return JSON.stringify({
      version: 2,
      savedAt: new Date().toISOString(),
      agent: {
        ...rec,
        messages: rec.messages.map((message) => ({ seq: message.seq, role: message.role, text: message.text, ts: message.ts })),
      },
    });
  }

  private scheduleSave(): void {
    if (this.closed) return;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flushIndex();
    }, 600);
  }

  private async writeShard(rec: AgentRecord): Promise<void> {
    const json = this.serializeAgentShard(rec);
    const compressed = await gzipBuffer(Buffer.from(json, "utf8"));
    await atomicWriteBuffer(this.shardPath(rec.id), compressed);
  }

  private flushIndex(): Promise<void> {
    if (this.savePromise) return this.savePromise;
    const run = (async () => {
      while (this.dirtyAgents.size > 0 || this.removedAgents.size > 0) {
        const writeIds = Array.from(this.dirtyAgents);
        this.dirtyAgents.clear();
        const removeIds = Array.from(this.removedAgents);
        this.removedAgents.clear();
        try {
          for (const id of writeIds) {
            const rec = this.agents.get(id);
            if (!rec) continue;
            await this.writeShard(rec);
          }
          for (const id of removeIds) {
            await fsp.rm(this.shardPath(id), { force: true });
          }
          if (this.legacyIndexNeedsCleanup && this.dirtyAgents.size === 0 && this.removedAgents.size === 0) {
            await fsp.rm(this.legacyIndexPath, { force: true });
            this.legacyIndexNeedsCleanup = false;
          }
        } catch (error) {
          for (const id of writeIds) {
            if (this.agents.has(id)) this.dirtyAgents.add(id);
          }
          for (const id of removeIds) this.removedAgents.add(id);
          console.error("[session-hub] failed to save index shards", error);
          break;
        }
      }
    })();
    this.savePromise = run.finally(() => {
      this.savePromise = null;
    });
    return this.savePromise;
  }

  /** Waits for queued index shard writes (used by tests and orderly shutdown). */
  async flush(): Promise<void> {
    await this.flushIndex();
    if (this.savePromise) await this.savePromise;
  }

  private markAgentDirty(agentId: string): void {
    this.dirtyAgents.add(agentId);
  }

  private queueFavoriteWrite(): Promise<void> {
    const payload = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), favorites: Object.fromEntries(this.favorites) });
    const write = this.favoriteWrites.then(() => atomicWrite(this.favoritesPath, payload));
    this.favoriteWrites = write.catch(() => undefined);
    return write;
  }

  markDirty(agentId: string): void {
    if (agentId) this.dirty.add(agentId);
  }

  private needsWork(rec: AgentRecord): boolean {
    if (rec.retryAfter && Date.now() < rec.retryAfter) return false;
    return (
      rec.syncedUpdatedAt !== rec.updatedAt ||
      rec.syncedArchivedAt !== rec.archivedAt ||
      !rec.fullyIndexed ||
      rec.olderCursor !== null ||
      this.dirty.has(rec.id)
    );
  }

  private async fetchAgents(paseo: PaseoLike): Promise<{ entries: AgentListEntryLike[]; truncated: boolean }> {
    const entries: AgentListEntryLike[] = [];
    let cursor: string | undefined;
    let truncated = false;
    for (let page = 0; page < MAX_AGENT_LIST_PAGES; page++) {
      const result = await paseo.agents.list({
        filter: { includeArchived: true },
        includeBackground: true,
        page: { limit: 200, ...(cursor ? { cursor } : {}) },
      });
      for (const entry of result.entries ?? []) {
        if (entry?.agent?.id) entries.push(entry);
      }
      const pageInfo = result.pageInfo;
      if (!pageInfo?.hasMore || !pageInfo.nextCursor || pageInfo.nextCursor === cursor) break;
      if (page === MAX_AGENT_LIST_PAGES - 1) truncated = true;
      cursor = pageInfo.nextCursor;
    }
    return { entries, truncated };
  }

  sync(paseo: PaseoLike, options: { budgetMs?: number } = {}): Promise<SyncOutcome> {
    const budgetMs = Math.min(5000, Math.max(50, options.budgetMs ?? 1200));
    this.inFlightSyncs++;
    const run = () => this.runSync(paseo, budgetMs).finally(() => {
      this.inFlightSyncs--;
    });
    const next = this.syncChain.then(run, run);
    this.syncChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async runSync(paseo: PaseoLike, budgetMs: number): Promise<SyncOutcome> {
    if (this.closed) return this.outcome(false);
    const started = Date.now();
    const deadline = started + budgetMs;
    let changed = false;
    const { entries, truncated } = await this.fetchAgents(paseo);

    const snapById = new Map<string, AgentSnapshotLike>();
    for (const entry of entries) {
      const snap = entry.agent;
      if (!snap?.id) continue;
      snapById.set(snap.id, snap);
      const meta = metaFromSnap(snap);
      const projectKey = entry.project?.projectKey ?? null;
      const projectName = entry.project?.projectName ?? null;
      let rec = this.agents.get(snap.id);
      if (!rec) {
        rec = {
          id: snap.id,
          ...meta,
          projectKey,
          projectName,
          epoch: null,
          maxSeq: 0,
          fullyIndexed: false,
          olderCursor: null,
          syncedUpdatedAt: null,
          syncedArchivedAt: null,
          lastError: null,
          retryAfter: null,
          toolFileTypes: [],
          fileTypes: [],
          messages: [],
        };
        this.agents.set(snap.id, rec);
        this.dirty.add(snap.id);
        this.markAgentDirty(snap.id);
        changed = true;
      } else {
        let recChanged = false;
        for (const key of Object.keys(meta) as Array<keyof AgentMeta>) {
          if (rec[key] !== meta[key]) {
            (rec as unknown as Record<string, unknown>)[key] = meta[key];
            recChanged = true;
          }
        }
        if (rec.projectKey !== projectKey) {
          rec.projectKey = projectKey;
          recChanged = true;
        }
        if (rec.projectName !== projectName) {
          rec.projectName = projectName;
          recChanged = true;
        }
        if (recChanged) {
          changed = true;
          this.markAgentDirty(rec.id);
        }
      }
    }
    // A truncated agent list could omit real sessions, so only remove absent agents from a full list.
    if (!truncated) {
      for (const id of Array.from(this.agents.keys())) {
        if (!snapById.has(id)) {
          this.agents.delete(id);
          this.dirty.delete(id);
          this.dirtyAgents.delete(id);
          this.removedAgents.add(id);
          changed = true;
        }
      }
    }

    const candidates = Array.from(this.agents.values())
      .filter((rec) => this.needsWork(rec))
      .sort((a, b) => {
        const dirtyA = this.dirty.has(a.id) ? 0 : 1;
        const dirtyB = this.dirty.has(b.id) ? 0 : 1;
        if (dirtyA !== dirtyB) return dirtyA - dirtyB;
        const freshA = a.fullyIndexed ? 1 : 0;
        const freshB = b.fullyIndexed ? 1 : 0;
        if (freshA !== freshB) return freshA - freshB;
        return compareIsoDesc(a.updatedAt, b.updatedAt);
      });

    let pagesFetched = 0;
    let totalChanged = changed;
    for (const rec of candidates) {
      if (pagesFetched > 0 && Date.now() >= deadline) break;
      if (pagesFetched >= this.maxPagesPerCall) break;
      const snap = snapById.get(rec.id);
      if (!snap) continue;
      try {
        const result = await this.pullAgent(paseo, snap, rec, deadline, this.maxPagesPerCall - pagesFetched);
        pagesFetched += result.pages;
        const hadError = rec.lastError !== null || rec.retryAfter !== null;
        rec.lastError = null;
        rec.retryAfter = null;
        if (result.changed || hadError) {
          totalChanged = true;
          this.markAgentDirty(rec.id);
        }
      } catch (error) {
        rec.lastError = error instanceof Error ? error.message : String(error);
        rec.retryAfter = Date.now() + ERROR_BACKOFF_MS;
        console.error("[session-hub] index agent " + rec.id + " failed: " + rec.lastError);
      }
    }

    this.lastSyncAt = new Date().toISOString();
    if (totalChanged) this.scheduleSave();
    return this.outcome(totalChanged);
  }

  private async pullAgent(
    paseo: PaseoLike,
    snap: AgentSnapshotLike,
    rec: AgentRecord,
    deadline: number,
    budgetPages: number,
  ): Promise<{ pages: number; changed: boolean }> {
    const timeline = paseo.agents.ref(snap.id).timeline;
    let pages = 0;
    let changed = false;
    const toolTypes = new Set<string>(rec.toolFileTypes);
    const tailRaw = await timeline.refetch({ direction: "tail", limit: this.pageSize });
    pages++;
    if (tailRaw?.error) throw new Error(typeof tailRaw.error === "string" ? tailRaw.error : "timeline error");
    const tail = applyTailPage(toSyncState(rec), tailRaw);
    if (tail.reset) toolTypes.clear();
    applySyncState(rec, tail.state);
    if (tail.changed || tail.reset) changed = true;
    collectToolFileTypes(tailRaw.entries, toolTypes);

    while (!rec.fullyIndexed && rec.olderCursor && pages < budgetPages && Date.now() < deadline) {
      const olderRaw = await timeline.refetch({ direction: "before", cursor: rec.olderCursor, limit: this.pageSize });
      pages++;
      if (olderRaw?.error) throw new Error(typeof olderRaw.error === "string" ? olderRaw.error : "timeline error");
      const older = applyOlderPage(toSyncState(rec), olderRaw);
      if (older.restart) toolTypes.clear();
      applySyncState(rec, older.state);
      if (older.changed || older.restart) changed = true;
      if (older.restart) break;
      collectToolFileTypes(olderRaw.entries, toolTypes);
    }

    const nextToolTypes = Array.from(toolTypes).sort();
    const nextFileTypes = mergeFileTypes(collectFileTypes(rec.messages), nextToolTypes);
    let mutated = changed;
    if (!sameStringArray(rec.toolFileTypes, nextToolTypes) || !sameStringArray(rec.fileTypes, nextFileTypes)) {
      rec.toolFileTypes = nextToolTypes;
      rec.fileTypes = nextFileTypes;
      mutated = true;
    }
    if (rec.fullyIndexed && !rec.olderCursor) {
      const nextUpdated = snap.updatedAt ?? null;
      const nextArchived = snap.archivedAt ?? null;
      if (rec.syncedUpdatedAt !== nextUpdated || rec.syncedArchivedAt !== nextArchived) mutated = true;
      rec.syncedUpdatedAt = nextUpdated;
      rec.syncedArchivedAt = nextArchived;
      rec.retryAfter = null;
      this.dirty.delete(rec.id);
    }
    return { pages, changed: mutated };
  }

  private outcome(changed: boolean): SyncOutcome {
    const stats = this.status();
    return {
      pending: stats.pending,
      totalAgents: stats.totalAgents,
      indexedAgents: stats.indexedAgents,
      totalMessages: stats.totalMessages,
      changed,
    };
  }

  status(): HubStats {
    const list = Array.from(this.agents.values());
    let pending = 0;
    let indexedAgents = 0;
    let totalMessages = 0;
    for (const rec of list) {
      if (this.needsWork(rec)) pending++;
      if (rec.fullyIndexed && !rec.olderCursor) indexedAgents++;
      totalMessages += rec.messages.length;
    }
    return { totalAgents: list.length, indexedAgents, totalMessages, pending, syncing: this.inFlightSyncs > 0, lastSyncAt: this.lastSyncAt };
  }

  private favoriteView(favorite: FavoriteRecord): FavoriteView {
    const rec = this.agents.get(favorite.agentId);
    return {
      agentId: favorite.agentId,
      title: rec ? displayTitle(rec) : favorite.titleSnapshot?.trim() || "未命名会话",
      cwd: rec?.cwd ?? null,
      project: rec ? projectNameOf(rec) : "",
      provider: rec?.provider ?? null,
      status: rec?.status ?? null,
      archived: Boolean(rec?.archivedAt),
      updatedAt: rec?.updatedAt ?? null,
      note: favorite.note,
      favoritedAt: favorite.createdAt,
      messageCount: rec?.messages.length ?? 0,
      lastUserMessageAt: rec?.lastUserMessageAt ?? null,
    };
  }

  listFavorites(): FavoriteView[] {
    return Array.from(this.favorites.values())
      .sort((a, b) => compareIsoDesc(a.updatedAt, b.updatedAt))
      .map((favorite) => this.favoriteView(favorite));
  }

  projects(): ProjectView[] {
    const map = new Map<string, ProjectView>();
    for (const rec of this.agents.values()) {
      const key = projectKeyOf(rec);
      if (!key) continue;
      const activity = activityTimestamp(rec);
      const existing = map.get(key);
      if (existing) {
        existing.sessionCount++;
        if (activity && (!existing.lastActiveAt || activity > existing.lastActiveAt)) existing.lastActiveAt = activity;
      } else {
        map.set(key, { key, name: projectNameOf(rec), cwd: rec.cwd, sessionCount: 1, lastActiveAt: activity });
      }
    }
    return Array.from(map.values()).sort((a, b) => compareIsoDesc(a.lastActiveAt, b.lastActiveAt) || a.name.localeCompare(b.name));
  }

  facets(): FacetsOutput {
    const homeDir = os.homedir();
    const directoryMap = new Map<string, DirectoryFacet>();
    const typeMap = new Map<string, FileTypeFacet>();
    for (const rec of this.agents.values()) {
      const activity = lastReplyInfo(rec).at ?? activityTimestamp(rec);
      if (rec.cwd) {
        const existing = directoryMap.get(rec.cwd);
        if (existing) {
          existing.sessionCount++;
          if (activity && (!existing.lastActiveAt || activity > existing.lastActiveAt)) existing.lastActiveAt = activity;
        } else {
          directoryMap.set(rec.cwd, {
            key: rec.cwd,
            label: displayDirectory(rec.cwd, homeDir),
            cwd: rec.cwd,
            sessionCount: 1,
            lastActiveAt: activity,
          });
        }
      }
      for (const type of rec.fileTypes) {
        const existing = typeMap.get(type);
        if (existing) {
          existing.sessionCount++;
          if (activity && (!existing.lastActiveAt || activity > existing.lastActiveAt)) existing.lastActiveAt = activity;
        } else {
          typeMap.set(type, { type, sessionCount: 1, lastActiveAt: activity });
        }
      }
    }
    return {
      directories: Array.from(directoryMap.values()).sort(
        (a, b) => compareIsoDesc(a.lastActiveAt, b.lastActiveAt) || a.label.localeCompare(b.label),
      ),
      fileTypes: Array.from(typeMap.values()).sort(
        (a, b) => b.sessionCount - a.sessionCount || a.type.localeCompare(b.type),
      ),
    };
  }

  forkSource(agentId: string): {
    title: string;
    cwd: string | null;
    workspaceId: string | null;
    messages: Array<{ role: "user" | "assistant"; text: string }>;
  } | null {
    const rec = this.agents.get(agentId);
    if (!rec) return null;
    return {
      title: displayTitle(rec),
      cwd: rec.cwd,
      workspaceId: rec.workspaceId,
      messages: rec.messages.map((message) => ({ role: message.role, text: message.text })),
    };
  }

  async setFavorite(agentId: string, note: string): Promise<FavoriteView> {
    const existing = this.favorites.get(agentId);
    const now = new Date().toISOString();
    const rec = this.agents.get(agentId);
    const cleanNote = note.trim();
    const favorite: FavoriteRecord = existing
      ? {
          ...existing,
          note: cleanNote,
          updatedAt: now,
          titleSnapshot: rec ? displayTitle(rec) : existing.titleSnapshot,
        }
      : {
          agentId,
          note: cleanNote,
          createdAt: now,
          updatedAt: now,
          titleSnapshot: rec ? displayTitle(rec) : null,
        };
    this.favorites.set(agentId, favorite);
    await this.queueFavoriteWrite();
    return this.favoriteView(favorite);
  }

  async removeFavorite(agentId: string): Promise<boolean> {
    const removed = this.favorites.delete(agentId);
    if (removed) await this.queueFavoriteWrite();
    return removed;
  }

  listSessions(input: SessionsInput): { totalSessions: number; tookMs: number; sessions: SessionSummary[] } {
    const started = Date.now();
    const days = input.days === undefined ? DEFAULT_SEARCH_DAYS : input.days;
    const sinceMs = days === null ? null : Date.now() - days * DAY_MS;
    const projectKeys = input.projects && input.projects.length > 0 ? input.projects : null;
    const directories = input.directories && input.directories.length > 0 ? input.directories : null;
    const fileTypes = input.fileTypes && input.fileTypes.length > 0 ? input.fileTypes : null;
    const limit = Math.min(200, Math.max(1, input.limit ?? 100));
    const rows: Array<{ session: SessionSummary; sortAt: string | null }> = [];
    for (const rec of this.agents.values()) {
      const favorite = this.favorites.get(rec.id);
      if (input.favoritesOnly && !favorite) continue;
      const projectKey = projectKeyOf(rec);
      if (projectKeys && (!projectKey || !projectKeys.includes(projectKey))) continue;
      if (directories && (!rec.cwd || !directories.includes(rec.cwd))) continue;
      if (fileTypes && !rec.fileTypes.some((type) => fileTypes.includes(type))) continue;
      if (sinceMs !== null) {
        const activity = activityTimestamp(rec);
        const activityMs = activity ? Date.parse(activity) : NaN;
        if (!Number.isFinite(activityMs) || activityMs < sinceMs) continue;
      }
      const reply = lastReplyInfo(rec);
      rows.push({
        sortAt: reply.at ?? rec.updatedAt,
        session: {
          agentId: rec.id,
          title: displayTitle(rec),
          cwd: rec.cwd,
          project: projectNameOf(rec),
          provider: rec.provider,
          status: rec.status,
          archived: Boolean(rec.archivedAt),
          updatedAt: rec.updatedAt,
          lastReplyAt: reply.at,
          lastReplyPreview: reply.preview,
          fileTypes: rec.fileTypes.slice(0, 24),
          favorited: Boolean(favorite),
          note: favorite?.note ?? "",
          messageCount: rec.messages.length,
        },
      });
    }
    rows.sort((a, b) => compareIsoDesc(a.sortAt, b.sortAt) || compareIsoDesc(a.session.updatedAt, b.session.updatedAt));
    return { totalSessions: rows.length, tookMs: Date.now() - started, sessions: rows.slice(0, limit).map((row) => row.session) };
  }

  search(input: SearchInput): SearchOutput {
    const started = Date.now();
    const days = input.days === undefined ? DEFAULT_SEARCH_DAYS : input.days;
    const sinceMs = days === null ? null : Date.now() - days * DAY_MS;
    const projectKeys = input.projects && input.projects.length > 0 ? input.projects : null;
    const directories = input.directories && input.directories.length > 0 ? input.directories : null;
    const fileTypes = input.fileTypes && input.fileTypes.length > 0 ? input.fileTypes : null;
    const docs = Array.from(this.agents.values()).map((rec) => {
      const favorite = this.favorites.get(rec.id);
      return {
        agentId: rec.id,
        title: rec.title ?? "",
        fallbackTitle: firstUserText(rec) || "未命名会话",
        cwd: rec.cwd,
        directory: rec.cwd,
        projectKey: projectKeyOf(rec),
        projectName: projectNameOf(rec),
        fileTypes: rec.fileTypes,
        activityAt: activityTimestamp(rec),
        provider: rec.provider,
        status: rec.status,
        archived: Boolean(rec.archivedAt),
        updatedAt: rec.updatedAt,
        note: favorite?.note ?? "",
        favorited: Boolean(favorite),
        messages: rec.messages,
      };
    });
    const result = searchDocs(docs, input.query, {
      favoritesOnly: input.favoritesOnly,
      limit: input.limit,
      sinceMs,
      projectKeys,
      directories,
      fileTypes,
    });
    return {
      query: input.query,
      terms: result.terms,
      totalSessions: result.totalSessions,
      tookMs: Date.now() - started,
      sessions: result.hits,
    };
  }

  private queueTemplateWrite(): Promise<void> {
    const payload = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), templates: this.templates });
    const write = this.templateWrites.then(() => atomicWrite(this.templatesPath, payload));
    this.templateWrites = write.catch(() => undefined);
    return write;
  }

  listTemplates(): TemplateRecord[] {
    return this.templates.slice();
  }

  async saveTemplate(input: { id?: string | null; title: string; text: string }): Promise<TemplateRecord> {
    const title = input.title.trim();
    const text = input.text.trim();
    if (!title) throw new Error("文案标题不能为空");
    if (!text) throw new Error("文案内容不能为空");
    const now = new Date().toISOString();
    let record: TemplateRecord;
    if (input.id) {
      const index = this.templates.findIndex((item) => item.id === input.id);
      if (index < 0) throw new Error("文案不存在");
      record = { ...this.templates[index]!, title, text, updatedAt: now };
      this.templates[index] = record;
    } else {
      record = { id: newTemplateId(), title, text, createdAt: now, updatedAt: now };
      this.templates.push(record);
    }
    await this.queueTemplateWrite();
    return record;
  }

  async removeTemplate(id: string): Promise<boolean> {
    const index = this.templates.findIndex((item) => item.id === id);
    if (index < 0) return false;
    this.templates.splice(index, 1);
    await this.queueTemplateWrite();
    return true;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      await this.syncChain;
    } catch {
      // ignore
    }
    try {
      await this.flushIndex();
    } catch {
      // ignore
    }
    try {
      await this.favoriteWrites;
    } catch {
      // ignore
    }
    try {
      await this.templateWrites;
    } catch {
      // ignore
    }
  }
}

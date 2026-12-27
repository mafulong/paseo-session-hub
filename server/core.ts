// Pure indexing, snippet, and search logic. No Paseo or Node imports so it can be unit tested
// and reused by the daemon-side hub.

export type MessageRole = "user" | "assistant";

export interface IndexedMessage {
  seq: number;
  role: MessageRole;
  text: string;
  ts: string | null;
}

export interface SearchableMessage extends IndexedMessage {
  /** Cached lowercased text for fast substring matching. */
  lower?: string;
}

export interface CursorState {
  epoch: string | null;
  maxSeq: number;
  fullyIndexed: boolean;
  olderCursor: { seq: number; epoch?: string } | null;
}

export interface SyncState extends CursorState {
  messages: IndexedMessage[];
}

export interface RawTimelineEntry {
  seqStart?: number;
  seqEnd?: number;
  timestamp?: string | null;
  item?: { type?: string; text?: unknown; [key: string]: unknown } | null;
}

export interface TimelinePage {
  epoch?: string | null;
  entries?: RawTimelineEntry[];
  hasOlder?: boolean;
  startCursor?: { seq: number; epoch?: string } | null;
  reset?: boolean;
  gap?: boolean;
  staleCursor?: boolean;
  retirements?: unknown[];
  window?: { maxSeq?: number } | null;
  error?: string | null;
}

export const MAX_INDEXED_MESSAGE_CHARS = 50000;
const SNIPPET_CONTEXT_BEFORE = 48;
const SNIPPET_MAX_LENGTH = 200;
const SNIPPET_MAX_HIGHLIGHTS = 24;
const MAX_SEARCH_TERMS = 12;

export interface MessageMatch {
  seq: number;
  role: MessageRole;
  snippet: string;
  highlights: Array<{ start: number; end: number }>;
  timestamp: string | null;
}

export interface SearchSessionHit {
  agentId: string;
  title: string;
  cwd: string | null;
  project: string;
  provider: string | null;
  status: string | null;
  archived: boolean;
  updatedAt: string | null;
  fileTypes: string[];
  favorited: boolean;
  note: string;
  matchCount: number;
  titleMatched: boolean;
  matches: MessageMatch[];
}

export interface SearchDocInput {
  agentId: string;
  title: string;
  fallbackTitle: string;
  cwd: string | null;
  directory: string | null;
  projectKey: string | null;
  projectName: string | null;
  fileTypes: string[];
  /** Latest message time of the session, falling back to lastUserMessageAt and updatedAt. */
  activityAt: string | null;
  provider: string | null;
  status: string | null;
  archived: boolean;
  updatedAt: string | null;
  note: string;
  favorited: boolean;
  messages: SearchableMessage[];
}

export const DEFAULT_SEARCH_DAYS = 3;
export const DAY_MS = 86400000;

export function emptyCursor(): CursorState {
  return { epoch: null, maxSeq: 0, fullyIndexed: false, olderCursor: null };
}

const KNOWN_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "json", "jsonc", "json5",
  "md", "mdx", "txt", "rst", "adoc", "vue", "svelte", "astro",
  "py", "pyi", "rb", "go", "rs", "java", "kt", "kts", "scala", "sc", "groovy", "gradle",
  "swift", "m", "mm", "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "cs", "fs", "php", "dart", "lua",
  "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "sql", "graphql", "gql", "proto", "prisma",
  "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "properties", "xml", "plist",
  "html", "htm", "xhtml", "css", "scss", "sass", "less", "styl",
  "csv", "tsv", "log", "lock", "diff", "patch", "jsonl", "ndjson", "wasm", "pyx", "pxd", "ipynb",
  "svg", "png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "avif", "pdf",
  "zip", "tar", "gz", "tgz", "bz2", "xz", "rar", "7z",
  "mp3", "wav", "flac", "ogg", "mp4", "mov", "webm", "avi", "mkv",
  "ttf", "otf", "woff", "woff2", "eot",
  "r", "jl", "ex", "exs", "erl", "hrl", "hs", "clj", "cljs", "cljc", "edn",
  "tf", "tfvars", "hcl", "nix", "zig", "nim", "v",
]);

/**
 * Extracts likely file extensions from message text (for example "src/app.ts" gives "ts").
 * URLs are ignored so domains and remote links do not create false types. Case-insensitive.
 */
export function extractFileTypes(text: string): string[] {
  if (!text) return [];
  const cleaned = text.replace(/https?:\/\/[^\s)"']+/g, " ");
  const found = new Set<string>();
  // Go module files have a language extension in their name rather than at the end.
  if (/\bgo\.(?:mod|sum)\b/i.test(cleaned)) found.add("go");
  const re = /\.([A-Za-z][A-Za-z0-9]{0,7})(?![A-Za-z0-9_])/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const ext = match[1]!.toLowerCase();
    if (KNOWN_FILE_EXTENSIONS.has(ext)) found.add(ext);
  }
  return Array.from(found).sort();
}

const TOOL_STRING_SCAN_LIMIT = 20000;

function scanToolValue(value: unknown, found: Set<string>, depth: number): void {
  if (depth > 7 || value == null) return;
  if (typeof value === "string") {
    const sample = value.length > TOOL_STRING_SCAN_LIMIT ? value.slice(0, TOOL_STRING_SCAN_LIMIT) : value;
    for (const type of extractFileTypes(sample)) found.add(type);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) scanToolValue(item, found, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) scanToolValue(item, found, depth + 1);
  }
}

/**
 * Collects file types referenced by tool call entries (file paths, commands, outputs). Tool call
 * content is still not part of the keyword search index; only extensions are extracted here.
 */
export function collectToolFileTypes(entries: ReadonlyArray<RawTimelineEntry> | undefined, found: Set<string>): void {
  if (!entries) return;
  for (const entry of entries) {
    const item = entry?.item;
    if (!item || item.type !== "tool_call") continue;
    scanToolValue(item, found, 0);
  }
}

export function collectFileTypes(messages: ReadonlyArray<{ text: string }>): string[] {
  const found = new Set<string>();
  for (const message of messages) {
    for (const type of extractFileTypes(message.text)) found.add(type);
  }
  return Array.from(found).sort();
}

export const MAX_FORK_CONTEXT_CHARS = 60000;

/**
 * Builds the chat_history text attachment Paseo uses for forked sessions. Earlier messages that
 * do not fit the budget are dropped and replaced by a marker, keeping the latest context.
 */
export function buildForkTranscript(
  title: string,
  cwd: string | null,
  messages: ReadonlyArray<{ role: MessageRole; text: string }>,
  maxChars: number = MAX_FORK_CONTEXT_CHARS,
): string {
  const header = ["Chat history from a previous Paseo session."];
  const cleanTitle = collapseWhitespace(title).slice(0, 200);
  if (cleanTitle) header.push("Source session: " + cleanTitle);
  if (cwd) header.push("Source directory: " + cwd);
  const prefix = "<chat-history-summary>\n" + header.join("\n") + "\n\n";
  const suffix = "\n</chat-history-summary>";
  const budget = Math.max(500, maxChars - prefix.length - suffix.length);
  const entries = messages
    .map((message) => ({
      text: (message.role === "user" ? "User: " : "Assistant: ") + collapseWhitespace(message.text),
    }))
    .filter((entry) => entry.text.length > 7);
  if (entries.length === 0) return prefix + "No chat history to display." + suffix;

  const omittedMarker = "[Earlier messages omitted]\n";
  const totalLength = entries.reduce((total, entry) => total + entry.text.length + 1, -1);
  let body: string;
  if (totalLength <= budget) {
    body = entries.map((entry) => entry.text).join("\n");
  } else {
    const selected: string[] = [];
    let remaining = budget - omittedMarker.length;
    for (let index = entries.length - 1; index >= 0; index--) {
      const text = entries[index]!.text;
      const size = text.length + (selected.length > 0 ? 1 : 0);
      if (size > remaining) {
        if (selected.length === 0 && remaining > 80) {
          const truncatedMarker = "\n[Message truncated]\n";
          const available = remaining - truncatedMarker.length;
          const head = Math.ceil(available / 2);
          selected.push(text.slice(0, head) + truncatedMarker + text.slice(-(available - head)));
        }
        break;
      }
      selected.push(text);
      remaining -= size;
    }
    body = omittedMarker + selected.reverse().join("\n");
  }
  return prefix + body + suffix;
}

export function projectNameFromCwd(cwd: string | null | undefined): string {
  if (!cwd) return "";
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return cwd;
  return parts[parts.length - 1] ?? cwd;
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function messageFromEntry(entry: RawTimelineEntry): IndexedMessage | null {
  const item = entry?.item;
  if (!item) return null;
  let role: MessageRole;
  if (item.type === "user_message") role = "user";
  else if (item.type === "assistant_message") role = "assistant";
  else return null;
  const raw = typeof item.text === "string" ? item.text : "";
  if (!raw.trim()) return null;
  const text = raw.length > MAX_INDEXED_MESSAGE_CHARS ? raw.slice(0, MAX_INDEXED_MESSAGE_CHARS) : raw;
  const seq = typeof entry.seqStart === "number" ? entry.seqStart : typeof entry.seqEnd === "number" ? entry.seqEnd : -1;
  if (seq < 0) return null;
  return { seq, role, text, ts: typeof entry.timestamp === "string" ? entry.timestamp : null };
}

function maxSeqOfEntries(entries: RawTimelineEntry[]): number {
  let max = 0;
  for (const entry of entries) {
    const value = typeof entry?.seqEnd === "number" ? entry.seqEnd : typeof entry?.seqStart === "number" ? entry.seqStart : 0;
    if (value > max) max = value;
  }
  return max;
}

function sortBySeq(messages: IndexedMessage[]): IndexedMessage[] {
  return messages.slice().sort((a, b) => a.seq - b.seq);
}

/**
 * Applies the newest timeline page. A changed epoch, reset, gap, stale cursor, retirement, or a
 * shrunk sequence window means the local copy is stale and is rebuilt from this page.
 */
export function applyTailPage(state: SyncState, page: TimelinePage): { state: SyncState; reset: boolean; changed: boolean } {
  const entries = Array.isArray(page.entries) ? page.entries : [];
  const rawEpoch = typeof page.epoch === "string" && page.epoch.length > 0 ? page.epoch : null;
  const nextEpoch = rawEpoch ?? state.epoch;
  const retired = Array.isArray(page.retirements) && page.retirements.length > 0;
  const windowMax = typeof page.window?.maxSeq === "number" ? page.window.maxSeq : null;
  const epochChanged = state.epoch !== null && rawEpoch !== null && rawEpoch !== state.epoch;
  const reset =
    state.epoch !== null &&
    (epochChanged ||
      page.reset === true ||
      page.gap === true ||
      page.staleCursor === true ||
      retired ||
      (windowMax !== null && windowMax < state.maxSeq));

  let messages: IndexedMessage[] = reset ? [] : state.messages;
  let maxSeq = reset ? 0 : state.maxSeq;
  let fullyIndexed = reset ? false : state.fullyIndexed;
  let olderCursor = reset ? null : state.olderCursor;

  const filterAfter = reset || state.epoch === null ? 0 : maxSeq;
  const seen = new Set<number>(messages.map((m) => m.seq));
  let added = 0;
  for (const entry of entries) {
    const end = typeof entry?.seqEnd === "number" ? entry.seqEnd : typeof entry?.seqStart === "number" ? entry.seqStart : 0;
    if (end <= filterAfter) continue;
    const message = messageFromEntry(entry);
    if (message && !seen.has(message.seq)) {
      seen.add(message.seq);
      messages = messages === state.messages ? messages.slice() : messages;
      messages.push(message);
      added++;
    }
  }
  const newMax = Math.max(maxSeq, maxSeqOfEntries(entries));
  const maxSeqChanged = newMax !== maxSeq;
  maxSeq = newMax;

  if (state.epoch === null || reset) {
    if (page.hasOlder && page.startCursor) {
      olderCursor = { seq: page.startCursor.seq, epoch: page.startCursor.epoch };
      fullyIndexed = false;
    } else {
      olderCursor = null;
      fullyIndexed = true;
    }
  } else if (!fullyIndexed && !olderCursor) {
    if (page.hasOlder && page.startCursor) {
      olderCursor = { seq: page.startCursor.seq, epoch: page.startCursor.epoch };
    } else {
      fullyIndexed = true;
    }
  }

  if (added > 0) messages = sortBySeq(messages);
  const cursorChanged =
    reset ||
    state.epoch !== nextEpoch ||
    state.maxSeq !== maxSeq ||
    state.fullyIndexed !== fullyIndexed ||
    (state.olderCursor?.seq ?? null) !== (olderCursor?.seq ?? null) ||
    maxSeqChanged;

  return {
    state: { epoch: nextEpoch, maxSeq, fullyIndexed, olderCursor, messages },
    reset,
    changed: added > 0 || cursorChanged || reset,
  };
}

/** Applies one older page while backfilling history backwards from the tail. */
export function applyOlderPage(state: SyncState, page: TimelinePage): { state: SyncState; restart: boolean; changed: boolean } {
  const entries = Array.isArray(page.entries) ? page.entries : [];
  const rawEpoch = typeof page.epoch === "string" && page.epoch.length > 0 ? page.epoch : null;
  const mismatch =
    (rawEpoch !== null && state.epoch !== null && rawEpoch !== state.epoch) ||
    page.reset === true ||
    page.gap === true ||
    page.staleCursor === true ||
    (Array.isArray(page.retirements) && page.retirements.length > 0);
  if (mismatch) {
    return {
      state: { ...emptyCursor(), epoch: rawEpoch ?? state.epoch, messages: [] },
      restart: true,
      changed: true,
    };
  }

  const seen = new Set<number>(state.messages.map((m) => m.seq));
  let messages: IndexedMessage[] = state.messages;
  let added = 0;
  for (const entry of entries) {
    const message = messageFromEntry(entry);
    if (message && !seen.has(message.seq)) {
      seen.add(message.seq);
      messages = messages === state.messages ? messages.slice() : messages;
      messages.push(message);
      added++;
    }
  }
  if (added > 0) messages = sortBySeq(messages);

  let olderCursor = state.olderCursor;
  let fullyIndexed = state.fullyIndexed;
  if (page.hasOlder && page.startCursor) {
    olderCursor = { seq: page.startCursor.seq, epoch: page.startCursor.epoch };
  } else {
    olderCursor = null;
    fullyIndexed = true;
  }
  const changed =
    added > 0 ||
    (olderCursor?.seq ?? null) !== (state.olderCursor?.seq ?? null) ||
    fullyIndexed !== state.fullyIndexed;
  return { state: { ...state, olderCursor, fullyIndexed, messages }, restart: false, changed };
}

export function splitTerms(query: string): string[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length > 0);
  return Array.from(new Set(terms)).slice(0, MAX_SEARCH_TERMS);
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Builds a small snippet around the first match and returns highlight ranges relative to it. */
export function buildSnippet(text: string, terms: string[]): { snippet: string; highlights: Array<{ start: number; end: number }> } {
  const length = text.length;
  if (length === 0) return { snippet: "", highlights: [] };
  let firstIndex = -1;
  for (const term of terms) {
    if (!term) continue;
    const match = new RegExp(escapeRegExp(term), "i").exec(text);
    if (match && (firstIndex < 0 || match.index < firstIndex)) firstIndex = match.index;
  }
  let start = firstIndex > SNIPPET_CONTEXT_BEFORE ? firstIndex - SNIPPET_CONTEXT_BEFORE : 0;
  let end = Math.min(length, start + SNIPPET_MAX_LENGTH);
  if (end === length && length - start < SNIPPET_MAX_LENGTH) start = Math.max(0, length - SNIPPET_MAX_LENGTH);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < length ? "…" : "";
  const snippet = prefix + text.slice(start, end) + suffix;

  const ranges: Array<{ start: number; end: number }> = [];
  for (const term of terms) {
    if (!term) continue;
    const re = new RegExp(escapeRegExp(term), "gi");
    let match: RegExpExecArray | null;
    let guard = 0;
    while ((match = re.exec(snippet)) !== null && guard < 100) {
      guard++;
      if (match[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      if (range.end > last.end) last.end = range.end;
    } else {
      merged.push({ ...range });
    }
  }
  return { snippet, highlights: merged.slice(0, SNIPPET_MAX_HIGHLIGHTS) };
}

function compareTimeDesc(a: string | null, b: string | null): number {
  const av = a ?? "";
  const bv = b ?? "";
  if (av === bv) return 0;
  return av < bv ? 1 : -1;
}

/**
 * Full-text search across sessions. Every whitespace-separated term must appear somewhere in the
 * session (title, note, or a message). Matching messages are ranked and at most three snippets are
 * returned per session so the result list stays small.
 */
export function searchDocs(
  docs: SearchDocInput[],
  query: string,
  options: {
    favoritesOnly?: boolean;
    limit?: number;
    sinceMs?: number | null;
    projectKeys?: string[] | null;
    directories?: string[] | null;
    fileTypes?: string[] | null;
  } = {},
): { terms: string[]; hits: SearchSessionHit[]; totalSessions: number } {
  const terms = splitTerms(query);
  if (terms.length === 0) return { terms, hits: [], totalSessions: 0 };
  const limit = options.limit ?? 50;
  const sinceMs = typeof options.sinceMs === "number" ? options.sinceMs : null;
  const projectKeys = options.projectKeys && options.projectKeys.length > 0 ? options.projectKeys : null;
  const directories = options.directories && options.directories.length > 0 ? options.directories : null;
  const fileTypes = options.fileTypes && options.fileTypes.length > 0 ? options.fileTypes : null;
  const scored: Array<{ score: number; hit: SearchSessionHit }> = [];

  for (const doc of docs) {
    if (options.favoritesOnly && !doc.favorited) continue;
    if (projectKeys && (!doc.projectKey || !projectKeys.includes(doc.projectKey))) continue;
    if (directories && (!doc.directory || !directories.includes(doc.directory))) continue;
    if (fileTypes && !doc.fileTypes.some((type) => fileTypes.includes(type))) continue;
    if (sinceMs !== null) {
      const activity = doc.activityAt ? Date.parse(doc.activityAt) : NaN;
      if (!Number.isFinite(activity) || activity < sinceMs) continue;
    }
    const title = (doc.title || doc.fallbackTitle || "").trim();
    const titleLower = title.toLowerCase();
    const noteLower = doc.note.toLowerCase();
    const found = new Array<boolean>(terms.length).fill(false);
    let titleHits = 0;
    let noteHits = 0;
    for (let i = 0; i < terms.length; i++) {
      const term = terms[i]!;
      if (titleLower.includes(term)) {
        titleHits++;
        found[i] = true;
      }
      if (noteLower.includes(term)) {
        noteHits++;
        found[i] = true;
      }
    }

    const candidates: Array<{ message: SearchableMessage; all: boolean }> = [];
    let anyCount = 0;
    let allCount = 0;
    for (const message of doc.messages) {
      const lower = message.lower ?? message.text.toLowerCase();
      let matched = 0;
      if (lower.length > 0) {
        for (let i = 0; i < terms.length; i++) {
          if (lower.includes(terms[i]!)) {
            matched++;
            found[i] = true;
          }
        }
      }
      if (matched > 0) {
        anyCount++;
        const isAll = matched === terms.length;
        if (isAll) allCount++;
        candidates.push({ message, all: isAll });
      }
    }
    if (!found.every(Boolean)) continue;

    let chosen = candidates.filter((c) => c.all).sort((a, b) => b.message.seq - a.message.seq);
    if (chosen.length === 0) chosen = candidates.slice().sort((a, b) => b.message.seq - a.message.seq);
    const matches: MessageMatch[] = chosen.slice(0, 3).map(({ message }) => {
      const { snippet, highlights } = buildSnippet(message.text, terms);
      return { seq: message.seq, role: message.role, snippet, highlights, timestamp: message.ts };
    });

    const matchCount = allCount > 0 ? allCount : anyCount;
    const score =
      titleHits * 30 +
      noteHits * 15 +
      Math.min(allCount, 12) * 5 +
      Math.min(anyCount, 30) +
      (matchCount > 0 ? 2 : 0);
    scored.push({
      score,
      hit: {
        agentId: doc.agentId,
        title: title || "未命名会话",
        cwd: doc.cwd,
        project: doc.projectName?.trim() || projectNameFromCwd(doc.cwd),
        provider: doc.provider,
        status: doc.status,
        archived: doc.archived,
        updatedAt: doc.updatedAt,
        fileTypes: doc.fileTypes.slice(0, 24),
        favorited: doc.favorited,
        note: doc.note,
        matchCount,
        titleMatched: titleHits > 0,
        matches,
      },
    });
  }

  scored.sort((a, b) => b.score - a.score || compareTimeDesc(a.hit.updatedAt, b.hit.updatedAt));
  return { terms, hits: scored.slice(0, limit).map((entry) => entry.hit), totalSessions: scored.length };
}

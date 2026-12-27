import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { SessionHub, type AgentSnapshotLike, type PaseoLike } from "../server/hub";
import type { RawTimelineEntry, TimelinePage } from "../server/core";

const DAY_MS = 86400000;

function shardFile(dir: string, id: string): string {
  return path.join(dir, "agents", encodeURIComponent(id).replace(/\./g, "%2E") + ".json.gz");
}
// Every message without an explicit timestamp is 10 days old, so default (3 day) and 7 day windows
// exclude it while a 30 day window includes it.
const OLD_BASE_MS = Date.now() - 10 * DAY_MS;

interface FakeMessage {
  seq: number;
  role: "user" | "assistant" | "tool";
  text: string;
  ts?: string;
}

function toRaw(list: FakeMessage[]): RawTimelineEntry[] {
  return list.map((message) => ({
    seqStart: message.seq,
    seqEnd: message.seq,
    timestamp: message.ts ?? new Date(OLD_BASE_MS + message.seq * 1000).toISOString(),
    item:
      message.role === "tool"
        ? {
            type: "tool_call",
            callId: "call-" + message.seq,
            name: "read",
            status: "completed",
            error: null,
            detail: { type: "read", filePath: message.text.trim() },
          }
        : { type: message.role === "user" ? "user_message" : "assistant_message", text: message.text },
  }));
}

class FakeTimeline {
  epoch = "epoch-1";
  entries: FakeMessage[] = [];
  error: string | null = null;
  nextReset = false;
  nextGap = false;

  setConversation(epoch: string, messages: Array<{ role: "user" | "assistant" | "tool"; text: string; ts?: string }>): void {
    this.epoch = epoch;
    this.entries = messages.map((message, index) => ({
      seq: index + 1,
      role: message.role,
      text: message.text,
      ...(message.ts ? { ts: message.ts } : {}),
    }));
  }

  append(role: "user" | "assistant" | "tool", text: string, ts?: string): void {
    const last = this.entries[this.entries.length - 1];
    this.entries.push({ seq: (last?.seq ?? 0) + 1, role, text, ...(ts ? { ts } : {}) });
  }

  refetch(options?: unknown): Promise<TimelinePage> {
    const opts = (options ?? {}) as { direction?: string; cursor?: { seq?: number } | null; limit?: number };
    const limit = opts.limit && opts.limit > 0 ? opts.limit : 200;
    const direction = opts.direction ?? "tail";
    if (this.error) return Promise.resolve({ error: this.error });
    const reset = this.nextReset;
    const gap = this.nextGap;
    this.nextReset = false;
    this.nextGap = false;

    if (direction === "tail") {
      const slice = this.entries.slice(-limit);
      const maxSeq = this.entries.length > 0 ? this.entries[this.entries.length - 1]!.seq : 0;
      return Promise.resolve({
        epoch: this.epoch,
        entries: toRaw(slice),
        hasOlder: this.entries.length > slice.length,
        startCursor: slice.length > 0 ? { seq: slice[0]!.seq, epoch: this.epoch } : null,
        window: { maxSeq },
        reset,
        gap,
        staleCursor: false,
        retirements: [],
        error: null,
      });
    }

    const cursorSeq = opts.cursor?.seq ?? 0;
    const older = this.entries.filter((message) => message.seq < cursorSeq);
    const slice = older.slice(-limit);
    return Promise.resolve({
      epoch: this.epoch,
      entries: toRaw(slice),
      hasOlder: older.length > slice.length,
      startCursor: slice.length > 0 ? { seq: slice[0]!.seq, epoch: this.epoch } : null,
      window: { maxSeq: this.entries.length > 0 ? this.entries[this.entries.length - 1]!.seq : 0 },
      reset: false,
      gap: false,
      staleCursor: false,
      retirements: [],
      error: null,
    });
  }
}

class FakeHost implements PaseoLike {
  readonly records = new Map<string, { snap: AgentSnapshotLike; timeline: FakeTimeline }>();

  constructor() {
    this.agents = {
      list: async () => ({
        entries: Array.from(this.records.values()).map((record) => ({
          agent: { ...record.snap },
          project: { projectKey: "pk-" + record.snap.id, projectName: "proj-" + record.snap.id },
        })),
        pageInfo: { hasMore: false, nextCursor: null },
      }),
      ref: (id: string) => {
        const record = this.records.get(id);
        if (!record) throw new Error("unknown agent " + id);
        return { timeline: { refetch: (options?: unknown) => record.timeline.refetch(options) } };
      },
    };
  }

  readonly agents: PaseoLike["agents"];

  addAgent(id: string, title: string, messages: Array<{ role: "user" | "assistant" | "tool"; text: string; ts?: string }>): FakeTimeline {
    const timeline = new FakeTimeline();
    timeline.setConversation("epoch-1", messages);
    this.records.set(id, {
      snap: {
        id,
        title,
        cwd: "/work/" + id,
        workspaceId: "wks-" + id,
        provider: "claude",
        status: "idle",
        archivedAt: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
        lastUserMessageAt: null,
      },
      timeline,
    });
    return timeline;
  }

  touch(id: string, updatedAt: string): void {
    const record = this.records.get(id);
    if (record) record.snap.updatedAt = updatedAt;
  }

  removeAgent(id: string): void {
    this.records.delete(id);
  }
}

async function syncAll(host: FakeHost, hub: SessionHub, maxRounds = 60) {
  let last = await hub.sync(host, { budgetMs: 5000 });
  let rounds = 1;
  while (last.pending > 0 && rounds < maxRounds) {
    last = await hub.sync(host, { budgetMs: 5000 });
    rounds++;
  }
  assert.equal(last.pending, 0, "sync did not settle after " + rounds + " rounds");
  return last;
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-hub-test-"));
  try {
    const host = new FakeHost();
    const timelineA = host.addAgent("agent-a", "部署 Nginx 服务", [
      { role: "user", text: "帮我部署这个服务到生产环境，涉及 deploy/nginx.conf 和 src/app.ts" },
      { role: "assistant", text: "好的，先检查 Kubernetes 配置和 deployment 文件。" },
      { role: "user", text: "记得备份数据库" },
      { role: "assistant", text: "数据库备份脚本已生成，包含 mysqldump 命令" },
      { role: "user", text: "最后跑一下测试" },
      { role: "user", text: "共享关键词 sharedword 用于多项目过滤" },
    ]);
    host.addAgent("agent-b", "学习 Rust", [
      { role: "user", text: "解释一下所有权（参考 notes.md）" },
      { role: "assistant", text: "所有权是 Rust 的核心概念。" },
      { role: "user", text: "另一个 sharedword 仅用于过滤测试" },
      { role: "tool", text: "cmd/server/main.go" },
    ]);

    const hub = new SessionHub({ dataDir: dir, pageSize: 2, maxPagesPerCall: 2 });
    // tiny pages force multi-round backfill through several RPC-sized budgets
    let out = await hub.sync(host, { budgetMs: 5000 });
    assert.ok(out.pending > 0, "first small budget call should leave pending work");
    out = await syncAll(host, hub);
    assert.equal(out.totalAgents, 2);
    assert.equal(out.indexedAgents, 2);
    assert.equal(out.totalMessages, 9);

    const forkSource = hub.forkSource("agent-a");
    assert.ok(forkSource);
    assert.equal(forkSource!.title, "部署 Nginx 服务");
    assert.equal(forkSource!.cwd, "/work/agent-a");
    assert.equal(forkSource!.workspaceId, "wks-agent-a");
    assert.equal(forkSource!.messages.length, 6);
    assert.equal(forkSource!.messages[0]!.role, "user");
    assert.ok(forkSource!.messages[0]!.text.includes("nginx.conf"));
    assert.equal(hub.forkSource("missing-agent"), null);

    // The index is stored as one gzipped shard per session under agents/.
    await hub.flush();
    assert.equal(fs.existsSync(shardFile(dir, "agent-a")), true);
    assert.equal(fs.existsSync(shardFile(dir, "agent-b")), true);
    assert.equal(fs.existsSync(path.join(dir, "index.json")), false);
    const agentAShardText = gunzipSync(fs.readFileSync(shardFile(dir, "agent-a"))).toString("utf8");
    assert.ok(agentAShardText.includes("帮我部署这个服务"));
    const agentAShardJson = JSON.parse(agentAShardText) as { version: number; agent: { id: string } };
    assert.equal(agentAShardJson.version, 2);
    assert.equal(agentAShardJson.agent.id, "agent-a");

    // Default search window is 3 days; every message is 10 days old, so nothing matches yet.
    assert.equal(hub.search({ query: "数据库" }).totalSessions, 0);
    // Without a time limit the indexed conversation is searchable.
    const cn = hub.search({ query: "数据库", days: null });
    assert.equal(cn.totalSessions, 1);
    assert.equal(cn.sessions[0]!.agentId, "agent-a");
    assert.equal(cn.sessions[0]!.project, "proj-agent-a");
    const matched = cn.sessions[0]!.matches.find((m) => m.snippet.includes("数据库"));
    assert.ok(matched, "expected a matching snippet");
    for (const range of matched!.highlights) {
      assert.equal(matched!.snippet.slice(range.start, range.end), "数据库");
    }

    // Time window boundaries: 7 days excludes the 10 day old session, 30 days includes it.
    assert.equal(hub.search({ query: "数据库", days: 7 }).totalSessions, 0);
    assert.equal(hub.search({ query: "数据库", days: 30 }).totalSessions, 1);

    // Case-insensitive English and title matching
    const kube = hub.search({ query: "kubernetes", days: null });
    assert.equal(kube.totalSessions, 1);
    assert.equal(kube.sessions[0]!.agentId, "agent-a");
    const nginx = hub.search({ query: "NGINX", days: null });
    assert.equal(nginx.totalSessions, 1);
    assert.equal(nginx.sessions[0]!.titleMatched, true);

    // Terms are ANDed across the whole session
    assert.equal(hub.search({ query: "所有权 核心", days: null }).totalSessions, 1);
    assert.equal(hub.search({ query: "所有权 mysqldump", days: null }).totalSessions, 0);

    // Project filter: no selection includes both, one key keeps one, several keys keep both.
    assert.equal(hub.search({ query: "sharedword", days: null }).totalSessions, 2);
    const onlyA = hub.search({ query: "sharedword", days: null, projects: ["pk-agent-a"] });
    assert.equal(onlyA.totalSessions, 1);
    assert.equal(onlyA.sessions[0]!.agentId, "agent-a");
    const onlyB = hub.search({ query: "sharedword", days: null, projects: ["pk-agent-b"] });
    assert.equal(onlyB.totalSessions, 1);
    assert.equal(onlyB.sessions[0]!.agentId, "agent-b");
    assert.equal(hub.search({ query: "sharedword", days: null, projects: ["pk-agent-a", "pk-agent-b"] }).totalSessions, 2);
    assert.equal(hub.search({ query: "sharedword", days: null, projects: ["pk-agent-a", "pk-agent-c"] }).totalSessions, 1);
    assert.equal(hub.search({ query: "sharedword", days: null, projects: ["pk-agent-c"] }).totalSessions, 0);
    const projects = hub.projects();
    assert.deepEqual(projects.map((project) => project.key).sort(), ["pk-agent-a", "pk-agent-b"]);
    assert.equal(projects.find((project) => project.key === "pk-agent-a")!.sessionCount, 1);
    assert.ok(projects.find((project) => project.key === "pk-agent-a")!.lastActiveAt! > projects.find((project) => project.key === "pk-agent-b")!.lastActiveAt!);

    // Directory and file type filters plus facets
    assert.deepEqual(hub.listSessions({ days: null }).sessions.find((item) => item.agentId === "agent-a")!.fileTypes, ["conf", "ts"]);
    // Message text gives readme markdown; the tool call references a .go file even though no message mentions it.
    assert.deepEqual(hub.listSessions({ days: null }).sessions.find((item) => item.agentId === "agent-b")!.fileTypes, ["go", "md"]);
    assert.deepEqual(hub.search({ query: "sharedword", days: null, fileTypes: ["go"] }).sessions.map((s) => s.agentId), ["agent-b"]);
    assert.deepEqual(hub.search({ query: "sharedword", days: null, fileTypes: ["md"] }).sessions.map((s) => s.agentId), ["agent-b"]);
    assert.deepEqual(hub.search({ query: "sharedword", days: null, fileTypes: ["ts", "md"] }).sessions.map((s) => s.agentId).sort(), ["agent-a", "agent-b"]);
    assert.deepEqual(hub.search({ query: "sharedword", days: null, directories: ["/work/agent-a"] }).sessions.map((s) => s.agentId), ["agent-a"]);
    assert.equal(hub.search({ query: "sharedword", days: null, directories: ["/work/none"] }).totalSessions, 0);
    assert.deepEqual(hub.search({ query: "sharedword", days: 30, directories: ["/work/agent-b"], fileTypes: ["md"] }).sessions.map((s) => s.agentId), ["agent-b"]);
    assert.equal(hub.search({ query: "sharedword", days: 7, directories: ["/work/agent-b"], fileTypes: ["md"] }).totalSessions, 0);
    assert.deepEqual(hub.listSessions({ days: null, directories: ["/work/agent-b"] }).sessions.map((s) => s.agentId), ["agent-b"]);
    assert.deepEqual(hub.listSessions({ days: null, fileTypes: ["conf"] }).sessions.map((s) => s.agentId), ["agent-a"]);
    assert.equal(hub.listSessions({ days: 7, fileTypes: ["ts"] }).totalSessions, 0);
    const facets = hub.facets();
    assert.deepEqual(facets.directories.map((d) => d.key).sort(), ["/work/agent-a", "/work/agent-b"]);
    assert.ok(facets.directories.every((d) => d.sessionCount === 1));
    assert.equal(facets.directories.find((d) => d.key === "/work/agent-a")!.label, "/work/agent-a");
    assert.deepEqual(facets.fileTypes.map((t) => t.type).sort(), ["conf", "go", "md", "ts"]);
    assert.equal(facets.fileTypes.find((t) => t.type === "ts")!.sessionCount, 1);

    // Favorites and note search
    const saved = await hub.setFavorite("agent-a", "上线部署方案");
    assert.equal(saved.note, "上线部署方案");
    assert.equal(saved.title, "部署 Nginx 服务");
    assert.equal(saved.project, "proj-agent-a");
    assert.equal(saved.messageCount, 6);
    assert.equal(hub.listFavorites().length, 1);
    const noteHit = hub.search({ query: "上线部署", days: null });
    assert.equal(noteHit.totalSessions, 1);
    assert.equal(noteHit.sessions[0]!.favorited, true);
    assert.equal(hub.search({ query: "rust", favoritesOnly: true, days: null }).totalSessions, 0);
    assert.equal(hub.search({ query: "nginx", favoritesOnly: true, days: null }).totalSessions, 1);

    // Incremental update with a recent message: only the new message is added, and the session
    // now falls inside the default 3 day window for all of its messages.
    const agentBBytesBefore = fs.readFileSync(shardFile(dir, "agent-b"));
    const agentBBefore = fs.statSync(shardFile(dir, "agent-b"));
    await new Promise((resolve) => setTimeout(resolve, 25));
    const oneHourAgo = new Date(Date.now() - 3600000).toISOString();
    timelineA.append("assistant", "这是增量追加的消息，含有关键词 zonkify", oneHourAgo);
    host.touch("agent-a", new Date().toISOString());
    out = await syncAll(host, hub);
    assert.equal(out.totalMessages, 10);
    await hub.flush();
    // Only the changed session's shard is rewritten; the untouched shard keeps its bytes and mtime.
    assert.equal(fs.statSync(shardFile(dir, "agent-b")).mtimeMs, agentBBefore.mtimeMs);
    assert.deepEqual(fs.readFileSync(shardFile(dir, "agent-b")), agentBBytesBefore);
    assert.ok(gunzipSync(fs.readFileSync(shardFile(dir, "agent-a"))).toString("utf8").includes("zonkify"));
    assert.equal(hub.search({ query: "zonkify" }).totalSessions, 1);
    assert.equal(hub.search({ query: "数据库" }).totalSessions, 1);
    // The 10 day old agent-b session stays outside the default window until it is widened.
    assert.equal(hub.search({ query: "所有权" }).totalSessions, 0);
    assert.equal(hub.search({ query: "所有权", days: 7 }).totalSessions, 0);
    assert.equal(hub.search({ query: "所有权", days: 30 }).totalSessions, 1);
    // Project filter combines with the time window.
    assert.equal(hub.search({ query: "sharedword" }).totalSessions, 1);
    assert.equal(hub.search({ query: "sharedword", projects: ["pk-agent-b"] }).totalSessions, 0);
    assert.equal(hub.search({ query: "sharedword", projects: ["pk-agent-b"], days: 30 }).totalSessions, 1);

    // Session listing (empty search): sorted by last assistant reply, filtered by time/project/favorites
    const listedDefault = hub.listSessions({});
    assert.equal(listedDefault.totalSessions, 1);
    assert.equal(listedDefault.sessions[0]!.agentId, "agent-a");
    assert.equal(listedDefault.sessions[0]!.lastReplyAt, oneHourAgo);
    assert.ok(listedDefault.sessions[0]!.lastReplyPreview!.includes("zonkify"));
    assert.equal(listedDefault.sessions[0]!.favorited, true);
    assert.equal(listedDefault.sessions[0]!.note, "上线部署方案");
    assert.equal(listedDefault.sessions[0]!.messageCount, 7);
    const listedAll = hub.listSessions({ days: null });
    assert.equal(listedAll.totalSessions, 2);
    assert.deepEqual(listedAll.sessions.map((item) => item.agentId), ["agent-a", "agent-b"]);
    assert.ok(listedAll.sessions[1]!.lastReplyAt! < listedAll.sessions[0]!.lastReplyAt!);
    assert.equal(listedAll.sessions[1]!.title, "学习 Rust");
    assert.equal(listedAll.sessions[1]!.project, "proj-agent-b");
    // Preview comes from the latest assistant message, not the trailing user message.
    assert.equal(listedAll.sessions[1]!.lastReplyPreview, "所有权是 Rust 的核心概念。");
    assert.equal(hub.listSessions({ days: 30 }).totalSessions, 2);
    assert.equal(hub.listSessions({ days: 7 }).totalSessions, 1);
    assert.deepEqual(hub.listSessions({ days: null, projects: ["pk-agent-b"] }).sessions.map((item) => item.agentId), ["agent-b"]);
    assert.deepEqual(hub.listSessions({ days: null, favoritesOnly: true }).sessions.map((item) => item.agentId), ["agent-a"]);
    const listedLimit = hub.listSessions({ days: null, limit: 1 });
    assert.equal(listedLimit.totalSessions, 2);
    assert.equal(listedLimit.sessions.length, 1);
    assert.equal(listedLimit.sessions[0]!.agentId, "agent-a");

    // Persistence across reload
    await hub.close();
    const reloaded = new SessionHub({ dataDir: dir, pageSize: 2, maxPagesPerCall: 2 });
    assert.equal(reloaded.search({ query: "zonkify" }).totalSessions, 1);
    assert.equal(reloaded.listFavorites().length, 1);
    assert.equal(reloaded.listFavorites()[0]!.note, "上线部署方案");
    assert.equal(reloaded.status().totalMessages, 10);
    assert.deepEqual(reloaded.projects().map((project) => project.key).sort(), ["pk-agent-a", "pk-agent-b"]);
    // Unchanged agents need no work after reload
    const idle = await reloaded.sync(host, { budgetMs: 5000 });
    assert.equal(idle.pending, 0);

    // Epoch change rebuilds that session
    const timelineB = host.records.get("agent-b")!.timeline;
    timelineB.setConversation("epoch-2", [{ role: "user", text: "完全新的对话 quuxword" }]);
    host.touch("agent-b", "2026-01-03T00:00:00.000Z");
    await syncAll(host, reloaded);
    assert.equal(reloaded.search({ query: "所有权", days: null }).totalSessions, 0);
    assert.equal(reloaded.search({ query: "quuxword", days: null }).totalSessions, 1);
    assert.equal(reloaded.search({ query: "quuxword" }).totalSessions, 0);
    // A session without an assistant reply falls back to activity time and has no preview.
    const agentBListed = reloaded.listSessions({ days: null }).sessions.find((item) => item.agentId === "agent-b")!;
    assert.equal(agentBListed.lastReplyPreview, null);
    assert.ok(agentBListed.lastReplyAt);

    // Rewind within the same epoch (smaller window) rebuilds that session
    const timelineC = host.addAgent("agent-c", "回滚测试", [
      { role: "user", text: "第一条内容" },
      { role: "assistant", text: "第二条内容 oldtoken" },
    ]);
    await syncAll(host, reloaded);
    assert.equal(reloaded.search({ query: "oldtoken", days: null }).totalSessions, 1);
    timelineC.entries = timelineC.entries.slice(0, 1);
    host.touch("agent-c", "2026-01-04T00:00:00.000Z");
    await syncAll(host, reloaded);
    assert.equal(reloaded.search({ query: "oldtoken", days: null }).totalSessions, 0);
    assert.equal(reloaded.search({ query: "第一条内容", days: null }).totalSessions, 1);

    // An explicit reset flag rebuilds too
    timelineC.append("assistant", "第三条 resetmarker");
    host.touch("agent-c", "2026-01-05T00:00:00.000Z");
    await syncAll(host, reloaded);
    assert.equal(reloaded.search({ query: "resetmarker", days: null }).totalSessions, 1);
    timelineC.nextReset = true;
    timelineC.entries = [{ seq: 1, role: "assistant", text: "重置之后的内容 onlyafterreset" }];
    host.touch("agent-c", "2026-01-06T00:00:00.000Z");
    await syncAll(host, reloaded);
    assert.equal(reloaded.search({ query: "resetmarker", days: null }).totalSessions, 0);
    assert.equal(reloaded.search({ query: "onlyafterreset", days: null }).totalSessions, 1);

    // Removed agents disappear from search; favorites for removed agents stay readable
    host.removeAgent("agent-c");
    await syncAll(host, reloaded);
    await reloaded.flush();
    assert.equal(fs.existsSync(shardFile(dir, "agent-c")), false);
    assert.equal(reloaded.search({ query: "onlyafterreset", days: null }).totalSessions, 0);
    assert.equal(reloaded.projects().some((project) => project.key === "pk-agent-c"), false);
    await reloaded.setFavorite("agent-c", "已删除会话的备注");
    const ghost = reloaded.listFavorites().find((favorite) => favorite.agentId === "agent-c");
    assert.ok(ghost);
    assert.equal(ghost!.note, "已删除会话的备注");
    assert.equal(await reloaded.removeFavorite("agent-c"), true);
    assert.equal(await reloaded.removeFavorite("agent-c"), false);

    // Prompt templates: seeded default, validation, create, edit, delete and persistence
    assert.deepEqual(reloaded.listTemplates().map((item) => item.title), ["代码 Review"]);
    assert.equal(reloaded.listTemplates()[0]!.text, "代码review, 不要过度设计和改动，确保逻辑正确。");
    await assert.rejects(() => reloaded.saveTemplate({ title: "   ", text: "x" }));
    await assert.rejects(() => reloaded.saveTemplate({ title: "x", text: "   " }));
    const createdTemplate = await reloaded.saveTemplate({ title: "总结变更", text: "概括这次改动并列出风险点" });
    assert.ok(createdTemplate.id.length > 4);
    assert.equal(createdTemplate.title, "总结变更");
    const editedTemplate = await reloaded.saveTemplate({ id: createdTemplate.id, title: "总结变更 v2", text: "更新后的文案内容" });
    assert.equal(editedTemplate.title, "总结变更 v2");
    assert.equal(editedTemplate.text, "更新后的文案内容");
    assert.equal(editedTemplate.createdAt, createdTemplate.createdAt);
    assert.equal(editedTemplate.updatedAt >= createdTemplate.updatedAt, true);
    assert.equal(reloaded.listTemplates().length, 2);
    await assert.rejects(() => reloaded.saveTemplate({ id: "tpl_missing", title: "x", text: "y" }));
    await reloaded.close();
    const templateHub = new SessionHub({ dataDir: dir, pageSize: 2, maxPagesPerCall: 2 });
    assert.deepEqual(templateHub.listTemplates().map((item) => item.title), ["代码 Review", "总结变更 v2"]);
    assert.equal(await templateHub.removeTemplate(createdTemplate.id), true);
    assert.equal(await templateHub.removeTemplate(createdTemplate.id), false);
    assert.equal(templateHub.listTemplates().length, 1);
    assert.equal(await templateHub.removeTemplate(templateHub.listTemplates()[0]!.id), true);
    assert.equal(templateHub.listTemplates().length, 0);
    await templateHub.close();
    // An explicitly empty template list must stay empty on reload instead of being re-seeded.
    const emptyTemplateHub = new SessionHub({ dataDir: dir, pageSize: 2, maxPagesPerCall: 2 });
    assert.equal(emptyTemplateHub.listTemplates().length, 0);
    await emptyTemplateHub.close();

    // Legacy single-file index.json is loaded and migrated to shards, then removed.
    const legacyDir = path.join(dir, "legacy-home");
    fs.mkdirSync(legacyDir, { recursive: true });
    const nowIso = new Date().toISOString();
    fs.writeFileSync(
      path.join(legacyDir, "index.json"),
      JSON.stringify({
        version: 1,
        savedAt: nowIso,
        agents: {
          "legacy-1": {
            id: "legacy-1",
            title: "旧索引会话",
            cwd: "/work/legacy",
            projectKey: "pk-legacy",
            projectName: "legacy",
            workspaceId: null,
            provider: "claude",
            status: "idle",
            archivedAt: null,
            updatedAt: nowIso,
            createdAt: nowIso,
            lastUserMessageAt: nowIso,
            epoch: "e1",
            maxSeq: 1,
            fullyIndexed: true,
            olderCursor: null,
            syncedUpdatedAt: nowIso,
            syncedArchivedAt: null,
            lastError: null,
            retryAfter: null,
            messages: [{ seq: 1, role: "user", text: "legacyword 来自旧版 index.json", ts: nowIso }],
          },
        },
      }),
    );
    const legacyHub = new SessionHub({ dataDir: legacyDir, pageSize: 2, maxPagesPerCall: 2 });
    const legacySearch = legacyHub.search({ query: "legacyword", days: null });
    assert.equal(legacySearch.totalSessions, 1);
    assert.equal(legacySearch.sessions[0]!.agentId, "legacy-1");
    assert.ok(legacySearch.sessions[0]!.fileTypes.includes("json"));
    await legacyHub.flush();
    assert.equal(fs.existsSync(shardFile(legacyDir, "legacy-1")), true);
    assert.equal(fs.existsSync(path.join(legacyDir, "index.json")), false);
    await legacyHub.close();
    const legacyReloaded = new SessionHub({ dataDir: legacyDir, pageSize: 2, maxPagesPerCall: 2 });
    assert.equal(legacyReloaded.search({ query: "legacyword", days: null }).totalSessions, 1);
    assert.equal(legacyReloaded.listTemplates().some((t) => t.title === "代码 Review"), true);
    await legacyReloaded.close();
    console.log("hub tests passed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

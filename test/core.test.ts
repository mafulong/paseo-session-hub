import assert from "node:assert/strict";
import {
  applyOlderPage,
  applyTailPage,
  buildForkTranscript,
  buildSnippet,
  collectFileTypes,
  collectToolFileTypes,
  emptyCursor,
  extractFileTypes,
  messageFromEntry,
  searchDocs,
  splitTerms,
  type RawTimelineEntry,
  type SearchDocInput,
  type SyncState,
  type TimelinePage,
} from "../server/core";

function entry(seq: number, type: "user_message" | "assistant_message", text: string): RawTimelineEntry {
  return { seqStart: seq, seqEnd: seq, timestamp: "2026-01-01T00:00:" + String(seq).padStart(2, "0") + ".000Z", item: { type, text } };
}

function conversationPage(epoch: string, from: number, to: number, hasOlder: boolean): TimelinePage {
  const entries: RawTimelineEntry[] = [];
  for (let seq = from; seq <= to; seq++) {
    entries.push(entry(seq, seq % 2 === 1 ? "user_message" : "assistant_message", "message " + seq));
  }
  return {
    epoch,
    entries,
    hasOlder,
    startCursor: entries.length > 0 ? { seq: from, epoch } : null,
    window: { maxSeq: to },
  };
}

function seqs(state: SyncState): number[] {
  return state.messages.map((m) => m.seq);
}

// splitTerms
assert.deepEqual(splitTerms("  Hello   WORLD hello "), ["hello", "world"]);
assert.deepEqual(splitTerms("部署 方案"), ["部署", "方案"]);
assert.deepEqual(splitTerms("数据库部署"), ["数据库部署"]);
assert.deepEqual(splitTerms("   "), []);

// message extraction ignores non message item types
assert.equal(messageFromEntry({ seqStart: 1, item: { type: "reasoning", text: "thinking" } }), null);
assert.equal(messageFromEntry({ seqStart: 1, item: { type: "user_message", text: "   " } }), null);
const extracted = messageFromEntry(entry(3, "assistant_message", "hello"));
assert.deepEqual(extracted, { seq: 3, role: "assistant", text: "hello", ts: "2026-01-01T00:00:03.000Z" });

// buildSnippet: Chinese, long text truncation, highlight ranges in bounds
{
  const text = "前".repeat(80) + "这里是中文搜索关键词 AlphaBeta 的位置" + "后".repeat(220);
  const { snippet, highlights } = buildSnippet(text, ["alphabeta"]);
  assert.ok(snippet.includes("AlphaBeta"));
  assert.ok(snippet.startsWith("…"));
  assert.ok(snippet.endsWith("…"));
  assert.ok(highlights.length >= 1);
  for (const range of highlights) {
    assert.equal(snippet.slice(range.start, range.end).toLowerCase(), "alphabeta");
  }
  const cn = buildSnippet("短文本：需要 高亮 的词在这里", ["高亮"]);
  assert.ok(cn.snippet.includes("高亮"));
  assert.equal(cn.highlights.length, 1);
  assert.equal(cn.snippet.slice(cn.highlights[0]!.start, cn.highlights[0]!.end), "高亮");
}

// cursor pagination: tail -> older -> older, then incremental tail
{
  let state: SyncState = { ...emptyCursor(), messages: [] };
  let out = applyTailPage(state, conversationPage("e1", 4, 5, true));
  state = out.state;
  assert.equal(out.reset, false);
  assert.deepEqual(seqs(state), [4, 5]);
  assert.equal(state.fullyIndexed, false);
  assert.deepEqual(state.olderCursor, { seq: 4, epoch: "e1" });

  const olderOut1 = applyOlderPage(state, conversationPage("e1", 2, 3, true));
  state = olderOut1.state;
  assert.equal(olderOut1.restart, false);
  assert.deepEqual(seqs(state), [2, 3, 4, 5]);
  assert.deepEqual(state.olderCursor, { seq: 2, epoch: "e1" });

  const olderOut2 = applyOlderPage(state, conversationPage("e1", 1, 1, false));
  state = olderOut2.state;
  assert.equal(state.fullyIndexed, true);
  assert.equal(state.olderCursor, null);
  assert.deepEqual(seqs(state), [1, 2, 3, 4, 5]);

  // incremental: page overlaps already indexed entries 4 and 5; only 6 is new
  out = applyTailPage(state, conversationPage("e1", 4, 6, true));
  state = out.state;
  assert.equal(out.reset, false);
  assert.deepEqual(seqs(state), [1, 2, 3, 4, 5, 6]);
  assert.equal(state.fullyIndexed, true);
  assert.equal(state.maxSeq, 6);

  // rewind shrinks the window within the same epoch -> rebuild from page
  out = applyTailPage(state, { epoch: "e1", entries: [entry(1, "user_message", "rewound")], hasOlder: false, startCursor: { seq: 1, epoch: "e1" }, window: { maxSeq: 1 } });
  state = out.state;
  assert.equal(out.reset, true);
  assert.deepEqual(state.messages.map((m) => m.text), ["rewound"]);

  // epoch change resets
  out = applyTailPage(state, { epoch: "e2", entries: [entry(1, "user_message", "fresh"), entry(2, "assistant_message", "answer")], hasOlder: false, startCursor: { seq: 1, epoch: "e2" }, window: { maxSeq: 2 } });
  state = out.state;
  assert.equal(out.reset, true);
  assert.deepEqual(seqs(state), [1, 2]);
  assert.equal(state.epoch, "e2");
  assert.deepEqual(state.messages.map((m) => m.text), ["fresh", "answer"]);

  // older page with a changed epoch asks for restart
  const restart = applyOlderPage(state, { epoch: "e3", entries: [entry(3, "user_message", "x")], hasOlder: false });
  assert.equal(restart.restart, true);
  assert.equal(restart.state.messages.length, 0);

  // a reset page is never flagged as a reset when it is the first page
  const first = applyTailPage({ ...emptyCursor(), messages: [] }, { epoch: "e9", entries: [entry(1, "user_message", "only")], hasOlder: false, window: { maxSeq: 1 } });
  assert.equal(first.reset, false);
  assert.equal(first.state.fullyIndexed, true);
}

// searchDocs
{
  const mk = (text: string, role: "user" | "assistant", seq: number) => ({ seq, role, text, ts: null, lower: text.toLowerCase() });
  const docs: SearchDocInput[] = [
    {
      agentId: "a1",
      title: "部署 Nginx",
      fallbackTitle: "",
      cwd: "/work/app",
      directory: "/work/app",
      fileTypes: ["ts", "json"],
      projectKey: "p-app",
      projectName: "app",
      activityAt: "2026-01-02T00:00:00.000Z",
      provider: "claude",
      status: "idle",
      archived: false,
      updatedAt: "2026-01-02T00:00:00.000Z",
      note: "",
      favorited: true,
      messages: [
        mk("帮我部署这个服务到生产环境", "user", 1),
        mk("好的，先检查 Kubernetes 配置和 deployment 文件。", "assistant", 2),
        mk("记得备份数据库", "user", 3),
      ],
    },
    {
      agentId: "a2",
      title: "其他会话",
      fallbackTitle: "",
      cwd: "/work/other",
      directory: "/work/other",
      fileTypes: ["md"],
      projectKey: "p-other",
      projectName: "other",
      activityAt: "2026-01-03T00:00:00.000Z",
      provider: "codex",
      status: "idle",
      archived: false,
      updatedAt: "2026-01-03T00:00:00.000Z",
      note: "关于 Kubernetes 的笔记",
      favorited: false,
      messages: [mk("无关内容", "user", 1)],
    },
    {
      agentId: "a3",
      title: "跨字段匹配",
      fallbackTitle: "",
      cwd: null,
      directory: null,
      fileTypes: ["py"],
      projectKey: "p-cross",
      projectName: "cross",
      activityAt: null,
      provider: null,
      status: null,
      archived: false,
      updatedAt: null,
      note: "",
      favorited: false,
      messages: [mk("只有 alpha", "user", 1), mk("beta 在这里", "assistant", 2)],
    },
    {
      agentId: "a4",
      title: "只有 alpha",
      fallbackTitle: "",
      cwd: null,
      directory: "/work/solo",
      fileTypes: ["go"],
      projectKey: "p-solo",
      projectName: "solo",
      activityAt: null,
      provider: null,
      status: null,
      archived: false,
      updatedAt: null,
      note: "",
      favorited: false,
      messages: [mk("alpha 单独出现", "user", 1)],
    },
  ];

  const chinese = searchDocs(docs, "部署");
  assert.equal(chinese.totalSessions, 1);
  assert.equal(chinese.hits[0]!.agentId, "a1");
  assert.equal(chinese.hits[0]!.titleMatched, true);
  assert.ok(chinese.hits[0]!.matchCount >= 1);
  assert.ok(chinese.hits[0]!.matches.length >= 1);
  const firstMatch = chinese.hits[0]!.matches[0]!;
  assert.ok(firstMatch.snippet.includes("部署"));
  for (const range of firstMatch.highlights) {
    assert.equal(firstMatch.snippet.slice(range.start, range.end), "部署");
  }

  const kube = searchDocs(docs, "kubernetes");
  assert.equal(kube.totalSessions, 2);
  assert.deepEqual(kube.hits.map((h) => h.agentId).sort(), ["a1", "a2"]);
  const a2 = kube.hits.find((h) => h.agentId === "a2")!;
  assert.equal(a2.matches.length, 0);
  assert.equal(a2.note, "关于 Kubernetes 的笔记");

  // AND across title + messages inside one session
  const cross = searchDocs(docs, "alpha beta");
  assert.deepEqual(cross.hits.map((h) => h.agentId), ["a3"]);
  // favoritesOnly keeps only favorite sessions
  const favOnly = searchDocs(docs, "kubernetes", { favoritesOnly: true });
  assert.deepEqual(favOnly.hits.map((h) => h.agentId), ["a1"]);
  // time window filters sessions by their latest message activity
  const recentOnly = searchDocs(docs, "kubernetes", { sinceMs: Date.parse("2026-01-03T00:00:00.000Z") });
  assert.deepEqual(recentOnly.hits.map((h) => h.agentId), ["a2"]);
  assert.equal(searchDocs(docs, "kubernetes", { sinceMs: Date.parse("2026-01-04T00:00:00.000Z") }).totalSessions, 0);
  // project filter supports one or several keys, and combines with the time window
  assert.deepEqual(searchDocs(docs, "kubernetes", { projectKeys: ["p-app"] }).hits.map((h) => h.agentId), ["a1"]);
  assert.equal(searchDocs(docs, "kubernetes", { projectKeys: ["p-app"] }).hits[0]!.project, "app");
  assert.deepEqual(searchDocs(docs, "alpha beta", { projectKeys: ["p-cross", "p-solo"] }).hits.map((h) => h.agentId), ["a3"]);
  assert.equal(searchDocs(docs, "kubernetes", { sinceMs: Date.parse("2026-01-03T00:00:00.000Z"), projectKeys: ["p-app"] }).totalSessions, 0);
  // directory filter and file type filter (any selected type matches)
  assert.deepEqual(searchDocs(docs, "kubernetes", { directories: ["/work/app"] }).hits.map((h) => h.agentId), ["a1"]);
  assert.equal(searchDocs(docs, "kubernetes", { directories: ["/work/nope"] }).totalSessions, 0);
  assert.deepEqual(searchDocs(docs, "kubernetes", { fileTypes: ["md"] }).hits.map((h) => h.agentId), ["a2"]);
  assert.deepEqual(searchDocs(docs, "kubernetes", { fileTypes: ["ts", "md"] }).hits.map((h) => h.agentId).sort(), ["a1", "a2"]);
  assert.deepEqual(searchDocs(docs, "alpha beta", { fileTypes: ["py"] }).hits.map((h) => h.agentId), ["a3"]);
  assert.equal(searchDocs(docs, "kubernetes", { fileTypes: ["go"] }).totalSessions, 0);
  assert.deepEqual(chinese.hits[0]!.fileTypes, ["ts", "json"]);
  // combined filters: directory + type + time
  assert.deepEqual(
    searchDocs(docs, "kubernetes", { directories: ["/work/app"], fileTypes: ["ts"], sinceMs: Date.parse("2026-01-02T00:00:00.000Z") }).hits.map((h) => h.agentId),
    ["a1"],
  );
  // empty query
  assert.equal(searchDocs(docs, "   ").totalSessions, 0);
}

// buildForkTranscript
{
  const transcript = buildForkTranscript("我的会话", "/work/app", [
    { role: "user", text: "第一条问题" },
    { role: "assistant", text: "第二条回答" },
  ]);
  assert.ok(transcript.startsWith("<chat-history-summary>"));
  assert.ok(transcript.endsWith("</chat-history-summary>"));
  assert.ok(transcript.includes("Source session: 我的会话"));
  assert.ok(transcript.includes("Source directory: /work/app"));
  assert.ok(transcript.includes("User: 第一条问题"));
  assert.ok(transcript.includes("Assistant: 第二条回答"));
  assert.ok(buildForkTranscript("x", null, []).includes("No chat history to display."));
  const many = Array.from({ length: 50 }, (_, i) => ({
    role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    text: "第" + i + "条 " + "内容".repeat(40),
  }));
  const truncated = buildForkTranscript("t", null, many, 2000);
  assert.ok(truncated.includes("[Earlier messages omitted]"));
  assert.ok(truncated.includes("第49条"));
  assert.ok(!truncated.includes("第0条"));
  assert.ok(truncated.length < 2300);
}

// extractFileTypes
{
  assert.deepEqual(extractFileTypes("修改 src/app.ts 和 README.md，参考 https://example.com/a.json"), ["md", "ts"]);
  assert.deepEqual(extractFileTypes("配置在 config.YAML 与 .env，还有 Dockerfile"), ["env", "yaml"]);
  assert.deepEqual(extractFileTypes("版本 1.2.3，示例 e.g. this，域名 example.com"), []);
  assert.deepEqual(extractFileTypes("没有文件"), []);
  assert.deepEqual(extractFileTypes("修改 go.mod 和 go.sum 后运行 go test，日志在 run.jsonl，构建产物 app.wasm"), ["go", "jsonl", "wasm"]);
  assert.deepEqual(collectFileTypes([{ text: "a.vue" }, { text: "b.py" }, { text: "c.VUE" }]), ["py", "vue"]);

  // tool call entries contribute extensions without becoming searchable messages
  const toolTypes = new Set<string>();
  collectToolFileTypes(
    [
      { seqStart: 1, item: { type: "reasoning", text: "thinking about main.go" } },
      { seqStart: 2, item: { type: "tool_call", callId: "c1", name: "read", detail: { type: "read", filePath: "cmd/server/main.go", nested: { text: "pkg/util.go" } } } },
      { seqStart: 3, item: { type: "tool_call", callId: "c2", name: "edit", detail: { type: "edit", filePath: "README.md" } } },
    ],
    toolTypes,
  );
  assert.deepEqual(Array.from(toolTypes).sort(), ["go", "md"]);
}

// search performance sanity on a larger corpus
{
  const words = ["部署", "数据库", "kubernetes", "迁移", "性能优化", "缓存", "Nginx", "observability"];
  const bigDocs: SearchDocInput[] = [];
  let totalChars = 0;
  for (let d = 0; d < 20; d++) {
    const messages = [];
    for (let i = 1; i <= 1000; i++) {
      const text = "会话 " + d + " 的第 " + i + " 条消息 " + words[(d + i) % words.length] + " " + words[(d * 3 + i * 7) % words.length] + " " + "内容填充".repeat(20) + (i % 97 === 0 ? " 罕见词 zzzzmarker" : "");
      totalChars += text.length;
      messages.push({ seq: i, role: (i % 2 === 0 ? "assistant" : "user") as "assistant" | "user", text, ts: null, lower: text.toLowerCase() });
    }
    bigDocs.push({ agentId: "doc-" + d, title: "会话 " + d, fallbackTitle: "", cwd: "/w/" + d, directory: "/w/" + d, fileTypes: ["ts"], projectKey: "pk-" + d, projectName: "proj-" + d, activityAt: new Date().toISOString(), provider: "claude", status: "idle", archived: false, updatedAt: null, note: "", favorited: d < 3, messages });
  }
  const startedRare = Date.now();
  const rare = searchDocs(bigDocs, "zzzzmarker");
  const msRare = Date.now() - startedRare;
  const startedCommon = Date.now();
  const common = searchDocs(bigDocs, "部署 kubernetes");
  const msCommon = Date.now() - startedCommon;
  assert.ok(rare.totalSessions > 0);
  assert.ok(common.totalSessions > 0);
  assert.ok(msRare < 1000, "rare search took " + msRare + "ms");
  assert.ok(msCommon < 1000, "common search took " + msCommon + "ms");
  console.log("search benchmark: 20000 messages / " + Math.round(totalChars / 1000) + "k chars, rare=" + msRare + "ms, common=" + msCommon + "ms, matches=" + common.totalSessions);
}

console.log("core tests passed");

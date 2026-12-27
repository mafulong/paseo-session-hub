import assert from "node:assert/strict";
import { FORK_WAIT_PROMPT, forkSession, type ForkAgentSnapshotLike, type ForkPaseoLike } from "../server/fork";

interface CreatedOptions {
  config: { provider: string; thinkingOptionId?: string; modeId?: string };
  title: string;
  prompt: string;
  attachments: Array<{ type: string; mimeType: string; contextKind?: string; title?: string | null; text: string }>;
  cwd?: string;
}

function makeFake(options: {
  snapshot?: ForkAgentSnapshotLike | null;
  failWorkspace?: boolean;
}) {
  const workspaceCalls: Array<{ workspaceId: string; options: CreatedOptions }> = [];
  const agentCalls: CreatedOptions[] = [];
  const paseo: ForkPaseoLike = {
    agents: {
      ref: (id: string) => ({
        refresh: async () => (options.snapshot === undefined
          ? {
              agent: {
                id,
                provider: "claude",
                model: "claude-haiku-5-5",
                thinkingOptionId: "low",
                effectiveThinkingOptionId: "medium",
                cwd: "/work/app",
                workspaceId: "wks-1",
                title: "原会话",
              },
            }
          : options.snapshot === null
            ? null
            : { agent: options.snapshot }),
      }),
      create: async (opts: unknown) => {
        agentCalls.push(opts as CreatedOptions);
        return { id: "new-agent-fresh-workspace" };
      },
    },
    workspaces: {
      ref: (workspaceId: string) => ({
        agents: {
          create: async (opts: unknown) => {
            if (options.failWorkspace) throw new Error("workspace unavailable");
            workspaceCalls.push({ workspaceId, options: opts as CreatedOptions });
            return { id: "new-agent" };
          },
        },
      }),
    },
  };
  return { paseo, workspaceCalls, agentCalls };
}

const source = {
  forkSource: (id: string) =>
    id === "src-1"
      ? {
          title: "部署 Nginx 服务",
          cwd: "/work/app",
          workspaceId: "wks-1",
          messages: [
            { role: "user" as const, text: "帮我部署服务" },
            { role: "assistant" as const, text: "好的，先看配置文件。" },
          ],
        }
      : null,
};

async function main(): Promise<void> {
  // Normal fork: creates in the same workspace with provider/model/thinking and a chat_history attachment
  {
    const fake = makeFake({});
    const result = await forkSession(fake.paseo, source, "src-1");
    assert.deepEqual(result, { agentId: "new-agent", title: "Fork · 部署 Nginx 服务", workspaceId: "wks-1" });
    assert.equal(fake.workspaceCalls.length, 1);
    assert.equal(fake.workspaceCalls[0]!.workspaceId, "wks-1");
    const options = fake.workspaceCalls[0]!.options;
    assert.equal(options.config.provider, "claude/claude-haiku-5-5");
    assert.equal(options.config.thinkingOptionId, "medium");
    assert.equal(options.config.modeId, undefined);
    assert.equal(options.title, "Fork · 部署 Nginx 服务");
    assert.equal(options.prompt, FORK_WAIT_PROMPT);
    assert.equal(options.attachments.length, 1);
    const attachment = options.attachments[0]!;
    assert.equal(attachment.type, "text");
    assert.equal(attachment.mimeType, "text/plain");
    assert.equal(attachment.contextKind, "chat_history");
    assert.ok(attachment.text.startsWith("<chat-history-summary>"));
    assert.ok(attachment.text.includes("User: 帮我部署服务"));
    assert.ok(attachment.text.includes("Assistant: 好的，先看配置文件。"));
    assert.ok(attachment.text.includes("Source session: 部署 Nginx 服务"));
    assert.equal(fake.agentCalls.length, 0);

    // A second fork works with the same inputs (no internal state carries over).
    const again = await forkSession(fake.paseo, source, "src-1");
    assert.equal(again.agentId, "new-agent");
  }

  // Long titles are truncated and missing model/thinking are omitted.
  {
    const longTitle = "很长的会话标题".repeat(20);
    const fake = makeFake({
      snapshot: { id: "src-1", provider: "codex", model: null, cwd: "/work/app", workspaceId: "wks-1" },
    });
    const result = await forkSession(
      fake.paseo,
      { forkSource: () => ({ title: longTitle, cwd: "/work/app", workspaceId: "wks-1", messages: [] }) },
      "src-1",
    );
    assert.ok(result.title.length <= 80);
    assert.ok(result.title.startsWith("Fork · "));
    const options = fake.workspaceCalls[0]!.options;
    assert.equal(options.config.provider, "codex");
    assert.equal(options.config.thinkingOptionId, undefined);
    assert.ok(options.attachments[0]!.text.includes("No chat history to display."));
  }

  // Workspace creation failure falls back to creating an agent (new workspace) with the source cwd.
  {
    const fake = makeFake({ failWorkspace: true });
    const result = await forkSession(fake.paseo, source, "src-1");
    assert.deepEqual(result, { agentId: "new-agent-fresh-workspace", title: "Fork · 部署 Nginx 服务", workspaceId: null });
    assert.equal(fake.agentCalls.length, 1);
    assert.equal(fake.agentCalls[0]!.cwd, "/work/app");
  }

  // Errors
  {
    const fake = makeFake({});
    await assert.rejects(() => forkSession(fake.paseo, source, "missing"), /找不到该会话的索引内容/);
  }
  {
    const fake = makeFake({ snapshot: null });
    await assert.rejects(() => forkSession(fake.paseo, source, "src-1"), /会话不存在或已关闭/);
  }
  {
    const fake = makeFake({ snapshot: { id: "src-1", provider: null, model: "m", cwd: "/work/app", workspaceId: "wks-1" } });
    await assert.rejects(() => forkSession(fake.paseo, source, "src-1"), /无法确定原会话的 provider/);
  }

  console.log("fork tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

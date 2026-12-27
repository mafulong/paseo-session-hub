import { buildForkTranscript } from "./core";
import type { SessionHub } from "./hub";

export interface ForkAgentSnapshotLike {
  id: string;
  provider?: string | null;
  model?: string | null;
  thinkingOptionId?: string | null;
  effectiveThinkingOptionId?: string | null;
  cwd?: string | null;
  workspaceId?: string | null;
  title?: string | null;
}

export interface ForkPaseoLike {
  agents: {
    create(options: unknown): Promise<{ id: string }>;
    ref(id: string): {
      refresh(): Promise<{ agent: ForkAgentSnapshotLike } | null>;
    };
  };
  workspaces: {
    ref(id: string): {
      agents: {
        create(options: unknown): Promise<{ id: string }>;
      };
    };
  };
}

export interface ForkResult {
  agentId: string;
  title: string;
  workspaceId: string | null;
}

export const FORK_WAIT_PROMPT =
  "以上是来自另一个 Paseo 会话的历史上下文（Fork）。请先简短确认你已了解上面的对话，不要展开或重复回答，等我的下一条消息。";

function forkTitleOf(title: string): string {
  const clean = title.trim() || "未命名会话";
  const withPrefix = "Fork · " + clean;
  return withPrefix.length > 80 ? withPrefix.slice(0, 79) + "…" : withPrefix;
}

/**
 * Creates a new agent seeded with the source session's conversation history. The history travels
 * as a Paseo chat_history text attachment on the first message so every provider receives it as
 * prior context. The fork keeps the provider/model/thinking selection but not the source agent's
 * permission mode.
 */
export async function forkSession(
  paseo: ForkPaseoLike,
  hub: Pick<SessionHub, "forkSource">,
  agentId: string,
): Promise<ForkResult> {
  const source = hub.forkSource(agentId);
  if (!source) throw new Error("找不到该会话的索引内容，请等索引完成后再试");
  const refreshed = await paseo.agents.ref(agentId).refresh();
  const snapshot = refreshed?.agent;
  if (!snapshot) throw new Error("会话不存在或已关闭，无法 Fork");
  const providerId = snapshot.provider?.trim();
  if (!providerId) throw new Error("无法确定原会话的 provider");
  const modelId = snapshot.model?.trim();
  const provider = modelId ? providerId + "/" + modelId : providerId;
  const thinkingOptionId = snapshot.effectiveThinkingOptionId ?? snapshot.thinkingOptionId ?? undefined;
  const title = forkTitleOf(source.title);
  const transcript = buildForkTranscript(source.title, source.cwd, source.messages);
  const attachment = {
    type: "text",
    mimeType: "text/plain",
    contextKind: "chat_history",
    title: "Chat history",
    text: transcript,
  };
  const baseOptions = {
    config: {
      provider,
      ...(thinkingOptionId ? { thinkingOptionId } : {}),
    },
    title,
    prompt: FORK_WAIT_PROMPT,
    attachments: [attachment],
  };
  const workspaceId = snapshot.workspaceId ?? source.workspaceId ?? null;
  let created: { id: string } | null = null;
  let usedWorkspaceId: string | null = workspaceId;
  if (workspaceId) {
    try {
      created = await paseo.workspaces.ref(workspaceId).agents.create(baseOptions);
    } catch {
      created = null;
    }
  }
  if (!created) {
    const cwd = snapshot.cwd ?? source.cwd;
    if (!cwd) throw new Error("原会话缺少工作目录，无法创建 Fork 会话");
    created = await paseo.agents.create({ ...baseOptions, cwd });
    usedWorkspaceId = null;
  }
  return { agentId: created.id, title, workspaceId: usedWorkspaceId };
}

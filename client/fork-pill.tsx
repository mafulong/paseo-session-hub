import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { ComposerPill, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { hubForkRpc } from "../shared/contracts";
import { useImmediatePress } from "./press";

export function ForkPill({ agentId, host }: PluginComposerPillItemProps) {
  const fork = useRpc(hubForkRpc);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function handlePress() {
    if (busy) return;
    setBusy(true);
    try {
      toast.show("正在创建 Fork 会话…", { durationMs: 1200 });
      const result = await fork({ agentId });
      toast.show("已创建 Fork 会话：" + result.title, { variant: "success" });
      try {
        await openExternalUrl("paseo://h/" + host.id + "/agent/" + result.agentId);
      } catch {
        toast.show("新会话已创建，可在工作区侧边栏打开", { variant: "info" });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Fork 失败");
    } finally {
      setBusy(false);
    }
  }

  const fire = useImmediatePress(() => void handlePress());

  return (
    <ComposerPill
      icon="GitFork"
      label="Fork"
      title="基于当前会话上下文创建新会话"
      disabled={busy}
      onPress={fire}
    />
  );
}

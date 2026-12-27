import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { ComposerPill, useToast } from "@getpaseo/plugin/client/ui";
import { hubForkRpc } from "../shared/contracts";

export function ForkPill({ agentId, host }: PluginComposerPillItemProps) {
  const fork = useRpc(hubForkRpc);
  const toast = useToast();

  async function handlePress() {
    try {
      const result = await fork({ agentId });
      toast.show("已创建 Fork 会话：" + result.title, { variant: "success" });
      try {
        await openExternalUrl("paseo://h/" + host.id + "/agent/" + result.agentId);
      } catch {
        toast.show("新会话已创建，可在工作区侧边栏打开", { variant: "info" });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Fork 失败");
    }
  }

  return (
    <ComposerPill
      icon="GitFork"
      label="Fork"
      title="基于当前会话上下文创建新会话"
      onPress={handlePress}
    />
  );
}

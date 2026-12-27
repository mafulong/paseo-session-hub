import { useComposers } from "@getpaseo/plugin/client";
import type { PluginComposerPillItemProps, PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import { ComposerPill, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { HubTemplate } from "../shared/contracts";
import { useImmediatePress } from "./press";
import { useTemplatesQuery } from "./templates";

type Theme = PluginComposerPillPopoverProps["theme"];

function TemplateOption({
  template,
  theme,
  onSelect,
}: {
  template: HubTemplate;
  theme: Theme;
  onSelect: (template: HubTemplate) => void;
}) {
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(() => onSelect(template));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"插入文案 " + template.title}
      onPressIn={fire}
      onPress={fire}
      style={{ padding: 10, borderRadius: 8, backgroundColor: theme.colors.surface2, gap: 3 }}
    >
      <Text pointerEvents="none" numberOfLines={1} style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: base }}>
        {template.title}
      </Text>
      <Text pointerEvents="none" numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: small, lineHeight: small * 1.45 }}>
        {template.text}
      </Text>
    </Pressable>
  );
}

function TemplatePopover({ agentId, theme, close, openScreen }: PluginComposerPillPopoverProps) {
  const templatesQuery = useTemplatesQuery();
  const composers = useComposers({ agentId });
  const toast = useToast();
  const templates = templatesQuery.data?.templates ?? [];
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const fireManage = useImmediatePress(() => {
    close();
    openScreen({ screenId: "templates" });
  });

  async function applyTemplate(template: HubTemplate) {
    const composer = composers[0];
    if (!composer) {
      toast.show("当前会话的输入框暂不可用", { variant: "warning" });
      return;
    }
    try {
      composer.insertText(template.text);
      close();
      await composer.focus();
      toast.show("已插入文案：" + template.title, { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "插入文案失败");
    }
  }

  return (
    <View style={{ padding: 12, gap: 8 }}>
      <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: base }}>快捷文案</Text>
      {templatesQuery.isPending && !templatesQuery.data ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>正在读取…</Text>
      ) : templates.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: small, lineHeight: small * 1.5 }}>
          还没有文案。点击下方「管理 / 新建文案」添加第一条。
        </Text>
      ) : (
        <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 6 }}>
          {templates.map((template) => (
            <TemplateOption
              key={template.id}
              template={template}
              theme={theme}
              onSelect={(item) => void applyTemplate(item)}
            />
          ))}
        </ScrollView>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="管理或新建文案"
        onPressIn={fireManage}
        onPress={fireManage}
        style={{ minHeight: 30, justifyContent: "center", paddingVertical: 4 }}
      >
        <Text pointerEvents="none" style={{ color: theme.colors.accent, fontSize: small, fontWeight: "600" }}>管理 / 新建文案</Text>
      </Pressable>
    </View>
  );
}

export function TemplatePill({ openPopover }: PluginComposerPillItemProps) {
  const fire = useImmediatePress(() => openPopover(TemplatePopover));
  return (
    <ComposerPill
      icon="FileText"
      label="快捷文案"
      title="快速插入快捷文案"
      onPress={fire}
    />
  );
}

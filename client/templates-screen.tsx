import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, Loading, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { HubTemplate } from "../shared/contracts";
import { useImmediatePress } from "./press";
import { useTemplateActions, useTemplatesQuery } from "./templates";

type Theme = PluginScreenProps["theme"];

function SmallButton({
  label,
  accessibilityLabel,
  icon,
  theme,
  onPress,
  primary,
  danger,
  disabled,
}: {
  label: string;
  accessibilityLabel?: string;
  icon?: string;
  theme: Theme;
  onPress: () => void;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  const foreground = primary ? theme.colors.accentForeground : danger ? theme.colors.statusDanger : theme.colors.foreground;
  const fire = useImmediatePress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      disabled={disabled}
      onPressIn={fire}
      onPress={fire}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        minHeight: 32,
        paddingHorizontal: 11,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: primary ? theme.colors.accent : theme.colors.surface2,
        opacity: disabled ? 0.55 : 1,
      }}
    >
      {icon ? <Icon name={icon} size={13} color={foreground} /> : null}
      <Text pointerEvents="none" style={{ color: foreground, fontSize: theme.fontSize?.sm ?? 12, fontWeight: primary ? "600" : "500" }}>{label}</Text>
    </Pressable>
  );
}

export function TemplatesScreen({ theme, layout }: PluginScreenProps) {
  const templatesQuery = useTemplatesQuery();
  const { save, remove } = useTemplateActions();
  const toast = useToast();
  const [editing, setEditing] = useState<{ id: string | null; title: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const padding = layout.compact ? 12 : 20;
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const templates = templatesQuery.data?.templates ?? [];

  const openCreate = useCallback(() => setEditing({ id: null, title: "", text: "" }), []);
  const openEdit = useCallback((item: HubTemplate) => setEditing({ id: item.id, title: item.title, text: item.text }), []);

  async function handleSave() {
    if (!editing || busy) return;
    const title = editing.title.trim();
    const text = editing.text.trim();
    if (!title || !text) {
      toast.show("标题和内容都不能为空", { variant: "warning" });
      return;
    }
    setBusy(true);
    try {
      await save({ id: editing.id, title, text });
      toast.show(editing.id ? "文案已更新" : "文案已添加", { variant: "success" });
      setEditing(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(item: HubTemplate) {
    if (busy) return;
    setBusy(true);
    try {
      await remove(item.id);
      toast.show("文案已删除");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  const canSave = !!editing && !busy;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={{ padding, gap: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: small, lineHeight: small * 1.5 }}>
          在这里维护快捷文案。打开任意会话，点击输入框上方的「快捷文案」胶囊即可选择并插入到输入框。
        </Text>
        <View style={{ flexDirection: "row" }}>
          <SmallButton label="新建文案" icon="Plus" theme={theme} primary onPress={openCreate} />
        </View>
      </View>
      {templatesQuery.isPending && !templatesQuery.data ? (
        <Loading />
      ) : templatesQuery.isError && !templatesQuery.data ? (
        <View style={{ padding, gap: 10 }}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: base }}>
            {templatesQuery.error instanceof Error ? templatesQuery.error.message : String(templatesQuery.error)}
          </Text>
          <View style={{ flexDirection: "row" }}>
            <SmallButton label="重试" icon="RefreshCw" theme={theme} onPress={() => { toast.show("正在重新加载…", { durationMs: 1200 }); void templatesQuery.refetch(); }} />
          </View>
        </View>
      ) : (
        <FlatList<HubTemplate>
          data={templates}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding, gap: 10, paddingBottom: padding * 2 }}
          ListEmptyComponent={
            <View style={{ padding: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, gap: 8 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}>还没有快捷文案</Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: base, lineHeight: base * 1.5 }}>
                点击上方「新建文案」添加，例如：代码review，不要过度设计和改动，确保逻辑正确。
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={{ backgroundColor: theme.colors.surface1, borderColor: theme.colors.border, borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}>{item.title}</Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: base, lineHeight: base * 1.5 }}>{item.text}</Text>
              <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                <SmallButton label="编辑" accessibilityLabel={"编辑文案 " + item.title} icon="Pencil" theme={theme} onPress={() => openEdit(item)} />
                <SmallButton
                  label="删除"
                  accessibilityLabel={"删除文案 " + item.title}
                  icon="Trash2"
                  danger
                  theme={theme}
                  disabled={busy}
                  onPress={() => void handleRemove(item)}
                />
              </View>
            </View>
          )}
        />
      )}
      <Modal open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }} title={editing?.id ? "编辑文案" : "新建文案"}>
        <Modal.Content>
          {editing ? (
            <View style={{ gap: 12 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>标题</Text>
              <TextInput
                value={editing.title}
                onChangeText={(value) => setEditing((current) => (current ? { ...current, title: value } : current))}
                placeholder="例如：代码 Review"
                placeholderTextColor={theme.colors.foregroundMuted}
                maxLength={80}
                accessibilityLabel="文案标题"
                style={{
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface1,
                  fontSize: base,
                }}
              />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>内容</Text>
              <TextInput
                multiline
                value={editing.text}
                onChangeText={(value) => setEditing((current) => (current ? { ...current, text: value } : current))}
                placeholder="输入要插入到输入框的提示词内容…"
                placeholderTextColor={theme.colors.foregroundMuted}
                maxLength={5000}
                accessibilityLabel="文案内容"
                style={{
                  minHeight: 130,
                  maxHeight: 240,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  borderRadius: 8,
                  padding: 10,
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface1,
                  fontSize: base,
                  textAlignVertical: "top",
                }}
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }}>
                <SmallButton label="取消" theme={theme} onPress={() => setEditing(null)} />
                <SmallButton label="保存文案" icon="Check" theme={theme} primary disabled={!canSave} onPress={() => void handleSave()} />
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>
    </View>
  );
}

import type { PluginComposerPillItemProps, PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import { ComposerPill, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFavoriteActions, useFavoritesQuery } from "./favorites";
import { useImmediatePress } from "./press";

function FavoritePopover({ agentId, theme, openScreen, close }: PluginComposerPillPopoverProps) {
  const favorites = useFavoritesQuery();
  const favorite = favorites.data?.favorites.find((item) => item.agentId === agentId);
  const { save, remove } = useFavoriteActions();
  const toast = useToast();
  const [draft, setDraft] = useState(favorite?.note ?? "");
  const [busy, setBusy] = useState(false);
  const initialized = useRef(false);

  useEffect(() => {
    if (!initialized.current && favorite) {
      initialized.current = true;
      setDraft(favorite.note);
    }
  }, [favorite]);

  async function handleSave() {
    if (busy) return;
    setBusy(true);
    try {
      await save(agentId, draft);
      toast.show("备注已保存", { variant: "success" });
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    if (busy) return;
    setBusy(true);
    try {
      await remove(agentId);
      toast.show("已取消收藏");
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  const fireSave = useImmediatePress(() => void handleSave());
  const fireRemove = useImmediatePress(() => void handleRemove());
  const fireOpenHub = useImmediatePress(() => {
    close();
    openScreen({ screenId: "hub" });
  });
  const textSize = theme.fontSize?.base ?? 14;
  const smallSize = theme.fontSize?.sm ?? 12;

  return (
    <View style={{ padding: 14, gap: 10 }}>
      <Text style={{ color: theme.colors.foreground, fontWeight: "600", fontSize: textSize }}>收藏备注</Text>
      <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: smallSize }}>
        {favorite?.title ?? "当前会话"}
      </Text>
      <TextInput
        multiline
        value={draft}
        onChangeText={setDraft}
        placeholder="写点备注，之后搜索时也会匹配…"
        placeholderTextColor={theme.colors.foregroundMuted}
        style={{
          minHeight: 84,
          maxHeight: 160,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 8,
          padding: 10,
          color: theme.colors.foreground,
          backgroundColor: theme.colors.surface1,
          fontSize: textSize,
        }}
      />
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="保存备注"
          disabled={busy}
          onPressIn={fireSave}
          onPress={fireSave}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: theme.colors.accent, opacity: busy ? 0.6 : 1 }}
        >
          <Text pointerEvents="none" style={{ color: theme.colors.accentForeground, fontWeight: "600", fontSize: smallSize }}>保存备注</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="取消收藏"
          disabled={busy}
          onPressIn={fireRemove}
          onPress={fireRemove}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: theme.colors.surface2, opacity: busy ? 0.6 : 1 }}
        >
          <Text pointerEvents="none" style={{ color: theme.colors.statusDanger, fontSize: smallSize }}>取消收藏</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="打开会话搜索"
          onPressIn={fireOpenHub}
          onPress={fireOpenHub}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: theme.colors.surface2 }}
        >
          <Text pointerEvents="none" style={{ color: theme.colors.foreground, fontSize: smallSize }}>打开会话搜索</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function FavoritePill({ agentId, openPopover }: PluginComposerPillItemProps) {
  const favorites = useFavoritesQuery();
  const { save } = useFavoriteActions();
  const toast = useToast();
  const favorited = favorites.data?.favorites.some((item) => item.agentId === agentId) ?? false;
  const [busy, setBusy] = useState(false);

  const firePress = useImmediatePress(() => void handlePress());

  async function handlePress() {
    if (favorited) {
      openPopover(FavoritePopover);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      await save(agentId, "");
      toast.show("已收藏此会话，可再次点击添加备注", { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "收藏失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ComposerPill
      icon="Star"
      label={favorited ? "已收藏" : "收藏"}
      title={favorited ? "已收藏 · 点击查看或编辑备注" : "收藏此会话"}
      disabled={busy}
      onPress={firePress}
    />
  );
}

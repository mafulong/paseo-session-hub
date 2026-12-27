import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, Loading, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View, type TextStyle } from "react-native";
import { hubFacetsRpc, hubForkRpc, hubProjectsRpc, hubSearchRpc, hubSessionsRpc, hubSyncRpc, type HubSession, type HubSessionSummary } from "../shared/contracts";
import { invalidateHubQueries, useFavoriteActions, useHubSync, type SyncProgress } from "./favorites";
import { formatRelativeTime, rangesForTerms } from "./format";
import { useImmediatePress } from "./press";

type Theme = PluginScreenProps["theme"];

const DEFAULT_DAYS = 3;
const DAY_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: "1天", value: 1 },
  { label: "3天", value: 3 },
  { label: "7天", value: 7 },
  { label: "30天", value: 30 },
  { label: "全部", value: null },
];

type Range = { start: number; end: number };

function Highlighted({ text, ranges, accent, style }: { text: string; ranges: Range[]; accent: string; style?: TextStyle }) {
  if (ranges.length === 0) return <Text style={style}>{text}</Text>;
  const parts: ReactNode[] = [];
  let position = 0;
  ranges.forEach((range, index) => {
    const start = Math.max(position, Math.min(range.start, text.length));
    const end = Math.max(start, Math.min(range.end, text.length));
    if (start > position) parts.push(text.slice(position, start));
    if (end > start) {
      parts.push(
        <Text key={"h-" + index} style={{ color: accent, fontWeight: "700" }}>
          {text.slice(start, end)}
        </Text>,
      );
    }
    position = Math.max(position, end);
  });
  if (position < text.length) parts.push(text.slice(position));
  return <Text style={style}>{parts}</Text>;
}

function ActionButton({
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
        paddingHorizontal: 10,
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

function FilterChip({
  label,
  active,
  theme,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  active: boolean;
  theme: Theme;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(onPress);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active }}
      onPressIn={fire}
      onPress={fire}
      style={{
        minHeight: 30,
        justifyContent: "center",
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.accent : "transparent",
      }}
    >
      <Text pointerEvents="none" style={{ color: active ? theme.colors.accentForeground : theme.colors.foregroundMuted, fontSize: small, fontWeight: active ? "600" : "500" }}>
        {label}
      </Text>
    </Pressable>
  );
}

const TimeRangeOption = memo(function TimeRangeOption({
  label,
  active,
  value,
  theme,
  onSelect,
}: {
  label: string;
  active: boolean;
  value: number | null;
  theme: Theme;
  onSelect: (value: number | null) => void;
}) {
  const small = theme.fontSize?.sm ?? 12;
  const fire = useImmediatePress(() => onSelect(value));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"时间筛选 " + label}
      accessibilityState={{ selected: active }}
      onPressIn={fire}
      onPress={fire}
      style={{
        minHeight: 34,
        minWidth: 54,
        paddingHorizontal: 14,
        paddingVertical: 7,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
      }}
    >
      <Text pointerEvents="none" style={{ color: active ? theme.colors.accentForeground : theme.colors.foreground, fontSize: small, fontWeight: active ? "700" : "500" }}>
        {label}
      </Text>
    </Pressable>
  );
});

const TimeRangeSelector = memo(function TimeRangeSelector({
  value,
  theme,
  onSelect,
}: {
  value: number | null;
  theme: Theme;
  onSelect: (value: number | null) => void;
}) {
  const small = theme.fontSize?.sm ?? 12;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: small }}>时间范围</Text>
      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {DAY_OPTIONS.map((option) => (
          <TimeRangeOption
            key={option.label}
            label={option.label}
            active={value === option.value}
            value={option.value}
            theme={theme}
            onSelect={onSelect}
          />
        ))}
      </View>
    </View>
  );
});

function MetaLine({
  item,
  theme,
  badge,
}: {
  item: { project: string; cwd: string | null; provider: string | null; archived: boolean; updatedAt: string | null };
  theme: Theme;
  badge?: string;
}) {
  const pieces = [item.project || item.cwd || "未知位置", item.provider, formatRelativeTime(item.updatedAt)].filter(Boolean);
  const small = theme.fontSize?.sm ?? 12;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
      {item.archived ? (
        <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: theme.colors.surface2 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: small - 1 }}>已归档</Text>
        </View>
      ) : null}
      {badge ? (
        <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: theme.colors.surface2 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: small - 1 }}>{badge}</Text>
        </View>
      ) : null}
      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: small, flexShrink: 1 }}>
        {pieces.join(" · ")}
      </Text>
    </View>
  );
}

function cardStyle(theme: Theme) {
  return {
    backgroundColor: theme.colors.surface1,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  } as const;
}

function SessionCard({
  item,
  theme,
  busy,
  forking,
  onOpen,
  onEdit,
  onToggleFavorite,
  onFork,
}: {
  item: HubSessionSummary;
  theme: Theme;
  busy: boolean;
  forking: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onToggleFavorite: () => void;
  onFork: () => void;
}) {
  const fireOpen = useImmediatePress(onOpen);
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const replyTime = item.lastReplyAt ? "最后回复 " + formatRelativeTime(item.lastReplyAt) : formatRelativeTime(item.updatedAt);
  const pieces = [item.project || item.cwd || "未知位置", item.provider, replyTime].filter(Boolean);
  const badgeStyle = { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: theme.colors.surface2 } as const;
  const badgeTextStyle = { color: theme.colors.foregroundMuted, fontSize: small - 1 } as const;
  return (
    <View style={cardStyle(theme)}>
      <Pressable accessibilityRole="button" accessibilityLabel={"打开会话 " + item.title} onPressIn={fireOpen} onPress={fireOpen} style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          {item.archived ? (
            <View style={badgeStyle}>
              <Text style={badgeTextStyle}>已归档</Text>
            </View>
          ) : null}
          {item.favorited ? (
            <View style={badgeStyle}>
              <Text style={badgeTextStyle}>已收藏</Text>
            </View>
          ) : null}
          <View style={badgeStyle}>
            <Text style={badgeTextStyle}>{item.messageCount + " 条消息"}</Text>
          </View>
        </View>
        <Text numberOfLines={2} style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}>
          {item.title}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
          {pieces.join(" · ")}
        </Text>
        {item.note ? (
          <Text numberOfLines={3} style={{ color: theme.colors.foreground, fontSize: base, lineHeight: base * 1.45 }}>
            {"备注：" + item.note}
          </Text>
        ) : null}
        {item.lastReplyPreview ? (
          <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: base, lineHeight: base * 1.45 }}>
            {item.lastReplyPreview}
          </Text>
        ) : null}
        <Text style={{ color: theme.colors.accent, fontSize: small, fontWeight: "600" }}>打开会话 →</Text>
      </Pressable>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <ActionButton label="打开会话" icon="ArrowUpRight" primary onPress={onOpen} theme={theme} />
        <ActionButton
          label={item.favorited ? "取消收藏" : "收藏"}
          icon={item.favorited ? "StarOff" : "Star"}
          danger={item.favorited}
          disabled={busy}
          onPress={onToggleFavorite}
          theme={theme}
        />
        <ActionButton
          label="Fork"
          accessibilityLabel={"Fork 会话 " + item.title}
          icon="GitFork"
          disabled={forking}
          onPress={onFork}
          theme={theme}
        />
        {item.favorited ? <ActionButton label="编辑备注" icon="Pencil" onPress={onEdit} theme={theme} /> : null}
      </View>
    </View>
  );
}

function ResultCard({
  item,
  terms,
  theme,
  busy,
  forking,
  onOpen,
  onToggleFavorite,
  onFork,
  onEditNote,
}: {
  item: HubSession;
  terms: string[];
  theme: Theme;
  busy: boolean;
  forking: boolean;
  onOpen: () => void;
  onToggleFavorite: () => void;
  onFork: () => void;
  onEditNote: () => void;
}) {
  const fireOpen = useImmediatePress(onOpen);
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  const titleRanges = rangesForTerms(item.title, terms);
  const noteRanges = rangesForTerms(item.note, terms);
  return (
    <View style={cardStyle(theme)}>
      <Pressable accessibilityRole="button" accessibilityLabel={"打开会话 " + item.title} onPressIn={fireOpen} onPress={fireOpen} style={{ gap: 6 }}>
        <Highlighted
          text={item.title}
          ranges={titleRanges}
          accent={theme.colors.accent}
          style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}
        />
        <MetaLine
          item={item}
          theme={theme}
          badge={item.matchCount > 0 ? item.matchCount + " 条消息匹配" : item.titleMatched ? "标题匹配" : undefined}
        />
        {item.note ? (
          <Text numberOfLines={3} style={{ color: theme.colors.foreground, fontSize: base, lineHeight: base * 1.45 }}>
            <Text style={{ color: theme.colors.foregroundMuted }}>备注：</Text>
            <Highlighted text={item.note} ranges={noteRanges} accent={theme.colors.accent} />
          </Text>
        ) : null}
      </Pressable>
      {item.matches.length > 0 ? (
        <View style={{ gap: 6 }}>
          {item.matches.map((match) => (
            <Pressable
              key={item.agentId + "-" + match.seq}
              accessibilityRole="button"
              accessibilityLabel={"打开匹配的消息并跳转到会话 " + item.title}
              onPressIn={fireOpen}
              onPress={fireOpen}
              style={{ flexDirection: "row", gap: 8, padding: 8, borderRadius: 8, backgroundColor: theme.colors.surface2 }}
            >
              <Text style={{ width: 32, color: theme.colors.foregroundMuted, fontSize: small, fontWeight: "600", paddingTop: 1 }}>
                {match.role === "user" ? "你" : "助手"}
              </Text>
              <View style={{ flex: 1, gap: 3 }}>
                <Highlighted
                  text={match.snippet}
                  ranges={match.highlights}
                  accent={theme.colors.accent}
                  style={{ color: theme.colors.foreground, fontSize: base, lineHeight: base * 1.45 }}
                />
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: small - 1 }}>{formatRelativeTime(match.timestamp)}</Text>
              </View>
              <Icon name="ArrowUpRight" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <ActionButton label="打开会话" icon="ArrowUpRight" primary onPress={onOpen} theme={theme} />
        <ActionButton
          label={item.favorited ? "取消收藏" : "收藏"}
          icon={item.favorited ? "StarOff" : "Star"}
          danger={item.favorited}
          disabled={busy}
          onPress={onToggleFavorite}
          theme={theme}
        />
        <ActionButton
          label="Fork"
          accessibilityLabel={"Fork 会话 " + item.title}
          icon="GitFork"
          disabled={forking}
          onPress={onFork}
          theme={theme}
        />
        {item.favorited ? <ActionButton label="编辑备注" icon="Pencil" onPress={onEditNote} theme={theme} /> : null}
      </View>
    </View>
  );
}

function InfoCard({ title, body, theme }: { title: string; body: string; theme: Theme }) {
  return (
    <View style={{ padding: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, gap: 8 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: theme.fontSize?.lg ?? 16, fontWeight: "600" }}>{title}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.base ?? 14, lineHeight: 21 }}>{body}</Text>
    </View>
  );
}

function NoteModal({
  theme,
  editing,
  onChangeDraft,
  onClose,
  onSave,
}: {
  theme: Theme;
  editing: { agentId: string; title: string; draft: string } | null;
  onChangeDraft: (draft: string) => void;
  onClose: () => void;
  onSave: (agentId: string, note: string) => void;
}) {
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;
  return (
    <Modal open={editing !== null} onOpenChange={(open) => { if (!open) onClose(); }} title="编辑备注">
      <Modal.Content>
        {editing ? (
          <View style={{ gap: 12 }}>
            <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: small }}>
              {editing.title}
            </Text>
            <TextInput
              multiline
              value={editing.draft}
              onChangeText={onChangeDraft}
              placeholder="给这个会话写点备注，之后搜索时也会匹配…"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 110,
                maxHeight: 200,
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
              <ActionButton label="取消" onPress={onClose} theme={theme} />
              <ActionButton label="保存备注" icon="Check" primary onPress={() => onSave(editing.agentId, editing.draft)} theme={theme} />
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function progressText(progress: SyncProgress | null): string {
  if (!progress) return "正在准备索引…";
  if (progress.pending > 0) return "正在索引… 已完成 " + progress.indexedAgents + "/" + progress.totalAgents + " 个会话";
  return "已索引 " + progress.indexedAgents + "/" + progress.totalAgents + " 个会话 · " + progress.totalMessages + " 条消息";
}

export function HubScreen({ theme, layout, navigation, openScreen }: PluginScreenProps) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query, 220).trim();
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [days, setDays] = useState<number | null>(DEFAULT_DAYS);
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [selectedDirectories, setSelectedDirectories] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ agentId: string; title: string; draft: string } | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [forkingId, setForkingId] = useState<string | null>(null);
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const queryClient = useQueryClient();
  const progress = useHubSync();
  const search = useRpc(hubSearchRpc);
  const sessionsRpc = useRpc(hubSessionsRpc);
  const projectsRpc = useRpc(hubProjectsRpc);
  const facetsRpc = useRpc(hubFacetsRpc);
  const forkAgent = useRpc(hubForkRpc);
  const syncNow = useRpc(hubSyncRpc);
  const { save, remove } = useFavoriteActions();

  const searching = debouncedQuery.length > 0;
  const projectsQuery = useQuery({ queryKey: ["session-hub", "projects"], queryFn: () => projectsRpc({}), staleTime: 10000 });
  const projectOptions = projectsQuery.data?.projects ?? [];
  const duplicateProjectNames = new Set<string>();
  {
    const counts = new Map<string, number>();
    for (const project of projectOptions) counts.set(project.name, (counts.get(project.name) ?? 0) + 1);
    for (const [name, count] of counts) if (count > 1) duplicateProjectNames.add(name);
  }
  const projectChipLabel = (project: { name: string; cwd: string | null }) =>
    duplicateProjectNames.has(project.name) && project.cwd ? project.name + " · " + project.cwd : project.name;
  const facetsQuery = useQuery({ queryKey: ["session-hub", "facets"], queryFn: () => facetsRpc({}), staleTime: 10000 });
  const directoryOptions = facetsQuery.data?.directories ?? [];
  const selectedProjectKey = selectedProjects.slice().sort().join("\u0001");
  const selectedDirectoryKey = selectedDirectories.slice().sort().join("\u0001");
  const directoryFilter = selectedDirectories.length > 0 ? { directories: selectedDirectories } : {};
  const results = useQuery({
    queryKey: ["session-hub", "search", debouncedQuery, favoritesOnly, days, selectedProjectKey, selectedDirectoryKey],
    queryFn: () =>
      search({
        query: debouncedQuery,
        favoritesOnly,
        limit: 60,
        days,
        ...(selectedProjects.length > 0 ? { projects: selectedProjects } : {}),
        ...directoryFilter,
      }),
    enabled: searching,
    placeholderData: keepPreviousData,
    staleTime: 3000,
    gcTime: 30000,
  });
  const sessionsQuery = useQuery({
    queryKey: ["session-hub", "sessions", favoritesOnly, days, selectedProjectKey, selectedDirectoryKey],
    queryFn: () =>
      sessionsRpc({
        favoritesOnly,
        days,
        limit: 100,
        ...(selectedProjects.length > 0 ? { projects: selectedProjects } : {}),
        ...directoryFilter,
      }),
    enabled: !searching,
    placeholderData: keepPreviousData,
    staleTime: 3000,
    gcTime: 30000,
  });
  const timeLabel = days === null ? "全部时间" : "最近 " + days + " 天";
  const projectLabel = selectedProjects.length === 0 ? "全部项目" : "已选 " + selectedProjects.length + " 个项目";
  const directoryLabel = selectedDirectories.length === 0 ? "" : "已选 " + selectedDirectories.length + " 个目录";
  const filterSummary = [timeLabel, projectLabel, directoryLabel].filter(Boolean).join(" · ");
  const hasActiveFilters =
    favoritesOnly || days !== DEFAULT_DAYS || selectedProjects.length > 0 || selectedDirectories.length > 0;

  const padding = layout.compact ? 12 : 20;
  const base = theme.fontSize?.base ?? 14;
  const small = theme.fontSize?.sm ?? 12;

  const openAgent = useCallback(
    (agentId: string) => {
      if (navigation?.openAgent) navigation.openAgent({ agentId });
      else toast.show("当前客户端不支持直接跳转，请在会话列表里打开", { variant: "warning" });
    },
    [navigation, toast],
  );

  const toggleProject = useCallback(
    (key: string) => {
      const exists = selectedProjects.includes(key);
      const next = exists ? selectedProjects.filter((item) => item !== key) : [...selectedProjects, key];
      setSelectedProjects(next);
      const name = projectOptions.find((project) => project.key === key)?.name ?? key;
      toastRef.current.show(
        next.length === 0 ? "项目筛选：全部项目" : (exists ? "已取消项目：" : "已选择项目：") + name,
        { durationMs: 1500 },
      );
    },
    [projectOptions, selectedProjects],
  );

  const clearProjectFilter = useCallback(() => {
    setSelectedProjects([]);
    toastRef.current.show("项目筛选：全部项目", { durationMs: 1500 });
  }, []);

  const toggleDirectory = useCallback(
    (key: string) => {
      const exists = selectedDirectories.includes(key);
      const next = exists ? selectedDirectories.filter((item) => item !== key) : [...selectedDirectories, key];
      setSelectedDirectories(next);
      const directory = directoryOptions.find((item) => item.key === key);
      const label = directory?.label ?? key;
      toastRef.current.show(
        next.length === 0 ? "目录筛选：全部目录" : (exists ? "已取消目录：" : "已选择目录：") + label,
        { durationMs: 1500 },
      );
    },
    [directoryOptions, selectedDirectories],
  );

  const clearDirectoryFilter = useCallback(() => {
    setSelectedDirectories([]);
    toastRef.current.show("目录筛选：全部目录", { durationMs: 1500 });
  }, []);

  const selectDays = useCallback((value: number | null) => {
    setDays(value);
    toastRef.current.show(value === null ? "时间范围：全部时间" : "时间范围：最近 " + value + " 天", { durationMs: 1800 });
  }, []);

  const toggleFavoritesOnly = useCallback(() => {
    setFavoritesOnly((current) => {
      const next = !current;
      toastRef.current.show(next ? "仅看收藏：已开启" : "仅看收藏：已关闭", { durationMs: 1500 });
      return next;
    });
  }, []);

  const resetFilters = useCallback(() => {
    setFavoritesOnly(false);
    setDays(DEFAULT_DAYS);
    setSelectedProjects([]);
    setSelectedDirectories([]);
    toastRef.current.show("已重置全部筛选", { durationMs: 1500 });
  }, []);

  const fireFavorites = useImmediatePress(toggleFavoritesOnly);
  const fireReset = useImmediatePress(resetFilters);
  const fireClearQuery = useImmediatePress(() => setQuery(""));
  const fireOpenTemplates = useImmediatePress(() => openScreen({ screenId: "templates" }));

  const openEditor = useCallback((agentId: string, title: string, note: string) => {
    setEditing({ agentId, title, draft: note });
  }, []);

  const toggleFavorite = useCallback(
    async (session: { agentId: string; favorited: boolean }) => {
      if (mutatingId) return;
      setMutatingId(session.agentId);
      try {
        if (session.favorited) {
          await remove(session.agentId);
          toast.show("已取消收藏");
        } else {
          await save(session.agentId, "");
          toast.show("已收藏此会话，可点击「编辑备注」添加备注", { variant: "success" });
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "操作失败");
      } finally {
        setMutatingId(null);
      }
    },
    [mutatingId, remove, save, toast],
  );


  const handleFork = useCallback(
    async (agentId: string) => {
      if (forkingId) return;
      setForkingId(agentId);
      try {
        const result = await forkAgent({ agentId });
        toast.show("已创建 Fork 会话：" + result.title, { variant: "success" });
        await invalidateHubQueries(queryClient);
        if (navigation?.openAgent) navigation.openAgent({ agentId: result.agentId });
        else toast.show("新会话已创建，可在工作区侧边栏打开", { variant: "info" });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Fork 失败");
      } finally {
        setForkingId(null);
      }
    },
    [forkAgent, forkingId, navigation, queryClient, toast],
  );

  const handleSaveNote = useCallback(
    async (agentId: string, note: string) => {
      try {
        await save(agentId, note);
        toast.show("备注已保存", { variant: "success" });
        setEditing(null);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "保存失败");
      }
    },
    [save, toast],
  );

  async function refreshNow() {
    try {
      toast.show("正在刷新索引…", { durationMs: 1200 });
      await syncNow({ budgetMs: 1800 });
      await invalidateHubQueries(queryClient);
      toast.show("已刷新索引", { variant: "success" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "刷新失败");
    }
  }
  const fireRefresh = useImmediatePress(() => void refreshNow());

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={{ padding, gap: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            backgroundColor: theme.colors.surface1,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 10,
            paddingHorizontal: 10,
          }}
        >
          <Icon name="Search" size={16} color={theme.colors.foregroundMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="搜索所有会话的标题、备注与对话内容…"
            placeholderTextColor={theme.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="搜索会话"
            style={{ flex: 1, paddingVertical: layout.compact ? 8 : 10, color: theme.colors.foreground, fontSize: base }}
          />
          {query.length > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" onPressIn={fireClearQuery} onPress={fireClearQuery} hitSlop={8}>
              <Icon name="X" size={16} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="仅看收藏"
            onPressIn={fireFavorites}
            onPress={fireFavorites}
            style={{
              minHeight: 30,
              justifyContent: "center",
              paddingHorizontal: 11,
              paddingVertical: 5,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: favoritesOnly ? theme.colors.accent : theme.colors.border,
              backgroundColor: favoritesOnly ? theme.colors.accent : "transparent",
            }}
          >
            <Text
              pointerEvents="none"
              style={{
                color: favoritesOnly ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                fontSize: small,
                fontWeight: "600",
              }}
            >
              仅看收藏
            </Text>
          </Pressable>
          {hasActiveFilters ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="重置筛选"
              onPressIn={fireReset}
              onPress={fireReset}
              style={{ minHeight: 30, justifyContent: "center", paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}
            >
              <Text pointerEvents="none" style={{ color: theme.colors.foregroundMuted, fontSize: small, fontWeight: "600" }}>重置筛选</Text>
            </Pressable>
          ) : null}
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 120, color: theme.colors.foregroundMuted, fontSize: small }}>
            {progressText(progress)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="立即刷新索引"
            onPressIn={fireRefresh}
            onPress={fireRefresh}
            style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 30, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: theme.colors.surface2 }}
          >
            <Icon name="RefreshCw" size={12} color={theme.colors.foreground} />
            <Text pointerEvents="none" style={{ color: theme.colors.foreground, fontSize: small }}>刷新索引</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="打开快捷文案"
            onPressIn={fireOpenTemplates}
            onPress={fireOpenTemplates}
            style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 30, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: theme.colors.surface2 }}
          >
            <Icon name="FileText" size={12} color={theme.colors.foreground} />
            <Text pointerEvents="none" style={{ color: theme.colors.foreground, fontSize: small }}>快捷文案</Text>
          </Pressable>
        </View>
        <View style={{ gap: 8 }}>
            <TimeRangeSelector value={days} theme={theme} onSelect={selectDays} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ width: 30, color: theme.colors.foregroundMuted, fontSize: small }}>项目</Text>
              <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <FilterChip
                  label="全部"
                  active={selectedProjects.length === 0}
                  theme={theme}
                  accessibilityLabel="项目筛选 全部"
                  onPress={clearProjectFilter}
                />
                {projectOptions.map((project) => (
                  <FilterChip
                    key={project.key}
                    label={projectChipLabel(project)}
                    active={selectedProjects.includes(project.key)}
                    theme={theme}
                    accessibilityLabel={"项目筛选 " + project.name}
                    onPress={() => toggleProject(project.key)}
                  />
                ))}
              </View>
            </View>
            {directoryOptions.length > 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ width: 30, color: theme.colors.foregroundMuted, fontSize: small }}>目录</Text>
                <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <FilterChip
                    label="全部"
                    active={selectedDirectories.length === 0}
                    theme={theme}
                    accessibilityLabel="目录筛选 全部"
                    onPress={clearDirectoryFilter}
                  />
                  {directoryOptions.map((directory) => (
                    <FilterChip
                      key={directory.key}
                      label={directory.label}
                      active={selectedDirectories.includes(directory.key)}
                      theme={theme}
                      accessibilityLabel={"目录筛选 " + directory.label}
                      onPress={() => toggleDirectory(directory.key)}
                    />
                  ))}
                </View>
              </View>
            ) : null}
        </View>
      </View>

      {searching ? (
        results.isPending && !results.data ? (
          <Loading />
        ) : results.isError && !results.data ? (
          <View style={{ padding, gap: 10 }}>
            <InfoCard title="搜索失败" body={results.error instanceof Error ? results.error.message : String(results.error)} theme={theme} />
            <View style={{ flexDirection: "row" }}>
              <ActionButton label="重试" icon="RefreshCw" onPress={() => { toast.show("正在重新加载…", { durationMs: 1200 }); void results.refetch(); }} theme={theme} />
            </View>
          </View>
        ) : (
          <FlatList<HubSession>
            data={results.data?.sessions ?? []}
            keyExtractor={(item) => item.agentId}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding, gap: 10, paddingBottom: padding * 2 }}
            ListHeaderComponent={
              results.data ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: small, paddingBottom: 4 }}>
                  {
                    "找到 " +
                    results.data.totalSessions +
                    " 个会话" +
                    (results.data.totalSessions > results.data.sessions.length ? "，显示前 " + results.data.sessions.length + " 个" : "") +
                    " · " +
                    filterSummary +
                    " · " +
                    results.data.tookMs +
                    " ms" +
                    (results.isFetching ? " · 更新中…" : "")
                  }
                </Text>
              ) : null
            }
            ListEmptyComponent={
              <InfoCard
                title="没有找到匹配的会话"
                body={
                  "没有会话包含 “" +
                  debouncedQuery +
                  "”。试试更短的关键词，或放宽筛选（当前：" +
                  filterSummary +
                  (favoritesOnly ? "，仅看收藏" : "") +
                  "）。"
                }
                theme={theme}
              />
            }
            renderItem={({ item }) => (
              <ResultCard
                item={item}
                terms={results.data?.terms ?? []}
                theme={theme}
                busy={mutatingId === item.agentId}
                forking={forkingId === item.agentId}
                onOpen={() => openAgent(item.agentId)}
                onToggleFavorite={() => void toggleFavorite(item)}
                onFork={() => void handleFork(item.agentId)}
                onEditNote={() => openEditor(item.agentId, item.title, item.note)}
              />
            )}
          />
        )
      ) : sessionsQuery.isPending && !sessionsQuery.data ? (
        <Loading />
      ) : sessionsQuery.isError && !sessionsQuery.data ? (
        <View style={{ padding, gap: 10 }}>
          <InfoCard
            title="读取会话列表失败"
            body={sessionsQuery.error instanceof Error ? sessionsQuery.error.message : String(sessionsQuery.error)}
            theme={theme}
          />
          <View style={{ flexDirection: "row" }}>
            <ActionButton label="重试" icon="RefreshCw" onPress={() => { toast.show("正在重新加载…", { durationMs: 1200 }); void sessionsQuery.refetch(); }} theme={theme} />
          </View>
        </View>
      ) : (
        <FlatList<HubSessionSummary>
          data={sessionsQuery.data?.sessions ?? []}
          keyExtractor={(item) => item.agentId}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding, gap: 10, paddingBottom: padding * 2 }}
          ListHeaderComponent={
            sessionsQuery.data ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: small, paddingBottom: 4 }}>
                {
                  "共 " +
                  sessionsQuery.data.totalSessions +
                  " 个会话 · 按最后 AI 回复倒序" +
                  (sessionsQuery.data.totalSessions > sessionsQuery.data.sessions.length ? "，显示前 " + sessionsQuery.data.sessions.length + " 个" : "") +
                  " · " +
                  filterSummary +
                  " · " +
                  sessionsQuery.data.tookMs +
                  " ms" +
                  (sessionsQuery.isFetching ? " · 更新中…" : "")
                }
              </Text>
            ) : null
          }
          ListEmptyComponent={
            favoritesOnly ? (
              <InfoCard
                title="还没有收藏的会话"
                body={"· 打开任意会话，点击输入框上方的「收藏」胶囊即可收藏\n· 再次点击胶囊可以编辑备注\n· 取消上方「仅看收藏」可查看全部会话"}
                theme={theme}
              />
            ) : (
              <InfoCard
                title="没有符合条件的会话"
                body={"当前筛选：" + filterSummary + "。可以切换到更长时间范围（例如 30 天 或 全部），或放宽项目/目录筛选。"}
                theme={theme}
              />
            )
          }
          renderItem={({ item }) => (
            <SessionCard
              item={item}
              theme={theme}
              busy={mutatingId === item.agentId}
              forking={forkingId === item.agentId}
              onOpen={() => openAgent(item.agentId)}
              onEdit={() => openEditor(item.agentId, item.title, item.note)}
              onToggleFavorite={() => void toggleFavorite(item)}
              onFork={() => void handleFork(item.agentId)}
            />
          )}
        />
      )}

      {results.isFetching && searching ? (
        <View style={{ position: "absolute", top: 8, right: 8 }}>
          <ActivityIndicator size="small" />
        </View>
      ) : null}

      <NoteModal
        theme={theme}
        editing={editing}
        onChangeDraft={(draft) => setEditing((current) => (current ? { ...current, draft } : current))}
        onClose={() => setEditing(null)}
        onSave={(agentId, note) => void handleSaveNote(agentId, note)}
      />
    </View>
  );
}

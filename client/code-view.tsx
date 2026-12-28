import { FlatList } from "@getpaseo/plugin/client/ui";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { memo, useMemo } from "react";
import { Text, View } from "react-native";
import { getGithubCodePalette, type GithubCodePalette } from "./github-theme";

type Theme = PluginScreenProps["theme"];

const MAX_CODE_LINES = 10000;

const CodeLineRow = memo(function CodeLineRow({
  line,
  lineNumber,
  codeSize,
  lineHeight,
  mono,
  palette,
}: {
  line: string;
  lineNumber: number;
  codeSize: number;
  lineHeight: number;
  mono: string;
  palette: GithubCodePalette;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "stretch" }}>
      <View style={{ width: 54, backgroundColor: palette.gutterBg, alignItems: "flex-end", paddingRight: 12 }}>
        <Text style={{ color: palette.lineNumber, fontSize: codeSize, lineHeight, fontFamily: mono }}>{lineNumber}</Text>
      </View>
      <Text
        selectable
        style={{
          flex: 1,
          paddingLeft: 12,
          paddingRight: 12,
          color: palette.text,
          fontSize: codeSize,
          lineHeight,
          fontFamily: mono,
        }}
      >
        {line.length > 0 ? line : " "}
      </Text>
    </View>
  );
});

/** GitHub-themed virtualized code viewer with line numbers. */
export function CodeLines({
  content,
  theme,
  layout,
}: {
  content: string;
  theme: Theme;
  layout: PluginScreenProps["layout"];
}) {
  const codeSize = theme.fontSize?.code ?? 13;
  const lineHeight = codeSize * 1.6;
  const mono = layout.platform === "ios" ? "Menlo" : "monospace";
  const palette = getGithubCodePalette(theme);
  const { lines, clipped } = useMemo(() => {
    const all = content.length > 0 ? content.split("\n") : [];
    if (all.length > MAX_CODE_LINES) return { lines: all.slice(0, MAX_CODE_LINES), clipped: true };
    return { lines: all, clipped: false };
  }, [content]);
  if (content.length === 0) {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.base ?? 14 }}>空文件</Text>
      </View>
    );
  }
  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        marginHorizontal: 12,
        marginTop: 8,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: palette.border,
        borderRadius: 8,
        backgroundColor: palette.bg,
        overflow: "hidden",
      }}
    >
      <FlatList<string>
        data={lines}
        keyExtractor={(_, index) => String(index)}
        initialNumToRender={60}
        maxToRenderPerBatch={60}
        windowSize={5}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingVertical: 8 }}
        ListFooterComponent={
          clipped ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: 12, paddingHorizontal: 12, paddingTop: 6 }}>
              文件行数较多，仅显示前 {MAX_CODE_LINES} 行
            </Text>
          ) : null
        }
        renderItem={({ item, index }) => (
          <CodeLineRow
            line={item}
            lineNumber={index + 1}
            codeSize={codeSize}
            lineHeight={lineHeight}
            mono={mono}
            palette={palette}
          />
        )}
      />
    </View>
  );
}

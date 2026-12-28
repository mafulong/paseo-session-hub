import type { PluginScreenProps } from "@getpaseo/plugin/client";

type Theme = PluginScreenProps["theme"];

export interface GithubCodePalette {
  dark: boolean;
  bg: string;
  gutterBg: string;
  border: string;
  text: string;
  muted: string;
  lineNumber: string;
  hunkBg: string;
  hunkText: string;
  addBg: string;
  addGutter: string;
  addSign: string;
  addText: string;
  delBg: string;
  delGutter: string;
  delSign: string;
  delText: string;
}

function parseColor(value: string): { r: number; g: number; b: number } | null {
  const text = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(text)) {
    return {
      r: parseInt(text.slice(1, 3), 16),
      g: parseInt(text.slice(3, 5), 16),
      b: parseInt(text.slice(5, 7), 16),
    };
  }
  if (/^#[0-9a-fA-F]{3}$/.test(text)) {
    return {
      r: parseInt(text[1]! + text[1], 16),
      g: parseInt(text[2]! + text[2], 16),
      b: parseInt(text[3]! + text[3], 16),
    };
  }
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(text);
  if (match) return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]) };
  return null;
}

export function isDarkTheme(theme: Theme): boolean {
  const bg = parseColor(theme.colors.surface0) ?? parseColor(theme.colors.foreground);
  if (!bg) return false;
  const luminance = (0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b) / 255;
  return luminance < 0.45;
}

const GITHUB_LIGHT: GithubCodePalette = {
  dark: false,
  bg: "#ffffff",
  gutterBg: "#f6f8fa",
  border: "#d0d7de",
  text: "#1f2328",
  muted: "#656d76",
  lineNumber: "#8c959f",
  hunkBg: "#ddf4ff",
  hunkText: "#0550ae",
  addBg: "#e6ffec",
  addGutter: "#ccffd8",
  addSign: "#1a7f37",
  addText: "#116329",
  delBg: "#ffebe9",
  delGutter: "#ffd7d5",
  delSign: "#cf222e",
  delText: "#82071e",
};

const GITHUB_DARK: GithubCodePalette = {
  dark: true,
  bg: "#0d1117",
  gutterBg: "#161b22",
  border: "#30363d",
  text: "#e6edf3",
  muted: "#8b949e",
  lineNumber: "#6e7681",
  hunkBg: "rgba(56, 139, 253, 0.15)",
  hunkText: "#58a6ff",
  addBg: "rgba(46, 160, 67, 0.15)",
  addGutter: "rgba(46, 160, 67, 0.30)",
  addSign: "#3fb950",
  addText: "#7ee787",
  delBg: "rgba(248, 81, 73, 0.15)",
  delGutter: "rgba(248, 81, 73, 0.30)",
  delSign: "#f85149",
  delText: "#ffa198",
};

const paletteCache = new Map<string, GithubCodePalette>();

/** GitHub-style code palette adapted to the current Paseo light or dark surface (cached by surface colors). */
export function getGithubCodePalette(theme: Theme): GithubCodePalette {
  const key = theme.colors.surface0 + "|" + theme.colors.foreground;
  const cached = paletteCache.get(key);
  if (cached) return cached;
  const palette = isDarkTheme(theme) ? GITHUB_DARK : GITHUB_LIGHT;
  if (paletteCache.size >= 8) paletteCache.clear();
  paletteCache.set(key, palette);
  return palette;
}

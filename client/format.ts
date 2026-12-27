export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const diff = Date.now() - time;
  const minute = 60000;
  const hour = 3600000;
  const day = 86400000;
  if (diff < minute) return "刚刚";
  if (diff < hour) return Math.floor(diff / minute) + " 分钟前";
  if (diff < day) return Math.floor(diff / hour) + " 小时前";
  if (diff < 30 * day) return Math.floor(diff / day) + " 天前";
  const date = new Date(time);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return date.getFullYear() + "-" + mm + "-" + dd;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Case-insensitive ranges of every term in text, merged and capped. */
export function rangesForTerms(text: string, terms: string[]): Array<{ start: number; end: number }> {
  if (!text) return [];
  const list = terms.map((term) => term.trim()).filter((term) => term.length > 0);
  if (list.length === 0) return [];
  const ranges: Array<{ start: number; end: number }> = [];
  for (const term of list) {
    const re = new RegExp(escapeRegExp(term), "gi");
    let match: RegExpExecArray | null;
    let guard = 0;
    while ((match = re.exec(text)) !== null && guard < 40) {
      guard++;
      if (match[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      if (range.end > last.end) last.end = range.end;
    } else {
      merged.push({ ...range });
    }
  }
  return merged.slice(0, 30);
}

/**
 * HTML helpers for imported pages. Pages are attacker-controlled, so everything here walks the
 * string once with indexOf instead of using backtracking regexes, which can take seconds of CPU
 * on a crafted page (for example thousands of unclosed <script> tags).
 */

const SKIP = new Set(["script", "style", "noscript", "svg", "nav", "footer", "header", "form", "iframe", "template"]);
const BREAK = new Set(["p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "td", "th", "section", "ul", "ol"]);
const isNameChar = (c: string | undefined) => !!c && /[a-z0-9-]/.test(c);

/** Index of the first `<name` that is a whole tag name, at or after `from`, or -1. */
function findOpen(lower: string, name: string, from: number): number {
  for (let i = lower.indexOf("<" + name, from); i >= 0; i = lower.indexOf("<" + name, i + 1)) {
    if (!isNameChar(lower[i + 1 + name.length])) return i;
  }
  return -1;
}

/** Inner text of every `<script type="application/ld+json">` block, in page order. */
export function jsonLdBlocks(html: string): string[] {
  const lower = html.toLowerCase();
  const out: string[] = [];
  let i = 0;
  for (;;) {
    const open = findOpen(lower, "script", i);
    if (open < 0) break;
    const gt = lower.indexOf(">", open);
    if (gt < 0) break;
    const close = lower.indexOf("</script", gt);
    if (close < 0) break; // no closing tag anywhere later, so no later block can close either
    const tag = lower.slice(open, Math.min(gt, open + 500));
    if (/type\s*=\s*["']?application\/ld\+json/.test(tag)) out.push(html.slice(gt + 1, close));
    i = close + 8;
  }
  return out;
}

/** The first <article> or <main> element, or the whole page. */
function mainContent(html: string, lower: string): string {
  const candidates = (["article", "main"] as const)
    .map((name) => ({ name, at: findOpen(lower, name, 0) }))
    .filter((c) => c.at >= 0)
    .sort((a, b) => a.at - b.at);
  for (const c of candidates) {
    const close = lower.indexOf("</" + c.name, c.at);
    if (close >= 0) return html.slice(c.at, close);
  }
  return html;
}

const decode = (s: string) =>
  s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/** Strip a page down to readable text for the LLM fallback (PLAN.md 4.1 step 3). */
export function htmlToText(page: string, maxChars = 20_000): string {
  const html = mainContent(page, page.toLowerCase());
  const lower = html.toLowerCase();
  const out: string[] = [];
  let size = 0;
  let i = 0;
  const n = html.length;
  while (i < n && size < maxChars * 2) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      out.push(html.slice(i));
      break;
    }
    if (lt > i) {
      out.push(html.slice(i, lt));
      size += lt - i;
    }
    if (lower.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end < 0) break;
      out.push(" ");
      i = end + 3;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt < 0) break; // an unclosed tag runs to the end of the page: drop it
    const closing = lower[lt + 1] === "/";
    let j = lt + (closing ? 2 : 1);
    while (j < gt && isNameChar(lower[j])) j++;
    const name = lower.slice(lt + (closing ? 2 : 1), j);
    if (!closing && SKIP.has(name)) {
      const close = lower.indexOf("</" + name, gt);
      if (close < 0) break;
      const end = lower.indexOf(">", close);
      out.push(" ");
      i = end < 0 ? n : end + 1;
      continue;
    }
    if ((closing && BREAK.has(name)) || name === "br") out.push("\n");
    i = gt + 1;
  }
  return decode(out.join(""))
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t\n]*/g, "\n")
    .trim()
    .slice(0, maxChars);
}

/** Replace every complete `<...>` tag with a space, in one pass. An unclosed `<` is kept as text. */
export function stripTags(s: string): string {
  const out: string[] = [];
  let i = 0;
  for (;;) {
    const lt = s.indexOf("<", i);
    if (lt < 0) break;
    const gt = s.indexOf(">", lt + 1);
    if (gt < 0) break;
    out.push(s.slice(i, lt), " ");
    i = gt + 1;
  }
  out.push(s.slice(i));
  return out.join("");
}

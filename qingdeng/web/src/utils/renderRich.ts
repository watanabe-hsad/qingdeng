import DOMPurify from "dompurify";
import katex from "katex";
import { marked } from "marked";

marked.setOptions({
  breaks: true,
  gfm: true,
});

function renderKatex(tex: string, displayMode: boolean): string {
  // Legacy banks write elementary functions without a backslash ("cos x").
  // Protect \text{...} groups so their prose is never treated as math.
  const textGroups: string[] = [];
  const masked = tex.trim().replace(/\\(?:text|mathrm|operatorname)\s*\{[^{}]*\}/g, (m) => {
    const idx = textGroups.push(m) - 1;
    return `${idx}`;
  });
  const normalized = masked
    .replace(/(?<!\\)\b(sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|exp|lim|max|min|sup|inf|det|gcd)\b/g, "\\$1")
    // TeX control words must not run into the next token: "\qquadP" is an
    // undefined command, not "\qquad" followed by P.
    .replace(/\\(qquad|quad|,|;|!|:)(?=[A-Za-z\\])/g, "\\$1 ")
    .replace(/(\d+)/g, (_, i) => textGroups[Number(i)] ?? "");
  try {
    return katex.renderToString(normalized, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c);
}

/**
 * Decide whether a $...$ pair is real inline math rather than a currency span.
 * "$1$" and "$AB$" are math; "$50 and $" / "$268 billion" are prose.
 */
function shouldRenderInlineMath(raw: string): boolean {
  const tex = raw.trim();
  if (!tex) return false;
  // Any TeX command / escaped symbol is certainly math.
  if (/\\/.test(tex)) return true;
  if (/[①-⑳Ⅰ-Ⅻ❶-❿]/.test(tex)) return true;
  if (!/\s/.test(tex)) {
    // Compact spans: 0.95, −1, n−1, 1..11, n!, O(1), P(A), R>1, x,y, a_i
    if (/^-?[A-Za-z0-9]+$/.test(tex)) return true;
    if (/^-?\d[\d.]*$/.test(tex)) return true;
    if (/^[A-Za-z][+\-*/]$/.test(tex)) return true;
    if (/[A-Za-z0-9][+\-*/]$/.test(tex)) return true;
    if (/[A-Za-z0-9]-[A-Za-z0-9]/.test(tex)) return true;
    if (/\.\./.test(tex)) return true;
    if (/[^A-Za-z0-9.\-–—]/.test(tex)) return true;
    return false;
  }
  // Spaced spans: leave currency/prose ("$26 a barrel ... $10") untouched.
  if (/^(?:sin|cos|tan|cot|sec|csc|log|ln|exp|lim|max|min|det)\s/.test(tex)) return true; // "cos x"
  if (/^[\d\s.,;:%]+$/.test(tex)) return true; // "11, 1, 2, 12, 35", "25 %"
  if (/[\^_{}=<>⊕⊗≤≥≠≈±×÷|]/.test(tex)) return true; // "SF ⊕ OF", "{0.15, ...}"
  if (/\s[+\-*/]\s/.test(tex)) return true; // "n - 1", "x + y"
  if (/^[A-Za-z]\s*\(\s*[A-Za-z0-9+\-*/^_ ]{1,12}\s*\)$/.test(tex)) return true; // "$O ( n )$"
  if (tex.length <= 20 && /[一-鿿]/.test(tex) && /[(),]/.test(tex)) return true; // "(IP, 端口)"
  // "e+1, 2t+1", "f(x), g(x)", "[2, 8]", "x y": no real prose word.
  const proseWords = tex.match(/[A-Za-z]{3,}/g);
  if (!proseWords && /[()[\]]/.test(tex)) return true;
  if (!proseWords && /[+\-*/]/.test(tex)) return true;
  if (!proseWords && /^[A-Za-z0-9\s,'′]+$/.test(tex)) return true;
  return false;
}

/**
 * Render Markdown + LaTeX safely.
 * Protects fenced code blocks & inline code first, then extracts $$...$$, \[...\], $...$, \(...\)
 * so marked doesn't mangle underscores or backslashes inside formulas.
 */
function normalizeAssetUrls(src: string): string {
  // Legacy 953 stems use /953-img/... while the server mounts them at
  // /static/953-img/... . Rewrite so images resolve in the app and in print.
  return src.replace(/(["'(])\/(953-img|953-figs)\//g, "$1/static/$2/");
}

export function renderMarkdownMath(src: string): string {
  if (!src) return "";
  src = normalizeAssetUrls(src);
  const codeTokens: string[] = [];
  const mathTokens: Array<{ tex: string; display: boolean }> = [];

  // 1) Stash fenced code blocks and inline code
  let text = src.replace(/```[\s\S]*?```|`[^`\n]+`/g, (m) => {
    const idx = codeTokens.push(m) - 1;
    return `@@CODE_TOKEN_${idx}@@`;
  });

  // Some legacy content escapes display delimiters as \$\$ ... \$\$.
  text = text.replace(/\\\$\\\$/g, "$$");

  // 2) Stash display math $$...$$ and \[...\]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
    const idx = mathTokens.push({ tex, display: true }) - 1;
    return `\n@@MATH_TOKEN_${idx}@@\n`;
  });
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => {
    const idx = mathTokens.push({ tex, display: true }) - 1;
    return `\n@@MATH_TOKEN_${idx}@@\n`;
  });

  // 3) Stash inline math \(...\) and $...$
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => {
    const idx = mathTokens.push({ tex, display: false }) - 1;
    return `@@MATH_TOKEN_${idx}@@`;
  });
  text = text.replace(/(?<!\\)\$([^$]+?)(?<!\\)\$/g, (full, tex) => {
    const trimmed = String(tex).trim();
    if (!shouldRenderInlineMath(trimmed)) return full;
    const idx = mathTokens.push({ tex: trimmed, display: false }) - 1;
    return `@@MATH_TOKEN_${idx}@@`;
  });

  // 3b) Legacy graph notation such as <b,f> or <N1, 1> is not an HTML tag;
  // escape it so marked/DOMPurify keep the vertices instead of eating them.
  text = text.replace(/<\s*([A-Za-z0-9]+(?:\s*,\s*[A-Za-z0-9]+)+)\s*>/g, (_, inner) => `&lt;${inner}&gt;`);

  // 4) Restore code before running marked
  text = text.replace(/@@CODE_TOKEN_(\d+)@@/g, (_, idx) => codeTokens[Number(idx)] || "");

  // 5) Parse markdown
  let html = marked.parse(text, { async: false }) as string;

  // 6) Restore rendered KaTeX
  html = html.replace(/@@MATH_TOKEN_(\d+)@@/g, (_, idx) => {
    const tok = mathTokens[Number(idx)];
    if (!tok) return "";
    return renderKatex(tok.tex, tok.display);
  });

  return sanitizeHtml(html);
}

/**
 * Render pre-existing HTML from legacy question banks (408 / math),
 * also upgrading any raw $...$ / $$...$$ expressions inside text nodes.
 */
/**
 * Convert the raw TeX delimiters inside a single text node into KaTeX.
 * Returns null when the node contains no renderable math so the caller can
 * leave currency/prose nodes untouched.
 */
function convertTextNodeMath(text: string): string | null {
  const sentinel = "";
  const src = text.replace(/\\\$/g, sentinel);
  const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$([^$]+?)(?<!\\)\$/g;
  let out = "";
  let last = 0;
  let changed = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const tex = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
    const display = Boolean(m[1] || m[2]);
    if (!display && !shouldRenderInlineMath(tex.trim())) continue;
    out += escapeHtml(src.slice(last, m.index).replaceAll(sentinel, "$"));
    out += renderKatex(tex, display);
    last = m.index + m[0].length;
    changed = true;
  }
  if (!changed) {
    // Unescape literal dollar signs (assembly syntax such as "int \$0x80").
    return text.includes("\\$") ? escapeHtml(text.replace(/\\\$/g, "$")) : null;
  }
  out += escapeHtml(src.slice(last).replaceAll(sentinel, "$"));
  return out;
}

function texFromHtml(tex: string): string {
  return tex
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"');
}

/**
 * Render pre-existing HTML from legacy question banks (408 / math),
 * also upgrading any raw $...$ / $$...$$ expressions inside text nodes
 * (including fragments that already contain some rendered KaTeX).
 */
export function renderBankHtml(rawHtml: string): string {
  if (!rawHtml) return "";
  rawHtml = normalizeAssetUrls(rawHtml);
  // Scanned 408 diagrams sometimes carry the source site's tiled watermark.
  let html = rawHtml
    .replace(/<pattern\b[^>]*id="watermark-pattern"[^>]*>[\s\S]*?<\/pattern>/gi, "")
    .replace(/<rect\b[^>]*fill="url\(#watermark-pattern\)"[^>]*>\s*<\/rect>/gi, "")
    .replace(/<rect\b[^>]*fill="url\(#watermark-pattern\)"[^>]*\/>/gi, "")
    .replace(/408真题系统/g, "");
  // Display math may be split across HTML tags (legacy banks insert <br> inside
  // $$...$$). Handle those spans at the string level before walking text nodes.
  if (html.includes("$$") || html.includes("\\[")) {
    html = html
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => renderKatex(texFromHtml(tex), true))
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => renderKatex(texFromHtml(tex), true));
  }
  // Edge/vertex notation in legacy HTML (<b,f>, <N1, 1>) must survive as text.
  html = html.replace(/<\s*([A-Za-z0-9]+(?:\s*,\s*[A-Za-z0-9]+)+)\s*>/g, (_, inner) => `&lt;${inner}&gt;`);
  if (
    typeof DOMParser !== "undefined" &&
    (html.includes("$") || html.includes("\\(") || html.includes("\\["))
  ) {
    try {
      const doc = new DOMParser().parseFromString(
        `<body><div id="qd-bank-root">${html}</div></body>`,
        "text/html"
      );
      const root = doc.getElementById("qd-bank-root");
      if (root) {
        const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes: Text[] = [];
        while (walker.nextNode()) nodes.push(walker.currentNode as Text);
        for (const node of nodes) {
          const parent = node.parentElement;
          // Never touch formulas that KaTeX already rendered, or code samples.
          if (!parent || parent.closest(".katex, annotation, code, pre, script, style")) continue;
          const converted = convertTextNodeMath(node.nodeValue || "");
          if (!converted) continue;
          const holder = doc.createElement("span");
          holder.innerHTML = converted;
          node.parentNode?.replaceChild(holder, node);
        }
        html = root.innerHTML;
      }
    } catch {
      // Fall through to the string-based path below.
    }
  }
  // String-based fallback for environments without DOMParser.
  if (typeof DOMParser === "undefined" && (html.includes("$") || html.includes("\\(") || html.includes("\\["))) {
    html = html
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => renderKatex(tex, true))
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => renderKatex(tex, true))
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => renderKatex(tex, false))
      .replace(/(?<!\\)\$([^$]+?)(?<!\\)\$/g, (full, tex) => {
        const trimmed = String(tex).trim();
        if (!shouldRenderInlineMath(trimmed)) return full;
        return renderKatex(trimmed, false);
      });
  }
  return sanitizeHtml(html);
}

const BARE_LATEX_CMD_RE =
  /\\(?:frac|dfrac|tfrac|sqrt|pi|infty|alpha|beta|gamma|delta|lambda|mu|sigma|theta|phi|psi|omega|le|ge|neq|pm|mp|cdot|times|div|sum|prod|int|iint|iiint|oint|lim|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|ln|log|exp|vec|hat|bar|overline|underline|left|right|text|mathrm|mathbf|mathbb|partial|nabla|forall|exists|in|notin|subset|cup|cap|oplus|otimes|to|rightarrow|Rightarrow)\b/;

/**
 * Render a compact inline snippet (such as a short fill-in-the-blank or choice answer)
 * with KaTeX support. Handles both delimited ($...$, \(...\), $$...$$) and bare LaTeX
 * formulas like `\frac{1}{2}` or `e^{-2}`, without wrapping in block `<p>` tags.
 */
export function renderInlineMath(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  // Convert display delimiters to inline math so short answers stay compact on one line
  const normalized = trimmed
    .replace(/\\\$\\\$/g, "$$")
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => `$${String(tex).trim()}$`)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => `$${String(tex).trim()}$`);

  if (normalized.includes("$") || normalized.includes("\\(")) {
    const converted = convertTextNodeMath(normalized);
    if (converted) return sanitizeHtml(converted);
  }

  // Bare LaTeX without $ delimiters (common in fill-in-the-blank answers)
  if (BARE_LATEX_CMD_RE.test(normalized) && !/[一-鿿]{2,}/.test(normalized)) {
    return sanitizeHtml(renderKatex(normalized, false));
  }
  if (/^[A-Za-z0-9+\-*/=().,\s^_{}|]+$/.test(normalized) && /[\^_{}]/.test(normalized)) {
    return sanitizeHtml(renderKatex(normalized, false));
  }

  return escapeHtml(trimmed);
}

function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ADD_TAGS: [
      "math",
      "semantics",
      "mrow",
      "mi",
      "mo",
      "mn",
      "msup",
      "msub",
      "msubsup",
      "mfrac",
      "msqrt",
      "mroot",
      "mtext",
      "mspace",
      "mtable",
      "mtr",
      "mtd",
      "mover",
      "munder",
      "munderover",
      "annotation",
      "svg",
      "path",
      "line",
      "rect",
      "g",
    ],
    ADD_ATTR: [
      "class",
      "style",
      "aria-hidden",
      "encoding",
      "xmlns",
      "viewBox",
      "d",
      "width",
      "height",
      "preserveAspectRatio",
      "colspan",
      "rowspan",
    ],
  });
}

/**
 * DOM & sentence helpers for universal English click-to-lookup + collocation detection.
 */

const ABBREV_END_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|Jr|Sr|St|vs|etc|e\.g|i\.e|No|Fig|Para|Line|U\.S|U\.K|Inc|Ltd|Co|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec)\.$/i;

/**
 * Extract the containing sentence around `offset` inside a text block,
 * returning both the cleaned sentence string and the exact adjusted character
 * offset of the clicked word inside that returned sentence.
 */
export function extractSentenceWithOffset(
  block: string,
  offset: number
): { sentence: string; offset: number } {
  if (!block) return { sentence: "", offset: 0 };
  const clampedOffset = Math.max(0, Math.min(offset, Math.max(0, block.length - 1)));

  let start = 0;
  for (let i = clampedOffset; i > 0; i--) {
    const ch = block[i - 1];
    if (ch === "\n" || ch === "。" || ch === "！" || ch === "？") {
      start = i;
      break;
    }
    if ((ch === "." || ch === "!" || ch === "?") && /\s/.test(block[i] || "")) {
      const before = block.slice(Math.max(0, i - 10), i);
      if (ch === "." && ABBREV_END_RE.test(before)) continue;
      start = i + 1;
      break;
    }
  }

  let end = block.length;
  for (let i = clampedOffset; i < block.length; i++) {
    const ch = block[i];
    if (ch === "\n" || ch === "。" || ch === "！" || ch === "？") {
      end = i;
      break;
    }
    if (
      (ch === "." || ch === "!" || ch === "?") &&
      (i + 1 === block.length || /[\s"”'’)\]]/.test(block[i + 1] || ""))
    ) {
      const before = block.slice(Math.max(0, i - 9), i + 1);
      if (ch === "." && ABBREV_END_RE.test(before)) continue;
      end = i + 1;
      break;
    }
  }

  // Collapse internal whitespace while tracking the adjusted offset accurately
  const rawSlice = block.slice(start, end);
  const rawRel = Math.max(0, clampedOffset - start);

  let normalized = "";
  let adjOffset = 0;
  let offsetMapped = false;
  let inSpace = true; // trims leading whitespace

  for (let i = 0; i < rawSlice.length; i++) {
    if (!offsetMapped && i >= rawRel) {
      adjOffset = normalized.length;
      offsetMapped = true;
    }
    const ch = rawSlice[i];
    if (/\s/.test(ch)) {
      if (!inSpace) {
        normalized += " ";
        inSpace = true;
      }
    } else {
      normalized += ch;
      inSpace = false;
    }
  }
  normalized = normalized.trimEnd();
  if (!offsetMapped) adjOffset = normalized.length;

  if (normalized.length <= 360) {
    return { sentence: normalized, offset: Math.min(adjOffset, normalized.length) };
  }

  // Long run-on sentence: center a ~340-char window on word boundary around adjOffset
  let sliceStart = Math.max(0, adjOffset - 150);
  if (sliceStart > 0) {
    const nextSpace = normalized.indexOf(" ", sliceStart);
    if (nextSpace > 0 && nextSpace < adjOffset) sliceStart = nextSpace + 1;
  }
  let sliceEnd = Math.min(normalized.length, sliceStart + 340);
  if (sliceEnd < normalized.length) {
    const prevSpace = normalized.lastIndexOf(" ", sliceEnd);
    if (prevSpace > adjOffset + 20) sliceEnd = prevSpace;
  }

  return {
    sentence: normalized.slice(sliceStart, sliceEnd).trim(),
    offset: Math.max(0, adjOffset - sliceStart),
  };
}

/**
 * Given a clicked `<span class="english-word">` element inside rendered HTML,
 * compute the containing sentence and exact character offset of the clicked word.
 */
export function extractBlockContextForElement(wordEl: HTMLElement): {
  sentence: string;
  offset: number;
} {
  const blockEl =
    wordEl.closest("p, li, blockquote, td, th, h1, h2, h3, h4, .english-sentence-unit, .rich-content") ||
    wordEl.parentElement;
  if (!blockEl) {
    return { sentence: (wordEl.textContent || "").trim(), offset: 0 };
  }

  const blockText = blockEl.textContent || "";
  let offsetInBlock = 0;
  try {
    const range = document.createRange();
    range.selectNodeContents(blockEl);
    range.setEndBefore(wordEl);
    offsetInBlock = range.toString().length;
  } catch {
    const word = (wordEl.textContent || "").trim();
    const idx = word ? blockText.indexOf(word) : -1;
    offsetInBlock = idx >= 0 ? idx : 0;
  }

  return extractSentenceWithOffset(blockText, offsetInBlock);
}

const ENGLISH_WORD_RE = /[A-Za-z]{2,}(?:['’][A-Za-z]+)*(?:-[A-Za-z]+)*/g;

/**
 * Post-process sanitized HTML so English words (>= 2 letters) in text nodes become
 * `<span class="english-word">...</span>` click targets, without touching KaTeX math,
 * code blocks, links, buttons, or HTML attributes.
 */
export function wrapEnglishWordsInHtml(html: string): string {
  if (!html || !/[A-Za-z]{2,}/.test(html) || typeof DOMParser === "undefined") {
    return html;
  }
  try {
    const doc = new DOMParser().parseFromString(
      `<body><div id="qd-en-wrap-root">${html}</div></body>`,
      "text/html"
    );
    const root = doc.getElementById("qd-en-wrap-root");
    if (!root) return html;

    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);

    for (const node of nodes) {
      const value = node.nodeValue || "";
      if (!/[A-Za-z]{2,}/.test(value)) continue;
      const parent = node.parentElement;
      if (!parent || parent.closest(".katex, annotation, code, pre, script, style, a, button, .english-word")) {
        continue;
      }

      ENGLISH_WORD_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      let last = 0;
      const frag = doc.createDocumentFragment();
      let wrappedAny = false;

      while ((match = ENGLISH_WORD_RE.exec(value)) !== null) {
        const idx = match.index;
        const word = match[0];
        // Skip URL protocol / path segments (e.g. https://...)
        const after = value.slice(idx + word.length, idx + word.length + 3);
        const before = value.slice(Math.max(0, idx - 3), idx);
        if (after.startsWith("://") || before.endsWith("://")) {
          continue;
        }
        if (idx > last) {
          frag.appendChild(doc.createTextNode(value.slice(last, idx)));
        }
        const span = doc.createElement("span");
        span.className = "english-word";
        span.textContent = word;
        frag.appendChild(span);
        last = idx + word.length;
        wrappedAny = true;
      }

      if (!wrappedAny) continue;
      if (last < value.length) {
        frag.appendChild(doc.createTextNode(value.slice(last)));
      }
      node.parentNode?.replaceChild(frag, node);
    }

    return root.innerHTML;
  } catch {
    return html;
  }
}

import React, { useMemo, useState } from "react";
import { Modal } from "antd";
import { handleRichCopy } from "../utils/copyExport";
import { extractBlockContextForElement, wrapEnglishWordsInHtml } from "../utils/englishLookupDom";
import { renderBankHtml, renderInlineMath, renderMarkdownMath } from "../utils/renderRich";
import { useEnglishLookup } from "./EnglishLookupProvider";

export const InlineMath: React.FC<{ content: string | null | undefined; className?: string }> = ({
  content,
  className = "",
}) => {
  const html = useMemo(() => renderInlineMath(content), [content]);
  if (!html) return null;
  return (
    <span
      className={className}
      onCopy={handleRichCopy}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

interface RichContentProps {
  content: string | null | undefined;
  isHtml?: boolean;
  compact?: boolean;
  className?: string;
  disableEnglishLookup?: boolean;
}

export const RichContent: React.FC<RichContentProps> = ({
  content,
  isHtml = false,
  compact = false,
  className = "",
  disableEnglishLookup = false,
}) => {
  const [zoomSrc, setZoomSrc] = useState<string | null>(null);
  const englishLookup = useEnglishLookup();
  const enableLookup = Boolean(englishLookup?.enabled && !disableEnglishLookup);

  const html = useMemo(() => {
    if (!content) return "";
    const base = isHtml ? renderBankHtml(content) : renderMarkdownMath(content);
    return enableLookup ? wrapEnglishWordsInHtml(base) : base;
  }, [content, isHtml, enableLookup]);

  if (!html) return null;

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (target.tagName === "IMG") {
      const src = (target as HTMLImageElement).src;
      if (src) {
        e.stopPropagation();
        setZoomSrc(src);
      }
      return;
    }

    if (enableLookup && englishLookup) {
      const wordEl = target.closest?.(".english-word") as HTMLElement | null;
      if (wordEl) {
        if (window.getSelection()?.toString().trim()) return;
        const word = (wordEl.textContent || "").trim();
        if (!word) return;
        e.stopPropagation();
        const { sentence, offset } = extractBlockContextForElement(wordEl);
        englishLookup.lookupWord(word, wordEl, sentence, offset);
      }
    }
  };

  return (
    <>
      <div
        className={`rich-content ${compact ? "rich-compact" : ""} ${className}`}
        onClick={handleClick}
        onCopy={handleRichCopy}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <Modal
        open={Boolean(zoomSrc)}
        onCancel={() => setZoomSrc(null)}
        footer={null}
        centered
        width="min(92vw, 960px)"
        styles={{ body: { padding: 12, textAlign: "center" } }}
      >
        {zoomSrc && (
          <img
            src={zoomSrc}
            alt="题目放大预览"
            className="max-h-[82vh] w-auto mx-auto rounded-lg bg-white p-2 object-contain"
          />
        )}
      </Modal>
    </>
  );
};

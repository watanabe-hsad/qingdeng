import React, { useMemo } from "react";
import type { VocabItem } from "../types";
import { extractSentenceWithOffset } from "../utils/englishLookupDom";
import { EnglishLookupProvider, useEnglishLookup } from "./EnglishLookupProvider";

type SentencePair = { en: string; zh: string; lines?: Array<{ en: string; zh: string }> };

interface EnglishPassageProps {
  text: string;
  sents?: SentencePair[] | null;
  passageZh?: string | null;
  showZh: boolean;
  sourceLabel?: string;
  questionId?: string;
  onVocabRecorded?: (item: VocabItem) => void;
}

function tokenize(text: string): Array<{ text: string; word: boolean; offset: number }> {
  const re = /[A-Za-z]{2,}(?:['’][A-Za-z]+)*(?:-[A-Za-z]+)*/g;
  const out: Array<{ text: string; word: boolean; offset: number }> = [];
  let last = 0;
  for (const match of text.matchAll(re)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ text: text.slice(last, index), word: false, offset: last });
    out.push({ text: match[0], word: true, offset: index });
    last = index + match[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), word: false, offset: last });
  return out;
}

function ClickableText({
  text,
  enabled,
  onPick,
}: {
  text: string;
  enabled: boolean;
  onPick: (word: string, el: HTMLElement, sentence: string, offset: number) => void;
}) {
  const tokens = useMemo(() => (enabled ? tokenize(text) : null), [text, enabled]);
  if (!enabled || !tokens) return <>{text}</>;

  return (
    <>
      {tokens.map((token, index) => {
        if (!token.word) return <React.Fragment key={index}>{token.text}</React.Fragment>;
        return (
          <span
            key={index}
            className="english-word"
            onClick={(event) => {
              event.stopPropagation();
              if (window.getSelection()?.toString().trim()) return;
              const { sentence, offset } = extractSentenceWithOffset(text, token.offset);
              onPick(token.text, event.currentTarget, sentence, offset);
            }}
          >
            {token.text}
          </span>
        );
      })}
    </>
  );
}

const EnglishPassageInner: React.FC<{
  text: string;
  sents?: SentencePair[] | null;
  passageZh?: string | null;
  showZh: boolean;
}> = ({ text, sents, passageZh, showZh }) => {
  const lookup = useEnglishLookup();
  const enabled = Boolean(lookup?.enabled);

  const paragraphs = useMemo(
    () =>
      String(text || "")
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean),
    [text]
  );

  const handlePick = (word: string, el: HTMLElement, sentence: string, offset: number) => {
    lookup?.lookupWord(word, el, sentence, offset);
  };

  return (
    <div className="space-y-3">
      {enabled && (
        <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)] leading-none">
          <span className="inline-block w-1 h-1 rounded-full bg-[var(--text-muted)]" />
          轻点单词查义与固定搭配，自动收入生词本
        </div>
      )}

      {showZh && sents && sents.length > 0 ? (
        <div className="space-y-3 text-sm">
          {sents.map((sentence, index) => (
            <div
              key={index}
              className="english-sentence-unit space-y-1 pb-2 border-b border-[var(--border-subtle)] last:border-0"
            >
              <div className="text-[var(--text-primary)] leading-relaxed">
                <ClickableText text={sentence.en} enabled={enabled} onPick={handlePick} />
              </div>
              <div className="text-xs text-[var(--text-secondary)] leading-relaxed">{sentence.zh}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rich-content english-passage space-y-3">
          {paragraphs.map((paragraph, index) => (
            <p key={index} className="m-0">
              <ClickableText text={paragraph} enabled={enabled} onPick={handlePick} />
            </p>
          ))}
          {showZh && passageZh && (
            <div className="pt-3 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">
              {passageZh}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const EnglishPassage: React.FC<EnglishPassageProps> = ({
  text,
  sents,
  passageZh,
  showZh,
  sourceLabel = "",
  questionId = "",
  onVocabRecorded,
}) => {
  const existingProvider = useEnglishLookup();
  if (existingProvider) {
    return <EnglishPassageInner text={text} sents={sents} passageZh={passageZh} showZh={showZh} />;
  }
  return (
    <EnglishLookupProvider
      enabled
      sourceLabel={sourceLabel}
      questionId={questionId}
      onVocabRecorded={onVocabRecorded}
    >
      <EnglishPassageInner text={text} sents={sents} passageZh={passageZh} showZh={showZh} />
    </EnglishLookupProvider>
  );
};

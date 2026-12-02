import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Plus, X } from "lucide-react";
import { api } from "../api/client";
import type { CollocationMatch, VocabItem, WordLookupResult } from "../types";

export interface EnglishLookupContextValue {
  enabled: boolean;
  lookupWord: (word: string, el: HTMLElement, contextSentence: string, charOffset?: number) => void;
  close: () => void;
}

const EnglishLookupContext = createContext<EnglishLookupContextValue | null>(null);

export function useEnglishLookup(): EnglishLookupContextValue | null {
  return useContext(EnglishLookupContext);
}

interface ActiveLookup {
  query: string;
  contextSentence: string;
  charOffset?: number;
  rect: DOMRect;
  mobile: boolean;
}

interface VocabPopoverState {
  status: "idle" | "saving" | "saved" | "skipped" | "removed";
  item: VocabItem | null;
}

interface EnglishLookupProviderProps {
  enabled: boolean;
  sourceLabel?: string;
  questionId?: string;
  onVocabRecorded?: (item: VocabItem) => void;
  children: React.ReactNode;
}

export const EnglishLookupProvider: React.FC<EnglishLookupProviderProps> = ({
  enabled,
  sourceLabel = "",
  questionId = "",
  onVocabRecorded,
  children,
}) => {
  const [active, setActive] = useState<ActiveLookup | null>(null);
  const [result, setResult] = useState<WordLookupResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vocabState, setVocabState] = useState<VocabPopoverState>({ status: "idle", item: null });
  // Track saved collocations in the active session: phraseKey -> VocabItem | "saving"
  const [phraseSaved, setPhraseSaved] = useState<Record<string, VocabItem | "saving">>({});

  const cache = useRef(new Map<string, WordLookupResult>());
  const requestId = useRef(0);
  const popoverRef = useRef<HTMLDivElement>(null);
  const activeElRef = useRef<HTMLElement | null>(null);

  const clearActiveHighlight = useCallback(() => {
    if (activeElRef.current) {
      activeElRef.current.classList.remove("is-active");
      activeElRef.current = null;
    }
  }, []);

  const close = useCallback(() => {
    requestId.current++;
    clearActiveHighlight();
    setActive(null);
    setResult(null);
    setError(null);
    setLoading(false);
    setVocabState({ status: "idle", item: null });
  }, [clearActiveHighlight]);

  // Close popover if lookup is disabled or question switches
  useEffect(() => {
    if (!enabled) close();
  }, [enabled, close]);

  useEffect(() => {
    close();
  }, [questionId, close]);

  useEffect(() => {
    return () => {
      clearActiveHighlight();
    };
  }, [clearActiveHighlight]);

  const syncVocab = useCallback(
    (
      id: number,
      res: WordLookupResult,
      surface: string,
      contextSentence: string,
      auto: boolean
    ) => {
      if (!res.found || !res.word) return;
      setVocabState((prev) => ({ status: "saving", item: prev.item }));
      api
        .recordVocab({
          word: res.word,
          surface,
          definition: res.definition || undefined,
          contextSentence,
          sourceLabel,
          questionId,
          auto,
        })
        .then((rec) => {
          if (id !== requestId.current) return;
          if (rec.saved && rec.item) {
            setVocabState({ status: "saved", item: rec.item });
            onVocabRecorded?.(rec.item);
          } else {
            setVocabState({ status: "skipped", item: null });
          }
        })
        .catch(() => {
          if (id !== requestId.current) return;
          setVocabState({ status: "idle", item: null });
        });
    },
    [onVocabRecorded, questionId, sourceLabel]
  );

  const runLookup = useCallback(
    (
      word: string,
      rect: DOMRect,
      mobile: boolean,
      contextSentence: string,
      charOffset?: number,
      targetEl?: HTMLElement | null
    ) => {
      const query = word.trim();
      if (!query) return;

      clearActiveHighlight();
      if (targetEl) {
        targetEl.classList.add("is-active");
        activeElRef.current = targetEl;
      }

      const id = ++requestId.current;
      setActive({ query, contextSentence, charOffset, rect, mobile });
      setError(null);
      setVocabState({ status: "idle", item: null });

      const cacheKey = `${query.toLowerCase()}||${contextSentence}||${charOffset ?? -1}`;
      const cached = cache.current.get(cacheKey);
      if (cached) {
        setResult(cached);
        setLoading(false);
        if (cached.found) syncVocab(id, cached, query, contextSentence, true);
        return;
      }

      setResult(null);
      setLoading(true);
      api
        .lookupEnglishWord(query, contextSentence ? { context: contextSentence, offset: charOffset } : undefined)
        .then((res) => {
          if (id !== requestId.current) return;
          // Bound cache size
          if (cache.current.size > 400) {
            const firstKey = cache.current.keys().next().value;
            if (firstKey !== undefined) cache.current.delete(firstKey);
          }
          cache.current.set(cacheKey, res);
          setResult(res);
          setLoading(false);
          if (res.found) syncVocab(id, res, query, contextSentence, true);
        })
        .catch(() => {
          if (id !== requestId.current) return;
          setError("查词失败，请稍后再试");
          setLoading(false);
        });
    },
    [clearActiveHighlight, syncVocab]
  );

  const lookupWord = useCallback(
    (word: string, el: HTMLElement, contextSentence: string, charOffset?: number) => {
      if (!enabled) return;
      runLookup(word, el.getBoundingClientRect(), window.innerWidth < 640, contextSentence, charOffset, el);
    },
    [enabled, runLookup]
  );

  const handleToggleVocab = useCallback(() => {
    if (!active || !result?.found || !result.word) return;
    const id = requestId.current;
    if (vocabState.status === "saved" && vocabState.item) {
      const targetId = vocabState.item.id;
      setVocabState({ status: "saving", item: vocabState.item });
      api
        .deleteVocab(targetId)
        .then(() => {
          if (id !== requestId.current) return;
          setVocabState({ status: "removed", item: null });
        })
        .catch(() => {
          if (id !== requestId.current) return;
          setVocabState((prev) => ({ status: "saved", item: prev.item }));
        });
    } else {
      syncVocab(id, result, active.query, active.contextSentence, false);
    }
  }, [active, result, syncVocab, vocabState]);

  const handleTogglePhraseVocab = useCallback(
    (coll: CollocationMatch) => {
      if (!active) return;
      const key = coll.phrase.toLowerCase();
      const existing = phraseSaved[key];
      if (existing === "saving") return;

      if (existing && typeof existing === "object") {
        const targetId = existing.id;
        setPhraseSaved((prev) => ({ ...prev, [key]: "saving" }));
        api
          .deleteVocab(targetId)
          .then(() => {
            setPhraseSaved((prev) => {
              const next = { ...prev };
              delete next[key];
              return next;
            });
          })
          .catch(() => {
            setPhraseSaved((prev) => ({ ...prev, [key]: existing }));
          });
        return;
      }

      setPhraseSaved((prev) => ({ ...prev, [key]: "saving" }));
      api
        .recordVocab({
          word: coll.phrase,
          surface: coll.matchedText || coll.phrase,
          definition: coll.meaning,
          contextSentence: active.contextSentence,
          sourceLabel,
          questionId,
          auto: false,
        })
        .then((rec) => {
          if (rec.saved && rec.item) {
            setPhraseSaved((prev) => ({ ...prev, [key]: rec.item! }));
            onVocabRecorded?.(rec.item);
          } else {
            setPhraseSaved((prev) => {
              const next = { ...prev };
              delete next[key];
              return next;
            });
          }
        })
        .catch(() => {
          setPhraseSaved((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
        });
    },
    [active, onVocabRecorded, phraseSaved, questionId, sourceLabel]
  );

  useEffect(() => {
    if (!active) return;
    const onPointerDown = (event: PointerEvent) => {
      if (popoverRef.current?.contains(event.target as Node)) return;
      // Clicking another English word directly will re-open without flickering close
      if ((event.target as HTMLElement | null)?.closest?.(".english-word")) return;
      close();
    };
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      close();
    };
    const onResize = () => close();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [active, close]);

  const popoverStyle = useMemo<React.CSSProperties>(() => {
    if (!active) return {};
    if (active.mobile) {
      return { left: 12, right: 12, bottom: 12 };
    }
    const width = Math.min(400, Math.max(280, window.innerWidth - 24));
    const rect = active.rect;
    const left = Math.max(
      12,
      Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 12)
    );
    const spaceAbove = rect.top;
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceAbove > 320 || (spaceAbove > spaceBelow && spaceAbove > 200);
    return placeAbove
      ? { left, bottom: window.innerHeight - rect.top + 10, width }
      : { left, top: rect.bottom + 10, width };
  }, [active]);

  const contextValue = useMemo<EnglishLookupContextValue>(
    () => ({ enabled, lookupWord, close }),
    [enabled, lookupWord, close]
  );

  const contextPhrases = result?.contextPhrases || [];
  const relatedPhrases = result?.relatedPhrases || [];
  const hasDirectPhrase = contextPhrases.some((c) => c.relation === "contains");

  const suggestionClick = (suggestion: string) => {
    if (!active) return;
    runLookup(
      suggestion,
      active.rect,
      active.mobile,
      active.contextSentence,
      active.charOffset,
      activeElRef.current
    );
  };

  return (
    <EnglishLookupContext.Provider value={contextValue}>
      {children}

      {active &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-live="polite"
            aria-label={`查词：${active.query}`}
            className="english-word-popover qd-card"
            style={{ ...popoverStyle, position: "fixed", zIndex: 1200 }}
          >
            {/* Header: word + vocab toggle + close */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-sm font-semibold text-[var(--text-primary)] break-words">
                    {result?.word || active.query}
                  </span>
                  {vocabState.status === "saved" && vocabState.item && vocabState.item.lookupCount >= 2 && (
                    <span className="font-mono-num text-[10px] px-1.5 py-0.2 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                      第 {vocabState.item.lookupCount} 次
                    </span>
                  )}
                </div>
                {result && !result.exact && result.baseWord && (
                  <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                    {active.query} · 词典形 {result.baseWord}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0 -mr-1 -mt-1">
                {result?.found && (
                  <button
                    type="button"
                    disabled={vocabState.status === "saving"}
                    onClick={handleToggleVocab}
                    title={vocabState.status === "saved" ? "点击从生词本移出" : "加入生词本"}
                    className={`h-6 px-2 rounded-md text-[11px] inline-flex items-center gap-1 border cursor-pointer transition-colors ${
                      vocabState.status === "saved"
                        ? "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {vocabState.status === "saved" ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>已记</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3 h-3" />
                        <span>记生词</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={close}
                  aria-label="关闭查词"
                  className="h-6 w-6 inline-flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Scrollable Body: Definition + Context Collocations + Related Collocations */}
            <div className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)] max-h-[48vh] overflow-y-auto space-y-2.5">
              {loading ? (
                <span className="text-[var(--text-muted)]">查词中…</span>
              ) : error ? (
                <span className="text-[var(--semantic-err)]">{error}</span>
              ) : (
                <>
                  {/* Single-word definition or suggestions */}
                  {result?.found ? (
                    <div className="whitespace-pre-wrap">{result.definition}</div>
                  ) : (
                    <div className="space-y-2">
                      <div className="text-[var(--text-muted)]">词典未收录这个拼写。</div>
                      {result?.suggestions?.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] text-[var(--text-muted)]">可能想查</span>
                          {result.suggestions.map((item) => (
                            <button
                              key={item}
                              type="button"
                              onClick={() => suggestionClick(item)}
                              className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[11px] text-[var(--text-primary)] cursor-pointer hover:border-[var(--border-strong)]"
                            >
                              {item}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )}

                  {/* Context-matched collocations right around the clicked word */}
                  {contextPhrases.length > 0 && (
                    <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-chrome)] p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[10.5px] font-medium text-[var(--text-muted)]">
                        <span>{hasDirectPhrase ? "句中固定搭配" : "附近固定搭配"}</span>
                      </div>
                      <div className="space-y-2">
                        {contextPhrases.map((coll) => {
                          const key = coll.phrase.toLowerCase();
                          const state = phraseSaved[key];
                          const isSaved = Boolean(state && typeof state === "object");
                          const isSaving = state === "saving";
                          const showMatchedSurface =
                            coll.matchedText &&
                            coll.matchedText.toLowerCase() !== coll.phrase.toLowerCase();

                          return (
                            <div
                              key={coll.phrase}
                              className="pt-1.5 first:pt-0 border-t first:border-0 border-[var(--border-subtle)] space-y-0.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                  <span className="text-[12.5px] font-semibold text-[var(--text-primary)] leading-snug">
                                    {coll.phrase}
                                  </span>
                                  {coll.kind && (
                                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                                      {coll.kind}
                                    </span>
                                  )}
                                  {coll.relation === "nearby" && hasDirectPhrase && (
                                    <span className="text-[10px] text-[var(--text-muted)]">邻近</span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => handleTogglePhraseVocab(coll)}
                                  title={isSaved ? "点击从生词本移出该搭配" : "将该搭配收入生词本"}
                                  className={`shrink-0 h-5 px-1.5 rounded text-[10.5px] inline-flex items-center gap-0.5 border cursor-pointer transition-colors ${
                                    isSaved
                                      ? "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                                  }`}
                                >
                                  {isSaved ? (
                                    <>
                                      <Check className="w-2.5 h-2.5" />
                                      <span>已记</span>
                                    </>
                                  ) : (
                                    <>
                                      <Plus className="w-2.5 h-2.5" />
                                      <span>记搭配</span>
                                    </>
                                  )}
                                </button>
                              </div>
                              {showMatchedSurface && (
                                <div className="text-[11px] text-[var(--text-muted)] leading-snug">
                                  文中 “{coll.matchedText}”
                                </div>
                              )}
                              <div className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                                {coll.meaning}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Common exam collocations for the clicked content word */}
                  {relatedPhrases.length > 0 && (
                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                      <div className="text-[10.5px] font-medium text-[var(--text-muted)]">
                        常见固定搭配
                      </div>
                      <div className="space-y-1">
                        {relatedPhrases.map((coll) => {
                          const key = coll.phrase.toLowerCase();
                          const state = phraseSaved[key];
                          const isSaved = Boolean(state && typeof state === "object");
                          const isSaving = state === "saving";
                          return (
                            <div
                              key={coll.phrase}
                              className="flex items-start justify-between gap-2 text-[12px] leading-snug"
                            >
                              <div className="min-w-0">
                                <span className="font-medium text-[var(--text-primary)]">
                                  {coll.phrase}
                                </span>
                                <span className="text-[var(--text-muted)] mx-1">·</span>
                                <span className="text-[var(--text-secondary)]">{coll.meaning}</span>
                              </div>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => handleTogglePhraseVocab(coll)}
                                title={isSaved ? "点击从生词本移出" : "收入生词本"}
                                className={`shrink-0 h-5 w-5 inline-flex items-center justify-center rounded border cursor-pointer transition-colors ${
                                  isSaved
                                    ? "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
                                    : "border-transparent bg-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                                }`}
                              >
                                {isSaved ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body
        )}
    </EnglishLookupContext.Provider>
  );
};

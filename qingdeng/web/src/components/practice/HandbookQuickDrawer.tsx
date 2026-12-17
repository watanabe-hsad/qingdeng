import React, { useEffect, useMemo, useState } from "react";
import { Drawer, Input, Spin } from "antd";
import { BookOpen, Search, Sparkles, X } from "lucide-react";
import { api } from "../../api/client";
import type { HandbookBook, HandbookMatch, TrackId } from "../../types";
import { RichContent } from "../RichContent";

interface HandbookQuickDrawerProps {
  open: boolean;
  track: TrackId;
  subjectCode?: string;
  kpName?: string;
  handbookMatches?: HandbookMatch[];
  onClose: () => void;
}

let cachedBooks: HandbookBook[] | null = null;

function defaultBookForTrack(books: HandbookBook[], track: TrackId, subjectCode?: string): string {
  if (track === "math") {
    return books.find((b) => b.id === "mathf")?.id || books.find((b) => b.id === "math")?.id || books[0]?.id || "";
  }
  if (track === "en") {
    return books.find((b) => b.id === "enw")?.id || books[0]?.id || "";
  }
  if (track === "pol") {
    return books.find((b) => b.id === "pol")?.id || books[0]?.id || "";
  }
  const sc = (subjectCode || "").toLowerCase();
  if (sc.includes("crypto") || sc.includes("密码")) {
    return books.find((b) => b.id === "crypto")?.id || books[0]?.id || "";
  }
  if (sc.includes("net") || sc.includes("cn") || sc.includes("计网")) {
    return books.find((b) => b.id === "cn")?.id || books[0]?.id || "";
  }
  return books.find((b) => b.id === "ds")?.id || books[0]?.id || "";
}

export const HandbookQuickDrawer: React.FC<HandbookQuickDrawerProps> = ({
  open,
  track,
  subjectCode,
  kpName,
  handbookMatches,
  onClose,
}) => {
  const [books, setBooks] = useState<HandbookBook[]>(cachedBooks || []);
  const [loading, setLoading] = useState(false);
  const [selectedBookId, setSelectedBookId] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    if (cachedBooks) {
      setBooks(cachedBooks);
      setSelectedBookId((prev) => prev || defaultBookForTrack(cachedBooks!, track, subjectCode));
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .getHandbook()
      .then((res) => {
        if (cancelled) return;
        cachedBooks = res.books || [];
        setBooks(cachedBooks);
        setSelectedBookId(defaultBookForTrack(cachedBooks, track, subjectCode));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, track, subjectCode]);

  useEffect(() => {
    if (open && books.length > 0) {
      setSelectedBookId(defaultBookForTrack(books, track, subjectCode));
    }
  }, [track, subjectCode]);

  const activeBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) || books[0] || null,
    [books, selectedBookId]
  );

  const filteredChapters = useMemo(() => {
    if (!activeBook) return [];
    const q = query.trim().toLowerCase();
    if (!q) return activeBook.chapters;
    return activeBook.chapters
      .map((ch) => ({
        ...ch,
        items: ch.items.filter((it) => `${it.t} ${it.f} ${it.n || ""}`.toLowerCase().includes(q)),
      }))
      .filter((ch) => ch.items.length > 0);
  }, [activeBook, query]);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="right"
      width={Math.min(540, typeof window !== "undefined" ? window.innerWidth - 24 : 520)}
      closable={false}
      styles={{ body: { padding: 0, background: "var(--bg-canvas)" } }}
    >
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <span className="text-sm font-semibold font-editorial text-[var(--text-primary)] truncate">
              手册与公式速查
            </span>
            <span className="qd-kbd">F</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Book Switch + Search */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] space-y-2.5 shrink-0">
          <div className="flex flex-wrap gap-1.5">
            {books.map((b) => {
              const active = b.id === activeBook?.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBookId(b.id)}
                  className={`h-7 px-2.5 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
                    active
                      ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {b.name}
                </button>
              );
            })}
          </div>
          <Input
            allowClear
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            prefix={<Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
            placeholder={`搜索公式、定理或关键词${kpName ? `（如 ${kpName.slice(0, 10)}）` : ""}...`}
          />
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!query && handbookMatches && handbookMatches.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent)]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>本题智能匹配卡片</span>
              </div>
              {handbookMatches.map((m, i) => (
                <div key={i} className="qd-card p-3.5 border-l-2" style={{ borderLeftColor: "var(--accent)" }}>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">{m.title}</span>
                    <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                      {m.book} · {m.chapter}
                    </span>
                  </div>
                  <RichContent content={m.body} compact />
                </div>
              ))}
            </div>
          )}

          {loading ? (
            <div className="py-12 flex justify-center">
              <Spin />
            </div>
          ) : filteredChapters.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">未匹配到相关手册条目</div>
          ) : (
            filteredChapters.map((ch) => (
              <div key={ch.id} className="space-y-2">
                <div className="text-xs font-semibold text-[var(--text-secondary)] sticky top-0 py-1 bg-[var(--bg-canvas)]/95 backdrop-blur z-10 border-b border-[var(--border-subtle)]">
                  {ch.t}
                </div>
                <div className="space-y-2">
                  {ch.items.map((it, idx) => (
                    <div key={`${ch.id}-${idx}`} className="qd-card p-3.5">
                      <div className="text-xs font-semibold text-[var(--text-primary)] mb-1.5">{it.t}</div>
                      <RichContent content={it.f} compact />
                      {it.n && (
                        <div className="mt-2 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                          <RichContent content={it.n} compact />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </Drawer>
  );
};

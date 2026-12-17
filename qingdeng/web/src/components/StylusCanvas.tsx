import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Input, Modal, Tooltip, message } from "antd";
import {
  Archive,
  Eraser,
  Expand,
  Grid,
  Hand,
  Highlighter,
  History,
  PenTool,
  Redo2,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type {
  AiInkGradeResult,
  ErrorType,
  InkPoint,
  InkSnapshotRecord,
  InkStroke,
  TrackId,
} from "../types";
import { RichContent } from "./RichContent";
import { drawStroke } from "./StemInkOverlay";

export interface StylusCanvasHandle {
  exportPngDataUrl: () => string | null;
  hasInk: () => boolean;
  archiveSnapshot: (meta?: {
    stageLabel?: string;
    isCorrect?: boolean | null;
    errorType?: ErrorType;
    userReflection?: string;
  }) => Promise<number | null>;
}

interface StylusCanvasProps {
  track: TrackId;
  questionId: string;
  stemStrokes?: InkStroke[];
  onStemStrokesLoaded?: (strokes: InkStroke[]) => void;
  aiConfigured?: boolean;
}

const PEN_COLORS = [
  { id: "ink", value: "#18181b", label: "墨黑" },
  { id: "blue", value: "#1d4ed8", label: "深蓝" },
  { id: "red", value: "#b91c1c", label: "批改红" },
];

const HIGHLIGHT_COLOR = "rgba(250, 204, 21, 0.34)";

function distToSegmentSq(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) {
    const ox = px - x1;
    const oy = py - y1;
    return ox * ox + oy * oy;
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ox = px - projX;
  const oy = py - projY;
  return ox * ox + oy * oy;
}

function strokeHitTest(stroke: InkStroke, x: number, y: number, radius: number): boolean {
  const rSq = radius * radius;
  const pts = stroke.points;
  if (!pts.length) return false;
  if (pts.length === 1) {
    const dx = pts[0].x - x;
    const dy = pts[0].y - y;
    return dx * dx + dy * dy <= rSq;
  }
  for (let i = 1; i < pts.length; i++) {
    if (distToSegmentSq(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= rSq) {
      return true;
    }
  }
  return false;
}

export const StylusCanvas = React.forwardRef<StylusCanvasHandle, StylusCanvasProps>(
  (
    {
      track,
      questionId,
      stemStrokes = [],
      onStemStrokesLoaded,
      aiConfigured = false,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);

    const [strokes, setStrokes] = useState<InkStroke[]>([]);
    const [redoStack, setRedoStack] = useState<InkStroke[][]>([]);
    const [tool, setTool] = useState<"pen" | "highlighter" | "eraser">("pen");
    const [penColor, setPenColor] = useState<string>(PEN_COLORS[0].value);
    const [penWidth, setPenWidth] = useState<number>(2.4);
    const [paperStyle, setPaperStyle] = useState<"dot" | "lined" | "blank">("dot");
    const [canvasHeight, setCanvasHeight] = useState<number>(520);
    const [pencilOnly, setPencilOnly] = useState<boolean>(() => {
      if (typeof window === "undefined") return false;
      return navigator.maxTouchPoints > 0;
    });
    const [saving, setSaving] = useState(false);
    const [savedAt, setSavedAt] = useState<number | null>(null);

    // Snapshot archive & AI red-pen grading state
    const [archiving, setArchiving] = useState(false);
    const [archiveModalOpen, setArchiveModalOpen] = useState(false);
    const [archiveReflection, setArchiveReflection] = useState("");
    const [questionSnapshots, setQuestionSnapshots] = useState<InkSnapshotRecord[]>([]);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [gradingInk, setGradingInk] = useState(false);
    const [gradeResult, setGradeResult] = useState<AiInkGradeResult | null>(null);

    useEffect(() => {
      setGradeResult(null);
    }, [track, questionId]);

    const activeStrokeRef = useRef<InkStroke | null>(null);
    const isDrawingRef = useRef(false);
    const strokesRef = useRef<InkStroke[]>([]);
    const saveTimerRef = useRef<number | null>(null);
    const dirtyRef = useRef(false);
    const loadedKeyRef = useRef<string>("");
    const readyKeyRef = useRef<string>("");
    const prevStemRef = useRef<InkStroke[]>(stemStrokes);

    strokesRef.current = strokes;

    // Load saved ink whenever question changes
    useEffect(() => {
      let cancelled = false;
      const key = `${track}::${questionId}`;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      loadedKeyRef.current = key;
      readyKeyRef.current = "";
      dirtyRef.current = false;
      setRedoStack([]);
      setStrokes([]);
      setQuestionSnapshots([]);
      setHistoryOpen(false);

      api
        .listInkSnapshots({ track, questionId, limit: 10 })
        .then((res) => {
          if (!cancelled && loadedKeyRef.current === key) {
            setQuestionSnapshots(res.items || []);
          }
        })
        .catch(() => {});

      api
        .getInk(track, questionId)
        .then((res) => {
          if (cancelled || loadedKeyRef.current !== key) return;
          const loadedStem = res.stemStrokes || [];
          prevStemRef.current = loadedStem;
          setStrokes(res.scratchStrokes || []);
          setPaperStyle(res.paperStyle || "dot");
          setCanvasHeight(res.canvasHeight || 520);
          setSavedAt(res.updatedAt || null);
          onStemStrokesLoaded?.(loadedStem);
          readyKeyRef.current = key;
        })
        .catch(() => {
          if (cancelled || loadedKeyRef.current !== key) return;
          prevStemRef.current = [];
          setStrokes([]);
          onStemStrokesLoaded?.([]);
          readyKeyRef.current = key;
        });

      return () => {
        cancelled = true;
      };
    }, [track, questionId]);

    // Debounced auto-save when strokes, stemStrokes, paperStyle, or canvasHeight change
    const scheduleSave = useCallback(
      (nextStrokes: InkStroke[], nextStem: InkStroke[], nextPaper: "dot" | "lined" | "blank", nextHeight: number) => {
        const key = `${track}::${questionId}`;
        dirtyRef.current = true;
        if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = window.setTimeout(async () => {
          if (loadedKeyRef.current !== key) return;
          setSaving(true);
          try {
            const res = await api.saveInk({
              track,
              questionId,
              scratchStrokes: nextStrokes,
              stemStrokes: nextStem,
              paperStyle: nextPaper,
              canvasHeight: nextHeight,
            });
            if (loadedKeyRef.current === key) {
              setSavedAt(res.updatedAt);
              dirtyRef.current = false;
            }
          } catch {
            // silent retry on next stroke
          } finally {
            setSaving(false);
          }
        }, 900);
      },
      [track, questionId]
    );

    // Save when stemStrokes changes externally (only after current question ink has finished loading)
    useEffect(() => {
      const key = `${track}::${questionId}`;
      if (readyKeyRef.current !== key) return;
      if (stemStrokes !== prevStemRef.current) {
        prevStemRef.current = stemStrokes;
        scheduleSave(strokesRef.current, stemStrokes, paperStyle, canvasHeight);
      }
    }, [stemStrokes, track, questionId, paperStyle, canvasHeight, scheduleSave]);

    useEffect(() => {
      return () => {
        if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      };
    }, []);

    // Render strokes to HiDPI canvas
    const redraw = useCallback(() => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = Math.max(300, wrap.clientWidth);
      const cssH = canvasHeight;

      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      const isDark = document.documentElement.classList.contains("dark");
      for (const s of strokesRef.current) {
        drawStroke(ctx, s, isDark);
      }
      if (activeStrokeRef.current) {
        drawStroke(ctx, activeStrokeRef.current, isDark);
      }
      ctx.restore();
    }, [canvasHeight]);

    useEffect(() => {
      redraw();
    }, [strokes, canvasHeight, redraw]);

    useEffect(() => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const ro = new ResizeObserver(() => redraw());
      ro.observe(wrap);
      const mo = new MutationObserver(() => redraw());
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      return () => {
        ro.disconnect();
        mo.disconnect();
      };
    }, [redraw]);

    // Export crisp white-background PNG (cropped to ink bounding box with padding for optimal VLM legibility)
    const exportPngDataUrl = useCallback((): string | null => {
      const all = strokesRef.current;
      if (!all.length) return null;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const s of all) {
        for (const p of s.points) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }
      if (!Number.isFinite(minX)) return null;

      const pad = 28;
      const srcX = Math.max(0, minX - pad);
      const srcY = Math.max(0, minY - pad);
      const w = Math.max(320, Math.min(1600, maxX - srcX + pad));
      const h = Math.max(180, Math.min(2200, maxY - srcY + pad));

      const scale = Math.min(2, 1280 / Math.max(w, h));
      const out = document.createElement("canvas");
      out.width = Math.round(w * scale);
      out.height = Math.round(h * scale);
      const ctx = out.getContext("2d");
      if (!ctx) return null;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.save();
      ctx.scale(scale, scale);
      ctx.translate(-srcX, -srcY);
      for (const s of all) {
        drawStroke(ctx, s, false);
      }
      ctx.restore();

      return out.toDataURL("image/png");
    }, []);

    const archiveSnapshot = useCallback(
      async (meta?: {
        stageLabel?: string;
        isCorrect?: boolean | null;
        errorType?: ErrorType;
        userReflection?: string;
      }): Promise<number | null> => {
        if (!strokesRef.current.length) return null;
        const dataUrl = exportPngDataUrl();
        if (!dataUrl) return null;
        try {
          const res = await api.saveInkSnapshot({
            track,
            questionId,
            stageLabel: meta?.stageLabel || "演草归档",
            strokes: strokesRef.current,
            stemStrokes,
            imageDataUrl: dataUrl,
            paperStyle,
            canvasHeight,
            isCorrect: meta?.isCorrect,
            errorType: meta?.errorType,
            userReflection: meta?.userReflection,
          });
          api
            .listInkSnapshots({ track, questionId, limit: 10 })
            .then((r) => setQuestionSnapshots(r.items || []))
            .catch(() => {});
          return res.id;
        } catch {
          return null;
        }
      },
      [track, questionId, stemStrokes, paperStyle, canvasHeight, exportPngDataUrl]
    );

    useImperativeHandle(
      ref,
      () => ({
        exportPngDataUrl,
        hasInk: () => strokesRef.current.length > 0,
        archiveSnapshot,
      }),
      [exportPngDataUrl, archiveSnapshot]
    );

    const getLocalPoint = (e: React.PointerEvent<HTMLCanvasElement>): InkPoint => {
      const rect = e.currentTarget.getBoundingClientRect();
      const pressure = e.pointerType === "pen" ? Math.max(0.1, e.pressure || 0.5) : 0.5;
      return {
        x: Math.round((e.clientX - rect.left) * 10) / 10,
        y: Math.round((e.clientY - rect.top) * 10) / 10,
        p: Math.round(pressure * 100) / 100,
      };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      // Palm rejection: when Apple Pencil mode is active, let finger touch scroll normally
      if (pencilOnly && e.pointerType === "touch") return;
      if (e.button !== 0 && e.pointerType === "mouse") return;

      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      isDrawingRef.current = true;
      const pt = getLocalPoint(e);

      if (tool === "eraser") {
        const hitIdx = strokesRef.current.findIndex((s) => strokeHitTest(s, pt.x, pt.y, 14));
        if (hitIdx >= 0) {
          setRedoStack((r) => [...r.slice(-24), strokesRef.current]);
          const next = strokesRef.current.filter((_, idx) => idx !== hitIdx);
          setStrokes(next);
          scheduleSave(next, stemStrokes, paperStyle, canvasHeight);
        }
        return;
      }

      activeStrokeRef.current = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tool: tool === "highlighter" ? "highlighter" : "pen",
        color: tool === "highlighter" ? HIGHLIGHT_COLOR : penColor,
        width: tool === "highlighter" ? 16 : penWidth,
        points: [pt],
      };
      redraw();
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isDrawingRef.current) return;
      if (pencilOnly && e.pointerType === "touch") return;
      e.preventDefault();

      const pt = getLocalPoint(e);
      if (tool === "eraser") {
        const next = strokesRef.current.filter((s) => !strokeHitTest(s, pt.x, pt.y, 14));
        if (next.length !== strokesRef.current.length) {
          setStrokes(next);
          scheduleSave(next, stemStrokes, paperStyle, canvasHeight);
        }
        return;
      }

      const active = activeStrokeRef.current;
      if (!active) return;

      // Capture coalesced events on Apple Pencil for ultra-smooth 120Hz/240Hz curves
      const nativeEv = e.nativeEvent as PointerEvent;
      const coalesced = typeof nativeEv.getCoalescedEvents === "function" ? nativeEv.getCoalescedEvents() : null;
      const rect = e.currentTarget.getBoundingClientRect();

      if (coalesced && coalesced.length > 0) {
        for (const ce of coalesced) {
          const cx = Math.round((ce.clientX - rect.left) * 10) / 10;
          const cy = Math.round((ce.clientY - rect.top) * 10) / 10;
          const last = active.points[active.points.length - 1];
          if (!last || Math.hypot(cx - last.x, cy - last.y) >= 1.2) {
            const cp = ce.pointerType === "pen" ? Math.max(0.1, ce.pressure || 0.5) : 0.5;
            active.points.push({ x: cx, y: cy, p: Math.round(cp * 100) / 100 });
          }
        }
      } else {
        const last = active.points[active.points.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.2) {
          active.points.push(pt);
        }
      }
      redraw();
    };

    const finishStroke = () => {
      if (!isDrawingRef.current) return;
      isDrawingRef.current = false;
      const active = activeStrokeRef.current;
      if (active && active.points.length > 0) {
        activeStrokeRef.current = null;
        const next = [...strokesRef.current, active];
        setRedoStack([]);
        setStrokes(next);
        scheduleSave(next, stemStrokes, paperStyle, canvasHeight);
      }
    };

    const handleUndo = () => {
      if (!strokes.length) return;
      setRedoStack((r) => [...r.slice(-24), strokes]);
      const next = strokes.slice(0, -1);
      setStrokes(next);
      scheduleSave(next, stemStrokes, paperStyle, canvasHeight);
    };

    const handleRedo = () => {
      if (!redoStack.length) return;
      const restored = redoStack[redoStack.length - 1];
      setRedoStack((r) => r.slice(0, -1));
      setStrokes(restored);
      scheduleSave(restored, stemStrokes, paperStyle, canvasHeight);
    };

    const handleClear = () => {
      if (!strokes.length) return;
      setRedoStack((r) => [...r.slice(-24), strokes]);
      setStrokes([]);
      scheduleSave([], stemStrokes, paperStyle, canvasHeight);
    };

    const handleCyclePaper = () => {
      const order: Array<"dot" | "lined" | "blank"> = ["dot", "lined", "blank"];
      const next = order[(order.indexOf(paperStyle) + 1) % order.length];
      setPaperStyle(next);
      scheduleSave(strokes, stemStrokes, next, canvasHeight);
    };

    const handleExpand = () => {
      const nextH = Math.min(2400, canvasHeight + 280);
      setCanvasHeight(nextH);
      scheduleSave(strokes, stemStrokes, paperStyle, nextH);
    };

    const handleGradeInkWithAi = async () => {
      if (!strokesRef.current.length) {
        message.info("请先在演草纸上写下演算过程，再请 AI 红笔批改");
        return;
      }
      const dataUrl = exportPngDataUrl();
      if (!dataUrl) return;
      setGradingInk(true);
      try {
        const res = await api.gradeInkWithAi({
          track,
          questionId,
          imageDataUrl: dataUrl,
          strokes: strokesRef.current,
          stemStrokes,
          paperStyle,
          canvasHeight,
          stageLabel: "AI 红笔批改",
        });
        setGradeResult(res);
        message.success(`批改完成（${res.score} 分），已同步归档至手稿档案`);
        api
          .listInkSnapshots({ track, questionId, limit: 10 })
          .then((r) => setQuestionSnapshots(r.items || []))
          .catch(() => {});
      } catch (err) {
        message.error(err instanceof Error ? err.message : "AI 红笔批改失败");
      } finally {
        setGradingInk(false);
      }
    };

    const handleConfirmManualArchive = async () => {
      if (!strokesRef.current.length) {
        message.info("草稿区为空，先写下推导步骤再存稿");
        return;
      }
      setArchiving(true);
      try {
        const id = await archiveSnapshot({
          stageLabel: "手动存稿",
          userReflection: archiveReflection.trim(),
        });
        if (id) {
          message.success("已归档至「手稿档案」，后续可复盘思维卡点");
          setArchiveModalOpen(false);
          setArchiveReflection("");
        } else {
          message.error("存稿失败，请稍后重试");
        }
      } finally {
        setArchiving(false);
      }
    };

    const paperClass =
      paperStyle === "dot" ? "paper-dot" : paperStyle === "lined" ? "paper-lined" : "paper-blank";
    const paperLabel = paperStyle === "dot" ? "点阵" : paperStyle === "lined" ? "横线" : "白纸";

    return (
      <div className="flex flex-col h-full">
        {/* Compact Monochrome Stylus Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-2 bg-[var(--bg-chrome)] border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-1">
            {/* Tool select */}
            <Tooltip title="钢笔">
              <button
                type="button"
                onClick={() => setTool("pen")}
                className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                  tool === "pen"
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                    : "bg-transparent text-[var(--text-secondary)] border-transparent hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip title="荧光笔">
              <button
                type="button"
                onClick={() => setTool("highlighter")}
                className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                  tool === "highlighter"
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                    : "bg-transparent text-[var(--text-secondary)] border-transparent hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <Highlighter className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip title="整笔橡皮擦">
              <button
                type="button"
                onClick={() => setTool("eraser")}
                className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                  tool === "eraser"
                    ? "bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)]"
                    : "bg-transparent text-[var(--text-secondary)] border-transparent hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </Tooltip>

            <div className="w-px h-4 bg-[var(--border-subtle)] mx-1" />

            {/* Pen colors */}
            {PEN_COLORS.map((c) => (
              <Tooltip key={c.id} title={c.label}>
                <button
                  type="button"
                  onClick={() => {
                    setPenColor(c.value);
                    setTool("pen");
                  }}
                  className={`w-5 h-5 rounded-full flex items-center justify-center border cursor-pointer transition-transform ${
                    tool === "pen" && penColor === c.value
                      ? "border-[var(--text-primary)] scale-110"
                      : "border-transparent opacity-75 hover:opacity-100"
                  }`}
                >
                  <span className="w-3 h-3 rounded-full" style={{ backgroundColor: c.value }} />
                </button>
              </Tooltip>
            ))}

            {/* Stroke thickness */}
            <div className="hidden sm:flex items-center gap-0.5 ml-1">
              {[1.6, 2.4, 3.8].map((w, idx) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => {
                    setPenWidth(w);
                    setTool("pen");
                  }}
                  className={`w-6 h-6 rounded flex items-center justify-center border-0 cursor-pointer ${
                    tool === "pen" && penWidth === w
                      ? "bg-[var(--bg-hover)] text-[var(--text-primary)]"
                      : "bg-transparent text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                  }`}
                  title={["细笔", "标准", "粗笔"][idx]}
                >
                  <span
                    className="rounded-full bg-current"
                    style={{ width: `${3 + idx * 2}px`, height: `${3 + idx * 2}px` }}
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1">
            {/* Palm rejection toggle */}
            <Tooltip title={pencilOnly ? "防误触已开启：仅 Apple Pencil / 鼠标可书写，手指用于滚动" : "允许手指触控直接书写"}>
              <button
                type="button"
                onClick={() => setPencilOnly((v) => !v)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium border flex items-center gap-1 cursor-pointer transition-colors ${
                  pencilOnly
                    ? "bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-strong)]"
                    : "bg-transparent text-[var(--text-muted)] border-transparent hover:bg-[var(--bg-subtle)]"
                }`}
              >
                <Hand className="w-3 h-3" />
                <span className="hidden sm:inline">{pencilOnly ? "仅笔写" : "手指可写"}</span>
              </button>
            </Tooltip>

            <Tooltip title={`纸张样式：${paperLabel}`}>
              <button
                type="button"
                onClick={handleCyclePaper}
                className="px-2 py-1 rounded-md text-[11px] text-[var(--text-secondary)] border border-transparent hover:bg-[var(--bg-subtle)] flex items-center gap-1 cursor-pointer bg-transparent"
              >
                <Grid className="w-3 h-3" />
                <span className="hidden sm:inline">{paperLabel}</span>
              </button>
            </Tooltip>

            <button
              type="button"
              onClick={handleUndo}
              disabled={!strokes.length}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-35 bg-transparent border-0 cursor-pointer"
              title="撤销"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={!redoStack.length}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-35 bg-transparent border-0 cursor-pointer"
              title="重做"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={!strokes.length}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--semantic-err)] hover:bg-[var(--bg-subtle)] disabled:opacity-35 bg-transparent border-0 cursor-pointer"
              title="清空草稿"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Drawing Surface */}
        <div className="flex-1 overflow-y-auto relative">
          <div ref={wrapRef} className={`w-full relative ${paperClass}`} style={{ height: `${canvasHeight}px` }}>
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
              className="block w-full h-full select-none"
              style={{
                touchAction: pencilOnly ? "pan-y" : "none",
                cursor: tool === "eraser" ? "cell" : "crosshair",
              }}
            />
            {strokes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6 opacity-50">
                <p className="text-xs text-[var(--text-muted)] m-0">
                  支持 Apple Pencil 压感手写推导 · 笔迹自动按题保存，可随时存稿归档
                </p>
              </div>
            )}
          </div>

          {/* Expand canvas height */}
          <div className="px-3 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>
              {saving ? "保存笔迹中..." : savedAt ? `已自动保存 · ${strokes.length} 笔` : `${strokes.length} 笔`}
            </span>
            <button
              type="button"
              onClick={handleExpand}
              className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-transparent border-0 cursor-pointer"
            >
              <Expand className="w-3 h-3" /> 加长草稿纸
            </button>
          </div>
        </div>

        {/* AI Red-Pen Grading Result Card */}
        {gradeResult && (
          <div className="px-3 py-2.5 bg-[var(--bg-chrome)] border-t border-[var(--border-subtle)] max-h-56 overflow-y-auto space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span
                  className="font-semibold px-2 py-0.5 rounded-full"
                  style={{
                    background:
                      gradeResult.verdict === "correct"
                        ? "var(--semantic-ok-bg)"
                        : gradeResult.verdict === "wrong"
                          ? "var(--seal-red-bg)"
                          : "var(--semantic-warn-bg)",
                    color:
                      gradeResult.verdict === "correct"
                        ? "var(--semantic-ok)"
                        : gradeResult.verdict === "wrong"
                          ? "var(--seal-red)"
                          : "var(--semantic-warn)",
                  }}
                >
                  {gradeResult.verdict === "correct"
                    ? "步骤严谨"
                    : gradeResult.verdict === "wrong"
                      ? "存在关键错误"
                      : "部分得分"}
                </span>
                <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                  {gradeResult.score} / 100
                </span>
              </div>
              <button
                type="button"
                onClick={() => setGradeResult(null)}
                className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-transparent border-0 cursor-pointer"
                title="收起批改"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {gradeResult.thinkingBottleneck && (
              <div
                className="text-xs px-2.5 py-1.5 rounded-md"
                style={{ background: "var(--seal-red-bg)", color: "var(--text-primary)" }}
              >
                <strong style={{ color: "var(--seal-red)" }}>红笔卡点：</strong>
                {gradeResult.thinkingBottleneck}
              </div>
            )}
            <RichContent content={gradeResult.feedbackMd} compact />
          </div>
        )}

        {/* Bottom Action Bar for Draft Archiving & AI Red-Pen Grading */}
        <div className="px-3 py-2.5 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-1.5 shrink-0">
          <div className="flex items-center gap-1.5">
            <Tooltip title="保存当前手稿快照与卡点笔记，归档到手稿档案以便长期复盘">
              <button
                type="button"
                disabled={archiving || strokes.length === 0}
                onClick={() => setArchiveModalOpen(true)}
                className="qd-btn-ghost px-2.5 py-1.5 text-xs"
              >
                <Archive className="w-3.5 h-3.5" /> 存稿
              </button>
            </Tooltip>
            {aiConfigured && (
              <Tooltip title="使用视觉模型逐步骤红笔查错，并自动写入手稿档案">
                <button
                  type="button"
                  disabled={gradingInk || strokes.length === 0}
                  onClick={handleGradeInkWithAi}
                  className="h-8 px-2.5 rounded-lg text-xs font-medium border border-[var(--seal-red)]/35 bg-[var(--seal-red-bg)] text-[var(--seal-red)] hover:opacity-90 cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-40"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {gradingInk ? "红笔批改中..." : "AI 红笔批改"}
                </button>
              </Tooltip>
            )}
          </div>
          {questionSnapshots.length > 0 && (
            <Tooltip title="查看本题已归档的历史手稿">
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="qd-btn-ghost px-2.5 py-1.5 text-xs font-mono-num"
              >
                <History className="w-3.5 h-3.5" /> {questionSnapshots.length}
              </button>
            </Tooltip>
          )}
        </div>

        {/* Manual Archive Reflection Modal */}
        <Modal
          title="归档本题手写草稿"
          open={archiveModalOpen}
          onCancel={() => setArchiveModalOpen(false)}
          onOk={handleConfirmManualArchive}
          confirmLoading={archiving}
          okText="确认归档"
          cancelText="取消"
          width="min(92vw, 460px)"
          centered
        >
          <div className="space-y-3 pt-2">
            <div className="text-xs text-[var(--text-secondary)]">
              当前演草纸内容将保存为高清快照，后续可在「手稿档案」中回看。
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">
                记录此刻卡点 / 思路备注（选填）
              </label>
              <Input.TextArea
                value={archiveReflection}
                onChange={(e) => setArchiveReflection(e.target.value)}
                autoSize={{ minRows: 2, maxRows: 4 }}
                placeholder="例如：第一步换元想到了，但积分上限求导漏掉了负号 / 不知道从哪条定理切入..."
              />
            </div>
          </div>
        </Modal>

        {/* Per-question Archived Drafts History Modal */}
        <Modal
          title={`本题历史手稿档案（${questionSnapshots.length} 份）`}
          open={historyOpen}
          onCancel={() => setHistoryOpen(false)}
          footer={null}
          width="min(94vw, 720px)"
          centered
        >
          <div className="space-y-4 pt-2 max-h-[70vh] overflow-y-auto">
            {questionSnapshots.map((snap) => (
              <div
                key={snap.id}
                className="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-chrome)] space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[var(--text-primary)]">{snap.stageLabel || "演草归档"}</span>
                    {typeof snap.aiScore === "number" && (
                      <span
                        className="font-mono-num text-[11px] px-1.5 py-0.5 rounded font-medium"
                        style={{ background: "var(--seal-red-bg)", color: "var(--seal-red)" }}
                      >
                        AI {snap.aiScore}分
                      </span>
                    )}
                  </div>
                  <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                    {new Date(snap.createdAt).toLocaleString("zh-CN")}
                  </span>
                </div>
                {snap.thinkingBottleneck && (
                  <div className="text-xs px-2.5 py-1.5 rounded bg-[var(--semantic-warn-bg)] text-[var(--text-primary)]">
                    <strong style={{ color: "var(--semantic-warn)" }}>思维卡点：</strong>
                    {snap.thinkingBottleneck}
                  </div>
                )}
                {snap.aiFeedbackMd && (
                  <div className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <RichContent content={snap.aiFeedbackMd} compact />
                  </div>
                )}
                {snap.userReflection && (
                  <div className="text-xs text-[var(--text-secondary)]">
                    <span className="text-[var(--text-muted)]">当时反思：</span>
                    {snap.userReflection}
                  </div>
                )}
                {snap.imageDataUrl && (
                  <img
                    src={snap.imageDataUrl}
                    alt="手写草稿"
                    className="w-full max-h-72 object-contain rounded border border-[var(--border-subtle)] bg-white"
                  />
                )}
              </div>
            ))}
          </div>
        </Modal>
      </div>
    );
  }
);

StylusCanvas.displayName = "StylusCanvas";

export default StylusCanvas;


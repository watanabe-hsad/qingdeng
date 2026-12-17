import React, { useEffect, useRef, useState } from "react";
import { Input, Tooltip, message } from "antd";
import {
  BookOpen,
  Lightbulb,
  RotateCcw,
  Send,
  Settings,
  Sparkles,
  Square,
} from "lucide-react";
import { api } from "../../api/client";
import type { TrackId } from "../../types";
import { RichContent } from "../RichContent";

interface TutorMsg {
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
}

interface AiTutorPaneProps {
  track: TrackId;
  questionId: string;
  aiConfigured: boolean;
  blindMode?: boolean;
  userAnswer?: string;
  onOpenSettings?: () => void;
}

const sessionMessagesCache = new Map<string, TutorMsg[]>();

export const AiTutorPane: React.FC<AiTutorPaneProps> = ({
  track,
  questionId,
  aiConfigured,
  blindMode,
  userAnswer,
  onOpenSettings,
}) => {
  const cacheKey = `${track}:${questionId}`;
  const [messages, setMessages] = useState<TutorMsg[]>(() => sessionMessagesCache.get(cacheKey) || []);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [includeHandbook, setIncludeHandbook] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setStreaming(false);
    }
    setMessages(sessionMessagesCache.get(cacheKey) || []);
    setInput("");
  }, [cacheKey]);

  useEffect(() => {
    sessionMessagesCache.set(cacheKey, messages);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [cacheKey, messages]);

  const stopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const runTutor = async (mode: "hint" | "explain" | "chat", userText?: string) => {
    if (!aiConfigured) return;
    if (streaming) stopStream();

    const promptText =
      userText?.trim() ||
      (mode === "hint"
        ? "请给我一个渐进式的解题思路提示（先不要直接告诉我答案）。"
        : "请帮我系统拆解这道题的关键推导步骤、考点识别与易错边界条件。");

    const nextHistory: TutorMsg[] = [...messages, { role: "user", content: promptText }];
    const assistantPlaceholder: TutorMsg = { role: "assistant", content: "", reasoning: "" };
    setMessages([...nextHistory, assistantPlaceholder]);
    setInput("");
    setStreaming(true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      await api.streamAiTutor(
        {
          track,
          questionId,
          mode,
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          userAnswer,
          blindMode,
          includeHandbook,
        },
        {
          signal: ctrl.signal,
          onReasoning: (chunk) => {
            setMessages((prev) => {
              if (!prev.length) return prev;
              const copy = [...prev];
              const last = copy[copy.length - 1];
              copy[copy.length - 1] = { ...last, reasoning: (last.reasoning || "") + chunk };
              return copy;
            });
          },
          onDelta: (chunk) => {
            setMessages((prev) => {
              if (!prev.length) return prev;
              const copy = [...prev];
              const last = copy[copy.length - 1];
              copy[copy.length - 1] = { ...last, content: last.content + chunk };
              return copy;
            });
          },
        }
      );
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        const msg = err instanceof Error ? err.message : "AI 助教调用失败";
        message.error(msg);
        setMessages((prev) => {
          if (!prev.length) return prev;
          const copy = [...prev];
          const last = copy[copy.length - 1];
          if (!last.content) {
            copy[copy.length - 1] = { ...last, content: `> 请求未完成：${msg}` };
          }
          return copy;
        });
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  };

  if (!aiConfigured) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-3 bg-[var(--bg-canvas)]">
        <div className="w-10 h-10 rounded-xl qd-badge-accent flex items-center justify-center">
          <Sparkles className="w-5 h-5" />
        </div>
        <div className="space-y-1 max-w-[260px]">
          <div className="text-sm font-semibold text-[var(--text-primary)] font-editorial">AI 助教尚未配置</div>
          <p className="text-xs text-[var(--text-muted)] m-0 leading-relaxed">
            支持自行接入任意 OpenAI 兼容接口（DeepSeek / OpenAI / Gemini 代理 / 本地模型），配置后即可流式追问、渐进提示与红笔批改演草。
          </p>
        </div>
        {onOpenSettings && (
          <button type="button" onClick={onOpenSettings} className="qd-btn-primary h-8 px-3.5 text-xs">
            <Settings className="w-3.5 h-3.5" /> 前往设置配置 AI
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-[var(--bg-canvas)]">
      {/* Quick Prompt Strip */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] flex flex-wrap items-center justify-between gap-1.5 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={streaming}
            onClick={() => runTutor("hint")}
            className="h-7 px-2.5 rounded-md text-[11px] font-medium border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-90 cursor-pointer inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Lightbulb className="w-3 h-3" /> 渐进提示（不剧透）
          </button>
          <button
            type="button"
            disabled={streaming}
            onClick={() => runTutor("explain")}
            className="qd-btn-ghost h-7 px-2.5 text-[11px]"
          >
            <Sparkles className="w-3 h-3" /> 思路拆解
          </button>
        </div>
        <div className="flex items-center gap-1">
          <Tooltip title={includeHandbook ? "已附带关联手册上下文" : "未附带关联手册上下文"}>
            <button
              type="button"
              onClick={() => setIncludeHandbook((v) => !v)}
              className={`h-7 px-2 rounded-md text-[11px] border cursor-pointer inline-flex items-center gap-1 transition-colors ${
                includeHandbook
                  ? "border-[var(--accent-border)] bg-[var(--bg-surface)] text-[var(--accent)]"
                  : "border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)]"
              }`}
            >
              <BookOpen className="w-3 h-3" />
              <span>带手册</span>
            </button>
          </Tooltip>
          {messages.length > 0 && (
            <Tooltip title="清空本题对话">
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  setMessages([]);
                }}
                className="qd-btn-ghost h-7 w-7 p-0"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Message List */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3">
        {messages.length === 0 ? (
          <div className="py-10 px-3 text-center space-y-2.5">
            <div className="text-xs font-medium text-[var(--text-secondary)]">
              结合当前题干、解析与关联手册实时解答
            </div>
            <p className="text-[11px] text-[var(--text-muted)] m-0 leading-relaxed">
              做题卡壳时可先点「渐进提示」获得不剧透的切入点；看懂解析仍有疑惑时，可以直接追问某一步推导为什么成立。
            </p>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div key={idx} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
              {m.role === "user" ? (
                <div className="max-w-[88%] px-3 py-2 rounded-xl rounded-br-sm text-xs leading-relaxed bg-[var(--accent)] text-[var(--accent-fg)]">
                  {m.content}
                </div>
              ) : (
                <div className="w-full qd-card p-3.5 space-y-2">
                  {m.reasoning && (
                    <details className="text-[11px] text-[var(--text-muted)] bg-[var(--bg-subtle)] rounded-md px-2.5 py-1.5">
                      <summary className="cursor-pointer select-none font-medium">思考过程</summary>
                      <div className="mt-1.5 whitespace-pre-wrap leading-relaxed">{m.reasoning}</div>
                    </details>
                  )}
                  {m.content ? (
                    <RichContent content={m.content} compact />
                  ) : (
                    <span className="text-xs text-[var(--text-muted)] animate-pulse">正在推演中...</span>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Input Footer */}
      <div className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
        <div className="flex items-end gap-2">
          <Input.TextArea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            autoSize={{ minRows: 1, maxRows: 4 }}
            placeholder="追问某一步推导、定理条件或易错点（Enter 发送）"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (input.trim() && !streaming) {
                  runTutor("chat", input);
                }
              }
            }}
          />
          {streaming ? (
            <button
              type="button"
              onClick={stopStream}
              className="qd-btn-ghost h-8 px-2.5 text-xs shrink-0 text-[var(--semantic-err)]"
              title="停止输出"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!input.trim()}
              onClick={() => runTutor("chat", input)}
              className="qd-btn-primary h-8 px-3 text-xs shrink-0"
              title="发送"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

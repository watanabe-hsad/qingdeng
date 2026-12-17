import React, { useCallback, useEffect, useState } from "react";
import { Input, Modal, Popconfirm, Segmented, Spin, message } from "antd";
import {
  CheckCircle2,
  Copy,
  Download,
  Play,
  ShieldAlert,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { copyText } from "../utils/copyExport";
import { RichContent } from "./RichContent";
import type { PracticeLaunchConfig, QuestionIssueRecord, TrackId } from "../types";

interface QualityConsoleTabProps {
  selectedTrack: TrackId;
  isAdmin: boolean;
  onLaunchPractice: (cfg: PracticeLaunchConfig) => void;
}

const ISSUE_TYPE_LABEL: Record<string, string> = {
  answer: "答案有误",
  analysis: "解析待修",
  stem: "题干有误",
  latex: "公式排版",
  image: "配图异常",
  duplicate: "疑似重题",
  other: "其他",
};

const STATUS_BADGE: Record<string, { label: string; bg: string; fg: string }> = {
  open: { label: "待复核", bg: "var(--seal-red-bg)", fg: "var(--seal-red)" },
  resolved: { label: "已采纳", bg: "var(--semantic-ok-bg)", fg: "var(--semantic-ok)" },
  ignored: { label: "已忽略", bg: "var(--bg-subtle)", fg: "var(--text-muted)" },
};

export const QualityConsoleTab: React.FC<QualityConsoleTabProps> = ({
  selectedTrack,
  isAdmin,
  onLaunchPractice,
}) => {
  const [statusFilter, setStatusFilter] = useState<"open" | "resolved" | "ignored" | "all">("open");
  const [scopeAllTracks, setScopeAllTracks] = useState(false);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<QuestionIssueRecord[]>([]);
  const [summary, setSummary] = useState({ open: 0, resolved: 0, ignored: 0 });

  // Review/Edit modal
  const [activeIssue, setActiveIssue] = useState<QuestionIssueRecord | null>(null);
  const [editNote, setEditNote] = useState("");
  const [editPatch, setEditPatch] = useState("");
  const [saving, setSaving] = useState(false);

  // Export patch modal
  const [exportModal, setExportModal] = useState<{
    fileName: string;
    count: number;
    jsonText: string;
  } | null>(null);

  const loadIssues = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listQuestionIssues({
        track: scopeAllTracks ? undefined : selectedTrack,
        status: statusFilter,
        limit: 120,
      });
      setItems(res.items || []);
      setSummary(res.summary || { open: 0, resolved: 0, ignored: 0 });
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载题库勘误队列失败");
    } finally {
      setLoading(false);
    }
  }, [selectedTrack, scopeAllTracks, statusFilter]);

  useEffect(() => {
    loadIssues();
  }, [loadIssues]);

  const openEditor = (issue: QuestionIssueRecord) => {
    setActiveIssue(issue);
    setEditNote(issue.reviewerNote || "");
    setEditPatch(
      issue.suggestedPatch && Object.keys(issue.suggestedPatch).length > 0
        ? JSON.stringify(issue.suggestedPatch, null, 2)
        : ""
    );
  };

  const handleUpdateStatus = async (
    issue: QuestionIssueRecord,
    nextStatus: "open" | "resolved" | "ignored",
    extra?: { reviewerNote?: string; suggestedPatch?: Record<string, unknown> | null }
  ) => {
    setSaving(true);
    try {
      await api.updateQuestionIssue(issue.id, {
        status: nextStatus,
        reviewerNote: extra?.reviewerNote,
        suggestedPatch: extra?.suggestedPatch,
      });
      message.success("已更新勘误状态");
      setActiveIssue(null);
      await loadIssues();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "更新失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEditor = async (nextStatus?: "open" | "resolved" | "ignored") => {
    if (!activeIssue) return;
    let parsed: Record<string, unknown> | null = null;
    if (editPatch.trim()) {
      try {
        const obj = JSON.parse(editPatch);
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
          message.warning("补丁须为 JSON 对象");
          return;
        }
        parsed = obj;
      } catch {
        message.warning("补丁 JSON 语法有误");
        return;
      }
    }
    await handleUpdateStatus(activeIssue, nextStatus || activeIssue.status, {
      reviewerNote: editNote,
      suggestedPatch: parsed,
    });
  };

  const handleDelete = async (id: number) => {
    try {
      await api.deleteQuestionIssue(id);
      message.success("已删除勘误记录");
      await loadIssues();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleExportPatch = async () => {
    try {
      const res = await api.exportQualityPatch(selectedTrack, "all");
      if (res.count === 0) {
        message.info(`当前学科 (${selectedTrack}) 暂无含 JSON 补丁的待复核/已采纳勘误`);
        return;
      }
      setExportModal({
        fileName: res.fileName,
        count: res.count,
        jsonText: JSON.stringify(res.patch, null, 2),
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : "导出失败");
    }
  };

  const handleDownloadJson = () => {
    if (!exportModal) return;
    const blob = new Blob([exportModal.jsonText], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportModal.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            size="small"
            value={statusFilter}
            onChange={(v) => setStatusFilter(v as typeof statusFilter)}
            options={[
              { label: `待复核 (${summary.open})`, value: "open" },
              { label: `已采纳 (${summary.resolved})`, value: "resolved" },
              { label: `已忽略 (${summary.ignored})`, value: "ignored" },
              { label: "全部", value: "all" },
            ]}
          />
          <button
            type="button"
            onClick={() => setScopeAllTracks((v) => !v)}
            className={`h-7 px-2.5 rounded-md text-[11px] border cursor-pointer transition-colors ${
              scopeAllTracks
                ? "qd-badge-accent"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
            }`}
          >
            {scopeAllTracks ? "当前：全五科汇总" : `当前：仅 ${selectedTrack}`}
          </button>
        </div>

        {isAdmin && (
          <button type="button" onClick={handleExportPatch} className="qd-btn-primary h-8 px-3 text-xs">
            <Download className="w-3.5 h-3.5" /> 导出 {selectedTrack} curated 补丁
          </button>
        )}
      </div>

      {loading ? (
        <div className="py-14 flex justify-center">
          <Spin />
        </div>
      ) : items.length === 0 ? (
        <div className="qd-card py-14 text-center space-y-2">
          <ShieldAlert className="w-5 h-5 text-[var(--text-muted)] mx-auto" />
          <div className="text-xs text-[var(--text-secondary)]">当前筛选下暂无勘误记录</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            在刷题页点击右上角「质检勘误」图标，即可人工上报或请 AI 辅助核验题目与解析。
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((it) => {
            const st = STATUS_BADGE[it.status] || STATUS_BADGE.open;
            const hasPatch = Boolean(it.suggestedPatch && Object.keys(it.suggestedPatch).length > 0);
            return (
              <div key={it.id} className="qd-card p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className="px-2 py-0.5 rounded-full font-medium"
                        style={{ background: st.bg, color: st.fg }}
                      >
                        {st.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-primary)] font-mono-num">
                        {it.track} · {it.questionId}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                        {ISSUE_TYPE_LABEL[it.issueType] || it.issueType}
                      </span>
                      {hasPatch && (
                        <span className="px-1.5 py-0.5 rounded qd-badge-accent text-[10px] font-medium">
                          含 curated 补丁
                        </span>
                      )}
                      <span className="text-[var(--text-muted)]">
                        {it.reporterName} · {new Date(it.createdAt).toLocaleString("zh-CN")}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-[var(--text-primary)] line-clamp-2">
                      {it.stemPreview}
                    </div>
                  </div>
                </div>

                {it.description && (
                  <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-chrome)] px-3 py-2 rounded-lg border border-[var(--border-subtle)]">
                    {it.description}
                  </div>
                )}

                {it.aiAudit && (
                  <div className="text-xs px-3 py-2 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] space-y-1">
                    <div className="font-semibold text-[var(--accent)]">
                      AI 核验：{it.aiAudit.summary}
                    </div>
                    <div className="text-[var(--text-secondary)] line-clamp-3">
                      <RichContent content={it.aiAudit.explanation} compact />
                    </div>
                  </div>
                )}

                {it.reviewerNote && (
                  <div className="text-[11px] text-[var(--text-muted)]">
                    复核备注：{it.reviewerNote}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onLaunchPractice({
                          mode: "series",
                          track: it.track,
                          questionIds: [it.questionId],
                          title: `勘误核查 · ${it.questionId}`,
                        })
                      }
                      className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                    >
                      <Play className="w-3 h-3" /> 打开原题
                    </button>
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditor(it)}
                          className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                        >
                          复核与编辑补丁
                        </button>
                        {it.status !== "resolved" && (
                          <button
                            type="button"
                            onClick={() => handleUpdateStatus(it, "resolved")}
                            className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                            style={{ color: "var(--semantic-ok)" }}
                          >
                            <CheckCircle2 className="w-3 h-3" /> 标记已采纳
                          </button>
                        )}
                        {it.status !== "ignored" && (
                          <button
                            type="button"
                            onClick={() => handleUpdateStatus(it, "ignored")}
                            className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                          >
                            <XCircle className="w-3 h-3" /> 忽略
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  <Popconfirm
                    title="删除这条勘误记录？"
                    okText="删除"
                    cancelText="取消"
                    onConfirm={() => handleDelete(it.id)}
                  >
                    <button
                      type="button"
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--semantic-err)] bg-transparent border-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </Popconfirm>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Admin Issue Review & Patch Edit Modal */}
      <Modal
        open={Boolean(activeIssue)}
        onCancel={() => setActiveIssue(null)}
        title={activeIssue ? `复核勘误 · ${activeIssue.track} / ${activeIssue.questionId}` : "复核勘误"}
        width={640}
        footer={
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setActiveIssue(null)} className="qd-btn-ghost h-8 px-3 text-xs">
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveEditor()}
              className="qd-btn-ghost h-8 px-3 text-xs"
            >
              仅保存修改
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSaveEditor("resolved")}
              className="qd-btn-primary h-8 px-3.5 text-xs"
            >
              保存并标记已采纳
            </button>
          </div>
        }
      >
        {activeIssue && (
          <div className="space-y-3 pt-2">
            <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-chrome)] p-3 rounded-lg border border-[var(--border-subtle)]">
              {activeIssue.stemPreview}
            </div>
            {activeIssue.aiAudit && (
              <div className="max-h-44 overflow-y-auto p-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <RichContent content={activeIssue.aiAudit.explanation} compact />
              </div>
            )}
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">管理员复核备注</label>
              <Input value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="记录核查结论" />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1">
                curated 补丁 JSON（将直接导出到 `data/curated/questions_{activeIssue.track}_fix_*.json`）
              </label>
              <Input.TextArea
                rows={6}
                value={editPatch}
                onChange={(e) => setEditPatch(e.target.value)}
                className="font-mono-num text-xs"
                placeholder={'{\n  "answer": "B",\n  "analysis": "..."\n}'}
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Export Patch Modal */}
      <Modal
        open={Boolean(exportModal)}
        onCancel={() => setExportModal(null)}
        title={exportModal ? `导出 curated 勘误补丁（${exportModal.count} 题）` : "导出补丁"}
        width={680}
        footer={
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-muted)]">
              放入 `data/curated/{exportModal?.fileName}` 后运行 `bun scripts/validate-curated.ts` 即可生效。
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  if (exportModal && (await copyText(exportModal.jsonText))) {
                    message.success("已复制补丁 JSON");
                  }
                }}
                className="qd-btn-ghost h-8 px-3 text-xs"
              >
                <Copy className="w-3.5 h-3.5" /> 复制 JSON
              </button>
              <button type="button" onClick={handleDownloadJson} className="qd-btn-primary h-8 px-3.5 text-xs">
                <Download className="w-3.5 h-3.5" /> 下载文件
              </button>
            </div>
          </div>
        }
      >
        {exportModal && (
          <pre className="max-h-[56vh] overflow-auto p-3 rounded-lg bg-[var(--bg-chrome)] border border-[var(--border-subtle)] text-xs font-mono-num">
            {exportModal.jsonText}
          </pre>
        )}
      </Modal>
    </div>
  );
};

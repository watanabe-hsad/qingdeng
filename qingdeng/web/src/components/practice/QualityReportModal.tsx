import React, { useEffect, useState } from "react";
import { Input, Modal, Select, message } from "antd";
import { AlertTriangle, CheckCircle2, ShieldAlert, Sparkles } from "lucide-react";
import { api } from "../../api/client";
import type { AiAuditResult, TrackId } from "../../types";
import { RichContent } from "../RichContent";

interface QualityReportModalProps {
  open: boolean;
  track: TrackId;
  questionId: string;
  aiConfigured: boolean;
  onClose: () => void;
  onSubmitted?: () => void;
}

const ISSUE_TYPES = [
  { value: "answer", label: "答案有误 / 选项不符" },
  { value: "analysis", label: "解析有错 / 跳步 / 过于简略" },
  { value: "stem", label: "题干缺条件 / 错别字" },
  { value: "latex", label: "LaTeX 公式 / 排版异常" },
  { value: "image", label: "配图模糊 / 错配 / 缺失" },
  { value: "duplicate", label: "疑似重复题" },
  { value: "other", label: "其他问题" },
];

export const QualityReportModal: React.FC<QualityReportModalProps> = ({
  open,
  track,
  questionId,
  aiConfigured,
  onClose,
  onSubmitted,
}) => {
  const [issueType, setIssueType] = useState("analysis");
  const [description, setDescription] = useState("");
  const [auditing, setAuditing] = useState(false);
  const [audit, setAudit] = useState<AiAuditResult | null>(null);
  const [patchText, setPatchText] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setIssueType("analysis");
      setDescription("");
      setAudit(null);
      setPatchText("");
    }
  }, [open, track, questionId]);

  const handleRunAiAudit = async () => {
    setAuditing(true);
    try {
      const res = await api.auditQuestionWithAi({
        track,
        questionId,
        userNote: description.trim() || undefined,
      });
      setAudit(res.audit);
      if (res.audit.issueType && res.audit.issueType !== "none") {
        const mapped = res.audit.issueType === "option" ? "answer" : res.audit.issueType;
        if (ISSUE_TYPES.some((t) => t.value === mapped)) setIssueType(mapped);
      }
      if (res.audit.suggestedPatch && Object.keys(res.audit.suggestedPatch).length > 0) {
        setPatchText(JSON.stringify(res.audit.suggestedPatch, null, 2));
      } else {
        setPatchText("");
      }
      if (!description.trim() && res.audit.summary) {
        setDescription(res.audit.summary);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "AI 题目质检失败");
    } finally {
      setAuditing(false);
    }
  };

  const handleSubmit = async () => {
    let parsedPatch: Record<string, unknown> | null = null;
    if (patchText.trim()) {
      try {
        const obj = JSON.parse(patchText);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          parsedPatch = obj;
        } else {
          message.warning("建议补丁须为 JSON 对象（例如 {\"answer\": \"B\"}）");
          return;
        }
      } catch {
        message.warning("建议补丁 JSON 格式不合法，请修正后再提交");
        return;
      }
    }
    if (!description.trim() && !audit && !parsedPatch) {
      message.warning("请填写问题描述，或先使用 AI 质检");
      return;
    }

    setSubmitting(true);
    try {
      await api.submitQuestionIssue({
        track,
        questionId,
        issueType,
        description: description.trim(),
        aiAudit: audit,
        suggestedPatch: parsedPatch,
      });
      message.success("已提交至题库勘误质检台（不会直接覆盖原题）");
      onSubmitted?.();
      onClose();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "提交失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={620}
      title={
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[var(--accent)]" />
          <span className="font-editorial">题目质检与勘误报障</span>
          <span className="font-mono-num text-[11px] font-normal text-[var(--text-muted)]">
            {track} · {questionId}
          </span>
        </div>
      }
      footer={
        <div className="flex items-center justify-between gap-2">
          {aiConfigured ? (
            <button
              type="button"
              disabled={auditing}
              onClick={handleRunAiAudit}
              className="h-8 px-3 rounded-lg text-xs font-medium border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-90 cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {auditing ? "AI 核验中..." : "AI 辅助核验并草拟补丁"}
            </button>
          ) : (
            <span className="text-[11px] text-[var(--text-muted)]">配置 AI 后可一键核验并草拟勘误 JSON</span>
          )}
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="qd-btn-ghost h-8 px-3 text-xs">
              取消
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="qd-btn-primary h-8 px-4 text-xs"
            >
              {submitting ? "提交中..." : "提交至质检台"}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 pt-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">问题类型</label>
            <Select value={issueType} onChange={setIssueType} options={ISSUE_TYPES} className="w-full" />
          </div>
          <div className="text-[11px] text-[var(--text-muted)] flex items-end pb-1">
            所有勘误均先入质检台人工复核，再导出为 curated 覆盖层，绝不自动覆盖原题。
          </div>
        </div>

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">疑点说明</label>
          <Input.TextArea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="例如：第 2 步积分下限漏负号；或答案标注为 B 但按解析应为 C..."
          />
        </div>

        {audit && (
          <div className="qd-card p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                {audit.hasIssue ? (
                  <AlertTriangle className="w-4 h-4" style={{ color: "var(--semantic-warn)" }} />
                ) : (
                  <CheckCircle2 className="w-4 h-4" style={{ color: "var(--semantic-ok)" }} />
                )}
                <span>AI 核验结论：{audit.summary}</span>
              </div>
              <span
                className="text-[10px] px-2 py-0.5 rounded-full font-medium"
                style={{
                  background:
                    audit.severity === "major"
                      ? "var(--semantic-err-bg)"
                      : audit.severity === "minor"
                        ? "var(--semantic-warn-bg)"
                        : "var(--semantic-ok-bg)",
                  color:
                    audit.severity === "major"
                      ? "var(--semantic-err)"
                      : audit.severity === "minor"
                        ? "var(--semantic-warn)"
                        : "var(--semantic-ok)",
                }}
              >
                {audit.severity === "major" ? "建议修订" : audit.severity === "minor" ? "轻微优化" : "暂未见错"}
              </span>
            </div>
            <div className="max-h-48 overflow-y-auto pr-1">
              <RichContent content={audit.explanation} compact />
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs text-[var(--text-secondary)] mb-1">
            建议勘误补丁（可选，兼容 `data/curated/` 字段：`stem` / `answer` / `analysis` / `hint` / `hide`）
          </label>
          <Input.TextArea
            rows={4}
            value={patchText}
            onChange={(e) => setPatchText(e.target.value)}
            className="font-mono-num text-xs"
            placeholder={'例如：{\n  "answer": "C",\n  "analysis": "..."\n}'}
          />
        </div>
      </div>
    </Modal>
  );
};

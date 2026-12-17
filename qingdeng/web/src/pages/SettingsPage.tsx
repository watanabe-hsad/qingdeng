import React, { useCallback, useEffect, useState } from "react";
import { Input, Modal, Popconfirm, Spin, Switch, message } from "antd";
import {
  CalendarClock,
  CheckCircle2,
  Download,
  HardDriveDownload,
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  Sparkles,
  Sun,
  Trash2,
  User as UserIcon,
  UserPlus,
  Users,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import type { AdminUserItem, AiConfigPublic, LegacySourceInfo } from "../types";

const AI_PRESETS = [
  { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", visionModel: "" },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", visionModel: "gpt-4o" },
  {
    label: "Gemini 兼容",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    visionModel: "gemini-2.5-flash",
  },
  { label: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1", model: "Qwen/Qwen2.5-72B-Instruct", visionModel: "Qwen/Qwen2.5-VL-72B-Instruct" },
  { label: "本地 Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b", visionModel: "" },
];

function calcExamCapPreview(examDate: string): { days: number; capDays: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate.trim())) return null;
  const ms = new Date(`${examDate.trim()}T08:30:00`).getTime();
  if (!Number.isFinite(ms)) return null;
  const days = Math.ceil((ms - Date.now()) / (24 * 3600 * 1000));
  if (days <= 0) return { days, capDays: 180 };
  const capDays =
    days <= 3
      ? 1
      : days <= 10
        ? Math.max(1, Math.min(3, Math.floor(days * 0.35)))
        : days <= 30
          ? Math.max(2, Math.floor(days * 0.4))
          : Math.max(5, Math.min(180, Math.floor(days * 0.55)));
  return { days, capDays };
}

function formatAdminTime(ts: number | null): string {
  if (!ts) return "尚未刷题";
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export type ThemeMode = "system" | "light" | "dark";

interface SettingsPageProps {
  user: { id: number; name: string; isAdmin: boolean };
  show408Track: boolean;
  examDate: string;
  requireAuth: boolean;
  themeMode: ThemeMode;
  onChangeTheme: (m: ThemeMode) => void;
  onLogout: () => void;
  onSettingsUpdated: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  user,
  show408Track,
  examDate,
  requireAuth,
  themeMode,
  onChangeTheme,
  onLogout,
  onSettingsUpdated,
}) => {
  const [legacy, setLegacy] = useState<LegacySourceInfo | null>(null);
  const [loading, setLoading] = useState(user.isAdmin);
  const [saving408, setSaving408] = useState(false);
  const [localShow408, setLocalShow408] = useState(show408Track);
  const [localExamDate, setLocalExamDate] = useState(examDate || "");
  const [savingExamDate, setSavingExamDate] = useState(false);
  const [importingFile, setImportingFile] = useState<string | null>(null);

  // BYOK AI Configuration
  const [aiMeta, setAiMeta] = useState<AiConfigPublic | null>(null);
  const [aiForm, setAiForm] = useState({
    enabled: false,
    baseUrl: "",
    apiKey: "",
    model: "",
    visionModel: "",
  });
  const [savingAi, setSavingAi] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState<string | null>(null);

  useEffect(() => {
    setLocalShow408(show408Track);
  }, [show408Track]);

  useEffect(() => {
    setLocalExamDate(examDate || "");
  }, [examDate]);

  useEffect(() => {
    let cancelled = false;
    api
      .getAiConfig()
      .then((cfg) => {
        if (cancelled) return;
        setAiMeta(cfg);
        setAiForm({
          enabled: cfg.enabled,
          baseUrl: cfg.baseUrl || "",
          apiKey: "",
          model: cfg.model || "",
          visionModel: cfg.visionModel || "",
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Self password change modal
  const [ownPwdOpen, setOwnPwdOpen] = useState(false);
  const [ownPwdForm, setOwnPwdForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [savingOwnPwd, setSavingOwnPwd] = useState(false);

  // Admin account management state
  const [adminUsers, setAdminUsers] = useState<AdminUserItem[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [createUserForm, setCreateUserForm] = useState({
    name: "",
    password: "",
    isAdmin: false,
    show408Track: false,
  });
  const [creatingUser, setCreatingUser] = useState(false);
  const [resetPwdTarget, setResetPwdTarget] = useState<AdminUserItem | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState("");
  const [resettingPwd, setResettingPwd] = useState(false);

  const loadAdminUsers = useCallback(async () => {
    if (!user.isAdmin) return;
    setLoadingUsers(true);
    try {
      const res = await api.adminListUsers();
      setAdminUsers(res.users || []);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载账号列表失败");
    } finally {
      setLoadingUsers(false);
    }
  }, [user.isAdmin]);

  useEffect(() => {
    if (!user.isAdmin) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    Promise.all([api.inspectLegacy(), api.adminListUsers()])
      .then(([lRes, uRes]) => {
        if (cancelled) return;
        setLegacy(lRes);
        setAdminUsers(uRes.users || []);
      })
      .catch((err) => {
        if (!cancelled) message.error(err instanceof Error ? err.message : "加载设置失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user.isAdmin]);

  const handleChangeOwnPassword = async () => {
    if (!ownPwdForm.currentPassword || ownPwdForm.newPassword.length < 6) {
      message.warning("请填写当前口令，且新口令至少 6 位");
      return;
    }
    if (ownPwdForm.newPassword !== ownPwdForm.confirmPassword) {
      message.warning("两次输入的新口令不一致");
      return;
    }
    setSavingOwnPwd(true);
    try {
      await api.changeOwnPassword({
        currentPassword: ownPwdForm.currentPassword,
        newPassword: ownPwdForm.newPassword,
      });
      message.success("口令已更新");
      setOwnPwdOpen(false);
      setOwnPwdForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    } catch (err) {
      message.error(err instanceof Error ? err.message : "修改口令失败");
    } finally {
      setSavingOwnPwd(false);
    }
  };

  const handleCreateUser = async () => {
    const name = createUserForm.name.trim();
    if (!name || name.length > 24) {
      message.warning("用户名需在 1–24 字之间");
      return;
    }
    if (createUserForm.password.length < 6) {
      message.warning("口令至少 6 位");
      return;
    }
    setCreatingUser(true);
    try {
      await api.adminCreateUser({
        name,
        password: createUserForm.password,
        isAdmin: createUserForm.isAdmin,
        show408Track: createUserForm.show408Track,
      });
      message.success(`已创建账号「${name}」`);
      setCreateUserOpen(false);
      setCreateUserForm({ name: "", password: "", isAdmin: false, show408Track: false });
      await loadAdminUsers();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "创建账号失败");
    } finally {
      setCreatingUser(false);
    }
  };

  const handleAdminResetPassword = async () => {
    if (!resetPwdTarget) return;
    if (resetPwdValue.length < 6) {
      message.warning("新口令至少 6 位");
      return;
    }
    setResettingPwd(true);
    try {
      await api.adminResetPassword(resetPwdTarget.id, resetPwdValue);
      message.success(`已重设「${resetPwdTarget.name}」的口令，旧登录态已失效`);
      setResetPwdTarget(null);
      setResetPwdValue("");
    } catch (err) {
      message.error(err instanceof Error ? err.message : "重设口令失败");
    } finally {
      setResettingPwd(false);
    }
  };

  const handleAdminToggle408 = async (u: AdminUserItem) => {
    try {
      await api.adminUpdateUser(u.id, { show408Track: !u.show408Track });
      setAdminUsers((prev) =>
        prev.map((x) => (x.id === u.id ? { ...x, show408Track: !x.show408Track } : x))
      );
      if (u.id === user.id) {
        setLocalShow408(!u.show408Track);
        onSettingsUpdated();
      }
      message.success(`已${!u.show408Track ? "开启" : "关闭"}「${u.name}」的计算机 408`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "更新失败");
    }
  };

  const handleAdminDeleteUser = async (u: AdminUserItem) => {
    try {
      await api.adminDeleteUser(u.id);
      message.success(`已删除账号「${u.name}」`);
      await loadAdminUsers();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleSaveExamDate = async (val?: string) => {
    const target = (val !== undefined ? val : localExamDate).trim();
    if (target && !/^\d{4}-\d{2}-\d{2}$/.test(target)) {
      message.warning("日期格式须为 YYYY-MM-DD");
      return;
    }
    setSavingExamDate(true);
    try {
      await api.saveUserPreferences({ examDate: target });
      setLocalExamDate(target);
      message.success(target ? `初试日期已设为 ${target}，FSRS 复习上限已按考期自动封顶` : "已清除初试日期封顶");
      onSettingsUpdated();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存初试日期失败");
    } finally {
      setSavingExamDate(false);
    }
  };

  const handleSaveAiConfig = async (clearKey = false) => {
    setSavingAi(true);
    setAiTestMsg(null);
    try {
      const res = await api.saveAiConfig({
        enabled: aiForm.enabled,
        baseUrl: aiForm.baseUrl,
        apiKey: clearKey ? undefined : aiForm.apiKey || undefined,
        clearApiKey: clearKey,
        model: aiForm.model,
        visionModel: aiForm.visionModel,
      });
      setAiMeta(res.config);
      setAiForm((f) => ({ ...f, apiKey: "" }));
      message.success(clearKey ? "已清除个人 API Key" : "AI 助教配置已保存");
      onSettingsUpdated();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "保存 AI 配置失败");
    } finally {
      setSavingAi(false);
    }
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    setAiTestMsg(null);
    try {
      const res = await api.testAiConfig({
        baseUrl: aiForm.baseUrl || undefined,
        apiKey: aiForm.apiKey || undefined,
        model: aiForm.model || undefined,
      });
      setAiTestMsg(`连通成功 · ${res.model} · ${res.latencyMs}ms`);
      message.success(`模型连通成功（${res.latencyMs}ms）`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "连通测试失败";
      setAiTestMsg(`连接失败：${msg}`);
      message.error(msg);
    } finally {
      setTestingAi(false);
    }
  };

  const handleToggle408 = async (checked: boolean) => {
    setLocalShow408(checked);
    setSaving408(true);
    try {
      await api.saveUserPreferences({ show408Track: checked });
      message.success(checked ? "已显示计算机 408" : "已隐藏计算机 408");
      onSettingsUpdated();
    } catch (err) {
      setLocalShow408(!checked);
      message.error(err instanceof Error ? err.message : "保存偏好失败");
    } finally {
      setSaving408(false);
    }
  };

  const handleLegacyImport = async (fileName: string) => {
    setImportingFile(fileName);
    try {
      const res = await api.importLegacy(fileName);
      message.success(`成功合并导入 ${res.imported} 条旧版进度（跳过 ${res.skipped} 条）`);
      onSettingsUpdated();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "导入失败");
    } finally {
      setImportingFile(null);
    }
  };

  const handleExportBackup = () => {
    window.open("/api/backup/export", "_blank");
  };

  if (loading) {
    return (
      <div className="py-20 flex justify-center">
        <Spin />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-7 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <h1 className="text-xl font-semibold tracking-wide text-[var(--text-primary)] font-editorial m-0">
            设置
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1 m-0">
            {user.isAdmin
              ? "账号、初试考期、AI 模型接入、科目范围与数据备份"
              : "账号、初试考期、AI 模型接入、外观主题与学习数据备份"}
          </p>
        </div>
      </div>

      {/* Account & Personal Preferences */}
      <section className="qd-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-[var(--bg-hover)] text-[var(--text-primary)] flex items-center justify-center">
              <UserIcon className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[var(--text-primary)]">{user.name}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                  {user.isAdmin ? "管理员" : "学习账号"}
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                做题进度、FSRS 复习排期与手写稿按当前账号独立存储
              </div>
            </div>
          </div>
          {requireAuth && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOwnPwdOpen(true)}
                className="qd-btn-ghost h-8 px-3 text-xs"
              >
                <KeyRound className="w-3.5 h-3.5" /> 修改口令
              </button>
              <button type="button" onClick={onLogout} className="qd-btn-ghost h-8 px-3 text-xs">
                <LogOut className="w-3.5 h-3.5" /> 退出登录
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 py-1">
          <div>
            <div className="text-xs font-medium text-[var(--text-primary)]">在主导航显示「计算机 408」</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              按当前账号独立保存；开启后可在工作台、题库与套卷中切换刷 408 统考题（数据结构 / 计组 / 操作系统 / 计网）。
            </div>
          </div>
          <Switch loading={saving408} checked={localShow408} onChange={handleToggle408} />
        </div>

        {/* Exam Date & Dynamic FSRS Interval Cap */}
        <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
              <CalendarClock className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>目标初试日期（FSRS 考期倒推封顶）</span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {(() => {
                const cap = calcExamCapPreview(localExamDate);
                if (!cap) return "设置初试日期后，FSRS 会随临考自动收紧最大复习间隔，避免高价值错题被排到考后。";
                return cap.days > 0
                  ? `距初试还有 ${cap.days} 天，当前单题最大复习间隔已自动封顶为 ${cap.capDays} 天。`
                  : "已到达或超过设定日期，间隔封顶自动解除。";
              })()}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              type="date"
              value={localExamDate}
              onChange={(e) => setLocalExamDate(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-mono-num text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={savingExamDate}
              onClick={() => handleSaveExamDate()}
              className="qd-btn-primary h-8 px-3 text-xs"
            >
              保存
            </button>
            {localExamDate && (
              <button
                type="button"
                disabled={savingExamDate}
                onClick={() => handleSaveExamDate("")}
                className="qd-btn-ghost h-8 px-2 text-xs"
              >
                清除
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Optional BYOK AI Configuration */}
      <section className="qd-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg qd-badge-accent flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">
                  AI 助教、红笔演草批改与题目质检（自带接口）
                </h2>
                {aiMeta?.configured && (
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                    style={{ background: "var(--semantic-ok-bg)", color: "var(--semantic-ok)" }}
                  >
                    已就绪
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--text-muted)] m-0 mt-0.5">
                可选配置任意 OpenAI 兼容接口；关闭或未配置时静默隐藏。AI 仅做辅导、演草批改与勘误草拟，绝不自动篡改原题库。
              </p>
            </div>
          </div>
          <Switch
            checked={aiForm.enabled}
            onChange={(checked) => setAiForm((f) => ({ ...f, enabled: checked }))}
          />
        </div>

        {/* Quick Presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--text-muted)] mr-1">常用预设：</span>
          {AI_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() =>
                setAiForm((f) => ({
                  ...f,
                  enabled: true,
                  baseUrl: p.baseUrl,
                  model: p.model,
                  visionModel: p.visionModel || f.visionModel,
                }))
              }
              className="h-6 px-2 rounded-md text-[11px] border border-[var(--border-subtle)] bg-[var(--bg-chrome)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent)] cursor-pointer transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">API Base URL</label>
            <Input
              value={aiForm.baseUrl}
              onChange={(e) => setAiForm((f) => ({ ...f, baseUrl: e.target.value }))}
              placeholder="例如：https://api.deepseek.com/v1"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              API Key{" "}
              {aiMeta?.apiKeyMasked && (
                <span className="font-mono-num text-[10px] text-[var(--text-muted)]">
                  （已存：{aiMeta.apiKeyMasked}，留空则保持不变）
                </span>
              )}
            </label>
            <Input.Password
              value={aiForm.apiKey}
              onChange={(e) => setAiForm((f) => ({ ...f, apiKey: e.target.value }))}
              placeholder={aiMeta?.hasApiKey ? "留空保持当前 Key 不变" : "sk-..."}
              autoComplete="off"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">对话 / 质检主模型</label>
            <Input
              value={aiForm.model}
              onChange={(e) => setAiForm((f) => ({ ...f, model: e.target.value }))}
              placeholder="例如：deepseek-chat / gpt-4o-mini / gemini-2.5-flash"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">
              手写红笔批改视觉模型（选填，留空复用主模型）
            </label>
            <Input
              value={aiForm.visionModel}
              onChange={(e) => setAiForm((f) => ({ ...f, visionModel: e.target.value }))}
              placeholder="例如：gpt-4o / gemini-2.5-flash / Qwen2.5-VL"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <div className="text-xs">
            {aiTestMsg ? (
              <span
                className="inline-flex items-center gap-1"
                style={{
                  color: aiTestMsg.startsWith("连通成功") ? "var(--semantic-ok)" : "var(--semantic-err)",
                }}
              >
                {aiTestMsg.startsWith("连通成功") && <CheckCircle2 className="w-3.5 h-3.5" />}
                {aiTestMsg}
              </span>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)]">
                Key 仅保存在当前服务器 SQLite（按账号隔离），从不下发至前端明文。
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {aiMeta?.source === "user" && aiMeta.hasApiKey && (
              <button
                type="button"
                disabled={savingAi}
                onClick={() => handleSaveAiConfig(true)}
                className="qd-btn-ghost h-8 px-2.5 text-xs text-[var(--semantic-err)]"
              >
                清除 Key
              </button>
            )}
            <button
              type="button"
              disabled={testingAi}
              onClick={handleTestAi}
              className="qd-btn-ghost h-8 px-3 text-xs"
            >
              <Zap className="w-3.5 h-3.5" /> {testingAi ? "测试中..." : "测试连通"}
            </button>
            <button
              type="button"
              disabled={savingAi}
              onClick={() => handleSaveAiConfig(false)}
              className="qd-btn-primary h-8 px-4 text-xs"
            >
              {savingAi ? "保存中..." : "保存配置"}
            </button>
          </div>
        </div>
      </section>

      {/* Admin-only Account Management */}
      {user.isAdmin && (
        <section className="qd-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[var(--text-secondary)]" />
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)] m-0">
                  账号管理 <span className="font-mono-num text-xs font-normal text-[var(--text-muted)] ml-1">{adminUsers.length}</span>
                </h2>
                <p className="text-[11px] text-[var(--text-muted)] m-0 mt-0.5">
                  查看各账号刷题活跃度、创建新成员、重设口令或清理账号
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCreateUserOpen(true)}
              className="qd-btn-primary h-8 px-3 text-xs"
            >
              <UserPlus className="w-3.5 h-3.5" /> 新建账号
            </button>
          </div>

          {loadingUsers ? (
            <div className="py-8 flex justify-center">
              <Spin size="small" />
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
              {adminUsers.map((u) => {
                const isProtected = u.id === 1 || u.id === user.id;
                const fmtTrack = (label: string, s: { practiced: number; mastered: number }) =>
                  s.practiced > 0 ? `${label} ${s.practiced}/${s.mastered}` : `${label} —`;
                return (
                  <div
                    key={u.id}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[var(--bg-surface)] hover:bg-[var(--bg-chrome)] transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">{u.name}</span>
                        {u.isAdmin && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-[var(--accent)] text-[var(--accent-fg)]">
                            管理员
                          </span>
                        )}
                        <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
                          最近活跃：{formatAdminTime(u.lastActiveAt)}
                        </span>
                        {u.paperSessions > 0 && (
                          <span className="font-mono-num text-[10px] text-[var(--text-muted)]">
                            · 模考 {u.paperSessions} 卷
                          </span>
                        )}
                      </div>
                      <div className="font-mono-num text-[11px] text-[var(--text-muted)] flex flex-wrap gap-x-3 gap-y-0.5">
                        <span>{fmtTrack("953", u.stats["953"])}</span>
                        <span>{fmtTrack("数一", u.stats.math)}</span>
                        <span>{fmtTrack("英一", u.stats.en)}</span>
                        <span>{fmtTrack("408", u.stats.cs)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAdminToggle408(u)}
                        className={`h-7 px-2 rounded-md text-[11px] border cursor-pointer transition-colors ${
                          u.show408Track
                            ? "bg-[var(--bg-hover)] text-[var(--text-primary)] border-[var(--border-strong)]"
                            : "bg-transparent text-[var(--text-muted)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                        }`}
                        title="切换该账号的计算机 408 显示"
                      >
                        408:{u.show408Track ? "开" : "关"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetPwdTarget(u);
                          setResetPwdValue("");
                        }}
                        className="qd-btn-ghost h-7 px-2 text-[11px]"
                      >
                        <KeyRound className="w-3 h-3" /> 改密
                      </button>
                      {!isProtected && (
                        <Popconfirm
                          title={`确定删除账号「${u.name}」？`}
                          description="将同时清空该账号的刷题进度、手写稿和登录会话，无法恢复。"
                          okText="删除"
                          cancelText="取消"
                          okButtonProps={{ danger: true }}
                          onConfirm={() => handleAdminDeleteUser(u)}
                        >
                          <button
                            type="button"
                            className="h-7 px-2 rounded-md text-[11px] border border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)] hover:text-[var(--semantic-err)] hover:border-[var(--semantic-err)] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3 h-3" /> 删除
                          </button>
                        </Popconfirm>
                      )}
                    </div>
                  </div>
                );
              })}
              {adminUsers.length === 0 && (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">暂无账号</div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Change Own Password Modal */}
      <Modal
        title="修改当前账号口令"
        open={ownPwdOpen}
        onCancel={() => setOwnPwdOpen(false)}
        onOk={handleChangeOwnPassword}
        confirmLoading={savingOwnPwd}
        okText="确认修改"
        cancelText="取消"
        centered
      >
        <div className="space-y-3 pt-2">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">当前口令</label>
            <Input.Password
              value={ownPwdForm.currentPassword}
              onChange={(e) => setOwnPwdForm({ ...ownPwdForm, currentPassword: e.target.value })}
              placeholder="输入当前口令"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">新口令（至少 6 位）</label>
            <Input.Password
              value={ownPwdForm.newPassword}
              onChange={(e) => setOwnPwdForm({ ...ownPwdForm, newPassword: e.target.value })}
              placeholder="输入新口令"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">确认新口令</label>
            <Input.Password
              value={ownPwdForm.confirmPassword}
              onChange={(e) => setOwnPwdForm({ ...ownPwdForm, confirmPassword: e.target.value })}
              placeholder="再次输入新口令"
            />
          </div>
        </div>
      </Modal>

      {/* Admin: Create Account Modal */}
      <Modal
        title="新建账号"
        open={createUserOpen}
        onCancel={() => setCreateUserOpen(false)}
        onOk={handleCreateUser}
        confirmLoading={creatingUser}
        okText="创建"
        cancelText="取消"
        centered
      >
        <div className="space-y-3 pt-2">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">用户名（1–24 字）</label>
            <Input
              value={createUserForm.name}
              onChange={(e) => setCreateUserForm({ ...createUserForm, name: e.target.value })}
              placeholder="例如：zhangsan"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">初始口令（至少 6 位）</label>
            <Input.Password
              value={createUserForm.password}
              onChange={(e) => setCreateUserForm({ ...createUserForm, password: e.target.value })}
              placeholder="至少 6 位口令"
            />
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-[var(--text-secondary)]">默认显示计算机 408</span>
            <Switch
              size="small"
              checked={createUserForm.show408Track}
              onChange={(checked) => setCreateUserForm({ ...createUserForm, show408Track: checked })}
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-xs text-[var(--text-secondary)]">授予管理员权限</span>
            <Switch
              size="small"
              checked={createUserForm.isAdmin}
              onChange={(checked) => setCreateUserForm({ ...createUserForm, isAdmin: checked })}
            />
          </div>
        </div>
      </Modal>

      {/* Admin: Reset Password Modal */}
      <Modal
        title={resetPwdTarget ? `重设「${resetPwdTarget.name}」的口令` : "重设口令"}
        open={Boolean(resetPwdTarget)}
        onCancel={() => setResetPwdTarget(null)}
        onOk={handleAdminResetPassword}
        confirmLoading={resettingPwd}
        okText="确认重设"
        cancelText="取消"
        centered
      >
        <div className="space-y-2 pt-2">
          <p className="text-xs text-[var(--text-muted)] m-0">
            重设后该账号的现有登录会话将立即失效，需使用新口令重新登录。
          </p>
          <Input.Password
            value={resetPwdValue}
            onChange={(e) => setResetPwdValue(e.target.value)}
            placeholder="输入新口令（至少 6 位）"
          />
        </div>
      </Modal>
    </div>
  );
};

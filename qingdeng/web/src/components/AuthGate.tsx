import React, { useState } from "react";
import { Input, message } from "antd";
import { Lock } from "lucide-react";
import { api } from "../api/client";

interface AuthGateProps {
  onSuccess: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onSuccess }) => {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !password) return;
    setLoading(true);
    try {
      await api.login(name.trim(), password);
      message.success("已登录");
      onSuccess();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "登录失败");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] px-4">
      <form onSubmit={handleSubmit} className="qd-card w-full max-w-[380px] p-8 space-y-6">
        <div className="space-y-2 pb-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg qd-seal flex items-center justify-center text-sm font-bold font-editorial relative">
              青
              <span
                className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full border border-[var(--bg-surface)]"
                style={{ backgroundColor: "var(--seal-red)" }}
              />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-wide m-0 text-[var(--text-primary)] font-editorial">
                青灯题库
              </h1>
              <p className="text-[11px] text-[var(--text-muted)] m-0">
                西电 953 · 数学一 · 英语一 · 政治 精校题库与知识 Wiki
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">账号</label>
            <Input
              size="large"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="用户名"
              autoComplete="username"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">口令</label>
            <Input.Password
              size="large"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              prefix={<Lock className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
              placeholder="请输入访问口令"
              autoComplete="current-password"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={loading || !name.trim() || !password}
          className="qd-btn-primary w-full h-10 text-sm"
        >
          {loading ? "验证中..." : "进入工作台"}
        </button>
      </form>
    </div>
  );
};

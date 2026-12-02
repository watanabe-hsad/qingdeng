import React, { useEffect, useRef, useState } from "react";
import { Tooltip, message } from "antd";
import { Check, Copy } from "lucide-react";
import { copyAsyncText, copyText } from "../utils/copyExport";

export interface CopyButtonProps {
  /** Direct string to copy synchronously. */
  text?: string;
  /** Lazy or async generator for the text to copy. */
  getText?: () => string | Promise<string>;
  /** Visible button label; omit for an icon-only button. */
  label?: string;
  /** Label shown briefly right after copying. */
  copiedLabel?: string;
  /** Toast message on success; pass empty string to stay silent. */
  successMessage?: string;
  tooltip?: string;
  variant?: "ghost" | "subtle" | "icon";
  size?: "xs" | "sm";
  disabled?: boolean;
  className?: string;
  stopPropagation?: boolean;
}

export const CopyButton: React.FC<CopyButtonProps> = ({
  text,
  getText,
  label,
  copiedLabel = "已复制",
  successMessage = "已复制到剪贴板",
  tooltip,
  variant = "ghost",
  size = "xs",
  disabled = false,
  className = "",
  stopPropagation = true,
}) => {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (stopPropagation) e.stopPropagation();
    if (disabled || busy) return;

    setBusy(true);
    try {
      let ok = false;
      if (getText) {
        const maybe = getText();
        if (typeof maybe === "string") {
          ok = await copyText(maybe);
        } else {
          ok = await copyAsyncText(() => maybe);
        }
      } else if (text) {
        ok = await copyText(text);
      }

      if (ok) {
        setCopied(true);
        if (successMessage) message.success(successMessage);
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1600);
      } else {
        message.error("复制失败，请手动选中复制");
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "复制失败");
    } finally {
      setBusy(false);
    }
  };

  let baseCls = "";
  if (variant === "icon") {
    baseCls =
      "p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer inline-flex items-center justify-center transition-colors disabled:opacity-40";
  } else if (variant === "subtle") {
    baseCls =
      size === "sm"
        ? "inline-flex items-center gap-1 h-7 px-2 rounded text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer transition-colors disabled:opacity-40"
        : "inline-flex items-center gap-1 h-6 px-1.5 rounded text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] bg-transparent border-0 cursor-pointer transition-colors disabled:opacity-40";
  } else {
    baseCls =
      size === "sm"
        ? "qd-btn-ghost h-8 px-2.5 text-xs"
        : "qd-btn-ghost h-7 px-2 text-[11px]";
  }

  const iconCls = size === "sm" ? "w-3.5 h-3.5 shrink-0" : "w-3 h-3 shrink-0";

  const btn = (
    <button
      type="button"
      disabled={disabled || busy}
      onClick={handleClick}
      className={`${baseCls} ${className}`}
      aria-label={label || tooltip || "复制"}
    >
      {copied ? (
        <Check className={iconCls} style={{ color: "var(--semantic-ok)" }} />
      ) : (
        <Copy className={iconCls} />
      )}
      {label && <span>{busy ? "复制中..." : copied ? copiedLabel : label}</span>}
    </button>
  );

  if (tooltip) {
    return <Tooltip title={copied ? copiedLabel : tooltip}>{btn}</Tooltip>;
  }
  return btn;
};

import React, { useCallback, useEffect, useState } from "react";
import { Drawer, Input, Modal, Popconfirm, Spin, Tooltip, message } from "antd";
import {
  BookmarkPlus,
  Check,
  Copy,
  Download,
  FolderPlus,
  Play,
  Printer,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { copyText } from "../utils/copyExport";
import type {
  CollectionItemSummary,
  PracticeLaunchConfig,
  PrintJobConfig,
  QuestionCollection,
  TrackId,
} from "../types";

interface CollectionsDrawerProps {
  open: boolean;
  track: TrackId;
  currentFilterIds: string[];
  currentFilterLabel: string;
  onClose: () => void;
  onLaunchPractice: (cfg: PracticeLaunchConfig) => void;
  onOpenPrint: (job: PrintJobConfig) => void;
}

export const CollectionsDrawer: React.FC<CollectionsDrawerProps> = ({
  open,
  track,
  currentFilterIds,
  currentFilterLabel,
  onClose,
  onLaunchPractice,
  onOpenPrint,
}) => {
  const [collections, setCollections] = useState<QuestionCollection[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [items, setItems] = useState<CollectionItemSummary[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);

  // Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importCode, setImportCode] = useState("");
  const [importName, setImportName] = useState("");
  const [importing, setImporting] = useState(false);

  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [addingBatchId, setAddingBatchId] = useState<number | null>(null);

  const loadCollections = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listCollections();
      const list = res.collections || [];
      setCollections(list);
      setSelectedId((prev) => (prev && list.some((c) => c.id === prev) ? prev : list[0]?.id ?? null));
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加载题单失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) loadCollections();
  }, [open, loadCollections]);

  const loadItems = useCallback(async (id: number) => {
    setLoadingItems(true);
    try {
      const res = await api.getCollectionItems(id);
      setItems(res.items || []);
    } catch {
      setItems([]);
    } finally {
      setLoadingItems(false);
    }
  }, []);

  useEffect(() => {
    if (open && selectedId) {
      loadItems(selectedId);
    } else {
      setItems([]);
    }
  }, [open, selectedId, loadItems]);

  const selectedCol = collections.find((c) => c.id === selectedId) || null;
  const trackItems = items.filter((it) => it.track === track);

  const handleCreate = async () => {
    if (!newName.trim()) {
      message.warning("请输入题单名称");
      return;
    }
    setCreating(true);
    try {
      const res = await api.createCollection({ name: newName.trim(), description: newDesc.trim() });
      message.success(`已创建题单「${res.collection.name}」`);
      setCreateOpen(false);
      setNewName("");
      setNewDesc("");
      await loadCollections();
      setSelectedId(res.collection.id);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "创建失败");
    } finally {
      setCreating(false);
    }
  };

  const handleImport = async () => {
    if (!importCode.trim()) {
      message.warning("请输入题单分享码（如 QD-XXXXXX）");
      return;
    }
    setImporting(true);
    try {
      const res = await api.importCollection({
        shareCode: importCode.trim(),
        name: importName.trim() || undefined,
      });
      message.success(`已克隆独立副本「${res.collection.name}」（共 ${res.collection.count} 题）`);
      setImportOpen(false);
      setImportCode("");
      setImportName("");
      await loadCollections();
      setSelectedId(res.collection.id);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "导入失败");
    } finally {
      setImporting(false);
    }
  };

  const handleShare = async (col: QuestionCollection) => {
    try {
      const res = await api.shareCollection(col.id);
      setCollections((prev) =>
        prev.map((c) => (c.id === col.id ? { ...c, shareCode: res.shareCode } : c))
      );
      const ok = await copyText(res.shareCode);
      if (ok) {
        setCopiedCode(res.shareCode);
        window.setTimeout(() => setCopiedCode(null), 1800);
        message.success(`分享码 ${res.shareCode} 已复制（他人导入后为独立可编辑副本）`);
      } else {
        message.info(`分享码：${res.shareCode}`);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "生成分享码失败");
    }
  };

  const handleSaveFilteredInto = async (colId: number) => {
    if (currentFilterIds.length === 0) {
      message.info("当前筛选条件下没有可加入的题目");
      return;
    }
    setAddingBatchId(colId);
    try {
      const res = await api.addBatchToCollection({
        collectionId: colId,
        track,
        questionIds: currentFilterIds.slice(0, 100),
      });
      message.success(`已向题单加入 ${res.added} 道新题（最多批量写入前 100 题）`);
      await loadCollections();
      if (selectedId === colId) await loadItems(colId);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "加入题单失败");
    } finally {
      setAddingBatchId(null);
    }
  };

  const handleDeleteCollection = async (col: QuestionCollection) => {
    try {
      await api.deleteCollection(col.id);
      message.success(`已删除题单「${col.name}」`);
      await loadCollections();
    } catch (err) {
      message.error(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleRemoveItem = async (it: CollectionItemSummary) => {
    if (!selectedCol) return;
    try {
      await api.toggleBookmark(it.track, it.questionId, selectedCol.name, selectedCol.id);
      setItems((prev) => prev.filter((x) => !(x.track === it.track && x.questionId === it.questionId)));
      setCollections((prev) =>
        prev.map((c) => (c.id === selectedCol.id ? { ...c, count: Math.max(0, c.count - 1) } : c))
      );
    } catch {
      message.error("移出失败");
    }
  };

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        placement="right"
        width={Math.min(640, typeof window !== "undefined" ? window.innerWidth - 20 : 620)}
        closable={false}
        styles={{ body: { padding: 0, background: "var(--bg-canvas)" } }}
      >
        <div className="flex flex-col h-full">
          {/* Header */}
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2 shrink-0">
            <div>
              <div className="text-sm font-semibold font-editorial text-[var(--text-primary)]">
                自定义题单与口令分享
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                生成分享码供同服导入独立副本，源题单改动互不影响，支持一键刷题与 A4 印刷
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-transparent border-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Action Bar */}
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setCreateOpen(true)} className="qd-btn-primary h-8 px-3 text-xs">
                <FolderPlus className="w-3.5 h-3.5" /> 新建题单
              </button>
              <button type="button" onClick={() => setImportOpen(true)} className="qd-btn-ghost h-8 px-3 text-xs">
                <Download className="w-3.5 h-3.5" /> 口令导入副本
              </button>
            </div>
            {currentFilterIds.length > 0 && selectedCol && (
              <Tooltip title={`把当前筛选「${currentFilterLabel}」中的前 ${Math.min(100, currentFilterIds.length)} 题加入「${selectedCol.name}」`}>
                <button
                  type="button"
                  disabled={addingBatchId === selectedCol.id}
                  onClick={() => handleSaveFilteredInto(selectedCol.id)}
                  className="h-8 px-2.5 rounded-lg text-xs font-medium border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer inline-flex items-center gap-1 disabled:opacity-40"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  收入当前筛选 ({Math.min(100, currentFilterIds.length)})
                </button>
              </Tooltip>
            )}
          </div>

          {/* Body */}
          {loading ? (
            <div className="flex-1 flex items-center justify-center">
              <Spin />
            </div>
          ) : (
            <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-12 overflow-hidden">
              {/* Left Collection List */}
              <div className="sm:col-span-5 border-b sm:border-b-0 sm:border-r border-[var(--border-subtle)] overflow-y-auto p-3 space-y-1.5 bg-[var(--bg-chrome)]/60">
                {collections.map((c) => {
                  const active = c.id === selectedId;
                  return (
                    <div
                      key={c.id}
                      onClick={() => setSelectedId(c.id)}
                      className={`p-2.5 rounded-lg border cursor-pointer transition-all space-y-1 ${
                        active
                          ? "bg-[var(--bg-surface)] border-[var(--accent-border)] shadow-2xs"
                          : "bg-transparent border-transparent hover:bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)] truncate">{c.name}</span>
                        <span className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0">
                          {c.count} 题
                        </span>
                      </div>
                      {c.description && (
                        <div className="text-[11px] text-[var(--text-muted)] line-clamp-1">{c.description}</div>
                      )}
                      {c.shareCode && (
                        <div className="font-mono-num text-[10px] text-[var(--accent)]">
                          分享码：{c.shareCode}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Right Selected Collection Details */}
              <div className="sm:col-span-7 flex flex-col min-h-0 overflow-hidden">
                {selectedCol ? (
                  <>
                    <div className="p-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-2.5 shrink-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            {selectedCol.name}
                          </div>
                          {selectedCol.description && (
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{selectedCol.description}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleShare(selectedCol)}
                            className="qd-btn-ghost h-7 px-2 text-[11px]"
                            title="生成或复制分享码"
                          >
                            {copiedCode && copiedCode === selectedCol.shareCode ? (
                              <Check className="w-3 h-3" style={{ color: "var(--semantic-ok)" }} />
                            ) : selectedCol.shareCode ? (
                              <Copy className="w-3 h-3" />
                            ) : (
                              <Share2 className="w-3 h-3" />
                            )}
                            <span>{selectedCol.shareCode || "分享码"}</span>
                          </button>
                          {selectedCol.name !== "重点收藏" && selectedCol.name !== "高频易错" && (
                            <Popconfirm
                              title={`删除题单「${selectedCol.name}」？`}
                              description="仅删除此题单，不影响做题记录或他人已导入的副本"
                              okText="删除"
                              cancelText="取消"
                              onConfirm={() => handleDeleteCollection(selectedCol)}
                            >
                              <button
                                type="button"
                                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--semantic-err)] bg-transparent border-0 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </Popconfirm>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={trackItems.length === 0}
                          onClick={() => {
                            onClose();
                            onLaunchPractice({
                              mode: "series",
                              track,
                              questionIds: trackItems.map((x) => x.questionId),
                              title: `题单 · ${selectedCol.name}（${trackItems.length} 题）`,
                            });
                          }}
                          className="qd-btn-primary h-7 px-2.5 text-[11px]"
                        >
                          <Play className="w-3 h-3" /> 刷当前科目 ({trackItems.length})
                        </button>
                        <button
                          type="button"
                          disabled={trackItems.length === 0}
                          onClick={() => {
                            onClose();
                            onOpenPrint({
                              kind: "worksheet",
                              title: `题单 · ${selectedCol.name}`,
                              subtitle: `共 ${trackItems.length} 题`,
                              track,
                              questionIds: trackItems.map((x) => x.questionId).slice(0, 80),
                            });
                          }}
                          className="qd-btn-ghost h-7 px-2.5 text-[11px]"
                        >
                          <Printer className="w-3 h-3" /> 导出 A4 卷
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-3 space-y-2">
                      {loadingItems ? (
                        <div className="py-10 flex justify-center">
                          <Spin size="small" />
                        </div>
                      ) : items.length === 0 ? (
                        <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                          题单暂无题目，可在刷题页点收藏或点上方「收入当前筛选」
                        </div>
                      ) : (
                        items.map((it) => (
                          <div
                            key={`${it.track}:${it.questionId}`}
                            className="qd-card p-2.5 flex items-start justify-between gap-2"
                          >
                            <div
                              className="min-w-0 flex-1 cursor-pointer"
                              onClick={() => {
                                onClose();
                                onLaunchPractice({
                                  mode: "series",
                                  track: it.track,
                                  questionIds: [it.questionId],
                                  title: `${selectedCol.name} · ${it.kpName || it.questionId}`,
                                });
                              }}
                            >
                              <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                                <span className="px-1.5 py-0.2 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                                  {it.track}
                                </span>
                                <span className="truncate">{it.kpName || it.typeLabel}</span>
                                {it.year && <span className="font-mono-num">{it.year}</span>}
                              </div>
                              <div className="text-xs text-[var(--text-primary)] line-clamp-2 mt-1">
                                {it.stemPreview}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(it)}
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--semantic-err)] bg-transparent border-0 cursor-pointer shrink-0"
                              title="移出题单"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
                    请选择或新建题单
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </Drawer>

      <Modal
        title="新建自定义题单"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreate}
        confirmLoading={creating}
        okText="创建"
        cancelText="取消"
        centered
      >
        <div className="space-y-3 pt-2">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">题单名称</label>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="例如：中值定理必刷 20 题 / 953 密码学大题精选"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">简介（选填）</label>
            <Input.TextArea
              rows={2}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="备注选题思路或目标阶段"
            />
          </div>
        </div>
      </Modal>

      <Modal
        title="凭口令导入独立题单副本"
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onOk={handleImport}
        confirmLoading={importing}
        okText="克隆为我的独立副本"
        cancelText="取消"
        centered
      >
        <div className="space-y-3 pt-2">
          <p className="text-xs text-[var(--text-muted)] m-0">
            导入后会为你创建一份独立的可编辑副本，原题单后续修改或删除都不会影响你的副本。
          </p>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">分享口令</label>
            <Input
              value={importCode}
              onChange={(e) => setImportCode(e.target.value.toUpperCase())}
              placeholder="例如：QD-7F3K9A"
              className="font-mono-num"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">本地副本名称（选填）</label>
            <Input
              value={importName}
              onChange={(e) => setImportName(e.target.value)}
              placeholder="留空则默认使用「原题单名（副本）」"
            />
          </div>
        </div>
      </Modal>
    </>
  );
};

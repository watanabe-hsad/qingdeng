import React from "react";
import { Drawer, Input, Modal, Select } from "antd";
import type { HandbookBook, PracticeLaunchConfig } from "../../types";
import type { SubmissionRecord } from "./types";

export interface PracticeModalsProps {
  launch: PracticeLaunchConfig;
  queue: string[];
  index: number;
  answers: Record<string, string>;
  submissions: Record<string, SubmissionRecord>;
  flaggedIds: Set<string>;
  sheetOpen: boolean;
  onCloseSheet: () => void;
  onJumpToIndex: (idx: number) => void;

  pinModalOpen: boolean;
  onClosePinModal: () => void;
  onConfirmPin: () => void;
  pinning: boolean;
  handbookBooks: HandbookBook[];
  pinBookId: string;
  pinChapterId: string;
  pinItemTitle: string;
  pinNote: string;
  onChangePinBook: (bookId: string) => void;
  onChangePinChapter: (chapterId: string) => void;
  onChangePinItem: (title: string) => void;
  onChangePinNote: (note: string) => void;

}

export const PracticeModals: React.FC<PracticeModalsProps> = ({
  launch,
  queue,
  index,
  answers,
  submissions,
  flaggedIds,
  sheetOpen,
  onCloseSheet,
  onJumpToIndex,
  pinModalOpen,
  onClosePinModal,
  onConfirmPin,
  pinning,
  handbookBooks,
  pinBookId,
  pinChapterId,
  pinItemTitle,
  pinNote,
  onChangePinBook,
  onChangePinChapter,
  onChangePinItem,
  onChangePinNote,
}) => {
  const selectedPinBook = handbookBooks.find((b) => b.id === pinBookId);
  const selectedPinChapter = selectedPinBook?.chapters.find((c) => c.id === pinChapterId);

  return (
    <>
      {/* Answer Sheet Drawer */}
      <Drawer
        title={<span className="text-sm font-semibold">题号导航（{queue.length} 题）</span>}
        open={sheetOpen}
        onClose={onCloseSheet}
        width={360}
      >
        <div className="grid grid-cols-6 gap-2">
          {queue.map((qid, idx) => {
            const sub = submissions[qid];
            const ans = answers[qid];
            const flagged = flaggedIds.has(qid);
            const isCur = idx === index;
            let cls = "border-[var(--border-subtle)] text-[var(--text-secondary)] bg-[var(--bg-surface)]";
            if (sub?.revealed) {
              if (sub.isCorrect === true) {
                cls = "border-transparent bg-[var(--semantic-ok-bg)] text-[var(--semantic-ok)] font-semibold";
              } else if (sub.isCorrect === false) {
                cls = "border-transparent bg-[var(--semantic-err-bg)] text-[var(--semantic-err)] font-semibold";
              } else {
                cls = "border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)]";
              }
            } else if (ans) {
              cls = "border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] font-medium";
            }
            if (flagged) cls += " ring-1 ring-[var(--accent)]";
            return (
              <button
                key={qid}
                type="button"
                onClick={() => onJumpToIndex(idx)}
                className={`h-9 rounded-md font-mono-num text-xs border cursor-pointer transition-colors ${cls} ${
                  isCur ? "ring-2 ring-[var(--accent)] ring-offset-1" : ""
                }`}
              >
                {idx + 1}
              </button>
            );
          })}
        </div>
      </Drawer>

      {/* Pin-to-Handbook Modal */}
      <Modal
        title="钉到背记手册"
        open={pinModalOpen}
        onCancel={onClosePinModal}
        onOk={onConfirmPin}
        confirmLoading={pinning}
        okText="确认关联"
        cancelText="取消"
        centered
      >
        <div className="space-y-3 pt-2">
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">手册科目</label>
            <Select
              className="w-full"
              value={pinBookId || undefined}
              onChange={onChangePinBook}
              options={handbookBooks.map((b) => ({ label: b.name, value: b.id }))}
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">章节</label>
            <Select
              className="w-full"
              value={pinChapterId || undefined}
              onChange={onChangePinChapter}
              options={(selectedPinBook?.chapters || []).map((c) => ({ label: c.t, value: c.id }))}
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">关联条目</label>
            <Select
              className="w-full"
              showSearch
              value={pinItemTitle || undefined}
              onChange={onChangePinItem}
              options={(selectedPinChapter?.items || []).map((it) => ({ label: it.t, value: it.t }))}
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1">错因 / 警示备注</label>
            <Input
              value={pinNote}
              onChange={(e) => onChangePinNote(e.target.value)}
              placeholder="例如：容易忘记判断边界条件 n=0"
            />
          </div>
        </div>
      </Modal>
    </>
  );
};

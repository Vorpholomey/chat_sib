import { memo } from "react";
import type { ChatLine } from "../types/chat";
import { MessageLineRow, type MessageLineRowProps } from "./MessageLineRow";

type Props = {
  /** The human-readable date label (e.g. "Сегодня", "Вчера", "Понедельник", "27.12.2026"). */
  dateLabel: string;
  /** Messages in this group, in chronological order. */
  messages: ChatLine[];
  /** Props forwarded to each MessageLineRow. */
  lineRowProps: Omit<MessageLineRowProps, "line">;
  /** Ref callback for the sentinel element used to detect group visibility. */
  sentinelRef?: (el: HTMLElement | null) => void;
};

/**
 * Renders a date header followed by the group's messages.
 * The date header is non-sticky (handled globally by MessageThread).
 * Includes a sentinel element for IntersectionObserver tracking.
 */
function MessageDateGroupInner({ dateLabel, messages, lineRowProps, sentinelRef }: Props) {
  return (
    <>
      <li
        ref={sentinelRef}
        className="mb-2 list-none py-1"
        data-date-label={dateLabel}
        aria-label={`Date: ${dateLabel}`}
      >
        <div className="flex items-center gap-2">
          <span className="h-px flex-1 bg-slate-700/50" />
          <span className="sticky-date-text text-xs font-medium text-slate-400" dir="auto">
            {dateLabel}
          </span>
          <span className="h-px flex-1 bg-slate-700/50" />
        </div>
      </li>
      {messages.map((line) => (
        <MessageLineRow key={`${line.id}-${line.at}`} line={line} {...lineRowProps} />
      ))}
    </>
  );
}

export const MessageDateGroup = memo(MessageDateGroupInner);
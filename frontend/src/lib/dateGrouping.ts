import type { ChatLine } from "../types/chat";

/** A group of messages belonging to the same calendar day. */
export type DateGroup = {
  /** Human-readable label: "Сегодня", "Вчера", "Понедельник", or "27.12.2026". */
  dateLabel: string;
  /** Messages in this group, preserving original order (oldest first). */
  messages: ChatLine[];
};

const WEEKDAY_NAMES_RU = [
  "Воскресенье",
  "Понедельник",
  "Вторник",
  "Среда",
  "Четверг",
  "Пятница",
  "Суббота",
] as const;

/** Returns the start of the local calendar day (00:00:00) for a given date. */
function startOfDay(d: Date): Date {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/** Returns the number of whole calendar days between two dates (based on local start-of-day). */
function daysBetween(from: Date, to: Date): number {
  const a = startOfDay(from).getTime();
  const b = startOfDay(to).getTime();
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((b - a) / msPerDay);
}

/** Returns the day of week for a date (0=Sun ... 6=Sat). */
function dayOfWeek(d: Date): number {
  return d.getDay();
}

/** Formats a date as DD.MM.YYYY with leading zeros. */
function formatDateDots(d: Date): string {
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}.${month}.${year}`;
}

/** Returns a human-readable date label relative to "today". */
export function getDateLabel(date: Date): string {
  const now = new Date();
  const diff = daysBetween(date, now);

  if (diff === 0) return "Сегодня";
  if (diff === 1) return "Вчера";
  if (diff >= 2 && diff <= 6) {
    const dow = dayOfWeek(date);
    return WEEKDAY_NAMES_RU[dow];
  }
  return formatDateDots(date);
}

/** Groups an array of ChatLine by calendar day (local time), preserving order within groups.
 *  Messages are assumed to be sorted oldest-first. The result groups are in chronological order.
 */
export function groupMessagesByDate(lines: ChatLine[]): DateGroup[] {
  if (lines.length === 0) return [];

  const groups: DateGroup[] = [];
  let currentGroup: DateGroup | null = null;
  let currentDayKey: string | null = null;

  for (const line of lines) {
    const date = new Date(line.at);
    const dayKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

    if (dayKey !== currentDayKey) {
      currentGroup = {
        dateLabel: getDateLabel(date),
        messages: [],
      };
      groups.push(currentGroup);
      currentDayKey = dayKey;
    }

    currentGroup!.messages.push(line);
  }

  return groups;
}
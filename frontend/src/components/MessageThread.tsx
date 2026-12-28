import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Ban, ChevronDown, Loader2, Pencil, Pin, Reply, SmilePlus, Trash2 } from "lucide-react";
import { getReactions } from "../lib/api";
import {
  FLOATING_MENU_GAP,
  positionMenuNearPointInBounds,
  positionPanelBesideAnchorInBounds,
} from "../lib/floatingMenuPosition";
import { groupMessagesByDate } from "../lib/dateGrouping";
import type { ChatLine, ChatMode } from "../types/chat";
import type { MessageReactionDetail, ReactionKind } from "../types/reactions";
import { hasAnyReactions } from "../types/reactions";
import type { UserRole } from "../types/user";
import { MessageDateGroup } from "./MessageDateGroup";

type ReadControl = { loaded: boolean; anchorMessageId: string | number | null };

type Props = {
  lines: ChatLine[];
  emptyHint: string;
  mode: ChatMode;
  currentUserId?: number;
  /** When true, own global edit/delete are disabled (public room ban) */
  globalRoomBanned?: boolean;
  isModerator?: boolean;
  isAdmin?: boolean;
  /** Global message ids that are pinned (for pin marker / hide Pin in menu). */
  pinnedMessageIds?: (string | number)[];
  /** When set, scroll to this message (smooth, center), then highlight briefly. */
  scrollToMessageId?: string | number | null;
  onScrollToMessageDone?: () => void;
  /** In-chat search: scroll to this message instantly (center). */
  searchScrollToMessageId?: string | number | null;
  /** In-chat search: highlighted message id (yellow ring). */
  searchActiveMessageId?: string | number | null;
  /** In-chat search: substring for inline highlights on matching lines. */
  searchHighlightQuery?: string | null;
  /** Incremented (e.g. after login) to scroll to the newest message once lines are available. */
  scrollToBottomNonce?: number;
  /**
   * When set, defers the default “first paint scroll to bottom” until `loaded`, then scrolls
   * to `anchorMessageId` (center) or bottom when `anchorMessageId` is null (treb block 2).
   */
  readControl?: ReadControl;
  readTrackEnabled?: boolean;
  onReadVisibleMessage?: (messageId: number) => void;
  /** List index: render “New messages” divider immediately before this row (treb block 4). */
  unreadDividerBeforeIndex?: number | null;
  jumpToLatestUnreadCount?: number;
  /** When true, append “+” to the unread badge (more unreads exist above the loaded window). */
  jumpToLatestUnreadAtLeast?: boolean;
  /** After smooth scroll-to-latest while unread > 0: mark-all-read (treb block 5). */
  onJumpToNewestMarkRead?: () => void;
  /** User scrolled away from the bottom (enables read POST for “new user” guard). */
  onThreadLeftBottom?: () => void;
  hasMoreOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => Promise<void>;
  /** Jump to a message in the thread (e.g. pinned marker click). */
  onJumpToMessage?: (messageId: string | number) => void;
  onReply?: (line: ChatLine) => void;
  onEditOwn?: (line: ChatLine) => void;
  onDeleteOwn?: (line: ChatLine) => void;
  onModDelete?: (line: ChatLine) => void;
  onPin?: (line: ChatLine) => void;
  onBanFromMessage?: (userId: number, username: string) => void;
  onReactionToggle?: (messageId: string | number, kind: ReactionKind) => void;
  /** Global chat only: open private chat with the user whose name was clicked */
  onOpenPrivateChat?: (userId: number, username: string) => void;
  onOpenMedia?: (line: ChatLine) => void;
};

/** Matches prior `min-w-[10rem]` so positioning clamps correctly. */
const MESSAGE_MENU_MIN_W = 160;
const ESTIMATED_MENU_H = 180;
const REACTIONS_SUBMENU_MIN_W = 224;
/** When within this many px of the top, fetch older messages. */
const SCROLL_LOAD_OLDER_PX = 120;

const REACTION_META: Record<ReactionKind, { emoji: string; label: string }> = {
  thumbs_up: { emoji: "\u{1F44D}", label: "Thumbs up" },
  thumbs_down: { emoji: "\u{1F44E}", label: "Thumbs down" },
  heart: { emoji: "\u{2764}\u{FE0F}", label: "Red heart" },
  fire: { emoji: "\u{1F525}", label: "Fire" },
  joy: { emoji: "\u{1F602}", label: "Laughing to tears" },
};

const REACTION_ORDER = Object.keys(REACTION_META) as ReactionKind[];

function groupReactionsByKind(
  reactions: MessageReactionDetail[]
): Array<{ kind: ReactionKind; usernames: string[] }> {
  const grouped = new Map<ReactionKind, string[]>();
  for (const reaction of reactions) {
    const kind = reaction.emoji as ReactionKind;
    if (!REACTION_META[kind]) continue;
    const usernames = grouped.get(kind) ?? [];
    usernames.push(reaction.username);
    grouped.set(kind, usernames);
  }
  return REACTION_ORDER.filter((kind) => grouped.has(kind)).map((kind) => ({
    kind,
    usernames: grouped.get(kind) ?? [],
  }));
}

function roleRank(r: UserRole | undefined): number {
  if (r === "admin") return 3;
  if (r === "moderator") return 2;
  return 1;
}

export function MessageThread({
  lines,
  emptyHint,
  mode,
  currentUserId,
  globalRoomBanned = false,
  isModerator = false,
  isAdmin = false,
  pinnedMessageIds,
  scrollToMessageId = null,
  onScrollToMessageDone,
  searchScrollToMessageId = null,
  searchActiveMessageId = null,
  searchHighlightQuery = null,
  scrollToBottomNonce = 0,
  readControl,
  readTrackEnabled = false,
  onReadVisibleMessage,
  unreadDividerBeforeIndex = null,
  jumpToLatestUnreadCount = 0,
  jumpToLatestUnreadAtLeast = false,
  onJumpToNewestMarkRead,
  onThreadLeftBottom,
  hasMoreOlder = false,
  loadingOlder = false,
  onLoadOlder,
  onJumpToMessage,
  onReply,
  onEditOwn,
  onDeleteOwn,
  onModDelete,
  onPin,
  onBanFromMessage,
  onReactionToggle,
  onOpenPrivateChat,
  onOpenMedia,
}: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  /** When true, new incoming messages should keep the view pinned to the bottom. */
  const atBottomRef = useRef(true);
  const prevLastLineIdRef = useRef<string | number | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [highlightMessageId, setHighlightMessageId] = useState<string | number | null>(
    null
  );
  const menuAnchorRef = useRef<DOMRect | null>(null);
  const [menuId, setMenuId] = useState<string | number | null>(null);
  const [menuFixed, setMenuFixed] = useState<{ top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const [reactionsMenuOpen, setReactionsMenuOpen] = useState(false);
  const [reactions, setReactions] = useState<MessageReactionDetail[]>([]);
  const [reactionsLoading, setReactionsLoading] = useState(false);
  const [reactionsError, setReactionsError] = useState<string | null>(null);
  const [reactionsFixed, setReactionsFixed] = useState<{ top: number; left: number } | null>(null);
  const reactionsMenuRef = useRef<HTMLDivElement | null>(null);
  /** Measures the distance from the panel top edge to the first content row. */
  const reactionsContentTopRef = useRef<HTMLDivElement | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const lastHandledBottomNonceRef = useRef(0);
  const scrollRestoreSnapRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(
    null
  );
  const loadOlderInFlightRef = useRef(false);
  const prevAtBottomRef = useRef(true);
  const initialReadScrollAppliedRef = useRef(false);

  // --- Date header tracking ---
  const [activeDateLabel, setActiveDateLabel] = useState<string | null>(null);
  const [showDateHeader, setShowDateHeader] = useState(false);
  const sentinelRefsMap = useRef<Map<number, HTMLElement>>(new Map());
  const userScrolledRef = useRef(false);

  const updateScrollPinnedState = useCallback(() => {
    const el = threadRef.current;
    if (!el) return;
    const thresholdPx = 80;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom <= thresholdPx;
    if (
      (!readControl || readControl.loaded) &&
      prevAtBottomRef.current &&
      !atBottom
    ) {
      onThreadLeftBottom?.();
    }
    prevAtBottomRef.current = atBottom;
    atBottomRef.current = atBottom;
    const showBtn =
      lines.length > 0 && (!atBottom || jumpToLatestUnreadCount > 0);
    setShowScrollToBottom(showBtn);
  }, [lines.length, jumpToLatestUnreadCount, onThreadLeftBottom, readControl]);

  // --- Date header: track scroll to determine active date group ---
  const handleThreadScrollForDateHeader = useCallback(() => {
    const el = threadRef.current;
    if (!el) return;

    const scrollTop = el.scrollTop;
    const scrollHeight = el.scrollHeight;
    const clientHeight = el.clientHeight;
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight;

    // If at bottom, hide date header (user is not scrolling through history)
    if (distanceFromBottom <= 80) {
      setShowDateHeader(false);
      userScrolledRef.current = false;
      return;
    }

    // Show date header when user scrolls up
    userScrolledRef.current = true;

    // Find which date sentinel is closest to the top of the viewport
    const sentinels = Array.from(sentinelRefsMap.current.entries())
      .map(([idx, el]) => ({ idx, el, rect: el.getBoundingClientRect() }))
      .sort((a, b) => a.rect.top - b.rect.top);

    if (sentinels.length === 0) return;

    // Find the last sentinel that's above or at the top of the visible area
    let activeLabel: string | null = null;
    for (const s of sentinels) {
      const containerRect = el.getBoundingClientRect();
      const relativeTop = s.rect.top - containerRect.top;
      // If sentinel is above the container top (scrolled past), it's the active one
      if (relativeTop <= 10) {
        activeLabel = s.el.dataset.dateLabel ?? null;
      }
    }

    // If no sentinel is above, use the first visible one
    if (activeLabel === null && sentinels.length > 0) {
      activeLabel = sentinels[0].el.dataset.dateLabel ?? null;
    }

    setActiveDateLabel(activeLabel);
    setShowDateHeader(activeLabel !== null);
  }, []);

  const pinnedSet = useMemo(() => {
    if (!pinnedMessageIds?.length) return new Set<string>();
    return new Set(pinnedMessageIds.map((p) => String(p)));
  }, [pinnedMessageIds]);

  const openLine = menuId != null ? lines.find((l) => l.id === menuId) : undefined;

  /** True when the message whose context menu is open belongs to the current user. */
  const isMenuLineOwn =
    openLine?.isOwn === true ||
    (currentUserId != null &&
      openLine?.senderId != null &&
      openLine.senderId === currentUserId);

  useLayoutEffect(() => {
    if (menuId === null || !menuFixed) return;
    const menu = menuRef.current;
    const bounds = threadRef.current?.getBoundingClientRect();
    const anchor = menuAnchorRef.current;
    if (!menu || !bounds || !anchor) return;
    const { left, top } = positionMenuNearPointInBounds(
      anchor.x,
      anchor.y,
      menu.offsetWidth,
      menu.offsetHeight,
      bounds
    );
    setMenuFixed((prev) => {
      if (!prev || (prev.left === left && prev.top === top)) return prev;
      return { left, top };
    });
  }, [menuId, openLine?.id]);

  useLayoutEffect(() => {
    if (!reactionsMenuOpen || !menuFixed) return;
    const panel = reactionsMenuRef.current;
    const bounds = threadRef.current?.getBoundingClientRect();
    const menu = menuRef.current;
    if (!panel || !bounds || !menu) return;

    const menuRect = menu.getBoundingClientRect();
    // Vertical anchor: the «Реакции» item itself, so the FIRST content row of the panel
    // (the reactions list) sits at the same height as the menu item. contentTopOffset
    // accounts for the panel padding above the first content row.
    const triggerEl = menu.querySelector<HTMLElement>(
      "[data-message-actions-reactions-trigger]"
    );
    const triggerRect = triggerEl?.getBoundingClientRect();
    const contentEl = reactionsContentTopRef.current;
    const contentTopOffset =
      contentEl && panel.getBoundingClientRect().height > 0
        ? Math.max(0, contentEl.getBoundingClientRect().top - panel.getBoundingClientRect().top)
        : 0;
    // Own messages (rendered near the right edge of the chat): open the panel to the
    // LEFT of the context menu so it never covers the menu. The helper also flips to
    // the opposite side when the panel does not fit, so overlap is avoided either way.
    const preferredSide = isMenuLineOwn ? "left" : "right";
    const { left, top } = positionPanelBesideAnchorInBounds(
      menuRect,
      panel.offsetWidth,
      panel.offsetHeight,
      bounds,
      preferredSide,
      FLOATING_MENU_GAP,
      triggerRect ?? menuRect,
      contentTopOffset
    );
    setReactionsFixed((prev) => {
      if (prev && prev.left === left && prev.top === top) return prev;
      return { left, top };
    });
  }, [reactionsMenuOpen, menuFixed, reactions, reactionsLoading, reactionsError, isMenuLineOwn]);

  useLayoutEffect(() => {
    if (!readControl) return;
    if (!readControl.loaded) {
      initialReadScrollAppliedRef.current = false;
    }
  }, [readControl]);

  /** Initial scroll from server read anchor (treb block 2). */
  useLayoutEffect(() => {
    if (!readControl?.loaded) return;
    if (lines.length === 0) return;
    if (initialReadScrollAppliedRef.current) return;
    initialReadScrollAppliedRef.current = true;

    const anchor = readControl.anchorMessageId;
    const lastId = lines[lines.length - 1]!.id;
    if (anchor == null) {
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
      prevLastLineIdRef.current = lastId;
      atBottomRef.current = true;
      prevAtBottomRef.current = true;
      setShowScrollToBottom(false);
      updateScrollPinnedState();
      return;
    }
    const el = threadRef.current?.querySelector<HTMLElement>(
      `[data-chat-message-id="${String(anchor)}"]`
    );
    if (el) {
      el.scrollIntoView({ behavior: "auto", block: "center" });
      prevLastLineIdRef.current = lastId;
      atBottomRef.current = false;
      prevAtBottomRef.current = false;
    } else {
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
      prevLastLineIdRef.current = lastId;
      atBottomRef.current = true;
      prevAtBottomRef.current = true;
      setShowScrollToBottom(false);
    }
    updateScrollPinnedState();
  }, [readControl, lines, updateScrollPinnedState]);

  /** New lines increase scrollHeight before scrollTop moves; measuring "at bottom" before scrolling falsely clears stickiness. Read stickiness first, scroll, then measure. */
  useLayoutEffect(() => {
    if (lines.length === 0) {
      prevLastLineIdRef.current = null;
      atBottomRef.current = true;
      prevAtBottomRef.current = true;
      setShowScrollToBottom(false);
      return;
    }
    const lastId = lines[lines.length - 1]!.id;
    if (prevLastLineIdRef.current === null) {
      prevLastLineIdRef.current = lastId;
      const deferBottom = readControl && !readControl.loaded;
      if (!deferBottom) {
        bottomRef.current?.scrollIntoView({ behavior: "auto" });
        atBottomRef.current = true;
        prevAtBottomRef.current = true;
        setShowScrollToBottom(false);
      } else {
        atBottomRef.current = false;
        prevAtBottomRef.current = false;
        setShowScrollToBottom(lines.length > 0);
      }
      updateScrollPinnedState();
      return;
    }
    if (prevLastLineIdRef.current !== lastId) {
      const shouldStickToBottom = atBottomRef.current;
      prevLastLineIdRef.current = lastId;
      if (shouldStickToBottom) {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
        atBottomRef.current = true;
        setShowScrollToBottom(false);
      }
    }
    updateScrollPinnedState();
  }, [lines, updateScrollPinnedState, readControl]);

  useLayoutEffect(() => {
    const snap = scrollRestoreSnapRef.current;
    if (!snap || !threadRef.current) return;
    scrollRestoreSnapRef.current = null;
    const el = threadRef.current;
    const dh = el.scrollHeight - snap.scrollHeight;
    if (dh > 0) {
      el.scrollTop = snap.scrollTop + dh;
    }
  }, [lines]);

  /** After login/register, ensure we end at the newest message once history has loaded (WS may stream many frames). */
  useLayoutEffect(() => {
    if (!scrollToBottomNonce) return;
    if (lines.length === 0) return;
    if (lastHandledBottomNonceRef.current === scrollToBottomNonce) return;
    lastHandledBottomNonceRef.current = scrollToBottomNonce;
    bottomRef.current?.scrollIntoView({ behavior: "auto" });
    atBottomRef.current = true;
    setShowScrollToBottom(false);
    prevLastLineIdRef.current = lines[lines.length - 1]!.id;
    updateScrollPinnedState();
  }, [scrollToBottomNonce, lines, updateScrollPinnedState]);

  const scrollThreadToBottom = useCallback(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    atBottomRef.current = true;
    prevAtBottomRef.current = true;
    setShowScrollToBottom(false);
  }, []);

  const handleJumpToLatestClick = useCallback(() => {
    scrollThreadToBottom();
    if (jumpToLatestUnreadCount > 0) {
      onJumpToNewestMarkRead?.();
    }
  }, [scrollThreadToBottom, jumpToLatestUnreadCount, onJumpToNewestMarkRead]);

  const handleThreadScroll = useCallback(() => {
    updateScrollPinnedState();
    handleThreadScrollForDateHeader();
    const el = threadRef.current;
    if (!el || !onLoadOlder || !hasMoreOlder || loadingOlder) return;
    if (el.scrollTop > SCROLL_LOAD_OLDER_PX) return;
    if (loadOlderInFlightRef.current) return;
    loadOlderInFlightRef.current = true;
    scrollRestoreSnapRef.current = {
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
    };
    void (async () => {
      try {
        await onLoadOlder();
      } finally {
        loadOlderInFlightRef.current = false;
      }
    })();
  }, [updateScrollPinnedState, onLoadOlder, hasMoreOlder, loadingOlder]);

  useLayoutEffect(() => {
    if (scrollToMessageId == null) return;
    const el = threadRef.current?.querySelector<HTMLElement>(
      `[data-chat-message-id="${String(scrollToMessageId)}"]`
    );
    if (!el) return;

    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightMessageId(scrollToMessageId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightMessageId(null);
      highlightTimerRef.current = null;
    }, 2000);
    onScrollToMessageDone?.();
  }, [scrollToMessageId, lines, onScrollToMessageDone]);

  useLayoutEffect(() => {
    if (searchScrollToMessageId == null) return;
    const el = threadRef.current?.querySelector<HTMLElement>(
      `[data-chat-message-id="${String(searchScrollToMessageId)}"]`
    );
    if (!el) return;
    el.scrollIntoView({ behavior: "auto", block: "center" });
  }, [searchScrollToMessageId, lines]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (menuId === null) return;
    const onDocDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && !el.closest("[data-message-actions-menu]")) {
        setMenuId(null);
        setMenuFixed(null);
        setReactionsMenuOpen(false);
        setReactionsFixed(null);
        menuAnchorRef.current = null;
      }
    };
    const closeOnScroll = () => {
      setMenuId(null);
      setMenuFixed(null);
      setReactionsMenuOpen(false);
      setReactionsFixed(null);
      menuAnchorRef.current = null;
    };
    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", closeOnScroll);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", closeOnScroll);
    };
  }, [menuId]);

  const canMod = isModerator || isAdmin;
  const isGlobal = mode === "global";

  const openContextMenu = useCallback(
    (line: ChatLine, e: ReactMouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const bounds = threadRef.current?.getBoundingClientRect();
      if (!bounds) return;
      if (menuId === line.id) {
        setMenuId(null);
        setMenuFixed(null);
        setReactionsMenuOpen(false);
        setReactionsFixed(null);
        menuAnchorRef.current = null;
        return;
      }
      menuAnchorRef.current = new DOMRect(e.clientX, e.clientY, 0, 0);
      const { left, top } = positionMenuNearPointInBounds(
        e.clientX,
        e.clientY,
        MESSAGE_MENU_MIN_W,
        ESTIMATED_MENU_H,
        bounds
      );
      setMenuFixed({ left, top });
      setReactionsMenuOpen(false);
      setReactionsFixed(null);
      setMenuId(line.id);
    },
    [menuId]
  );

  const closeMenu = useCallback(() => {
    setMenuId(null);
    setMenuFixed(null);
    setReactionsMenuOpen(false);
    setReactionsFixed(null);
    menuAnchorRef.current = null;
  }, []);

  const openReactionsSubmenu = useCallback(async () => {
    if (!openLine) return;
    setReactionsMenuOpen(true);
    setReactions([]);
    setReactionsError(null);
    setReactionsLoading(true);
    try {
      const data = await getReactions(openLine.id, mode);
      setReactions(data.reactions);
    } catch {
      setReactionsError("Не удалось загрузить реакции");
    } finally {
      setReactionsLoading(false);
    }
  }, [mode, openLine]);

  const closeReactionsSubmenu = useCallback(() => {
    setReactionsMenuOpen(false);
    setReactionsFixed(null);
  }, []);

  /** Menu flags for the line whose menu is open (portal). */
  const menuFlags = openLine
    ? (() => {
        const line = openLine;
        const own =
          line.isOwn === true ||
          (currentUserId != null &&
            line.senderId != null &&
            line.senderId === currentUserId);
        const authorIsElevated = roleRank(line.authorRole) >= 2;
        const showModDelete =
          canMod &&
          isGlobal &&
          !own &&
          line.authorRole !== "admin" &&
          line.senderId != null;
        const isPinnedId = pinnedSet.has(String(line.id));
        const showPin = canMod && isGlobal && onPin && !isPinnedId;
        const showBan =
          canMod &&
          isGlobal &&
          onBanFromMessage &&
          line.senderId != null &&
          line.senderId !== currentUserId &&
          !authorIsElevated;
        const banLocked = isModerator && !isAdmin && authorIsElevated;
        const allowOwnEdit =
          own &&
          (line.contentType === "text" ||
            line.contentType === "image" ||
            line.contentType === "gif") &&
          (!isGlobal || !globalRoomBanned) &&
          onEditOwn;
        const allowOwnDelete =
          own && (!isGlobal || !globalRoomBanned) && onDeleteOwn;
        const hasReactions = line.reactions ? hasAnyReactions(line.reactions) : false;
        return {
          own,
          showModDelete,
          showPin,
          showBan,
          banLocked,
          allowOwnEdit,
          allowOwnDelete,
          hasReactions,
        };
      })()
    : null;

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={threadRef}
        onScroll={handleThreadScroll}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2"
      >
        {/* Global sticky date header - shows only when user scrolls up through history */}
        {showDateHeader && activeDateLabel && (
          <div className="sticky top-0 z-[10] mb-2 bg-slate-900/95 py-1 backdrop-blur-sm">
            <div className="flex items-center gap-2">
              <span className="h-px flex-1 bg-slate-700/50" />
              <span className="sticky-date-text text-xs font-medium text-slate-400" dir="auto">
                {activeDateLabel}
              </span>
              <span className="h-px flex-1 bg-slate-700/50" />
            </div>
          </div>
        )}
        {lines.length === 0 ? (
          <p className="m-auto text-center text-sm text-slate-500">{emptyHint}</p>
        ) : (
          <ul className="pr-1">
            {(() => {
              const groups = groupMessagesByDate(lines);
              // Map flat line index -> group index for divider placement
              const dividerGroupIdx: number | null = (() => {
                if (unreadDividerBeforeIndex == null) return null;
                let flatIdx = 0;
                for (let g = 0; g < groups.length; g++) {
                  const grp = groups[g]!;
                  for (let m = 0; m < grp.messages.length; m++) {
                    if (flatIdx === unreadDividerBeforeIndex) return g;
                    flatIdx++;
                  }
                }
                return null;
              })();

              return groups.map((group, groupIdx) => {
                const nodes: ReactNode[] = [];

                // Render "New messages" divider before the group that contains the divider index
                if (dividerGroupIdx === groupIdx) {
                  nodes.push(
                    <li
                      key={`new-msgs-divider-${String(group.messages[0]!.id)}`}
                      className="sticky top-0 z-[5] mb-3 list-none bg-slate-900/95 py-1 backdrop-blur-sm"
                      aria-hidden
                    >
                      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-sky-400/90">
                        <span className="h-px flex-1 bg-sky-500/40" />
                        New messages
                        <span className="h-px flex-1 bg-sky-500/40" />
                      </div>
                    </li>
                  );
                }

                nodes.push(
                  <MessageDateGroup
                    key={`date-group-${group.dateLabel}`}
                    dateLabel={group.dateLabel}
                    messages={group.messages}
                    sentinelRef={(el) => {
                      if (el) {
                        sentinelRefsMap.current.set(groupIdx, el);
                      } else {
                        sentinelRefsMap.current.delete(groupIdx);
                      }
                    }}
                    lineRowProps={{
                      currentUserId,
                      globalRoomBanned,
                      isModerator,
                      isAdmin,
                      canMod,
                      isGlobal,
                      pinnedSet,
                      highlightMessageId,
                      searchActiveMessageId,
                      searchHighlightQuery,
                      threadRef,
                      readTrackEnabled,
                      onReadVisibleMessage,
                      onContextMenu: openContextMenu,
                      onReply,
                      onEditOwn,
                      onDeleteOwn,
                      onPin,
                      onBanFromMessage,
                      onReactionToggle,
                      onOpenPrivateChat,
                      onJumpToMessage,
                      onOpenMedia,
                    }}
                  />
                );
                return nodes;
              });
            })()}
          </ul>
        )}
        <div ref={bottomRef} />
      </div>

      {loadingOlder && (
        <div
          className="pointer-events-none absolute left-0 right-0 top-0 z-10 flex items-center justify-center gap-2 rounded-t-lg border-b border-slate-700/80 bg-slate-950/90 py-1.5 text-xs text-slate-400 backdrop-blur-sm"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
          <span>Loading older messages…</span>
        </div>
      )}

      {showScrollToBottom && (
        <button
          type="button"
          aria-label={
            jumpToLatestUnreadCount > 0
              ? jumpToLatestUnreadAtLeast
                ? `Scroll to latest messages, at least ${jumpToLatestUnreadCount} unread`
                : `Scroll to latest messages, ${jumpToLatestUnreadCount} unread`
              : "Scroll to latest messages"
          }
          className="absolute bottom-3 right-4 z-10 flex h-10 min-w-10 items-center justify-center gap-0.5 rounded-full border border-slate-600 bg-slate-800/95 px-1.5 text-slate-200 shadow-lg backdrop-blur-sm transition hover:bg-slate-700 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          onClick={handleJumpToLatestClick}
        >
          {jumpToLatestUnreadCount > 0 && (
            <span className="min-w-[1.1rem] text-center text-[11px] font-semibold tabular-nums text-sky-300">
              {jumpToLatestUnreadCount > 99
                ? "99+"
                : `${jumpToLatestUnreadCount}${jumpToLatestUnreadAtLeast ? "+" : ""}`}
            </span>
          )}
          <ChevronDown className="h-5 w-5 shrink-0" aria-hidden />
        </button>
      )}

      {openLine &&
        menuFixed &&
        menuFlags &&
        createPortal(
          <ul
            ref={menuRef}
            role="menu"
            data-message-actions-menu
            style={{
              position: "fixed",
              top: menuFixed.top,
              left: menuFixed.left,
              zIndex: 9999,
              minWidth: MESSAGE_MENU_MIN_W,
            }}
            className="rounded-lg border border-slate-700 bg-slate-900 py-1 shadow-lg"
          >
            {onReply && (
              <li>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800"
                  onClick={() => {
                    onReply(openLine);
                    closeMenu();
                  }}
                >
                  <Reply className="h-3.5 w-3.5" />
                  Reply
                </button>
              </li>
            )}
            {menuFlags.allowOwnEdit && (
              <li>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800"
                  onClick={() => {
                    onEditOwn?.(openLine);
                    closeMenu();
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </button>
              </li>
            )}
            {menuFlags.allowOwnDelete && (
              <li>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-red-300 hover:bg-slate-800"
                  onClick={() => {
                    onDeleteOwn?.(openLine);
                    closeMenu();
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </li>
            )}
            {menuFlags.showModDelete && onModDelete && (
              <li>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-red-300 hover:bg-slate-800"
                  onClick={() => {
                    onModDelete(openLine);
                    closeMenu();
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete (mod)
                </button>
              </li>
            )}
            {menuFlags.hasReactions && (
              <li data-message-actions-menu>
                <button
                  type="button"
                  role="menuitem"
                  data-message-actions-reactions-trigger
                  aria-haspopup="dialog"
                  aria-expanded={reactionsMenuOpen}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800"
                  onMouseEnter={() => void openReactionsSubmenu()}
                  onFocus={() => void openReactionsSubmenu()}
                  onMouseLeave={closeReactionsSubmenu}
                  onBlur={closeReactionsSubmenu}
                >
                  <span className="flex items-center gap-2">
                    <SmilePlus className="h-3.5 w-3.5" />
                    Реакции
                  </span>
                  <span className="text-[10px] text-slate-500">▸</span>
                </button>
              </li>
            )}
            {menuFlags.showPin && onPin && (
              <li>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800"
                  onClick={() => {
                    onPin(openLine);
                    closeMenu();
                  }}
                >
                  <Pin className="h-3.5 w-3.5" />
                  Pin
                </button>
              </li>
            )}
            {menuFlags.showBan && onBanFromMessage && !menuFlags.banLocked && (
              <li>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-amber-200 hover:bg-slate-800"
                  onClick={() => {
                    onBanFromMessage(openLine.senderId!, openLine.author);
                    closeMenu();
                  }}
                >
                  <Ban className="h-3.5 w-3.5" />
                  Ban user
                </button>
              </li>
            )}
            {menuFlags.banLocked && (
              <li className="px-3 py-2 text-xs text-slate-500">
                Cannot ban moderators or admins
              </li>
            )}
          </ul>,
          document.body
        )}

      {openLine && menuFixed && reactionsMenuOpen &&
        createPortal(
          <div
            ref={reactionsMenuRef}
            role="dialog"
            aria-label="Реакции сообщения"
            data-message-actions-menu
            style={
              reactionsFixed
                ? {
                    position: "fixed",
                    top: reactionsFixed.top,
                    left: reactionsFixed.left,
                    zIndex: 10000,
                    minWidth: REACTIONS_SUBMENU_MIN_W,
                  }
                : {
                    position: "fixed",
                    top: 0,
                    left: 0,
                    visibility: "hidden",
                    minWidth: REACTIONS_SUBMENU_MIN_W,
                    zIndex: 10000,
                  }
            }
            className="max-h-80 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 p-3 shadow-lg"
            onMouseLeave={closeReactionsSubmenu}
          >
            <div ref={reactionsContentTopRef}>
              {reactionsLoading && (
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                Загрузка…
              </div>
            )}
            {reactionsError && (
              <div className="text-xs text-red-300">{reactionsError}</div>
            )}
            {!reactionsLoading && !reactionsError && (() => {
              const grouped = groupReactionsByKind(reactions);
              if (grouped.length === 0) {
                return <div className="text-xs text-slate-500">Нет реакций</div>;
              }
              return (
                <ul className="space-y-2 text-xs text-slate-200">
                  {grouped.map(({ kind, usernames }) => (
                    <li key={kind} className="flex gap-2">
                      <span className="shrink-0 text-base leading-none" aria-hidden>
                        {REACTION_META[kind].emoji}
                      </span>
                      <span className="break-words">{usernames.join(", ")}</span>
                    </li>
                  ))}
                </ul>
              );
            })()}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

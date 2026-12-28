/** Viewport padding when clamping fixed floating menus (matches prior sidebar behavior). */
export const FLOATING_MENU_GAP = 8;

export function computeFloatingMenuLeft(rect: DOMRect, menuMinWidth: number): number {
  const left = rect.right - menuMinWidth;
  return Math.max(
    FLOATING_MENU_GAP,
    Math.min(left, window.innerWidth - menuMinWidth - FLOATING_MENU_GAP)
  );
}

/** Initial vertical position before measuring menu height (estimate for flip). */
export function computeFloatingMenuTopInitial(
  rect: DOMRect,
  estimatedMenuHeight: number
): number {
  let top = rect.bottom + 4;
  if (top + estimatedMenuHeight > window.innerHeight - FLOATING_MENU_GAP) {
    top = rect.top - estimatedMenuHeight - 4;
  }
  if (top < FLOATING_MENU_GAP) top = FLOATING_MENU_GAP;
  return top;
}

/** Refine top using measured menu height so nothing is cut off at the bottom. */
export function computeFloatingMenuTopRefined(rect: DOMRect, menuHeight: number): number {
  let top = rect.bottom + 4;
  if (top + menuHeight > window.innerHeight - FLOATING_MENU_GAP) {
    top = rect.top - menuHeight - 4;
  }
  if (top < FLOATING_MENU_GAP) top = FLOATING_MENU_GAP;
  return top;
}

/**
 * Places a fixed menu near a pointer position, preferring below the point.
 * Clamps so the full menu rectangle stays inside `bounds` (e.g. the chat thread).
 */
export function positionMenuNearPointInBounds(
  clientX: number,
  clientY: number,
  menuWidth: number,
  menuHeight: number,
  bounds: DOMRect
): { left: number; top: number } {
  const gap = FLOATING_MENU_GAP;
  let left = clientX;
  let top = clientY + 4;

  if (top + menuHeight > bounds.bottom - gap) {
    top = clientY - menuHeight - 4;
  }

  if (left + menuWidth > bounds.right - gap) {
    left = bounds.right - menuWidth - gap;
  }

  if (left < bounds.left + gap) {
    left = bounds.left + gap;
  }

  if (top < bounds.top + gap) {
    top = bounds.top + gap;
  }

  if (top + menuHeight > bounds.bottom - gap) {
    top = Math.max(bounds.top + gap, bounds.bottom - gap - menuHeight);
  }
  if (left + menuWidth > bounds.right - gap) {
    left = Math.max(bounds.left + gap, bounds.right - gap - menuWidth);
  }

  return { left, top };
}

/**
 * Places a submenu panel beside an anchor menu (e.g. the reactions sidebar next to
 * the context menu). Prefers the requested side; if the panel does not fit there
 * without being clamped, flips to the opposite side so the panel never overlaps the
 * anchor menu. The panel is clamped inside `bounds` only when no fitting side exists.
 *
 * Vertically, the panel is anchored so the first row of its content (`contentTopOffset`:
 * header + panel padding, i.e. the distance from the panel top edge to the first
 * content element) aligns with `anchorRect.top` — for example the «Реакции» menu item —
 * so the first reaction/nickname lines up with the menu item. When `anchorRect` is
 * omitted, `anchor.top` is used instead.
 */
export function positionPanelBesideAnchorInBounds(
  anchor: DOMRect,
  panelWidth: number,
  panelHeight: number,
  bounds: DOMRect,
  preferredSide: "left" | "right" = "right",
  gap = FLOATING_MENU_GAP,
  anchorRect?: DOMRect,
  contentTopOffset = 0
): { left: number; top: number } {
  const trySide = (side: "left" | "right"): number | null => {
    const raw =
      side === "right" ? anchor.right + gap : anchor.left - gap - panelWidth;
    const left = Math.max(bounds.left + gap, Math.min(raw, bounds.right - panelWidth - gap));
    // Only accept the side when it fits naturally, so the panel never covers the anchor menu.
    return left === raw ? left : null;
  };

  let left = trySide(preferredSide) ?? trySide(preferredSide === "right" ? "left" : "right");
  if (left === null) {
    // Neither side fits cleanly: fall back to clamping (e.g. panel wider than the bounds).
    const raw =
      preferredSide === "right" ? anchor.right + gap : anchor.left - gap - panelWidth;
    left = Math.max(
      bounds.left + gap,
      Math.min(raw, bounds.right - panelWidth - gap)
    );
  }

  // Align the first content row of the panel with the anchor top (the menu item),
  // compensating for the panel header/padding above that first row.
  let top = (anchorRect ?? anchor).top - contentTopOffset;
  if (top + panelHeight > bounds.bottom - gap) {
    top = bounds.bottom - gap - panelHeight;
  }
  if (top < bounds.top + gap) {
    top = bounds.top + gap;
  }

  return { left, top };
}

/**
 * Places a small panel above a trigger rect (e.g. reaction button), aligned to the
 * trigger’s left or right edge, then clamps so the panel stays inside `bounds`
 * (e.g. the chat thread scroll area).
 */
export function positionPanelAboveAnchorInBounds(
  anchor: DOMRect,
  panelWidth: number,
  panelHeight: number,
  bounds: DOMRect,
  align: "left" | "right"
): { left: number; top: number } {
  const gap = FLOATING_MENU_GAP;
  const margin = 4;

  let left =
    align === "right" ? anchor.right - panelWidth : anchor.left;

  if (left + panelWidth > bounds.right - gap) {
    left = bounds.right - panelWidth - gap;
  }
  if (left < bounds.left + gap) {
    left = bounds.left + gap;
  }

  let top = anchor.top - panelHeight - margin;
  if (top < bounds.top + gap) {
    top = anchor.bottom + margin;
  }
  if (top + panelHeight > bounds.bottom - gap) {
    top = Math.max(bounds.top + gap, bounds.bottom - gap - panelHeight);
  }
  if (top < bounds.top + gap) {
    top = bounds.top + gap;
  }

  return { left, top };
}

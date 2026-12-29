export interface FloatingCallPoint {
  x: number;
  y: number;
}

export interface ViewportRect {
  width: number;
  height: number;
  offsetLeft?: number;
  offsetTop?: number;
}

export interface PanelSize {
  width: number;
  height: number;
}

export const DEFAULT_FLOATING_MARGIN = 16;
export const DRAG_THRESHOLD_PX = 6;
export const KEYBOARD_MOVE_STEP_PX = 24;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sanitizePositiveDimension(value: number, fallback: number): number {
  if (!isFiniteNumber(value) || value <= 0) {
    return fallback;
  }
  return value;
}

/**
 * Clamps a floating panel top-left coordinate so the panel always stays
 * reachable within the visible viewport bounds (including safe margins and
 * optional visualViewport offsets).
 */
export function clampFloatingCallPosition(
  point: FloatingCallPoint,
  viewport: ViewportRect,
  panel: PanelSize,
  margin: number = DEFAULT_FLOATING_MARGIN,
): { point: FloatingCallPoint; clamped: boolean } {
  const safeMargin = isFiniteNumber(margin) && margin >= 0 ? margin : DEFAULT_FLOATING_MARGIN;
  const vpWidth = sanitizePositiveDimension(viewport.width, 360);
  const vpHeight = sanitizePositiveDimension(viewport.height, 640);
  const vpLeft = isFiniteNumber(viewport.offsetLeft) ? viewport.offsetLeft : 0;
  const vpTop = isFiniteNumber(viewport.offsetTop) ? viewport.offsetTop : 0;

  const panelWidth = sanitizePositiveDimension(panel.width, Math.min(320, vpWidth));
  const panelHeight = sanitizePositiveDimension(panel.height, Math.min(200, vpHeight));

  // On ultra-narrow / short viewports where the panel + 2*margin exceeds viewport,
  // reduce effective margin gracefully so the panel remains accessible.
  const effectiveMarginX = panelWidth + safeMargin * 2 <= vpWidth ? safeMargin : 4;
  const effectiveMarginY = panelHeight + safeMargin * 2 <= vpHeight ? safeMargin : 4;

  const minX = vpLeft + effectiveMarginX;
  const maxX = Math.max(minX, vpLeft + vpWidth - panelWidth - effectiveMarginX);
  const minY = vpTop + effectiveMarginY;
  const maxY = Math.max(minY, vpTop + vpHeight - panelHeight - effectiveMarginY);

  const rawX = isFiniteNumber(point?.x) ? point.x : maxX;
  const rawY = isFiniteNumber(point?.y) ? point.y : maxY;

  const x = Math.round(Math.min(Math.max(rawX, minX), maxX));
  const y = Math.round(Math.min(Math.max(rawY, minY), maxY));
  const clamped = x !== rawX || y !== rawY;

  return { point: { x, y }, clamped };
}

/**
 * Computes the default bottom-right position inside the visible viewport.
 */
export function computeInitialBottomRightPosition(
  viewport: ViewportRect,
  panel: PanelSize,
  margin: number = DEFAULT_FLOATING_MARGIN,
): FloatingCallPoint {
  const vpLeft = isFiniteNumber(viewport.offsetLeft) ? viewport.offsetLeft : 0;
  const vpTop = isFiniteNumber(viewport.offsetTop) ? viewport.offsetTop : 0;
  const vpWidth = sanitizePositiveDimension(viewport.width, 360);
  const vpHeight = sanitizePositiveDimension(viewport.height, 640);
  const panelWidth = sanitizePositiveDimension(panel.width, Math.min(320, vpWidth));
  const panelHeight = sanitizePositiveDimension(panel.height, Math.min(200, vpHeight));

  return clampFloatingCallPosition(
    {
      x: vpLeft + vpWidth - panelWidth - margin,
      y: vpTop + vpHeight - panelHeight - margin,
    },
    viewport,
    panel,
    margin,
  ).point;
}

/**
 * Computes the next clamped position during a pointer drag preserving the
 * initial grab offset so the window never jumps when dragging starts.
 */
export function computeDragPosition(
  startPoint: FloatingCallPoint,
  startPointer: FloatingCallPoint,
  currentPointer: FloatingCallPoint,
  viewport: ViewportRect,
  panel: PanelSize,
  margin: number = DEFAULT_FLOATING_MARGIN,
): FloatingCallPoint {
  const dx = currentPointer.x - startPointer.x;
  const dy = currentPointer.y - startPointer.y;
  return clampFloatingCallPosition(
    { x: startPoint.x + dx, y: startPoint.y + dy },
    viewport,
    panel,
    margin,
  ).point;
}

/**
 * Determines whether pointer movement has exceeded the tap-vs-drag threshold.
 */
export function hasExceededDragThreshold(
  startPointer: FloatingCallPoint,
  currentPointer: FloatingCallPoint,
  thresholdPx: number = DRAG_THRESHOLD_PX,
): boolean {
  const dx = currentPointer.x - startPointer.x;
  const dy = currentPointer.y - startPointer.y;
  return Math.hypot(dx, dy) >= thresholdPx;
}

/**
 * Keyboard-accessible repositioning helper. Supports Arrow keys and Home
 * (resets to bottom-right). Returns null for unrelated keys.
 */
export function computeKeyboardMovePosition(
  currentPoint: FloatingCallPoint,
  key: string,
  viewport: ViewportRect,
  panel: PanelSize,
  stepPx: number = KEYBOARD_MOVE_STEP_PX,
  margin: number = DEFAULT_FLOATING_MARGIN,
): FloatingCallPoint | null {
  switch (key) {
    case 'ArrowLeft':
      return clampFloatingCallPosition(
        { x: currentPoint.x - stepPx, y: currentPoint.y },
        viewport,
        panel,
        margin,
      ).point;
    case 'ArrowRight':
      return clampFloatingCallPosition(
        { x: currentPoint.x + stepPx, y: currentPoint.y },
        viewport,
        panel,
        margin,
      ).point;
    case 'ArrowUp':
      return clampFloatingCallPosition(
        { x: currentPoint.x, y: currentPoint.y - stepPx },
        viewport,
        panel,
        margin,
      ).point;
    case 'ArrowDown':
      return clampFloatingCallPosition(
        { x: currentPoint.x, y: currentPoint.y + stepPx },
        viewport,
        panel,
        margin,
      ).point;
    case 'Home':
      return computeInitialBottomRightPosition(viewport, panel, margin);
    default:
      return null;
  }
}

/**
 * Checks whether an event target belongs to an interactive control that should
 * never initiate a window drag.
 */
export function isInteractiveControlTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const el = target as {
    closest?: (selector: string) => unknown;
    tagName?: string;
    getAttribute?: (name: string) => string | null;
  };
  if (typeof el.closest === 'function') {
    return Boolean(
      el.closest(
        'button, a, input, select, textarea, [role="menuitem"], [data-no-drag="true"]',
      ),
    );
  }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) {
    return true;
  }
  return el.getAttribute?.('data-no-drag') === 'true';
}

/**
 * Call-scoped in-memory floating position store.
 * Preserves dragged position while the same call stays active (including across
 * minimize/restore and route changes), and clears cleanly on call end, logout,
 * account change, or company switch. Never persists across sessions.
 */
export class FloatingCallPositionStore {
  private callId: string | null = null;
  private position: FloatingCallPoint | null = null;

  get(callId: string | null | undefined): FloatingCallPoint | null {
    if (!callId || this.callId !== callId || !this.position) {
      return null;
    }
    return { x: this.position.x, y: this.position.y };
  }

  set(callId: string | null | undefined, point: FloatingCallPoint): void {
    if (!callId || !isFiniteNumber(point.x) || !isFiniteNumber(point.y)) {
      return;
    }
    this.callId = callId;
    this.position = { x: Math.round(point.x), y: Math.round(point.y) };
  }

  hasAny(): boolean {
    return this.position !== null;
  }

  clear(callId?: string): boolean {
    if (callId !== undefined && this.callId !== callId) {
      return false;
    }
    const hadValue = this.position !== null;
    this.callId = null;
    this.position = null;
    return hadValue;
  }

  clearAll(): boolean {
    return this.clear();
  }
}

export const floatingCallPositionStore = new FloatingCallPositionStore();

/**
 * Reads the current visible viewport rectangle, honoring mobile visualViewport
 * when available.
 */
export function getVisibleViewportRect(): ViewportRect {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 720, offsetLeft: 0, offsetTop: 0 };
  }
  const vv = window.visualViewport;
  if (vv && isFiniteNumber(vv.width) && isFiniteNumber(vv.height)) {
    return {
      width: vv.width,
      height: vv.height,
      offsetLeft: isFiniteNumber(vv.offsetLeft) ? vv.offsetLeft : 0,
      offsetTop: isFiniteNumber(vv.offsetTop) ? vv.offsetTop : 0,
    };
  }
  return {
    width: window.innerWidth || 1280,
    height: window.innerHeight || 720,
    offsetLeft: 0,
    offsetTop: 0,
  };
}

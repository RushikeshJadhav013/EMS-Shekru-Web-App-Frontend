export type CallPiPStrategy = 'document_pip' | 'video_pip' | 'floating_fallback';

export interface DocumentPictureInPictureRequestOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
}

export interface DocumentPictureInPictureApi {
  requestWindow: (options?: DocumentPictureInPictureRequestOptions) => Promise<Window>;
  window?: Window | null;
}

export interface WindowWithDocumentPiP extends Window {
  documentPictureInPicture?: DocumentPictureInPictureApi;
}

export interface CallPiPCapability {
  isSecureContext: boolean;
  isTopLevelContext: boolean;
  supportsDocumentPiP: boolean;
  supportsNativeVideoPiP: boolean;
  preferredStrategy: CallPiPStrategy;
}

export interface PiPDetectionOptions {
  hasEligibleVideo?: boolean;
  win?: Partial<WindowWithDocumentPiP> | null;
  doc?: { pictureInPictureEnabled?: boolean } | null;
}

/**
 * Runtime feature detection for browser Picture-in-Picture APIs.
 * Never relies on user-agent sniffing. Always falls back gracefully
 * to the in-app draggable FloatingCallWindow when unavailable.
 */
export function detectCallPiPCapability(
  options: PiPDetectionOptions = {},
): CallPiPCapability {
  const win =
    options.win !== undefined
      ? options.win
      : typeof window !== 'undefined'
        ? (window as WindowWithDocumentPiP)
        : null;
  const doc =
    options.doc !== undefined
      ? options.doc
      : typeof document !== 'undefined'
        ? document
        : null;

  const isSecureContext = Boolean(win?.isSecureContext);

  let isTopLevelContext = true;
  if (win && 'self' in win && 'top' in win) {
    try {
      isTopLevelContext = win.self === win.top;
    } catch {
      isTopLevelContext = false;
    }
  }

  const hasDocPiPApi = Boolean(
    win?.documentPictureInPicture &&
      typeof win.documentPictureInPicture.requestWindow === 'function',
  );
  const supportsDocumentPiP = isSecureContext && isTopLevelContext && hasDocPiPApi;

  const supportsNativeVideoPiP = Boolean(
    isSecureContext && doc && doc.pictureInPictureEnabled === true,
  );

  let preferredStrategy: CallPiPStrategy = 'floating_fallback';
  if (supportsDocumentPiP) {
    preferredStrategy = 'document_pip';
  } else if (supportsNativeVideoPiP && options.hasEligibleVideo) {
    preferredStrategy = 'video_pip';
  }

  return {
    isSecureContext,
    isTopLevelContext,
    supportsDocumentPiP,
    supportsNativeVideoPiP,
    preferredStrategy,
  };
}

/**
 * Maps browser PiP exceptions to safe, user-facing messages without exposing
 * raw browser internals or URLs.
 */
export function classifyPiPError(err: unknown): {
  code: 'unsupported' | 'denied' | 'invalid_state' | 'aborted' | 'failed';
  message: string;
} {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name || '')
      : '';

  switch (name) {
    case 'NotSupportedError':
      return {
        code: 'unsupported',
        message: 'Picture-in-Picture is unavailable in this browser.',
      };
    case 'NotAllowedError':
    case 'SecurityError':
      return {
        code: 'denied',
        message: 'Unable to open the pop-out window. Please try again.',
      };
    case 'InvalidStateError':
      return {
        code: 'invalid_state',
        message: 'Video is currently unavailable.',
      };
    case 'AbortError':
      return {
        code: 'aborted',
        message: 'Pop-out window request was cancelled.',
      };
    default:
      return {
        code: 'failed',
        message: 'Unable to open the pop-out window. Please try again.',
      };
  }
}

/**
 * Determines which in-app presentation mode to restore when the browser
 * closes an external PiP window (unless explicit maximize was requested).
 */
export function resolvePostPiPCloseMode(
  previousMode: 'expanded' | 'minimized',
  restoreToExpanded = false,
): 'expanded' | 'minimized' {
  if (restoreToExpanded) {
    return 'expanded';
  }
  return previousMode === 'minimized' ? 'minimized' : 'expanded';
}

/**
 * Computes initial Document PiP dimensions adapted to audio vs video calls.
 */
export function getDocumentPiPDimensions(hasVideoSurface: boolean): {
  width: number;
  height: number;
} {
  return hasVideoSurface ? { width: 360, height: 320 } : { width: 344, height: 184 };
}

/**
 * Safely propagates compiled application stylesheets and theme classes into
 * the Document Picture-in-Picture document without copying scripts, DOM, or
 * authentication state. Cross-origin cssRules exceptions are handled cleanly.
 */
export function copyStylesToPiPDocument(sourceDoc: Document, pipDoc: Document): void {
  try {
    pipDoc.documentElement.className = sourceDoc.documentElement.className;
    const themeAttr = sourceDoc.documentElement.getAttribute('data-theme');
    if (themeAttr) {
      pipDoc.documentElement.setAttribute('data-theme', themeAttr);
    }
    pipDoc.body.className = 'bg-[#0b141a] text-white overflow-hidden m-0 p-0';
  } catch {
    // Ignore non-critical root attribute copy errors
  }

  const styleSheets = Array.from(sourceDoc.styleSheets || []);
  for (const sheet of styleSheets) {
    try {
      const rules = Array.from(sheet.cssRules || []);
      if (rules.length > 0) {
        const styleEl = pipDoc.createElement('style');
        styleEl.textContent = rules.map((r) => r.cssText).join('\n');
        pipDoc.head.appendChild(styleEl);
        continue;
      }
    } catch {
      // Cross-origin stylesheet: fall back to <link rel="stylesheet">
    }
    if (sheet.href) {
      try {
        const linkEl = pipDoc.createElement('link');
        linkEl.rel = 'stylesheet';
        linkEl.type = sheet.type || 'text/css';
        linkEl.href = sheet.href;
        pipDoc.head.appendChild(linkEl);
      } catch {
        // Ignore link propagation errors
      }
    }
  }
}

export interface PiPOperationToken {
  operationId: number;
  callId: string;
  sessionGen: number;
}

/**
 * Async operation guard ensuring duplicate PiP opens, stale resolutions,
 * close-while-opening, and call switches never affect a newer call or
 * close an unrelated browser PiP session.
 */
export class CallPiPOperationGuard {
  private nextOpId = 0;
  private activeOp: PiPOperationToken | null = null;
  private ownedCallId: string | null = null;
  private ownedSessionGen: number | null = null;

  begin(callId: string, sessionGen: number): PiPOperationToken | null {
    if (this.activeOp !== null) {
      return null;
    }
    const token: PiPOperationToken = {
      operationId: ++this.nextOpId,
      callId,
      sessionGen,
    };
    this.activeOp = token;
    return token;
  }

  isPending(): boolean {
    return this.activeOp !== null;
  }

  isTokenCurrent(
    token: PiPOperationToken,
    currentCallId: string | null | undefined,
    currentSessionGen: number,
  ): boolean {
    return (
      this.activeOp !== null &&
      this.activeOp.operationId === token.operationId &&
      currentCallId === token.callId &&
      currentSessionGen === token.sessionGen
    );
  }

  markOpened(token: PiPOperationToken): void {
    this.ownedCallId = token.callId;
    this.ownedSessionGen = token.sessionGen;
    if (this.activeOp?.operationId === token.operationId) {
      this.activeOp = null;
    }
  }

  finishPending(token: PiPOperationToken): void {
    if (this.activeOp?.operationId === token.operationId) {
      this.activeOp = null;
    }
  }

  cancelPending(): void {
    this.activeOp = null;
  }

  isOwnedBy(callId: string | null | undefined, sessionGen?: number): boolean {
    if (!this.ownedCallId || !callId) {
      return false;
    }
    if (this.ownedCallId !== callId) {
      return false;
    }
    if (sessionGen !== undefined && this.ownedSessionGen !== sessionGen) {
      return false;
    }
    return true;
  }

  clearOwnership(): void {
    this.activeOp = null;
    this.ownedCallId = null;
    this.ownedSessionGen = null;
  }
}

/**
 * Safely closes a Document PiP window without throwing if already closed.
 */
export function safelyCloseDocumentPiPWindow(win: Window | null | undefined): void {
  if (!win) return;
  try {
    if (!win.closed) {
      win.close();
    }
  } catch {
    // Ignore browser close errors on stale windows
  }
}

/**
 * Verifies that a video element supports and is ready for native Video PiP
 * (method present, metadata loaded, not disabled by policy attribute).
 */
export function isNativeVideoPiPReady(
  videoEl: {
    requestPictureInPicture?: unknown;
    readyState?: number;
    disablePictureInPicture?: boolean;
  } | null | undefined,
): boolean {
  if (!videoEl) {
    return false;
  }
  if (typeof videoEl.requestPictureInPicture !== 'function') {
    return false;
  }
  if (videoEl.disablePictureInPicture === true) {
    return false;
  }
  if (typeof videoEl.readyState === 'number' && videoEl.readyState < 1) {
    return false;
  }
  return true;
}

/**
 * Safely exits native video PiP ONLY when the currently active PiP element
 * matches Staffly's owned preview video element.
 */
export async function safelyExitOwnedNativePiP(
  ownedVideoEl: HTMLVideoElement | null | undefined,
  doc: Document | null | undefined = typeof document !== 'undefined' ? document : null,
): Promise<boolean> {
  if (!ownedVideoEl || !doc) {
    return false;
  }
  if (doc.pictureInPictureElement !== ownedVideoEl) {
    return false;
  }
  if (typeof doc.exitPictureInPicture !== 'function') {
    return false;
  }
  try {
    await doc.exitPictureInPicture();
    return true;
  } catch {
    return false;
  }
}

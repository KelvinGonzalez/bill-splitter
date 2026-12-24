import { useEffect, useRef } from 'react';

let pendingModalCleanupPops = 0;

/**
 * Used by App.tsx's top-level popstate handler to ignore popstate events
 * that belong to closing a modal/sheet rather than navigating between screens.
 */
export function shouldIgnoreAppPopState(): boolean {
  if (pendingModalCleanupPops > 0) {
    pendingModalCleanupPops -= 1;
    return true;
  }
  return false;
}

/**
 * Pushes a lightweight history entry while `isOpen` is true so pressing the
 * mobile/browser Back button closes the modal or bottom sheet instead of
 * leaving the current screen.
 */
export function useBackToClose(isOpen: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    let closedByPop = false;
    const token = `bs_modal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    window.history.pushState(
      { ...(window.history.state || {}), bsModalToken: token },
      '',
      window.location.href
    );

    const handlePop = (e: PopStateEvent) => {
      // Only intercept if our modal's history entry was just popped
      const stateToken = (e.state as { bsModalToken?: string } | null)?.bsModalToken;
      if (stateToken === token) return;
      closedByPop = true;
      e.stopImmediatePropagation();
      onCloseRef.current();
    };

    // Capture phase so modal closes BEFORE App.tsx's screen-level popstate listener
    window.addEventListener('popstate', handlePop, true);

    return () => {
      window.removeEventListener('popstate', handlePop, true);
      if (!closedByPop) {
        // Modal was closed via Done / X / backdrop — pop its dummy history entry cleanly
        pendingModalCleanupPops += 1;
        window.history.back();
      }
    };
  }, [isOpen]);
}

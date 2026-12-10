export interface AppToastPayload {
  type: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

export function emitAppToast(type: AppToastPayload['type'], title: string, message?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<AppToastPayload>('edumanage:toast', {
      detail: { type, title, message },
    })
  );
}

export interface PrintReportOptions {
  targetElement?: HTMLElement | null;
  targetId?: string;
  landscape?: boolean;
  onFallbackPdf?: () => Promise<void> | void;
}

const PRINT_PORTAL_ID = 'edumanage-print-portal';
const PRINT_STYLE_ID = 'edumanage-print-page-style';

function findVisiblePrintableElement(targetId: string): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(`[id="${targetId}"]`));
  if (candidates.length === 0) return null;
  const visible = candidates.filter((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  if (visible.length > 0) {
    return visible[visible.length - 1];
  }
  return candidates[candidates.length - 1];
}

function cleanupPrintPortal(): void {
  if (typeof document === 'undefined') return;
  document.body.classList.remove('edumanage-printing');
  const existingPortal = document.getElementById(PRINT_PORTAL_ID);
  if (existingPortal) existingPortal.remove();
  const existingStyle = document.getElementById(PRINT_STYLE_ID);
  if (existingStyle) existingStyle.remove();
}

function buildPrintPortal(source: HTMLElement, landscape: boolean): void {
  cleanupPrintPortal();

  const styleEl = document.createElement('style');
  styleEl.id = PRINT_STYLE_ID;
  styleEl.textContent = `
    @page {
      size: ${landscape ? 'landscape' : 'portrait'};
      margin: 10mm;
    }
    @media print {
      html, body {
        height: auto !important;
        overflow: visible !important;
        background: #ffffff !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      body.edumanage-printing > *:not(#${PRINT_PORTAL_ID}) {
        display: none !important;
      }
      #${PRINT_PORTAL_ID} {
        display: block !important;
        position: static !important;
        width: 100% !important;
        height: auto !important;
        overflow: visible !important;
        background: #ffffff !important;
        visibility: visible !important;
      }
      #${PRINT_PORTAL_ID} * {
        visibility: visible !important;
      }
    }
  `;
  document.head.appendChild(styleEl);

  const portal = document.createElement('div');
  portal.id = PRINT_PORTAL_ID;
  portal.style.display = 'none';

  const cloned = source.cloneNode(true) as HTMLElement;
  cloned.removeAttribute('id');

  // Remove interactive/non-printable toolbar nodes from clone
  const hiddenNodes = cloned.querySelectorAll('.no-print, .print\\:hidden');
  hiddenNodes.forEach((node) => node.remove());

  // Unwrap overflow/max-height constraints so multi-page and wide tables print in full
  const allClonedEls = [cloned, ...Array.from(cloned.querySelectorAll<HTMLElement>('*'))];
  for (const el of allClonedEls) {
    const cls = el.getAttribute('class') || '';
    if (
      /overflow-(x|y)?-(auto|scroll|hidden)|max-h-\[/.test(cls) ||
      el.style.maxHeight ||
      el.style.overflow ||
      el.style.overflowY ||
      el.style.overflowX
    ) {
      el.style.maxHeight = 'none';
      el.style.height = 'auto';
      el.style.overflow = 'visible';
      el.style.overflowX = 'visible';
      el.style.overflowY = 'visible';
    }
  }

  cloned.style.border = 'none';
  cloned.style.boxShadow = 'none';
  cloned.style.width = '100%';
  cloned.style.maxWidth = 'none';
  cloned.style.padding = '0';
  cloned.style.margin = '0';

  portal.appendChild(cloned);
  document.body.classList.add('edumanage-printing');
  document.body.appendChild(portal);
}

/**
 * Prints the target report section cleanly across multiple pages using an isolated
 * body-level print portal. If the browser blocks `window.print()` (e.g., inside a
 * sandboxed preview iframe without `allow-modals`), automatically falls back to
 * downloading the print-ready PDF and notifies the user.
 */
export async function printReportContent(options: PrintReportOptions = {}): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const {
    targetElement,
    targetId = 'print-report-root',
    landscape = false,
    onFallbackPdf,
  } = options;

  const source = targetElement ?? findVisiblePrintableElement(targetId);
  if (source) {
    buildPrintPortal(source, landscape);
  }

  let beforePrintFired = false;
  let cleanedUp = false;

  const finishCleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener('beforeprint', handleBeforePrint);
    window.removeEventListener('afterprint', handleAfterPrint);
    cleanupPrintPortal();
  };

  const handleBeforePrint = () => {
    beforePrintFired = true;
  };

  const handleAfterPrint = () => {
    finishCleanup();
  };

  window.addEventListener('beforeprint', handleBeforePrint);
  window.addEventListener('afterprint', handleAfterPrint);

  const startedAt = Date.now();
  let printThrew = false;
  try {
    window.print();
  } catch {
    printThrew = true;
  }
  const elapsedMs = Date.now() - startedAt;

  // Give the browser a brief tick in case beforeprint fires asynchronously;
  // if blocked by iframe sandbox, window.print() returns immediately without firing beforeprint.
  await new Promise<void>((resolve) => window.setTimeout(resolve, 120));

  if (printThrew || (!beforePrintFired && elapsedMs < 100)) {
    finishCleanup();
    if (onFallbackPdf) {
      try {
        await onFallbackPdf();
        emitAppToast(
          'info',
          'Print-ready PDF downloaded',
          'Browser print dialog is restricted inside this preview frame. Open the downloaded PDF to print, or open the app in a separate browser tab.'
        );
      } catch {
        emitAppToast(
          'error',
          'Unable to open print preview',
          'Please use the Download PDF button or open the app in a separate browser tab to print.'
        );
      }
    } else {
      emitAppToast(
        'info',
        'Print restricted in preview frame',
        'Open the app in a separate browser tab to print, or use the Download PDF option.'
      );
    }
    return;
  }

  // Fallback cleanup safety timer in case afterprint does not fire in an embedded webview
  window.setTimeout(finishCleanup, 60000);
}

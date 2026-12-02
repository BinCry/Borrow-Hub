import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { FileText, Maximize2, Minimize2 } from 'lucide-react-native';
import type { PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist';
import { colors } from '../theme/colors';
import type { ContractPdfPreviewProps } from './ContractPdfPreview';

export function ContractPdfPreview({ base64, onLoad, onError }: ContractPdfPreviewProps) {
  const pagesRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [pageCount, setPageCount] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const reportLoaded = useEffectEvent(onLoad);
  const reportError = useEffectEvent(onError);

  useEffect(() => {
    const container = pagesRef.current;
    if (!container) return;

    let disposed = false;
    let worker: Worker | undefined;
    let loadingTask: PDFDocumentLoadingTask | undefined;
    let renderTask: RenderTask | undefined;

    async function drawPages() {
      try {
        const { getDocument, PDFWorker } = await import('pdfjs-dist/legacy/build/pdf.mjs');
        if (disposed || !container) return;

        worker = new Worker(new URL('./contract-pdf-worker', window.location.href));
        const data = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        const workerFailure = new Promise<never>((_, reject) => {
          worker?.addEventListener('error', () => reject(new Error('Could not start PDF worker')), { once: true });
        });
        loadingTask = getDocument({ data, worker: PDFWorker.create({ port: worker }), useWasm: false });
        const pdf = await Promise.race([loadingTask.promise, workerFailure]);
        if (!pdf.numPages) throw new Error('Empty contract PDF');

        for (let number = 1; number <= pdf.numPages; number++) {
          const page = await pdf.getPage(number);
          if (disposed) return;
          const original = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: 1500 / Math.max(original.width, original.height) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          canvas.style.cssText = 'display:block;width:100%;height:auto;background:white;box-shadow:0 1px 4px #0002';
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', `Trang ${number} / ${pdf.numPages}`);

          renderTask = page.render({ canvas, viewport });
          await renderTask.promise;
          if (disposed) return;
          container.append(canvas);
          page.cleanup();
        }

        setPageCount(pdf.numPages);
        setStatus('ready');
        reportLoaded();
      } catch {
        if (disposed) return;
        setStatus('error');
        reportError();
      }
    }

    void drawPages();
    return () => {
      disposed = true;
      renderTask?.cancel();
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {}).finally(() => worker?.terminate());
      } else {
        worker?.terminate();
      }
      container.replaceChildren();
    };
  }, [base64]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {status === 'ready' ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '4px 14px', background: colors.background, borderBottom: `1px solid ${colors.border}` }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: colors.text.secondary, fontSize: 13 }}>
            <FileText size={15} color={colors.text.secondary} /> {pageCount} trang
          </span>
          <button type="button" aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minHeight: 36, padding: '4px 11px', borderRadius: 8,
              border: `1px solid ${colors.border}`, background: colors.surface, color: colors.primary.dark, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            {zoomed ? <Minimize2 size={15} color={colors.primary.dark} /> : <Maximize2 size={15} color={colors.primary.dark} />}
            {zoomed ? 'Vừa màn hình' : 'Phóng to'}
          </button>
        </div>
      ) : null}
      <div role="region" aria-label="Bản hợp đồng PDF" aria-busy={status === 'loading'} tabIndex={0}
        style={{ flex: 1, minHeight: 0, overflow: 'auto', background: '#e8edea', padding: 10 }}>
        {status === 'loading' ? <p role="status" style={{ color: '#315d4f', textAlign: 'center' }}>Đang hiển thị hợp đồng…</p> : null}
        <div ref={pagesRef} style={{ display: 'grid', gap: 12, width: zoomed ? 820 : '100%', maxWidth: zoomed ? undefined : 760, margin: '0 auto' }} />
      </div>
    </div>
  );
}

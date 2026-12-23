import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  RenderTask,
} from 'pdfjs-dist/types/src/display/api';
import { AlertCircle, FileText, Loader2, RefreshCw } from 'lucide-react';
import { apiService } from '@/lib/api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  computePdfCanvasScale,
  formatSalarySlipPreviewTitle,
  isPdfRenderCancelledError,
  normalizeSalarySlipPreviewError,
  validateAndNormalizePdfBlob,
  type SalarySlipPreviewTarget,
} from '@/utils/salarySlipPreview';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface SalarySlipPdfPreviewModalProps {
  target: SalarySlipPreviewTarget | null;
  onClose: () => void;
}

export const SalarySlipPdfPreviewModal: React.FC<SalarySlipPdfPreviewModalProps> = ({
  target,
  onClose,
}) => {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isRenderingPages, setIsRenderingPages] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const isMountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const renderGenerationRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const activePdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const activeRenderTasksRef = useRef<RenderTask[]>([]);
  const canvasRefs = useRef<Array<HTMLCanvasElement | null>>([]);
  const viewerContainerRef = useRef<HTMLDivElement | null>(null);

  const cancelAllRenderTasks = useCallback(() => {
    renderGenerationRef.current += 1;
    const tasks = activeRenderTasksRef.current;
    activeRenderTasksRef.current = [];
    tasks.forEach((task) => {
      try {
        task.cancel();
      } catch {
        // Ignore already-completed render tasks
      }
    });
  }, []);

  const destroyPdfResources = useCallback(() => {
    cancelAllRenderTasks();

    if (loadingTaskRef.current) {
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      void task.destroy().catch(() => undefined);
    }

    if (activePdfDocRef.current) {
      const doc = activePdfDocRef.current;
      activePdfDocRef.current = null;
      void doc.cleanup().catch(() => undefined);
      void doc.loadingTask.destroy().catch(() => undefined);
    }

    canvasRefs.current.forEach((canvas) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    });
    canvasRefs.current = [];

    if (isMountedRef.current) {
      setPdfDoc(null);
      setPageCount(0);
      setIsRenderingPages(false);
    }
  }, [cancelAllRenderTasks]);

  const cancelInFlightFetch = useCallback(() => {
    requestIdRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      requestIdRef.current += 1;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      cancelAllRenderTasks();
      if (loadingTaskRef.current) {
        void loadingTaskRef.current.destroy().catch(() => undefined);
        loadingTaskRef.current = null;
      }
      if (activePdfDocRef.current) {
        const doc = activePdfDocRef.current;
        activePdfDocRef.current = null;
        void doc.cleanup().catch(() => undefined);
        void doc.loadingTask.destroy().catch(() => undefined);
      }
    };
  }, [cancelAllRenderTasks]);

  // Track available container width inside the modal so the PDF fits cleanly on all screen sizes
  useEffect(() => {
    if (!target) {
      setContainerWidth(0);
      return;
    }

    const element = viewerContainerRef.current;
    if (!element) {
      return;
    }

    const updateWidth = () => {
      const measured = Math.floor(element.clientWidth);
      if (measured > 0 && isMountedRef.current) {
        setContainerWidth((prev) => (prev === measured ? prev : measured));
      }
    };

    updateWidth();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }

    const observer = new ResizeObserver(() => {
      updateWidth();
    });
    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [target, pdfDoc, isLoading]);

  // Fetch authenticated salary slip PDF and parse with PDF.js
  useEffect(() => {
    cancelInFlightFetch();
    destroyPdfResources();
    setErrorMessage(null);

    if (!target || !target.userId) {
      setIsLoading(false);
      return;
    }

    const currentRequestId = requestIdRef.current + 1;
    requestIdRef.current = currentRequestId;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsLoading(true);

    const loadPdfDocument = async () => {
      let localLoadingTask: PDFDocumentLoadingTask | null = null;
      try {
        const rawBlob = await apiService.downloadSalarySlip(
          target.userId,
          target.month,
          target.year,
          { inline: true, preview: true },
          controller.signal
        );

        const validatedBlob = await validateAndNormalizePdfBlob(rawBlob);
        const arrayBuffer = await validatedBlob.arrayBuffer();

        if (
          !isMountedRef.current ||
          controller.signal.aborted ||
          requestIdRef.current !== currentRequestId
        ) {
          return;
        }

        localLoadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(arrayBuffer),
        });
        loadingTaskRef.current = localLoadingTask;

        const loadedDoc = await localLoadingTask.promise;

        if (
          !isMountedRef.current ||
          controller.signal.aborted ||
          requestIdRef.current !== currentRequestId
        ) {
          void loadedDoc.cleanup().catch(() => undefined);
          void loadedDoc.loadingTask.destroy().catch(() => undefined);
          return;
        }

        loadingTaskRef.current = null;
        activePdfDocRef.current = loadedDoc;
        setPdfDoc(loadedDoc);
        setPageCount(loadedDoc.numPages);
      } catch (err) {
        if (localLoadingTask) {
          void localLoadingTask.destroy().catch(() => undefined);
        }

        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }

        if (
          !isMountedRef.current ||
          requestIdRef.current !== currentRequestId
        ) {
          return;
        }

        setErrorMessage(normalizeSalarySlipPreviewError(err));
      } finally {
        if (requestIdRef.current === currentRequestId) {
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
          if (isMountedRef.current) {
            setIsLoading(false);
          }
        }
      }
    };

    void loadPdfDocument();

    return () => {
      controller.abort();
      destroyPdfResources();
    };
  }, [target, retryToken, cancelInFlightFetch, destroyPdfResources]);

  // Render parsed PDF pages directly onto clean white HTML canvases with HiDPI crispness
  useEffect(() => {
    if (!pdfDoc || pageCount <= 0 || containerWidth <= 0) {
      return;
    }

    cancelAllRenderTasks();
    const currentGeneration = renderGenerationRef.current;
    let isCancelled = false;
    setIsRenderingPages(true);

    const renderPages = async () => {
      try {
        const dpr = Math.min(window.devicePixelRatio || 1, 3);

        for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
          if (isCancelled || renderGenerationRef.current !== currentGeneration) {
            return;
          }

          const canvas = canvasRefs.current[pageNumber - 1];
          if (!canvas) {
            continue;
          }

          const page = await pdfDoc.getPage(pageNumber);
          if (isCancelled || renderGenerationRef.current !== currentGeneration) {
            return;
          }

          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = computePdfCanvasScale(
            baseViewport.width,
            containerWidth
          );
          const viewport = page.getViewport({ scale: fitScale });

          canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
          canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;

          const renderTask = page.render({
            canvas,
            viewport,
            transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
            background: 'rgb(255, 255, 255)',
          });

          activeRenderTasksRef.current.push(renderTask);
          await renderTask.promise;
        }
      } catch (err) {
        if (isCancelled || isPdfRenderCancelledError(err)) {
          return;
        }
        if (isMountedRef.current && renderGenerationRef.current === currentGeneration) {
          setErrorMessage('Failed to render the salary slip document.');
        }
      } finally {
        if (isMountedRef.current && renderGenerationRef.current === currentGeneration) {
          setIsRenderingPages(false);
        }
      }
    };

    void renderPages();

    return () => {
      isCancelled = true;
      cancelAllRenderTasks();
    };
  }, [pdfDoc, pageCount, containerWidth, cancelAllRenderTasks]);

  const handleClose = useCallback(() => {
    cancelInFlightFetch();
    destroyPdfResources();
    setErrorMessage(null);
    setIsLoading(false);
    onClose();
  }, [cancelInFlightFetch, destroyPdfResources, onClose]);

  const handleDialogOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        handleClose();
      }
    },
    [handleClose]
  );

  const handleRetry = useCallback(() => {
    setErrorMessage(null);
    setRetryToken((prev) => prev + 1);
  }, []);

  const titleText = target
    ? formatSalarySlipPreviewTitle(target.month, target.year)
    : 'Salary Slip Preview';

  const showSpinner = isLoading || (pageCount > 0 && isRenderingPages && !errorMessage);

  return (
    <Dialog open={Boolean(target)} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        className="w-[96vw] sm:max-w-[940px] max-h-[90vh] flex flex-col p-0 overflow-hidden !border-2 !border-[#000000] !rounded-3xl shadow-2xl bg-white dark:bg-slate-900 [&>button]:text-slate-900 dark:[&>button]:text-slate-100"
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          handleClose();
        }}
      >
        <DialogHeader className="!bg-[#bae6fd] !text-slate-900 !px-6 !py-4 !pr-14 !border-b-2 !border-[#000000] !w-full relative shrink-0 dark:!bg-slate-800 dark:!text-slate-100 dark:!border-slate-700">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-white/90 dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shadow-sm shrink-0">
              <FileText className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-lg sm:text-xl font-bold tracking-tight !text-slate-900 dark:!text-white truncate">
                {titleText}
              </DialogTitle>
              <DialogDescription className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300 mt-0.5 truncate">
                {target?.employeeName ? target.employeeName : 'Employee'}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="relative flex-1 min-h-[260px] w-full overflow-y-auto overflow-x-hidden bg-white p-2 sm:p-4">
          {showSpinner && (
            <div
              role="status"
              aria-live="polite"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-white"
            >
              <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
              <p className="text-sm font-semibold text-slate-700">
                Loading salary slip preview...
              </p>
            </div>
          )}

          {errorMessage ? (
            <div className="flex items-center justify-center min-h-[280px] p-4 bg-white">
              <div
                role="alert"
                className="max-w-md w-full rounded-2xl border border-red-200 bg-white p-6 text-center space-y-4"
              >
                <div className="mx-auto h-12 w-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center">
                  <AlertCircle className="h-6 w-6" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-bold text-slate-900">
                    Unable to Preview Salary Slip
                  </h3>
                  <p className="text-sm text-slate-600 break-words">
                    {errorMessage}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-3 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRetry}
                    className="rounded-xl font-semibold gap-2"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Retry
                  </Button>
                  <Button
                    type="button"
                    onClick={handleClose}
                    className="rounded-xl font-semibold bg-slate-900 hover:bg-slate-800 text-white"
                  >
                    Close
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={viewerContainerRef}
              className="w-full max-w-[880px] mx-auto flex flex-col items-center gap-3 bg-white"
            >
              {Array.from({ length: pageCount }, (_, index) => (
                <canvas
                  key={`${target?.slipId ?? 'slip'}-page-${index + 1}`}
                  ref={(el) => {
                    canvasRefs.current[index] = el;
                  }}
                  aria-label={`${titleText} Page ${index + 1}`}
                  className="block max-w-full bg-white"
                />
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default SalarySlipPdfPreviewModal;

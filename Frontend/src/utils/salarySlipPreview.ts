/**
 * Pure helper utilities for validating, scaling, and formatting Salary Slip PDF previews.
 */

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export interface SalarySlipPreviewTarget {
  slipId: string | number;
  userId: string;
  month: number;
  year: number;
  employeeName: string;
}

export function getSalarySlipMonthLabel(month: number): string {
  const index = Number(month) - 1;
  if (Number.isInteger(index) && index >= 0 && index < MONTH_NAMES.length) {
    return MONTH_NAMES[index];
  }
  return `Month ${month}`;
}

export function formatSalarySlipPreviewTitle(month: number, year: number): string {
  return `Salary Slip Preview – ${getSalarySlipMonthLabel(month)} ${year}`;
}

/**
 * Computes a fit-to-width rendering scale factor while preserving aspect ratio.
 */
export function computePdfCanvasScale(
  pageWidth: number,
  containerWidth: number
): number {
  if (!Number.isFinite(pageWidth) || pageWidth <= 0) {
    return 1;
  }
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return 1;
  }
  const rawScale = containerWidth / pageWidth;
  return Math.min(Math.max(rawScale, 0.25), 4);
}

export function isPdfRenderCancelledError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = 'name' in error ? String((error as { name?: unknown }).name) : '';
  const message =
    'message' in error ? String((error as { message?: unknown }).message) : '';
  return (
    name === 'RenderingCancelledException' ||
    name === 'AbortException' ||
    message.toLowerCase().includes('rendering cancelled')
  );
}

/**
 * Validates that a downloaded Blob is a non-empty, genuine PDF document
 * and normalizes binary MIME types to `application/pdf`.
 */
export async function validateAndNormalizePdfBlob(blob: Blob): Promise<Blob> {
  if (!blob || blob.size === 0) {
    throw new Error('Salary slip PDF is unavailable or empty.');
  }

  const normalizedMime = (blob.type || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (
    normalizedMime &&
    (normalizedMime.includes('application/json') ||
      normalizedMime.includes('text/html') ||
      normalizedMime.includes('text/plain'))
  ) {
    throw new Error('Server did not return a valid PDF document for this salary slip.');
  }

  if (typeof blob.slice === 'function') {
    const headerSlice = blob.slice(0, 5);
    const buffer = await headerSlice.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const headerText = String.fromCharCode(...bytes);

    if (headerText.startsWith('%PDF-')) {
      return normalizedMime === 'application/pdf'
        ? blob
        : new Blob([blob], { type: 'application/pdf' });
    }

    if (headerText.trim().startsWith('{') || headerText.trim().startsWith('<')) {
      throw new Error('Server returned an unexpected error document instead of a PDF.');
    }

    if (normalizedMime !== 'application/pdf') {
      throw new Error('Invalid salary slip PDF file format received from server.');
    }
  }

  return normalizedMime === 'application/pdf'
    ? blob
    : new Blob([blob], { type: 'application/pdf' });
}

export function normalizeSalarySlipPreviewError(error: unknown): string {
  let status: number | undefined;
  let message = '';

  if (error && typeof error === 'object') {
    if ('status' in error) {
      const parsed = Number((error as { status?: unknown }).status);
      if (Number.isFinite(parsed)) {
        status = parsed;
      }
    }
    if (
      'message' in error &&
      typeof (error as { message?: unknown }).message === 'string'
    ) {
      message = (error as { message: string }).message.trim();
    }
  } else if (typeof error === 'string') {
    message = error.trim();
  }

  if (message === '[object Object]') {
    message = '';
  }

  if (status === 401) {
    return message || 'Your session has expired. Please log in again to view this salary slip.';
  }
  if (status === 403) {
    return message || 'You do not have permission to view this employee’s salary slip.';
  }
  if (status === 404) {
    return message || 'Salary slip PDF is not available or has not been generated for this period.';
  }
  if (status === 422 || status === 400) {
    return message || 'Unable to load the selected salary slip due to invalid parameters.';
  }
  if (status !== undefined && status >= 500) {
    return message || 'Server error while loading the salary slip PDF. Please try again.';
  }

  return message || 'Unable to load salary slip PDF preview.';
}

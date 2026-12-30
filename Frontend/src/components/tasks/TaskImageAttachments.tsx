import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Download,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  ImageOff,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  AlertCircle,
} from 'lucide-react';
import { apiService, MAX_TASK_ATTACHMENTS_PER_REQUEST } from '@/lib/api';

export interface TemporaryTaskImage {
  id: string;
  file: File;
  previewUrl: string;
  name: string;
  size: number;
}

export interface TaskAttachmentItem {
  id: string;
  taskId?: number;
  attachmentId?: number;
  name: string;
  size?: number | null;
  mimeType?: string | null;
  previewUrl: string;
  source: 'local' | 'backend';
  storageType?: 'dedicated' | 'comment' | 'legacy';
  file?: File;
  commentId?: number;
  uploadedBy?: string;
  uploadedAt?: string;
  cacheVersion?: string;
  canDelete?: boolean;
  isUnavailable?: boolean;
  unavailableReason?: string;
}

export { MAX_TASK_ATTACHMENTS_PER_REQUEST };

export const ALLOWED_TASK_IMAGE_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
] as const;

export const ALLOWED_TASK_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;
export const ALLOWED_TASK_IMAGE_ACCEPT =
  '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';
export const MAX_TASK_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export function isAttachmentImageFile(
  mimeType?: string | null,
  fileName?: string | null,
  url?: string | null,
): boolean {
  const mime = (mimeType || '').toLowerCase().trim();
  if (mime.startsWith('image/')) return true;
  const target = (fileName || url || '').toLowerCase().split('?')[0];
  return ['.jpg', '.jpeg', '.png', '.webp', '.gif'].some((ext) => target.endsWith(ext));
}

function renderDocumentThumbnailIcon(
  mimeType?: string | null,
  fileName?: string | null,
  large = false,
): React.ReactNode {
  const mime = (mimeType || '').toLowerCase();
  const lower = (fileName || '').toLowerCase();
  const sizeClass = large ? 'h-12 w-12' : 'h-8 w-8';
  if (mime.includes('pdf') || lower.endsWith('.pdf')) {
    return <FileText className={`${sizeClass} text-red-500`} />;
  }
  if (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.xlsx')
  ) {
    return <FileSpreadsheet className={`${sizeClass} text-emerald-600`} />;
  }
  if (mime.includes('word') || lower.endsWith('.doc') || lower.endsWith('.docx')) {
    return <FileText className={`${sizeClass} text-blue-600`} />;
  }
  return <FileIcon className={`${sizeClass} text-slate-500 dark:text-slate-400`} />;
}

export function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isSupportedTaskImageFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  const lowerName = (file.name || '').toLowerCase();
  const hasAllowedExt = ALLOWED_TASK_IMAGE_EXTENSIONS.some((ext) =>
    lowerName.endsWith(ext),
  );
  if (!hasAllowedExt) return false;
  if (!mime) return true;
  return (ALLOWED_TASK_IMAGE_TYPES as readonly string[]).includes(mime);
}

export function getTaskImageValidationError(file: File): string | null {
  if (!isSupportedTaskImageFile(file)) {
    return `"${file.name}" is not a supported format (allowed: JPG, JPEG, PNG, WEBP).`;
  }
  if (file.size <= 0) {
    return `"${file.name}" is empty and cannot be attached.`;
  }
  if (file.size > MAX_TASK_IMAGE_SIZE_BYTES) {
    return `"${file.name}" exceeds the 5 MB limit.`;
  }
  return null;
}

export function validateTaskImageFiles(
  incomingFiles: FileList | File[],
  existingFiles: Array<Pick<File, 'name' | 'size' | 'lastModified'>> = [],
  options?: { maxBatchCount?: number },
): { validFiles: File[]; errors: string[] } {
  const maxBatchCount = options?.maxBatchCount ?? MAX_TASK_ATTACHMENTS_PER_REQUEST;
  const filesArray = Array.from(incomingFiles);
  const validFiles: File[] = [];
  const errors: string[] = [];
  let hitBatchLimit = false;

  filesArray.forEach((file) => {
    const validationError = getTaskImageValidationError(file);
    if (validationError) {
      errors.push(validationError);
      return;
    }

    const isDuplicate =
      existingFiles.some(
        (existing) =>
          existing.name === file.name &&
          existing.size === file.size &&
          existing.lastModified === file.lastModified,
      ) ||
      validFiles.some(
        (accepted) =>
          accepted.name === file.name &&
          accepted.size === file.size &&
          accepted.lastModified === file.lastModified,
      );

    if (isDuplicate) {
      errors.push(`"${file.name}" is already selected.`);
      return;
    }

    if (existingFiles.length + validFiles.length >= maxBatchCount) {
      hitBatchLimit = true;
      return;
    }

    validFiles.push(file);
  });

  if (hitBatchLimit) {
    errors.push(
      `Maximum ${maxBatchCount} files can be uploaded per request.`,
    );
  }

  return { validFiles, errors };
}

export function revokeTaskImages(images: TemporaryTaskImage[]): void {
  images.forEach((img) => {
    if (img.previewUrl) {
      URL.revokeObjectURL(img.previewUrl);
    }
  });
}

export function toTaskAttachmentItem(image: TemporaryTaskImage): TaskAttachmentItem {
  return {
    id: image.id,
    name: image.name,
    size: image.size,
    mimeType: image.file.type || undefined,
    previewUrl: image.previewUrl,
    source: 'local',
    file: image.file,
    canDelete: true,
  };
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename || 'task-image';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

export function downloadLocalTaskImage(image: TemporaryTaskImage): void {
  triggerBlobDownload(image.file, image.name || 'task-image');
}

function normalizeBlobMimeType(blob: Blob, fallbackMime?: string | null): Blob {
  if (blob.type && blob.type !== 'application/octet-stream') {
    return blob;
  }
  const cleanFallback = (fallbackMime || '').trim();
  if (!cleanFallback) {
    return blob;
  }
  return new Blob([blob], { type: cleanFallback });
}

export async function fetchAuthenticatedTaskCommentBlob(
  taskId: number,
  commentId: number,
  fallbackUrl?: string | null,
  fallbackMime?: string | null,
  signal?: AbortSignal,
): Promise<Blob> {
  try {
    const blob = await apiService.getTaskCommentFile(taskId, commentId, signal);
    return normalizeBlobMimeType(blob, fallbackMime);
  } catch (err: unknown) {
    if (signal?.aborted) {
      throw err;
    }
    const status =
      err && typeof err === 'object' && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : undefined;
    const trimmedFallback = (fallbackUrl || '').trim();
    const isSameFileEndpoint =
      trimmedFallback.endsWith(`/comments/${commentId}/file`) ||
      trimmedFallback.includes(`/comments/${commentId}/file?`);

    if (status === 404 && trimmedFallback && !trimmedFallback.startsWith('blob:') && !isSameFileEndpoint) {
      const fallbackBlob = await apiService.fetchTaskAttachmentBlob(trimmedFallback, signal);
      return normalizeBlobMimeType(fallbackBlob, fallbackMime);
    }
    throw err;
  }
}

export async function fetchAuthenticatedTaskAttachmentBlob(
  taskId: number,
  attachmentId: number,
  fallbackUrl?: string | null,
  fallbackMime?: string | null,
  signal?: AbortSignal,
): Promise<Blob> {
  const blob = await apiService.getTaskAttachmentFile(
    taskId,
    attachmentId,
    fallbackUrl,
    signal,
  );
  return normalizeBlobMimeType(blob, fallbackMime);
}

export async function downloadTaskAttachment(
  image: TaskAttachmentItem | TemporaryTaskImage,
): Promise<void> {
  if ('file' in image && image.file instanceof File) {
    triggerBlobDownload(image.file, image.name || 'task-attachment');
    return;
  }

  if ('isUnavailable' in image && image.isUnavailable) {
    throw new Error(
      image.unavailableReason ||
        'Original file is unavailable. Please ask the task creator to re-upload it.',
    );
  }

  if (!('source' in image)) {
    throw new Error('Unable to download unsaved attachment without a local file reference.');
  }

  if (image.source === 'backend' && image.taskId && image.attachmentId) {
    const blob = await fetchAuthenticatedTaskAttachmentBlob(
      image.taskId,
      image.attachmentId,
      image.previewUrl,
      image.mimeType,
    );
    triggerBlobDownload(blob, image.name || 'task-attachment');
    return;
  }

  if (image.source === 'backend' && image.taskId && image.commentId) {
    const blob = await fetchAuthenticatedTaskCommentBlob(
      image.taskId,
      image.commentId,
      image.previewUrl,
      image.mimeType,
    );
    triggerBlobDownload(blob, image.name || 'task-attachment');
    return;
  }

  const blob = await apiService.fetchTaskAttachmentBlob(image.previewUrl);
  triggerBlobDownload(
    normalizeBlobMimeType(blob, image.mimeType),
    image.name || 'task-attachment',
  );
}

function isLegacyOrMissingBackendSource(image: TaskAttachmentItem): boolean {
  if (image.isUnavailable) return true;
  if (image.source === 'backend' && image.taskId && image.attachmentId) {
    return Boolean(image.previewUrl?.trim().startsWith('blob:'));
  }
  if (image.source === 'backend' && image.taskId && image.commentId) {
    return Boolean(image.previewUrl?.trim().startsWith('blob:'));
  }
  if (!image.previewUrl || !image.previewUrl.trim()) return true;
  if (image.source === 'backend' && image.previewUrl.trim().startsWith('blob:')) {
    return true;
  }
  return false;
}

interface TaskAttachmentImageProps {
  image: TaskAttachmentItem;
  imgClassName?: string;
  compactFallback?: boolean;
  onUnavailable?: (reason: string) => void;
}

/**
 * Loads task attachment images with spinner state, authenticated blob fetching
 * for dedicated and legacy comment-backed files (never exposing JWT tokens in URLs),
 * document icons for non-image files, and an unavailable fallback placeholder.
 */
export const TaskAttachmentImage: React.FC<TaskAttachmentImageProps> = ({
  image,
  imgClassName = 'h-full w-full object-cover',
  compactFallback = false,
  onUnavailable,
}) => {
  const [src, setSrc] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const imgElementRef = useRef<HTMLImageElement | null>(null);
  const attemptedAuthFetchRef = useRef<boolean>(false);
  const blobUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;

  const isMissingSource = isLegacyOrMissingBackendSource(image);
  const isImage = isAttachmentImageFile(image.mimeType, image.name, image.previewUrl);
  const shouldFetchDedicatedFileAuth = Boolean(
    isImage && image.source === 'backend' && image.taskId && image.attachmentId && !isMissingSource,
  );
  const shouldFetchCommentFileAuth = Boolean(
    isImage &&
      !shouldFetchDedicatedFileAuth &&
      image.source === 'backend' &&
      image.taskId &&
      image.commentId &&
      !isMissingSource,
  );

  useEffect(() => {
    abortRef.current?.abort();
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    attemptedAuthFetchRef.current = false;

    if (!isImage) {
      setSrc('');
      setIsLoading(false);
      setErrorText(null);
      return;
    }

    if (isMissingSource) {
      const reason =
        image.unavailableReason ||
        'Original image is unavailable. Ask the task creator to re-upload it.';
      setSrc('');
      setIsLoading(false);
      setErrorText(reason);
      onUnavailableRef.current?.(reason);
      return;
    }

    if (image.source === 'local') {
      if (!image.previewUrl || !image.previewUrl.trim()) {
        const reason = 'Local preview URL is unavailable.';
        setSrc('');
        setIsLoading(false);
        setErrorText(reason);
        onUnavailableRef.current?.(reason);
        return;
      }
      setSrc(image.previewUrl);
      setIsLoading(true);
      setErrorText(null);
      return;
    }

    if (shouldFetchDedicatedFileAuth && image.taskId && image.attachmentId) {
      attemptedAuthFetchRef.current = true;
      setSrc('');
      setIsLoading(true);
      setErrorText(null);

      const controller = new AbortController();
      abortRef.current = controller;

      fetchAuthenticatedTaskAttachmentBlob(
        image.taskId,
        image.attachmentId,
        image.previewUrl,
        image.mimeType,
        controller.signal,
      )
        .then((blob) => {
          if (controller.signal.aborted) return;
          const resolvedMime = (blob.type || image.mimeType || '').toLowerCase();
          if (resolvedMime && !resolvedMime.startsWith('image/')) {
            throw new Error('Attachment preview is only supported for image formats.');
          }
          const objectUrl = URL.createObjectURL(blob);
          blobUrlRef.current = objectUrl;
          setSrc(objectUrl);
          setErrorText(null);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          const reason =
            err instanceof Error && err.message
              ? err.message
              : 'Unable to load attachment image.';
          setIsLoading(false);
          setErrorText(reason);
          setSrc('');
          onUnavailableRef.current?.(reason);
        });

      return () => {
        controller.abort();
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
          blobUrlRef.current = null;
        }
      };
    }

    if (shouldFetchCommentFileAuth && image.taskId && image.commentId) {
      attemptedAuthFetchRef.current = true;
      setSrc('');
      setIsLoading(true);
      setErrorText(null);

      const controller = new AbortController();
      abortRef.current = controller;

      fetchAuthenticatedTaskCommentBlob(
        image.taskId,
        image.commentId,
        image.previewUrl,
        image.mimeType,
        controller.signal,
      )
        .then((blob) => {
          if (controller.signal.aborted) return;
          const resolvedMime = (blob.type || image.mimeType || '').toLowerCase();
          if (resolvedMime && !resolvedMime.startsWith('image/')) {
            throw new Error('Attachment is not a supported image format.');
          }
          const objectUrl = URL.createObjectURL(blob);
          blobUrlRef.current = objectUrl;
          setSrc(objectUrl);
          setErrorText(null);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          const reason =
            err instanceof Error && err.message
              ? err.message
              : 'Unable to load attachment image.';
          setIsLoading(false);
          setErrorText(reason);
          setSrc('');
          onUnavailableRef.current?.(reason);
        });

      return () => {
        controller.abort();
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
          blobUrlRef.current = null;
        }
      };
    }

    const resolved = apiService.resolveFileUrl(image.previewUrl);
    setSrc(resolved);
    setIsLoading(true);
    setErrorText(null);

    return () => {
      abortRef.current?.abort();
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, [
    image.id,
    image.taskId,
    image.attachmentId,
    image.commentId,
    image.previewUrl,
    image.mimeType,
    image.size,
    image.name,
    image.cacheVersion,
    image.source,
    isImage,
    isMissingSource,
    shouldFetchDedicatedFileAuth,
    shouldFetchCommentFileAuth,
    image.unavailableReason,
  ]);

  const handleImageError = async () => {
    if (image.source === 'local' || attemptedAuthFetchRef.current) {
      const reason =
        image.unavailableReason ||
        'Image could not be loaded. It may have been deleted or expired.';
      setIsLoading(false);
      setErrorText(reason);
      onUnavailable?.(reason);
      return;
    }

    attemptedAuthFetchRef.current = true;
    setIsLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const blob = await apiService.fetchTaskAttachmentBlob(
        image.previewUrl,
        controller.signal,
      );
      if (controller.signal.aborted) return;

      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
      const objectUrl = URL.createObjectURL(blob);
      blobUrlRef.current = objectUrl;
      setSrc(objectUrl);
      setErrorText(null);
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      const reason =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to load attachment image.';
      setIsLoading(false);
      setErrorText(reason);
      setSrc('');
      onUnavailable?.(reason);
    }
  };

  useEffect(() => {
    const el = imgElementRef.current;
    if (src && el && el.complete && el.naturalWidth > 0) {
      setIsLoading(false);
    }
  }, [src]);

  if (!isImage) {
    const extLabel = image.name.includes('.')
      ? image.name.split('.').pop()?.toUpperCase() || 'FILE'
      : 'FILE';
    return (
      <div
        className={`flex flex-col items-center justify-center text-center bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 ${
          compactFallback
            ? 'h-full w-full p-2 gap-1.5'
            : 'w-full min-h-[220px] p-6 gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800'
        }`}
      >
        {renderDocumentThumbnailIcon(image.mimeType, image.name, !compactFallback)}
        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700">
          {extLabel}
        </span>
        {!compactFallback && (
          <p className="text-xs text-muted-foreground max-w-md">
            Preview is only available for image attachments. Use Download to open this file.
          </p>
        )}
      </div>
    );
  }

  if (errorText || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center text-center bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 ${
          compactFallback ? 'h-full w-full p-2 gap-1' : 'w-full min-h-[220px] p-6 gap-2 rounded-xl border border-slate-200 dark:border-slate-800'
        }`}
      >
        <ImageOff className={compactFallback ? 'h-5 w-5 text-slate-400' : 'h-10 w-10 text-slate-400'} />
        <p className={compactFallback ? 'text-[11px] font-medium leading-tight' : 'text-sm font-semibold text-slate-700 dark:text-slate-300'}>
          Image unavailable
        </p>
        {!compactFallback && (
          <p className="text-xs text-muted-foreground max-w-md">{errorText}</p>
        )}
      </div>
    );
  }

  return (
    <div className="relative h-full w-full flex items-center justify-center">
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100/80 dark:bg-slate-900/70 z-10">
          <Loader2 className="h-5 w-5 animate-spin text-violet-600" />
        </div>
      )}
      <img
        ref={imgElementRef}
        src={src}
        alt={image.name}
        onLoad={() => setIsLoading(false)}
        onError={handleImageError}
        className={`${imgClassName} transition-opacity duration-200 ${
          isLoading ? 'opacity-0' : 'opacity-100'
        }`}
      />
    </div>
  );
};

interface TaskImageUploadSectionProps {
  images: TemporaryTaskImage[];
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveImage: (id: string) => void;
  onPreviewImage: (image: TemporaryTaskImage) => void;
  errorMessage?: string | null;
  inputId?: string;
  title?: string;
  hintText?: string;
  showUploadButton?: boolean;
  disabled?: boolean;
  existingImages?: TaskAttachmentItem[];
  isLoadingExisting?: boolean;
  pendingDeleteIds?: string[];
  downloadingImageId?: string | null;
  uploadProgress?: { completed: number; total: number; phaseLabel?: string } | null;
  reloadAction?: { label: string; onClick: () => void; isLoading?: boolean } | null;
  onPreviewExisting?: (image: TaskAttachmentItem) => void;
  onDownloadExisting?: (image: TaskAttachmentItem) => void;
  onRequestDeleteExisting?: (image: TaskAttachmentItem) => void;
  onUndoDeleteExisting?: (imageId: string) => void;
}

export const TaskImageUploadSection: React.FC<TaskImageUploadSectionProps> = ({
  images,
  onAddFiles,
  onRemoveImage,
  onPreviewImage,
  errorMessage,
  inputId = 'task-image-upload',
  title = 'Attachments / Upload Images',
  hintText = 'Supports JPG, JPEG, PNG, WEBP (max 15 files per request · 5 MB per file)',
  showUploadButton = false,
  disabled = false,
  existingImages = [],
  isLoadingExisting = false,
  pendingDeleteIds = [],
  downloadingImageId = null,
  uploadProgress = null,
  reloadAction = null,
  onPreviewExisting,
  onDownloadExisting,
  onRequestDeleteExisting,
  onUndoDeleteExisting,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [existingUnavailableMap, setExistingUnavailableMap] = useState<Record<string, string>>({});

  const pendingDeleteSet = new Set(pendingDeleteIds);
  const activeExistingCount = existingImages.filter((img) => !pendingDeleteSet.has(img.id)).length;
  const totalActiveCount = activeExistingCount + images.length;

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (!disabled && e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  return (
    <div className="space-y-2.5 min-w-0">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Label
          htmlFor={inputId}
          className="text-sm font-semibold flex items-center gap-2"
        >
          <ImageIcon className="h-4 w-4 text-violet-600 shrink-0" />
          <span>{title}</span>
          <span className="text-xs font-normal text-muted-foreground">
            (Optional)
          </span>
        </Label>
        <div className="flex items-center gap-2 flex-wrap">
          {totalActiveCount > 0 && (
            <Badge
              variant="secondary"
              className="text-[11px] bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300 border-0"
            >
              {totalActiveCount} {existingImages.length > 0 ? 'attached' : 'selected'}
            </Badge>
          )}
          {pendingDeleteIds.length > 0 && (
            <Badge
              variant="secondary"
              className="text-[11px] bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 border-0"
            >
              {pendingDeleteIds.length} marked for deletion
            </Badge>
          )}
          {showUploadButton && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => inputRef.current?.click()}
              className="h-8 text-xs gap-1.5 border-2 rounded-lg"
            >
              <Upload className="h-3.5 w-3.5 text-violet-600" />
              Upload Images
            </Button>
          )}
        </div>
      </div>

      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        onClick={() => {
          if (!disabled) inputRef.current?.click();
        }}
        onKeyDown={(e) => {
          if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed p-4 text-center transition-all ${
          disabled
            ? 'opacity-60 cursor-not-allowed border-slate-200 dark:border-slate-800 bg-slate-50/40'
            : isDragging
              ? 'cursor-pointer border-violet-600 bg-violet-50/70 dark:bg-violet-950/30'
              : errorMessage
                ? 'cursor-pointer border-red-400 bg-red-50/30 dark:bg-red-950/10 hover:border-red-500'
                : 'cursor-pointer border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 hover:border-violet-400 hover:bg-violet-50/30 dark:hover:bg-violet-950/20'
        }`}
      >
        <input
          id={inputId}
          ref={inputRef}
          type="file"
          multiple
          disabled={disabled}
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />
        <div className="flex flex-col items-center justify-center gap-1.5">
          <div className="h-9 w-9 rounded-full bg-violet-100 dark:bg-violet-900/40 text-violet-600 dark:text-violet-400 flex items-center justify-center">
            <Upload className="h-4 w-4" />
          </div>
          <p className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200">
            Drag &amp; drop images here, or{' '}
            <span className="text-violet-600 dark:text-violet-400 font-semibold underline underline-offset-2">
              browse files
            </span>
          </p>
          <p className="text-[11px] text-muted-foreground">{hintText}</p>
        </div>
      </div>

      {uploadProgress && uploadProgress.total > 0 && (
        <div className="rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/80 dark:bg-blue-950/30 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-blue-700 dark:text-blue-300">
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {uploadProgress.phaseLabel || 'Processing attachments...'}
            </span>
            <span>
              {uploadProgress.completed}/{uploadProgress.total}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-blue-200/70 dark:bg-blue-900/60 overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all duration-200"
              style={{
                width: `${Math.min(
                  100,
                  Math.round((uploadProgress.completed / uploadProgress.total) * 100),
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50/80 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">{errorMessage}</span>
          </div>
          {reloadAction && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={reloadAction.isLoading}
              onClick={reloadAction.onClick}
              className="h-7 px-2 text-[11px] shrink-0 gap-1 border-red-300 dark:border-red-800"
            >
              <RefreshCw
                className={`h-3 w-3 ${reloadAction.isLoading ? 'animate-spin' : ''}`}
              />
              {reloadAction.label}
            </Button>
          )}
        </div>
      )}

      {isLoadingExisting && existingImages.length === 0 && (
        <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
          <span>Loading existing task attachments...</span>
        </div>
      )}

      {(existingImages.length > 0 || images.length > 0) && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1">
          {existingImages.map((img) => {
            const isMarkedForDelete = pendingDeleteSet.has(img.id);
            const unavailableReason =
              img.unavailableReason || existingUnavailableMap[img.id];
            const isUnavailable = Boolean(
              img.isUnavailable ||
                unavailableReason ||
                isLegacyOrMissingBackendSource(img),
            );
            const enrichedImg: TaskAttachmentItem = unavailableReason
              ? { ...img, isUnavailable: true, unavailableReason }
              : img;
            const sizeText = formatFileSize(img.size);
            const isDownloading = downloadingImageId === img.id;

            return (
              <div
                key={img.id}
                className={`group relative rounded-xl border-2 bg-white dark:bg-slate-900 overflow-hidden shadow-sm flex flex-col min-w-0 transition-opacity ${
                  isMarkedForDelete
                    ? 'border-red-300 dark:border-red-800 opacity-60'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div
                  className="relative aspect-square w-full bg-slate-100 dark:bg-slate-800 overflow-hidden cursor-pointer"
                  onClick={() => onPreviewExisting?.(enrichedImg)}
                >
                  <TaskAttachmentImage
                    image={enrichedImg}
                    compactFallback
                    imgClassName="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    onUnavailable={(reason) =>
                      setExistingUnavailableMap((prev) =>
                        prev[img.id] === reason
                          ? prev
                          : { ...prev, [img.id]: reason },
                      )
                    }
                  />
                  <span
                    className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide shadow-sm ${
                      isMarkedForDelete
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-900/75 text-white'
                    }`}
                  >
                    {isMarkedForDelete ? 'Will delete' : 'Saved'}
                  </span>
                </div>

                <div className="p-2 flex flex-col gap-1.5 min-w-0">
                  <p
                    className={`text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate ${
                      isMarkedForDelete ? 'line-through' : ''
                    }`}
                    title={img.name}
                  >
                    {img.name}
                  </p>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] text-muted-foreground truncate">
                      {isUnavailable
                        ? 'Unavailable'
                        : sizeText || 'Uploaded'}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => onPreviewExisting?.(enrichedImg)}
                        className="h-6 w-6 rounded-md text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-950/50"
                        title="Preview image"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={isUnavailable || isDownloading}
                        onClick={() => onDownloadExisting?.(enrichedImg)}
                        className="h-6 w-6 rounded-md text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 disabled:opacity-40"
                        title={
                          isUnavailable
                            ? 'Download unavailable'
                            : 'Download image'
                        }
                      >
                        {isDownloading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      {img.canDelete &&
                        (isMarkedForDelete ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            disabled={disabled}
                            onClick={() => onUndoDeleteExisting?.(img.id)}
                            className="h-6 w-6 rounded-md text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/50"
                            title="Undo deletion"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            disabled={disabled}
                            onClick={() => onRequestDeleteExisting?.(enrichedImg)}
                            className="h-6 w-6 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50"
                            title="Mark image for deletion"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {images.map((img) => (
            <div
              key={img.id}
              className="group relative rounded-xl border-2 border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm flex flex-col min-w-0"
            >
              <div
                className="relative aspect-square w-full bg-slate-100 dark:bg-slate-800 overflow-hidden cursor-pointer"
                onClick={() => onPreviewImage(img)}
              >
                <TaskAttachmentImage
                  image={toTaskAttachmentItem(img)}
                  compactFallback
                  imgClassName="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
                {existingImages.length > 0 && (
                  <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide bg-emerald-600 text-white shadow-sm">
                    New
                  </span>
                )}
              </div>

              <div className="p-2 flex flex-col gap-1.5 min-w-0">
                <p
                  className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate"
                  title={img.name}
                >
                  {img.name}
                </p>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] text-muted-foreground">
                    {formatFileSize(img.size)}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => onPreviewImage(img)}
                      className="h-6 w-6 rounded-md text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-950/50"
                      title="Preview image"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => downloadLocalTaskImage(img)}
                      className="h-6 w-6 rounded-md text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50"
                      title="Download image"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={disabled}
                      onClick={() => onRemoveImage(img.id)}
                      className="h-6 w-6 rounded-md text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50"
                      title="Remove image"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface TaskDetailsImagesSectionProps {
  images: TaskAttachmentItem[];
  isLoading?: boolean;
  isUploading?: boolean;
  errorMessage?: string | null;
  retryNotice?: {
    message: string;
    isRetrying?: boolean;
    onRetry: () => void;
  } | null;
  canUpload?: boolean;
  deletingImageId?: string | null;
  downloadingImageId?: string | null;
  onAddFiles?: (files: FileList | File[]) => void;
  onPreviewImage: (image: TaskAttachmentItem) => void;
  onDownloadImage: (image: TaskAttachmentItem) => void;
  onDeleteImage?: (image: TaskAttachmentItem) => void;
}

export const TaskDetailsImagesSection: React.FC<TaskDetailsImagesSectionProps> = ({
  images,
  isLoading = false,
  isUploading = false,
  errorMessage = null,
  retryNotice = null,
  canUpload = false,
  deletingImageId = null,
  downloadingImageId = null,
  onAddFiles,
  onPreviewImage,
  onDownloadImage,
  onDeleteImage,
}) => {
  const detailsUploadInputRef = useRef<HTMLInputElement | null>(null);
  const [unavailableMap, setUnavailableMap] = useState<Record<string, string>>({});

  if (images.length === 0 && !isLoading && !errorMessage && !retryNotice && !canUpload) {
    return null;
  }

  return (
    <div
      className="p-4 rounded-lg bg-gradient-to-r from-slate-50 to-gray-50 dark:from-slate-900 dark:to-gray-900 border-2 border-[#000000] min-w-0 overflow-hidden space-y-3"
      onDragOver={(e) => {
        if (canUpload && onAddFiles && !isUploading) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        if (canUpload && onAddFiles && !isUploading && e.dataTransfer?.files?.length) {
          e.preventDefault();
          e.stopPropagation();
          onAddFiles(e.dataTransfer.files);
        }
      }}
    >
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h4 className="font-semibold flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shrink-0">
            <ImageIcon className="h-4 w-4 text-white" />
          </div>
          <span>Attachments</span>
          <Badge variant="secondary" className="text-[11px]">
            {images.length}
          </Badge>
        </h4>

        <div className="flex items-center gap-2 flex-wrap">
          {canUpload && onAddFiles && (
            <>
              <input
                ref={detailsUploadInputRef}
                type="file"
                multiple
                accept={ALLOWED_TASK_IMAGE_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onAddFiles(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isUploading}
                onClick={() => detailsUploadInputRef.current?.click()}
                className="h-8 text-xs gap-1.5"
              >
                {isUploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {isUploading ? 'Uploading...' : 'Upload Images'}
              </Button>
            </>
          )}
        </div>
      </div>

      {retryNotice && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">{retryNotice.message}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={retryNotice.isRetrying}
            onClick={retryNotice.onRetry}
            className="h-7 px-2.5 text-[11px] shrink-0 gap-1.5 border-amber-400 dark:border-amber-700"
          >
            {retryNotice.isRetrying ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            {retryNotice.isRetrying ? 'Retrying...' : 'Retry Upload'}
          </Button>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50/80 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span className="min-w-0 break-words">{errorMessage}</span>
        </div>
      )}

      {isLoading && images.length === 0 ? (
        <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
          <span>Loading task attachments...</span>
        </div>
      ) : images.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No image attachments uploaded for this task yet.
        </p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {images.map((img) => {
            const unavailableReason =
              img.unavailableReason || unavailableMap[img.id];
            const isUnavailable = Boolean(
              img.isUnavailable ||
                unavailableReason ||
                isLegacyOrMissingBackendSource(img),
            );
            const sizeText = formatFileSize(img.size);
            const isDeleting = deletingImageId === img.id;
            const isDownloading = downloadingImageId === img.id;

            const enrichedImg: TaskAttachmentItem = unavailableReason
              ? { ...img, isUnavailable: true, unavailableReason }
              : img;

            const isLegacyRecord =
              img.storageType === 'comment' || img.storageType === 'legacy';

            return (
              <div
                key={img.id}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 overflow-hidden shadow-sm flex flex-col min-w-0"
              >
                <div
                  className="relative aspect-video w-full bg-slate-100 dark:bg-slate-800 overflow-hidden cursor-pointer"
                  onClick={() => onPreviewImage(enrichedImg)}
                >
                  <TaskAttachmentImage
                    image={enrichedImg}
                    compactFallback
                    imgClassName="h-full w-full object-cover hover:scale-105 transition-transform duration-200"
                    onUnavailable={(reason) =>
                      setUnavailableMap((prev) =>
                        prev[img.id] === reason
                          ? prev
                          : { ...prev, [img.id]: reason },
                      )
                    }
                  />
                  {isLegacyRecord && (
                    <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide bg-slate-900/75 text-white shadow-sm">
                      Legacy
                    </span>
                  )}
                </div>
                <div className="p-2.5 flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0 flex-1">
                    <p
                      className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate"
                      title={img.name}
                    >
                      {img.name}
                    </p>
                    <p className="text-[10px] text-muted-foreground truncate">
                      {isUnavailable
                        ? 'File unavailable'
                        : [sizeText, img.uploadedBy].filter(Boolean).join(' · ') || 'Task attachment'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => onPreviewImage(enrichedImg)}
                      className="h-7 w-7 rounded-lg"
                      title="Preview image"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={isUnavailable || isDownloading}
                      onClick={() => onDownloadImage(enrichedImg)}
                      className="h-7 w-7 rounded-lg text-emerald-600 hover:text-emerald-700 disabled:opacity-40"
                      title={
                        isUnavailable
                          ? 'Download unavailable (file missing)'
                          : 'Download image'
                      }
                    >
                      {isDownloading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                    </Button>
                    {img.canDelete && onDeleteImage && (
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        disabled={isDeleting}
                        onClick={() => onDeleteImage(enrichedImg)}
                        className="h-7 w-7 rounded-lg text-red-600 hover:text-red-700"
                        title="Delete attachment"
                      >
                        {isDeleting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface TaskImagePreviewDialogProps {
  image: TaskAttachmentItem | null;
  isDownloading?: boolean;
  onDownload?: (image: TaskAttachmentItem) => void;
  onClose: () => void;
}

export const TaskImagePreviewDialog: React.FC<TaskImagePreviewDialogProps> = ({
  image,
  isDownloading = false,
  onDownload,
  onClose,
}) => {
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);

  useEffect(() => {
    setUnavailableReason(image?.unavailableReason || null);
  }, [image?.id, image?.unavailableReason]);

  const sizeText = formatFileSize(image?.size);
  const isUnavailable = Boolean(
    image &&
      (image.isUnavailable ||
        unavailableReason ||
        isLegacyOrMissingBackendSource(image)),
  );

  const metaParts: string[] = [];
  if (sizeText) metaParts.push(sizeText);
  if (image?.source === 'local') {
    metaParts.push('Ready to upload');
  } else if (image?.uploadedBy) {
    metaParts.push(`Uploaded by ${image.uploadedBy}`);
  } else if (image) {
    metaParts.push('Task attachment');
  }

  return (
    <Dialog open={Boolean(image)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="!flex flex-col w-[calc(100vw-2rem)] max-w-2xl max-h-[90vh] overflow-hidden p-0 gap-0">
        <DialogHeader className="shrink-0 !pr-14">
          <DialogTitle className="flex items-center gap-2 min-w-0">
            <ImageIcon className="h-5 w-5 text-violet-600 shrink-0" />
            <span className="truncate">{image?.name || 'Image Preview'}</span>
          </DialogTitle>
          {image && (
            <DialogDescription>{metaParts.join(' · ')}</DialogDescription>
          )}
        </DialogHeader>

        {image && (
          <div className="flex-1 min-w-0 overflow-auto p-6 bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
            <TaskAttachmentImage
              image={image}
              imgClassName="max-h-[60vh] w-auto max-w-full rounded-xl border border-slate-200 dark:border-slate-800 object-contain shadow-md"
              onUnavailable={(reason) => setUnavailableReason(reason)}
            />
          </div>
        )}

        <DialogFooter className="dialog-footer shrink-0">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          {image && (
            <Button
              type="button"
              disabled={isUnavailable || isDownloading}
              onClick={() => {
                if (onDownload) {
                  onDownload(image);
                } else {
                  downloadTaskAttachment(image).catch(() => {});
                }
              }}
              className="gap-2"
            >
              {isDownloading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {isDownloading ? 'Downloading...' : 'Download'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

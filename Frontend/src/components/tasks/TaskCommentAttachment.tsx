import React, { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Loader2,
} from 'lucide-react';
import { toast } from '@/hooks/use-toast';
import type { TaskCommentOut } from '@/lib/api';
import {
  TaskAttachmentImage,
  TaskAttachmentItem,
  downloadTaskAttachment,
  formatFileSize,
} from './TaskImageAttachments';

interface TaskCommentAttachmentProps {
  taskId: number;
  comment: TaskCommentOut;
  isOwnComment: boolean;
  onPreviewImage: (image: TaskAttachmentItem) => void;
}

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;
const IMAGE_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'] as const;

function isImageCommentAttachment(comment: TaskCommentOut): boolean {
  const mime = (comment.file_type || '').toLowerCase();
  if ((IMAGE_MIME_TYPES as readonly string[]).includes(mime)) return true;
  const target = (comment.file_name || comment.file_url || '').toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => target.endsWith(ext));
}

export const TaskCommentAttachment: React.FC<TaskCommentAttachmentProps> = ({
  taskId,
  comment,
  isOwnComment,
  onPreviewImage,
}) => {
  const [isDownloading, setIsDownloading] = useState(false);

  const isImage = useMemo(() => isImageCommentAttachment(comment), [comment]);
  const attachmentName =
    comment.file_name?.trim() || `attachment-${comment.id}`;
  const rawUrl = (comment.file_url || '').trim();
  const isDeadBlob = rawUrl.startsWith('blob:');

  const attachmentItem = useMemo<TaskAttachmentItem>(
    () => ({
      id: `discussion-att-${comment.id}`,
      taskId,
      commentId: comment.id,
      name: attachmentName,
      size: comment.file_size ?? null,
      mimeType: comment.file_type ?? null,
      previewUrl: rawUrl,
      source: 'backend',
      uploadedBy: comment.user_name,
      uploadedAt: comment.created_at,
      cacheVersion: comment.updated_at || comment.created_at,
      isUnavailable: isDeadBlob,
      unavailableReason: isDeadBlob
        ? 'Original file was stored only locally in the creator browser.'
        : undefined,
    }),
    [
      attachmentName,
      comment.created_at,
      comment.file_size,
      comment.file_type,
      comment.id,
      comment.updated_at,
      comment.user_name,
      isDeadBlob,
      rawUrl,
      taskId,
    ],
  );

  const handleDownload = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      await downloadTaskAttachment(attachmentItem);
    } catch (err: unknown) {
      toast({
        title: 'Download Failed',
        description:
          err instanceof Error && err.message
            ? err.message
            : 'Unable to download this comment attachment.',
        variant: 'destructive',
      });
    } finally {
      setIsDownloading(false);
    }
  };

  if (isImage) {
    return (
      <div
        className={`flex flex-col gap-1.5 p-2 rounded-lg mb-2 max-w-full min-w-0 ${
          isOwnComment
            ? 'bg-white/10'
            : 'bg-slate-100 dark:bg-slate-700'
        }`}
      >
        <button
          type="button"
          onClick={() => onPreviewImage(attachmentItem)}
          className="relative group/img rounded-lg overflow-hidden max-w-[200px] min-h-[100px] max-h-[200px] bg-slate-200/50 dark:bg-slate-800/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          title={`Preview ${attachmentName}`}
        >
          <TaskAttachmentImage
            image={attachmentItem}
            imgClassName="max-w-[200px] max-h-[200px] w-full rounded-lg object-cover"
            compactFallback
          />
          <span className="pointer-events-none absolute inset-0 bg-black/0 group-hover/img:bg-black/25 transition-colors flex items-center justify-center">
            <Eye className="h-5 w-5 text-white opacity-0 group-hover/img:opacity-100 transition-opacity" />
          </span>
        </button>
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span
            className={`text-xs truncate min-w-0 flex-1 ${
              isOwnComment
                ? 'text-white/85'
                : 'text-slate-600 dark:text-slate-300'
            }`}
            title={attachmentName}
          >
            {attachmentName}
          </span>
          <button
            type="button"
            onClick={handleDownload}
            disabled={isDownloading || isDeadBlob}
            className={`p-1 rounded transition-colors shrink-0 disabled:opacity-50 ${
              isOwnComment
                ? 'text-white/90 hover:bg-white/20'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600'
            }`}
            title={`Download ${attachmentName}`}
          >
            {isDownloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
    );
  }

  const fileTypeLower = (comment.file_type || '').toLowerCase();
  const fileNameLower = attachmentName.toLowerCase();
  const sizeLabel = formatFileSize(comment.file_size);

  const renderFileIcon = () => {
    if (fileTypeLower.includes('pdf') || fileNameLower.endsWith('.pdf')) {
      return (
        <FileText
          className={`h-5 w-5 shrink-0 ${isOwnComment ? 'text-white' : 'text-red-500'}`}
        />
      );
    }
    if (
      fileTypeLower.includes('spreadsheet') ||
      fileTypeLower.includes('excel') ||
      fileNameLower.endsWith('.csv') ||
      fileNameLower.endsWith('.xls') ||
      fileNameLower.endsWith('.xlsx')
    ) {
      return (
        <FileSpreadsheet
          className={`h-5 w-5 shrink-0 ${isOwnComment ? 'text-white' : 'text-green-500'}`}
        />
      );
    }
    if (
      fileTypeLower.includes('word') ||
      fileNameLower.endsWith('.doc') ||
      fileNameLower.endsWith('.docx')
    ) {
      return (
        <FileText
          className={`h-5 w-5 shrink-0 ${isOwnComment ? 'text-white' : 'text-blue-500'}`}
        />
      );
    }
    return (
      <FileIcon
        className={`h-5 w-5 shrink-0 ${isOwnComment ? 'text-white' : 'text-slate-500'}`}
      />
    );
  };

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={isDownloading || isDeadBlob}
      className={`w-full text-left flex items-center gap-2 p-2 rounded-lg mb-2 transition-colors max-w-full min-w-0 disabled:opacity-60 ${
        isOwnComment
          ? 'bg-white/10 hover:bg-white/20'
          : 'bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600'
      }`}
      title={`Download ${attachmentName}`}
    >
      {renderFileIcon()}
      <div className="flex-1 min-w-0">
        <p
          className={`text-sm font-medium truncate ${
            isOwnComment ? 'text-white' : 'text-slate-800 dark:text-slate-200'
          }`}
        >
          {attachmentName}
        </p>
        {sizeLabel && (
          <p
            className={`text-xs ${
              isOwnComment ? 'text-white/70' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {sizeLabel}
          </p>
        )}
      </div>
      {isDownloading ? (
        <Loader2
          className={`h-4 w-4 shrink-0 animate-spin ${
            isOwnComment ? 'text-white/80' : 'text-slate-500'
          }`}
        />
      ) : (
        <Download
          className={`h-4 w-4 shrink-0 ${
            isOwnComment ? 'text-white/70' : 'text-slate-400'
          }`}
        />
      )}
    </button>
  );
};

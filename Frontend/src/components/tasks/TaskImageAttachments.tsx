import React, { useRef, useState } from 'react';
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
  Image as ImageIcon,
  Trash2,
  Upload,
  AlertCircle,
} from 'lucide-react';

export interface TemporaryTaskImage {
  id: string;
  file: File;
  previewUrl: string;
  name: string;
  size: number;
}

export const ALLOWED_TASK_IMAGE_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
] as const;

export const ALLOWED_TASK_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;
export const MAX_TASK_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export function formatFileSize(bytes: number): string {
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

export function revokeTaskImages(images: TemporaryTaskImage[]): void {
  images.forEach((img) => {
    if (img.previewUrl) {
      URL.revokeObjectURL(img.previewUrl);
    }
  });
}

export function downloadLocalTaskImage(image: TemporaryTaskImage): void {
  const objectUrl = URL.createObjectURL(image.file);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = image.name || 'task-image';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

interface TaskImageUploadSectionProps {
  images: TemporaryTaskImage[];
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveImage: (id: string) => void;
  onPreviewImage: (image: TemporaryTaskImage) => void;
  errorMessage?: string | null;
}

export const TaskImageUploadSection: React.FC<TaskImageUploadSectionProps> = ({
  images,
  onAddFiles,
  onRemoveImage,
  onPreviewImage,
  errorMessage,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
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
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      onAddFiles(e.dataTransfer.files);
    }
  };

  return (
    <div className="space-y-2.5 min-w-0">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Label
          htmlFor="task-image-upload"
          className="text-sm font-semibold flex items-center gap-2"
        >
          <ImageIcon className="h-4 w-4 text-violet-600 shrink-0" />
          <span>Attachments / Upload Images</span>
          <span className="text-xs font-normal text-muted-foreground">
            (Optional)
          </span>
        </Label>
        {images.length > 0 && (
          <Badge
            variant="secondary"
            className="text-[11px] bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300 border-0"
          >
            {images.length} selected
          </Badge>
        )}
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed p-4 text-center cursor-pointer transition-all ${
          isDragging
            ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/30'
            : errorMessage
              ? 'border-red-400 bg-red-50/30 dark:bg-red-950/10 hover:border-red-500'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 hover:border-violet-400 hover:bg-violet-50/30 dark:hover:bg-violet-950/20'
        }`}
      >
        <input
          id="task-image-upload"
          ref={inputRef}
          type="file"
          multiple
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
          <p className="text-[11px] text-muted-foreground">
            Supports JPG, JPEG, PNG, WEBP (max 5 MB per image · kept in browser memory only)
          </p>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50/80 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span className="min-w-0 break-words">{errorMessage}</span>
        </div>
      )}

      {images.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1">
          {images.map((img) => (
            <div
              key={img.id}
              className="group relative rounded-xl border-2 border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm flex flex-col min-w-0"
            >
              <div
                className="relative aspect-square w-full bg-slate-100 dark:bg-slate-800 overflow-hidden cursor-pointer"
                onClick={() => onPreviewImage(img)}
              >
                <img
                  src={img.previewUrl}
                  alt={img.name}
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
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
  images: TemporaryTaskImage[];
  onPreviewImage: (image: TemporaryTaskImage) => void;
}

export const TaskDetailsImagesSection: React.FC<TaskDetailsImagesSectionProps> = ({
  images,
  onPreviewImage,
}) => {
  if (!images || images.length === 0) return null;

  return (
    <div className="p-4 rounded-lg bg-gradient-to-r from-slate-50 to-gray-50 dark:from-slate-900 dark:to-gray-900 border-2 border-[#000000] min-w-0 overflow-hidden space-y-3">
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
        <span className="text-[11px] font-medium text-muted-foreground">
          Temporary session images (not stored in database)
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {images.map((img) => (
          <div
            key={img.id}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 overflow-hidden shadow-sm flex flex-col min-w-0"
          >
            <div
              className="aspect-video w-full bg-slate-100 dark:bg-slate-800 overflow-hidden cursor-pointer"
              onClick={() => onPreviewImage(img)}
            >
              <img
                src={img.previewUrl}
                alt={img.name}
                className="h-full w-full object-cover hover:scale-105 transition-transform duration-200"
              />
            </div>
            <div className="p-2.5 flex items-center justify-between gap-2 min-w-0">
              <div className="min-w-0 flex-1">
                <p
                  className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate"
                  title={img.name}
                >
                  {img.name}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {formatFileSize(img.size)}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => onPreviewImage(img)}
                  className="h-7 w-7 rounded-lg"
                  title="Preview image"
                >
                  <Eye className="h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => downloadLocalTaskImage(img)}
                  className="h-7 w-7 rounded-lg text-emerald-600 hover:text-emerald-700"
                  title="Download image"
                >
                  <Download className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

interface TaskImagePreviewDialogProps {
  image: TemporaryTaskImage | null;
  onClose: () => void;
}

export const TaskImagePreviewDialog: React.FC<TaskImagePreviewDialogProps> = ({
  image,
  onClose,
}) => {
  return (
    <Dialog open={Boolean(image)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="!flex flex-col w-[calc(100vw-2rem)] max-w-2xl max-h-[90vh] overflow-hidden p-0 gap-0">
        <DialogHeader className="shrink-0 !pr-14">
          <DialogTitle className="flex items-center gap-2 min-w-0">
            <ImageIcon className="h-5 w-5 text-violet-600 shrink-0" />
            <span className="truncate">{image?.name || 'Image Preview'}</span>
          </DialogTitle>
          {image && (
            <DialogDescription>
              {formatFileSize(image.size)} · Local browser preview (not stored in database)
            </DialogDescription>
          )}
        </DialogHeader>

        {image && (
          <div className="flex-1 min-w-0 overflow-auto p-6 bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
            <img
              src={image.previewUrl}
              alt={image.name}
              className="max-h-[60vh] w-auto max-w-full rounded-xl border border-slate-200 dark:border-slate-800 object-contain shadow-md"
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
              onClick={() => downloadLocalTaskImage(image)}
              className="gap-2"
            >
              <Download className="h-4 w-4" />
              Download
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

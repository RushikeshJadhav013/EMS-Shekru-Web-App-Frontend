import React from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const LEAVE_PAGE_SIZE_OPTIONS = [5, 10, 25, 50, 100] as const;

interface LeavePaginationProps {
  currentPage: number;
  totalItems: number;
  itemsPerPage: number;
  onItemsPerPageChange: (itemsPerPage: number) => void;
  entriesLabel?: string;
  className?: string;
}

/**
 * Right-aligned entries count and Show entries selector for Leaves tables and lists.
 */
export const LeavePagination: React.FC<LeavePaginationProps> = ({
  currentPage,
  totalItems,
  itemsPerPage,
  onItemsPerPageChange,
  entriesLabel = "entries",
  className = "",
}) => {
  if (totalItems <= 0) {
    return null;
  }

  const safeSize = itemsPerPage > 0 ? itemsPerPage : 5;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startItem = (safePage - 1) * safeSize + 1;
  const endItem = Math.min(safePage * safeSize, totalItems);

  return (
    <div
      className={`w-full flex flex-wrap items-center justify-end gap-4 text-sm font-bold text-black dark:text-white ${className}`}
      style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}
    >
      <span className="whitespace-nowrap">
        Showing {startItem}–{endItem} of {totalItems} {entriesLabel}
      </span>
      <div className="flex items-center gap-2 shrink-0">
        <span className="whitespace-nowrap">Show:</span>
        <Select
          value={String(safeSize)}
          onValueChange={(value) => {
            const parsed = parseInt(value, 10);
            if (!Number.isNaN(parsed) && parsed > 0) {
              onItemsPerPageChange(parsed);
            }
          }}
        >
          <SelectTrigger
            aria-label="Show entries"
            className="w-20 h-8"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LEAVE_PAGE_SIZE_OPTIONS.map((option) => (
              <SelectItem key={option} value={String(option)}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
};

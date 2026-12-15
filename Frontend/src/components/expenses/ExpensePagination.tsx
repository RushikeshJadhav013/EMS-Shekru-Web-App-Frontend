import React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export const EXPENSE_PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

/**
 * Builds numbered page buttons with ellipses for large page counts.
 */
export const getPaginationPageRange = (
  totalPages: number,
  currentPage: number
): (number | '...')[] => {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const pages: (number | '...')[] = [1];
  if (safePage > 3) {
    pages.push('...');
  }
  const start = Math.max(2, safePage - 1);
  const end = Math.min(totalPages - 1, safePage + 1);
  for (let i = start; i <= end; i++) {
    pages.push(i);
  }
  if (safePage < totalPages - 2) {
    pages.push('...');
  }
  pages.push(totalPages);
  return pages;
};

interface ExpensePaginationProps {
  currentPage: number;
  totalItems: number;
  itemsPerPage: number;
  onPageChange?: (page: number) => void;
  onItemsPerPageChange: (nextItemsPerPage: number) => void;
  entriesLabel?: string;
  keyPrefix?: string;
}

export const ExpensePagination: React.FC<ExpensePaginationProps> = ({
  currentPage,
  totalItems,
  itemsPerPage,
  onItemsPerPageChange,
  entriesLabel = 'records',
}) => {
  const totalPages = Math.ceil(totalItems / itemsPerPage) || 1;
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safePage - 1) * itemsPerPage;

  if (totalItems <= 0) {
    return null;
  }

  return (
    <div className="w-full box-border flex flex-wrap items-center justify-end gap-4 py-1">
      <span className="text-sm font-semibold text-gray-700 dark:text-gray-300 whitespace-nowrap">
        Showing {startIndex + 1}–{Math.min(startIndex + itemsPerPage, totalItems)} of {totalItems}{' '}
        {entriesLabel}
      </span>

      <div className="flex items-center gap-2 shrink-0">
        <span className="text-sm font-semibold text-gray-700 dark:text-gray-300 whitespace-nowrap">Show:</span>
              <Select
                value={String(itemsPerPage)}
                onValueChange={(value) => {
                  const nextSize = parseInt(value, 10);
                  if (!Number.isNaN(nextSize)) {
                    onItemsPerPageChange(nextSize);
                  }
                }}
              >
                <SelectTrigger
                  aria-label="Records per page"
                  className="w-20 h-8 rounded-lg border-2 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold text-black dark:text-white focus:ring-0 focus:ring-offset-0"
                >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border-2 border-slate-300 dark:border-slate-700">
            {EXPENSE_PAGE_SIZE_OPTIONS.map((size) => (
              <SelectItem key={size} value={String(size)} className="font-semibold">
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
};

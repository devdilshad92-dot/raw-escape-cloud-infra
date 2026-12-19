import { useId } from 'react';

export const DEFAULT_PAGE_SIZE = 20;
export const PAGE_SIZE_OPTIONS = [10, 20, 25, 50, 100] as const;

export interface TablePaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
}

/** Slice a list for the active 1-indexed page, clamping out-of-range pages safely. */
export function paginateItems<T>(
  items: readonly T[],
  currentPage: number,
  pageSize: number,
): T[] {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const start = (safePage - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

/** Build compact page numbers with `'ellipsis'` gaps when totalPages > 7. */
function buildPageTokens(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const tokens: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (left > 2) tokens.push('ellipsis');
  for (let p = left; p <= right; p += 1) tokens.push(p);
  if (right < totalPages - 1) tokens.push('ellipsis');

  tokens.push(totalPages);
  return tokens;
}

/**
 * Reusable Obsidian Pine & Warm Cream pagination bar with "Showing X–Y of Z",
 * rows-per-page selector, and responsive Previous / page numbers / Next controls.
 */
export function TablePagination({
  totalItems,
  currentPage,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
}: TablePaginationProps) {
  const selectId = useId();

  if (totalItems <= 0) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startItem = (safePage - 1) * pageSize + 1;
  const endItem = Math.min(safePage * pageSize, totalItems);
  const pageTokens = buildPageTokens(safePage, totalPages);

  return (
    <div
      data-testid="table-pagination"
      className="flex flex-col gap-gutter-sm sm:flex-row sm:items-center sm:justify-between pt-gutter-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md sm:justify-start">
        <p className="font-mono text-mono-sm tabular-nums text-admin-gray-500">
          Showing {startItem}–{endItem} of {totalItems}
        </p>

        <label
          htmlFor={selectId}
          className="inline-flex items-center gap-gutter-xs font-label text-label-sm text-admin-gray-500"
        >
          <span>Rows per page</span>
          <select
            id={selectId}
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value));
              onPageChange(1);
            }}
            className="min-h-[44px] sm:min-h-[36px] rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-mono text-mono-sm text-admin-gray-900"
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      </div>

      <nav aria-label="Pagination" className="flex items-center justify-between gap-gutter-xs sm:justify-end">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          className="min-h-[44px] sm:min-h-[36px] rounded-md border border-admin-gray-200 bg-white px-3 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-45 disabled:pointer-events-none transition-colors"
        >
          Previous
        </button>

        <span className="sm:hidden font-mono text-mono-sm tabular-nums text-admin-gray-500 px-2">
          Page {safePage} of {totalPages}
        </span>

        <div className="hidden sm:inline-flex items-center gap-1">
          {pageTokens.map((token, idx) =>
            token === 'ellipsis' ? (
              <span
                key={`ellipsis-${idx}`}
                aria-hidden="true"
                className="px-1.5 font-mono text-mono-sm text-admin-gray-500"
              >
                …
              </span>
            ) : (
              <button
                key={token}
                type="button"
                aria-current={token === safePage ? 'page' : undefined}
                onClick={() => onPageChange(token)}
                className={`min-h-[36px] min-w-[36px] rounded-md border px-2 font-mono text-mono-sm tabular-nums transition-colors ${
                  token === safePage
                    ? 'border-admin-green-700 bg-admin-green-700 text-white'
                    : 'border-admin-gray-200 bg-white text-admin-gray-900 hover:bg-admin-gray-100'
                }`}
              >
                {token}
              </button>
            ),
          )}
        </div>

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          className="min-h-[44px] sm:min-h-[36px] rounded-md border border-admin-gray-200 bg-white px-3 font-label text-label-sm text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-45 disabled:pointer-events-none transition-colors"
        >
          Next
        </button>
      </nav>
    </div>
  );
}


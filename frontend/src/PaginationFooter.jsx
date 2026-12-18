import { LoaderCircle } from 'lucide-react';

export default function PaginationFooter({
  visibleCount,
  totalCount,
  hasMore = false,
  loading = false,
  onLoadMore,
  pageSize = 40,
}) {
  if (!visibleCount && !hasMore) return null;
  const canLoadMore = hasMore || (totalCount != null && visibleCount < totalCount);
  const countLabel = totalCount == null
    ? `Showing ${visibleCount} records`
    : `Showing ${visibleCount} of ${totalCount} ${totalCount === 1 ? 'record' : 'records'}`;

  return <div className="pagination-footer" aria-live="polite">
    <span>{countLabel}</span>
    <button
      type="button"
      className="load-more pagination-load-more"
      onClick={onLoadMore}
      disabled={!canLoadMore || loading}
    >
      {loading
        ? <><LoaderCircle className="animate-spin" size={16} /> Loading…</>
        : canLoadMore ? `Load more (${pageSize})` : 'All records loaded'}
    </button>
  </div>;
}

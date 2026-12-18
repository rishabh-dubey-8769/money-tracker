import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export const DEFAULT_PAGE_SIZE = 40;

export function deduplicateItems(items) {
  const seenIds = new Set();
  const seenIdempotencyKeys = new Set();
  return (Array.isArray(items) ? items : []).filter((item) => {
    const id = item?.id == null ? '' : String(item.id);
    const idempotencyKey = String(item?.idempotencyKey || item?.idempotency_key || '');
    if ((id && seenIds.has(id)) || (idempotencyKey && seenIdempotencyKeys.has(idempotencyKey))) return false;
    if (id) seenIds.add(id);
    if (idempotencyKey) seenIdempotencyKeys.add(idempotencyKey);
    return true;
  });
}

export function usePaginatedList(items, {
  pageSize = DEFAULT_PAGE_SIZE,
  hasMore = false,
  loading = false,
  onLoadMore,
  resetKey,
} = {}) {
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const loadMoreInProgress = useRef(false);
  const uniqueItems = useMemo(() => deduplicateItems(items), [items]);

  useEffect(() => {
    setVisibleCount(pageSize);
  }, [pageSize, resetKey]);

  const visibleItems = useMemo(
    () => uniqueItems.slice(0, visibleCount),
    [uniqueItems, visibleCount]
  );
  const canLoadMore = hasMore || uniqueItems.length > visibleCount;
  const loadMore = useCallback(async () => {
    if (loading || loadMoreInProgress.current || !canLoadMore) return;
    loadMoreInProgress.current = true;
    try {
      if (hasMore && onLoadMore) {
        const loaded = await onLoadMore();
        if (loaded === false) return;
      }
      setVisibleCount((count) => count + pageSize);
    } finally {
      loadMoreInProgress.current = false;
    }
  }, [canLoadMore, hasMore, loading, onLoadMore, pageSize]);
  const reset = useCallback(() => setVisibleCount(pageSize), [pageSize]);

  return {
    items: visibleItems,
    totalCount: uniqueItems.length,
    visibleCount: visibleItems.length,
    canLoadMore,
    loadMore,
    reset,
  };
}

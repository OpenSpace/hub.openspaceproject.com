import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { stringify } from 'qs-esm';
import { useSearchParams } from 'react-router-dom';
import { TagRef } from '@/types/items';
import { apiFetch } from '@/utils/api';
import { ItemCard, itemCardQuery } from '@/utils/itemCardQuery';

interface PaginatedResponse {
  docs: ItemCard[];
  totalDocs: number;
  limit: number;
  totalPages: number;
  page: number;
  timestamp: number;
  pagingCounter: number;
  hasPrevPage: boolean;
  hasNextPage: boolean;
  prevPage: number | null;
  nextPage: number | null;
}

// A tag used by items matching the current filters, with how many of them carry it
export interface TagFacet extends TagRef {
  count: number;
}

export const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest First' },
  { value: 'oldest', label: 'Oldest First' },
  { value: 'title', label: 'Title A-Z' },
  { value: 'mostFavorited', label: 'Most Favorited' },
];

// Tags are Mongo documents, so their ids are ObjectIds
const TAG_ID = /^[0-9a-f]{24}$/i;

interface UseItemsOptions {
  limit?: number;
  additionalWhere?: Record<string, any>;
  initialSort?: string;
}

interface UseItemsReturn {
  items: ItemCard[];
  // The items shown don't match the current filters yet
  loading: boolean;
  // The next page is being fetched, to add to the items shown
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  searchQuery: string;
  sortBy: string;
  selectedTags: TagRef[];
  // Tags across all items matching the search and selected tags (not just this page)
  tagFacets: TagFacet[];
  loadMore: () => void;
  handleSearch: (query: string) => void;
  handleSort: (sort: string) => void;
  handleTagSelect: (tag: TagRef) => void;
  handleTagRemove: (tagId: string) => void;
}

const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// The pages loaded so far for one set of filters, which `key` identifies
interface Results {
  key: string;
  items: ItemCard[];
  pagesLoaded: number;
  totalPages: number;
  error: string | null;
}

const sortClause = (sort: string) =>
  sort === 'title'
    ? 'titleLower'
    : sort === 'oldest'
      ? 'createdAt'
      : sort === 'mostFavorited'
        ? '-favoritesCount'
        : '-createdAt';

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'An error occurred');

export function useItems({
  limit = 12,
  additionalWhere = {},
  initialSort = 'newest',
}: UseItemsOptions = {}): UseItemsReturn {
  const [results, setResults] = useState<Results>({
    key: '',
    items: [],
    pagesLoaded: 0,
    totalPages: 0,
    error: null,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  // The page being fetched by loadMore, so scrolling doesn't ask for it twice
  const loadingMoreRef = useRef<string | null>(null);
  const [tagFacets, setTagFacets] = useState<TagFacet[]>([]);

  // The filters live in the URL (?q=&sort=&tag=&tag=), so reloading, the back button and
  // shared links keep them. Defaults are left out of the URL
  const [searchParams, setSearchParams] = useSearchParams();
  const searchQuery = searchParams.get('q') ?? '';
  const sortParam = searchParams.get('sort');
  const sortBy =
    sortParam && SORT_OPTIONS.some((option) => option.value === sortParam)
      ? sortParam
      : initialSort;
  const tagsKey = searchParams.getAll('tag').join(',');
  const tagIds = useMemo(
    () => [...new Set(tagsKey.split(',').filter((id) => TAG_ID.test(id)))],
    [tagsKey]
  );

  // The URL only has tag ids; this holds the names and types of the ones seen so far
  const [knownTags, setKnownTags] = useState(() => new Map<string, TagRef>());
  const selectedTags = useMemo(
    () => tagIds.flatMap((id) => knownTags.get(id) ?? []),
    [tagIds, knownTags]
  );

  const updateParams = (
    changes: Record<string, string | string[] | null>,
    options: { replace?: boolean; flushSync?: boolean } = {}
  ) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(changes)) {
        next.delete(key);
        for (const item of [value ?? []].flat()) {
          if (item) {
            next.append(key, item);
          }
        }
      }
      return next;
    }, options);
  };

  // Callers often pass a new additionalWhere object each render; key on its contents so
  // that doesn't refetch every render
  const additionalWhereKey = JSON.stringify(additionalWhere);

  // Cache for search results
  const searchCache = useMemo(() => new Map<string, PaginatedResponse>(), []);
  const facetCache = useMemo(() => new Map<string, TagFacet[]>(), []);

  // Every filter as one AND list, so they can't overwrite each other. Each selected tag is
  // its own condition: items must have all of them, so each tag clicked narrows the results
  const buildWhere = useCallback(
    (search: string, tags: string[]) => {
      const conditions: Record<string, any>[] = [];
      if (search) {
        conditions.push({
          or: [{ title: { contains: search } }, { description: { contains: search } }],
        });
      }
      for (const tag of tags) {
        conditions.push({ tags: { equals: tag } });
      }
      const extra = JSON.parse(additionalWhereKey);
      if (Object.keys(extra).length > 0) {
        conditions.push(extra);
      }
      return conditions.length > 0 ? { and: conditions } : {};
    },
    [additionalWhereKey]
  );

  const fetchTagFacets = useCallback(
    async (search: string, tags: string[]) => {
      const where = buildWhere(search, tags);
      const cacheKey = JSON.stringify(where);
      const cached = facetCache.get(cacheKey);
      if (cached) {
        setTagFacets(cached);
        return;
      }
      try {
        const data = await apiFetch<{ tags: TagFacet[] }>(
          `/api/items/tag-facets${stringify({ where }, { addQueryPrefix: true })}`
        );
        facetCache.set(cacheKey, data.tags);
        setTagFacets(data.tags);
      } catch (err) {
        // The item list still works without tag options, so just log it
        console.error('Error fetching tag facets:', err);
        setTagFacets([]);
      }
    },
    [buildWhere, facetCache]
  );

  const fetchPage = useCallback(
    async (page: number, search: string, sort: string, tags: string[]) => {
      const query = {
        ...itemCardQuery,
        where: buildWhere(search, tags),
        sort: sortClause(sort),
        limit,
        page,
      };
      const cacheKey = JSON.stringify(query);
      const cached = searchCache.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
        return cached;
      }
      const data = await apiFetch<PaginatedResponse>(
        `/api/items${stringify(query, { addQueryPrefix: true })}`
      );
      const entry = { ...data, timestamp: Date.now() };
      searchCache.set(cacheKey, entry);
      return entry;
    },
    [buildWhere, limit, searchCache]
  );

  // Only search if the query is empty or has at least 2 characters
  const searchable = searchQuery.length !== 1;
  const filtersKey = JSON.stringify([searchQuery, sortBy, tagIds, additionalWhereKey]);
  const loading = searchable && results.key !== filtersKey;

  // A change of filters starts over from the first page. Until it arrives the previous items
  // stay on screen, and pages still arriving for them are dropped by loadMore
  useEffect(() => {
    if (!searchable) {
      return;
    }
    let cancelled = false;
    const timeout = setTimeout(async () => {
      try {
        const data = await fetchPage(1, searchQuery, sortBy, tagIds);
        if (!cancelled) {
          setResults({
            key: filtersKey,
            items: data.docs,
            pagesLoaded: 1,
            totalPages: data.totalPages,
            error: null,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setResults({
            key: filtersKey,
            items: [],
            pagesLoaded: 0,
            totalPages: 0,
            error: errorMessage(err),
          });
        }
      }
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [searchable, filtersKey, fetchPage, searchQuery, sortBy, tagIds]);

  const loadMore = useCallback(async () => {
    const { key, pagesLoaded, totalPages } = results;
    const page = pagesLoaded + 1;
    const marker = `${key}#${page}`;
    if (key !== filtersKey || page > totalPages || loadingMoreRef.current === marker) {
      return;
    }
    loadingMoreRef.current = marker;
    setLoadingMore(true);
    // Only add to the results the page was asked for, if the filters haven't changed since
    const isCurrent = (prev: Results) => prev.key === key && prev.pagesLoaded === pagesLoaded;
    try {
      const data = await fetchPage(page, searchQuery, sortBy, tagIds);
      setResults((prev) => {
        if (!isCurrent(prev)) {
          return prev;
        }
        // Items added since the first page push the later ones along, so one can be on
        // two pages
        const seen = new Set(prev.items.map((item) => item.id));
        return {
          ...prev,
          items: [...prev.items, ...data.docs.filter((item) => !seen.has(item.id))],
          pagesLoaded: page,
          totalPages: data.totalPages,
          error: null,
        };
      });
    } catch (err) {
      setResults((prev) => (isCurrent(prev) ? { ...prev, error: errorMessage(err) } : prev));
    } finally {
      if (loadingMoreRef.current === marker) {
        loadingMoreRef.current = null;
        setLoadingMore(false);
      }
    }
  }, [results, filtersKey, fetchPage, searchQuery, sortBy, tagIds]);

  // Tag options only depend on the filters, not the page or sort order
  useEffect(() => {
    if (searchQuery.length === 0 || searchQuery.length >= 2) {
      const timeout = setTimeout(() => fetchTagFacets(searchQuery, tagIds), 100);
      return () => clearTimeout(timeout);
    }
  }, [searchQuery, tagIds, fetchTagFacets]);

  // Look up tags from the URL that haven't been seen yet, and drop ids that aren't tags
  useEffect(() => {
    const missing = tagIds.filter((id) => !knownTags.has(id));
    if (missing.length === 0) {
      return;
    }
    let cancelled = false;
    const query = stringify(
      {
        where: { id: { in: missing } },
        select: { name: true, type: true },
        depth: 0,
        pagination: false,
      },
      { addQueryPrefix: true }
    );
    apiFetch<{ docs: TagRef[] }>(`/api/tags${query}`)
      .then(({ docs }) => {
        if (cancelled) {
          return;
        }
        setKnownTags((prev) => {
          const next = new Map(prev);
          for (const { id, name, type } of docs) {
            next.set(id, { id, name, type });
          }
          return next;
        });
        const unknown = missing.filter((id) => !docs.some((tag) => tag.id === id));
        if (unknown.length > 0) {
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev);
              next.delete('tag');
              for (const id of prev.getAll('tag')) {
                if (!unknown.includes(id)) {
                  next.append('tag', id);
                }
              }
              return next;
            },
            { replace: true }
          );
        }
      })
      .catch((err) => console.error('Error looking up tags:', err));
    return () => {
      cancelled = true;
    };
  }, [tagIds, knownTags, setSearchParams]);

  // Typing replaces the history entry, so Back skips the search's intermediate states.
  // flushSync keeps the controlled search box from losing keystrokes to a transition
  const handleSearch = (query: string) => {
    updateParams({ q: query, page: null }, { replace: searchQuery !== '', flushSync: true });
  };

  const handleSort = (sort: string) => {
    updateParams({ sort: sort === initialSort ? null : sort, page: null });
  };

  const handleTagSelect = (tag: TagRef) => {
    setKnownTags((prev) => new Map(prev).set(tag.id, tag));
    if (!tagIds.includes(tag.id)) {
      updateParams({ tag: [...tagIds, tag.id], page: null });
    }
  };

  const handleTagRemove = (tagId: string) => {
    updateParams({ tag: tagIds.filter((id) => id !== tagId), page: null });
  };

  return {
    items: results.items,
    loading,
    loadingMore,
    hasMore: results.pagesLoaded < results.totalPages,
    error: results.error,
    searchQuery,
    sortBy,
    selectedTags,
    tagFacets,
    loadMore,
    handleSearch,
    handleSort,
    handleTagSelect,
    handleTagRemove,
  };
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IconSearch, IconTags, IconX } from '@tabler/icons-react';
import {
  Alert,
  Badge,
  Button,
  Center,
  Group,
  Loader,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { SORT_OPTIONS, TagFacet } from '@/hooks/useItems';
import { TagRef } from '@/types/items';
import { ItemCard } from '@/utils/itemCardQuery';
import { getTagDisplayName, getTagLabel, getTagStyle } from '@/utils/tagUtils';
import Item from './Item';

const TAG_GROUP_ORDER = ['itemType', 'openspaceVersion', 'license', 'custom'];
const tagGroupRank = (type: string) => {
  const rank = TAG_GROUP_ORDER.indexOf(type);
  return rank === -1 ? TAG_GROUP_ORDER.length : rank;
};

interface ItemGalleryProps {
  items?: ItemCard[];
  loading?: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  error?: string | null;
  searchQuery: string;
  onSearch: (query: string) => void;
  onSort: (sort: string) => void;
  sortBy: string;
  selectedTags: TagRef[];
  tagFacets: TagFacet[];
  onTagSelect: (tag: TagRef) => void;
  onTagRemove: (tagId: string) => void;
}

const ItemGallery: React.FC<ItemGalleryProps> = ({
  items: propItems,
  loading: propLoading,
  loadingMore,
  hasMore,
  onLoadMore,
  error: propError,
  searchQuery,
  onSearch,
  onSort,
  sortBy,
  selectedTags,
  tagFacets,
  onTagSelect,
  onTagRemove,
}) => {
  const [showTags, setShowTags] = useState(false);

  // Load the next page when the end of the list comes within a screen or so of view. A new
  // observer after each page reports right away if the end is still in view, so a tall
  // window fills up. It pauses after a failed page, until Try again is clicked
  const endRef = useRef<HTMLDivElement>(null);
  const canLoadMore = hasMore && !propLoading && !loadingMore && !propError;
  const itemCount = propItems?.length ?? 0;
  useEffect(() => {
    const end = endRef.current;
    if (!canLoadMore || !end) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: '0px 0px 800px 0px' }
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [canLoadMore, onLoadMore, itemCount]);

  // Tags across every item matching the current filters (from the API, not just this page),
  // minus the ones already selected, grouped by type in a fixed order
  const tagGroups = useMemo(() => {
    const selectedIds = new Set(selectedTags.map((tag) => tag.id));
    const grouped = new Map<string, TagFacet[]>();
    for (const tag of tagFacets) {
      if (!selectedIds.has(tag.id)) {
        grouped.set(tag.type, [...(grouped.get(tag.type) ?? []), tag]);
      }
    }
    return [...grouped.entries()]
      .sort(([a], [b]) => tagGroupRank(a) - tagGroupRank(b))
      .map(([group, tags]) => ({ group, tags }));
  }, [tagFacets, selectedTags]);

  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Group wrap="nowrap">
          <TextInput
            placeholder="Search items..."
            value={searchQuery}
            onChange={(e) => onSearch(e.target.value)}
            leftSection={<IconSearch size={16} />}
            w={300}
          />
          <Select
            value={sortBy}
            onChange={(value) => onSort(value || 'newest')}
            data={SORT_OPTIONS}
            w={150}
          />
          <Button
            variant="light"
            onClick={() => setShowTags(!showTags)}
            leftSection={<IconTags size={16} />}
          >
            {showTags ? 'Hide Filters' : 'Show Filters'}
          </Button>
        </Group>

        {selectedTags.length > 0 && (
          <Group gap="xs" wrap="wrap">
            {selectedTags.map((tag) => (
              <Badge
                key={tag.id}
                variant="filled"
                size="sm"
                style={{ ...getTagStyle(tag.type), cursor: 'pointer' }}
                rightSection={
                  <IconX
                    size={12}
                    style={{ marginLeft: 4 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTagRemove(tag.id);
                    }}
                  />
                }
              >
                {getTagDisplayName(tag)}
              </Badge>
            ))}
          </Group>
        )}
      </Stack>

      {showTags && (
        <Stack gap="xs">
          {tagGroups.map((group) => (
            <Group key={group.group} gap="xs" wrap="wrap">
              <Text size="sm" fw={500} c="var(--hub-color-heading)">
                {getTagLabel(group.group as TagRef['type'])}:
              </Text>
              {group.tags.map((tag) => (
                <Badge
                  key={tag.id}
                  variant="filled"
                  size="sm"
                  style={{ ...getTagStyle(tag.type), cursor: 'pointer' }}
                  onClick={() => onTagSelect({ id: tag.id, name: tag.name, type: tag.type })}
                >
                  {getTagDisplayName(tag)}
                </Badge>
              ))}
            </Group>
          ))}
          {tagGroups.length === 0 && (
            <Text size="sm" c="light-dark(var(--mantine-color-dark-2), var(--mantine-color-gray-5))">
              No more tags to filter by
            </Text>
          )}
        </Stack>
      )}

      {propError && !propItems?.length ? (
        <Alert color="red" title="Error" variant="light">
          {propError}
        </Alert>
      ) : !propItems?.length ? (
        propLoading ? (
          <Center>
            <Loader color="var(--hub-color-heading)" />
          </Center>
        ) : (
          <Alert color="blue" title="No Items Found" variant="light">
            Try adjusting your search or filters
          </Alert>
        )
      ) : (
        <>
          {/* Keep the previous results visible while the next ones load */}
          <SimpleGrid
            cols={{ base: 1, sm: 2, md: 3, lg: 4 }}
            spacing="md"
            style={{ opacity: propLoading ? 0.5 : 1, transition: 'opacity 150ms' }}
          >
            {propItems?.map((item) => (
              <Item
                key={item.id}
                id={item.id}
                title={item.title}
                description={item.description}
                type={item.type}
                author={item.author}
                license={item.license}
                openspaceVersion={item.openspaceVersion}
                createdAt={item.createdAt}
                updatedAt={item.updatedAt}
                favoritedBy={item.favoritedBy}
                tags={item.tags}
                image={{
                  url: item.image?.url || '',
                  alt: item.image?.alt || item.title,
                }}
                assetBundle={{
                  url: item.assetBundle?.url || '',
                  filename: item.assetBundle?.filename,
                  entryPath: item.assetBundle?.entryPath,
                }}
              />
            ))}
          </SimpleGrid>

          <div ref={endRef} />
          {loadingMore && (
            <Center>
              <Loader color="var(--hub-color-heading)" />
            </Center>
          )}
          {propError && (
            <Alert color="red" title="Could not load more items" variant="light">
              <Stack gap="xs" align="flex-start">
                <Text size="sm">{propError}</Text>
                <Button variant="light" color="red" size="xs" onClick={onLoadMore}>
                  Try again
                </Button>
              </Stack>
            </Alert>
          )}
        </>
      )}
    </Stack>
  );
};

export default ItemGallery;

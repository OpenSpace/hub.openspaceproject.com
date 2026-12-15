import { Container } from '@mantine/core';
import ItemGallery from '../components/ItemGallery';
import { useItems } from '../hooks/useItems';

export function HomePage() {
  const {
    items,
    loading,
    error,
    loadingMore,
    hasMore,
    searchQuery,
    sortBy,
    selectedTags,
    tagFacets,
    loadMore,
    handleSearch,
    handleSort,
    handleTagSelect,
    handleTagRemove,
  } = useItems();

  return (
    <Container size="xl" py="md">
      <ItemGallery
        items={items}
        loading={loading}
        error={error}
        loadingMore={loadingMore}
        hasMore={hasMore}
        onLoadMore={loadMore}
        searchQuery={searchQuery}
        onSearch={handleSearch}
        onSort={handleSort}
        sortBy={sortBy}
        selectedTags={selectedTags}
        tagFacets={tagFacets}
        onTagSelect={handleTagSelect}
        onTagRemove={handleTagRemove}
      />
    </Container>
  );
}

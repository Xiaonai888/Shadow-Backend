// Explicit opt-in for the existing MangaFeedSections card pool.
// Do not use this projection for details, search, genre pagination, or unlock checks.
const QUERY_KEYS = new Set(['view', 'story_type', 'sort', 'limit', 'language'])

export function isPublicMangaFeedRequest(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) return false
  return query.view === 'manga_feed' &&
    query.story_type === 'manga' &&
    query.sort === 'latest' &&
    query.limit === '100' &&
    Object.keys(query).every(key => QUERY_KEYS.has(key)) &&
    Object.values(query).every(value => typeof value === 'string')
}

// author_id is used to join the author page; it is not needed on the card.
export const MANGA_FEED_STORY_SELECT = [
  'id', 'author_id', 'title', 'cover_url', 'main_genre',
  'story_type', 'story_status', 'is_adult', 'total_views',
  'total_likes', 'created_at',
].join(', ')

export const MANGA_FEED_AUTHOR_SELECT = 'id, page_name, page_username'

export function publicMangaFeedItem(story, authorPage) {
  return {
    id: story.id,
    title: story.title,
    cover_url: story.cover_url,
    main_genre: story.main_genre,
    story_type: story.story_type || 'novel',
    story_status: story.story_status || 'New',
    is_adult: story.is_adult,
    total_views: story.total_views,
    total_likes: story.total_likes,
    created_at: story.created_at,
    author_page: authorPage ? {
      page_name: authorPage.page_name,
      page_username: authorPage.page_username,
    } : null,
  }
}

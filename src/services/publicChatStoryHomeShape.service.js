// Exact opt-in for ChatStoryHomePage only. Other public-story callers keep
// their existing response contract and access-summary behavior.
const QUERY_KEYS = new Set(['view', 'story_type', 'sort', 'limit', 'language'])

export function isPublicChatStoryHomeRequest(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) return false
  return query.view === 'chat_story_home' &&
    query.story_type === 'chat_story' &&
    query.sort === 'updated' &&
    query.limit === '40' &&
    Object.keys(query).every(key => QUERY_KEYS.has(key)) &&
    Object.values(query).every(value => typeof value === 'string')
}

// Preserve descriptions, tags and both dates: the device uses them for
// section matching, cards, update labels and the recommended story.
export const CHAT_STORY_HOME_SELECT = [
  'id', 'title', 'cover_url', 'main_genre', 'story_type', 'story_status',
  'total_views', 'total_comments', 'tags', 'description', 'total_episodes',
  'updated_at', 'created_at',
].join(', ')

export function publicChatStoryHomeItem(story) {
  return {
    id: story.id,
    title: story.title,
    cover_url: story.cover_url,
    main_genre: story.main_genre,
    story_type: story.story_type || 'novel',
    story_status: story.story_status || 'New',
    total_views: story.total_views,
    total_comments: story.total_comments,
    tags: story.tags || [],
    description: story.description,
    total_episodes: story.total_episodes,
    updated_at: story.updated_at,
    created_at: story.created_at,
  }
}

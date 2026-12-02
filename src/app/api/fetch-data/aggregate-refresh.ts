import type { VideoWithoutShortClassification } from '../../../models/video'
import { refreshStatus } from '../../../utils/refresh-status'

export type { VideoWithoutShortClassification }

/** Why a run must not write; `null` when it may. */
export type SkipWriteReason = 'no-channel-succeeded' | 'prior-videos-unreadable'

export interface RefreshAggregate {
  /** Newest-first, capped to `limit`. `null` means "do not write" (see `skipWriteReason`). */
  videosToStore: readonly VideoWithoutShortClassification[] | null
  skipWriteReason: SkipWriteReason | null
  succeededCount: number
  failedCount: number
  /** How many of `videosToStore` were carried over from failed channels. */
  carriedOverCount: number
  status: 200 | 207 | 500
}

/**
 * Decide what a refresh run should persist and report, given the per-channel
 * settled outcomes. Pure so the resilience contract is unit-testable:
 *
 * - no channel succeeded  → don't overwrite stored data (`null`), status 500
 * - every channel succeeded → status 200
 * - some succeeded, some failed → status 207 (store the survivors, plus each
 *   failed channel's previously stored videos so a transient failure doesn't
 *   blank that channel until the next run)
 * - some failed and the stored set couldn't be read (`priorVideos` null) →
 *   don't write, status 500: writing would silently drop the failed channels'
 *   videos, and the next run can retry with everything intact
 *
 * The empty-guard keys on *channels that succeeded*, not on the video count: a
 * channel that legitimately has no uploads is still a success.
 */
export const aggregateRefresh = ({
  results,
  channelIds,
  priorVideos,
  limit,
}: {
  results: readonly PromiseSettledResult<readonly VideoWithoutShortClassification[]>[]
  /** `channelIds[i]` is the channel `results[i]` was fetched for. */
  channelIds: readonly string[]
  /**
   * The currently stored set; only failed channels' videos are carried over.
   * `null` when it couldn't be read.
   */
  priorVideos: readonly VideoWithoutShortClassification[] | null
  limit: number
}): RefreshAggregate => {
  const fresh: VideoWithoutShortClassification[] = []
  const failedChannelIds = new Set<string>()
  let failedCount = 0
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      fresh.push(...result.value)
      return
    }
    failedCount += 1
    const channelId = channelIds[index]
    if (channelId != null) failedChannelIds.add(channelId)
  })
  const succeededCount = results.length - failedCount
  const status = refreshStatus(succeededCount, failedCount)

  if (succeededCount === 0) {
    return {
      videosToStore: null,
      skipWriteReason: 'no-channel-succeeded',
      succeededCount,
      failedCount,
      carriedOverCount: 0,
      status,
    } satisfies RefreshAggregate
  }

  if (priorVideos == null && failedCount > 0) {
    return {
      videosToStore: null,
      skipWriteReason: 'prior-videos-unreadable',
      succeededCount,
      failedCount,
      carriedOverCount: 0,
      status: 500,
    } satisfies RefreshAggregate
  }

  // Trade-off: a channel that fails on every run (e.g. a persistent 403) keeps
  // its last videos until newer uploads push them out of `limit`, rather than
  // vanishing. The run still reports it via the 207 and `failedCount`.
  const carriedOver = (priorVideos ?? []).filter((video) => failedChannelIds.has(video.channelId))
  const videosToStore = [...fresh, ...carriedOver]
    // Newest-first, then keep only the most recent `limit`.
    .sort((a, b) => b.videoPublishedAt.localeCompare(a.videoPublishedAt))
    .slice(0, limit)
  const carriedOverCount = videosToStore.filter((video) =>
    failedChannelIds.has(video.channelId)
  ).length

  return {
    videosToStore,
    skipWriteReason: null,
    succeededCount,
    failedCount,
    carriedOverCount,
    status,
  } satisfies RefreshAggregate
}

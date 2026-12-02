import { parse, toSeconds } from 'iso8601-duration'
import { revalidatePath } from 'next/cache'
import { NextRequest, NextResponse } from 'next/server'
import { createMongoDbClient } from '../../../clients/mongodb'
import {
  getContentDetailsForVideos,
  isVideoServedAsShort,
  getVideosForChannelId,
} from '../../../clients/youtube'
import {
  type ShortsProbeResult,
  type ShortsProbeUnknown,
  summarizeShortsProbes,
} from '../../../clients/youtube/shorts-probe'
import type { Channel } from '../../../models/channel'
import type { Video } from '../../../models/video'
import { isApiRequestAuthenticated } from '../../../utils/api-helpers'
import { settleWithConcurrency } from '../../../utils/concurrency'
import { SERVER_ENV } from '../../../utils/server-env'
import { classifyShortVideo, reusableShortClassifications } from '../../../utils/youtube-shorts'
import { aggregateRefresh, type VideoWithoutShortClassification } from './aggregate-refresh'

export const maxDuration = 60
export const revalidate = 0

// We store up to the last 120 videos and throw away the rest.
const MAX_STORED_VIDEOS = 120

// Bound the per-channel fan-out so a large channel set can't burst into a flood
// of concurrent YouTube Data API calls (two list calls per channel) and trip
// rate limits.
const CHANNEL_CONCURRENCY = 8

// The shorts check is a HEAD per video (up to MAX_STORED_VIDEOS). Bound it to
// avoid hammering youtube.com, but keep it high enough that the 5s per-request
// timeout can't serialise into the route's maxDuration.
const SHORTS_CONCURRENCY = 24

// Fetch and shape a single channel's latest uploads. Throws on any upstream
// failure so the caller (settleWithConcurrency) can isolate it to this channel.
const fetchChannelVideos = async (channel: Channel): Promise<VideoWithoutShortClassification[]> => {
  const videos = await getVideosForChannelId(channel.playlist)
  const contentDetailsItems = await getContentDetailsForVideos({
    videoIds: videos.map((video) => video.contentDetails.videoId),
  })
  return videos
    .map<VideoWithoutShortClassification | null>((videoItem) => {
      const contentDetailsItem = contentDetailsItems.items.find(
        (item) => item.id === videoItem.contentDetails.videoId
      )
      const durationString = contentDetailsItem?.contentDetails.duration
      // Round: the Video schema requires an integer second count.
      const durationInSeconds =
        durationString == null ? null : Math.round(toSeconds(parse(durationString)))
      // NOTE: We skip upcomming videos, as they are not ready to be played yet.
      if (contentDetailsItem?.snippet.liveBroadcastContent === 'upcoming') {
        return null
      }
      // Available videos always carry a high thumbnail; bail out defensively
      // if one is ever missing rather than render a broken image.
      const thumbnail = videoItem.snippet.thumbnails.high?.url
      if (thumbnail == null) {
        return null
      }
      return {
        videoId: videoItem.contentDetails.videoId,
        channelId: channel.channelId,
        thumbnail,
        channelTitle: videoItem.snippet.channelTitle,
        title: videoItem.snippet.title,
        // Deliberately `snippet.publishedAt`, not `contentDetails.videoPublishedAt`:
        // they only differ for livestreams, where this one is the stream start.
        videoPublishedAt: videoItem.snippet.publishedAt,
        channelThumbnail: channel.thumbnail,
        channelLink: `https://www.youtube.com/channel/${channel.channelId}`,
        durationInSeconds: durationInSeconds ?? null,
      } satisfies VideoWithoutShortClassification
    })
    .filter((video) => video != null)
}

export const POST = async (request: NextRequest) => {
  if (!isApiRequestAuthenticated(request)) {
    return NextResponse.json({ error: 'Missing or bad authorization header' }, { status: 401 })
  }

  const dbClient = await createMongoDbClient({
    connectionString: SERVER_ENV.MONGODB_URI,
  })

  try {
    const channels = await dbClient.getChannels()

    // No channels configured is a valid, expected state (fresh install or the
    // last channel removed), not a failure — return a clean no-op rather than
    // tripping monitoring with a 500. Returns before any write/revalidate.
    if (channels.length === 0) {
      console.info('No channels configured; skipping refresh')
      return NextResponse.json(
        { channelCount: 0, succeededChannels: 0, failedChannels: 0, videoCount: 0 },
        { status: 200 }
      )
    }

    // Refresh every channel independently — one failing channel must not abort
    // the whole run (see aggregateRefresh for how partial failures are handled).
    const channelResults = await settleWithConcurrency({
      items: channels,
      limit: CHANNEL_CONCURRENCY,
      worker: (channel) => fetchChannelVideos(channel),
    })
    channelResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.error(
          `Failed to refresh channel ${channels[index]?.channelId ?? '<unknown>'}:`,
          result.reason
        )
      }
    })

    // The previously stored set: failed channels keep their videos from it, and
    // authoritative shorts classifications are reused so only new videos get
    // HEAD-checked. `null` if the read fails: aggregateRefresh then skips the
    // write when channels failed (their videos couldn't be carried over), and
    // otherwise every video is simply re-checked.
    let priorVideos: readonly Video[] | null = null
    try {
      priorVideos = await dbClient.getStoredVideos({ limit: MAX_STORED_VIDEOS })
    } catch (error: unknown) {
      console.error('Failed to read prior videos:', error)
    }

    const {
      videosToStore,
      skipWriteReason,
      succeededCount,
      failedCount,
      carriedOverCount,
      status,
    } = aggregateRefresh({
      results: channelResults,
      channelIds: channels.map((channel) => channel.channelId),
      priorVideos,
      limit: MAX_STORED_VIDEOS,
    })

    // Leave the existing stored videos untouched rather than blanking the
    // homepage or dropping failed channels, and surface a hard failure.
    if (videosToStore == null) {
      return NextResponse.json(
        {
          error:
            skipWriteReason === 'prior-videos-unreadable'
              ? 'Some channels failed and the stored videos could not be read; nothing written'
              : 'All channels failed to refresh',
          channelCount: channels.length,
          succeededChannels: succeededCount,
          failedChannels: failedCount,
        },
        { status }
      )
    }

    const priorShorts = reusableShortClassifications(priorVideos ?? [])
    const reusedCount = videosToStore.filter((video) => priorShorts.has(video.videoId)).length

    // Classify each stored video as a short. A failure for one video must not
    // drop it or fail the run, so fall back to duration-only detection (as
    // normalizeStoredVideo does for older records) and log — rather than letting
    // it surface as a rejected result the unwrap would silently discard.
    const probeResults: ShortsProbeResult[] = []
    const classified = await settleWithConcurrency({
      items: videosToStore,
      limit: SHORTS_CONCURRENCY,
      worker: async (video) => {
        const reused = priorShorts.get(video.videoId)
        if (reused != null) {
          return { ...video, ...reused } satisfies Video
        }
        const probe = await isVideoServedAsShort({ videoId: video.videoId }).catch(
          (error: unknown) => {
            console.error(`Failed to classify video ${video.videoId} as short:`, error)
            return {
              isServedAsShort: null,
              detail: 'probe threw',
            } satisfies ShortsProbeUnknown
          }
        )
        probeResults.push(probe)
        return {
          ...video,
          ...classifyShortVideo({
            durationInSeconds: video.durationInSeconds,
            isServedAsShort: probe.isServedAsShort,
          }),
        } satisfies Video
      },
    })
    const videos = classified.flatMap((outcome) =>
      outcome.status === 'fulfilled' ? [outcome.value] : []
    )
    // Surfaced in logs and the response so a probe that YouTube stops answering
    // (consent wall, bot check) shows up instead of silently degrading to the
    // duration fallback.
    const shortsProbes = summarizeShortsProbes(probeResults)
    console.info('Shorts probe outcomes:', shortsProbes)

    await dbClient.putLatestVideos({ videos })
    revalidatePath('/')

    return NextResponse.json(
      {
        channelCount: channels.length,
        succeededChannels: succeededCount,
        failedChannels: failedCount,
        videoCount: videos.length,
        carriedOverVideos: carriedOverCount,
        reusedShortClassifications: reusedCount,
        shortsProbes,
      },
      { status }
    )
  } catch (error: unknown) {
    console.error(error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  } finally {
    await dbClient.close()
  }
}

import { type Document, MongoClient } from 'mongodb'
import { revalidateTag, unstable_cache } from 'next/cache'
import * as z from 'zod/mini'
import { Channel } from '../../models/channel'
import { Video } from '../../models/video'
import { normalizeStoredVideo, type StoredVideo } from './normalize-stored-video'

const ChannelSchema = Channel as z.ZodMiniType<Channel, Channel>
const VideoSchema = Video as z.ZodMiniType<Video, Video>

const DATABASE_NAME = 'youtube-serverless'
const APP_NAME = 'youtube-serverless'
const LATEST_VIDEOS_TAG = 'latest-videos'

const readStoredVideos = async (client: MongoClient, limit: number): Promise<Video[]> => {
  const collection = client.db(DATABASE_NAME).collection<{ videos: StoredVideo[] }>('videos')
  const { videos } = (await collection.findOne()) ?? {}
  return videos == null ? [] : videos.map(normalizeStoredVideo).slice(0, limit)
}

/**
 * Cached read for rendering; may lag writes made outside this deployment by up to an hour.
 *
 * The cached callback opens and closes its own client: when the entry is stale, Next returns it
 * and runs the callback in the background, after the caller has returned, so it must not use a
 * client tied to the caller. A fresh cache hit opens no connection at all.
 */
export const getLatestVideos = z
  .function({
    input: [
      z.object({
        connectionString: z.string().check(z.minLength(1)),
        limit: z.int().check(z.positive()),
      }),
    ],
    output: z.readonly(z.array(VideoSchema)),
  })
  .implementAsync(async function getLatestVideos({ connectionString, limit }): Promise<Video[]> {
    return await unstable_cache(
      async () => {
        const client = new MongoClient(connectionString, { appName: APP_NAME })
        try {
          return await readStoredVideos(client, limit)
        } finally {
          await client.close()
        }
      },
      ['latest-videos', String(limit)],
      { revalidate: 60 * 60, tags: [LATEST_VIDEOS_TAG] }
    )()
  })

export const createMongoDbClient = z
  .function({
    input: [z.object({ connectionString: z.string().check(z.minLength(1)) })],
  })
  .implementAsync(async function createMongoDbClient({ connectionString }) {
    const client = new MongoClient(connectionString, { appName: APP_NAME })

    type Collection = 'channels' | 'videos'

    const getCollection = <C extends Document = never>(collectionName: Collection) => {
      const collection = client.db(DATABASE_NAME).collection<C>(collectionName)

      return Promise.resolve({
        collection,
      })
    }

    const getChannels = z
      .function({
        output: z.readonly(z.array(ChannelSchema)),
      })
      .implementAsync(async function getChannels(): Promise<readonly Channel[]> {
        const { collection } = await getCollection<Channel>('channels')
        const channelsWithId = await collection.find().toArray()
        return channelsWithId.map<Channel>(
          (channel) =>
            ({
              channelId: channel.channelId,
              channelTitle: channel.channelTitle,
              playlist: channel.playlist,
              thumbnail: channel.thumbnail,
              channelThumbnail: channel.channelThumbnail,
              channelLink: channel.channelLink,
            }) satisfies Channel
        )
      })

    const updateChannel = z
      .function({
        input: [z.object({ channel: ChannelSchema })],
        output: z.void(),
      })
      .implementAsync(async function updateChannel({ channel }) {
        const { collection } = await getCollection<Channel>('channels')
        await collection.replaceOne({ channelId: channel.channelId }, channel, { upsert: true })
      })

    const putLatestVideos = z
      .function({
        input: [z.object({ videos: z.readonly(z.array(VideoSchema)) })],
        output: z.void(),
      })
      .implementAsync(async function putVideo({ videos }) {
        const { collection } = await getCollection<{ videos: Video[] }>('videos')
        await collection.updateOne({}, { $set: { videos: [...videos] } }, { upsert: true })
        revalidateTag(LATEST_VIDEOS_TAG, { expire: 0 })
      })

    /**
     * Uncached read straight from the database, for the refresh job: its carry-over
     * and shorts reuse must reflect what's stored now, even when another process
     * (e.g. a local run against the same database) wrote it without clearing our cache.
     */
    const getStoredVideos = z
      .function({
        input: [z.object({ limit: z.int().check(z.positive()) })],
        output: z.readonly(z.array(VideoSchema)),
      })
      .implementAsync(async function getStoredVideos({ limit }): Promise<Video[]> {
        return await readStoredVideos(client, limit)
      })

    const close = z
      .function({
        output: z.void(),
      })
      .implementAsync(async function close() {
        await client.close()
      })

    await client.connect()

    return {
      getChannels,
      updateChannel,
      putLatestVideos,
      getStoredVideos,
      close,
    }
  })

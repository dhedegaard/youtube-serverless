import { type Document, MongoClient } from 'mongodb'
import { revalidateTag, unstable_cache } from 'next/cache'
import * as z from 'zod/mini'
import { Channel } from '../../models/channel'
import { Video } from '../../models/video'
import { normalizeStoredVideo, type StoredVideo } from './normalize-stored-video'

const ChannelSchema = Channel as z.ZodMiniType<Channel, Channel>
const VideoSchema = Video as z.ZodMiniType<Video, Video>

export const createMongoDbClient = z
  .function({
    input: [z.object({ connectionString: z.string().check(z.minLength(1)) })],
  })
  .implementAsync(async function createMongoDbClient({ connectionString }) {
    const databaseName = 'youtube-serverless'

    const client = new MongoClient(connectionString, { appName: 'youtube-serverless' })

    type Collection = 'channels' | 'videos'

    const getCollection = <C extends Document = never>(collectionName: Collection) => {
      const collection = client.db(databaseName).collection<C>(collectionName)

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

    const latestVideosTag = 'latest-videos'

    const putLatestVideos = z
      .function({
        input: [z.object({ videos: z.readonly(z.array(VideoSchema)) })],
        output: z.void(),
      })
      .implementAsync(async function putVideo({ videos }) {
        const { collection } = await getCollection<{ videos: Video[] }>('videos')
        await collection.updateOne({}, { $set: { videos: [...videos] } }, { upsert: true })
        revalidateTag(latestVideosTag, { expire: 0 })
      })

    const readStoredVideos = async (limit: number): Promise<Video[]> => {
      const { collection } = await getCollection<{ videos: StoredVideo[] }>('videos')
      const { videos } = (await collection.findOne()) ?? {}
      return videos == null ? [] : videos.map(normalizeStoredVideo).slice(0, limit)
    }

    /** Cached read for rendering; may lag writes made outside this deployment by up to an hour. */
    const getLatestVideos = z
      .function({
        input: [z.object({ limit: z.int().check(z.positive()) })],
        output: z.readonly(z.array(VideoSchema)),
      })
      .implementAsync(async function getLatestVideos({ limit }): Promise<Video[]> {
        return await unstable_cache(
          () => readStoredVideos(limit),
          ['latest-videos', String(limit)],
          { revalidate: 60 * 60, tags: [latestVideosTag] }
        )()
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
        return await readStoredVideos(limit)
      })

    const close = z
      .function({
        output: z.void(),
      })
      .implementAsync(async function close() {
        // Callers close in `finally`; a rejection there would replace the response the
        // route already chose (e.g. turn a successful write into a bare 500), so log instead.
        try {
          await client.close()
        } catch (error: unknown) {
          console.error('Failed to close the MongoDB client:', error)
        }
      })

    await client.connect()

    return {
      getChannels,
      updateChannel,
      putLatestVideos,
      getLatestVideos,
      getStoredVideos,
      close,
    }
  })

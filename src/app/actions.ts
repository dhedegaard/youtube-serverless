// Deliberately not `'use server'`: only the page (a server component) calls this,
// and as a server action it would also be a public, unauthenticated POST endpoint.
import { cache } from 'react'
import * as z from 'zod/mini'
import { createMongoDbClient } from '../clients/mongodb'
import { Video } from '../models/video'
import { SERVER_ENV } from '../utils/server-env'

const GetVideosResult = z.object({
  videos: z.readonly(z.array(Video as z.ZodMiniType<Video, Video>)),
})
export interface GetVideosResult extends z.infer<typeof GetVideosResult> {}
const _getVideos = cache(
  z
    .function({
      output: GetVideosResult as z.ZodMiniType<GetVideosResult, GetVideosResult>,
    })
    .implementAsync(async function getVideos(): Promise<GetVideosResult> {
      const dbClient = await createMongoDbClient({ connectionString: SERVER_ENV.MONGODB_URI })

      try {
        return {
          videos: await dbClient.getLatestVideos({ limit: 60 }),
        } satisfies GetVideosResult
      } finally {
        await dbClient.close()
      }
    })
)

export async function getVideos(): Promise<GetVideosResult> {
  try {
    return await _getVideos()
  } catch (error: unknown) {
    console.error(error)
    throw new Error('Unknown error', { cause: error })
  }
}

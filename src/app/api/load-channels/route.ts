import { NextRequest, NextResponse } from 'next/server'
import * as z from 'zod/mini'
import { createMongoDbClient } from '../../../clients/mongodb'
import { Channel } from '../../../models/channel'
import { isApiRequestAuthenticated } from '../../../utils/api-helpers'
import { SERVER_ENV } from '../../../utils/server-env'
import { saveChannels } from './save-channels'

export const revalidate = 0

const requestBodySchema = z.object({
  channels: z.array(Channel as z.ZodMiniType<Channel, Channel>).check(z.minLength(1)),
})

interface Result {
  statusCode: number
  message: string
}

export const POST = async (request: NextRequest): Promise<NextResponse<Result>> => {
  if (!isApiRequestAuthenticated(request)) {
    return NextResponse.json<Result>(
      {
        statusCode: 401,
        message: 'Missing or bad authorization header',
      },
      { status: 401 }
    )
  }

  let requestJson: unknown
  try {
    requestJson = await request.json()
  } catch {
    return NextResponse.json<Result>(
      { statusCode: 400, message: 'Missing or bad request body' },
      { status: 400 }
    )
  }

  const requestBodyResult = requestBodySchema.safeParse(requestJson)
  if (!requestBodyResult.success) {
    return NextResponse.json<Result>(
      { statusCode: 400, message: 'Missing or bad request body' },
      { status: 400 }
    )
  }

  const { channels } = requestBodyResult.data

  let dbClient: Awaited<ReturnType<typeof createMongoDbClient>>
  try {
    dbClient = await createMongoDbClient({ connectionString: SERVER_ENV.MONGODB_URI })
  } catch (error: unknown) {
    console.error('Failed to connect to the database:', error)
    return NextResponse.json<Result>(
      { statusCode: 500, message: 'Failed to connect to the database; no channels saved' },
      { status: 500 }
    )
  }

  try {
    // One at a time rather than a bulk write, to keep the db-client interface small.
    const result = await saveChannels(channels, (channel) => dbClient.updateChannel({ channel }))
    if (!result.ok) {
      console.error(`Failed to save channel ${result.failedChannelId}:`, result.error)
      return NextResponse.json<Result>(
        {
          statusCode: 500,
          message: `Saved/updated ${result.savedCount.toString()} of ${channels.length.toString()} channels; failed on ${result.failedChannelId}. Safe to retry.`,
        },
        { status: 500 }
      )
    }
    return NextResponse.json<Result>(
      { statusCode: 200, message: `Saved/updated ${result.savedCount.toString()} channels` },
      { status: 200 }
    )
  } finally {
    await dbClient.close()
  }
}

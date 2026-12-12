import { NextRequest, NextResponse } from 'next/server'
import * as z from 'zod/mini'
import { createMongoDbClient } from '../../../clients/mongodb'
import { Channel } from '../../../models/channel'
import { isApiRequestAuthenticated } from '../../../utils/api-helpers'
import { SERVER_ENV } from '../../../utils/server-env'
import { type SaveChannelsOutcome, saveChannels, saveChannelsResponse } from './save-channels'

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

  const requestBodyResult = await requestBodySchema.safeParseAsync(requestJson)
  if (!requestBodyResult.success) {
    return NextResponse.json<Result>(
      { statusCode: 400, message: 'Missing or bad request body' },
      { status: 400 }
    )
  }

  const { channels } = requestBodyResult.data

  let outcome: SaveChannelsOutcome | null = null
  try {
    const dbClient = await createMongoDbClient({
      connectionString: SERVER_ENV.MONGODB_URI,
    })
    try {
      // NOTE: This is slow and imperative, but we avoid extending the db-client interface any further.
      outcome = await saveChannels({
        channels,
        updateChannel: (channel) => dbClient.updateChannel({ channel }),
      })
    } finally {
      await dbClient.close()
    }
  } catch (error: unknown) {
    // Connecting (or closing) failed: keep any count already reached.
    outcome = { status: 'failed', savedCount: outcome?.savedCount ?? 0, error }
  }

  if (outcome.status === 'failed') {
    console.error(outcome.error)
  }
  const result = saveChannelsResponse(outcome, channels.length)
  return NextResponse.json<Result>(result, { status: result.statusCode })
}

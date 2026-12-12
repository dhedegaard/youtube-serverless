import { NextRequest, NextResponse } from 'next/server'
import * as z from 'zod/mini'
import { createMongoDbClient } from '../../../clients/mongodb'
import { Channel } from '../../../models/channel'
import { isApiRequestAuthenticated } from '../../../utils/api-helpers'
import { SERVER_ENV } from '../../../utils/server-env'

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

  try {
    const dbClient = await createMongoDbClient({
      connectionString: SERVER_ENV.MONGODB_URI,
    })
    try {
      // NOTE: This is slow an imperative, but we avoid extending the db-client interface any further.
      for (const channel of channels) {
        await dbClient.updateChannel({ channel })
      }
    } finally {
      await dbClient.close()
    }
    return NextResponse.json<Result>(
      { statusCode: 200, message: `Saved/updated ${channels.length.toString()} channels` },
      { status: 200 }
    )
  } catch (error: unknown) {
    console.error(error)
    return NextResponse.json<Result>(
      { statusCode: 500, message: 'Internal server error' },
      { status: 500 }
    )
  }
}

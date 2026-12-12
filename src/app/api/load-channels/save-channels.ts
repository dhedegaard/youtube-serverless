import type { Channel } from '../../../models/channel'

export type SaveChannelsOutcome =
  { status: 'saved'; savedCount: number } | { status: 'failed'; savedCount: number; error: unknown }

/**
 * Upsert `channels` one at a time, stopping at the first failure. Never throws: a failure comes
 * back as `failed` with how many were saved before it. Pure aside from the injected
 * `updateChannel`, so the counting is unit-testable.
 *
 * Earlier channels stay saved after a failure. Upserts are keyed on `channelId`, so resending the
 * whole batch is safe.
 */
export const saveChannels = async ({
  channels,
  updateChannel,
}: {
  channels: readonly Channel[]
  updateChannel: (channel: Channel) => Promise<void>
}): Promise<SaveChannelsOutcome> => {
  let savedCount = 0
  for (const channel of channels) {
    try {
      await updateChannel(channel)
    } catch (error: unknown) {
      return { status: 'failed', savedCount, error }
    }
    savedCount += 1
  }
  return { status: 'saved', savedCount }
}

/**
 * The route's response for an outcome. A failed count is "at least": a write can commit on the
 * server while its acknowledgement is lost, so it isn't counted.
 */
export const saveChannelsResponse = (
  outcome: SaveChannelsOutcome,
  totalCount: number
): { statusCode: 200 | 500; message: string } =>
  outcome.status === 'saved'
    ? { statusCode: 200, message: `Saved/updated ${outcome.savedCount.toString()} channels` }
    : {
        statusCode: 500,
        message: `Internal server error after saving at least ${outcome.savedCount.toString()} of ${totalCount.toString()} channels`,
      }

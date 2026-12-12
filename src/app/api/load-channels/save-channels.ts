import type { Channel } from '../../../models/channel'

export interface SaveChannelsSuccess {
  ok: true
  savedCount: number
}
export interface SaveChannelsFailure {
  ok: false
  /** Channels saved before the failure; they stay saved. */
  savedCount: number
  failedChannelId: string
  error: unknown
}
export type SaveChannelsResult = SaveChannelsSuccess | SaveChannelsFailure

/**
 * Save channels one at a time, stopping at the first failure. Saves are upserts,
 * so a failed run can simply be repeated; the result says how far it got.
 */
export const saveChannels = async (
  channels: readonly Channel[],
  save: (channel: Channel) => Promise<void>
): Promise<SaveChannelsResult> => {
  let savedCount = 0
  for (const channel of channels) {
    try {
      await save(channel)
    } catch (error: unknown) {
      return {
        ok: false,
        savedCount,
        failedChannelId: channel.channelId,
        error,
      } satisfies SaveChannelsFailure
    }
    savedCount += 1
  }
  return { ok: true, savedCount } satisfies SaveChannelsSuccess
}

import { expect, test } from 'vitest'
import type { Channel } from '../../../../models/channel'
import { saveChannels, saveChannelsResponse } from '../save-channels'

const channel = (channelId: string): Channel => ({
  channelId,
  channelTitle: `Title ${channelId}`,
  playlist: `UU${channelId}`,
  thumbnail: 'https://example.com/t.jpg',
  channelThumbnail: 'https://example.com/c.jpg',
  channelLink: `https://www.youtube.com/channel/${channelId}`,
})

test('saves every channel in order', async () => {
  const saved: string[] = []
  const outcome = await saveChannels({
    channels: [channel('a'), channel('b')],
    updateChannel: (c) => {
      saved.push(c.channelId)
      return Promise.resolve()
    },
  })

  expect(outcome).toEqual({ status: 'saved', savedCount: 2 })
  expect(saved).toEqual(['a', 'b'])
  expect(saveChannelsResponse(outcome, 2)).toEqual({
    statusCode: 200,
    message: 'Saved/updated 2 channels',
  })
})

test('stops at the first failure and reports how many were saved before it', async () => {
  const error = new Error('write failed')
  const attempted: string[] = []
  const outcome = await saveChannels({
    channels: [channel('a'), channel('b'), channel('boom'), channel('d')],
    updateChannel: (c) => {
      attempted.push(c.channelId)
      return c.channelId === 'boom' ? Promise.reject(error) : Promise.resolve()
    },
  })

  expect(outcome).toEqual({ status: 'failed', savedCount: 2, error })
  // Nothing after the failure is attempted.
  expect(attempted).toEqual(['a', 'b', 'boom'])
  expect(saveChannelsResponse(outcome, 4)).toEqual({
    statusCode: 500,
    message: 'Internal server error after saving at least 2 of 4 channels',
  })
})

test('a failure on the first channel reports zero saved', async () => {
  const outcome = await saveChannels({
    channels: [channel('a')],
    updateChannel: () => Promise.reject(new Error('write failed')),
  })

  expect(outcome).toMatchObject({ status: 'failed', savedCount: 0 })
})

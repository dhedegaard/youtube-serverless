import { expect, test } from 'vitest'
import type { Channel } from '../../../../models/channel'
import { saveChannels } from '../save-channels'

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
  const result = await saveChannels([channel('a'), channel('b')], (c) => {
    saved.push(c.channelId)
    return Promise.resolve()
  })

  expect(result).toEqual({ ok: true, savedCount: 2 })
  expect(saved).toEqual(['a', 'b'])
})

test('stops at the first failure and reports how many were saved', async () => {
  const saved: string[] = []
  const error = new Error('db down')
  const result = await saveChannels([channel('a'), channel('boom'), channel('c')], (c) => {
    if (c.channelId === 'boom') return Promise.reject(error)
    saved.push(c.channelId)
    return Promise.resolve()
  })

  expect(result).toEqual({ ok: false, savedCount: 1, failedChannelId: 'boom', error })
  expect(saved).toEqual(['a'])
})

test('reports nothing saved when the first channel fails', async () => {
  const error = new Error('db down')
  const result = await saveChannels([channel('boom'), channel('b')], () => Promise.reject(error))

  expect(result).toEqual({ ok: false, savedCount: 0, failedChannelId: 'boom', error })
})

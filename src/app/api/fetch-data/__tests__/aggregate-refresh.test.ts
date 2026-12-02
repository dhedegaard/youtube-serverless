import { expect, test } from 'vitest'
import { aggregateRefresh, type VideoWithoutShortClassification } from '../aggregate-refresh'

const video = (
  videoId: string,
  videoPublishedAt: string,
  channelId = 'UCexample'
): VideoWithoutShortClassification => ({
  channelId,
  videoId,
  videoPublishedAt,
  thumbnail: 'https://example.com/thumb.jpg',
  channelTitle: 'Example Channel',
  channelThumbnail: 'https://example.com/chan.jpg',
  channelLink: `https://www.youtube.com/channel/${channelId}`,
  title: `Video ${videoId}`,
  durationInSeconds: 100,
})

const ok = (
  videos: readonly VideoWithoutShortClassification[]
): PromiseFulfilledResult<readonly VideoWithoutShortClassification[]> => ({
  status: 'fulfilled',
  value: videos,
})
const fail = (): PromiseRejectedResult => ({ status: 'rejected', reason: new Error('boom') })

test('all channels succeed → 200, newest-first, capped to limit', () => {
  const result = aggregateRefresh({
    results: [
      ok([video('a', '2024-01-02T00:00:00Z')]),
      ok([video('b', '2024-01-03T00:00:00Z'), video('c', '2024-01-01T00:00:00Z')]),
    ],
    channelIds: ['UC1', 'UC2'],
    priorVideos: [],
    limit: 2,
  })
  expect(result.status).toBe(200)
  expect(result.succeededCount).toBe(2)
  expect(result.failedCount).toBe(0)
  expect(result.carriedOverCount).toBe(0)
  // Newest first (b, a), sliced to 2 so the oldest (c) is dropped.
  expect(result.videosToStore?.map((v) => v.videoId)).toEqual(['b', 'a'])
})

test('some channels fail → 207, storing the survivors', () => {
  const result = aggregateRefresh({
    results: [ok([video('a', '2024-01-01T00:00:00Z', 'UC1')]), fail()],
    channelIds: ['UC1', 'UC2'],
    priorVideos: [],
    limit: 120,
  })
  expect(result.status).toBe(207)
  expect(result.succeededCount).toBe(1)
  expect(result.failedCount).toBe(1)
  expect(result.videosToStore?.map((v) => v.videoId)).toEqual(['a'])
})

test("a failed channel keeps its previously stored videos; succeeded channels' are replaced", () => {
  const result = aggregateRefresh({
    results: [ok([video('new1', '2024-01-05T00:00:00Z', 'UC1')]), fail()],
    channelIds: ['UC1', 'UC2'],
    priorVideos: [
      video('old1', '2024-01-02T00:00:00Z', 'UC1'), // UC1 succeeded: superseded, not carried
      video('kept2', '2024-01-04T00:00:00Z', 'UC2'), // UC2 failed: carried over
      video('kept3', '2024-01-01T00:00:00Z', 'UC2'),
    ],
    limit: 120,
  })
  expect(result.status).toBe(207)
  expect(result.videosToStore?.map((v) => v.videoId)).toEqual(['new1', 'kept2', 'kept3'])
  expect(result.carriedOverCount).toBe(2)
})

test("doesn't revive videos of channels no longer tracked", () => {
  const result = aggregateRefresh({
    results: [ok([]), fail()],
    channelIds: ['UC1', 'UC2'],
    priorVideos: [video('gone', '2024-01-09T00:00:00Z', 'UC-removed')],
    limit: 120,
  })
  expect(result.videosToStore).toEqual([])
  expect(result.carriedOverCount).toBe(0)
})

test('carried-over videos compete for the limit like fresh ones', () => {
  const result = aggregateRefresh({
    results: [
      ok([video('f1', '2024-01-03T00:00:00Z', 'UC1'), video('f2', '2024-01-01T00:00:00Z', 'UC1')]),
      fail(),
    ],
    channelIds: ['UC1', 'UC2'],
    priorVideos: [video('c1', '2024-01-02T00:00:00Z', 'UC2')],
    limit: 2,
  })
  expect(result.videosToStore?.map((v) => v.videoId)).toEqual(['f1', 'c1'])
  // Only what survives the cap counts as carried over.
  expect(result.carriedOverCount).toBe(1)
})

test("unreadable stored set + a failed channel → don't write, 500", () => {
  const result = aggregateRefresh({
    results: [ok([video('a', '2024-01-01T00:00:00Z', 'UC1')]), fail()],
    channelIds: ['UC1', 'UC2'],
    priorVideos: null,
    limit: 120,
  })
  expect(result.videosToStore).toBeNull()
  expect(result.skipWriteReason).toBe('prior-videos-unreadable')
  expect(result.status).toBe(500)
  expect(result.succeededCount).toBe(1)
  expect(result.failedCount).toBe(1)
})

test('unreadable stored set but every channel succeeded → write normally', () => {
  const result = aggregateRefresh({
    results: [ok([video('a', '2024-01-01T00:00:00Z', 'UC1')])],
    channelIds: ['UC1'],
    priorVideos: null,
    limit: 120,
  })
  expect(result.videosToStore?.map((v) => v.videoId)).toEqual(['a'])
  expect(result.skipWriteReason).toBeNull()
  expect(result.status).toBe(200)
})

test('no channel succeeds → 500 and null (do not overwrite stored data)', () => {
  const result = aggregateRefresh({
    results: [fail(), fail()],
    channelIds: ['UC1', 'UC2'],
    priorVideos: [video('kept', '2024-01-01T00:00:00Z', 'UC1')],
    limit: 120,
  })
  expect(result.status).toBe(500)
  expect(result.succeededCount).toBe(0)
  expect(result.failedCount).toBe(2)
  expect(result.videosToStore).toBeNull()
  expect(result.skipWriteReason).toBe('no-channel-succeeded')
})

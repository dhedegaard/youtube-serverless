import { expect, test } from 'vitest'
import {
  describeProbeError,
  interpretShortsProbeResponse,
  summarizeShortsProbes,
} from '../shorts-probe'

test('describes fetch failures with the underlying cause', () => {
  const connReset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })
  expect(describeProbeError(new TypeError('fetch failed', { cause: connReset }))).toBe(
    'TypeError: fetch failed (ECONNRESET)'
  )
  // A cause without a code falls back to its name and message.
  expect(
    describeProbeError(new TypeError('fetch failed', { cause: new Error('other side closed') }))
  ).toBe('TypeError: fetch failed (Error: other side closed)')
  expect(describeProbeError(new DOMException('The operation timed out.', 'TimeoutError'))).toBe(
    'TimeoutError: The operation timed out.'
  )
  expect(describeProbeError('boom')).toBe('unknown error')
})

test('200 means the video is served as a short', () => {
  expect(interpretShortsProbeResponse({ status: 200, location: null })).toEqual({
    isServedAsShort: true,
  })
})

test('a redirect to /watch means it is not a short', () => {
  expect(
    interpretShortsProbeResponse({
      status: 303,
      location: 'https://www.youtube.com/watch?v=9p9G5glK2wo&pp=abc',
    })
  ).toEqual({ isServedAsShort: false })
  // Relative redirects resolve against youtube.com.
  expect(interpretShortsProbeResponse({ status: 302, location: '/watch?v=abc' })).toEqual({
    isServedAsShort: false,
  })
})

test('the EU consent wall is inconclusive, even though its URL mentions the video', () => {
  expect(
    interpretShortsProbeResponse({
      status: 302,
      location:
        'https://consent.youtube.com/m?continue=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabc&gl=DK',
    })
  ).toEqual({ isServedAsShort: null, detail: '302 -> https://consent.youtube.com/m' })
})

test('redirects elsewhere and other statuses are inconclusive', () => {
  expect(
    interpretShortsProbeResponse({ status: 302, location: 'https://www.google.com/sorry/index' })
  ).toEqual({ isServedAsShort: null, detail: '302 -> https://www.google.com/sorry/index' })
  expect(interpretShortsProbeResponse({ status: 302, location: null })).toEqual({
    isServedAsShort: null,
    detail: '302',
  })
  expect(interpretShortsProbeResponse({ status: 429, location: null })).toEqual({
    isServedAsShort: null,
    detail: '429',
  })
})

test('summarizes probe outcomes, keeping one inconclusive detail as a sample', () => {
  expect(
    summarizeShortsProbes([
      { isServedAsShort: true },
      { isServedAsShort: false },
      { isServedAsShort: null, detail: '429' },
      { isServedAsShort: true },
      { isServedAsShort: null, detail: 'TimeoutError' },
    ])
  ).toEqual({ short: 2, notShort: 1, unknown: 2, sampleUnknownDetail: '429' })
  expect(summarizeShortsProbes([])).toEqual({
    short: 0,
    notShort: 0,
    unknown: 0,
    sampleUnknownDetail: null,
  })
})

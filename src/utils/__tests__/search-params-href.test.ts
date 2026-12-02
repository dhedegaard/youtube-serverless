import { expect, test } from 'vitest'
import { buildSearchParamsHref } from '../search-params-href'

const build = (currentSearch: string, hash: string, showShorts: string | undefined) =>
  buildSearchParamsHref({
    pathname: '/',
    currentSearch,
    hash,
    updates: new Map([['showShorts', showShorts]]),
  })

test('sets the managed param', () => {
  expect(build('', '', '1')).toBe('/?showShorts=1')
})

test('removes the managed param, leaving a bare path when nothing else remains', () => {
  expect(build('?showShorts=1', '', undefined)).toBe('/')
  expect(build('?showShorts=1', '', '')).toBe('/')
})

test('keeps unrelated params and the hash', () => {
  expect(build('?utm_source=x&showShorts=1', '#foo', undefined)).toBe('/?utm_source=x#foo')
  expect(build('utm_source=x', '#foo', '1')).toBe('/?utm_source=x&showShorts=1#foo')
})

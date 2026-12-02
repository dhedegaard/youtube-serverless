/**
 * Build the href for a search-params update: set/remove only the `updates`
 * keys, keeping every other query param and the hash as they are. An
 * `undefined` or empty value removes the key.
 */
export const buildSearchParamsHref = ({
  pathname,
  currentSearch,
  hash,
  updates,
}: {
  pathname: string
  /** `location.search`, with or without the leading `?`. */
  currentSearch: string
  /** `location.hash`, including the leading `#`, or empty. */
  hash: string
  updates: ReadonlyMap<string, string | undefined>
}): string => {
  const params = new URLSearchParams(currentSearch)
  for (const [key, value] of updates) {
    if (value == null || value === '') {
      params.delete(key)
    } else {
      params.set(key, value)
    }
  }
  const query = params.toString()
  return `${pathname}${query === '' ? '' : `?${query}`}${hash}`
}

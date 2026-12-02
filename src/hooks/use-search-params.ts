'use client'

import { useSearchParams as useNextSearchParams, usePathname } from 'next/navigation'
import { useCallback, useMemo } from 'react'
import * as z from 'zod/mini'
import { buildSearchParamsHref } from '../utils/search-params-href'

const SearchParams = z.object({
  showShorts: z.optional(z.literal('1')),
})
export interface SearchParams extends z.infer<typeof SearchParams> {}

export const useSearchParams = () => {
  const pathname = usePathname()
  const rawSearchParams = useNextSearchParams()
  const searchParamsResult = useMemo(
    () => SearchParams.safeParse(Object.fromEntries(rawSearchParams.entries())),
    [rawSearchParams]
  )

  // Replaces the params this hook manages and keeps any others (utm_*, …) and
  // the hash.
  const setSearchParams = useCallback(
    (searchParams: SearchParams) => {
      const managedKeys = Object.keys(SearchParams.shape) as (keyof SearchParams)[]
      const href = buildSearchParamsHref({
        pathname,
        currentSearch: window.location.search,
        hash: window.location.hash,
        updates: new Map(managedKeys.map((key) => [key, searchParams[key]])),
      })
      window.history.replaceState(null, '', href)
    },
    [pathname]
  )

  return useMemo(
    () => ({
      searchParams: searchParamsResult.success ? searchParamsResult.data : null,
      setSearchParams,
    }),
    [searchParamsResult, setSearchParams]
  )
}

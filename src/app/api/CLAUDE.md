**Per-channel resilience (both refresh routes):** channels are refreshed independently via
`settleWithConcurrency` (`src/utils/concurrency.ts`: a bounded pool that never throws, so a large
channel set can't burst into rate limits), and one failing channel never aborts the run. The
settled results are fed to a *pure, unit-tested* aggregator — `aggregateRefresh` (`fetch-data`)
and `refreshAllChannels` (`refresh-channels`) — which decides what to persist and shares one
HTTP-status policy (`src/utils/refresh-status.ts`, `refreshStatus`): **no channel succeeded →
500** (and the DB is left untouched rather than blanked — `videosToStore` is `null`), **all
succeeded → 200**, **some succeeded → 207** (store the survivors; in `fetch-data`, failed channels
keep their previously stored videos instead of vanishing until the next run). One `fetch-data`
exception: if channels failed *and* the stored set couldn't be read, it's **500 with nothing
written** (`skipWriteReason: 'prior-videos-unreadable'`), since writing would drop the failed
channels' videos. The empty-guard keys on *channels that succeeded*, not on video count — a
channel with zero uploads is still a success.
When adding logic to a refresh route, keep the fetch/`settleWithConcurrency` call in the route and
the decision in the pure aggregator.

`load-channels` (restore counterpart of `dump-channels`) saves one channel at a time via the
unit-tested `saveChannels`, stopping at the first failure: 500 with "Saved/updated X of N", and
retrying is safe (upserts). `dbClient.close()` never rejects (it logs), so closing in `finally`
can't replace the response a route chose.

**Per-channel resilience (both refresh routes):** channels are refreshed independently via
`Promise.allSettled`, so one failing channel never aborts the run. The settled results are fed
to a *pure, unit-tested* aggregator — `aggregateRefresh` (`fetch-data`) and `refreshAllChannels`
(`refresh-channels`) — which decides what to persist and shares one HTTP-status policy
(`src/utils/refresh-status.ts`, `refreshStatus`): **no channel succeeded → 500** (and the DB is
left untouched rather than blanked — `videosToStore` is `null`), **all succeeded → 200**, **some
succeeded → 207** (store the survivors). The empty-guard keys on *channels that succeeded*, not
on video count — a channel with zero uploads is still a success. When adding logic to a refresh
route, keep the fetch/`allSettled` in the route and the decision in the pure aggregator.

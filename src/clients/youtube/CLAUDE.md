When handling YouTube playlist data, remember deleted/private videos stay in the uploads playlist
with degraded fields (empty thumbnails, no `videoPublishedAt`); they're dropped by whitelisting
`public`/`unlisted` `privacyStatus` rather than blacklisting bad values.

`getVideosForChannelId` treats a `playlistItems` 404 (`playlistNotFound`) as "no videos" on
purpose (`b9d4b4e`): a deleted uploads playlist counts as a successful channel, so its stored
videos are dropped rather than carried over. All live channels answer 200.

The `/shorts/<id>` HEAD probe (`isVideoServedAsShort`) needs the `SOCS=CAI` consent cookie: from EU
IPs (prod runs in EU) YouTube otherwise 302s to consent.youtube.com and nothing gets classified.
Test it with Node `fetch`, not curl: curl's User-Agent skips the consent wall and hides the bug.
A 200 also comes back for private/deleted IDs, so it only means "short" for videos just listed
public.

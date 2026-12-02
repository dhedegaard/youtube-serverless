When handling YouTube playlist data, remember deleted/private videos stay in the uploads playlist
with degraded fields (empty thumbnails, no `videoPublishedAt`); they're dropped by whitelisting
`public`/`unlisted` `privacyStatus` rather than blacklisting bad values.

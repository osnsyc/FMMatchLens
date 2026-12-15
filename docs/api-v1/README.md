# FMMatchLens HTTP API v1

The FMMatchLens 0.9.1 game plugin serves this API over HTTP and WebSocket. Import [openapi.json](openapi.json) into Swagger UI or Postman to browse or test the HTTP endpoints. The WebSocket protocol is documented below.

## Connect

In `BepInEx/config/com.fmmatchlens.plugin.cfg`, set `Enabled` under `[Http]` and restart the game. This setting defaults to `true`.

```ini
[Http]
Enabled = true
```

The HTTP base URL is `http://127.0.0.1:16726/api/v1`. The listener binds to IPv4 loopback, accepts requests without authentication, and allows cross-origin browser requests through `Access-Control-Allow-Origin: *`. All paths below are relative to the HTTP base URL.

```sh
curl http://127.0.0.1:16726/api/v1/health
curl http://127.0.0.1:16726/api/v1/capabilities
curl http://127.0.0.1:16726/api/v1/live
```

A successful health check returns `{"status":"ok","apiVersion":"v1"}`. Use capabilities to discover supported modules, formats, WebSocket topics, and limits. Check `availability` and `state` on the live response to determine whether match data is ready.

JSON properties and enum values use camelCase. The service serializes 64-bit integers, including revisions, event sequences, scan IDs, and Unix millisecond timestamps, as decimal strings. Preserve their precision when comparing them. For GET responses with an `ETag`, send `If-None-Match` and reuse the cached response on `304`. The service negotiates JSON gzip compression through `Accept-Encoding`.

## Live matches

| Method and path | Purpose |
| --- | --- |
| GET `/live` | Get the current session, lifecycle state, score summary, revisions, and available read token. |
| GET `/live/{sid}/snapshot` | Read selected modules at a single revision. |
| GET `/live/{sid}/metadata` | Read match metadata, including teams, venue, and roster. |
| GET `/live/{sid}/frames` | Page through frame changes or read a tick window. |
| GET `/live/{sid}/history` | Download a batch of historical frames as a .fmlens stream. |
| GET `/live/{sid}/events` | Page through a snapshot of logical events. |
| GET `/live/{sid}/events/updates` | Page through logical event changes. |
| GET `/live/{sid}/parts/{id}` | Download a chunk of a large JSON page item. |

Use the `sessionId` returned by `/live` as `sid`. It is null when there is no current session. Availability is `unavailable`, `pending`, or `ready`. Match state is `waiting`, `live`, `ended`, or `interrupted`. The last published match remains readable after the match ends or is interrupted, until the session changes.

Pass the same `readToken` as `at` to read multiple resources at the same revision. A token lasts up to 30 seconds and can be evicted sooner. The `through` field describes the upper bound of a response. If a token expires, make a fresh request to `/live` without `If-None-Match`. Its ETag tracks the match revision and may still match while the token has expired.

### Snapshots and metadata

- `snapshot` accepts a comma-separated `include` list of `summary,motion,statistics,metadata,ratings,momentum,tactics`. The default is `summary`. Requested modules appear as separate properties and may be null when data is unavailable.
- `metadata` defaults to `include=teams,roster,venue`. It also accepts `competition,kits,profiles,attributes,seasonStats`. Its response contains `through` and `metadata`.
- Snapshots, metadata, JSON frames, and events support `team=home|away` and `participantIds` (up to 128 comma-separated player UIDs). When both filters are present, a player must match both. An event can match through either its initiator or recipient.

Example path is `/live/{sid}/snapshot?include=summary,motion,statistics&team=home`.

### Frame and event pagination

A page contains `through`, `items`, `hasMore`, `nextCursor`, and `resumeCursor`. Pass `nextCursor` as `cursor` to continue the same view. Pass an applied `resumeCursor` as `after` to read subsequent changes. Use one cursor parameter per request and keep the session, query mode, and filters consistent. Follow `hasMore` even if a page contains no matching items.

- `frames` accepts `limit` from 1 to 720, defaulting to 64. The default profile is `full`. Other profiles are `motion` and `analysis`. Each analysis page starts with an independent baseline. Later frames can use delta encoding relative to the previous frame.
- In the change stream, `append` adds a frame and `replaceTail` replaces the frame identified by `replacesRevision`. `missingTicksBefore` records gaps before a frame.
- Providing `fromTick`, `toTick`, or `stride` selects a window. Bounds are inclusive and `stride` is 1–1000, defaulting to 1. A window returns the final revision of each selected tick with `operation=window`.
- Event pages accept `limit` from 1 to 1000, defaulting to 200. `eventTypes` accepts up to 256 comma-separated integer event types. Once the event snapshot is complete, use the final `resumeCursor` as `after` on `/events/updates`. Apply `upsert` by `(sessionId, sequenceIndex)` and use `revision` to order updates to the same event. On `removedFromScope`, remove the event from the filtered result.
- A large item can be represented as `{parts, length}`. Fetch each `/parts/{id}` in the given order, concatenate the bytes, check the total against `length`, then decode the UTF-8 JSON item. Chunks expire after 30 seconds or sooner if evicted. Refetch the page if a chunk expires.

[Frontend request and pagination code](../../frontend/src/api/v1Client.ts) · [Analysis decoder](../../frontend/src/api/analysis.ts)

### Binary history

When `historyFormats` includes `fmlens`, `/live/{sid}/history` serves `application/vnd.fmmatchlens.archive`. It accepts `at`, `profile=full|analysis`, `fromTick`, `toTick`, and `stride`. Use the project's .fmlens parser to read it.

- The default request returns historical frames before the mutable tail tick. Pass the `X-FMMatchLens-Resume` response header as `after` to `/frames` with the same profile to fetch the tail and subsequent changes.
- A tick-window request returns the final version of each selected tick and omits the resume header. `X-FMMatchLens-Through` contains the JSON-encoded read upper bound. `X-FMMatchLens-Frame-Count` reports the number of frames in the stream, and `X-FMMatchLens-Frame-Revision` reports the frame-change position.

[Binary history handler](../../src/FMMatchLens.Plugin/Api/V1/BinaryHistory.cs) · [.fmlens parser](../../frontend/src/api/archiveParser.ts)

## WebSocket

Connect to `ws://127.0.0.1:16726/api/v1/ws` and send a JSON text subscription within five seconds. Choose at least one topic advertised by `/capabilities`. The optional `maxRateHz` is an integer from 1 to 20 and defaults to 4. It caps how often the server checks for and sends state changes.

```json
{"type":"subscribe","topics":["lifecycle","summary","initialFrame","historyAvailable","events","metadataChanged"],"maxRateHz":4}
```

- `welcome` arrives when the connection starts or the session changes. It contains `sequence`, `changed`, and `live`, with a `live.readToken` when available. It can include the current `initialFrame` when requested. Initialize existing events from the HTTP event snapshot.
- `state` reports changes and can include `motion`, `statistics`, or `events` based on the subscription. State can be coalesced to the latest revision. Use history and metadata notifications to trigger HTTP reads.
- Reply to `{"type":"ping"}` with `{"type":"pong"}`. The server sends a heartbeat approximately every 15 seconds and closes the connection after about 30 seconds without a pong.
- On `resyncRequired`, a sequence gap, or a disconnect, fetch `/live` again. For the same session, resume from the last successfully applied cursor. Rebuild from a fresh view after a session change or cursor expiry.

[WebSocket handler](../../src/FMMatchLens.Plugin/Api/V1/Subscriptions.cs)

## Archives, match library, and images

| Method and path | Purpose |
| --- | --- |
| GET `/archives` | List completed match archives. |
| GET `/archives/{id}/preview` | Read team statistics and the player of the match when available. |
| GET `/archives/{id}/events` | Page through archive events. `offset` starts at 0 and `limit` defaults to 200 with a maximum of 1000. Continue with `nextOffset`. |
| GET `/archives/{id}/file` | Download the original .fmlens as `application/octet-stream`. The URL-encoded filename is in `X-Archive-File-Name`. |
| GET `/library/status` | Get SQLite availability, catalog revisions, and scan progress. |
| POST `/library/refresh` | Request a refresh with no body. Returns `202` and `{scanId, indexed}`. |
| PATCH `/library/preferences` | Update favorites and last-viewed timestamps in SQLite. |
| GET `/assets/{entity}/{uid}/{kind}` | Get an image. Supported combinations are `club/{uid}/logo`, `comp/{uid}/logo`, and `person/{uid}/portrait`. |

Archive pages are zero-based. `pageSize` defaults to 50 and accepts 1–200. Filters include `season`, `scope=all|mine|recent|favorites`, `competitionUid`, `search`, and the dates `from` and `to` (`YYYY-MM-DD`). Sort by `matchDate`, `startedAt`, `competitionName`, `homeName`, `awayName`, `goals`, or `fileSizeBytes` using `desc=true|false`. The default is descending match date. Request `include=facets,counts` for filter groups and totals. When using `recent` or `favorites`, `localIds` can include up to 256 comma-separated archive references to merge with server-side records.

Use the returned archive `id` as an opaque identifier. With SQLite disabled, the file catalog is still queryable and returns `indexed: false`. After a refresh, poll `/library/status` and compare `completedScanId` or `failedScanId` with the returned `scanId` while the `indexed` mode remains the same.

Preference writes require SQLite and an indexed mapping for each archive. Read `preferenceRevision` from `/archives` or `/library/status`, and send it in `If-Match` enclosed in double quotes. Send 1–256 changes as `application/json`. A `viewed` value is a Unix millisecond string. The newest timestamp is retained.

```json
{"changes":[{"id":"<archive id>","favorite":true,"viewed":"1790000000000"}]}
```

An optional `Idempotency-Key` can be up to 128 characters. For a retry, reuse the key, the `If-Match` value, and the request body. A successful write returns the new `preferenceRevision` and `ETag`.

[Archive and image handlers](../../src/FMMatchLens.Plugin/Api/V1/ArchiveRoutes.cs) · [Library handler](../../src/FMMatchLens.Plugin/Api/V1/LibraryRoutes.cs)

## Errors and recovery

HTTP errors use `application/problem+json` with `type`, `title`, `status`, `code`, and `traceId`.

| Status | Handling |
| --- | --- |
| 400 | Check the parameters, request body, or cursor. Unknown and repeated query parameters are rejected. |
| 404 | Check the route and resource ID. Verify that the requested archive or image is available. |
| 409 `session_changed` | Fetch the current session and rebuild state for it. |
| 410 `cursor_expired` | Get a fresh read view. Resume from a previously applied cursor if it is still valid. |
| 412 or 428 | Fetch the latest preference revision, then confirm and submit the change with `If-Match`. |
| 503 | Follow `Retry-After` and check availability through `/live` or `/library/status`. |

[HTTP dispatch and error handling](../../src/FMMatchLens.Plugin/Api/V1/ApiServer.cs) · [API tests](../../tests/FMMatchLens.Api.Tests/)

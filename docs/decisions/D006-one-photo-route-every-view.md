# D6 — One photo route serves every view

**Views read a photo by `GET /photo/by-card/<cid>`, with `/photo/<box>/<position>` as the fallback.** `app/src/server.ts` `photoUrl` builds both addresses. A view shows the card's own capture photo beside its location before the pull. It is display, not new storage. Photos are filed by the card's own name (D183).

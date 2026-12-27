# Extras: what this fork adds

Everything this fork adds to [armaaar/thndr-mcp](https://github.com/armaaar/thndr-mcp) lives in this folder, so
upstream's files stay as they are and syncing doesn't cause conflicts.

**The rule:** never edit upstream's files. Put a new tool in its own folder here and add it to `extraUseCases` in
`index.ts`. The one exception is `src/container.ts`, with four small touches: the import, `limitedFetch(...)`, passing
that `fetch` on, and `...extraUseCases(market)` at the end of the list. A bug in upstream's code is best fixed upstream.

| Folder        | What it adds                                                                                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `technicals/` | `get_technical_indicators`, `get_technical_summary`, `list_technical_indicators` ([why](technicals/design.md), [reference](technicals/README.md))                                                     |
| `rate-limit/` | One limit for all requests of a process ([why](rate-limit/design.md)): `THNDR_MAX_CONCURRENT_REQUESTS` (8), `THNDR_REQUESTS_PER_SECOND` (10), `THNDR_REQUEST_BURST` (20); `0` turns the first two off |

## Sync with upstream

```sh
git remote add upstream https://github.com/armaaar/thndr-mcp.git   # once
git fetch upstream main && git merge upstream/main
git diff --stat upstream/main   # should list only extras/ and src/container.ts
```

## Check

```sh
npm run typecheck && npx tsc -p extras/tsconfig.json --noEmit
npm test && npx vitest run --config extras/vitest.config.ts
```

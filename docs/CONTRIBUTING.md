# Contributing

1. `pnpm install`, then `pnpm dev:mock` and `BIRDNET_BASE_URL=http://127.0.0.1:8081 pnpm dev`.
2. Keep TypeScript strict, and run `pnpm typecheck && pnpm test && pnpm build` before a pull request.
3. Every user-facing string needs English **and** Norwegian (`apps/web/src/locales/{en,nb}`).
4. New upstream calls need an entry in the `paths` allow-list and an allow-list schema; never pass upstream
   JSON straight through.
5. Show loading, empty and error states. Unknown or failed data is never rendered as zero.
6. Touch targets ≥ 48 px where possible (never < 44 px); check contrast in light and dark mode.
7. Scientific names are identifiers; never generate species facts — omit missing information.

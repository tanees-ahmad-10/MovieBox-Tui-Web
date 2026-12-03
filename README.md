# MovieBox-Tui-Web

Standalone React + TypeScript web implementation of the MovieBox-TUI workflow.

1. Search movies, series and anime.
2. Choose a title, source and quality.
3. Choose audio and subtitles.
4. Use that same selection to play in the in-app player or download.

## Local development
```bash
npm install
npm run dev
npm run typecheck
npm run build
```

## Environment
Set `MOVIEBOX_ENGINE_URL` server-side to a compatible engine service. The API currently reports engine readiness and intentionally does not return fabricated search results. Provider adapter, stream resolver, playback proxy and download pipeline remain to be implemented and verified.

Upstream reference: https://github.com/mesamirh/MovieBox-Tui

This app does not host media. Use only sources and content you are authorized to access.

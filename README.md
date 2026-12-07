# CuePilot — Musical Director Console

A separate, local-first musical director web app built on the same core stack as SLSUFinds:

- Next.js 15 App Router
- React 19
- TypeScript 5
- Supabase JS / SSR packages included for an optional future cloud-sync layer
- Lucide React icons
- Custom responsive CSS
- Installable PWA shell

CuePilot is designed for rehearsals, stage performances, dance productions, school programs, and live musical direction. Its focused workspace keeps the playback controls and upcoming queue together, with a simple CuePilot logo in place of a Now Playing panel and the local library available on demand.

## Features

- **Import a music folder:** On supported Chromium browsers, choose a folder and CuePilot scans its subfolders for audio files. The folder handle is saved locally in IndexedDB so you can request access again later.
- **Import individual tracks:** Use the standard file picker with multiple file selection. Supported extensions include MP3, WAV, M4A, AAC, FLAC, OGG, OPUS, AIFF, WMA, and other common audio formats.
- **Two-deck playback engine:** Uses the Web Audio API for fade-in, fade-out, and next-track crossfades. Falls back to native audio playback when Web Audio is unavailable.
- **Transport controls:** Play, pause, stop, previous, next, seek, master volume, repeat-current-track, repeat-library, and playback-speed adjustment.
- **Focused player and queue:** Keep transport controls, fade settings, tempo tools, and upcoming tracks together in one logo-led console. Open the searchable local library only when needed.
- **Tempo tools:** Adjustable BPM, tap tempo, and an audible metronome click.
- **Keyboard shortcuts:** Space to play/pause, left/right arrows to seek, / to open library search, I to fade in, F to fade out, M to mute, N for next, and S to stop.
- **PWA shell:** Installable on supported browsers. The root app shell can be cached; selected audio files are not copied into the service worker cache and may need to be selected again after a browser restart.
- **Privacy-first:** Music is read from folders/files selected by the user. Tempo preferences stay in the browser's local storage.

## Important browser storage limitation

A website cannot silently browse or read every file on a phone or computer. Browsers deliberately isolate websites from the device's full storage.

CuePilot therefore uses a permission-based approach:

1. Select **Import music folder** and choose the directory you want CuePilot to read.
2. On browsers supporting the File System Access API, CuePilot scans that selected folder and its subfolders. You grant read access through the browser's folder picker.
3. On browsers without folder-picker support, CuePilot falls back to the browser's directory/file chooser. Choose a folder or select multiple audio files, depending on what the browser supports.
4. CuePilot does not access unrelated folders, private app data, or the entire device automatically.

For the most reliable folder picker, use a current desktop Chromium browser (such as Chrome or Edge) over HTTPS or localhost. Some mobile browsers, especially iOS browsers, may only provide the ordinary file picker. The music remains on the device; CuePilot creates temporary object URLs for playback rather than uploading the files. Individual files selected through the multi-file picker are session-only; they need to be selected again after a full page reload.

The app can remember a folder handle in IndexedDB where supported, but browsers may ask you to grant access again after a restart. Removing a track from the library removes it from the current CuePilot session; it does not delete the original music file.

## Run locally

Requires Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

Check the project with:

```bash
npm run typecheck
npm run build
```

No environment variables or Supabase project are required for local playback. `.env.example` reserves optional Supabase URL and anon-key variables for a future cloud-sync or multi-device setlist feature. Never put a Supabase service-role key in browser code.

## Project structure

```text
CuePilot/
├── public/
│   ├── icon.svg
│   └── sw.js
├── src/
│   ├── app/
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   ├── manifest.ts
│   │   └── page.tsx
│   ├── components/
│   │   └── music-director.tsx
│   └── lib/
│       ├── audio-files.ts
│       └── supabase.ts
├── .env.example
├── next.config.ts
├── package.json
└── tsconfig.json
```

## Current scope

This first version is a single-device music console. It does not yet include user accounts, shared playlists, a cloud audio host, Spotify/Apple Music streaming, automatic metadata tagging, or remote control from a second device. The Supabase packages are included to keep the stack aligned with the source project, but cloud sync is intentionally not required for the core app.

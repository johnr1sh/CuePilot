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

- **Import a music folder:** On supported Chromium browsers, choose a folder and CuePilot scans its subfolders for audio files. CuePilot saves the selected folder handle and a local audio copy in IndexedDB so the library can be rebuilt after a refresh. If the browser asks for permission again, use the Reconnect action in the library.
- **Import individual tracks:** Use the standard file picker with multiple file selection. Supported extensions include MP3, WAV, M4A, AAC, FLAC, OGG, OPUS, AIFF, WMA, and other common audio formats.
- **Two-deck playback engine:** Uses the Web Audio API for fade-in, fade-out, and next-track crossfades. Falls back to native audio playback when Web Audio is unavailable.
- **Transport controls:** Play, pause, stop, previous, next, seek, master volume, repeat-current-track, repeat-library, and playback-speed adjustment.
- **Focused player and queue:** Keep transport controls, fade settings, tempo tools, and upcoming tracks together in one logo-led console. The playback order is separate from the library, so moving or playing queue items does not remove or reorder the library itself. Queue order, recent playback history, and player settings are restored locally.
- **Contingency-friendly queue jumps:** Selecting a later queue item moves it to the playhead while keeping the skipped items behind it. If a track is manually interrupted before 60 seconds of actual playback, it is returned to the upcoming queue after the selected track. After 60 seconds it is treated as consumed from the upcoming queue; a naturally completed track is consumed even if it is shorter than one minute. These actions never delete the original library entry.
- **Tempo tools:** Adjustable BPM, tap tempo, and an audible metronome click.
- **Keyboard shortcuts:** Space to play/pause, left/right arrows to seek, / to open library search, I to fade in, F to fade out, M to mute, N for next, and S to stop.
- **PWA shell:** Installable on supported browsers. The root app shell can be cached. Audio files are stored separately in the browser's IndexedDB, not in the service worker cache.
- **Privacy-first:** Music is read only from folders/files selected by the user. Audio copies, folder handles, queue order, bumper marks, and player settings stay in this browser's local storage.

## Important browser storage limitation

A website cannot silently browse or read every file on a phone or computer. Browsers deliberately isolate websites from the device's full storage.

CuePilot therefore uses a permission-based approach:

1. Select **Import music folder** and choose the directory you want CuePilot to read.
2. On browsers supporting the File System Access API, CuePilot scans that selected folder and its subfolders. You grant read access through the browser's folder picker.
3. On browsers without folder-picker support, CuePilot falls back to the browser's directory/file chooser. Choose a folder or select multiple audio files, depending on what the browser supports.
4. CuePilot does not access unrelated folders, private app data, or the entire device automatically.

For the most reliable folder picker, use a current Chromium browser over HTTPS or localhost. Some mobile browsers may only provide the ordinary file picker. CuePilot stores a local copy of each selected audio file in IndexedDB on the same device so imported tracks can be restored after refresh; audio is not uploaded to a server. The app also saves the selected folder handle when the browser supports it. If permission is no longer granted after a restart, open Music library and choose **Reconnect**. Cached tracks remain available while folder access is pending.

CuePilot requests persistent browser storage where supported, but browsers and users can still clear site data or remove storage. Storage can also fail when the device is out of space, so keep original files as backups. Removing a track from the CuePilot library deletes its local cached copy and queue entry, but does not delete the original file from the selected folder or device.

## Run locally

Requires Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000.

Check the project with:

```bash
npm test
npm run typecheck
npm run build
```

Queue interruption, queue restoration, and repeat-library decisions are covered by built-in Node.js tests.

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
│       ├── queue-logic.mjs
│       ├── queue-logic.d.mts
│       └── supabase.ts
├── tests/
│   └── queue-logic.test.mjs
├── .env.example
├── next.config.ts
├── package.json
└── tsconfig.json
```

## Current scope

This first version is a single-device music console. It does not yet include user accounts, shared playlists, a cloud audio host, Spotify/Apple Music streaming, automatic metadata tagging, or remote control from a second device. The Supabase packages are included to keep the stack aligned with the source project, but cloud sync is intentionally not required for the core app.

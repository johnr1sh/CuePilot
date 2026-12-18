'use client';

import {
  Activity,
  AudioWaveform,
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronUp,
  CircleStop,
  Disc3,
  FolderOpen,
  GripVertical,
  Library,
  Keyboard,
  ListMusic,
  Pause,
  Play,
  Moon,
  Sun,
  Plus,
  RadioTower,
  Repeat2,
  Search,
  SkipBack,
  SkipForward,
  Timer,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react';
import {
  type AudioTrack,
  type DirectoryEntry,
  type DirectoryPickerWindow,
  formatDuration,
  formatFileSize,
  getSavedAudioEntries,
  getSavedDirectoryHandle,
  isAudioFile,
  makeTrack,
  removeSavedAudioEntry,
  requestPersistentAudioStorage,
  saveAudioEntries,
  saveDirectoryHandle,
  scanAudioDirectory,
} from '@/lib/audio-files';
import {
  getNextProgramQueueTarget,
  normalizeQueueOrder,
  reorderQueueForSelection,
} from '@/lib/queue-logic.mjs';
import { formatCueTimestamp, normalizeCueEntries, parseCueLines } from '@/lib/cue-markers.mjs';
import { type CSSProperties, type DragEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

const LIBRARY_STATE_KEY = 'cuepilot-library-state-v2';
const BUMPER_FADE_SECONDS = 0.5;

type PlaybackClock = { startedAt: number | null; elapsedSeconds: number };
type TrackCue = { seconds: number; title: string };

type SavedLibraryState = {
  trackCues?: Record<string, TrackCue[]>;
  queueOrder?: string[];
  currentTrackId?: string;
  currentTime?: number;
  bumperTrackIds?: string[];
  masterVolume?: number;
  playbackRate?: number;
  playbackHistoryIds?: string[];
  fadeInSeconds?: number;
  fadeOutSeconds?: number;
  crossfadeSeconds?: number;
  loopTrack?: boolean;
  repeatLibrary?: boolean;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function playbackClockElapsed(clock: PlaybackClock): number {
  return clock.elapsedSeconds + (clock.startedAt === null ? 0 : (performance.now() - clock.startedAt) / 1000);
}

function startPlaybackClock(clock: PlaybackClock): void {
  if (clock.startedAt === null) clock.startedAt = performance.now();
}

function pausePlaybackClock(clock: PlaybackClock): void {
  if (clock.startedAt !== null) {
    clock.elapsedSeconds += (performance.now() - clock.startedAt) / 1000;
    clock.startedAt = null;
  }
}

function resetPlaybackClock(clock: PlaybackClock): void {
  clock.startedAt = null;
  clock.elapsedSeconds = 0;
}


type TimingStepperProps = {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
};

function TimingStepper({ id, label, value, min, max, step, onChange }: TimingStepperProps) {
  const [draft, setDraft] = useState(value.toFixed(1));
  const inputRef = useRef<HTMLInputElement>(null);
  const normalize = (next: number) => Number(clamp(Math.round(next / step) * step, min, max).toFixed(2));

  useEffect(() => {
    if (document.activeElement !== inputRef.current) setDraft(value.toFixed(1));
  }, [value]);

  const commit = () => {
    const parsed = Number(draft);
    if (!draft.trim() || !Number.isFinite(parsed)) {
      setDraft(value.toFixed(1));
      return;
    }
    const next = normalize(parsed);
    onChange(next);
    setDraft(next.toFixed(1));
  };

  const adjust = (direction: -1 | 1) => {
    const next = normalize(value + step * direction);
    onChange(next);
    setDraft(next.toFixed(1));
  };

  return (
    <div className="timing-stepper">
      <input ref={inputRef} id={id} type="number" inputMode="decimal" aria-label={label} min={min} max={max} step={step} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
      <div className="timing-stepper-arrows">
        <button type="button" aria-label={`Increase ${label.toLowerCase()}`} onMouseDown={(event) => event.preventDefault()} onClick={() => adjust(1)} disabled={value >= max}><ChevronUp size={13} /></button>
        <button type="button" aria-label={`Decrease ${label.toLowerCase()}`} onMouseDown={(event) => event.preventDefault()} onClick={() => adjust(-1)} disabled={value <= min}><ChevronDown size={13} /></button>
      </div>
      <span className="timing-stepper-unit">s</span>
    </div>
  );
}

export default function MusicDirector() {
  const audioRefs = useRef<Array<HTMLAudioElement | null>>([null, null]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const deckGainRefs = useRef<Array<GainNode | null>>([null, null]);
  const sourceCreatedRef = useRef([false, false]);
  const nativeFadeTimersRef = useRef<Array<number | null>>([null, null]);
  const tracksRef = useRef<AudioTrack[]>([]);
  const trackUrlsRef = useRef<string[]>([]);
  const currentTrackIdRef = useRef('');
  const restorePositionRef = useRef<{ trackId: string; seconds: number } | null>(null);
  const playbackHistoryRef = useRef<string[]>([]);
  const bumperReturnTrackIdRef = useRef('');
  const bumperOriginTrackIdRef = useRef('');
  const playbackClockRef = useRef<PlaybackClock>({ startedAt: null, elapsedSeconds: 0 });
  const deckTrackIdsRef = useRef(['', '']);
  const activeDeckRef = useRef(0);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const shortcutsMenuRef = useRef<HTMLDivElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const savedDirectoryRef = useRef<DirectoryEntry | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const lastAudibleVolumeRef = useRef(82);
  const notificationTimerRef = useRef<number | null>(null);
  const fadeStopTimerRef = useRef<number | null>(null);
  const pendingTransitionTimerRef = useRef<number | null>(null);
  const playbackRequestRef = useRef(0);
  const cueSeekInProgressRef = useRef(false);

  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [themeHydrated, setThemeHydrated] = useState(false);
  const [tracks, setTracks] = useState<AudioTrack[]>([]);
  const [queueOrder, setQueueOrder] = useState<string[]>([]);
  const queueOrderRef = useRef<string[]>([]);
  const sequenceListRef = useRef<HTMLDivElement>(null);
  const previousSequenceRectsRef = useRef<Map<string, DOMRect> | null>(null);
  const [libraryHydrated, setLibraryHydrated] = useState(false);
  const [savedFolderNeedsAccess, setSavedFolderNeedsAccess] = useState(false);
  const [bumperTrackIds, setBumperTrackIds] = useState<Set<string>>(() => new Set());
  const draggedTrackIdRef = useRef('');
  const [draggedTrackId, setDraggedTrackId] = useState('');
  const [sequenceDropTarget, setSequenceDropTarget] = useState<{ trackId: string; position: 'before' | 'after' } | null>(null);
  const [currentTrackId, setCurrentTrackId] = useState('');
  const [activeDeck, setActiveDeck] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [masterVolume, setMasterVolume] = useState(82);
  const [fadeInSeconds, setFadeInSeconds] = useState(1.5);
  const [fadeOutSeconds, setFadeOutSeconds] = useState(3);
  const [crossfadeSeconds, setCrossfadeSeconds] = useState(2.5);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopTrack, setLoopTrack] = useState(false);
  const [repeatLibrary, setRepeatLibrary] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [bpm, setBpm] = useState(100);
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [tapFlash, setTapFlash] = useState(false);
  const [message, setMessage] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [savedFolderAvailable, setSavedFolderAvailable] = useState(false);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [savedFolderName, setSavedFolderName] = useState('');
  const [trackCues, setTrackCues] = useState<Record<string, TrackCue[]>>({});
  const [cueDraft, setCueDraft] = useState('');

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem('cuepilot-theme');
      if (savedTheme === 'dark' || savedTheme === 'light') setTheme(savedTheme);
    } catch {
      // Theme remains usable for this session when storage is unavailable.
    } finally {
      setThemeHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!themeHydrated) return;
    document.documentElement.style.colorScheme = theme;
    try {
      window.localStorage.setItem('cuepilot-theme', theme);
    } catch {
      // Keep the selected theme for the current session.
    }
  }, [theme, themeHydrated]);

  useEffect(() => {
    type ScreenWakeLockSentinel = {
      released: boolean;
      release: () => Promise<void>;
      addEventListener: (type: 'release', listener: () => void, options?: AddEventListenerOptions | boolean) => void;
    };
    type NavigatorWithWakeLock = Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<ScreenWakeLockSentinel>;
      };
    };

    const wakeLockApi = (navigator as NavigatorWithWakeLock).wakeLock;
    if (!wakeLockApi) return;

    let wakeLock: ScreenWakeLockSentinel | null = null;
    let requestInFlight = false;
    let visibleAgainDuringRequest = false;
    let disposed = false;

    const requestWakeLock = async () => {
      if (disposed || document.visibilityState !== 'visible') return;
      if (requestInFlight) {
        visibleAgainDuringRequest = true;
        return;
      }
      if (wakeLock && !wakeLock.released) return;

      requestInFlight = true;
      visibleAgainDuringRequest = false;

      try {
        const sentinel = await wakeLockApi.request('screen');

        if (disposed || document.visibilityState !== 'visible') {
          void sentinel.release().catch(() => undefined);
          return;
        }

        wakeLock = sentinel;
        sentinel.addEventListener('release', () => {
          if (wakeLock === sentinel) wakeLock = null;
          if (!disposed && document.visibilityState === 'visible') {
            void requestWakeLock();
          }
        }, { once: true });
      } catch {
        // Unsupported policies, low battery, and power-saving modes can deny a lock.
        // Retry on the next transition back to a visible document.
      } finally {
        requestInFlight = false;
        if (!disposed && visibleAgainDuringRequest && document.visibilityState === 'visible') {
          visibleAgainDuringRequest = false;
          void requestWakeLock();
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    void requestWakeLock();

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      const activeLock = wakeLock;
      wakeLock = null;
      if (activeLock && !activeLock.released) {
        void activeLock.release().catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    if (!shortcutsOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !shortcutsMenuRef.current?.contains(event.target)) {
        setShortcutsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShortcutsOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [shortcutsOpen]);

  const currentTrack = useMemo(
    () => tracks.find((track) => track.id === currentTrackId) ?? null,
    [tracks, currentTrackId],
  );
  const currentCues = trackCues[currentTrackId] ?? [];
  const activeCueIndex = currentCues.reduce(
    (activeIndex, cue, index) => cue.seconds <= currentTime ? index : activeIndex,
    -1,
  );

  const captureSequencePositions = () => {
    const list = sequenceListRef.current;
    if (!list) return;
    const positions = new Map<string, DOMRect>();
    list.querySelectorAll<HTMLElement>('[data-sequence-id]').forEach((element) => {
      const id = element.dataset.sequenceId;
      if (id) positions.set(id, element.getBoundingClientRect());
    });
    previousSequenceRectsRef.current = positions;
  };

  useLayoutEffect(() => {
    const previous = previousSequenceRectsRef.current;
    if (!previous?.size) return;
    previousSequenceRectsRef.current = null;

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const list = sequenceListRef.current;
    if (!list) return;

    list.querySelectorAll<HTMLElement>('[data-sequence-id]').forEach((element) => {
      const id = element.dataset.sequenceId;
      if (!id) return;
      const before = previous.get(id);
      if (!before) return;
      const after = element.getBoundingClientRect();
      const deltaY = before.top - after.top;
      const deltaX = before.left - after.left;
      if (Math.abs(deltaY) < 1 && Math.abs(deltaX) < 1) return;

      element.animate(
        [
          { transform: `translate(${deltaX}px, ${deltaY}px)` },
          { transform: 'translate(0, 0)' },
        ],
        {
          duration: 280,
          easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)',
        },
      );
    });
  }, [queueOrder]);

  const sequenceItems = useMemo(() => {
    const statusCursorTrackId = bumperTrackIds.has(currentTrackId) && bumperOriginTrackIdRef.current
      ? bumperOriginTrackIdRef.current
      : currentTrackId;
    const currentIndex = queueOrder.indexOf(statusCursorTrackId);
    const byId = new Map(tracks.map((track) => [track.id, track]));
    return queueOrder
      .map((id, index) => {
        const track = byId.get(id);
        if (!track) return null;
        const status = id === currentTrackId
          ? isPlaying ? 'playing' : currentTime > 0 ? 'paused' : 'ready'
          : currentIndex >= 0 && index < currentIndex && !bumperTrackIds.has(id) ? 'done' : 'upcoming';
        return { track, index, status };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [queueOrder, tracks, currentTrackId, isPlaying, currentTime, bumperTrackIds]);

  const filteredTracks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return tracks;
    return tracks.filter((track) =>
      `${track.name} ${track.artist} ${track.fileName} ${track.relativePath}`.toLowerCase().includes(query),
    );
  }, [tracks, searchQuery]);

  const notify = useCallback((text: string) => {
    setMessage(text);
    if (notificationTimerRef.current !== null) window.clearTimeout(notificationTimerRef.current);
    notificationTimerRef.current = window.setTimeout(() => {
      setMessage('');
      notificationTimerRef.current = null;
    }, 4200);
  }, []);

  const addEntries = useCallback(
    async (entries: Array<{ file: File; relativePath: string }>, persist = true, silent = false): Promise<number> => {
      const known = new Set(tracksRef.current.map((track) => track.id));
      const added: AudioTrack[] = [];
      for (const entry of entries) {
        if (!isAudioFile(entry.file)) continue;
        const track = makeTrack(entry.file, entry.relativePath);
        if (known.has(track.id)) {
          URL.revokeObjectURL(track.url);
          continue;
        }
        known.add(track.id);
        trackUrlsRef.current.push(track.url);
        added.push(track);
      }
      if (added.length) {
        const next = [...tracksRef.current, ...added];
        tracksRef.current = next;
        setTracks(next);
        const nextQueue = [...queueOrderRef.current];
        for (const track of added) if (!nextQueue.includes(track.id)) nextQueue.push(track.id);
        queueOrderRef.current = nextQueue;
        setQueueOrder(nextQueue);
        if (!currentTrackIdRef.current) {
          currentTrackIdRef.current = added[0].id;
          setCurrentTrackId(added[0].id);
        }
        if (persist) {
          try {
            await saveAudioEntries(added.map((track) => ({ file: track.file, relativePath: track.relativePath })));
          } catch {
            notify('Tracks are available for this session, but the browser could not save a local backup. Check device storage permissions.');
          }
        }
        if (!silent) notify(`${added.length} ${added.length === 1 ? 'track' : 'tracks'} added to your library.`);
      } else if (!entries.length) {
        notify('No supported audio files were found in that selection.');
      } else if (persist && !silent) {
        notify('Those tracks are already in your library.');
      }
      return added.length;
    },
    [notify],
  );

  const ensureAudioGraph = useCallback(async (): Promise<boolean> => {
    const AudioContextConstructor = window.AudioContext;
    if (!AudioContextConstructor) return false;

    try {
      if (!audioContextRef.current) {
        const context = new AudioContextConstructor();
        const master = context.createGain();
        master.gain.value = masterVolume / 100;
        master.connect(context.destination);
        audioContextRef.current = context;
        masterGainRef.current = master;
      }

      const context = audioContextRef.current;
      if (context.state === 'suspended') await context.resume();

      audioRefs.current.forEach((audio, index) => {
        if (!audio || sourceCreatedRef.current[index]) return;
        const source = context.createMediaElementSource(audio);
        audio.volume = 1;
        const deckGain = context.createGain();
        deckGain.gain.value = index === activeDeckRef.current ? 1 : 0;
        source.connect(deckGain);
        deckGain.connect(masterGainRef.current!);
        deckGainRefs.current[index] = deckGain;
        sourceCreatedRef.current[index] = true;
      });
      return true;
    } catch {
      return false;
    }
  }, [masterVolume]);

  const setDeckGain = useCallback((deck: number, target: number, seconds: number) => {
    const audio = audioRefs.current[deck];
    const gain = deckGainRefs.current[deck];
    const context = audioContextRef.current;
    const nextTarget = clamp(target, 0, 1);
    const nativeTarget = nextTarget * (masterVolume / 100);

    if (gain && context) {
      const now = context.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      if (seconds > 0) gain.gain.linearRampToValueAtTime(nextTarget, now + seconds);
      else gain.gain.setValueAtTime(nextTarget, now);
      return;
    }

    if (!audio) return;
    const oldTimer = nativeFadeTimersRef.current[deck];
    if (oldTimer !== null) window.clearInterval(oldTimer);
    const start = audio.volume;
    const startedAt = performance.now();
    if (seconds <= 0) {
      audio.volume = nativeTarget;
      return;
    }
    nativeFadeTimersRef.current[deck] = window.setInterval(() => {
      const progress = clamp((performance.now() - startedAt) / (seconds * 1000), 0, 1);
      audio.volume = start + (nativeTarget - start) * progress;
      if (progress >= 1) {
        const timer = nativeFadeTimersRef.current[deck];
        if (timer !== null) window.clearInterval(timer);
        nativeFadeTimersRef.current[deck] = null;
      }
    }, 24);
  }, [masterVolume]);

  const seekToCue = useCallback(async (targetSeconds: number) => {
    const deck = activeDeckRef.current;
    const audio = audioRefs.current[deck];
    const track = tracksRef.current.find((item) => item.id === currentTrackIdRef.current);
    if (!audio || !track) return;

    const audioDuration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    if (audioDuration > 0 && targetSeconds >= audioDuration) {
      notify('That cue is at or beyond the end of this track.');
      return;
    }
    const target = Math.max(0, targetSeconds);

    cueSeekInProgressRef.current = true;
    const requestId = ++playbackRequestRef.current;
    if (pendingTransitionTimerRef.current !== null) {
      window.clearTimeout(pendingTransitionTimerRef.current);
      pendingTransitionTimerRef.current = null;
    }
    if (fadeStopTimerRef.current !== null) {
      window.clearTimeout(fadeStopTimerRef.current);
      fadeStopTimerRef.current = null;
    }

    const hasGraph = await ensureAudioGraph();
    if (requestId !== playbackRequestRef.current) return;

    const fadeDownDuration = audio.paused ? 0 : fadeOutSeconds;
    setDeckGain(deck, 0, fadeDownDuration);
    if (fadeDownDuration > 0) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, fadeDownDuration * 1000));
    }
    if (requestId !== playbackRequestRef.current) return;

    pausePlaybackClock(playbackClockRef.current);
    audio.pause();
    try {
      audio.currentTime = target;
    } catch {
      cueSeekInProgressRef.current = false;
      setDeckGain(deck, 1, 0);
      notify('Cue jump failed because the audio position is not ready yet.');
      return;
    }
    resetPlaybackClock(playbackClockRef.current);
    setCurrentTime(target);
    setDeckGain(deck, 0, 0);
    if (!hasGraph) audio.volume = 0;

    try {
      await audio.play();
      if (requestId !== playbackRequestRef.current) return;
      startPlaybackClock(playbackClockRef.current);
      setIsPlaying(true);
      setDeckGain(deck, 1, fadeInSeconds);
      cueSeekInProgressRef.current = false;
      notify(`Jumped to ${formatCueTimestamp(target)} — ${track.name}`);
    } catch {
      if (requestId !== playbackRequestRef.current) return;
      cueSeekInProgressRef.current = false;
      setDeckGain(deck, 1, 0);
      if (!hasGraph) audio.volume = masterVolume / 100;
      setIsPlaying(false);
      notify('The cue position was selected, but playback could not start. Press Play to resume.');
    }
  }, [ensureAudioGraph, fadeInSeconds, fadeOutSeconds, masterVolume, notify, setDeckGain]);

  const addCueLines = useCallback(() => {
    if (!currentTrackId || !cueDraft.trim()) return;
    const validDuration = duration > 0 ? duration : Number.POSITIVE_INFINITY;
    const parsed = parseCueLines(cueDraft, validDuration);
    const merged = normalizeCueEntries([...currentCues, ...parsed], validDuration);
    const addedCount = merged.length - currentCues.length;
    if (addedCount <= 0) {
      notify('No new cue points were added. Use one line per cue, such as 1:30 - Chorus.');
      return;
    }
    setTrackCues((current) => ({ ...current, [currentTrackId]: merged }));
    setCueDraft('');
    const lineCount = cueDraft.split(/\r?\n/).filter((line) => line.trim()).length;
    const skippedCount = Math.max(0, lineCount - addedCount);
    notify(`Added ${addedCount} cue ${addedCount === 1 ? 'point' : 'points'}${skippedCount ? `; skipped ${skippedCount} invalid or duplicate ${skippedCount === 1 ? 'line' : 'lines'}` : ''}.`);
  }, [currentCues, currentTrackId, cueDraft, duration, notify]);

  const removeCue = useCallback((seconds: number, title: string) => {
    if (!currentTrackId) return;
    setTrackCues((current) => ({
      ...current,
      [currentTrackId]: (current[currentTrackId] ?? []).filter(
        (cue) => cue.seconds !== seconds || cue.title !== title,
      ),
    }));
  }, [currentTrackId]);

  useEffect(() => {
    setCueDraft('');
  }, [currentTrackId]);

  const updateCurrentTrack = useCallback((trackId: string) => {
    const previousId = currentTrackIdRef.current;
    if (previousId !== trackId) {
      pausePlaybackClock(playbackClockRef.current);
      if (previousId && tracksRef.current.some((track) => track.id === previousId)) {
        playbackHistoryRef.current = [...playbackHistoryRef.current.filter((id) => id !== trackId), previousId].slice(-100);
      }
      resetPlaybackClock(playbackClockRef.current);
    }
    currentTrackIdRef.current = trackId;
    setCurrentTrackId(trackId);
    setCurrentTime(0);
    const track = tracksRef.current.find((item) => item.id === trackId);
    setDuration(track?.duration ?? 0);
  }, []);

  const playTrack = useCallback(
    async (trackId: string, options?: { fadeIn?: boolean; deck?: number }) => {
      cueSeekInProgressRef.current = false;
      const requestId = ++playbackRequestRef.current;
      if (pendingTransitionTimerRef.current !== null) {
        window.clearTimeout(pendingTransitionTimerRef.current);
        pendingTransitionTimerRef.current = null;
      }
      const track = tracksRef.current.find((item) => item.id === trackId);
      if (!track) return;
      const deck = options?.deck ?? activeDeckRef.current;
      const audio = audioRefs.current[deck];
      if (!audio) return;

      if (fadeStopTimerRef.current !== null) {
        window.clearTimeout(fadeStopTimerRef.current);
        fadeStopTimerRef.current = null;
      }
      const hasGraph = await ensureAudioGraph();
      if (requestId !== playbackRequestRef.current) return;
      deckTrackIdsRef.current[deck] = track.id;
      if (audio.src !== track.url) {
        audio.pause();
        audio.src = track.url;
        audio.load();
      }
      audio.playbackRate = playbackRate;
      audio.loop = bumperTrackIds.has(track.id) ? false : loopTrack;
      audio.currentTime = 0;
      if (currentTrackIdRef.current === trackId) resetPlaybackClock(playbackClockRef.current);
      if (!hasGraph) audio.volume = options?.fadeIn === false ? masterVolume / 100 : 0;
      if (hasGraph) {
        setDeckGain(deck, options?.fadeIn === false ? 1 : 0, 0);
      }

      if (!bumperTrackIds.has(track.id)) {
        bumperReturnTrackIdRef.current = '';
        bumperOriginTrackIdRef.current = '';
      }
      updateCurrentTrack(track.id);
      activeDeckRef.current = deck;
      setActiveDeck(deck);
      try {
        await audio.play();
        if (requestId !== playbackRequestRef.current) return;
        setIsPlaying(true);
        if (options?.fadeIn !== false) {
          setDeckGain(deck, 1, bumperTrackIds.has(track.id) ? BUMPER_FADE_SECONDS : fadeInSeconds);
        }
        startPlaybackClock(playbackClockRef.current);
      } catch {
        if (requestId !== playbackRequestRef.current) return;
        setIsPlaying(false);
        notify('Playback was blocked by the browser. Press Play again to start the track.');
      }
    },
    [bumperTrackIds, ensureAudioGraph, fadeInSeconds, loopTrack, masterVolume, notify, playbackRate, setDeckGain, updateCurrentTrack],
  );

  const prepareQueueSelection = useCallback((trackId: string) => {
    const nextOrder = reorderQueueForSelection(
      queueOrderRef.current,
      currentTrackIdRef.current,
      trackId,
      playbackClockElapsed(playbackClockRef.current),
    );
    if (
      nextOrder.length === queueOrderRef.current.length &&
      nextOrder.every((id, index) => id === queueOrderRef.current[index])
    ) return;

    queueOrderRef.current = nextOrder;
    setQueueOrder(nextOrder);
  }, []);

  const playQueuedTrack = useCallback(async (trackId: string) => {
    if (!tracksRef.current.some((track) => track.id === trackId)) return;
    const originTrackId = currentTrackIdRef.current;
    prepareQueueSelection(trackId);
    if (bumperTrackIds.has(trackId)) {
      const returnCursor = originTrackId && !bumperTrackIds.has(originTrackId)
        ? originTrackId
        : trackId;
      const nextProgram = getNextProgramQueueTarget(
        queueOrderRef.current,
        returnCursor,
        trackId,
        repeatLibrary,
      );
      bumperOriginTrackIdRef.current = originTrackId;
      bumperReturnTrackIdRef.current = nextProgram.trackId ?? '';
    } else {
      bumperOriginTrackIdRef.current = '';
      bumperReturnTrackIdRef.current = '';
    }
    await playTrack(trackId, { fadeIn: true });
  }, [bumperTrackIds, playTrack, prepareQueueSelection, repeatLibrary]);

  const togglePlay = useCallback(async () => {
    cueSeekInProgressRef.current = false;
    const requestId = ++playbackRequestRef.current;
    if (pendingTransitionTimerRef.current !== null) {
      window.clearTimeout(pendingTransitionTimerRef.current);
      pendingTransitionTimerRef.current = null;
    }
    if (fadeStopTimerRef.current !== null) {
      window.clearTimeout(fadeStopTimerRef.current);
      fadeStopTimerRef.current = null;
    }
    const audio = audioRefs.current[activeDeckRef.current];
    const selectedTrack = tracksRef.current.find((track) => track.id === currentTrackIdRef.current);
    if (!currentTrackIdRef.current || !selectedTrack) {
      const firstId = queueOrderRef.current[0] ?? tracksRef.current[0]?.id;
      if (firstId) await playTrack(firstId);
      else notify('Import music to begin building your library.');
      return;
    }
    if (!audio) return;
    if (audio.src !== selectedTrack.url) {
      audio.src = selectedTrack.url;
      audio.load();
      audio.currentTime = 0;
      deckTrackIdsRef.current[activeDeckRef.current] = selectedTrack.id;
      setDuration(selectedTrack.duration);
      setCurrentTime(0);
    }
    if (audio && !audio.paused) {
      const deck = activeDeckRef.current;
      const pauseFadeSeconds = 1.5;
      setDeckGain(deck, 0, pauseFadeSeconds);
      fadeStopTimerRef.current = window.setTimeout(() => {
        if (requestId !== playbackRequestRef.current || activeDeckRef.current !== deck) return;
        pausePlaybackClock(playbackClockRef.current);
        audio.pause();
        setCurrentTime(audio.currentTime);
        setIsPlaying(false);
        setDeckGain(deck, 1, 0);
        fadeStopTimerRef.current = null;
      }, pauseFadeSeconds * 1000 + 80);
      return;
    }
    if (audio.currentTime === 0 || (Number.isFinite(audio.duration) && audio.currentTime >= audio.duration)) {
      audio.currentTime = 0;
      resetPlaybackClock(playbackClockRef.current);
      setCurrentTime(0);
    }
    const hasGraph = await ensureAudioGraph();
    if (requestId !== playbackRequestRef.current) return;
    if (!hasGraph) audio.volume = masterVolume / 100;
    try {
      await audio.play();
      if (requestId !== playbackRequestRef.current) return;
      startPlaybackClock(playbackClockRef.current);
      setDeckGain(activeDeckRef.current, 1, fadeInSeconds);
      setIsPlaying(true);
    } catch {
      if (requestId !== playbackRequestRef.current) return;
      notify('The track could not be resumed. Select it again and press Play.');
    }
  }, [ensureAudioGraph, fadeInSeconds, masterVolume, notify, playTrack, setDeckGain]);

  const stopPlayback = useCallback(() => {
    cueSeekInProgressRef.current = false;
    playbackRequestRef.current += 1;
    if (pendingTransitionTimerRef.current !== null) {
      window.clearTimeout(pendingTransitionTimerRef.current);
      pendingTransitionTimerRef.current = null;
    }
    pausePlaybackClock(playbackClockRef.current);
    if (fadeStopTimerRef.current !== null) {
      window.clearTimeout(fadeStopTimerRef.current);
      fadeStopTimerRef.current = null;
    }
    bumperReturnTrackIdRef.current = '';
    bumperOriginTrackIdRef.current = '';
    audioRefs.current.forEach((audio) => {
      if (!audio) return;
      audio.pause();
      audio.currentTime = 0;
    });
    setDeckGain(activeDeckRef.current, 1, 0);
    setDeckGain(1 - activeDeckRef.current, 0, 0);
    setCurrentTime(0);
    setIsPlaying(false);
  }, [setDeckGain]);

  const fadeOutAndStop = useCallback((preserveRequest = false) => {
    cueSeekInProgressRef.current = false;
    if (!preserveRequest) playbackRequestRef.current += 1;
    const requestId = playbackRequestRef.current;
    if (pendingTransitionTimerRef.current !== null) {
      window.clearTimeout(pendingTransitionTimerRef.current);
      pendingTransitionTimerRef.current = null;
    }
    const deck = activeDeckRef.current;
    const audio = audioRefs.current[deck];
    if (!audio || audio.paused) return;
    if (fadeStopTimerRef.current !== null) window.clearTimeout(fadeStopTimerRef.current);
    const activeFadeOutSeconds = bumperTrackIds.has(currentTrackIdRef.current) ? BUMPER_FADE_SECONDS : fadeOutSeconds;
    setDeckGain(deck, 0, activeFadeOutSeconds);
    fadeStopTimerRef.current = window.setTimeout(() => {
      if (requestId !== playbackRequestRef.current || activeDeckRef.current !== deck) return;
      pausePlaybackClock(playbackClockRef.current);
      audio.pause();
      audio.currentTime = 0;
      setCurrentTime(0);
      setIsPlaying(false);
      setDeckGain(deck, 1, 0);
      fadeStopTimerRef.current = null;
    }, activeFadeOutSeconds * 1000 + 80);
  }, [bumperTrackIds, fadeOutSeconds, setDeckGain]);

  const startFadeIn = useCallback(() => {
    cueSeekInProgressRef.current = false;
    playbackRequestRef.current += 1;
    const deck = activeDeckRef.current;
    const audio = audioRefs.current[deck];
    if (!audio) return;
    if (audio.paused) {
      void togglePlay();
      return;
    }
    setDeckGain(deck, 1, fadeInSeconds);
  }, [fadeInSeconds, setDeckGain, togglePlay]);

  const crossfadeTo = useCallback(
    async (trackId: string): Promise<boolean> => {
      cueSeekInProgressRef.current = false;
      const requestId = ++playbackRequestRef.current;
      if (pendingTransitionTimerRef.current !== null) {
        window.clearTimeout(pendingTransitionTimerRef.current);
        pendingTransitionTimerRef.current = null;
      }
      if (fadeStopTimerRef.current !== null) {
        window.clearTimeout(fadeStopTimerRef.current);
        fadeStopTimerRef.current = null;
      }
      const track = tracksRef.current.find((item) => item.id === trackId);
      if (!track) return false;
      const outgoingDeck = activeDeckRef.current;
      const incomingDeck = 1 - outgoingDeck;
      const incomingAudio = audioRefs.current[incomingDeck];
      const outgoingAudio = audioRefs.current[outgoingDeck];
      if (!incomingAudio || !outgoingAudio) {
        await playTrack(trackId);
        return currentTrackIdRef.current === trackId;
      }

      const hasGraph = await ensureAudioGraph();
      if (requestId !== playbackRequestRef.current) return false;
      const bumperTransition = bumperTrackIds.has(currentTrackIdRef.current) || bumperTrackIds.has(track.id);
      const transitionSeconds = bumperTransition ? BUMPER_FADE_SECONDS : crossfadeSeconds;
      if (!hasGraph || transitionSeconds <= 0) {
        const outgoingTrackId = currentTrackIdRef.current;
        fadeOutAndStop(true);
        pendingTransitionTimerRef.current = window.setTimeout(() => {
          pendingTransitionTimerRef.current = null;
          if (requestId !== playbackRequestRef.current || activeDeckRef.current !== outgoingDeck || currentTrackIdRef.current !== outgoingTrackId) return;
          void playTrack(trackId, { fadeIn: true, deck: outgoingDeck });
        }, (bumperTransition ? BUMPER_FADE_SECONDS : fadeOutSeconds) * 1000 + 120);
        return true;
      }

      deckTrackIdsRef.current[incomingDeck] = track.id;
      incomingAudio.pause();
      incomingAudio.src = track.url;
      incomingAudio.load();
      incomingAudio.currentTime = 0;
      incomingAudio.playbackRate = playbackRate;
      incomingAudio.loop = bumperTrackIds.has(track.id) ? false : loopTrack;
      setDeckGain(incomingDeck, 0, 0);
      try {
        await incomingAudio.play();
        if (requestId !== playbackRequestRef.current) {
          if (activeDeckRef.current !== incomingDeck && deckTrackIdsRef.current[incomingDeck] === track.id) {
            incomingAudio.pause();
            setDeckGain(incomingDeck, 0, 0);
          }
          return false;
        }
        setDeckGain(outgoingDeck, 0, transitionSeconds);
        setDeckGain(incomingDeck, 1, transitionSeconds);
        if (!bumperTrackIds.has(track.id)) {
          bumperReturnTrackIdRef.current = '';
          bumperOriginTrackIdRef.current = '';
        }
        updateCurrentTrack(track.id);
        activeDeckRef.current = incomingDeck;
        setActiveDeck(incomingDeck);
        setIsPlaying(true);
        startPlaybackClock(playbackClockRef.current);
        const outgoingTrackId = deckTrackIdsRef.current[outgoingDeck];
        window.setTimeout(() => {
          if (requestId === playbackRequestRef.current && activeDeckRef.current !== outgoingDeck && deckTrackIdsRef.current[outgoingDeck] === outgoingTrackId) {
            outgoingAudio.pause();
            outgoingAudio.currentTime = 0;
            setDeckGain(outgoingDeck, 0, 0);
          }
        }, transitionSeconds * 1000 + 100);
        return true;
      } catch {
        if (requestId === playbackRequestRef.current) notify('Crossfade could not start. Try selecting the track and pressing Play.');
        return false;
      }
    },
    [bumperTrackIds, crossfadeSeconds, ensureAudioGraph, fadeOutAndStop, fadeOutSeconds, loopTrack, notify, playTrack, playbackRate, setDeckGain, updateCurrentTrack],
  );

  const playNext = useCallback(
    async (naturalEnd = false) => {
      const order = queueOrderRef.current;
      const currentId = currentTrackIdRef.current;
      const currentIsBumper = bumperTrackIds.has(currentId);
      const bumperId = [...bumperTrackIds][0] ?? null;

      // A completed or manually advanced bumper returns to its reserved program track.
      if (currentIsBumper && bumperReturnTrackIdRef.current) {
        const returnId = bumperReturnTrackIdRef.current;
        bumperReturnTrackIdRef.current = '';
        bumperOriginTrackIdRef.current = '';
        if (tracksRef.current.some((track) => track.id === returnId)) {
          const returned = await crossfadeTo(returnId);
          if (!returned) await playTrack(returnId, { fadeIn: true });
          return;
        }
      }

      // Natural program-track endings insert the reusable bumper before the next
      // program track. The bumper itself is never consumed from the queue.
      if (naturalEnd && !currentIsBumper && bumperId) {
        const nextProgram = getNextProgramQueueTarget(order, currentId, bumperId, repeatLibrary);
        if (nextProgram.trackId) {
          bumperOriginTrackIdRef.current = currentId;
          bumperReturnTrackIdRef.current = nextProgram.trackId;
          const inserted = await crossfadeTo(bumperId);
          if (!inserted) {
            bumperReturnTrackIdRef.current = '';
            bumperOriginTrackIdRef.current = '';
            await playTrack(nextProgram.trackId, { fadeIn: true });
          }
          return;
        }
      }

      const { trackId, wraps: wrapsQueue } = getNextProgramQueueTarget(
        order,
        currentId,
        bumperId,
        repeatLibrary,
      );
      if (!trackId) {
        if (naturalEnd) setIsPlaying(false);
        return;
      }

      const next = tracksRef.current.find((track) => track.id === trackId);
      if (!next) return;

      // Manual Next skips the reusable bumper; only natural program endings insert it.
      const previousOrder = !naturalEnd && !wrapsQueue ? [...queueOrderRef.current] : null;
      if (previousOrder) prepareQueueSelection(next.id);
      if (!naturalEnd && isPlaying && crossfadeSeconds > 0) {
        const switched = await crossfadeTo(next.id);
        if (!switched && previousOrder) {
          queueOrderRef.current = previousOrder;
          setQueueOrder(previousOrder);
        }
      } else {
        await playTrack(next.id, { fadeIn: true });
      }
    },
    [bumperTrackIds, crossfadeSeconds, crossfadeTo, isPlaying, playTrack, prepareQueueSelection, repeatLibrary],
  );

  const playPrevious = useCallback(async () => {
    const wasCueSeeking = cueSeekInProgressRef.current;
    cueSeekInProgressRef.current = false;
    playbackRequestRef.current += 1;
    const audio = audioRefs.current[activeDeckRef.current];
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      if (wasCueSeeking) setDeckGain(activeDeckRef.current, 1, fadeInSeconds);
      return;
    }

    const order = queueOrderRef.current;
    const currentIndex = order.indexOf(currentTrackIdRef.current);
    const previousIndex = currentIndex > 0 ? currentIndex - 1 : currentIndex === 0 && repeatLibrary ? order.length - 1 : -1;
    const fallbackId = previousIndex >= 0 ? order[previousIndex] : '';
    const previousId = playbackHistoryRef.current.pop() ?? fallbackId;
    if (previousId && tracksRef.current.some((track) => track.id === previousId)) {
      await playQueuedTrack(previousId);
    }
  }, [fadeInSeconds, playQueuedTrack, repeatLibrary, setDeckGain]);

  const importAudioFiles = useCallback(
    (files: FileList | File[]) => {
      void requestPersistentAudioStorage();
      const entries = Array.from(files).map((file) => ({
        file,
        relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
      }));
      void addEntries(entries);
    },
    [addEntries],
  );

  const importFolder = useCallback(async () => {
    void requestPersistentAudioStorage();
    const pickerWindow = window as DirectoryPickerWindow;
    if (!pickerWindow.showDirectoryPicker) {
      folderInputRef.current?.click();
      return;
    }

    try {
      const directory = await pickerWindow.showDirectoryPicker({ mode: 'read' });
      const permission = await directory.requestPermission?.({ mode: 'read' });
      if (permission && permission !== 'granted') {
        notify('Folder access was not granted. Choose the folder again to allow access.');
        return;
      }
      savedDirectoryRef.current = directory;
      setSavedFolderName(directory.name);
      setSavedFolderAvailable(true);
      setSavedFolderNeedsAccess(false);
      try {
        await saveDirectoryHandle(directory);
      } catch {
        setSavedFolderNeedsAccess(true);
        notify('Your tracks are being saved locally, but this browser could not remember the folder. You may need to choose it again after refresh.');
      }
      setIsImporting(true);
      setScanCount(0);
      const found = await scanAudioDirectory(directory, setScanCount);
      const count = await addEntries(found);
      if (!count) notify('No new audio files were found in that folder.');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      notify('The folder could not be opened. Try the file picker instead.');
    } finally {
      setIsImporting(false);
    }
  }, [addEntries, notify]);

  const reconnectSavedFolder = useCallback(async () => {
    const directory = savedDirectoryRef.current;
    if (!directory) {
      notify('The saved folder reference is unavailable. Choose the folder again.');
      return;
    }
    try {
      const permission = await directory.requestPermission?.({ mode: 'read' });
      if (permission && permission !== 'granted') {
        setSavedFolderNeedsAccess(true);
        notify('Folder access was not granted. Your cached music is still available.');
        return;
      }
      setIsImporting(true);
      const found = await scanAudioDirectory(directory, setScanCount);
      setSavedFolderNeedsAccess(false);
      const count = await addEntries(found);
      if (!count) notify('Folder is up to date. Your saved tracks were kept.');
    } catch {
      setSavedFolderNeedsAccess(true);
      notify('Could not read that folder. Your saved music remains in the library.');
    } finally {
      setIsImporting(false);
    }
  }, [addEntries, notify]);

  const changeVolume = useCallback((value: number) => {
    const next = clamp(value, 0, 100);
    if (next > 0) lastAudibleVolumeRef.current = next;
    setMasterVolume(next);
    if (masterGainRef.current) masterGainRef.current.gain.value = next / 100;
    else audioRefs.current.forEach((audio) => {
      if (audio) audio.volume = next / 100;
    });
  }, []);

  const changePlaybackRate = useCallback((value: number) => {
    setPlaybackRate(value);
    audioRefs.current.forEach((audio) => {
      if (audio) audio.playbackRate = value;
    });
  }, []);

  const metronomeClick = useCallback(() => {
    const context = audioContextRef.current;
    if (!context || context.state !== 'running') return;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const now = context.currentTime;
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(1180, now);
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.exponentialRampToValueAtTime(0.18, now + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    oscillator.connect(envelope);
    envelope.connect(masterGainRef.current ?? context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.07);
  }, []);

  const toggleMetronome = useCallback(async () => {
    const ready = await ensureAudioGraph();
    if (!ready) {
      notify('The metronome needs Web Audio support in this browser.');
      return;
    }
    setMetronomeOn((value) => !value);
  }, [ensureAudioGraph, notify]);

  const tapTempo = useCallback(() => {
    const now = performance.now();
    const previous = tapTimesRef.current.filter((time) => now - time < 4000);
    previous.push(now);
    if (previous.length > 5) previous.shift();
    tapTimesRef.current = previous;
    setTapFlash(true);
    window.setTimeout(() => setTapFlash(false), 140);
    if (previous.length >= 2) {
      const gaps = previous.slice(1).map((time, index) => time - previous[index]);
      const average = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
      setBpm(Math.round(clamp(60000 / average, 30, 260)));
    }
  }, []);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  useEffect(() => {
    activeDeckRef.current = activeDeck;
  }, [activeDeck]);

  useEffect(() => {
    let cancelled = false;

    const restoreLibrary = async () => {
      let saved: SavedLibraryState = {};
      try {
        saved = JSON.parse(window.localStorage.getItem(LIBRARY_STATE_KEY) || '{}') as SavedLibraryState;
      } catch {
        saved = {};
      }

      const savedBpm = Number(window.localStorage.getItem('cuepilot-bpm'));
      if (savedBpm >= 30 && savedBpm <= 260) setBpm(savedBpm);
      if (typeof saved.masterVolume === 'number') {
        const volume = clamp(saved.masterVolume, 0, 100);
        setMasterVolume(volume);
        if (volume > 0) lastAudibleVolumeRef.current = volume;
      }
      if (typeof saved.playbackRate === 'number') setPlaybackRate(clamp(saved.playbackRate, 0.5, 2));
      if (typeof saved.fadeInSeconds === 'number') setFadeInSeconds(clamp(saved.fadeInSeconds, 0, 8));
      if (typeof saved.fadeOutSeconds === 'number') setFadeOutSeconds(clamp(saved.fadeOutSeconds, 0.5, 12));
      if (typeof saved.crossfadeSeconds === 'number') setCrossfadeSeconds(clamp(saved.crossfadeSeconds, 0, 10));
      if (typeof saved.loopTrack === 'boolean') setLoopTrack(saved.loopTrack);
      if (typeof saved.repeatLibrary === 'boolean') setRepeatLibrary(saved.repeatLibrary);
      if (Array.isArray(saved.bumperTrackIds)) {
        const selectedBumperId = saved.bumperTrackIds.find((id): id is string => typeof id === 'string');
        setBumperTrackIds(selectedBumperId ? new Set([selectedBumperId]) : new Set());
      }
      if (saved.trackCues && typeof saved.trackCues === 'object' && !Array.isArray(saved.trackCues)) {
        const restoredCues = Object.fromEntries(
          Object.entries(saved.trackCues).map(([trackId, cues]) => [trackId, normalizeCueEntries(cues)]),
        );
        setTrackCues(restoredCues);
      }

      // Restore cached audio first. Folder permission may need a user gesture after refresh.
      try {
        const cached = await getSavedAudioEntries();
        if (cancelled) return;
        if (cached.length) await addEntries(cached, false, true);
      } catch {
        if (!cancelled) notify('The local music cache could not be opened. Reconnect your saved folder to restore its files.');
      }

      try {
        const directory = await getSavedDirectoryHandle();
        if (cancelled) return;
        if (directory) {
          savedDirectoryRef.current = directory;
          setSavedFolderName(directory.name);
          setSavedFolderAvailable(true);
          let permission: PermissionState | undefined;
          try {
            permission = await directory.queryPermission?.({ mode: 'read' });
          } catch {
            permission = 'prompt';
          }
          if (cancelled) return;
          setSavedFolderNeedsAccess(permission !== 'granted');
          if (permission === 'granted') {
            setIsImporting(true);
            try {
              const found = await scanAudioDirectory(directory, setScanCount);
              if (!cancelled) await addEntries(found, true, true);
            } catch {
              if (!cancelled) setSavedFolderNeedsAccess(true);
            } finally {
              if (!cancelled) setIsImporting(false);
            }
          }
        }
      } catch {
        // Cached audio remains usable even if the saved folder handle cannot be restored.
      }

      if (cancelled) return;
      const availableIds = tracksRef.current.map((track) => track.id);
      const available = new Set(availableIds);
      playbackHistoryRef.current = Array.isArray(saved.playbackHistoryIds)
        ? saved.playbackHistoryIds.filter((id): id is string => typeof id === 'string' && available.has(id)).slice(-100)
        : [];
      const nextOrder = normalizeQueueOrder(saved.queueOrder, availableIds);
      queueOrderRef.current = nextOrder;
      setQueueOrder(nextOrder);

      const restoredCurrent = typeof saved.currentTrackId === 'string' && available.has(saved.currentTrackId)
        ? saved.currentTrackId
        : nextOrder[0] || '';
      currentTrackIdRef.current = restoredCurrent;
      setCurrentTrackId(restoredCurrent);
      const restoredTrack = tracksRef.current.find((track) => track.id === restoredCurrent);
      setDuration(restoredTrack?.duration ?? 0);
      let restoredPositionSeconds = 0;
      if (restoredTrack) {
        const deck = activeDeckRef.current;
        const restoredSeconds = typeof saved.currentTime === 'number' && Number.isFinite(saved.currentTime)
          ? clamp(saved.currentTime, 0, restoredTrack.duration > 0 ? restoredTrack.duration : Number.MAX_SAFE_INTEGER)
          : 0;
        restoredPositionSeconds = restoredSeconds;
        restorePositionRef.current = { trackId: restoredTrack.id, seconds: restoredSeconds };
        setCurrentTime(restoredSeconds);
        const audio = audioRefs.current[deck];
        deckTrackIdsRef.current[deck] = restoredTrack.id;
        if (audio) {
          audio.src = restoredTrack.url;
          audio.load();
          audio.playbackRate = typeof saved.playbackRate === 'number' ? clamp(saved.playbackRate, 0.5, 2) : 1;
          audio.loop = Boolean(saved.loopTrack);
        }
      }
      setLibraryHydrated(true);
      setPreferencesLoaded(true);
      if (restoredTrack && restoredPositionSeconds > 0) {
        notify('Playback session restored. Press Play to resume from your saved position.');
      }
    };

    void restoreLibrary();
    return () => {
      cancelled = true;
    };
  }, [addEntries, notify]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    window.localStorage.setItem('cuepilot-bpm', String(bpm));
  }, [bpm, preferencesLoaded]);

  useEffect(() => {
    if (!libraryHydrated) return;
    try {
      window.localStorage.setItem(LIBRARY_STATE_KEY, JSON.stringify({
        queueOrder,
        currentTrackId,
        currentTime,
        bumperTrackIds: [...bumperTrackIds],
        trackCues,
        playbackHistoryIds: playbackHistoryRef.current,
        masterVolume,
        playbackRate,
        fadeInSeconds,
        fadeOutSeconds,
        crossfadeSeconds,
        loopTrack,
        repeatLibrary,
      }));
    } catch {
      notify('Player settings could not be saved in this browser.');
    }
  }, [libraryHydrated, queueOrder, currentTrackId, currentTime, bumperTrackIds, trackCues, masterVolume, playbackRate, fadeInSeconds, fadeOutSeconds, crossfadeSeconds, loopTrack, repeatLibrary, notify]);

  useEffect(() => {
    if (!libraryHydrated) return;
    const savePlaybackPosition = () => {
      try {
        const audio = audioRefs.current[activeDeckRef.current];
        const raw = window.localStorage.getItem(LIBRARY_STATE_KEY) || '{}';
        const saved = JSON.parse(raw) as SavedLibraryState;
        const position = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : currentTime;
        window.localStorage.setItem(LIBRARY_STATE_KEY, JSON.stringify({
          ...saved,
          currentTrackId: currentTrackIdRef.current,
          currentTime: Math.max(0, position),
        }));
      } catch {
        // The regular persistence effect will report storage errors.
      }
    };
    window.addEventListener('pagehide', savePlaybackPosition);
    return () => window.removeEventListener('pagehide', savePlaybackPosition);
  }, [libraryHydrated, currentTime]);

  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (isLibraryOpen || shortcutsOpen)) {
        setIsLibraryOpen(false);
        setShortcutsOpen(false);
        return;
      }

      // Sequence rows are pointer-operated controls. Keep keyboard transport
      // shortcuts from becoming native button activation or focus navigation.
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('.sequence-item-main') && event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      // Space is a global transport shortcut, not native activation for the
      // currently focused sequence/library button. Capture it before buttons
      // can synthesize a click from the Space key press.
      if (event.code === 'Space' && !isEditableTarget(event.target) && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void togglePlay();
        return;
      }

      if (
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        isEditableTarget(target)
      ) return;

      const key = event.key.toLowerCase();
      if (key === 'p') {
        event.preventDefault();
        event.stopPropagation();
        void togglePlay();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        const audio = audioRefs.current[activeDeckRef.current];
        if (audio) audio.currentTime = Math.min(Number.isFinite(audio.duration) ? audio.duration : audio.currentTime + 5, audio.currentTime + 5);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        const audio = audioRefs.current[activeDeckRef.current];
        if (audio) audio.currentTime = Math.max(0, audio.currentTime - 5);
      } else if (key === '/') {
        event.preventDefault();
        event.stopPropagation();
        if (!isLibraryOpen) setIsLibraryOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
      } else if (key === 'f' || key === 'o') {
        event.preventDefault();
        event.stopPropagation();
        fadeOutAndStop();
      } else if (key === 'i') {
        event.preventDefault();
        event.stopPropagation();
        startFadeIn();
      } else if (key === 'm') {
        event.preventDefault();
        event.stopPropagation();
        changeVolume(masterVolume > 0 ? 0 : lastAudibleVolumeRef.current);
      } else if (key === '+' || key === '=') {
        event.preventDefault();
        event.stopPropagation();
        changeVolume(masterVolume + 5);
      } else if (key === '-') {
        event.preventDefault();
        event.stopPropagation();
        changeVolume(masterVolume - 5);
      } else if (key === 'n') {
        event.preventDefault();
        event.stopPropagation();
        void playNext();
      } else if (key === 's') {
        event.preventDefault();
        event.stopPropagation();
        stopPlayback();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !isEditableTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [changeVolume, fadeOutAndStop, isLibraryOpen, shortcutsOpen, masterVolume, playNext, startFadeIn, stopPlayback, togglePlay]);

  useEffect(() => {
    if (isLibraryOpen) searchInputRef.current?.focus();
  }, [isLibraryOpen]);

  useEffect(() => {
    if (!metronomeOn) return;
    const interval = window.setInterval(() => metronomeClick(), 60000 / bpm);
    metronomeClick();
    return () => window.clearInterval(interval);
  }, [bpm, metronomeClick, metronomeOn]);

  useEffect(() => {
    const activeAudio = audioRefs.current[activeDeck];
    if (activeAudio) activeAudio.playbackRate = playbackRate;
  }, [activeDeck, playbackRate]);

  useEffect(() => {
    const activeAudio = audioRefs.current[activeDeck];
    if (activeAudio) activeAudio.loop = loopTrack;
  }, [activeDeck, loopTrack]);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    return () => {
      cueSeekInProgressRef.current = false;
      playbackRequestRef.current += 1;
      audioRefs.current.forEach((audio) => {
        audio?.pause();
        if (audio) {
          audio.removeAttribute('src');
          audio.load();
        }
      });
      nativeFadeTimersRef.current.forEach((timer) => {
        if (timer !== null) window.clearInterval(timer);
      });
      if (notificationTimerRef.current !== null) window.clearTimeout(notificationTimerRef.current);
      if (fadeStopTimerRef.current !== null) window.clearTimeout(fadeStopTimerRef.current);
      if (pendingTransitionTimerRef.current !== null) window.clearTimeout(pendingTransitionTimerRef.current);
      trackUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      void audioContextRef.current?.close();
    };
  }, []);

  const seekTo = (value: number) => {
    const wasCueSeeking = cueSeekInProgressRef.current;
    cueSeekInProgressRef.current = false;
    playbackRequestRef.current += 1;
    const audio = audioRefs.current[activeDeckRef.current];
    if (!audio || !Number.isFinite(audio.duration)) return;
    audio.currentTime = value;
    setCurrentTime(value);
    if (wasCueSeeking) setDeckGain(activeDeckRef.current, 1, fadeInSeconds);
  };

  const handleAudioPlay = (deck: number) => {
    if (deck !== activeDeckRef.current) return;
    startPlaybackClock(playbackClockRef.current);
    setIsPlaying(true);
  };

  const handleAudioPause = (deck: number) => {
    if (deck !== activeDeckRef.current) return;
    pausePlaybackClock(playbackClockRef.current);
    setIsPlaying(false);
  };

  const handleTimeUpdate = (deck: number) => {
    if (deck !== activeDeckRef.current) return;
    const audio = audioRefs.current[deck];
    if (!audio) return;
    setCurrentTime(audio.currentTime || 0);
    if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
  };

  const handleMetadata = (deck: number, trackId: string) => {
    const audio = audioRefs.current[deck];
    if (!audio || !Number.isFinite(audio.duration)) return;
    const nextDuration = audio.duration;
    tracksRef.current = tracksRef.current.map((track) =>
      track.id === trackId ? { ...track, duration: nextDuration } : track,
    );
    setTracks(tracksRef.current);
    setTrackCues((current) => {
      const existing = current[trackId];
      if (!existing) return current;
      return { ...current, [trackId]: normalizeCueEntries(existing, nextDuration) };
    });
    const pendingRestore = restorePositionRef.current;
    if (pendingRestore?.trackId === trackId) {
      const restoredSeconds = clamp(pendingRestore.seconds, 0, nextDuration);
      try {
        audio.currentTime = restoredSeconds;
        setCurrentTime(restoredSeconds);
        restorePositionRef.current = null;
      } catch {
        // Keep the saved position pending until the media element accepts the seek.
      }
    }
    if (trackId === currentTrackIdRef.current && deck === activeDeckRef.current) setDuration(nextDuration);
  };

  const removeTrack = (trackId: string) => {
    const track = tracksRef.current.find((item) => item.id === trackId);
    if (!track) return;
    const wasCurrent = trackId === currentTrackIdRef.current;
    const oldQueueIndex = queueOrderRef.current.indexOf(trackId);
    const nextTracks = tracksRef.current.filter((item) => item.id !== trackId);
    const nextOrder = queueOrderRef.current.filter((id) => id !== trackId);

    if (wasCurrent) stopPlayback();
    audioRefs.current.forEach((audio, deck) => {
      if (deckTrackIdsRef.current[deck] !== trackId) return;
      audio?.pause();
      if (audio) {
        audio.removeAttribute('src');
        audio.load();
      }
      deckTrackIdsRef.current[deck] = '';
      setDeckGain(deck, deck === activeDeckRef.current ? 1 : 0, 0);
    });
    URL.revokeObjectURL(track.url);
    trackUrlsRef.current = trackUrlsRef.current.filter((url) => url !== track.url);
    tracksRef.current = nextTracks;
    setTracks(nextTracks);
    queueOrderRef.current = nextOrder;
    setQueueOrder(nextOrder);
    setBumperTrackIds((current) => {
      const next = new Set(current);
      next.delete(trackId);
      return next;
    });
    setTrackCues((current) => {
      const next = { ...current };
      delete next[trackId];
      return next;
    });
    playbackHistoryRef.current = playbackHistoryRef.current.filter((id) => id !== trackId);
    if (wasCurrent) resetPlaybackClock(playbackClockRef.current);
    void removeSavedAudioEntry(trackId).catch(() => notify('The track was removed from this session, but its saved copy could not be deleted.'));

    if (wasCurrent) {
      const nextCurrentId = nextOrder[Math.min(Math.max(oldQueueIndex, 0), nextOrder.length - 1)] ?? '';
      currentTrackIdRef.current = nextCurrentId;
      setCurrentTrackId(nextCurrentId);
      setDuration(nextTracks.find((item) => item.id === nextCurrentId)?.duration ?? 0);
    }
  };

  const moveTrackAtPosition = (draggedId: string, targetId: string, position: 'before' | 'after') => {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const next = [...queueOrderRef.current];
    const from = next.indexOf(draggedId);
    if (from < 0 || !next.includes(targetId)) return;

    const [moved] = next.splice(from, 1);
    const targetIndex = next.indexOf(targetId);
    if (targetIndex < 0) return;
    next.splice(targetIndex + (position === 'after' ? 1 : 0), 0, moved);
    if (next.every((id, index) => id === queueOrderRef.current[index])) return;

    captureSequencePositions();
    queueOrderRef.current = next;
    setQueueOrder(next);
  };

  const moveTrackToEnd = (draggedId: string) => {
    if (!draggedId) return;
    const next = [...queueOrderRef.current];
    const from = next.indexOf(draggedId);
    if (from < 0 || from === next.length - 1) return;
    const [moved] = next.splice(from, 1);
    next.push(moved);
    captureSequencePositions();
    queueOrderRef.current = next;
    setQueueOrder(next);
  };

  const finishTrackDrag = () => {
    draggedTrackIdRef.current = '';
    setDraggedTrackId('');
    setSequenceDropTarget(null);
  };

  const handleTrackDragStart = (event: DragEvent, trackId: string) => {
    draggedTrackIdRef.current = trackId;
    setDraggedTrackId(trackId);
    setSequenceDropTarget(null);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', trackId);
  };

  const handleTrackDrop = (event: DragEvent, targetId: string) => {
    event.preventDefault();
    event.stopPropagation();
    const draggedId = event.dataTransfer.getData('text/plain') || draggedTrackIdRef.current;
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
    moveTrackAtPosition(draggedId, targetId, position);
    setSequenceDropTarget(null);
    draggedTrackIdRef.current = '';
  };

  const toggleBumperTrack = (trackId: string) => {
    setBumperTrackIds((current) => {
      if (current.has(trackId)) return new Set();
      if (current.size > 0) return current;
      return new Set([trackId]);
    });
  };

  const progress = duration > 0 ? clamp((currentTime / duration) * 100, 0, 100) : 0;

  return (
    <div className="app-frame" data-theme={theme}>
      <main className="main-content console-content" id="console">
          <section className="player-layout" aria-label="Music player and queue">
            <div className="player-column">
              <div className="player-console">
              <div className="player-card">
              <div className="shortcuts-menu" ref={shortcutsMenuRef}>
                <button className="shortcuts-trigger" type="button" aria-label="Show keyboard shortcuts" aria-expanded={shortcutsOpen} aria-controls="keyboard-shortcuts" title="Keyboard shortcuts" onClick={() => setShortcutsOpen((open) => !open)}><Keyboard size={17} /></button>
                {shortcutsOpen && (
                <section className="shortcuts-popover" id="keyboard-shortcuts" aria-label="Keyboard shortcuts">
                  <div className="shortcuts-popover-heading"><strong>Keyboard shortcuts</strong><button type="button" onClick={() => setShortcutsOpen(false)} aria-label="Close shortcuts"><X size={15} /></button></div>
                  <div className="shortcut-row"><span>Play / pause</span><kbd>Space</kbd><kbd>P</kbd></div>
                  <div className="shortcut-row"><span>Seek 5 seconds</span><kbd>←</kbd><kbd>→</kbd></div>
                  <div className="shortcut-row"><span>Next track</span><kbd>N</kbd></div>
                  <div className="shortcut-row"><span>Stop</span><kbd>S</kbd></div>
                  <div className="shortcut-row"><span>Fade in</span><kbd>I</kbd></div>
                  <div className="shortcut-row"><span>Fade out & stop</span><kbd>F</kbd><kbd>O</kbd></div>
                  <div className="shortcut-row"><span>Mute / unmute</span><kbd>M</kbd></div>
                  <div className="shortcut-row"><span>Volume</span><kbd>+</kbd><kbd>−</kbd></div>
                  <div className="shortcut-row"><span>Search library</span><kbd>/</kbd></div>
                  <p>Shortcuts are disabled while typing in a field.</p>
                </section>
                )}
              </div>
              <div className="console-logo" aria-label="CuePilot">
                <span className="console-logo-mark"><AudioWaveform size={34} strokeWidth={2.1} /></span>
                <div className="console-logo-copy">
                  <span className="console-logo-wordmark">cuepilot<span>.</span></span>
                  <span className="console-logo-credit">Developed by: <strong>John Rish Ladica</strong></span>
                </div>
              </div>
              <button className="theme-toggle" type="button" onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} aria-pressed={theme === 'dark'} title={theme === 'dark' ? 'Light mode' : 'Dark mode'}>
                {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
                <span>{theme === 'dark' ? 'Light' : 'Dark'} mode</span>
              </button>

              <div className="player-progress">
                <input className="progress-slider" aria-label="Track position" type="range" min="0" max={duration || 100} step="0.1" value={duration ? Math.min(currentTime, duration) : 0} onChange={(event) => seekTo(Number(event.target.value))} disabled={!currentTrack || !duration} style={{ '--range-progress': `${progress}%` } as CSSProperties} />
                <div className="time-labels"><span>{formatDuration(currentTime)}</span><span>{formatDuration(duration)}</span></div>
              </div>

              <div className="transport-row">
                <div className="transport-side">
                  <button className={`subtle-icon-button ${repeatLibrary ? 'icon-selected' : ''}`} type="button" title="Repeat library" aria-label="Repeat library" aria-pressed={repeatLibrary} onClick={() => setRepeatLibrary((value) => !value)}><ListMusic size={17} /></button>
                  <button className={`subtle-icon-button ${loopTrack ? 'icon-selected' : ''}`} type="button" title="Repeat current track" aria-label="Repeat current track" aria-pressed={loopTrack} onClick={() => setLoopTrack((value) => !value)}><Repeat2 size={17} /></button>
                </div>
                <div className="transport-controls">
                  <button className="transport-button" type="button" onClick={playPrevious} title="Previous track" aria-label="Previous track" disabled={!tracks.length}><SkipBack size={20} fill="currentColor" /></button>
                  <button className="play-button" type="button" onClick={() => void togglePlay()} aria-label={isPlaying ? 'Pause music' : 'Play music'}>{isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}</button>
                  <button className="transport-button" type="button" onClick={() => void playNext()} title="Next track" aria-label="Next track" disabled={!tracks.length}><SkipForward size={20} fill="currentColor" /></button>
                </div>
                <div className="transport-side transport-side-right"><button className="stop-button" type="button" onClick={stopPlayback} title="Stop playback" aria-label="Stop playback" disabled={!currentTrack}><CircleStop size={19} strokeWidth={2.1} /><span>Stop</span></button></div>
              </div>

              <div className="player-bottom-tools">
                <div className="volume-control"><Volume2 size={17} /><input className="volume-slider" aria-label="Master volume" type="range" min="0" max="100" value={masterVolume} onChange={(event) => changeVolume(Number(event.target.value))} style={{ '--range-progress': `${masterVolume}%` } as CSSProperties} /><span className="volume-value">{masterVolume}%</span></div>
                <div className="speed-control"><span>Speed</span><select value={playbackRate} onChange={(event) => changePlaybackRate(Number(event.target.value))} aria-label="Playback speed"><option value="0.75">0.75×</option><option value="0.9">0.90×</option><option value="1">1.00×</option><option value="1.1">1.10×</option><option value="1.25">1.25×</option><option value="1.5">1.50×</option></select></div>
              </div>
              <section className="fade-strip" aria-label="Fade controls">
                <div className="fade-strip-heading"><h3>Fade controls</h3></div>
                <div className="fade-actions">
                  <button className="fade-action fade-start" type="button" onClick={startFadeIn} disabled={!currentTrack}>
                    <AudioWaveform size={17} /><span><strong>Fade in</strong></span>
                  </button>
                  <button className="fade-action fade-end" type="button" onClick={() => fadeOutAndStop()} disabled={!isPlaying}>
                    <Waves size={17} /><span><strong>Fade out & stop</strong></span>
                  </button>
                </div>
                <div className="fade-timing-grid">
                  <div className="fade-timing-item">
                    <label className="timing-label" htmlFor="fade-in">Fade in time</label>
                    <TimingStepper id="fade-in" label="Fade in time" value={fadeInSeconds} min={0} max={8} step={0.5} onChange={setFadeInSeconds} />
                  </div>
                  <div className="fade-timing-item">
                    <label className="timing-label" htmlFor="fade-out">Fade out time</label>
                    <TimingStepper id="fade-out" label="Fade out time" value={fadeOutSeconds} min={0.5} max={12} step={0.5} onChange={setFadeOutSeconds} />
                  </div>
                </div>
                <details className="advanced-controls">
                  <summary>Advanced controls <ChevronDown size={15} /></summary>
                  <div className="advanced-control-content">
                    <div className="fade-timing-item">
                      <label className="timing-label" htmlFor="crossfade">Crossfade between tracks</label>
                      <TimingStepper id="crossfade" label="Crossfade between tracks" value={crossfadeSeconds} min={0} max={10} step={0.5} onChange={setCrossfadeSeconds} />
                    </div>
                    <section className="cue-editor" aria-label="Track cue points">
                      <div className="cue-editor-heading">
                        <div>
                          <h4>Track cue points</h4>
                          <p>{currentTrack ? `Add chapters for ${currentTrack.name}` : 'Select a track to add cue points.'}</p>
                        </div>
                        <span className="cue-count">{currentCues.length}</span>
                      </div>
                      <label className="visually-hidden" htmlFor="cue-lines">Cue timestamps and titles</label>
                      <textarea
                        id="cue-lines"
                        className="cue-lines-input"
                        rows={3}
                        value={cueDraft}
                        onChange={(event) => setCueDraft(event.currentTarget.value)}
                        placeholder={'1:30 - Verse 2\n2:53 - Chorus'}
                        disabled={!currentTrack}
                        spellCheck={false}
                      />
                      <div className="cue-editor-actions">
                        <span>One cue per line · M:SS — title</span>
                        <button type="button" className="cue-add-button" onClick={addCueLines} disabled={!currentTrack || !cueDraft.trim()}>Add cue points <Plus size={14} /></button>
                      </div>
                      {currentCues.length ? (
                        <ol className="cue-list">
                          {currentCues.map((cue, index) => (
                            <li className={`cue-list-item ${index === activeCueIndex ? 'cue-list-item-active' : ''}`} key={`${cue.seconds}-${cue.title}`}>
                              <button type="button" className="cue-jump-button" onClick={() => void seekToCue(cue.seconds)} disabled={!currentTrack || (duration > 0 && cue.seconds >= duration)} aria-label={`Play ${cue.title} from ${formatCueTimestamp(cue.seconds)}`}>
                                <span className="cue-time">{formatCueTimestamp(cue.seconds)}</span>
                                <span className="cue-title">{cue.title}</span>
                                <Play size={13} />
                              </button>
                              <button type="button" className="cue-remove-button" onClick={() => removeCue(cue.seconds, cue.title)} aria-label={`Remove ${cue.title} cue`} title="Remove cue"><X size={14} /></button>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="cue-empty">No cue points yet. Paste chapter times above to create clickable sections.</p>
                      )}
                    </section>
                  </div>
                  <div className="advanced-tempo"><section className="control-card tempo-card" id="tempo">
                      <div className="card-heading"><div><h3>Tempo & beat</h3></div><div className="heading-icon tempo-heading-icon"><Timer size={17} /></div></div>
                      <div className="tempo-display"><div><strong>{bpm}</strong><span>BPM</span></div><div className="tempo-meter"><div className={`tempo-beat ${metronomeOn ? 'beat-active' : ''}`} /><div className={`tempo-beat ${metronomeOn ? 'beat-active delay-one' : ''}`} /><div className={`tempo-beat ${metronomeOn ? 'beat-active delay-two' : ''}`} /><div className={`tempo-beat ${metronomeOn ? 'beat-active delay-three' : ''}`} /></div></div>
                      <input aria-label="Tempo in beats per minute" className="tempo-slider" type="range" min="40" max="220" step="1" value={bpm} onChange={(event) => setBpm(Number(event.target.value))} style={{ '--range-progress': `${((bpm - 40) / 180) * 100}%` } as CSSProperties} />
                      <div className="tempo-actions"><button type="button" className="tap-button" onClick={tapTempo} data-flash={tapFlash}>TAP TEMPO</button><button type="button" className={`metronome-button ${metronomeOn ? 'metronome-on' : ''}`} onClick={() => void toggleMetronome()}>{metronomeOn ? <VolumeX size={15} /> : <Volume2 size={15} />}{metronomeOn ? 'Stop click' : 'Start click'}</button></div>
                    </section></div>
                </details>
              </section>
              </div>
              </div>
            </div>

            <aside className="queue-panel" aria-label="Music sequence">
              <div className="queue-panel-heading">
                <h3>Sequence</h3>
                {sequenceItems.length > 0 && <span className="queue-count">{sequenceItems.length}</span>}
              </div>
              {sequenceItems.length > 0 ? (
                <div
                  className={`queue-list sequence-list ${draggedTrackId ? 'sequence-list-dragging' : ''}`}
                  ref={sequenceListRef}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (event.target !== event.currentTarget) return;
                    const draggedId = event.dataTransfer.getData('text/plain') || draggedTrackIdRef.current;
                    if (draggedId) moveTrackToEnd(draggedId);
                    setSequenceDropTarget(null);
                    draggedTrackIdRef.current = '';
                  }}
                >
                  {sequenceItems.map(({ track, index, status }) => (
                    <div
                      className={`sequence-item sequence-item-${status} ${draggedTrackId === track.id ? 'sequence-item-dragging' : ''} ${sequenceDropTarget?.trackId === track.id ? `sequence-item-drop-${sequenceDropTarget.position}` : ''}`}
                      key={track.id}
                      data-sequence-id={track.id}
                      draggable={status === 'upcoming'}
                      onDragStart={(event) => handleTrackDragStart(event, track.id)}
                      onDragEnd={finishTrackDrag}
                      onDragOver={(event) => {
                        if (status !== 'upcoming' || !draggedTrackIdRef.current || draggedTrackIdRef.current === track.id) return;
                        event.preventDefault();
                        const bounds = event.currentTarget.getBoundingClientRect();
                        const position = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
                        setSequenceDropTarget((current) =>
                          current?.trackId === track.id && current.position === position
                            ? current
                            : { trackId: track.id, position },
                        );
                      }}
                      onDrop={(event) => { if (status === 'upcoming') handleTrackDrop(event, track.id); }}
                    >
                      <span className="sequence-item-marker" aria-hidden="true">
                        {status === 'done' ? <Check size={14} /> : status === 'playing' ? <AudioWaveform size={14} /> : String(index + 1).padStart(2, '0')}
                      </span>
                      <button className="sequence-item-main" type="button" tabIndex={-1} onClick={() => track.id === currentTrackId ? void togglePlay() : void playQueuedTrack(track.id)}>
                        <span className="sequence-item-copy">
                          <strong>{track.name}</strong>
                          <small>{track.artist || track.fileName}</small>
                        </span>
                        <span className={`sequence-item-status sequence-item-status-${status}`}>
                          {status === 'playing' ? 'Now playing' : status === 'done' ? 'Done' : status === 'paused' ? 'Paused' : status === 'ready' ? 'Ready' : 'Queued'}
                        </span>
                      </button>
                      <button className={`queue-bumper-button ${bumperTrackIds.has(track.id) ? 'is-bumper' : ''}`} type="button" aria-label={bumperTrackIds.has(track.id) ? `Remove bumper mark from ${track.name}` : `Mark ${track.name} as bumper music`} aria-pressed={bumperTrackIds.has(track.id)} title={bumperTrackIds.has(track.id) ? 'Bumper music' : 'Mark as bumper music'} onClick={() => toggleBumperTrack(track.id)}><RadioTower size={15} /></button>
                      {status === 'upcoming' ? <span className="queue-drag-handle" aria-hidden="true"><GripVertical size={16} /></span> : <span className="queue-drag-placeholder" aria-hidden="true" />}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="queue-empty">
                  <ListMusic size={25} />
                  <strong>{tracks.length ? 'No sequence yet' : 'Your sequence is empty'}</strong>
                  <span>{tracks.length ? 'Choose a track from your library to begin.' : 'Add music to build your sequence.'}</span>
                </div>
              )}
              <div className="queue-panel-footer">
                <button type="button" onClick={() => setIsLibraryOpen(true)}><Library size={13} /> Open library</button>
              </div>
            </aside>
          </section>

        </main>

        {isLibraryOpen && (
          <div className="library-overlay" onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsLibraryOpen(false);
          }}>
            <section className="library-dialog" role="dialog" aria-modal="true" aria-labelledby="library-dialog-title">
              <header className="library-dialog-header">
                <div>
                  <h2 id="library-dialog-title">Music library <span className="library-count">{tracks.length}</span></h2>
                  <p>Choose a track for the console.</p>
                </div>
                <button className="subtle-icon-button library-close" type="button" onClick={() => setIsLibraryOpen(false)} aria-label="Close music library"><X size={19} /></button>
              </header>

              <div className="library-toolbar">
                <div className="search-box">
                  <Search size={16} />
                  <input ref={searchInputRef} aria-label="Search music library" placeholder="Search tracks…" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} />
                </div>
                <div className="library-dialog-actions">
                  <button type="button" className="button button-outline" onClick={importFolder} disabled={isImporting}>
                    {isImporting ? <Activity className="spin" size={15} /> : <FolderOpen size={15} />}
                    {isImporting ? `Scanning ${scanCount}…` : 'Import folder'}
                  </button>
                  <button type="button" className="button button-primary" onClick={() => audioInputRef.current?.click()}><Plus size={15} /> Add tracks</button>
                </div>
              </div>

              {savedFolderAvailable && (
                <div className={`library-folder-note ${savedFolderNeedsAccess ? 'needs-access' : ''}`}>
                  <FolderOpen size={15} />
                  <span>Saved folder: <strong>{savedFolderName || 'Your music folder'}</strong>{savedFolderNeedsAccess && <small>Access needed to check for folder updates. Your cached tracks remain available.</small>}</span>
                  <button type="button" onClick={reconnectSavedFolder} disabled={isImporting}>{isImporting ? 'Scanning…' : savedFolderNeedsAccess ? 'Reconnect' : 'Rescan'}</button>
                </div>
              )}

              {tracks.length === 0 ? (
                <div className="empty-library library-empty">
                  <div className="empty-icon"><Disc3 size={27} /></div>
                  <h3>Your library is waiting</h3>
                  <p>Import a music folder or select audio files to add tracks to the queue.</p>
                  <span>MP3 · WAV · M4A · FLAC · AAC · OGG · and more</span>
                </div>
              ) : filteredTracks.length === 0 ? (
                <div className="no-results">No tracks match “{searchQuery}”. Try another search.</div>
              ) : (
                <div className="library-track-list" role="list" aria-label="Local audio tracks">
                  {filteredTracks.map((track, index) => {
                    const active = track.id === currentTrackId;
                    return (
                      <div key={track.id} className={`library-track-row ${active ? 'library-track-active' : ''}`} role="listitem" draggable onDragStart={(event) => handleTrackDragStart(event, track.id)} onDragEnd={finishTrackDrag}>
                        <button className={`library-row-play ${active ? 'library-row-play-active' : ''}`} type="button" onClick={() => active ? void togglePlay() : void playQueuedTrack(track.id)} aria-label={active && isPlaying ? `Pause ${track.name}` : `Play ${track.name}`}>
                          {active && isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                        </button>
                        <span className="library-row-number">{String(index + 1).padStart(2, '0')}</span>
                        <div className="library-row-copy">
                          <strong title={track.name}>{track.name}</strong>
                          <small title={track.relativePath}>{track.fileName} · {formatFileSize(track.size)} · {formatDuration(track.duration)}</small>
                        </div>
                        <button className="remove-track" type="button" onClick={() => removeTrack(track.id)} aria-label={`Remove ${track.name}`} title="Remove from this session"><X size={15} /></button>
                      </div>
                    );
                  })}
                </div>
              )}

              </section>
          </div>
        )}

      {message && <div className="toast-message" role="status"><BadgeCheck size={16} /> {message}<button type="button" onClick={() => setMessage('')} aria-label="Dismiss notification"><X size={14} /></button></div>}

      <input ref={audioInputRef} className="visually-hidden" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.aiff,.wma" multiple onChange={(event) => { if (event.target.files) importAudioFiles(event.target.files); event.target.value = ''; }} />
      <input ref={(element) => { folderInputRef.current = element; if (element) { element.setAttribute('webkitdirectory', ''); element.setAttribute('directory', ''); } }} className="visually-hidden" type="file" multiple accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.aiff,.wma" onChange={(event) => { if (event.target.files) importAudioFiles(event.target.files); event.target.value = ''; }} />
      <audio ref={(element) => { audioRefs.current[0] = element; }} preload="metadata" onPlay={() => handleAudioPlay(0)} onPause={() => handleAudioPause(0)} onTimeUpdate={() => handleTimeUpdate(0)} onLoadedMetadata={() => deckTrackIdsRef.current[0] && handleMetadata(0, deckTrackIdsRef.current[0])} onEnded={() => { if (activeDeckRef.current === 0 && !cueSeekInProgressRef.current) { pausePlaybackClock(playbackClockRef.current); void playNext(true); } }} className="audio-engine" />
      <audio ref={(element) => { audioRefs.current[1] = element; }} preload="metadata" onPlay={() => handleAudioPlay(1)} onPause={() => handleAudioPause(1)} onTimeUpdate={() => handleTimeUpdate(1)} onLoadedMetadata={() => deckTrackIdsRef.current[1] && handleMetadata(1, deckTrackIdsRef.current[1])} onEnded={() => { if (activeDeckRef.current === 1 && !cueSeekInProgressRef.current) { pausePlaybackClock(playbackClockRef.current); void playNext(true); } }} className="audio-engine" />
    </div>
  );
}

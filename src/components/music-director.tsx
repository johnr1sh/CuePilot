'use client';

import {
  Activity,
  AudioLines,
  AudioWaveform,
  BadgeCheck,
  ChevronDown,
  CircleHelp,
  Disc3,
  FileAudio,
  FolderOpen,
  Headphones,
  Library,
  ListMusic,
  Music2,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat2,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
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
  getSavedDirectoryHandle,
  isAudioFile,
  makeTrack,
  saveDirectoryHandle,
  scanAudioDirectory,
} from '@/lib/audio-files';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';

type CueSlot = { id: number; label: string; trackId: string };

const DEFAULT_CUES: CueSlot[] = Array.from({ length: 6 }, (_, index) => ({
  id: index + 1,
  label: `Cue ${String(index + 1).padStart(2, '0')}`,
  trackId: '',
}));

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
  const deckTrackIdsRef = useRef(['', '']);
  const activeDeckRef = useRef(0);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const savedDirectoryRef = useRef<DirectoryEntry | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const lastAudibleVolumeRef = useRef(82);
  const notificationTimerRef = useRef<number | null>(null);
  const fadeStopTimerRef = useRef<number | null>(null);

  const [tracks, setTracks] = useState<AudioTrack[]>([]);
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
  const [cueSlots, setCueSlots] = useState<CueSlot[]>(DEFAULT_CUES);
  const [bpm, setBpm] = useState(100);
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [tapFlash, setTapFlash] = useState(false);
  const [message, setMessage] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [savedFolderAvailable, setSavedFolderAvailable] = useState(false);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [savedFolderName, setSavedFolderName] = useState('');
  const [activeSection, setActiveSection] = useState('console');

  const currentTrack = useMemo(
    () => tracks.find((track) => track.id === currentTrackId) ?? null,
    [tracks, currentTrackId],
  );

  const queuePreview = useMemo(() => {
    if (!tracks.length) return [];
    const currentIndex = tracks.findIndex((track) => track.id === currentTrackId);
    if (currentIndex < 0) return tracks;
    const upcoming = tracks.slice(currentIndex + 1);
    return repeatLibrary ? [...tracks.slice(currentIndex), ...tracks.slice(0, currentIndex)] : [tracks[currentIndex], ...upcoming];
  }, [tracks, currentTrackId, repeatLibrary]);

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
    (entries: Array<{ file: File; relativePath: string }>) => {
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
        if (!currentTrackIdRef.current) {
          currentTrackIdRef.current = added[0].id;
          setCurrentTrackId(added[0].id);
        }
        notify(`${added.length} ${added.length === 1 ? 'track' : 'tracks'} added to your library.`);
      } else if (!entries.length) {
        notify('No supported audio files were found in that selection.');
      } else {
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

  const updateCurrentTrack = useCallback((trackId: string) => {
    currentTrackIdRef.current = trackId;
    setCurrentTrackId(trackId);
    setCurrentTime(0);
    const track = tracksRef.current.find((item) => item.id === trackId);
    setDuration(track?.duration ?? 0);
  }, []);

  const playTrack = useCallback(
    async (trackId: string, options?: { fadeIn?: boolean; deck?: number }) => {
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
      deckTrackIdsRef.current[deck] = track.id;
      if (audio.src !== track.url) {
        audio.pause();
        audio.src = track.url;
        audio.load();
      }
      audio.playbackRate = playbackRate;
      audio.loop = loopTrack;
      audio.currentTime = 0;
      if (!hasGraph) audio.volume = options?.fadeIn === false ? masterVolume / 100 : 0;
      if (hasGraph) {
        setDeckGain(deck, options?.fadeIn === false ? 1 : 0, 0);
      }

      updateCurrentTrack(track.id);
      activeDeckRef.current = deck;
      setActiveDeck(deck);
      try {
        await audio.play();
        setIsPlaying(true);
        if (options?.fadeIn !== false) {
          setDeckGain(deck, 1, fadeInSeconds);
        }
      } catch {
        setIsPlaying(false);
        notify('Playback was blocked by the browser. Press Play again to start the track.');
      }
    },
    [ensureAudioGraph, fadeInSeconds, loopTrack, masterVolume, notify, playbackRate, setDeckGain, updateCurrentTrack],
  );

  const togglePlay = useCallback(async () => {
    const audio = audioRefs.current[activeDeckRef.current];
    if (!currentTrackIdRef.current) {
      const first = tracksRef.current[0];
      if (first) await playTrack(first.id);
      else notify('Import music to begin building your library.');
      return;
    }
    if (audio && !audio.paused) {
      audio.pause();
      setIsPlaying(false);
      return;
    }
    const hasGraph = await ensureAudioGraph();
    if (!audio) return;
    if (!hasGraph) audio.volume = masterVolume / 100;
    try {
      await audio.play();
      setDeckGain(activeDeckRef.current, 1, fadeInSeconds);
      setIsPlaying(true);
    } catch {
      notify('The track could not be resumed. Select it again and press Play.');
    }
  }, [ensureAudioGraph, fadeInSeconds, masterVolume, notify, playTrack, setDeckGain]);

  const stopPlayback = useCallback(() => {
    if (fadeStopTimerRef.current !== null) {
      window.clearTimeout(fadeStopTimerRef.current);
      fadeStopTimerRef.current = null;
    }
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

  const fadeOutAndStop = useCallback(() => {
    const deck = activeDeckRef.current;
    const audio = audioRefs.current[deck];
    if (!audio || audio.paused) return;
    if (fadeStopTimerRef.current !== null) window.clearTimeout(fadeStopTimerRef.current);
    setDeckGain(deck, 0, fadeOutSeconds);
    fadeStopTimerRef.current = window.setTimeout(() => {
      audio.pause();
      audio.currentTime = 0;
      setCurrentTime(0);
      setIsPlaying(false);
      setDeckGain(deck, 1, 0);
      fadeStopTimerRef.current = null;
    }, fadeOutSeconds * 1000 + 80);
  }, [fadeOutSeconds, setDeckGain]);

  const startFadeIn = useCallback(() => {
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
    async (trackId: string) => {
      if (fadeStopTimerRef.current !== null) {
        window.clearTimeout(fadeStopTimerRef.current);
        fadeStopTimerRef.current = null;
      }
      const track = tracksRef.current.find((item) => item.id === trackId);
      if (!track) return;
      const outgoingDeck = activeDeckRef.current;
      const incomingDeck = 1 - outgoingDeck;
      const incomingAudio = audioRefs.current[incomingDeck];
      const outgoingAudio = audioRefs.current[outgoingDeck];
      if (!incomingAudio || !outgoingAudio) {
        await playTrack(trackId);
        return;
      }

      const hasGraph = await ensureAudioGraph();
      if (!hasGraph || crossfadeSeconds <= 0) {
        fadeOutAndStop();
        window.setTimeout(() => void playTrack(trackId, { fadeIn: true, deck: outgoingDeck }), fadeOutSeconds * 1000 + 120);
        return;
      }

      deckTrackIdsRef.current[incomingDeck] = track.id;
      incomingAudio.pause();
      incomingAudio.src = track.url;
      incomingAudio.load();
      incomingAudio.currentTime = 0;
      incomingAudio.playbackRate = playbackRate;
      incomingAudio.loop = loopTrack;
      setDeckGain(incomingDeck, 0, 0);
      try {
        await incomingAudio.play();
        setDeckGain(outgoingDeck, 0, crossfadeSeconds);
        setDeckGain(incomingDeck, 1, crossfadeSeconds);
        updateCurrentTrack(track.id);
        activeDeckRef.current = incomingDeck;
        setActiveDeck(incomingDeck);
        setIsPlaying(true);
        window.setTimeout(() => {
          outgoingAudio.pause();
          outgoingAudio.currentTime = 0;
          setDeckGain(outgoingDeck, 0, 0);
        }, crossfadeSeconds * 1000 + 100);
      } catch {
        notify('Crossfade could not start. Try selecting the track and pressing Play.');
      }
    },
    [crossfadeSeconds, ensureAudioGraph, fadeOutAndStop, fadeOutSeconds, loopTrack, notify, playTrack, playbackRate, setDeckGain, updateCurrentTrack],
  );

  const playNext = useCallback(
    async (naturalEnd = false) => {
      if (!tracksRef.current.length) return;
      const currentIndex = tracksRef.current.findIndex((track) => track.id === currentTrackIdRef.current);
      let nextIndex = currentIndex + 1;
      if (nextIndex >= tracksRef.current.length) {
        if (!repeatLibrary) {
          if (naturalEnd) setIsPlaying(false);
          return;
        }
        nextIndex = 0;
      }
      const next = tracksRef.current[nextIndex];
      if (!naturalEnd && isPlaying && crossfadeSeconds > 0) await crossfadeTo(next.id);
      else await playTrack(next.id, { fadeIn: true });
    },
    [crossfadeSeconds, crossfadeTo, isPlaying, playTrack, repeatLibrary],
  );

  const playPrevious = useCallback(async () => {
    const audio = audioRefs.current[activeDeckRef.current];
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const currentIndex = tracksRef.current.findIndex((track) => track.id === currentTrackIdRef.current);
    const previous = tracksRef.current[Math.max(0, currentIndex - 1)];
    if (previous) await playTrack(previous.id, { fadeIn: true });
  }, [playTrack]);

  const toggleCue = useCallback(
    async (slot: CueSlot) => {
      if (!slot.trackId) {
        notify('Choose a track for this cue pad first.');
        return;
      }
      await playTrack(slot.trackId, { fadeIn: true });
    },
    [notify, playTrack],
  );

  const updateCue = useCallback((slotId: number, trackId: string) => {
    setCueSlots((previous) => previous.map((slot) => (slot.id === slotId ? { ...slot, trackId } : slot)));
  }, []);

  const importAudioFiles = useCallback(
    (files: FileList | File[]) => {
      const entries = Array.from(files).map((file) => ({
        file,
        relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
      }));
      addEntries(entries);
    },
    [addEntries],
  );

  const importFolder = useCallback(async () => {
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
      try {
        await saveDirectoryHandle(directory);
      } catch {
        // Folder access still works for this session if IndexedDB cannot persist the handle.
      }
      setIsImporting(true);
      setScanCount(0);
      const found = await scanAudioDirectory(directory, setScanCount);
      const count = addEntries(found);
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
    if (!directory) return;
    try {
      const permission = await directory.requestPermission?.({ mode: 'read' });
      if (permission && permission !== 'granted') {
        notify('Folder permission was not granted.');
        return;
      }
      setIsImporting(true);
      const found = await scanAudioDirectory(directory, setScanCount);
      const count = addEntries(found);
      if (!count) notify('Your saved folder has no new audio tracks.');
    } catch {
      notify('Could not reconnect to that folder. Import it again.');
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
    const storedCues = window.localStorage.getItem('cuepilot-cue-slots');
    if (storedCues) {
      try {
        const parsed = JSON.parse(storedCues) as CueSlot[];
        if (Array.isArray(parsed) && parsed.length === 6) setCueSlots(parsed);
      } catch {
        window.localStorage.removeItem('cuepilot-cue-slots');
      }
    }
    const savedBpm = Number(window.localStorage.getItem('cuepilot-bpm'));
    if (savedBpm >= 30 && savedBpm <= 260) setBpm(savedBpm);
    setPreferencesLoaded(true);

    let cancelled = false;
    void getSavedDirectoryHandle().then(async (directory) => {
      if (!directory || cancelled) return;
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
      if (permission === 'granted') {
        setIsImporting(true);
        try {
          const found = await scanAudioDirectory(directory, setScanCount);
          if (!cancelled) addEntries(found);
        } catch {
          if (!cancelled) notify('Your saved music folder is no longer available. Import it again.');
        } finally {
          if (!cancelled) setIsImporting(false);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [addEntries, notify]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    window.localStorage.setItem('cuepilot-cue-slots', JSON.stringify(cueSlots));
  }, [cueSlots, preferencesLoaded]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    window.localStorage.setItem('cuepilot-bpm', String(bpm));
  }, [bpm, preferencesLoaded]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) return;

      const key = event.key.toLowerCase();
      if (event.code === 'Space' || key === 'p') {
        event.preventDefault();
        void togglePlay();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        const audio = audioRefs.current[activeDeckRef.current];
        if (audio) audio.currentTime = Math.min(Number.isFinite(audio.duration) ? audio.duration : audio.currentTime + 5, audio.currentTime + 5);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        const audio = audioRefs.current[activeDeckRef.current];
        if (audio) audio.currentTime = Math.max(0, audio.currentTime - 5);
      } else if (key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (/^[1-6]$/.test(key)) {
        const slot = cueSlots[Number(key) - 1];
        if (slot) void toggleCue(slot);
      } else if (key === 'f' || key === 'o') {
        fadeOutAndStop();
      } else if (key === 'i') {
        startFadeIn();
      } else if (key === 'm') {
        changeVolume(masterVolume > 0 ? 0 : lastAudibleVolumeRef.current);
      } else if (key === '+' || key === '=') {
        changeVolume(masterVolume + 5);
      } else if (key === '-') {
        changeVolume(masterVolume - 5);
      } else if (key === 'n') {
        void playNext();
      } else if (key === 's') {
        stopPlayback();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [changeVolume, cueSlots, fadeOutAndStop, masterVolume, playNext, startFadeIn, stopPlayback, toggleCue, togglePlay]);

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
      audioRefs.current.forEach((audio) => audio?.pause());
      nativeFadeTimersRef.current.forEach((timer) => {
        if (timer !== null) window.clearInterval(timer);
      });
      if (notificationTimerRef.current !== null) window.clearTimeout(notificationTimerRef.current);
      if (fadeStopTimerRef.current !== null) window.clearTimeout(fadeStopTimerRef.current);
      trackUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      void audioContextRef.current?.close();
    };
  }, []);

  const seekTo = (value: number) => {
    const audio = audioRefs.current[activeDeckRef.current];
    if (!audio || !Number.isFinite(audio.duration)) return;
    audio.currentTime = value;
    setCurrentTime(value);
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
    if (trackId === currentTrackIdRef.current && deck === activeDeckRef.current) setDuration(nextDuration);
  };

  const removeTrack = (trackId: string) => {
    const track = tracksRef.current.find((item) => item.id === trackId);
    if (!track) return;
    if (trackId === currentTrackIdRef.current) stopPlayback();
    URL.revokeObjectURL(track.url);
    trackUrlsRef.current = trackUrlsRef.current.filter((url) => url !== track.url);
    const next = tracksRef.current.filter((item) => item.id !== trackId);
    tracksRef.current = next;
    setTracks(next);
    if (trackId === currentTrackIdRef.current) {
      currentTrackIdRef.current = next[0]?.id ?? '';
      setCurrentTrackId(next[0]?.id ?? '');
    }
    setCueSlots((previous) => previous.map((slot) => (slot.trackId === trackId ? { ...slot, trackId: '' } : slot)));
  };

  const progress = duration > 0 ? clamp((currentTime / duration) * 100, 0, 100) : 0;

  return (
    <div className="app-frame">
      <header className="topbar">
        <a className="brand" href="#console" onClick={() => setActiveSection('console')} aria-label="CuePilot home">
          <span className="brand-mark"><AudioWaveform size={21} strokeWidth={2.4} /></span>
          <span className="brand-name">cuepilot<span>.</span><small>MUSICAL DIRECTOR CONSOLE</small></span>
        </a>
        <div className="topbar-center"><span className="status-dot" /> LOCAL SESSION <span className="topbar-divider" /> {tracks.length} TRACK{tracks.length === 1 ? '' : 'S'}</div>
        <div className="topbar-actions">
          <button className="button button-outline top-import" type="button" onClick={() => audioInputRef.current?.click()}><Plus size={16} /> Add music</button>
          <button className="avatar-button" type="button" title="Musical director workspace">MD</button>
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-label">WORKSPACE</div>
          <button className={`nav-item ${activeSection === 'console' ? 'nav-active' : ''}`} onClick={() => { setActiveSection('console'); document.getElementById('console')?.scrollIntoView({ behavior: 'smooth' }); }}><Radio size={17} /> Live console</button>
          <button className={`nav-item ${activeSection === 'library' ? 'nav-active' : ''}`} onClick={() => { setActiveSection('library'); document.getElementById('library')?.scrollIntoView({ behavior: 'smooth' }); }}><Library size={17} /> Music library <span className="nav-count">{tracks.length}</span></button>
          <button className={`nav-item ${activeSection === 'cues' ? 'nav-active' : ''}`} onClick={() => { setActiveSection('cues'); document.getElementById('cues')?.scrollIntoView({ behavior: 'smooth' }); }}><AudioLines size={17} /> Cue pads</button>

          <div className="sidebar-bottom">
            <div className="sidebar-tip-icon"><CircleHelp size={17} /></div>
            <strong>Made for live cues</strong>
            <p>Keep music, fades, and quick-play moments within reach during rehearsal or a show.</p>
            <a href="#shortcuts">View keyboard shortcuts <span>↗</span></a>
          </div>
        </aside>

        <main className="main-content" id="console">
          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> YOUR PERFORMANCE WORKSPACE</div>
              <h1>Good to have you <em>on cue.</em></h1>
              <p>Play your music, manage cues, and keep the show moving.</p>
            </div>
            <button className="button button-primary heading-import" type="button" onClick={importFolder} disabled={isImporting}>
              {isImporting ? <Activity className="spin" size={17} /> : <FolderOpen size={17} />}
              {isImporting ? `Scanning ${scanCount}…` : 'Import music folder'}
            </button>
          </div>

          {savedFolderAvailable && (
            <div className="folder-banner">
              <div className="folder-banner-icon"><FolderOpen size={17} /></div>
              <div><strong>{savedFolderName || 'Saved music folder'}</strong><span>Folder access can be restored when you reopen CuePilot.</span></div>
              <button type="button" onClick={reconnectSavedFolder}>Rescan folder <ChevronDown size={14} /></button>
              <button className="banner-close" type="button" onClick={() => setSavedFolderAvailable(false)} aria-label="Dismiss"><X size={15} /></button>
            </div>
          )}

          <section className="player-layout" aria-label="Music player and queue">
            <div className="player-column">
              <div className="player-console">
              <div className="player-card">
              <div className="player-card-top">
                <div className="section-kicker"><span className="live-pulse" /> NOW PLAYING</div>
                <div className="player-top-right"><span className="quality-chip"><Waves size={13} /> LOCAL AUDIO</span><button className="subtle-icon-button" type="button" title="Repeat current track" onClick={() => setLoopTrack((value) => !value)} aria-pressed={loopTrack}><Repeat2 size={17} className={loopTrack ? 'icon-selected' : ''} /></button></div>
              </div>
              <div className="now-playing-main">
                <div className={`record-art ${isPlaying ? 'record-spinning' : ''}`}>
                  <div className="record-grooves"><div className="record-center"><Music2 size={24} /></div></div>
                  <div className="record-label">CP<span>•</span></div>
                </div>
                <div className="track-info">
                  {currentTrack ? <>
                    <div className="track-overline">SELECTED TRACK</div>
                    <h2 title={currentTrack.name}>{currentTrack.name}</h2>
                    <p>{currentTrack.artist} <span className="track-dot">·</span> {currentTrack.fileName}</p>
                    <div className="track-tags"><span><BadgeCheck size={12} /> In your library</span><span>{formatFileSize(currentTrack.size)}</span></div>
                  </> : <>
                    <div className="track-overline">YOUR NEXT MOMENT STARTS HERE</div>
                    <h2>Choose your first track</h2>
                    <p>Import a music folder or select audio files to begin.</p>
                    <div className="track-tags"><span><FolderOpen size={12} /> Local music library</span></div>
                  </>}
                </div>
              </div>

              <div className="player-progress">
                <input className="progress-slider" aria-label="Track position" type="range" min="0" max={duration || 100} step="0.1" value={duration ? Math.min(currentTime, duration) : 0} onChange={(event) => seekTo(Number(event.target.value))} disabled={!currentTrack || !duration} style={{ '--range-progress': `${progress}%` } as CSSProperties} />
                <div className="time-labels"><span>{formatDuration(currentTime)}</span><span>{formatDuration(duration)}</span></div>
              </div>

              <div className="transport-row">
                <div className="transport-side"><button className={`subtle-icon-button ${repeatLibrary ? 'icon-selected' : ''}`} type="button" title="Repeat library" aria-label="Repeat library" aria-pressed={repeatLibrary} onClick={() => setRepeatLibrary((value) => !value)}><ListMusic size={17} /></button><span className="queue-label">{tracks.length ? `${tracks.length} in queue` : 'Queue is empty'}</span></div>
                <div className="transport-controls">
                  <button className="transport-button" type="button" onClick={playPrevious} title="Previous track" aria-label="Previous track" disabled={!tracks.length}><SkipBack size={20} fill="currentColor" /></button>
                  <button className="play-button" type="button" onClick={() => void togglePlay()} aria-label={isPlaying ? 'Pause music' : 'Play music'}>{isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}</button>
                  <button className="transport-button" type="button" onClick={() => void playNext()} title="Next track" aria-label="Next track" disabled={!tracks.length}><SkipForward size={20} fill="currentColor" /></button>
                </div>
                <div className="transport-side transport-side-right"><button className="stop-button" type="button" onClick={stopPlayback} title="Stop and reset" aria-label="Stop playback" disabled={!currentTrack}><Square size={13} fill="currentColor" /></button><span className="stop-label">STOP</span></div>
              </div>

              <div className="player-bottom-tools">
                <div className="volume-control"><Volume2 size={16} /><input aria-label="Master volume" type="range" min="0" max="100" value={masterVolume} onChange={(event) => changeVolume(Number(event.target.value))} style={{ '--range-progress': `${masterVolume}%` } as CSSProperties} /><span>{masterVolume}%</span></div>
                <div className="speed-control"><span>SPEED</span><select value={playbackRate} onChange={(event) => changePlaybackRate(Number(event.target.value))} aria-label="Playback speed"><option value="0.75">0.75×</option><option value="0.9">0.90×</option><option value="1">1.00×</option><option value="1.1">1.10×</option><option value="1.25">1.25×</option><option value="1.5">1.50×</option></select></div>
              </div>
              <section className="fade-strip" aria-label="Fade controls">
                <div className="fade-strip-heading">
                  <div><span className="card-kicker">FADE</span><h3>Fade controls</h3></div>
                </div>
                <div className="fade-actions">
                  <button className="fade-action fade-start" type="button" onClick={startFadeIn} disabled={!currentTrack}>
                    <AudioWaveform size={17} /><span><strong>Fade in</strong><small>Bring the music up</small></span><kbd>I</kbd>
                  </button>
                  <button className="fade-action fade-end" type="button" onClick={fadeOutAndStop} disabled={!isPlaying}>
                    <Waves size={17} /><span><strong>Fade out & stop</strong><small>End the current track</small></span><kbd>F</kbd>
                  </button>
                </div>
                <div className="fade-timing-grid">
                  <div className="fade-timing-item">
                    <div className="range-heading"><label htmlFor="fade-in">Fade in time</label><strong>{fadeInSeconds.toFixed(1)}s</strong></div>
                    <input id="fade-in" type="range" min="0" max="8" step="0.5" value={fadeInSeconds} onChange={(event) => setFadeInSeconds(Number(event.target.value))} style={{ '--range-progress': `${(fadeInSeconds / 8) * 100}%` } as CSSProperties} />
                  </div>
                  <div className="fade-timing-item">
                    <div className="range-heading"><label htmlFor="fade-out">Fade out time</label><strong>{fadeOutSeconds.toFixed(1)}s</strong></div>
                    <input id="fade-out" type="range" min="0.5" max="12" step="0.5" value={fadeOutSeconds} onChange={(event) => setFadeOutSeconds(Number(event.target.value))} style={{ '--range-progress': `${(fadeOutSeconds / 12) * 100}%` } as CSSProperties} />
                  </div>
                </div>
                <details className="advanced-controls">
                  <summary>Advanced controls <ChevronDown size={15} /></summary>
                  <div className="advanced-control-content">
                    <div className="fade-timing-item">
                      <div className="range-heading"><label htmlFor="crossfade">Crossfade between tracks</label><strong>{crossfadeSeconds.toFixed(1)}s</strong></div>
                      <input id="crossfade" type="range" min="0" max="10" step="0.5" value={crossfadeSeconds} onChange={(event) => setCrossfadeSeconds(Number(event.target.value))} style={{ '--range-progress': `${(crossfadeSeconds / 10) * 100}%` } as CSSProperties} />
                    </div>
                  </div>
                  <div className="advanced-tempo"><section className="control-card tempo-card" id="tempo">
                      <div className="card-heading"><div><div className="card-kicker">TIMEKEEPER</div><h3>Tempo & beat</h3></div><div className="heading-icon tempo-heading-icon"><Timer size={17} /></div></div>
                      <div className="tempo-display"><div><strong>{bpm}</strong><span>BPM</span></div><div className="tempo-meter"><div className={`tempo-beat ${metronomeOn ? 'beat-active' : ''}`} /><div className={`tempo-beat ${metronomeOn ? 'beat-active delay-one' : ''}`} /><div className={`tempo-beat ${metronomeOn ? 'beat-active delay-two' : ''}`} /><div className={`tempo-beat ${metronomeOn ? 'beat-active delay-three' : ''}`} /></div></div>
                      <input aria-label="Tempo in beats per minute" className="tempo-slider" type="range" min="40" max="220" step="1" value={bpm} onChange={(event) => setBpm(Number(event.target.value))} style={{ '--range-progress': `${((bpm - 40) / 180) * 100}%` } as CSSProperties} />
                      <div className="tempo-actions"><button type="button" className="tap-button" onClick={tapTempo} data-flash={tapFlash}>TAP TEMPO</button><button type="button" className={`metronome-button ${metronomeOn ? 'metronome-on' : ''}`} onClick={() => void toggleMetronome()}>{metronomeOn ? <VolumeX size={15} /> : <Volume2 size={15} />}{metronomeOn ? 'Stop click' : 'Start click'}</button></div>
                    </section></div>
                </details>
              </section>
              </div>
              </div>
            </div>

            <aside className="queue-panel" aria-label="Music queue">
              <div className="queue-panel-heading">
                <div><span className="card-kicker">QUEUE</span><h3>Up next</h3></div>
                <span className="queue-count">{queuePreview.length}</span>
              </div>
              {currentTrack && (
                <div className="queue-now-playing">
                  <span className="queue-playing-indicator"><Activity size={13} /></span>
                  <div><small>NOW PLAYING</small><strong>{currentTrack.name}</strong><span>{currentTrack.artist || currentTrack.fileName}</span></div>
                </div>
              )}
              {queuePreview.filter((track) => track.id !== currentTrackId).length > 0 ? (
                <div className="queue-list">
                  {queuePreview.filter((track) => track.id !== currentTrackId).map((track, index) => (
                    <button className="queue-item" type="button" key={track.id} onClick={() => void playTrack(track.id)}>
                      <span className="queue-item-number">{String(index + 1).padStart(2, '0')}</span>
                      <span className="queue-item-copy"><strong>{track.name}</strong><small>{track.artist || track.fileName}</small></span>
                      <Play size={15} className="queue-item-play" />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="queue-empty">
                  <ListMusic size={25} />
                  <strong>{tracks.length ? 'You’re all caught up' : 'Your queue is empty'}</strong>
                  <span>{tracks.length ? 'Add more tracks to keep the music going.' : 'Add music to build your play order.'}</span>
                  <button type="button" className="button button-outline" onClick={() => audioInputRef.current?.click()}><Plus size={14} /> Add music</button>
                </div>
              )}
              <div className="queue-panel-footer">
                <span>{tracks.length} {tracks.length === 1 ? 'track' : 'tracks'} in library</span>
                <button type="button" onClick={() => document.getElementById('library')?.scrollIntoView({ behavior: 'smooth' })}>Open library <SkipForward size={13} /></button>
              </div>
            </aside>
          </section>

          <section className="cue-section" id="cues">
            <div className="section-heading-row"><div><div className="section-kicker muted-kicker">INSTANT PLAYBACK</div><h2>Quick cue pads <span>06</span></h2><p>Assign your go-to moments and trigger them with one tap.</p></div><div className="cue-hint"><span className="cue-key">1–6</span> Trigger assigned pads from your keyboard</div></div>
            <div className="cue-grid">
              {cueSlots.map((slot) => {
                const assigned = tracks.find((track) => track.id === slot.trackId);
                return <div className={`cue-pad ${assigned ? 'cue-assigned' : ''}`} key={slot.id}>
                  <div className="cue-pad-top"><span className="cue-number">{String(slot.id).padStart(2, '0')}</span><span className="cue-state">{assigned ? 'READY' : 'EMPTY'}</span></div>
                  <button className="cue-trigger" type="button" onClick={() => void toggleCue(slot)} disabled={!assigned} title={assigned ? `Play ${assigned.name}` : 'Assign a track first'}><Play size={17} fill="currentColor" /></button>
                  <div className="cue-pad-info"><strong>{assigned?.name ?? slot.label}</strong><span>{assigned?.artist ?? 'No track assigned'}</span></div>
                  <select aria-label={`Assign track to ${slot.label}`} value={slot.trackId} onChange={(event) => updateCue(slot.id, event.target.value)}><option value="">Assign a track…</option>{tracks.map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}</select>
                </div>;
              })}
            </div>
          </section>

          <section className="library-section" id="library">
            <div className="library-header"><div><div className="section-kicker muted-kicker">YOUR LOCAL COLLECTION</div><h2>Music library <span className="library-count">{tracks.length}</span></h2></div><div className="library-actions"><div className="search-box"><Search size={16} /><input ref={searchInputRef} aria-label="Search music library" placeholder="Search tracks…" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} /><kbd>/</kbd></div><button type="button" className="button button-outline" onClick={() => audioInputRef.current?.click()}><Plus size={16} /> Add tracks</button></div></div>
            {tracks.length === 0 ? <div className="empty-library"><div className="empty-icon"><Disc3 size={29} /></div><h3>Your library is waiting</h3><p>Bring in a whole music folder or choose individual files. Your audio stays on this device.</p><div className="empty-actions"><button className="button button-primary" type="button" onClick={importFolder}><FolderOpen size={16} /> Browse music folder</button><button className="button button-outline" type="button" onClick={() => audioInputRef.current?.click()}><FileAudio size={16} /> Select audio files</button></div><span>MP3 · WAV · M4A · FLAC · AAC · OGG · and more</span></div> : filteredTracks.length === 0 ? <div className="no-results">No tracks match “{searchQuery}”. Try another search.</div> : <div className="track-table-wrap"><table className="track-table"><thead><tr><th className="track-number-column">#</th><th>TRACK</th><th>FILE</th><th>SIZE</th><th>LENGTH</th><th aria-label="Actions" /></tr></thead><tbody>{filteredTracks.map((track, index) => {
              const active = track.id === currentTrackId;
              return <tr key={track.id} className={active ? 'track-row-active' : ''}>
                <td className="track-number-column"><button className={`row-play ${active ? 'row-play-active' : ''}`} type="button" onClick={() => active ? void togglePlay() : void playTrack(track.id)} aria-label={`Play ${track.name}`}>{active && isPlaying ? <Activity size={15} /> : active ? <Pause size={14} /> : <span>{String(index + 1).padStart(2, '0')}</span>}</button></td>
                <td><button className="track-title-button" type="button" onClick={() => void playTrack(track.id)}><strong>{track.name}</strong><span>{track.artist}</span></button></td>
                <td className="file-name-cell" title={track.relativePath}>{track.fileName}</td>
                <td className="table-muted">{formatFileSize(track.size)}</td>
                <td className="table-muted duration-cell">{formatDuration(track.duration)}</td>
                <td><button className="remove-track" type="button" onClick={() => removeTrack(track.id)} aria-label={`Remove ${track.name}`} title="Remove from this session"><X size={15} /></button></td>
              </tr>;
            })}</tbody></table></div>}
            <div className="library-footnote"><span><span className="privacy-dot" /> Your music stays on this device</span><span>{tracks.length ? `${tracks.length} audio ${tracks.length === 1 ? 'file' : 'files'} loaded` : 'No audio loaded yet'}</span></div>
          </section>

          <section className="shortcuts-section" id="shortcuts"><div className="shortcuts-title"><Headphones size={17} /><strong>Keyboard shortcuts</strong></div><div className="shortcut-list"><span><kbd>Space</kbd> / <kbd>P</kbd> Play / pause</span><span><kbd>I</kbd> Fade in</span><span><kbd>F</kbd> / <kbd>O</kbd> Fade out and stop</span><span><kbd>M</kbd> Mute / restore volume</span><span><kbd>+</kbd> / <kbd>−</kbd> Volume up / down</span><span><kbd>←</kbd> <kbd>→</kbd> Seek 5 seconds</span><span><kbd>1–6</kbd> Fire cue pads</span><span><kbd>N</kbd> Next track</span><span><kbd>S</kbd> Stop</span><span><kbd>/</kbd> Search tracks</span></div></section>
          <footer className="footer"><span>CuePilot <span className="footer-dot">·</span> Built for the moments between the music.</span><span>LOCAL-FIRST AUDIO WORKSPACE</span></footer>
        </main>
      </div>

      {message && <div className="toast-message" role="status"><BadgeCheck size={16} /> {message}<button type="button" onClick={() => setMessage('')} aria-label="Dismiss notification"><X size={14} /></button></div>}

      <input ref={audioInputRef} className="visually-hidden" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.aiff,.wma" multiple onChange={(event) => { if (event.target.files) importAudioFiles(event.target.files); event.target.value = ''; }} />
      <input ref={(element) => { folderInputRef.current = element; if (element) { element.setAttribute('webkitdirectory', ''); element.setAttribute('directory', ''); } }} className="visually-hidden" type="file" multiple accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.aiff,.wma" onChange={(event) => { if (event.target.files) importAudioFiles(event.target.files); event.target.value = ''; }} />
      <audio ref={(element) => { audioRefs.current[0] = element; }} preload="metadata" onTimeUpdate={() => handleTimeUpdate(0)} onLoadedMetadata={() => deckTrackIdsRef.current[0] && handleMetadata(0, deckTrackIdsRef.current[0])} onEnded={() => { if (activeDeckRef.current === 0) void playNext(true); }} className="audio-engine" />
      <audio ref={(element) => { audioRefs.current[1] = element; }} preload="metadata" onTimeUpdate={() => handleTimeUpdate(1)} onLoadedMetadata={() => deckTrackIdsRef.current[1] && handleMetadata(1, deckTrackIdsRef.current[1])} onEnded={() => { if (activeDeckRef.current === 1) void playNext(true); }} className="audio-engine" />
    </div>
  );
}

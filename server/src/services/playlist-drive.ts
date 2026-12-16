import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  downloadVideoWithYtDlp,
  YtDlpDownloadOptions,
  buildYtDlpCookieArgs,
  getYtDlpSpawnOptions,
  YTDLP_PATH,
  YTDLP_ANTI_BOT_ARGS,
  DOWNLOADS_DIR,
  COOKIES_DIR
} from './yt-dlp-downloader';
import { getDriveClient, getDriveClientWithToken, extractFolderIdFromUrl } from './google-drive';
import { tokenStore } from './youtube-auth';

// ============================================================================
// Public types (mirrored exactly in client/src/types/google-drive.ts)
// ============================================================================

export type PlaylistFormat = 'video-best' | 'video-mp4' | 'video-720p' | 'audio-mp3' | 'audio-m4a';

export interface PlaylistEntry {
  index: number; // 1-based playlist position
  videoId: string;
  title: string;
  duration?: number;
  available: boolean; // false for [Private video]/[Deleted video]/unavailable
}

export interface PlaylistPreview {
  playlistId: string;
  title: string;
  uploader?: string;
  url: string;
  entryCount: number;
  entries: PlaylistEntry[];
}

export interface StartPlaylistJobRequest {
  playlistUrl: string;
  folderUrl: string;
  createSubfolder?: boolean;
  subfolderName?: string;
  skipExisting?: boolean;
  format?: PlaylistFormat;
  videoIds?: string[];
  cookiesFromBrowser?: string;
  browserProfile?: string;
  cookiesFileName?: string;
  keepLocalCopy?: boolean;
}

export type PlaylistJobStatus = 'queued' | 'running' | 'completed' | 'completed_with_errors' | 'failed' | 'cancelled' | 'interrupted';
export type PlaylistItemStatus = 'pending' | 'downloading' | 'uploading' | 'uploaded' | 'skipped' | 'failed' | 'cancelled';

export interface PlaylistJobItem {
  index: number;
  videoId: string;
  title: string;
  status: PlaylistItemStatus;
  downloadProgress: number; // 0-100
  uploadProgress: number; // 0-100
  driveFileId?: string;
  driveFileName?: string;
  webViewLink?: string;
  sizeBytes?: number;
  skipReason?: string;
  error?: string;
}

export interface PlaylistJob {
  id: string;
  status: PlaylistJobStatus;
  playlistUrl: string;
  playlistId: string;
  playlistTitle: string;
  format: PlaylistFormat;
  destinationFolderId: string;
  destinationFolderName?: string;
  destinationFolderLink?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  currentIndex?: number;
  counts: { total: number; uploaded: number; skipped: number; failed: number; pending: number };
  items: PlaylistJobItem[];
  error?: string;
  cancelRequested?: boolean;
}

export type PlaylistJobSummary = Omit<PlaylistJob, 'items'>;

// ============================================================================
// Errors
// ============================================================================

/** Error carrying an HTTP status for the controller (400 bad input, 404 not found, 409 conflict). */
export class PlaylistDriveError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'PlaylistDriveError';
    this.status = status;
  }
}

// ============================================================================
// Pure helpers (exported for testing: see src/scripts/check-playlist-utils.ts)
// ============================================================================

export const PLAYLIST_FORMATS: readonly PlaylistFormat[] = ['video-best', 'video-mp4', 'video-720p', 'audio-mp3', 'audio-m4a'];
export const ALLOWED_COOKIE_BROWSERS: readonly string[] = ['chrome', 'firefox', 'safari', 'edge', 'brave', 'chromium', 'opera', 'vivaldi'];

const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]+$/;
const BARE_PLAYLIST_ID_RE = /^(?:PL|UU|OL|FL|RD|LL|UL|WL|EL|SP|TL|CL)[A-Za-z0-9_-]{8,}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const BROWSER_PROFILE_RE = /^[\w .-]{1,64}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be']);
const MAX_PLAYLIST_ID_LENGTH = 128;

/**
 * Parse a YouTube playlist URL (or bare playlist ID) and return the playlist ID and a
 * normalized URL that is always `https://www.youtube.com/playlist?list=<ID>`.
 * Returns null when the input is not a YouTube playlist.
 */
export const parsePlaylistUrl = (input: string): { playlistId: string; normalizedUrl: string } | null => {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw || raw.length > 2048) return null;

  let playlistId: string | null = null;

  if (BARE_PLAYLIST_ID_RE.test(raw)) {
    playlistId = raw;
  } else {
    let candidate = raw;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) && /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\//i.test(candidate)) {
      candidate = `https://${candidate}`;
    }
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;
    playlistId = url.searchParams.get('list');
  }

  if (!playlistId || playlistId.length > MAX_PLAYLIST_ID_LENGTH || !PLAYLIST_ID_RE.test(playlistId)) {
    return null;
  }

  return {
    playlistId,
    normalizedUrl: `https://www.youtube.com/playlist?list=${playlistId}`
  };
};

/** Convenience wrapper: normalized playlist URL or null. */
export const normalizePlaylistUrl = (input: string): string | null => parsePlaylistUrl(input)?.normalizedUrl ?? null;

/** Make a video title safe for a Drive file name. */
export const sanitizeDriveTitle = (title: string, maxLength = 180): string => {
  const cleaned = (title || '')
    .replace(/[\/\\]/g, '_')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const truncated = Array.from(cleaned).slice(0, maxLength).join('').trim();
  return truncated || 'video';
};

/**
 * Drive file name: `<NN>_<title> [<videoId>]<ext>` where NN is the zero-padded playlist index
 * (width = max(2, digits of the largest index in the playlist)).
 */
export const buildDriveFileName = (
  index: number,
  title: string,
  videoId: string,
  ext: string,
  maxIndex: number
): string => {
  const width = Math.max(2, String(Math.max(maxIndex, index)).length);
  const normalizedExt = ext ? (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase() : '';
  return `${String(index).padStart(width, '0')}_${sanitizeDriveTitle(title)} [${videoId}]${normalizedExt}`;
};

/** MIME type for an uploaded media file, by extension. */
export const getMediaMimeType = (fileName: string): string => {
  const map: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.m4a': 'audio/mp4',
    '.mp3': 'audio/mpeg',
    '.aac': 'audio/aac',
    '.opus': 'audio/ogg',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.wav': 'audio/wav'
  };
  return map[path.extname(fileName).toLowerCase()] || 'application/octet-stream';
};

/** Extract YouTube video IDs from names produced by this feature (`... [VIDEOID].ext`). */
export const extractBracketedVideoIds = (name: string): string[] => {
  const ids: string[] = [];
  const re = /\[([A-Za-z0-9_-]{11})\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(name)) !== null) ids.push(m[1]);
  return ids;
};

/** Map a playlist format to yt-dlp download options. */
export const formatToYtDlpOptions = (format: PlaylistFormat): YtDlpDownloadOptions => {
  switch (format) {
    // Explicit fallback lists so a failed attempt never falls back to a different
    // container or an unrestricted resolution (the generic fallbacks are not appended).
    case 'video-mp4':
      return {
        quality: 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]',
        formatFallbacks: [
          'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]',
          'best[ext=mp4]',
          'best[ext=mp4][protocol!=m3u8]'
        ]
      };
    case 'video-720p':
      return {
        quality: 'bestvideo[height<=720]+bestaudio/best[height<=720]',
        formatFallbacks: [
          'bestvideo[height<=720]+bestaudio/best[height<=720]',
          'best[height<=720]',
          'best[height<=720][protocol!=m3u8]'
        ]
      };
    case 'audio-mp3':
      return { extractAudio: true, audioFormat: 'mp3' };
    case 'audio-m4a':
      // 'm4a' (not 'aac') so yt-dlp writes an .m4a container instead of a raw ADTS .aac stream
      return { extractAudio: true, audioFormat: 'm4a' };
    case 'video-best':
    default:
      return { quality: 'bestvideo+bestaudio/best' };
  }
};

/** Intermediate yt-dlp files that must never be uploaded. */
export const isIntermediateDownloadFile = (name: string): boolean => {
  const lower = name.toLowerCase();
  return (
    lower.endsWith('.part') ||
    /\.part-frag\d+/.test(lower) ||
    lower.endsWith('.ytdl') ||
    lower.endsWith('.temp') ||
    lower.includes('.temp.') ||
    /\.f\d+(?:-\d+)?\.[a-z0-9]+$/.test(lower)
  );
};

// ============================================================================
// Cookie handling
// ============================================================================

export interface PlaylistCookieInput {
  cookiesFromBrowser?: string;
  browserProfile?: string;
  cookiesFileName?: string;
}

interface ResolvedCookieOptions {
  cookiesFromBrowser?: string;
  browserProfile?: string;
  cookiesFile?: string;
}

/** Validate cookie inputs; throws PlaylistDriveError(400) on invalid values. */
export const resolveCookieOptions = (input: PlaylistCookieInput = {}): ResolvedCookieOptions => {
  const result: ResolvedCookieOptions = {};
  const { cookiesFromBrowser, browserProfile, cookiesFileName } = input;

  if (cookiesFromBrowser !== undefined && cookiesFromBrowser !== null && cookiesFromBrowser !== '') {
    if (typeof cookiesFromBrowser !== 'string' || !ALLOWED_COOKIE_BROWSERS.includes(cookiesFromBrowser)) {
      throw new PlaylistDriveError(`cookiesFromBrowser must be one of: ${ALLOWED_COOKIE_BROWSERS.join(', ')}`);
    }
    result.cookiesFromBrowser = cookiesFromBrowser;

    if (browserProfile !== undefined && browserProfile !== null && browserProfile !== '') {
      if (typeof browserProfile !== 'string' || !BROWSER_PROFILE_RE.test(browserProfile)) {
        throw new PlaylistDriveError('browserProfile contains invalid characters');
      }
      result.browserProfile = browserProfile;
    }
  } else if (browserProfile) {
    throw new PlaylistDriveError('browserProfile requires cookiesFromBrowser');
  }

  if (cookiesFileName !== undefined && cookiesFileName !== null && cookiesFileName !== '') {
    if (typeof cookiesFileName !== 'string') {
      throw new PlaylistDriveError('cookiesFileName must be a string');
    }
    const baseName = path.basename(cookiesFileName);
    if (!baseName.endsWith('.txt')) {
      throw new PlaylistDriveError('cookiesFileName must be a .txt file');
    }
    const cookiesFile = path.join(COOKIES_DIR, baseName);
    if (!fs.existsSync(cookiesFile)) {
      throw new PlaylistDriveError(`Cookies file not found: ${baseName}`);
    }
    // Browser cookies take precedence (same as the yt-dlp downloader)
    if (!result.cookiesFromBrowser) {
      result.cookiesFile = cookiesFile;
    }
  }

  return result;
};

// ============================================================================
// Playlist preview (yt-dlp --flat-playlist)
// ============================================================================

const PREVIEW_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_PREVIEW_JSON_BYTES = 64 * 1024 * 1024;
const MAX_CONCURRENT_PREVIEWS = 3;
let activePreviews = 0;

const runYtDlpJson = (args: string[], timeoutMs: number): Promise<any> => {
  return new Promise((resolve, reject) => {
    const child = spawn(YTDLP_PATH, args, getYtDlpSpawnOptions());
    const stdoutChunks: Buffer[] = [];
    let stderr = '';
    let settled = false;

    const finish = (err: Error | null, value?: any) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value);
    };

    const timer = setTimeout(() => {
      console.log('⏰ yt-dlp playlist preview timed out, killing process');
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
      }, 5000).unref();
      finish(new Error(`yt-dlp timed out after ${Math.round(timeoutMs / 1000)} seconds`));
    }, timeoutMs);

    let stdoutBytes = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_PREVIEW_JSON_BYTES) {
        child.kill('SIGKILL');
        finish(new Error('Playlist is too large (yt-dlp output exceeded the size limit)'));
        return;
      }
      stdoutChunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });

    child.on('error', (error) => finish(new Error(`Failed to spawn yt-dlp: ${error.message}`)));

    child.on('close', (code) => {
      if (code !== 0) {
        const errorLines = stderr.split('\n').filter(l => l.includes('ERROR')).join('\n').trim();
        finish(new Error(`yt-dlp exited with code ${code}: ${(errorLines || stderr).trim().slice(-1000)}`));
        return;
      }
      try {
        finish(null, JSON.parse(Buffer.concat(stdoutChunks).toString('utf8')));
      } catch (error) {
        finish(new Error(`Failed to parse yt-dlp output: ${error instanceof Error ? error.message : String(error)}`));
      }
    });
  });
};

const UNAVAILABLE_TITLES = new Set(['[private video]', '[deleted video]', '[unavailable video]']);

/** Map yt-dlp flat-playlist JSON to a PlaylistPreview. Exported for testing. */
export const mapPlaylistJson = (data: any, playlistId: string, normalizedUrl: string): PlaylistPreview => {
  const rawEntries: any[] = Array.isArray(data?.entries) ? data.entries : [];
  const entries: PlaylistEntry[] = rawEntries.map((entry, position) => {
    const id = typeof entry?.id === 'string' ? entry.id : '';
    const title = typeof entry?.title === 'string' && entry.title.trim() ? entry.title : (id || 'Unknown title');
    const availability = typeof entry?.availability === 'string' ? entry.availability : '';
    const available =
      VIDEO_ID_RE.test(id) &&
      !UNAVAILABLE_TITLES.has(title.trim().toLowerCase()) &&
      availability !== 'private' &&
      availability !== 'unavailable';
    const index = typeof entry?.playlist_index === 'number' ? entry.playlist_index : position + 1;
    const result: PlaylistEntry = { index, videoId: id, title, available };
    if (typeof entry?.duration === 'number') result.duration = entry.duration;
    return result;
  });

  const uploader = data?.uploader || data?.channel || undefined;
  return {
    playlistId,
    title: (typeof data?.title === 'string' && data.title) || playlistId,
    ...(uploader ? { uploader: String(uploader) } : {}),
    url: normalizedUrl,
    entryCount: entries.length,
    entries
  };
};

/**
 * Fetch the list of videos in a playlist (no download).
 * Throws PlaylistDriveError(400) for invalid URLs or cookie options.
 */
export const getPlaylistPreview = async (
  playlistUrl: string,
  cookieInput: PlaylistCookieInput = {}
): Promise<PlaylistPreview> => {
  const parsed = parsePlaylistUrl(playlistUrl);
  if (!parsed) {
    throw new PlaylistDriveError('Not a valid YouTube playlist URL (expected a URL with a "list" parameter or a playlist ID)');
  }
  const cookies = resolveCookieOptions(cookieInput);

  const args = [
    '--flat-playlist',
    '--dump-single-json',
    '--yes-playlist',
    ...YTDLP_ANTI_BOT_ARGS,
    ...buildYtDlpCookieArgs(cookies),
    '--',
    parsed.normalizedUrl
  ];

  if (activePreviews >= MAX_CONCURRENT_PREVIEWS) {
    throw new PlaylistDriveError('Too many playlists are being loaded right now, please try again shortly', 429);
  }
  console.log(`📃 Fetching playlist preview: ${parsed.playlistId}`);
  activePreviews++;
  let data: any;
  try {
    data = await runYtDlpJson(args, PREVIEW_TIMEOUT_MS);
  } finally {
    activePreviews--;
  }
  const preview = mapPlaylistJson(data, parsed.playlistId, parsed.normalizedUrl);
  console.log(`📃 Playlist "${preview.title}": ${preview.entryCount} entries`);
  return preview;
};

// ============================================================================
// Job store + persistence
// ============================================================================

interface JobSecrets {
  userId: string;
  accessToken: string;
}

interface JobOptions {
  folderUrl: string;
  createSubfolder: boolean;
  subfolderName?: string;
  skipExisting: boolean;
  videoIds?: string[];
  cookies: ResolvedCookieOptions;
  keepLocalCopy: boolean;
}

interface PersistedJobRecord {
  ownerUserId: string;
  keepLocalCopy?: boolean;
  job: PlaylistJob;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const JOBS_FILE = path.join(DATA_DIR, 'playlist-jobs.json');
const JOBS_TEMP_ROOT = path.join(DOWNLOADS_DIR, 'playlist-jobs');
const MAX_JOBS = 50;
const MAX_ACTIVE_JOBS_PER_USER = 5; // queued + running
const MAX_ACTIVE_JOBS_TOTAL = 20;
const ITEM_STALL_TIMEOUT_MS = 30 * 60 * 1000; // abort an item after 30 min without download/upload progress
const STALL_CHECK_INTERVAL_MS = 30 * 1000;
const SAVE_THROTTLE_MS = 2000;
const INTERRUPTED_MESSAGE = 'Server restarted before the job finished. Start the job again — already uploaded videos will be skipped.';
const SESSION_EXPIRED_MESSAGE = 'Google session expired — sign in again and restart the job; uploaded videos will be skipped.';
const TERMINAL_STATUSES: ReadonlySet<PlaylistJobStatus> = new Set<PlaylistJobStatus>([
  'completed', 'completed_with_errors', 'failed', 'cancelled', 'interrupted'
]);

const jobs = new Map<string, PlaylistJob>();
const jobOwners = new Map<string, string>();
const jobKeepLocal = new Map<string, boolean>();
const jobSecrets = new Map<string, JobSecrets>(); // never persisted or returned
const jobOptions = new Map<string, JobOptions>(); // never persisted or returned
const queue: string[] = [];
let runningJobId: string | null = null;
/** Abort handle of the item currently being processed, per running job. */
const activeItemAborts = new Map<string, { controller: AbortController; reason: 'cancelled' | 'stalled' | null }>();
let saveTimer: NodeJS.Timeout | null = null;

const isTerminal = (status: PlaylistJobStatus) => TERMINAL_STATUSES.has(status);

const writeJobsFile = () => {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const records: PersistedJobRecord[] = Array.from(jobs.values()).map(job => ({
      ownerUserId: jobOwners.get(job.id) || '',
      keepLocalCopy: jobKeepLocal.get(job.id) || false,
      job
    }));
    const tmp = `${JOBS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, jobs: records }, null, 2), 'utf8');
    fs.renameSync(tmp, JOBS_FILE);
  } catch (error) {
    console.error('⚠️ Failed to persist playlist jobs:', error);
  }
};

/** Throttled save (at most once every SAVE_THROTTLE_MS). */
const scheduleSave = () => {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeJobsFile();
  }, SAVE_THROTTLE_MS);
  saveTimer.unref();
};

/** Immediate save (used on terminal states). */
const flushSave = () => {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeJobsFile();
};

const removeDir = async (dir: string) => {
  try {
    await fs.promises.rm(dir, { recursive: true, force: true });
  } catch (error) {
    console.log(`⚠️ Could not remove ${dir}:`, error instanceof Error ? error.message : error);
  }
};

const loadJobsFromDisk = () => {
  if (!fs.existsSync(JOBS_FILE)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
    const records: PersistedJobRecord[] = Array.isArray(parsed?.jobs) ? parsed.jobs : [];
    let interrupted = 0;
    const now = new Date().toISOString();

    for (const record of records) {
      const job = record?.job;
      if (!job || typeof job.id !== 'string' || !record.ownerUserId) continue;

      if (job.status === 'queued' || job.status === 'running') {
        job.status = 'interrupted';
        job.error = INTERRUPTED_MESSAGE;
        job.finishedAt = now;
        job.currentIndex = undefined;
        for (const item of job.items || []) {
          if (item.status === 'pending' || item.status === 'downloading' || item.status === 'uploading') {
            item.status = 'cancelled';
          }
        }
        job.counts = computeCounts(job.items || []);
        interrupted++;
        if (!record.keepLocalCopy) {
          void removeDir(path.join(JOBS_TEMP_ROOT, job.id));
        }
      }

      jobs.set(job.id, job);
      jobOwners.set(job.id, record.ownerUserId);
      jobKeepLocal.set(job.id, !!record.keepLocalCopy);
    }

    pruneJobs();
    console.log(`📃 Loaded ${jobs.size} playlist job(s) from disk${interrupted ? `, ${interrupted} marked interrupted` : ''}`);
    if (interrupted) writeJobsFile();
  } catch (error) {
    console.error('⚠️ Failed to load playlist jobs file:', error);
  }
};

/** Keep at most MAX_JOBS jobs (never drops queued/running jobs). */
const pruneJobs = () => {
  if (jobs.size <= MAX_JOBS) return;
  const removable = Array.from(jobs.values())
    .filter(job => isTerminal(job.status))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)); // oldest first
  let excess = jobs.size - MAX_JOBS;
  for (const job of removable) {
    if (excess <= 0) break;
    jobs.delete(job.id);
    jobOwners.delete(job.id);
    jobKeepLocal.delete(job.id);
    excess--;
  }
};

const computeCounts = (items: PlaylistJobItem[]): PlaylistJob['counts'] => {
  const counts = { total: items.length, uploaded: 0, skipped: 0, failed: 0, pending: 0 };
  for (const item of items) {
    if (item.status === 'uploaded') counts.uploaded++;
    else if (item.status === 'skipped') counts.skipped++;
    else if (item.status === 'failed') counts.failed++;
    else if (item.status === 'pending' || item.status === 'downloading' || item.status === 'uploading') counts.pending++;
  }
  return counts;
};

const touch = (job: PlaylistJob) => {
  job.counts = computeCounts(job.items);
  if (isTerminal(job.status)) flushSave();
  else scheduleSave();
};

const toPublic = (job: PlaylistJob): PlaylistJob => ({
  ...job,
  counts: { ...job.counts },
  items: job.items.map(item => ({ ...item }))
});

const toSummary = (job: PlaylistJob): PlaylistJobSummary => {
  const { items: _items, ...rest } = job;
  return { ...rest, counts: { ...job.counts } };
};

// Load persisted jobs when the module is first imported (i.e. at server start)
loadJobsFromDisk();

// ============================================================================
// Public job API
// ============================================================================

const optionalBoolean = (value: unknown, name: string, defaultValue: boolean): boolean => {
  if (value === undefined || value === null) return defaultValue;
  if (typeof value !== 'boolean') throw new PlaylistDriveError(`${name} must be a boolean`);
  return value;
};

/** Validate the request, enqueue a job and return it (status 'queued' or 'running'). */
export const startPlaylistJob = (
  req: StartPlaylistJobRequest,
  auth: { userId: string; accessToken: string }
): PlaylistJob => {
  if (!req || typeof req !== 'object') throw new PlaylistDriveError('Request body is required');

  const parsed = parsePlaylistUrl(req.playlistUrl);
  if (!parsed) {
    throw new PlaylistDriveError('Not a valid YouTube playlist URL (expected a URL with a "list" parameter or a playlist ID)');
  }

  if (typeof req.folderUrl !== 'string' || !req.folderUrl.trim()) {
    throw new PlaylistDriveError('folderUrl (Google Drive folder URL or ID) is required');
  }
  const folderUrl = req.folderUrl.trim();
  const folderId = extractFolderIdFromUrl(folderUrl);
  if (!folderId) throw new PlaylistDriveError('Invalid Google Drive folder URL or ID');

  const format: PlaylistFormat = req.format === undefined || req.format === null ? 'video-best' : req.format;
  if (!PLAYLIST_FORMATS.includes(format)) {
    throw new PlaylistDriveError(`format must be one of: ${PLAYLIST_FORMATS.join(', ')}`);
  }

  const createSubfolder = optionalBoolean(req.createSubfolder, 'createSubfolder', true);
  const skipExisting = optionalBoolean(req.skipExisting, 'skipExisting', true);
  const keepLocalCopy = optionalBoolean(req.keepLocalCopy, 'keepLocalCopy', false);

  let subfolderName: string | undefined;
  if (req.subfolderName !== undefined && req.subfolderName !== null) {
    if (typeof req.subfolderName !== 'string') throw new PlaylistDriveError('subfolderName must be a string');
    const trimmed = req.subfolderName.trim();
    if (trimmed.length > 255) throw new PlaylistDriveError('subfolderName must be at most 255 characters');
    subfolderName = trimmed || undefined;
  }

  let videoIds: string[] | undefined;
  if (req.videoIds !== undefined && req.videoIds !== null) {
    if (!Array.isArray(req.videoIds) || req.videoIds.some(id => typeof id !== 'string' || !VIDEO_ID_RE.test(id))) {
      throw new PlaylistDriveError('videoIds must be an array of 11-character YouTube video IDs');
    }
    if (req.videoIds.length === 0) throw new PlaylistDriveError('videoIds must not be empty (omit it to download all videos)');
    videoIds = Array.from(new Set(req.videoIds));
  }

  const cookies = resolveCookieOptions({
    cookiesFromBrowser: req.cookiesFromBrowser,
    browserProfile: req.browserProfile,
    cookiesFileName: req.cookiesFileName
  });

  const activeJobs = Array.from(jobs.values()).filter(j => !isTerminal(j.status));
  if (activeJobs.filter(j => jobOwners.get(j.id) === auth.userId).length >= MAX_ACTIVE_JOBS_PER_USER) {
    throw new PlaylistDriveError(`You already have ${MAX_ACTIVE_JOBS_PER_USER} queued or running jobs; wait for one to finish or cancel it`, 429);
  }
  if (activeJobs.length >= MAX_ACTIVE_JOBS_TOTAL) {
    throw new PlaylistDriveError('The job queue is full, please try again later', 429);
  }

  const job: PlaylistJob = {
    id: crypto.randomUUID(),
    status: 'queued',
    playlistUrl: parsed.normalizedUrl,
    playlistId: parsed.playlistId,
    playlistTitle: parsed.playlistId,
    format,
    destinationFolderId: folderId,
    createdAt: new Date().toISOString(),
    counts: { total: 0, uploaded: 0, skipped: 0, failed: 0, pending: 0 },
    items: []
  };

  jobs.set(job.id, job);
  jobOwners.set(job.id, auth.userId);
  jobKeepLocal.set(job.id, keepLocalCopy);
  jobSecrets.set(job.id, { userId: auth.userId, accessToken: auth.accessToken });
  jobOptions.set(job.id, { folderUrl, createSubfolder, subfolderName, skipExisting, videoIds, cookies, keepLocalCopy });
  queue.push(job.id);
  pruneJobs();
  flushSave();

  console.log(`📥 Playlist job ${job.id} queued: ${parsed.playlistId} -> Drive folder ${folderId} (${format})`);
  pumpQueue();
  return toPublic(job);
};

const getOwnedJob = (jobId: string, userId: string): PlaylistJob | null => {
  const job = jobs.get(jobId);
  if (!job || jobOwners.get(jobId) !== userId) return null;
  return job;
};

/** Get a job owned by userId, or null. */
export const getJob = (jobId: string, userId: string): PlaylistJob | null => {
  const job = getOwnedJob(jobId, userId);
  return job ? toPublic(job) : null;
};

/** List summaries of jobs owned by userId, newest first. */
export const listJobs = (userId: string): PlaylistJobSummary[] => {
  return Array.from(jobs.values())
    .filter(job => jobOwners.get(job.id) === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toSummary);
};

/**
 * Cancel a job. Queued jobs are cancelled immediately; for running jobs the current item is aborted
 * (yt-dlp killed / upload aborted) and no further items are processed.
 * Throws PlaylistDriveError 404 (not found / not owned) or 409 (already finished).
 */
export const cancelJob = (jobId: string, userId: string): PlaylistJob => {
  const job = getOwnedJob(jobId, userId);
  if (!job) throw new PlaylistDriveError('Job not found', 404);
  if (isTerminal(job.status)) throw new PlaylistDriveError(`Job already finished (${job.status})`, 409);

  if (job.status === 'queued') {
    const pos = queue.indexOf(jobId);
    if (pos >= 0) queue.splice(pos, 1);
    for (const item of job.items) {
      if (item.status === 'pending') item.status = 'cancelled';
    }
    job.status = 'cancelled';
    job.cancelRequested = true;
    job.finishedAt = new Date().toISOString();
    jobSecrets.delete(jobId);
    jobOptions.delete(jobId);
    console.log(`🛑 Playlist job ${jobId} cancelled while queued`);
  } else {
    job.cancelRequested = true;
    const active = activeItemAborts.get(jobId);
    if (active && !active.controller.signal.aborted) {
      active.reason = 'cancelled';
      active.controller.abort(); // kills yt-dlp / aborts the Drive upload of the current video
    }
    console.log(`🛑 Cancel requested for running playlist job ${jobId}`);
  }

  touch(job);
  return toPublic(job);
};

// ============================================================================
// Runner
// ============================================================================

const pumpQueue = () => {
  if (runningJobId || queue.length === 0) return;
  const jobId = queue.shift()!;
  runningJobId = jobId;
  setImmediate(async () => {
    try {
      await runJob(jobId);
    } catch (error) {
      // runJob already guards itself; this is a last-resort safety net
      console.error(`💥 Playlist job ${jobId} crashed:`, error);
    } finally {
      runningJobId = null;
      pumpQueue();
    }
  });
};

class SessionExpiredError extends Error {
  constructor() {
    super(SESSION_EXPIRED_MESSAGE);
    this.name = 'SessionExpiredError';
  }
}

/** Error that makes every further upload pointless (no write permission, Drive storage full). */
class DestinationFatalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DestinationFatalError';
  }
}

/** The current item was aborted (job cancelled, or no progress for too long). */
class ItemAbortedError extends Error {
  reason: 'cancelled' | 'stalled';
  constructor(reason: 'cancelled' | 'stalled') {
    super(
      reason === 'cancelled'
        ? 'Cancelled'
        : `Aborted: no download/upload progress for ${Math.round(ITEM_STALL_TIMEOUT_MS / 60000)} minutes`
    );
    this.name = 'ItemAbortedError';
    this.reason = reason;
  }
}

const truncate = (message: string, max = 500) => (message.length > max ? `${message.slice(0, max - 1)}…` : message);

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

const httpStatusOf = (error: any): number | undefined => {
  const status = error?.response?.status ?? error?.status ?? error?.code;
  return typeof status === 'number' ? status : undefined;
};

/** True when the error means the Google credentials are no longer usable. */
const isAuthError = (error: any): boolean => {
  if (error instanceof SessionExpiredError) return true;
  if (httpStatusOf(error) === 401) return true;
  const msg = errorMessage(error).toLowerCase();
  const apiError = String(error?.response?.data?.error ?? '').toLowerCase();
  return (
    msg.includes('invalid_grant') ||
    msg.includes('invalid access token') ||
    msg.includes('not authenticated') ||
    msg.includes('invalid credentials') ||
    msg.includes('invalid_token') ||
    apiError === 'invalid_grant' ||
    apiError === 'invalid_token'
  );
};

/** First Google API error reason (e.g. 'storageQuotaExceeded'), if any. */
const googleErrorReason = (error: any): string => {
  const reason = error?.errors?.[0]?.reason ?? error?.response?.data?.error?.errors?.[0]?.reason;
  return typeof reason === 'string' ? reason : '';
};

const DESTINATION_FATAL_REASONS = new Set([
  'storageQuotaExceeded',
  'insufficientFilePermissions',
  'insufficientPermissions',
  'teamDriveFileLimitExceeded',
  'numChildrenInNonRootLimitExceeded'
]);

/** True for transient errors worth retrying (5xx, 429, 403 rate limits, network). */
const isRetryableError = (error: any): boolean => {
  const status = httpStatusOf(error);
  if (status !== undefined && (status === 429 || (status >= 500 && status < 600))) return true;
  if (status === 403 && ['rateLimitExceeded', 'userRateLimitExceeded'].includes(googleErrorReason(error))) return true;
  const code = typeof error?.code === 'string' ? error.code : '';
  if (['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ECONNABORTED', 'ENETUNREACH'].includes(code)) {
    return true;
  }
  const msg = errorMessage(error).toLowerCase();
  return msg.includes('socket hang up') || msg.includes('network') || msg.includes('timeout');
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type DriveClient = Awaited<ReturnType<typeof getDriveClient>>;

/** Prefer the stored (refreshable) credentials; fall back to the access token from the request. */
const getJobDriveClient = async (secrets: JobSecrets): Promise<DriveClient> => {
  try {
    const drive = await getDriveClient(secrets.userId);
    if (drive) return drive;
  } catch {
    // fall through to the raw access token
  }
  try {
    return await getDriveClientWithToken(secrets.accessToken);
  } catch (error) {
    if (isAuthError(error)) throw new SessionExpiredError();
    throw error;
  }
};

/**
 * After a 401, make the next getDriveClient() refresh the stored access token (once per job
 * phase) instead of reusing it. Returns false when no refresh token is available.
 */
const forceTokenRefresh = (secrets: JobSecrets): boolean => {
  const stored = tokenStore[secrets.userId];
  if (!stored?.refresh_token) return false;
  stored.expiry_date = 0;
  return true;
};

const FOLDER_MIME = 'application/vnd.google-apps.folder';

const escapeDriveQueryValue = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

const resolveDestination = async (
  job: PlaylistJob,
  options: JobOptions,
  secrets: JobSecrets,
  playlistTitle: string
) => {
  const drive = await getJobDriveClient(secrets);
  const folderId = job.destinationFolderId;

  let folder;
  try {
    const res = await drive.files.get({
      fileId: folderId,
      fields: 'id,name,mimeType,webViewLink,trashed,capabilities/canAddChildren',
      supportsAllDrives: true
    });
    folder = res.data;
  } catch (error) {
    if (isAuthError(error)) throw new SessionExpiredError();
    const status = httpStatusOf(error);
    if (status === 404 || status === 403) {
      throw new Error(`Destination folder ${folderId} was not found or you do not have access to it`);
    }
    throw new Error(`Could not open destination folder: ${errorMessage(error)}`);
  }

  if (folder.mimeType !== FOLDER_MIME) {
    throw new Error(`Destination "${folder.name || folderId}" is not a folder`);
  }
  if (folder.trashed) {
    throw new Error(`Destination folder "${folder.name || folderId}" is in the trash`);
  }

  const parentWritable = folder.capabilities?.canAddChildren !== false;
  const readOnlyMessage = (name: string) =>
    `You do not have permission to add files to the Drive folder "${name}" (view-only access)`;

  if (!options.createSubfolder) {
    if (!parentWritable) throw new Error(readOnlyMessage(folder.name || folderId));
    job.destinationFolderId = folder.id || folderId;
    job.destinationFolderName = folder.name || undefined;
    job.destinationFolderLink = folder.webViewLink || undefined;
    return;
  }

  const name = (options.subfolderName || playlistTitle || job.playlistId).trim().slice(0, 255) || job.playlistId;
  const parentId = folder.id || folderId;
  const q = `'${parentId}' in parents and name='${escapeDriveQueryValue(name)}' and mimeType='${FOLDER_MIME}' and trashed=false`;
  const existing = await drive.files.list({
    q,
    fields: 'files(id,name,webViewLink,capabilities/canAddChildren)',
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true
  });

  let sub = existing.data.files?.[0];
  if (sub) {
    if (sub.capabilities?.canAddChildren === false) throw new Error(readOnlyMessage(name));
    console.log(`📁 Reusing subfolder "${name}" (${sub.id})`);
  } else {
    if (!parentWritable) throw new Error(readOnlyMessage(folder.name || folderId));
    const created = await drive.files.create({
      requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] },
      fields: 'id,name,webViewLink',
      supportsAllDrives: true
    });
    sub = created.data;
    console.log(`📁 Created subfolder "${name}" (${sub.id})`);
  }

  if (!sub?.id) throw new Error('Failed to create destination subfolder');
  job.destinationFolderId = sub.id;
  job.destinationFolderName = sub.name || name;
  job.destinationFolderLink = sub.webViewLink || undefined;
};

interface ExistingDriveFile {
  id: string;
  name: string;
  webViewLink?: string;
}

const listFolderFiles = async (drive: DriveClient, folderId: string): Promise<ExistingDriveFile[]> => {
  const files: ExistingDriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const res = await drive.files.list({
      q: `'${folderId}' in parents and trashed=false`,
      fields: 'nextPageToken, files(id,name,webViewLink)',
      pageSize: 1000,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true
    });
    for (const f of res.data.files || []) {
      if (f.id && f.name) files.push({ id: f.id, name: f.name, webViewLink: f.webViewLink || undefined });
    }
    pageToken = res.data.nextPageToken || undefined;
  } while (pageToken);
  return files;
};

/** Pick the real output file in an item directory (largest non-intermediate file). */
const locateOutputFile = async (dir: string): Promise<{ filePath: string; size: number } | null> => {
  let names: string[];
  try {
    names = await fs.promises.readdir(dir);
  } catch {
    return null;
  }
  let best: { filePath: string; size: number } | null = null;
  for (const name of names) {
    if (isIntermediateDownloadFile(name)) continue;
    const filePath = path.join(dir, name);
    try {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile() || stat.size === 0) continue;
      if (!best || stat.size > best.size) best = { filePath, size: stat.size };
    } catch {
      // ignore files that vanished
    }
  }
  return best;
};

const UPLOAD_BACKOFF_MS = [2000, 5000, 10000];

/**
 * A previous attempt may have been committed by Drive even though its response was lost.
 * Look for a complete file with exactly this name so a retry does not create a duplicate.
 */
const findUploadedCopy = async (drive: DriveClient, folderId: string, driveName: string, size: number) => {
  try {
    const res = await drive.files.list({
      q: `'${folderId}' in parents and name='${escapeDriveQueryValue(driveName)}' and trashed=false`,
      fields: 'files(id,name,webViewLink,size)',
      pageSize: 10,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true
    });
    return (res.data.files || []).find(f => f.id && (f.size === undefined || f.size === null || Number(f.size) === size)) || null;
  } catch {
    return null;
  }
};

const uploadWithRetry = async (
  job: PlaylistJob,
  item: PlaylistJobItem,
  secrets: JobSecrets,
  filePath: string,
  size: number,
  driveName: string,
  signal: AbortSignal,
  onActivity: () => void
) => {
  const mimeType = getMediaMimeType(filePath);
  let attempt = 0;
  let refreshedAfter401 = false;
  for (;;) {
    item.uploadProgress = 0;
    try {
      const drive = await getJobDriveClient(secrets);
      if (attempt > 0 || refreshedAfter401) {
        const existing = await findUploadedCopy(drive, job.destinationFolderId, driveName, size);
        if (existing) {
          console.log(`♻️  ${item.videoId}: previous upload attempt already reached Drive (${existing.id}), reusing it`);
          return existing;
        }
      }
      const res = await drive.files.create(
        {
          requestBody: { name: driveName, parents: [job.destinationFolderId] },
          media: { mimeType, body: fs.createReadStream(filePath) },
          fields: 'id,name,webViewLink,size',
          supportsAllDrives: true
        },
        {
          signal,
          onUploadProgress: (e: any) => {
            onActivity();
            if (size > 0 && typeof e?.bytesRead === 'number') {
              item.uploadProgress = Math.min(100, Math.round((e.bytesRead * 100) / size));
              scheduleSave();
            }
          }
        }
      );
      return res.data;
    } catch (error) {
      if (signal.aborted) throw error; // handled by processItem
      if (isAuthError(error)) {
        // The stored access token may have expired mid-job: force one refresh and retry
        if (!refreshedAfter401 && !(error instanceof SessionExpiredError) && forceTokenRefresh(secrets)) {
          refreshedAfter401 = true;
          console.log(`🔑 Upload of ${item.videoId} got 401; refreshing the Google token and retrying`);
          continue;
        }
        throw new SessionExpiredError();
      }
      if (httpStatusOf(error) === 403 && DESTINATION_FATAL_REASONS.has(googleErrorReason(error))) {
        throw new DestinationFatalError(`Cannot write to the destination folder: ${truncate(errorMessage(error), 300)}`);
      }
      if (attempt >= UPLOAD_BACKOFF_MS.length || !isRetryableError(error)) throw error;
      const delay = UPLOAD_BACKOFF_MS[attempt];
      attempt++;
      console.log(`🔁 Upload of ${item.videoId} failed (${truncate(errorMessage(error), 200)}); retry ${attempt}/${UPLOAD_BACKOFF_MS.length} in ${delay / 1000}s`);
      await sleep(delay);
      if (signal.aborted) throw new Error('Upload aborted');
    }
  }
};

const cancelRemaining = (job: PlaylistJob) => {
  for (const item of job.items) {
    if (item.status === 'pending' || item.status === 'downloading' || item.status === 'uploading') {
      item.status = 'cancelled';
    }
  }
};

const processItem = async (
  job: PlaylistJob,
  item: PlaylistJobItem,
  options: JobOptions,
  secrets: JobSecrets,
  maxIndex: number,
  jobDir: string
) => {
  const itemDir = path.join(jobDir, item.videoId);
  const label = `[${job.id.slice(0, 8)}] #${item.index} ${item.videoId}`;

  const abort = { controller: new AbortController(), reason: null as 'cancelled' | 'stalled' | null };
  activeItemAborts.set(job.id, abort);
  const { signal } = abort.controller;
  let lastActivity = Date.now();
  const onActivity = () => {
    lastActivity = Date.now();
  };
  const watchdog = setInterval(() => {
    if (!signal.aborted && Date.now() - lastActivity > ITEM_STALL_TIMEOUT_MS) {
      console.log(`⏰ ${label} made no progress for ${ITEM_STALL_TIMEOUT_MS / 60000} min, aborting`);
      abort.reason = 'stalled';
      abort.controller.abort();
    }
  }, STALL_CHECK_INTERVAL_MS);
  watchdog.unref();

  try {
    // Always start from a clean directory so stale/partial files are never uploaded
    await removeDir(itemDir);
    await fs.promises.mkdir(itemDir, { recursive: true });

    item.status = 'downloading';
    item.downloadProgress = 0;
    item.uploadProgress = 0;
    touch(job);
    console.log(`⬇️  ${label} downloading "${item.title}"`);

    await downloadVideoWithYtDlp(
      `https://www.youtube.com/watch?v=${item.videoId}`,
      {
        ...formatToYtDlpOptions(job.format),
        ...options.cookies,
        outputTemplate: path.join(itemDir, '%(id)s.%(ext)s'),
        signal
      },
      progress => {
        onActivity();
        if (typeof progress.progress === 'number' && Number.isFinite(progress.progress)) {
          item.downloadProgress = Math.max(0, Math.min(100, progress.progress));
          scheduleSave();
        }
      }
    );

    if (signal.aborted) throw new ItemAbortedError(abort.reason || 'cancelled');
    const output = await locateOutputFile(itemDir);
    if (!output) throw new Error('Download finished but no output file was found');

    item.downloadProgress = 100;
    item.sizeBytes = output.size;
    item.status = 'uploading';
    touch(job);

    const driveName = buildDriveFileName(item.index, item.title, item.videoId, path.extname(output.filePath), maxIndex);
    console.log(`⬆️  ${label} uploading ${driveName} (${(output.size / 1024 / 1024).toFixed(1)} MiB)`);

    onActivity();
    const uploaded = await uploadWithRetry(job, item, secrets, output.filePath, output.size, driveName, signal, onActivity);
    item.status = 'uploaded';
    item.uploadProgress = 100;
    item.driveFileId = uploaded.id || undefined;
    item.driveFileName = uploaded.name || driveName;
    item.webViewLink = uploaded.webViewLink || undefined;
    touch(job);
    console.log(`✅ ${label} uploaded (${item.driveFileId})`);

    if (!options.keepLocalCopy) {
      await fs.promises.rm(output.filePath, { force: true }).catch(() => undefined);
    }
  } catch (error) {
    if (signal.aborted && !(error instanceof ItemAbortedError)) {
      throw new ItemAbortedError(abort.reason || 'cancelled');
    }
    throw error;
  } finally {
    clearInterval(watchdog);
    if (activeItemAborts.get(job.id) === abort) activeItemAborts.delete(job.id);
    if (!options.keepLocalCopy) {
      await removeDir(itemDir);
    } else {
      await fs.promises.rmdir(itemDir).catch(() => undefined); // only removes it when empty
    }
  }
};

const runJob = async (jobId: string) => {
  const job = jobs.get(jobId);
  const secrets = jobSecrets.get(jobId);
  const options = jobOptions.get(jobId);
  if (!job || !secrets || !options) return;
  if (job.status !== 'queued') return;

  const jobDir = path.join(JOBS_TEMP_ROOT, jobId);
  let cancelled = false;

  job.status = 'running';
  job.startedAt = new Date().toISOString();
  touch(job);
  console.log(`▶️  Playlist job ${jobId} started (${job.playlistId})`);

  try {
    // 1. Fetch the playlist (fresh) so the subfolder can default to its title
    let preview: PlaylistPreview;
    try {
      preview = await getPlaylistPreview(job.playlistUrl, {
        cookiesFromBrowser: options.cookies.cookiesFromBrowser,
        browserProfile: options.cookies.browserProfile,
        cookiesFileName: options.cookies.cookiesFile ? path.basename(options.cookies.cookiesFile) : undefined
      });
    } catch (error) {
      throw new Error(`Could not load the playlist: ${errorMessage(error)}`);
    }
    job.playlistTitle = preview.title;

    // 2. Resolve (and optionally create) the destination folder
    await resolveDestination(job, options, secrets, preview.title);
    touch(job);
    console.log(`📁 Job ${jobId} destination: ${job.destinationFolderName || job.destinationFolderId}`);

    // 3. Build the item list (playlist order)
    const selected = options.videoIds ? new Set(options.videoIds) : null;
    const seen = new Map<string, number>();
    const items: PlaylistJobItem[] = [];
    for (const entry of preview.entries) {
      if (selected && !selected.has(entry.videoId)) continue;
      const item: PlaylistJobItem = {
        index: entry.index,
        videoId: entry.videoId,
        title: entry.title,
        status: 'pending',
        downloadProgress: 0,
        uploadProgress: 0
      };
      if (!entry.available) {
        item.status = 'skipped';
        item.skipReason = 'Video is private, deleted, or unavailable';
      } else if (seen.has(entry.videoId)) {
        item.status = 'skipped';
        item.skipReason = `Duplicate of playlist entry #${seen.get(entry.videoId)}`;
      } else {
        seen.set(entry.videoId, entry.index);
      }
      items.push(item);
    }
    if (selected && items.length === 0) {
      throw new Error('None of the selected videos were found in the playlist');
    }
    job.items = items;
    touch(job);

    // 4. Skip videos that are already in the destination folder
    if (options.skipExisting && items.some(i => i.status === 'pending')) {
      const drive = await getJobDriveClient(secrets);
      let existing: ExistingDriveFile[];
      try {
        existing = await listFolderFiles(drive, job.destinationFolderId);
      } catch (error) {
        if (isAuthError(error)) throw new SessionExpiredError();
        throw new Error(`Could not list destination folder: ${errorMessage(error)}`);
      }
      const byBracketId = new Map<string, ExistingDriveFile>();
      for (const file of existing) {
        for (const id of extractBracketedVideoIds(file.name)) {
          if (!byBracketId.has(id)) byBracketId.set(id, file);
        }
      }
      let skipped = 0;
      for (const item of items) {
        if (item.status !== 'pending') continue;
        const match = byBracketId.get(item.videoId) || existing.find(f => f.name.includes(item.videoId));
        if (match) {
          item.status = 'skipped';
          item.skipReason = 'Already in Drive folder';
          item.driveFileId = match.id;
          item.driveFileName = match.name;
          item.webViewLink = match.webViewLink;
          skipped++;
        }
      }
      touch(job);
      console.log(`🔎 Job ${jobId}: ${existing.length} file(s) in destination, ${skipped} video(s) already present`);
    }

    // 5. Download + upload one by one
    const maxIndex = preview.entries.reduce((max, e) => Math.max(max, e.index), 0);
    for (const item of items) {
      if (item.status !== 'pending') continue;
      if (job.cancelRequested) {
        cancelled = true;
        break;
      }

      job.currentIndex = item.index;
      try {
        await processItem(job, item, options, secrets, maxIndex, jobDir);
      } catch (error) {
        if (error instanceof ItemAbortedError && error.reason === 'cancelled') {
          item.status = 'cancelled';
          cancelled = true;
          console.log(`🛑 [${jobId.slice(0, 8)}] #${item.index} ${item.videoId} aborted by cancel`);
          break;
        }
        item.status = 'failed';
        if (error instanceof SessionExpiredError || isAuthError(error)) {
          item.error = SESSION_EXPIRED_MESSAGE;
          throw new SessionExpiredError();
        }
        if (error instanceof DestinationFatalError) {
          item.error = truncate(error.message);
          throw error;
        }
        item.error = truncate(errorMessage(error));
        console.log(`❌ [${jobId.slice(0, 8)}] #${item.index} ${item.videoId} failed: ${truncate(item.error, 200)}`);
      } finally {
        touch(job);
      }
    }
    // A cancel that arrives while the last video finishes successfully leaves nothing to cancel
    if (job.cancelRequested && job.items.some(i => i.status === 'pending')) cancelled = true;

    // 6. Final status
    job.currentIndex = undefined;
    if (cancelled) {
      cancelRemaining(job);
      job.status = 'cancelled';
    } else {
      job.counts = computeCounts(job.items);
      job.status = job.counts.failed === 0 ? 'completed' : 'completed_with_errors';
    }
  } catch (error) {
    cancelRemaining(job);
    job.currentIndex = undefined;
    job.status = 'failed';
    job.error = error instanceof SessionExpiredError ? SESSION_EXPIRED_MESSAGE : truncate(errorMessage(error));
    console.log(`💥 Playlist job ${jobId} failed: ${job.error}`);
  } finally {
    job.finishedAt = new Date().toISOString();
    job.counts = computeCounts(job.items);
    jobSecrets.delete(jobId);
    jobOptions.delete(jobId);
    if (!options.keepLocalCopy) {
      await removeDir(jobDir);
    }
    touch(job);
    const c = job.counts;
    console.log(`🏁 Playlist job ${jobId} ${job.status}: ${c.uploaded} uploaded, ${c.skipped} skipped, ${c.failed} failed, ${c.total} total`);
  }
};

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from '@/utils/axiosConfig';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiChevronDown,
  FiChevronUp,
  FiClock,
  FiCloud,
  FiExternalLink,
  FiEye,
  FiFolder,
  FiList,
  FiLoader,
  FiLogIn,
  FiLogOut,
  FiPlay,
  FiRefreshCw,
  FiX,
  FiYoutube
} from 'react-icons/fi';
import googleDriveService, {
  GOOGLE_DRIVE_AUTH_EVENT,
  GOOGLE_DRIVE_POST_AUTH_TAB_KEY
} from '@/services/googleDriveService';
import {
  PlaylistFormat,
  PlaylistItemStatus,
  PlaylistJob,
  PlaylistJobItem,
  PlaylistJobStatus,
  PlaylistJobSummary,
  PlaylistPreview,
  PlaylistPreviewRequest,
  StartPlaylistJobRequest
} from '@/types/google-drive';

// ---------------------------------------------------------------------------
// Constants & helpers
// ---------------------------------------------------------------------------

const LAST_JOB_STORAGE_KEY = 'playlistDriveLastJobId';
const POLL_INTERVAL_MS = 2000;

type CookieMethod = 'none' | 'browser' | 'file';

const BROWSERS: { value: string; label: string }[] = [
  { value: 'chrome', label: 'Chrome' },
  { value: 'firefox', label: 'Firefox' },
  { value: 'safari', label: 'Safari' },
  { value: 'edge', label: 'Edge' },
  { value: 'brave', label: 'Brave' }
];

const FORMAT_OPTIONS: { value: PlaylistFormat; label: string }[] = [
  { value: 'video-best', label: 'Video chất lượng cao nhất' },
  { value: 'video-mp4', label: 'Video MP4' },
  { value: 'video-720p', label: 'Video ≤720p' },
  { value: 'audio-mp3', label: 'Âm thanh MP3' },
  { value: 'audio-m4a', label: 'Âm thanh M4A' }
];

const ACTIVE_JOB_STATUSES: PlaylistJobStatus[] = ['queued', 'running'];

const JOB_STATUS_META: Record<PlaylistJobStatus, { label: string; className: string }> = {
  queued: { label: 'Đang chờ', className: 'bg-gray-100 text-gray-700' },
  running: { label: 'Đang chạy', className: 'bg-blue-100 text-blue-700' },
  completed: { label: 'Hoàn tất', className: 'bg-green-100 text-green-700' },
  completed_with_errors: { label: 'Hoàn tất (có lỗi)', className: 'bg-yellow-100 text-yellow-800' },
  failed: { label: 'Thất bại', className: 'bg-red-100 text-red-700' },
  cancelled: { label: 'Đã hủy', className: 'bg-gray-200 text-gray-700' },
  interrupted: { label: 'Bị gián đoạn', className: 'bg-orange-100 text-orange-700' }
};

const ITEM_STATUS_META: Record<PlaylistItemStatus, { label: string; className: string }> = {
  pending: { label: 'Chờ', className: 'bg-gray-100 text-gray-600' },
  downloading: { label: 'Đang tải xuống', className: 'bg-blue-100 text-blue-700' },
  uploading: { label: 'Đang tải lên', className: 'bg-indigo-100 text-indigo-700' },
  uploaded: { label: 'Đã tải lên', className: 'bg-green-100 text-green-700' },
  skipped: { label: 'Bỏ qua', className: 'bg-yellow-100 text-yellow-800' },
  failed: { label: 'Lỗi', className: 'bg-red-100 text-red-700' },
  cancelled: { label: 'Đã hủy', className: 'bg-gray-200 text-gray-700' }
};

const isActiveStatus = (status: PlaylistJobStatus): boolean => ACTIVE_JOB_STATUSES.includes(status);

const errorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

const isAuthErrorMessage = (message: string): boolean =>
  message.startsWith('Authentication failed') || message.startsWith('No Google access token');

const formatDuration = (seconds?: number): string => {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) return '—';
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

const formatBytes = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
};

const formatDateTime = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('vi-VN');
};

const clampPercent = (value: number): number => Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));

const readLastJobId = (): string | null => {
  try {
    return localStorage.getItem(LAST_JOB_STORAGE_KEY);
  } catch {
    return null;
  }
};

const writeLastJobId = (jobId: string | null): void => {
  try {
    if (jobId) {
      localStorage.setItem(LAST_JOB_STORAGE_KEY, jobId);
    } else {
      localStorage.removeItem(LAST_JOB_STORAGE_KEY);
    }
  } catch {
    // Storage unavailable (private mode etc.) — non-critical
  }
};

// ---------------------------------------------------------------------------
// Small presentational pieces
// ---------------------------------------------------------------------------

const JobStatusBadge = ({ status }: { status: PlaylistJobStatus }) => {
  const meta = JOB_STATUS_META[status] ?? { label: status, className: 'bg-gray-100 text-gray-700' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${meta.className}`}>
      {isActiveStatus(status) && <FiLoader className="mr-1 animate-spin" />}
      {meta.label}
    </span>
  );
};

const ItemStatusBadge = ({ status }: { status: PlaylistItemStatus }) => {
  const meta = ITEM_STATUS_META[status] ?? { label: status, className: 'bg-gray-100 text-gray-600' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${meta.className}`}>
      {meta.label}
    </span>
  );
};

const ProgressBar = ({ percent, colorClass = 'bg-blue-600' }: { percent: number; colorClass?: string }) => (
  <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden">
    <div
      className={`${colorClass} h-2 rounded-full transition-all duration-300`}
      style={{ width: `${clampPercent(percent)}%` }}
    />
  </div>
);

const CountTile = ({ label, value, className }: { label: string; value: number; className: string }) => (
  <div className={`rounded-lg p-3 text-center ${className}`}>
    <div className="text-2xl font-bold">{value}</div>
    <div className="text-xs mt-1">{label}</div>
  </div>
);

const ItemProgress = ({ item }: { item: PlaylistJobItem }) => {
  if (item.status === 'downloading') {
    return (
      <div className="min-w-[8rem]">
        <ProgressBar percent={item.downloadProgress} colorClass="bg-blue-600" />
        <div className="text-xs text-gray-500 mt-1">Tải xuống {Math.round(clampPercent(item.downloadProgress))}%</div>
      </div>
    );
  }
  if (item.status === 'uploading') {
    return (
      <div className="min-w-[8rem]">
        <ProgressBar percent={item.uploadProgress} colorClass="bg-indigo-600" />
        <div className="text-xs text-gray-500 mt-1">
          Tải lên {Math.round(clampPercent(item.uploadProgress))}%
          {item.sizeBytes ? ` · ${formatBytes(item.sizeBytes)}` : ''}
        </div>
      </div>
    );
  }
  if (item.status === 'uploaded' && item.sizeBytes) {
    return <span className="text-xs text-gray-500">{formatBytes(item.sizeBytes)}</span>;
  }
  return null;
};

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

const PlaylistDriveDownloader = () => {
  // Auth
  const [authed, setAuthed] = useState<boolean>(() => googleDriveService.isAuthenticated());
  const [authProblem, setAuthProblem] = useState<string | null>(null);

  // Playlist input + preview
  const [playlistUrl, setPlaylistUrl] = useState('');
  const [preview, setPreview] = useState<PlaylistPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Advanced options
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [cookieMethod, setCookieMethod] = useState<CookieMethod>('none');
  const [cookiesBrowser, setCookiesBrowser] = useState('chrome');
  const [browserProfiles, setBrowserProfiles] = useState<{ name: string; email: string }[]>([]);
  const [browserProfile, setBrowserProfile] = useState('');
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [cookiesFiles, setCookiesFiles] = useState<string[]>([]);
  const [cookiesFileName, setCookiesFileName] = useState('');
  const [format, setFormat] = useState<PlaylistFormat>('video-best');
  const [keepLocalCopy, setKeepLocalCopy] = useState(false);

  // Destination
  const [folderUrl, setFolderUrl] = useState('');
  const [createSubfolder, setCreateSubfolder] = useState(true);
  const [subfolderName, setSubfolderName] = useState('');
  const [skipExisting, setSkipExisting] = useState(true);

  // Job
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [job, setJob] = useState<PlaylistJob | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [pollNonce, setPollNonce] = useState(0);

  // History
  const [history, setHistory] = useState<PlaylistJobSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const jobViewRef = useRef<HTMLDivElement | null>(null);

  // ---- Auth handling ------------------------------------------------------

  const handleApiError = useCallback((message: string): boolean => {
    if (isAuthErrorMessage(message)) {
      setAuthProblem(message);
      return true;
    }
    return false;
  }, []);


  const handleSignIn = () => {
    try {
      sessionStorage.setItem(GOOGLE_DRIVE_POST_AUTH_TAB_KEY, 'playlist-drive');
    } catch {
      // ignore
    }
    googleDriveService.authenticate();
  };

  const handleSignOut = () => {
    googleDriveService.signOut();
    setAuthed(false);
    setAuthProblem(null);
    setActiveJobId(null);
    setJob(null);
    setJobError(null);
    setHistory([]);
  };

  // ---- History ------------------------------------------------------------

  const loadHistory = useCallback(async () => {
    if (!googleDriveService.isAuthenticated()) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const jobs = await googleDriveService.listPlaylistJobs();
      setHistory(jobs);
    } catch (error) {
      const message = errorMessage(error, 'Không tải được lịch sử');
      handleApiError(message);
      setHistoryError(message);
    } finally {
      setHistoryLoading(false);
    }
  }, [handleApiError]);

  // Re-check auth when App captures a token from the OAuth redirect
  useEffect(() => {
    const onAuthChanged = () => {
      const nowAuthed = googleDriveService.isAuthenticated();
      setAuthed(nowAuthed);
      setAuthProblem(null);
      if (nowAuthed) {
        setPollNonce(n => n + 1);
        void loadHistory();
      }
    };
    window.addEventListener(GOOGLE_DRIVE_AUTH_EVENT, onAuthChanged);
    return () => window.removeEventListener(GOOGLE_DRIVE_AUTH_EVENT, onAuthChanged);
  }, [loadHistory]);

  // On mount / after sign-in: resume last job and load history
  useEffect(() => {
    if (!authed) return;
    const lastJobId = readLastJobId();
    if (lastJobId) {
      setActiveJobId(prev => prev ?? lastJobId);
    }
    void loadHistory();
  }, [authed, loadHistory]);

  // ---- Job polling --------------------------------------------------------

  useEffect(() => {
    if (!activeJobId || !authed) return;

    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    // Sequential polling via setTimeout chain: next request is only scheduled
    // after the previous one finished, so requests never overlap.
    const poll = async () => {
      try {
        const fetched = await googleDriveService.getPlaylistJob(activeJobId);
        if (disposed) return;
        setJob(fetched);
        setJobError(null);
        if (isActiveStatus(fetched.status)) {
          timer = setTimeout(poll, POLL_INTERVAL_MS);
        } else {
          void loadHistory();
        }
      } catch (error) {
        if (disposed) return;
        const message = errorMessage(error, 'Không tải được trạng thái tác vụ');
        if (handleApiError(message)) {
          setJobError(message);
          return; // stop polling until re-auth
        }
        if (message === 'Playlist job not found') {
          writeLastJobId(null);
          setJob(null);
          setActiveJobId(null);
          setJobError('Không tìm thấy tác vụ (có thể server đã khởi động lại).');
          return;
        }
        // Transient error: keep trying
        setJobError(message);
        timer = setTimeout(poll, POLL_INTERVAL_MS);
      }
    };

    void poll();

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeJobId, authed, pollNonce, handleApiError, loadHistory]);

  const openJob = (jobId: string) => {
    writeLastJobId(jobId);
    setJobError(null);
    if (jobId === activeJobId) {
      setPollNonce(n => n + 1);
    } else {
      setJob(null);
      setActiveJobId(jobId);
    }
    jobViewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const closeJob = () => {
    writeLastJobId(null);
    setActiveJobId(null);
    setJob(null);
    setJobError(null);
  };

  const handleCancel = async () => {
    if (!job) return;
    if (!window.confirm('Hủy tác vụ này? Video đang tải/upload sẽ bị dừng ngay và các video còn lại sẽ không được xử lý.')) return;
    setCancelling(true);
    try {
      const updated = await googleDriveService.cancelPlaylistJob(job.id);
      setJob(updated);
      setJobError(null);
      setPollNonce(n => n + 1);
    } catch (error) {
      const message = errorMessage(error, 'Không hủy được tác vụ');
      handleApiError(message);
      setJobError(message);
    } finally {
      setCancelling(false);
    }
  };

  // ---- Cookies ------------------------------------------------------------

  useEffect(() => {
    if (cookieMethod !== 'browser') return;
    let disposed = false;
    setProfilesLoading(true);
    axios
      .get<{ profiles?: { name: string; email: string }[] }>(
        `/api/youtube/yt-dlp/profiles?browser=${encodeURIComponent(cookiesBrowser)}`
      )
      .then(response => {
        if (disposed) return;
        const profiles = response.data.profiles ?? [];
        setBrowserProfiles(profiles);
        setBrowserProfile(prev =>
          profiles.some(p => p.name === prev) ? prev : profiles.length > 0 ? profiles[0].name : ''
        );
      })
      .catch(error => {
        if (disposed) return;
        console.error('Error loading browser profiles:', error);
        setBrowserProfiles([]);
        setBrowserProfile('');
      })
      .finally(() => {
        if (!disposed) setProfilesLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [cookieMethod, cookiesBrowser]);

  useEffect(() => {
    if (cookieMethod !== 'file') return;
    let disposed = false;
    axios
      .get<{ files?: string[] }>('/api/youtube/cookies')
      .then(response => {
        if (disposed) return;
        const files = response.data.files ?? [];
        setCookiesFiles(files);
        setCookiesFileName(prev => (files.includes(prev) ? prev : files[0] ?? ''));
      })
      .catch(error => {
        if (disposed) return;
        console.error('Error loading cookies files:', error);
        setCookiesFiles([]);
      });
    return () => {
      disposed = true;
    };
  }, [cookieMethod]);

  const cookieParams = useMemo((): Pick<
    PlaylistPreviewRequest,
    'cookiesFromBrowser' | 'browserProfile' | 'cookiesFileName'
  > => {
    if (cookieMethod === 'browser') {
      return { cookiesFromBrowser: cookiesBrowser, browserProfile: browserProfile || undefined };
    }
    if (cookieMethod === 'file' && cookiesFileName) {
      return { cookiesFileName };
    }
    return {};
  }, [cookieMethod, cookiesBrowser, browserProfile, cookiesFileName]);

  // ---- Preview ------------------------------------------------------------

  const handlePreview = async () => {
    const url = playlistUrl.trim();
    if (!url) return;
    setPreviewLoading(true);
    setPreviewError(null);
    setStartError(null);
    try {
      const result = await googleDriveService.previewPlaylist({ playlistUrl: url, ...cookieParams });
      setPreview(result);
      setSelectedIds(new Set(result.entries.filter(e => e.available).map(e => e.videoId)));
      setSubfolderName(result.title);
    } catch (error) {
      setPreview(null);
      setSelectedIds(new Set());
      setPreviewError(errorMessage(error, 'Không tải được playlist'));
    } finally {
      setPreviewLoading(false);
    }
  };

  const availableIds = useMemo(
    () => (preview ? preview.entries.filter(e => e.available).map(e => e.videoId) : []),
    [preview]
  );
  const selectedAvailableIds = useMemo(
    () => availableIds.filter(id => selectedIds.has(id)),
    [availableIds, selectedIds]
  );

  const toggleEntry = (videoId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(videoId)) {
        next.delete(videoId);
      } else {
        next.add(videoId);
      }
      return next;
    });
  };

  // ---- Start --------------------------------------------------------------

  const canStart =
    authed &&
    !authProblem &&
    !!preview &&
    folderUrl.trim().length > 0 &&
    selectedAvailableIds.length > 0 &&
    !starting;

  const handleStart = async () => {
    if (!canStart || !preview) return;
    setStarting(true);
    setStartError(null);
    const request: StartPlaylistJobRequest = {
      playlistUrl: preview.url || playlistUrl.trim(),
      folderUrl: folderUrl.trim(),
      createSubfolder,
      subfolderName: createSubfolder ? subfolderName.trim() || undefined : undefined,
      skipExisting,
      format,
      keepLocalCopy,
      ...cookieParams
    };
    if (selectedAvailableIds.length < availableIds.length) {
      request.videoIds = selectedAvailableIds;
    }
    try {
      const created = await googleDriveService.startPlaylistJob(request);
      writeLastJobId(created.id);
      setJob(created);
      setJobError(null);
      setActiveJobId(created.id);
      setPollNonce(n => n + 1);
      void loadHistory();
      setTimeout(() => jobViewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
    } catch (error) {
      const message = errorMessage(error, 'Không bắt đầu được tác vụ');
      handleApiError(message);
      setStartError(message);
    } finally {
      setStarting(false);
    }
  };

  // ---- Derived job values -------------------------------------------------

  // counts has no 'cancelled' bucket; take it from the items so finished jobs add up
  const cancelledCount = useMemo(
    () => (job ? job.items.filter(item => item.status === 'cancelled').length : 0),
    [job]
  );

  const doneCount = job ? job.counts.uploaded + job.counts.skipped + job.counts.failed + cancelledCount : 0;

  const jobProgress = useMemo(() => {
    if (!job || job.counts.total <= 0) return 0;
    return (doneCount / job.counts.total) * 100;
  }, [job, doneCount]);

  const showSignInButton = !authed || !!authProblem;

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold flex items-center">
          <FiYoutube className="mr-2 text-red-600" />
          Playlist → Google Drive
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          Tải toàn bộ một YouTube playlist và ghi trực tiếp vào thư mục Google Drive bạn chỉ định.
        </p>
      </div>

      {/* Google auth bar */}
      <div
        className={`rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
          showSignInButton ? 'bg-yellow-50 border-yellow-200' : 'bg-green-50 border-green-200'
        }`}
      >
        <div className="flex items-center text-sm">
          {showSignInButton ? (
            <>
              <FiAlertTriangle className="mr-2 text-yellow-600 flex-shrink-0" />
              <span className="text-yellow-800">
                {authProblem
                  ? `${authProblem} Vui lòng đăng nhập lại.`
                  : 'Bạn cần đăng nhập Google để ghi file vào Google Drive.'}
              </span>
            </>
          ) : (
            <>
              <FiCloud className="mr-2 text-green-600" />
              <span className="text-green-800 font-medium">Đã kết nối Google Drive</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          {showSignInButton && (
            <button
              onClick={handleSignIn}
              className="inline-flex items-center px-3 py-1.5 bg-blue-600 text-white text-sm rounded-md hover:bg-blue-700"
            >
              <FiLogIn className="mr-1" />
              Đăng nhập Google
            </button>
          )}
          {authed && (
            <button
              onClick={handleSignOut}
              className="inline-flex items-center px-3 py-1.5 bg-white border border-gray-300 text-gray-700 text-sm rounded-md hover:bg-gray-50"
            >
              <FiLogOut className="mr-1" />
              Đăng xuất
            </button>
          )}
        </div>
      </div>

      {/* Playlist form */}
      <div className="bg-white shadow rounded-lg p-6 space-y-4">
        <div>
          <label htmlFor="playlist-url" className="block text-sm font-medium text-gray-700 mb-1">
            Playlist URL
          </label>
          <div className="flex gap-2">
            <input
              id="playlist-url"
              type="text"
              value={playlistUrl}
              onChange={e => setPlaylistUrl(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !previewLoading) void handlePreview();
              }}
              placeholder="https://www.youtube.com/playlist?list=..."
              className="flex-1 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-sm"
            />
            <button
              onClick={() => void handlePreview()}
              disabled={previewLoading || !playlistUrl.trim()}
              className="inline-flex items-center px-4 py-2 bg-blue-600 text-white text-sm rounded-md hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {previewLoading ? <FiLoader className="mr-2 animate-spin" /> : <FiEye className="mr-2" />}
              {previewLoading ? 'Đang tải...' : 'Xem trước'}
            </button>
          </div>
          {previewLoading && (
            <p className="text-xs text-gray-500 mt-1">Đang đọc danh sách video, playlist lớn có thể mất vài phút...</p>
          )}
          {previewError && (
            <div className="mt-2 bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2 rounded">{previewError}</div>
          )}
        </div>

        {/* Format + keep local copy */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="playlist-format" className="block text-sm font-medium text-gray-700 mb-1">
              Định dạng
            </label>
            <select
              id="playlist-format"
              value={format}
              onChange={e => setFormat(e.target.value as PlaylistFormat)}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            >
              {FORMAT_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <label className="flex items-center text-sm text-gray-700">
              <input
                type="checkbox"
                checked={keepLocalCopy}
                onChange={e => setKeepLocalCopy(e.target.checked)}
                className="mr-2 h-4 w-4 text-blue-600 border-gray-300 rounded"
              />
              Giữ bản sao trên server (keep local copy)
            </label>
          </div>
        </div>

        {/* Advanced options */}
        <div className="border border-gray-200 rounded-md">
          <button
            type="button"
            onClick={() => setShowAdvanced(v => !v)}
            className="w-full flex items-center justify-between px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <span>Tùy chọn nâng cao (cookies)</span>
            {showAdvanced ? <FiChevronUp /> : <FiChevronDown />}
          </button>
          {showAdvanced && (
            <div className="px-4 pb-4 pt-2 space-y-3 border-t border-gray-200">
              <div className="flex flex-wrap gap-4 text-sm">
                {(
                  [
                    { value: 'none', label: 'Không dùng cookies' },
                    { value: 'browser', label: 'Cookies từ trình duyệt' },
                    { value: 'file', label: 'File cookies' }
                  ] as { value: CookieMethod; label: string }[]
                ).map(opt => (
                  <label key={opt.value} className="flex items-center">
                    <input
                      type="radio"
                      name="cookie-method"
                      value={opt.value}
                      checked={cookieMethod === opt.value}
                      onChange={() => setCookieMethod(opt.value)}
                      className="mr-2"
                    />
                    {opt.label}
                  </label>
                ))}
              </div>

              {cookieMethod === 'browser' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Trình duyệt</label>
                    <select
                      value={cookiesBrowser}
                      onChange={e => setCookiesBrowser(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                    >
                      {BROWSERS.map(b => (
                        <option key={b.value} value={b.value}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">
                      Profile {profilesLoading && <FiLoader className="inline ml-1 animate-spin" />}
                    </label>
                    <select
                      value={browserProfile}
                      onChange={e => setBrowserProfile(e.target.value)}
                      disabled={profilesLoading}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm disabled:bg-gray-100"
                    >
                      <option value="">Mặc định (Default)</option>
                      {browserProfiles.map(p => (
                        <option key={p.name} value={p.name}>
                          {p.name}
                          {p.email ? ` — ${p.email}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {cookieMethod === 'file' && (
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">File cookies</label>
                  {cookiesFiles.length === 0 ? (
                    <p className="text-sm text-gray-500">
                      Chưa có file cookies trên server. Hãy tải lên ở tab YouTube (yt-dlp).
                    </p>
                  ) : (
                    <select
                      value={cookiesFileName}
                      onChange={e => setCookiesFileName(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                    >
                      {cookiesFiles.map(f => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Preview result */}
      {preview && (
        <div className="bg-white shadow rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-gray-900">{preview.title}</h3>
              <p className="text-sm text-gray-500">
                {preview.uploader ? `${preview.uploader} · ` : ''}
                {preview.entryCount} video · {availableIds.length} khả dụng · đã chọn {selectedAvailableIds.length}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setSelectedIds(new Set(availableIds))}
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Chọn tất cả
              </button>
              <button
                onClick={() => setSelectedIds(new Set())}
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Bỏ chọn
              </button>
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto border border-gray-200 rounded-md">
            <table className="min-w-full divide-y divide-gray-200 text-sm">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className="px-3 py-2 w-10"></th>
                  <th className="px-3 py-2 text-left font-medium text-gray-500 w-12">#</th>
                  <th className="px-3 py-2 text-left font-medium text-gray-500">Tiêu đề</th>
                  <th className="px-3 py-2 text-right font-medium text-gray-500 w-24">Thời lượng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {preview.entries.map(entry => (
                  <tr
                    key={`${entry.index}-${entry.videoId}`}
                    className={entry.available ? 'hover:bg-gray-50 cursor-pointer' : 'bg-gray-50 text-gray-400'}
                    onClick={() => entry.available && toggleEntry(entry.videoId)}
                  >
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        disabled={!entry.available}
                        checked={entry.available && selectedIds.has(entry.videoId)}
                        onChange={() => toggleEntry(entry.videoId)}
                        onClick={e => e.stopPropagation()}
                        className="h-4 w-4 text-blue-600 border-gray-300 rounded disabled:opacity-40"
                      />
                    </td>
                    <td className="px-3 py-2">{entry.index}</td>
                    <td className="px-3 py-2">
                      <span className={entry.available ? 'text-gray-900' : 'line-through'}>{entry.title}</span>
                      {!entry.available && (
                        <span className="ml-2 inline-block px-1.5 py-0.5 rounded text-xs bg-gray-200 text-gray-600">
                          Không khả dụng
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatDuration(entry.duration)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Destination */}
          <div className="border-t border-gray-200 pt-4 space-y-3">
            <h4 className="font-medium text-gray-800 flex items-center">
              <FiFolder className="mr-2 text-blue-600" />
              Thư mục đích trên Google Drive
            </h4>
            <input
              type="text"
              value={folderUrl}
              onChange={e => setFolderUrl(e.target.value)}
              placeholder="https://drive.google.com/drive/folders/..."
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            />
            <div className="flex flex-col md:flex-row md:items-center gap-2">
              <label className="flex items-center text-sm text-gray-700 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={createSubfolder}
                  onChange={e => setCreateSubfolder(e.target.checked)}
                  className="mr-2 h-4 w-4 text-blue-600 border-gray-300 rounded"
                />
                Tạo thư mục con theo tên playlist
              </label>
              {createSubfolder && (
                <input
                  type="text"
                  value={subfolderName}
                  onChange={e => setSubfolderName(e.target.value)}
                  placeholder={preview.title}
                  className="flex-1 px-3 py-1.5 border border-gray-300 rounded-md text-sm"
                />
              )}
            </div>
            <label className="flex items-center text-sm text-gray-700">
              <input
                type="checkbox"
                checked={skipExisting}
                onChange={e => setSkipExisting(e.target.checked)}
                className="mr-2 h-4 w-4 text-blue-600 border-gray-300 rounded"
              />
              Bỏ qua video đã có trên Drive
            </label>
          </div>

          {startError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2 rounded">{startError}</div>
          )}

          <div className="flex items-center justify-end gap-3">
            {!authed && <span className="text-xs text-gray-500">Đăng nhập Google để bắt đầu</span>}
            <button
              onClick={() => void handleStart()}
              disabled={!canStart}
              className="inline-flex items-center px-4 py-2 bg-green-600 text-white text-sm font-medium rounded-md hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {starting ? <FiLoader className="mr-2 animate-spin" /> : <FiPlay className="mr-2" />}
              Bắt đầu tải {selectedAvailableIds.length > 0 ? `(${selectedAvailableIds.length})` : ''}
            </button>
          </div>
        </div>
      )}

      {/* Job view */}
      <div ref={jobViewRef}>
        {activeJobId && authed && (
          <div className="bg-white shadow rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-semibold text-gray-900 truncate">
                    {job ? job.playlistTitle : 'Đang tải tác vụ...'}
                  </h3>
                  {job && <JobStatusBadge status={job.status} />}
                  {job?.cancelRequested && isActiveStatus(job.status) && (
                    <span className="text-xs text-orange-600">Đang hủy...</span>
                  )}
                </div>
                {job && (
                  <div className="text-sm text-gray-500 mt-1 space-x-2">
                    <span>{FORMAT_OPTIONS.find(f => f.value === job.format)?.label ?? job.format}</span>
                    <span>·</span>
                    <span>Tạo lúc {formatDateTime(job.createdAt)}</span>
                    {job.finishedAt && (
                      <>
                        <span>·</span>
                        <span>Kết thúc {formatDateTime(job.finishedAt)}</span>
                      </>
                    )}
                  </div>
                )}
                {job && (
                  <div className="text-sm mt-1">
                    {job.destinationFolderLink ? (
                      <a
                        href={job.destinationFolderLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center text-blue-600 hover:underline"
                      >
                        <FiFolder className="mr-1" />
                        {job.destinationFolderName || 'Mở thư mục Drive'}
                        <FiExternalLink className="ml-1" />
                      </a>
                    ) : (
                      <span className="inline-flex items-center text-gray-500">
                        <FiFolder className="mr-1" />
                        {job.destinationFolderName || job.destinationFolderId}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {job && isActiveStatus(job.status) && (
                  <button
                    onClick={() => void handleCancel()}
                    disabled={cancelling || job.cancelRequested}
                    className="inline-flex items-center px-3 py-1.5 bg-red-600 text-white text-sm rounded-md hover:bg-red-700 disabled:opacity-50"
                  >
                    {cancelling ? <FiLoader className="mr-1 animate-spin" /> : <FiX className="mr-1" />}
                    Hủy
                  </button>
                )}
                <button
                  onClick={() => setPollNonce(n => n + 1)}
                  title="Làm mới"
                  className="p-2 text-gray-500 hover:text-gray-700 border border-gray-300 rounded-md"
                >
                  <FiRefreshCw />
                </button>
                <button
                  onClick={closeJob}
                  title="Đóng"
                  className="p-2 text-gray-500 hover:text-gray-700 border border-gray-300 rounded-md"
                >
                  <FiX />
                </button>
              </div>
            </div>

            {job?.error && (
              <div className="bg-red-50 border border-red-300 text-red-800 px-4 py-3 rounded flex items-start">
                <FiAlertTriangle className="mr-2 mt-0.5 flex-shrink-0" />
                <span className="font-medium">{job.error}</span>
              </div>
            )}
            {jobError && (
              <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 text-sm px-3 py-2 rounded">
                {jobError}
              </div>
            )}

            {job && (
              <>
                <div>
                  <div className="flex justify-between text-sm text-gray-600 mb-1">
                    <span>Tiến độ</span>
                    <span>
                      {doneCount}/{job.counts.total} (
                      {Math.round(jobProgress)}%)
                    </span>
                  </div>
                  <ProgressBar percent={jobProgress} colorClass="bg-green-600" />
                </div>

                <div className={`grid grid-cols-2 gap-3 ${cancelledCount > 0 ? 'md:grid-cols-5' : 'md:grid-cols-4'}`}>
                  <CountTile label="Đã tải lên" value={job.counts.uploaded} className="bg-green-50 text-green-700" />
                  <CountTile label="Bỏ qua" value={job.counts.skipped} className="bg-yellow-50 text-yellow-700" />
                  <CountTile label="Lỗi" value={job.counts.failed} className="bg-red-50 text-red-700" />
                  <CountTile label="Còn lại" value={job.counts.pending} className="bg-gray-50 text-gray-700" />
                  {cancelledCount > 0 && (
                    <CountTile label="Đã hủy" value={cancelledCount} className="bg-gray-100 text-gray-600" />
                  )}
                </div>

                <div className="max-h-[32rem] overflow-y-auto border border-gray-200 rounded-md">
                  <table className="min-w-full divide-y divide-gray-200 text-sm">
                    <thead className="bg-gray-50 sticky top-0">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium text-gray-500 w-12">#</th>
                        <th className="px-3 py-2 text-left font-medium text-gray-500">Tiêu đề</th>
                        <th className="px-3 py-2 text-left font-medium text-gray-500 w-32">Trạng thái</th>
                        <th className="px-3 py-2 text-left font-medium text-gray-500 w-48">Tiến trình</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {job.items.map(item => (
                        <tr
                          key={`${item.index}-${item.videoId}`}
                          className={job.currentIndex === item.index && isActiveStatus(job.status) ? 'bg-blue-50' : ''}
                        >
                          <td className="px-3 py-2 align-top">{item.index}</td>
                          <td className="px-3 py-2 align-top">
                            <div className="text-gray-900 break-words">{item.title}</div>
                            {item.webViewLink && (
                              <a
                                href={item.webViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center text-xs text-blue-600 hover:underline mt-0.5"
                              >
                                {item.driveFileName || 'Mở trên Drive'}
                                <FiExternalLink className="ml-1" />
                              </a>
                            )}
                            {item.error && <div className="text-xs text-red-600 mt-0.5 break-words">{item.error}</div>}
                            {item.skipReason && (
                              <div className="text-xs text-yellow-700 mt-0.5 break-words">{item.skipReason}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 align-top">
                            <ItemStatusBadge status={item.status} />
                          </td>
                          <td className="px-3 py-2 align-top">
                            <ItemProgress item={item} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* History */}
      {authed && (
        <div className="bg-white shadow rounded-lg p-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold flex items-center">
              <FiList className="mr-2" />
              Lịch sử
            </h3>
            <button
              onClick={() => void loadHistory()}
              disabled={historyLoading}
              className="inline-flex items-center px-2 py-1 text-sm text-gray-600 border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50"
            >
              <FiRefreshCw className={`mr-1 ${historyLoading ? 'animate-spin' : ''}`} />
              Làm mới
            </button>
          </div>
          {historyError && <p className="text-sm text-red-600 mb-2">{historyError}</p>}
          {history.length === 0 ? (
            <p className="text-sm text-gray-500">{historyLoading ? 'Đang tải...' : 'Chưa có tác vụ nào.'}</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {history.map(h => (
                <li key={h.id}>
                  <button
                    onClick={() => openJob(h.id)}
                    className={`w-full text-left px-3 py-2 rounded-md hover:bg-gray-50 flex flex-wrap items-center justify-between gap-2 ${
                      h.id === activeJobId ? 'bg-blue-50' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-gray-900 truncate">{h.playlistTitle}</div>
                      <div className="text-xs text-gray-500 flex items-center">
                        <FiClock className="mr-1" />
                        {formatDateTime(h.createdAt)}
                        {h.destinationFolderName ? ` · ${h.destinationFolderName}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="flex items-center text-green-700">
                        <FiCheckCircle className="mr-1" />
                        {h.counts.uploaded}
                      </span>
                      <span className="text-yellow-700">bỏ qua {h.counts.skipped}</span>
                      <span className="text-red-700">lỗi {h.counts.failed}</span>
                      <span className="text-gray-500">/ {h.counts.total}</span>
                      <JobStatusBadge status={h.status} />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export default PlaylistDriveDownloader;

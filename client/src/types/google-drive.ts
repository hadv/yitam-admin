export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime: string;
  modifiedTime: string;
  webViewLink?: string;
  webContentLink?: string;
  parents?: string[];
}

export interface DriveFolder {
  id: string;
  name: string;
  createdTime: string;
  modifiedTime: string;
  webViewLink?: string;
  parents?: string[];
}

export interface SyncResult {
  success: boolean;
  folderId?: string;
  folderName?: string;
  uploadedFiles: string[];
  skippedFiles: string[];
  errors: string[];
  summary: {
    totalFiles: number;
    uploaded: number;
    skipped: number;
    failed: number;
  };
}

export interface SyncRequest {
  directoryType: 'uploads' | 'downloads';
  folderName: string;
  overwriteExisting?: boolean;
}

export interface CreateFolderRequest {
  folderName: string;
  parentFolderId?: string;
}

export interface UploadFileRequest {
  fileName: string;
  directoryType: 'uploads' | 'downloads';
  folderId?: string;
}

export interface CheckFileRequest {
  fileName: string;
  folderId?: string;
}

export interface GoogleDriveApiResponse<T> {
  message: string;
  result?: T;
  folder?: DriveFolder;
  file?: DriveFile;
  exists?: boolean;
  error?: string;
}

export interface RenameResult {
  success: boolean;
  renamedFiles: { original: string; new: string }[];
  skippedFiles: string[];
  errors: string[];
}

export interface RenameRequest {
  folderUrl: string;
}

// ===================== Playlist → Google Drive =====================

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

export interface PlaylistPreviewRequest {
  playlistUrl: string;
  cookiesFromBrowser?: string;
  browserProfile?: string;
  cookiesFileName?: string;
}

export interface StartPlaylistJobRequest {
  playlistUrl: string;
  folderUrl: string; // Drive folder URL or raw folder ID
  createSubfolder?: boolean; // default true
  subfolderName?: string; // default: playlist title
  skipExisting?: boolean; // default true
  format?: PlaylistFormat; // default 'video-best'
  videoIds?: string[]; // optional subset; default all available entries
  cookiesFromBrowser?: string; // 'chrome' | 'firefox' | 'safari' | 'edge' | 'brave'
  browserProfile?: string;
  cookiesFileName?: string; // basename of a file in COOKIES_DIR
  keepLocalCopy?: boolean; // default false
}

export type PlaylistJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'completed_with_errors'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export type PlaylistItemStatus =
  | 'pending'
  | 'downloading'
  | 'uploading'
  | 'uploaded'
  | 'skipped'
  | 'failed'
  | 'cancelled';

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

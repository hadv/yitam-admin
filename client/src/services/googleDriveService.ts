import axios from 'axios';
import {
  DriveFile,
  DriveFolder,
  SyncResult,
  SyncRequest,
  CreateFolderRequest,
  UploadFileRequest,
  CheckFileRequest,
  RenameResult,
  RenameRequest,
  PlaylistPreview,
  PlaylistPreviewRequest,
  StartPlaylistJobRequest,
  PlaylistJob,
  PlaylistJobSummary
} from '@/types/google-drive';

/** Window event dispatched when a Google access token is captured/changed. */
export const GOOGLE_DRIVE_AUTH_EVENT = 'google-drive-auth-changed';
/** sessionStorage key: App tab to reopen after returning from the OAuth redirect. */
export const GOOGLE_DRIVE_POST_AUTH_TAB_KEY = 'googleDrivePostAuthTab';

class GoogleDriveService {
  private getAuthHeaders() {
    const token = localStorage.getItem('googleAccessToken');
    if (!token) {
      throw new Error('No Google access token found. Please authenticate first.');
    }

    return {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    };
  }

  /**
   * Sync files from server directory to Google Drive folder
   */
  async syncFiles(request: SyncRequest): Promise<SyncResult> {
    try {
      const response = await axios.post('/api/google-drive/sync', request, {
        headers: this.getAuthHeaders(),
        timeout: 3600000 // 1 hour for large file sync
      });

      return response.data.result;
    } catch (error) {
      console.error('Error syncing files to Google Drive:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new Error('Authentication failed. Please re-authenticate with Google.');
        }
        throw new Error(error.response?.data?.message || 'Failed to sync files to Google Drive');
      }
      throw new Error('Failed to sync files to Google Drive');
    }
  }

  /**
   * Create or find a folder in Google Drive
   */
  async createFolder(request: CreateFolderRequest): Promise<DriveFolder> {
    try {
      const response = await axios.post('/api/google-drive/folder', request, {
        headers: this.getAuthHeaders()
      });

      return response.data.folder;
    } catch (error) {
      console.error('Error creating folder in Google Drive:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new Error('Authentication failed. Please re-authenticate with Google.');
        }
        throw new Error(error.response?.data?.message || 'Failed to create folder in Google Drive');
      }
      throw new Error('Failed to create folder in Google Drive');
    }
  }

  /**
   * Upload a single file to Google Drive
   */
  async uploadFile(request: UploadFileRequest): Promise<DriveFile> {
    try {
      const response = await axios.post('/api/google-drive/upload', request, {
        headers: this.getAuthHeaders()
      });

      return response.data.file;
    } catch (error) {
      console.error('Error uploading file to Google Drive:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new Error('Authentication failed. Please re-authenticate with Google.');
        }
        if (error.response?.status === 404) {
          throw new Error('File not found on server');
        }
        throw new Error(error.response?.data?.message || 'Failed to upload file to Google Drive');
      }
      throw new Error('Failed to upload file to Google Drive');
    }
  }

  /**
   * Check if a file exists in Google Drive
   */
  async checkFileExists(request: CheckFileRequest): Promise<{ exists: boolean; file?: DriveFile }> {
    try {
      const params = new URLSearchParams();
      params.append('fileName', request.fileName);
      if (request.folderId) {
        params.append('folderId', request.folderId);
      }

      const response = await axios.get(`/api/google-drive/check?${params.toString()}`, {
        headers: this.getAuthHeaders()
      });

      return {
        exists: response.data.exists,
        file: response.data.file
      };
    } catch (error) {
      console.error('Error checking file in Google Drive:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new Error('Authentication failed. Please re-authenticate with Google.');
        }
        throw new Error(error.response?.data?.message || 'Failed to check file in Google Drive');
      }
      throw new Error('Failed to check file in Google Drive');
    }
  }

  /**
   * Check if user is authenticated with Google
   */
  isAuthenticated(): boolean {
    const localToken = localStorage.getItem('googleAccessToken');
    const sessionToken = sessionStorage.getItem('googleAccessToken');
    const token = localToken || sessionToken;
    console.log('Checking auth status:', {
      localToken: localToken ? 'exists' : 'null',
      sessionToken: sessionToken ? 'exists' : 'null',
      authenticated: !!token
    });
    return !!token;
  }

  /**
   * Get stored access token
   */
  getAccessToken(): string | null {
    return localStorage.getItem('googleAccessToken') || sessionStorage.getItem('googleAccessToken');
  }

  /**
   * Store access token
   */
  setAccessToken(token: string): void {
    localStorage.setItem('googleAccessToken', token);
    sessionStorage.setItem('googleAccessToken', token);
    console.log('Token stored in both localStorage and sessionStorage');
  }

  /**
   * Remove stored access token
   */
  clearAccessToken(): void {
    localStorage.removeItem('googleAccessToken');
    sessionStorage.removeItem('googleAccessToken');
    console.log('Token cleared from both storages');
  }

  /**
   * Redirect to Google OAuth for authentication
   */
  authenticate(): void {
    console.log('Authenticating with Google...');
    console.log('Redirecting to:', '/api/auth/google');
    // Redirect directly to the auth endpoint which will redirect to Google
    window.location.href = '/api/auth/google';
  }

  /**
   * Sign out from Google Drive
   */
  signOut(): void {
    // Clear stored token
    this.clearAccessToken();
    console.log('Signed out from Google Drive');
  }

  /**
   * Rename files in Google Drive folder based on YouTube IDs
   */
  async renameYoutubeFiles(request: RenameRequest): Promise<RenameResult> {
    try {
      const response = await axios.post('/api/google-drive/rename-youtube-files', request, {
        headers: this.getAuthHeaders(),
        timeout: 3600000 // 1 hour for large folder processing
      });

      return response.data.result;
    } catch (error) {
      console.error('Error renaming files in Google Drive:', error);
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          throw new Error('Authentication failed. Please re-authenticate with Google.');
        }
        throw new Error(error.response?.data?.message || 'Failed to rename files');
      }
      throw new Error('Failed to rename files');
    }
  }

  /**
   * Normalise an API error into an Error with a user-facing message.
   */
  private toApiError(error: unknown, fallback: string): Error {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 401) {
        return new Error('Authentication failed. Please re-authenticate with Google.');
      }
      const data = error.response?.data as { message?: string; error?: string } | undefined;
      if (data?.message) {
        return new Error(data.error && data.error !== data.message ? `${data.message}: ${data.error}` : data.message);
      }
      const custom = (error as { customMessage?: string }).customMessage;
      return new Error(custom || fallback);
    }
    if (error instanceof Error && error.message) {
      return error;
    }
    return new Error(fallback);
  }

  /**
   * Preview a YouTube playlist. Google auth is only required by the server when
   * cookie options are sent, so the token is attached when available.
   */
  async previewPlaylist(request: PlaylistPreviewRequest): Promise<PlaylistPreview> {
    try {
      const token = localStorage.getItem('googleAccessToken');
      const response = await axios.post<{ playlist: PlaylistPreview }>(
        '/api/google-drive/playlist/preview',
        request,
        {
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          timeout: 360000 // 6 minutes for large playlists
        }
      );
      return response.data.playlist;
    } catch (error) {
      console.error('Error previewing playlist:', error);
      throw this.toApiError(error, 'Failed to load playlist');
    }
  }

  /**
   * Start a background job that downloads a playlist into a Drive folder
   */
  async startPlaylistJob(request: StartPlaylistJobRequest): Promise<PlaylistJob> {
    try {
      const response = await axios.post<{ job: PlaylistJob }>('/api/google-drive/playlist/jobs', request, {
        headers: this.getAuthHeaders(),
        timeout: 120000
      });
      return response.data.job;
    } catch (error) {
      console.error('Error starting playlist job:', error);
      throw this.toApiError(error, 'Failed to start playlist job');
    }
  }

  /**
   * List playlist jobs owned by the current user (newest first)
   */
  async listPlaylistJobs(): Promise<PlaylistJobSummary[]> {
    try {
      const response = await axios.get<{ jobs: PlaylistJobSummary[] }>('/api/google-drive/playlist/jobs', {
        headers: this.getAuthHeaders(),
        timeout: 30000
      });
      return response.data.jobs;
    } catch (error) {
      console.error('Error listing playlist jobs:', error);
      throw this.toApiError(error, 'Failed to list playlist jobs');
    }
  }

  /**
   * Get a single playlist job with its items
   */
  async getPlaylistJob(jobId: string): Promise<PlaylistJob> {
    try {
      const response = await axios.get<{ job: PlaylistJob }>(
        `/api/google-drive/playlist/jobs/${encodeURIComponent(jobId)}`,
        { headers: this.getAuthHeaders(), timeout: 30000 }
      );
      return response.data.job;
    } catch (error) {
      console.error('Error getting playlist job:', error);
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        throw new Error('Playlist job not found');
      }
      throw this.toApiError(error, 'Failed to get playlist job');
    }
  }

  /**
   * Request cancellation of a playlist job
   */
  async cancelPlaylistJob(jobId: string): Promise<PlaylistJob> {
    try {
      const response = await axios.post<{ job: PlaylistJob }>(
        `/api/google-drive/playlist/jobs/${encodeURIComponent(jobId)}/cancel`,
        {},
        { headers: this.getAuthHeaders(), timeout: 30000 }
      );
      return response.data.job;
    } catch (error) {
      console.error('Error cancelling playlist job:', error);
      throw this.toApiError(error, 'Failed to cancel playlist job');
    }
  }
}

// Export singleton instance
export const googleDriveService = new GoogleDriveService();
export default googleDriveService;

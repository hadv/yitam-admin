import express from 'express';
import {
  syncFiles,
  createFolder,
  uploadSingleFile,
  checkFileInDrive,
  renameYoutubeFiles,
  previewPlaylist,
  startPlaylistJobHandler,
  listPlaylistJobs,
  getPlaylistJob,
  cancelPlaylistJob
} from '../controllers/google-drive';

const router = express.Router();

/**
 * @route POST /api/google-drive/sync
 * @desc Sync files from server directory to Google Drive folder
 * @body directoryType - Directory to sync ('uploads' or 'downloads')
 * @body folderName - Name of the Google Drive folder to sync to
 * @body overwriteExisting - Whether to overwrite existing files (optional, default: false)
 * @header Authorization - Bearer token for Google authentication
 */
router.post('/sync', syncFiles);

/**
 * @route POST /api/google-drive/folder
 * @desc Create or find a folder in Google Drive
 * @body folderName - Name of the folder to create/find
 * @body parentFolderId - ID of parent folder (optional)
 * @header Authorization - Bearer token for Google authentication
 */
router.post('/folder', createFolder);

/**
 * @route POST /api/google-drive/upload
 * @desc Upload a single file to Google Drive
 * @body fileName - Name of the file to upload
 * @body directoryType - Directory where file is located ('uploads' or 'downloads')
 * @body folderId - ID of Google Drive folder to upload to (optional)
 * @header Authorization - Bearer token for Google authentication
 */
router.post('/upload', uploadSingleFile);

/**
 * @route GET /api/google-drive/check
 * @desc Check if a file exists in Google Drive
 * @query fileName - Name of the file to check
 * @query folderId - ID of Google Drive folder to check in (optional)
 * @header Authorization - Bearer token for Google authentication
 */
router.get('/check', checkFileInDrive);

/**
 * @route POST /api/google-drive/rename-youtube-files
 * @desc Rename files in Google Drive folder based on YouTube IDs
 * @body folderUrl - URL or ID of the Google Drive folder
 * @header Authorization - Bearer token for Google authentication
 */
router.post('/rename-youtube-files', renameYoutubeFiles);

/**
 * @route POST /api/google-drive/playlist/preview
 * @desc List the videos of a YouTube playlist (no download; auth required only when cookie options are sent)
 * @body playlistUrl - YouTube playlist URL or playlist ID
 * @body cookiesFromBrowser - Browser to read YouTube cookies from (optional)
 * @body browserProfile - Browser profile name (optional)
 * @body cookiesFileName - Cookies .txt file in server/cookies (optional)
 */
router.post('/playlist/preview', previewPlaylist);

/**
 * @route POST /api/google-drive/playlist/jobs
 * @desc Start a background job that downloads a playlist and uploads every video to a Drive folder
 * @body playlistUrl - YouTube playlist URL or playlist ID
 * @body folderUrl - Google Drive folder URL or ID
 * @body createSubfolder, subfolderName, skipExisting, format, videoIds, cookiesFromBrowser,
 *       browserProfile, cookiesFileName, keepLocalCopy - optional (see GOOGLE_DRIVE_SYNC.md)
 * @header Authorization - Bearer token for Google authentication
 */
router.post('/playlist/jobs', startPlaylistJobHandler);

/**
 * @route GET /api/google-drive/playlist/jobs
 * @desc List the caller's playlist jobs (newest first, without per-video items)
 * @header Authorization - Bearer token for Google authentication
 */
router.get('/playlist/jobs', listPlaylistJobs);

/**
 * @route GET /api/google-drive/playlist/jobs/:jobId
 * @desc Get a playlist job with per-video progress
 * @param jobId - Job ID
 * @header Authorization - Bearer token for Google authentication
 */
router.get('/playlist/jobs/:jobId', getPlaylistJob);

/**
 * @route POST /api/google-drive/playlist/jobs/:jobId/cancel
 * @desc Cancel a queued job, or stop a running job (the video in progress is aborted)
 * @param jobId - Job ID
 * @header Authorization - Bearer token for Google authentication
 */
router.post('/playlist/jobs/:jobId/cancel', cancelPlaylistJob);

export default router;

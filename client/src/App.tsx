import { useEffect, useState } from 'react'
import DocumentUpload from '@components/DocumentUpload'
import YoutubeUpload from '@components/YoutubeUpload'
import YoutubeDelete from '@components/YoutubeDelete'
import YoutubeVideoManager from '@components/YoutubeVideoManager'
import FileBrowser from '@components/FileBrowser'
import VideoStreamingDemo from '@components/VideoStreamingDemo'
import AuthCallback from '@components/AuthCallback'
import TranscriptCorrection from '@components/TranscriptCorrection'
import PlaylistDriveDownloader from '@components/PlaylistDriveDownloader'
import googleDriveService, {
  GOOGLE_DRIVE_AUTH_EVENT,
  GOOGLE_DRIVE_POST_AUTH_TAB_KEY
} from '@/services/googleDriveService'

type AppTab =
  | 'document'
  | 'youtube'
  | 'youtube-manage'
  | 'files'
  | 'video-streaming'
  | 'transcript-correction'
  | 'playlist-drive'

function App() {
  const [uploadSuccess, setUploadSuccess] = useState<boolean>(false)
  const [deleteSuccess, setDeleteSuccess] = useState<boolean>(false)
  const [activeTab, setActiveTab] = useState<AppTab>('document')
  const [googleAuthError, setGoogleAuthError] = useState<string | null>(null)

  // Capture Google OAuth callback params (?access_token=..&user_id=.. or ?auth_error=..)
  // on any tab. FileBrowser keeps its own handler; whichever runs first cleans the URL.
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search)
    const accessToken = urlParams.get('access_token')
    const userId = urlParams.get('user_id')
    const authError = urlParams.get('auth_error')
    if (!accessToken && !authError) return

    const cleanUrl = () => window.history.replaceState({}, document.title, window.location.pathname)

    let postAuthTab: string | null = null
    try {
      postAuthTab = sessionStorage.getItem(GOOGLE_DRIVE_POST_AUTH_TAB_KEY)
      sessionStorage.removeItem(GOOGLE_DRIVE_POST_AUTH_TAB_KEY)
    } catch {
      // storage unavailable
    }

    if (authError) {
      console.error('Google authentication error:', authError)
      setGoogleAuthError(authError)
      cleanUrl()
    } else if (accessToken && userId) {
      googleDriveService.setAccessToken(accessToken)
      cleanUrl()
      window.dispatchEvent(new Event(GOOGLE_DRIVE_AUTH_EVENT))
    }

    if (postAuthTab === 'playlist-drive') {
      setActiveTab('playlist-drive')
    }
  }, [])

  // Check if this is the auth callback route
  const isAuthCallback = window.location.pathname === '/auth/callback'

  // If it's auth callback, render the callback component
  if (isAuthCallback) {
    return <AuthCallback />
  }

  const handleUploadSuccess = () => {
    setUploadSuccess(true)
    // Reset after a short delay
    setTimeout(() => setUploadSuccess(false), 3000)
  }

  const handleDeleteSuccess = () => {
    setDeleteSuccess(true)
    // Reset after a short delay
    setTimeout(() => setDeleteSuccess(false), 3000)
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white shadow">
        <div className="max-w-7xl mx-auto py-6 px-4 sm:px-6 lg:px-8">
          <h1 className="text-3xl font-bold text-gray-900">Document Vector Storage</h1>
        </div>
      </header>
      <main>
        <div className="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8">
          <div className="px-4 py-6 sm:px-0">
            {uploadSuccess && (
              <div className="mb-4 bg-green-100 border border-green-400 text-green-700 px-4 py-3 rounded">
                Content processed and embedded successfully!
              </div>
            )}
            
            {deleteSuccess && (
              <div className="mb-4 bg-green-100 border border-green-400 text-green-700 px-4 py-3 rounded">
                YouTube video chunks deleted successfully!
              </div>
            )}
            
            {googleAuthError && (
              <div className="mb-4 bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded flex justify-between items-start">
                <span>Đăng nhập Google thất bại: {googleAuthError}</span>
                <button onClick={() => setGoogleAuthError(null)} className="ml-4 font-bold" aria-label="Dismiss">
                  ×
                </button>
              </div>
            )}

            {/* Tab navigation */}
            <div className="border-b border-gray-200 mb-6">
              <nav className="-mb-px flex space-x-8">
                <button
                  onClick={() => setActiveTab('document')}
                  className={`pb-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'document'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Document Upload
                </button>
                <button
                  onClick={() => setActiveTab('youtube')}
                  className={`pb-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'youtube'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  YouTube Transcript
                </button>
                <button
                  onClick={() => setActiveTab('youtube-manage')}
                  className={`pb-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'youtube-manage'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Manage YouTube Videos
                </button>
                <button
                  onClick={() => setActiveTab('files')}
                  className={`pb-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'files'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Server Files
                </button>
                <button
                  onClick={() => setActiveTab('video-streaming')}
                  className={`pb-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'video-streaming'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Video Streaming
                </button>
                <button
                  onClick={() => setActiveTab('transcript-correction')}
                  className={`pb-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'transcript-correction'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Transcript Correction
                </button>
                <button
                  onClick={() => setActiveTab('playlist-drive')}
                  className={`pb-4 px-1 border-b-2 font-medium text-sm ${
                    activeTab === 'playlist-drive'
                      ? 'border-blue-500 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  Playlist → Google Drive
                </button>
              </nav>
            </div>
            
            {/* Tab content */}
            {activeTab === 'document' ? (
              <div>
                <h2 className="text-xl font-semibold mb-4">Upload Document</h2>
                <DocumentUpload onUploadSuccess={handleUploadSuccess} />
              </div>
            ) : activeTab === 'youtube' ? (
              <div>
                <h2 className="text-xl font-semibold mb-4">YouTube Transcript Management</h2>
                <div className="mb-8">
                  <h3 className="text-lg font-semibold mb-4">Process YouTube Transcript</h3>
                  <YoutubeUpload onUploadSuccess={handleUploadSuccess} />
                </div>
                <div className="mt-10">
                  <h3 className="text-lg font-semibold mb-4">Delete YouTube Transcript</h3>
                  <YoutubeDelete onDeleteSuccess={handleDeleteSuccess} />
                </div>
              </div>
            ) : activeTab === 'youtube-manage' ? (
              <div>
                <h2 className="text-xl font-semibold mb-4">Manage YouTube Videos</h2>
                <YoutubeVideoManager />
              </div>
            ) : activeTab === 'video-streaming' ? (
              <div>
                <h2 className="text-xl font-semibold mb-4">Video Streaming</h2>
                <VideoStreamingDemo />
              </div>
            ) : activeTab === 'transcript-correction' ? (
              <div>
                <TranscriptCorrection />
              </div>
            ) : activeTab === 'playlist-drive' ? (
              <div>
                <PlaylistDriveDownloader />
              </div>
            ) : (
              <div>
                <FileBrowser />
              </div>
            )}
          </div>
        </div>
      </main>
      <footer className="bg-white shadow mt-auto">
        <div className="max-w-7xl mx-auto py-4 px-4 sm:px-6 lg:px-8">
          <p className="text-center text-sm text-gray-500">
            Document Vector Storage - Powered by Qdrant
          </p>
        </div>
      </footer>
    </div>
  )
}

export default App 
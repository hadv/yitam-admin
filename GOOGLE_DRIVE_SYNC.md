# Google Drive Sync Feature

## Tổng quan

Tính năng Google Drive Sync cho phép đồng bộ hóa các file từ server (thư mục uploads hoặc downloads) lên Google Drive một cách tự động.

## Cài đặt và Cấu hình

### 1. Cấu hình Google OAuth

Đảm bảo các biến môi trường sau đã được thiết lập trong file `.env`:

```env
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
GOOGLE_REDIRECT_URI=http://localhost:3001/api/auth/google/callback
```

### 2. Google Cloud Console Setup

**Nếu đã có YouTube API setup (như project hiện tại):**
1. Truy cập [Google Cloud Console](https://console.cloud.google.com/)
2. Chọn project hiện tại (cùng project với YouTube API)
3. Vào **APIs & Services** → **Library**
4. Tìm "Google Drive API" và click **Enable**

**Nếu setup từ đầu:**
1. Truy cập [Google Cloud Console](https://console.cloud.google.com/)
2. Tạo hoặc chọn một project
3. Bật Google Drive API và YouTube Data API v3
4. Tạo OAuth 2.0 credentials
5. Thêm redirect URI: `http://localhost:3001/api/auth/google/callback`

### 3. Scopes được sử dụng

- `https://www.googleapis.com/auth/youtube.force-ssl`
- `https://www.googleapis.com/auth/youtube.readonly`
- `https://www.googleapis.com/auth/drive.file`
- `https://www.googleapis.com/auth/drive.metadata.readonly`

## Cách sử dụng

### 1. Xác thực với Google

- Truy cập trang Server Files
- Click button "Sync to Google Drive"
- Nếu chưa xác thực, bạn sẽ được chuyển hướng đến Google OAuth
- Đăng nhập và cấp quyền cho ứng dụng

### 2. Đồng bộ file

1. Click button "Sync to Google Drive"
2. Chọn thư mục muốn đồng bộ (Uploads hoặc Downloads)
3. Nhập tên folder trên Google Drive
4. Chọn có ghi đè file đã tồn tại hay không
5. Click "Start Sync"

### 3. Xem kết quả

Sau khi đồng bộ hoàn tất, bạn sẽ thấy:
- Số file đã upload thành công
- Số file bị bỏ qua (đã tồn tại)
- Số file lỗi
- Danh sách chi tiết các file

## API Endpoints

### POST /api/google-drive/sync
Đồng bộ file từ server lên Google Drive

**Request Body:**
```json
{
  "directoryType": "uploads" | "downloads",
  "folderName": "string",
  "overwriteExisting": boolean
}
```

**Headers:**
```
Authorization: Bearer <google_access_token>
```

### POST /api/google-drive/folder
Tạo hoặc tìm folder trên Google Drive

**Request Body:**
```json
{
  "folderName": "string",
  "parentFolderId": "string" // optional
}
```

### POST /api/google-drive/upload
Upload một file cụ thể lên Google Drive

**Request Body:**
```json
{
  "fileName": "string",
  "directoryType": "uploads" | "downloads",
  "folderId": "string" // optional
}
```

### GET /api/google-drive/check
Kiểm tra file có tồn tại trên Google Drive không

**Query Parameters:**
- `fileName`: Tên file cần kiểm tra
- `folderId`: ID folder (optional)

## Cấu trúc Code

### Backend

- `server/src/services/google-drive.ts`: Service chính cho Google Drive API
- `server/src/controllers/google-drive.ts`: Controllers xử lý HTTP requests
- `server/src/routes/google-drive.ts`: Route definitions
- `server/src/services/youtube-auth.ts`: OAuth authentication (đã cập nhật scopes)

### Frontend

- `client/src/services/googleDriveService.ts`: Service gọi API từ frontend
- `client/src/types/google-drive.ts`: Type definitions
- `client/src/components/FileBrowser.tsx`: UI component (đã thêm sync button và modal)

## Tính năng chính

1. **Xác thực OAuth2**: Sử dụng Google OAuth để xác thực người dùng
2. **Tạo folder tự động**: Tự động tạo folder trên Google Drive nếu chưa tồn tại
3. **Kiểm tra file trùng lặp**: Tránh upload file đã tồn tại (có thể tùy chọn ghi đè)
4. **Báo cáo chi tiết**: Hiển thị kết quả đồng bộ chi tiết
5. **Xử lý lỗi**: Xử lý và báo cáo lỗi một cách rõ ràng
6. **UI thân thiện**: Modal đẹp với progress indicator

## Lưu ý

- Access token được lưu trong localStorage của browser
- Token sẽ tự động refresh khi hết hạn
- Chỉ sync được file từ thư mục uploads và downloads
- Hỗ trợ nhiều loại file: PDF, DOC, DOCX, images, videos, etc.
- File size không giới hạn (tuân theo giới hạn của Google Drive API)

## Troubleshooting

### Lỗi xác thực
- Kiểm tra Google OAuth credentials
- Đảm bảo redirect URI đúng
- Kiểm tra scopes đã được cấp quyền

### Lỗi upload
- Kiểm tra file có tồn tại trên server không
- Kiểm tra quyền truy cập Google Drive
- Kiểm tra kết nối internet

### Lỗi UI
- Kiểm tra access token trong localStorage
- Refresh trang và thử lại
- Kiểm tra console log để xem lỗi chi tiết

---

## Tải toàn bộ playlist YouTube lên Google Drive

Tính năng này tải từng video trong một playlist YouTube bằng `yt-dlp` (trên server) rồi upload thẳng vào một thư mục Google Drive do bạn chỉ định. Mỗi lần chạy là một **job chạy nền**: trình duyệt có thể đóng, client chỉ cần hỏi lại trạng thái job để xem tiến độ.

### Yêu cầu

- `yt-dlp` tại `/usr/local/bin/yt-dlp` và `ffmpeg` trong `PATH` (cần cho việc ghép video/audio và chuyển sang mp3/m4a).
- Đã đăng nhập Google (OAuth) với scope `https://www.googleapis.com/auth/drive` — scope này cho phép upload vào **bất kỳ thư mục nào bạn có quyền ghi**, kể cả Shared Drive.
- Nên đăng nhập lại qua `/api/auth/google` ngay trước khi chạy playlist dài: server khi đó có refresh token và tự gia hạn phiên trong lúc upload. Nếu chỉ có access token (hết hạn sau ~1 giờ), job có thể dừng giữa chừng với lỗi "Google session expired".

### Cách hoạt động

1. **Kiểm tra thư mục đích**: lấy ID từ URL/ID thư mục Drive, kiểm tra đó là thư mục và không nằm trong thùng rác.
2. **Thư mục con** (mặc định bật): tạo hoặc dùng lại thư mục con trùng tên bên trong thư mục đích (mặc định là tên playlist).
3. **Lấy danh sách video** (`yt-dlp --flat-playlist`). Video riêng tư/đã xoá/không khả dụng được đánh dấu `skipped`. Video xuất hiện hai lần trong playlist chỉ được tải một lần.
4. **Bỏ qua video đã có** (mặc định bật): liệt kê toàn bộ file trong thư mục đích; file nào có tên chứa `[<videoId>]` hoặc chứa đúng ID 11 ký tự của video thì video đó được bỏ qua. Vì vậy **chạy lại cùng một job là an toàn** — chỉ những video còn thiếu được tải.
5. **Tải và upload lần lượt từng video** (tuần tự, không song song). File tạm nằm ở `server/downloads/playlist-jobs/<jobId>/<videoId>/` và bị xoá sau khi upload xong (trừ khi `keepLocalCopy: true`). Upload tự thử lại tối đa 3 lần (chờ 2s, 5s, 10s) khi gặp lỗi mạng, 429 hoặc 5xx.
6. **Tên file trên Drive**: `<số thứ tự>_<tiêu đề> [<videoId>].<ext>`, ví dụ `07_Bài giảng số 7 [dQw4w9WgXcQ].mp4`. Số thứ tự là vị trí trong playlist, được thêm số 0 ở đầu (ít nhất 2 chữ số) để file sắp xếp đúng thứ tự.

Toàn server **chỉ chạy một job tại một thời điểm** (hàng đợi FIFO) để tránh bị YouTube chặn vì tải quá nhiều. Job gửi sau sẽ ở trạng thái `queued` cho đến khi job trước xong.

### Định dạng (`format`)

| Giá trị | Kết quả |
|---|---|
| `video-best` (mặc định) | Video + audio chất lượng cao nhất (thường là `.webm` hoặc `.mkv`) |
| `video-mp4` | Ưu tiên MP4 (H.264 + M4A), dễ xem trực tiếp trên Drive |
| `video-720p` | Tối đa 720p, file nhỏ hơn |
| `audio-mp3` | Chỉ audio, chuyển sang `.mp3` |
| `audio-m4a` | Chỉ audio, chuyển sang `.m4a` |

### Cookies YouTube

Playlist hoặc video cần đăng nhập (riêng tư, chỉ dành cho hội viên, giới hạn độ tuổi) hoặc khi YouTube đòi xác minh "not a bot":

- `cookiesFromBrowser`: một trong `chrome`, `firefox`, `safari`, `edge`, `brave`, `chromium`, `opera`, `vivaldi` (đọc cookies từ trình duyệt trên máy chạy server).
- `browserProfile`: tên profile, ví dụ `Default`, `Profile 1` (danh sách: `GET /api/youtube/yt-dlp/profiles?browser=chrome`).
- `cookiesFileName`: tên một file `.txt` trong `server/cookies/` (danh sách: `GET /api/youtube/cookies`). Nếu có cả `cookiesFromBrowser` thì cookies trình duyệt được ưu tiên.

### API Endpoints

Tất cả endpoint (trừ `/preview`) yêu cầu header:

```
Authorization: Bearer <google_access_token>
```

Thiếu hoặc token không hợp lệ → `401 { "message": "..." }`. Lỗi trả về dạng `{ "message": "...", "error"?: "..." }`.

#### POST /api/google-drive/playlist/preview

Xem danh sách video của playlist (không tải, không cần đăng nhập Google). Riêng khi gửi kèm `cookiesFromBrowser`/`cookiesFileName` (dùng cookies YouTube của máy chủ, ví dụ để đọc playlist riêng tư) thì **bắt buộc** header `Authorization: Bearer ...` hợp lệ, nếu không trả về `401`. Tối đa 3 lượt preview chạy đồng thời (`429` nếu quá).

```json
{
  "playlistUrl": "https://www.youtube.com/playlist?list=PL...",
  "cookiesFromBrowser": "chrome",   // optional
  "browserProfile": "Default",      // optional
  "cookiesFileName": "youtube.txt"  // optional
}
```

`200 { "playlist": PlaylistPreview }` — gồm `playlistId`, `title`, `uploader`, `url`, `entryCount`, `entries[]` (`index`, `videoId`, `title`, `duration`, `available`). `400` nếu URL không phải playlist YouTube.

Chấp nhận các dạng: `youtube.com/playlist?list=...`, `youtube.com/watch?v=...&list=...`, `m.youtube.com`, `music.youtube.com`, `youtu.be/<id>?list=...`, hoặc chỉ ID playlist (`PL...`, `UU...`, `OL...`, `RD...`, ...). Server luôn chuẩn hoá về `https://www.youtube.com/playlist?list=<ID>` trước khi gọi `yt-dlp`.

#### POST /api/google-drive/playlist/jobs

Bắt đầu job. Trả về `202 { "job": PlaylistJob }`.

```json
{
  "playlistUrl": "https://www.youtube.com/playlist?list=PL...",
  "folderUrl": "https://drive.google.com/drive/folders/<folderId>",
  "createSubfolder": true,
  "subfolderName": "Tên thư mục con",
  "skipExisting": true,
  "format": "video-best",
  "videoIds": ["dQw4w9WgXcQ"],
  "cookiesFromBrowser": "chrome",
  "browserProfile": "Default",
  "cookiesFileName": "youtube.txt",
  "keepLocalCopy": false
}
```

| Tham số | Bắt buộc | Mặc định | Ý nghĩa |
|---|---|---|---|
| `playlistUrl` | ✔ | | URL hoặc ID playlist |
| `folderUrl` | ✔ | | URL hoặc ID thư mục Google Drive đích |
| `createSubfolder` | | `true` | Tạo/dùng lại thư mục con bên trong thư mục đích |
| `subfolderName` | | tên playlist | Tên thư mục con |
| `skipExisting` | | `true` | Bỏ qua video đã có trong thư mục đích |
| `format` | | `video-best` | Xem bảng định dạng ở trên |
| `videoIds` | | tất cả | Chỉ tải các video này (giữ thứ tự playlist) |
| `cookiesFromBrowser`, `browserProfile`, `cookiesFileName` | | | Cookies YouTube |
| `keepLocalCopy` | | `false` | Giữ file đã tải trên server sau khi upload |

`400` khi tham số không hợp lệ (URL playlist, thư mục, định dạng, trình duyệt, profile, file cookies không tồn tại...).

#### GET /api/google-drive/playlist/jobs

`200 { "jobs": PlaylistJobSummary[] }` — các job **của bạn** (theo tài khoản Google), mới nhất trước, không kèm danh sách video.

#### GET /api/google-drive/playlist/jobs/:jobId

`200 { "job": PlaylistJob }` — kèm `items[]` với trạng thái từng video (`pending`, `downloading`, `uploading`, `uploaded`, `skipped`, `failed`, `cancelled`), `downloadProgress`/`uploadProgress` (0–100), link Drive (`webViewLink`), lý do bỏ qua (`skipReason`) hoặc lỗi (`error`). `404` nếu không tồn tại hoặc không phải job của bạn. Client nên poll endpoint này vài giây một lần khi job đang chạy.

#### POST /api/google-drive/playlist/jobs/:jobId/cancel

Huỷ job. Job `queued` bị huỷ ngay; với job `running`, video đang xử lý bị dừng ngay (tiến trình `yt-dlp` bị kill / upload bị huỷ, video đó chuyển sang `cancelled`) và không xử lý thêm video nào. `200 { "job": PlaylistJob }`, `404` như trên, `409` nếu job đã kết thúc.

### Trạng thái job

| Trạng thái | Ý nghĩa |
|---|---|
| `queued` | Đang chờ job khác chạy xong |
| `running` | Đang xử lý (`currentIndex` = video đang xử lý) |
| `completed` | Xong, không có video lỗi |
| `completed_with_errors` | Xong nhưng có video lỗi (xem `items[].error`) |
| `failed` | Lỗi cấp job (`error`): thư mục đích không truy cập được, không tải được playlist, phiên Google hết hạn... |
| `cancelled` | Đã huỷ |
| `interrupted` | Server khởi động lại khi job đang chạy/chờ |

Chạy lại job bị `failed`/`cancelled`/`interrupted` bằng cách gửi lại cùng yêu cầu: với `skipExisting: true` các video đã upload sẽ được bỏ qua.

### Lưu trữ trạng thái

- Trạng thái job được lưu vào `server/data/playlist-jobs.json` (giữ 50 job gần nhất). File này **không** chứa access token.
- Access token chỉ được giữ trong bộ nhớ khi job chạy; vì vậy sau khi server khởi động lại, job đang dở sẽ chuyển sang `interrupted` và cần được bắt đầu lại.

### Giới hạn

- Mỗi tài khoản Google có tối đa 5 job đang chờ/chạy, toàn server tối đa 20 (`429` nếu vượt).
- Một video không có tiến độ tải/upload trong 30 phút sẽ bị huỷ và đánh dấu lỗi để hàng đợi không bị kẹt.
- Thư mục đích chỉ có quyền xem → job `failed` ngay từ đầu (không tải video nào). Drive hết dung lượng hoặc mất quyền ghi khi đang upload → job dừng với `failed`.
- Định dạng `video-720p`/`video-mp4` không bao giờ rơi về độ phân giải cao hơn hoặc container khác; nếu không có định dạng phù hợp, video đó báo lỗi.
- Video riêng tư, đã xoá, bị chặn theo khu vực hoặc chỉ dành cho hội viên (khi không có cookies phù hợp) sẽ bị bỏ qua hoặc báo lỗi; các video khác vẫn tiếp tục.
- Mỗi video được tải về server trước rồi mới upload, nên server cần đủ dung lượng trống cho **video lớn nhất** trong playlist (hoặc toàn bộ playlist nếu `keepLocalCopy: true`).
- Upload dùng quota Google Drive của chủ thư mục đích; giới hạn upload của Google là khoảng 750 GB/ngày cho mỗi tài khoản.
- Huỷ job không dừng ngay video đang tải; chỉ một job chạy tại một thời điểm trên toàn server.
- Việc phát hiện "đã có trên Drive" dựa vào tên file (chứa `[videoId]` hoặc ID video). Nếu đổi tên file và xoá ID khỏi tên, video sẽ được tải lại.
- Playlist "Mix" (`RD...`) là danh sách động; YouTube chỉ trả về một số video đầu.
- Hãy tôn trọng bản quyền và điều khoản sử dụng của YouTube: chỉ tải nội dung bạn có quyền lưu trữ.

### Cấu trúc code

- `server/src/services/playlist-drive.ts`: chuẩn hoá URL, preview playlist, hàng đợi job, tải/upload, lưu trạng thái.
- `server/src/controllers/google-drive.ts`: các handler `previewPlaylist`, `startPlaylistJobHandler`, `listPlaylistJobs`, `getPlaylistJob`, `cancelPlaylistJob`.
- `server/src/routes/google-drive.ts`: các route `/playlist/...`.
- `server/src/scripts/check-playlist-utils.ts`: tự kiểm tra các hàm chuẩn hoá URL và đặt tên file:

```bash
cd server && npx ts-node -r tsconfig-paths/register src/scripts/check-playlist-utils.ts
```

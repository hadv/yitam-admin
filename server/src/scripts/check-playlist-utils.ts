/**
 * Dependency-free self-check for the playlist -> Drive helpers.
 *
 * Run: cd server && npx ts-node -r tsconfig-paths/register src/scripts/check-playlist-utils.ts
 */
import assert from 'assert';
import {
  parsePlaylistUrl,
  buildDriveFileName,
  extractBracketedVideoIds,
  isIntermediateDownloadFile,
  getMediaMimeType,
  mapPlaylistJson
} from '../services/playlist-drive';

const ID = 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI';
const NORMALIZED = `https://www.youtube.com/playlist?list=${ID}`;

let passed = 0;
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (error) {
    console.error(`  FAIL ${name}`);
    throw error;
  }
};

const expectPlaylist = (input: string, expectedId = ID) => {
  const parsed = parsePlaylistUrl(input);
  assert.ok(parsed, `expected a playlist for ${JSON.stringify(input)}`);
  assert.strictEqual(parsed!.playlistId, expectedId);
  assert.strictEqual(parsed!.normalizedUrl, `https://www.youtube.com/playlist?list=${expectedId}`);
};

console.log('parsePlaylistUrl');
check('playlist?list=', () => expectPlaylist(NORMALIZED));
check('watch?v=..&list=..&index=..', () => expectPlaylist(`https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${ID}&index=3`));
check('youtu.be/<id>?list=', () => expectPlaylist(`https://youtu.be/dQw4w9WgXcQ?list=${ID}`));
check('music.youtube.com', () => expectPlaylist(`https://music.youtube.com/playlist?list=${ID}`));
check('m.youtube.com without scheme', () => expectPlaylist(`m.youtube.com/playlist?list=${ID}`));
check('bare playlist ID (with whitespace)', () => expectPlaylist(`  ${ID}  `));
check('bare uploads ID (UU...)', () => expectPlaylist('UUuAXFkgsw1L7xaCfnd5JJOw', 'UUuAXFkgsw1L7xaCfnd5JJOw'));
check('invalid host rejected', () => assert.strictEqual(parsePlaylistUrl(`https://evil.example.com/playlist?list=${ID}`), null));
check('lookalike host rejected', () => assert.strictEqual(parsePlaylistUrl(`https://youtube.com.evil.com/playlist?list=${ID}`), null));
check('missing list param rejected', () => assert.strictEqual(parsePlaylistUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), null));
check('argument injection rejected', () => assert.strictEqual(parsePlaylistUrl('--exec foo'), null));
check('injection inside list param rejected', () => assert.strictEqual(parsePlaylistUrl('https://www.youtube.com/playlist?list=PL123 --exec rm'), null));
check('bad chars in ID rejected', () => assert.strictEqual(parsePlaylistUrl('https://www.youtube.com/playlist?list=PL$(whoami)abc'), null));
check('bare non-playlist word rejected', () => assert.strictEqual(parsePlaylistUrl('helloworld123'), null));
check('non-http scheme rejected', () => assert.strictEqual(parsePlaylistUrl(`javascript://www.youtube.com/playlist?list=${ID}`), null));
check('empty input rejected', () => assert.strictEqual(parsePlaylistUrl(''), null));

console.log('buildDriveFileName');
check('basic name', () => assert.strictEqual(buildDriveFileName(3, 'Bài giảng 1', 'dQw4w9WgXcQ', '.mp4', 42), '03_Bài giảng 1 [dQw4w9WgXcQ].mp4'));
check('width follows max index', () => assert.strictEqual(buildDriveFileName(7, 'x', 'dQw4w9WgXcQ', 'MKV', 120), '007_x [dQw4w9WgXcQ].mkv'));
check('slashes replaced, trimmed', () => assert.strictEqual(buildDriveFileName(1, '  a/b\\c  ', 'dQw4w9WgXcQ', '.m4a', 5), '01_a_b_c [dQw4w9WgXcQ].m4a'));
check('title capped at 180 chars', () => {
  const name = buildDriveFileName(1, 'é'.repeat(300), 'dQw4w9WgXcQ', '.mp3', 1);
  assert.strictEqual(name, `01_${'é'.repeat(180)} [dQw4w9WgXcQ].mp3`);
});
check('empty title falls back', () => assert.strictEqual(buildDriveFileName(12, '   ', 'dQw4w9WgXcQ', '.webm', 12), '12_video [dQw4w9WgXcQ].webm'));
check('round-trips through extractBracketedVideoIds', () => {
  assert.deepStrictEqual(extractBracketedVideoIds(buildDriveFileName(1, 'x [abc]', 'a-b_c1234XY', '.mp4', 1)), ['a-b_c1234XY']);
});

console.log('misc helpers');
check('intermediate files detected', () => {
  for (const n of ['x.mp4.part', 'x.f137.mp4', 'x.f251.webm', 'x.temp.mkv', 'x.mp4.ytdl', 'x.part-Frag12']) {
    assert.ok(isIntermediateDownloadFile(n), n);
  }
  for (const n of ['dQw4w9WgXcQ.mp4', 'dQw4w9WgXcQ.m4a', 'dQw4w9WgXcQ.mkv']) {
    assert.ok(!isIntermediateDownloadFile(n), n);
  }
});
check('mime types', () => {
  assert.strictEqual(getMediaMimeType('a.MP4'), 'video/mp4');
  assert.strictEqual(getMediaMimeType('a.m4a'), 'audio/mp4');
  assert.strictEqual(getMediaMimeType('a.bin'), 'application/octet-stream');
});
check('mapPlaylistJson marks unavailable entries', () => {
  const preview = mapPlaylistJson(
    {
      title: 'T',
      uploader: 'U',
      entries: [
        { id: 'dQw4w9WgXcQ', title: 'ok', duration: 12 },
        { id: 'aaaaaaaaaaa', title: '[Private video]' },
        { id: 'bbbbbbbbbbb', title: '[Deleted video]', playlist_index: 9 },
        { title: 'no id' },
        { id: 'ccccccccccc', title: 'x', availability: 'unavailable' }
      ]
    },
    ID,
    NORMALIZED
  );
  assert.strictEqual(preview.entryCount, 5);
  assert.deepStrictEqual(preview.entries.map(e => e.available), [true, false, false, false, false]);
  assert.deepStrictEqual(preview.entries.map(e => e.index), [1, 2, 9, 4, 5]);
  assert.strictEqual(preview.entries[0].duration, 12);
  assert.strictEqual(preview.uploader, 'U');
});

console.log(`\nAll ${passed} checks passed.`);

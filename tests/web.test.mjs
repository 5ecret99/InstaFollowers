// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadExport, analyze, parseJson, toCsv, diffSnapshots } from '../web/lib/instagram.js';

const fx = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const asFile = (path, name) => new File([readFileSync(path)], name);
const names = (list) => list.map((a) => a.username).sort();

test('parses old and new JSON layouts', () => {
  const following = parseJson(readFileSync(join(fx, 'json/following.json'), 'utf8'));
  assert.deepEqual(names(following), ['Bob', 'alice', 'celebrity', 'old.format']);
  assert.equal(following[0].href, 'https://www.instagram.com/alice/');
});

test('analyzes JSON files (case-insensitive, ignores hashtags)', async () => {
  const data = await loadExport(['followers_1.json', 'following.json', 'following_hashtags.json']
    .map((n) => asFile(join(fx, 'json', n), n)));
  const g = analyze(data);
  assert.deepEqual(names(g.notFollowingBack), ['celebrity', 'old.format']);
  assert.deepEqual(names(g.fans), ['fan.only']);
  assert.deepEqual(names(g.mutuals), ['Bob', 'alice']);
});

test('analyzes HTML export', async () => {
  const data = await loadExport(['followers_1.html', 'following.html'].map((n) => asFile(join(fx, 'html', n), n)));
  assert.deepEqual(names(analyze(data).notFollowingBack), ['celebrity']);
});

test('reads a ZIP export (deflate) without extracting', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'igzip-'));
  const zip = join(dir, 'instagram-export.zip');
  execFileSync('python3', ['-c', `
import zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(sys.argv[2] + '/followers_1.json', 'connections/followers_and_following/followers_1.json')
    z.write(sys.argv[2] + '/following.json', 'connections/followers_and_following/following.json')
    z.writestr('media/photo.jpg', b'x' * 1000, compress_type=zipfile.ZIP_STORED)
`, zip, join(fx, 'json')]);
  const data = await loadExport([asFile(zip, 'instagram-export.zip')]);
  assert.deepEqual(names(analyze(data).notFollowingBack), ['celebrity', 'old.format']);
});

test('snapshot diff and CSV', () => {
  const d = diffSnapshots(['alice', 'gone'], [{ username: 'Alice' }, { username: 'new' }]);
  assert.deepEqual(d, { lost: ['gone'], gained: ['new'] });
  const csv = toCsv([{ username: 'a"b', href: 'https://www.instagram.com/a/', timestamp: 1690000000 }]);
  assert.equal(csv.split('\n')[1], '"a""b","https://www.instagram.com/a/","2023-07-22"');
});

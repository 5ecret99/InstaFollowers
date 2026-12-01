// Parses the "Download your information" export from Instagram.
// Works with both JSON and HTML exports, with the old and the 2024+ layouts
// (where the username moved from string_list_data[].value to title).

import { isZip, listEntries, readEntryText } from './zip.js';

/** Which list a file inside the export belongs to, based on its name. */
export function classifyFile(path) {
  const name = path.split('/').pop().toLowerCase();
  if (/^followers(_\d+)?\.(json|html)$/.test(name)) return 'followers';
  if (/^following\.(json|html)$/.test(name)) return 'following';
  if (/^pending_follow_requests\.(json|html)$/.test(name)) return 'pending';
  if (/^recently_unfollowed_(profiles|accounts)\.(json|html)$/.test(name)) return 'recentlyUnfollowed';
  if (/^close_friends\.(json|html)$/.test(name)) return 'closeFriends';
  return null;
}

export function usernameFromHref(href) {
  if (!href) return null;
  try {
    const parts = new URL(href).pathname.split('/').filter(Boolean);
    const user = parts[0] === '_u' ? parts[1] : parts[0];
    return user ? decodeURIComponent(user) : null;
  } catch {
    return null;
  }
}

function normalize(username, href, timestamp) {
  if (!username) return null;
  const clean = username.trim().replace(/^@/, '');
  if (!clean) return null;
  return {
    username: clean,
    href: `https://www.instagram.com/${encodeURIComponent(clean)}/`,
    timestamp: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null,
  };
}

function entriesFromJson(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const [key, value] of Object.entries(data)) {
      if (key.startsWith('relationships_') && Array.isArray(value)) return value;
    }
    for (const value of Object.values(data)) if (Array.isArray(value)) return value;
  }
  return [];
}

/** Parses a JSON export file into [{ username, href, timestamp }]. */
export function parseJson(text) {
  const data = JSON.parse(text);
  const result = [];
  for (const entry of entriesFromJson(data)) {
    const items = Array.isArray(entry?.string_list_data) && entry.string_list_data.length
      ? entry.string_list_data
      : [{}];
    for (const item of items) {
      const username = item.value || entry.title || usernameFromHref(item.href);
      const account = normalize(username, item.href, item.timestamp);
      if (account) result.push(account);
    }
  }
  return result;
}

/** Parses an HTML export file into [{ username, href, timestamp }]. */
export function parseHtml(text) {
  const result = [];
  const anchor = /<a\b[^>]*href="(https?:\/\/(?:www\.)?instagram\.com\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchor.exec(text))) {
    const label = m[2].replace(/<[^>]*>/g, '').trim();
    const username = usernameFromHref(m[1]) || label;
    const account = normalize(username, m[1], null);
    if (account) result.push(account);
  }
  return result;
}

/** Guesses the kind of a JSON file whose name we did not recognise. */
function sniffKind(text) {
  if (text.includes('"relationships_following"')) return 'following';
  if (text.includes('"relationships_follow_requests_sent"')) return 'pending';
  if (text.includes('"relationships_unfollowed_users"')) return 'recentlyUnfollowed';
  if (/^\s*\[/.test(text) && text.includes('string_list_data')) return 'followers';
  return null;
}

function dedupe(list) {
  const map = new Map();
  for (const a of list) {
    const key = a.username.toLowerCase();
    if (!map.has(key)) map.set(key, a);
  }
  return [...map.values()];
}

/**
 * Loads an export from any mix of: the ZIP Instagram emails you, the
 * individual JSON/HTML files, or a whole extracted folder.
 * @param {Array<File|Blob & {name: string}>} files
 */
export async function loadExport(files) {
  const lists = { followers: [], following: [], pending: [], recentlyUnfollowed: [], closeFriends: [] };
  const seen = { followers: false, following: false, pending: false, recentlyUnfollowed: false, closeFriends: false };
  const errors = [];

  async function addText(path, text, kindHint) {
    const isHtml = /\.html?$/i.test(path);
    const kind = kindHint || (isHtml ? null : sniffKind(text));
    if (!kind) return;
    try {
      const parsed = isHtml ? parseHtml(text) : parseJson(text);
      lists[kind].push(...parsed);
      seen[kind] = true;
    } catch (err) {
      errors.push(`${path}: ${err.message}`);
    }
  }

  for (const file of files) {
    const path = file.webkitRelativePath || file.name || '';
    if (/\.zip$/i.test(path) || (!/\.(json|html?)$/i.test(path) && await isZip(file))) {
      const entries = await listEntries(file);
      for (const entry of entries) {
        const kind = classifyFile(entry.name);
        if (kind) await addText(entry.name, await readEntryText(file, entry), kind);
      }
    } else if (/\.(json|html?)$/i.test(path)) {
      await addText(path, await file.text(), classifyFile(path));
    }
  }

  for (const key of Object.keys(lists)) lists[key] = dedupe(lists[key]);
  return { ...lists, found: seen, errors };
}

/** Compares followers and following and returns the interesting groups. */
export function analyze({ followers, following }) {
  const followerSet = new Set(followers.map((a) => a.username.toLowerCase()));
  const followingSet = new Set(following.map((a) => a.username.toLowerCase()));
  return {
    notFollowingBack: following.filter((a) => !followerSet.has(a.username.toLowerCase())),
    fans: followers.filter((a) => !followingSet.has(a.username.toLowerCase())),
    mutuals: following.filter((a) => followerSet.has(a.username.toLowerCase())),
  };
}

/** Compares a previously saved list of followers with the current one. */
export function diffSnapshots(previous, current) {
  const prev = new Set(previous.map((u) => u.toLowerCase()));
  const curr = new Set(current.map((a) => a.username.toLowerCase()));
  return {
    lost: previous.filter((u) => !curr.has(u.toLowerCase())),
    gained: current.filter((a) => !prev.has(a.username.toLowerCase())).map((a) => a.username),
  };
}

export function toCsv(accounts) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = accounts.map((a) => [
    a.username,
    a.href,
    a.timestamp ? new Date(a.timestamp * 1000).toISOString().slice(0, 10) : '',
  ].map(esc).join(','));
  return ['username,profile_url,date'].concat(rows).join('\n');
}

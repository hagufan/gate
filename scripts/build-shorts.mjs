// 조하구 유튜브 쇼츠 목록 (GitHub Actions에서 10분마다, Node 20, 설치할 것 없음) — 2026-12-20
// 채널의 '쇼츠' 탭 페이지(ytInitialData)를 읽는다. 사용자 키 없음. 올린 시각은 RSS(최신 15개, 쇼츠도 들어 있음)에서, 없으면 이전 값.
// 결과: shorts.json → { updatedAt, count, shorts: [ {id, title, publishedAt?}, ... ] } (쇼츠 탭 순서 = 최신 먼저)
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const HANDLE = '@Johagu';
const CHANNEL_ID = 'UC8UQ9kChbutfU0JRWci6Zsg';
const OUT_DIR = process.env.OUT_DIR ? pathToFileURL(resolve(process.env.OUT_DIR) + '/') : new URL('../data/', import.meta.url);
const OUT = new URL('shorts.json', OUT_DIR);
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Accept-Language': 'ko-KR,ko;q=0.9',
};
const walk = (o, f) => { if (o && typeof o === 'object') { f(o); for (const v of Object.values(o)) walk(v, f); } };

const found = new Map();
let cont = null;
const take = (root) => { cont = null; walk(root, (o) => {
  const s = o.shortsLockupViewModel; const id = s?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
  if (id && !found.has(id)) found.set(id, { id, title: s.overlayMetadata?.primaryText?.content || '' });
  if (o.continuationItemRenderer) cont = o.continuationItemRenderer.continuationEndpoint?.continuationCommand?.token || cont;
}); };

const html = await (await fetch(`https://www.youtube.com/${HANDLE}/shorts?hl=ko&gl=KR`, { headers: UA })).text();
const init = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
if (!init) throw new Error('ytInitialData 없음 — 이전 파일을 그대로 둠');
const ver = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || '2.20261206.00.00';
take(JSON.parse(init[1]));
for (let i = 0; cont && i < 20; i++) {
  const r = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', { method: 'POST', headers: { ...UA, 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: ver, hl: 'ko', gl: 'KR' } }, continuation: cont }) });
  if (!r.ok) break;
  const before = found.size; take(await r.json()); if (found.size === before) break;
}
if (!found.size) throw new Error('쇼츠 0개 — 이전 파일을 그대로 둠');

const exact = new Map();
try {
  const xml = await (await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`, { headers: UA })).text();
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) { const id = m[1].match(/<yt:videoId>(.*?)<\/yt:videoId>/)?.[1]; const at = Date.parse(m[1].match(/<published>(.*?)<\/published>/)?.[1]); if (id && at) exact.set(id, at); }
} catch (e) { console.error('RSS 실패', e.message); }

let prev = [];
if (existsSync(OUT)) { try { prev = JSON.parse(readFileSync(OUT, 'utf8')).shorts || []; } catch {} }
const prevBy = new Map(prev.map((v) => [v.id, v]));
const shorts = [...found.values()].map((v) => { const at = exact.get(v.id) ?? prevBy.get(v.id)?.publishedAt; return at ? { ...v, publishedAt: at } : v; });

mkdirSync(OUT_DIR, { recursive: true });
if (JSON.stringify(prev) === JSON.stringify(shorts)) { console.log('변경 없음'); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), count: shorts.length, shorts }, null, 1) + '\n');
console.log(`shorts ${shorts.length}개 저장`);

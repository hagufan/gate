// 조하구 유튜브 영상 전부 (GitHub Actions에서 10분마다, Node 20, 설치할 것 없음) — 2026-12-09
// RSS(무료)는 최신 15개뿐이라, 채널의 '동영상' 탭 페이지(ytInitialData)를 읽고 더 있으면 이어 받기(continuation)로 끝까지 받는다.
// 사용자 키 없음(유튜브 페이지가 스스로 쓰는 공개 값만 씀). 쇼츠는 뺀다(동영상 탭만 읽음).
// 올린 날짜: RSS에 있는 최신 15개는 RSS 시각. 그보다 오래된 것은 영상 페이지의 publishDate를 처음 한 번만 읽어 저장한다.
//   그것도 실패하면 '3주 전' 같은 글자로 어림잡고 approx: true (다음 실행 때 다시 읽어 봄).
// 결과: youtube.json → { updatedAt, count, videos: [ {id, title, publishedAt, approx?}, ... ] } (최신 먼저)
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const HANDLE = '@Johagu';
const CHANNEL_ID = 'UC8UQ9kChbutfU0JRWci6Zsg'; // B 코드와 같은 값
const OUT_DIR = process.env.OUT_DIR ? pathToFileURL(resolve(process.env.OUT_DIR) + '/') : new URL('../data/', import.meta.url);
const OUT = new URL('youtube.json', OUT_DIR);
const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Accept-Language': 'ko-KR,ko;q=0.9',
};
const now = Date.now();

const walk = (o, f) => { if (o && typeof o === 'object') { f(o); for (const v of Object.values(o)) walk(v, f); } };
// '3주 전', '1개월 전', '2시간 전', '스트리밍 시간: 5일 전' → 대략의 시각
const UNIT = { 초: 1e3, 분: 6e4, 시간: 36e5, 일: 864e5, 주: 7 * 864e5, 개월: 30 * 864e5, 년: 365 * 864e5 };
const agoMs = (s) => { const m = String(s || '').match(/(\d+)\s*(초|분|시간|일|주|개월|년)\s*전/); return m ? now - +m[1] * UNIT[m[2]] : null; };

const found = new Map(); // id -> {id,title,ago}
function take(root) {
  let cont = null;
  walk(root, (o) => {
    const l = o.lockupViewModel;
    if (l?.contentId && l.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') {
      const md = l.metadata?.lockupMetadataViewModel;
      const parts = (md?.metadata?.contentMetadataViewModel?.metadataRows || []).flatMap((r) => r.metadataParts || []).map((p) => p.text?.content || '');
      if (!found.has(l.contentId)) found.set(l.contentId, { id: l.contentId, title: md?.title?.content || '', ago: parts.find((t) => /전$/.test(t)) || null });
    }
    const v = o.videoRenderer; // 예전 모양도 받아 둠
    if (v?.videoId && !found.has(v.videoId)) found.set(v.videoId, { id: v.videoId, title: v.title?.runs?.[0]?.text || '', ago: v.publishedTimeText?.simpleText || null });
    if (o.continuationItemRenderer) cont = o.continuationItemRenderer.continuationEndpoint?.continuationCommand?.token || cont;
  });
  return cont;
}

const html = await (await fetch(`https://www.youtube.com/${HANDLE}/videos?hl=ko&gl=KR`, { headers: UA })).text();
const init = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
if (!init) throw new Error('ytInitialData 없음 — 유튜브 페이지 모양이 바뀌었거나 막힘. 이전 파일을 그대로 둠');
const ver = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] || '2.20261206.00.00';
// 동영상 탭(richGrid)의 이어 받기만 따라간다 (맨 위 칩 버튼의 토큰은 무시)
let cont = take(JSON.parse(init[1]));
for (let i = 0; cont && i < 20; i++) {
  const r = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
    method: 'POST', headers: { ...UA, 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: ver, hl: 'ko', gl: 'KR' } }, continuation: cont }),
  });
  if (!r.ok) break;
  const before = found.size;
  cont = take(await r.json());
  if (found.size === before) break;
}
if (!found.size) throw new Error('영상 0개 — 이전 파일을 그대로 둠');

// RSS: 최신 15개의 정확한 올린 시각
const exact = new Map();
try {
  const xml = await (await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`, { headers: UA })).text();
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const id = m[1].match(/<yt:videoId>(.*?)<\/yt:videoId>/)?.[1]; const at = Date.parse(m[1].match(/<published>(.*?)<\/published>/)?.[1]);
    if (id && at) exact.set(id, at);
  }
} catch (e) { console.error('RSS 실패', e.message); }

let prev = [];
if (existsSync(OUT)) { try { prev = JSON.parse(readFileSync(OUT, 'utf8')).videos || []; } catch {} }
const prevBy = new Map(prev.map((v) => [v.id, v]));

// 영상 페이지에서 정확한 올린 시각 (한 영상에 한 번만, 한 번에 최대 30개)
const pageDate = new Map();
let budget = 30;
for (const v of found.values()) {
  const p = prevBy.get(v.id);
  if (exact.has(v.id) || (p && !p.approx) || budget-- <= 0) continue;
  try {
    const h = await (await fetch(`https://www.youtube.com/watch?v=${v.id}&hl=ko`, { headers: UA })).text();
    const at = Date.parse(h.match(/"publishDate":"([^"]+)"/)?.[1] || h.match(/itemprop="datePublished" content="([^"]+)"/)?.[1] || '');
    if (at) pageDate.set(v.id, at);
  } catch (e) { console.error('영상 페이지 실패', v.id, e.message); }
}

const videos = [...found.values()].map((v, i) => {
  const p = prevBy.get(v.id);
  if (exact.has(v.id)) return { id: v.id, title: v.title, publishedAt: exact.get(v.id) };
  if (p && !p.approx) return { id: v.id, title: v.title, publishedAt: p.publishedAt };
  if (pageDate.has(v.id)) return { id: v.id, title: v.title, publishedAt: pageDate.get(v.id) };
  if (p) return { id: v.id, title: v.title, publishedAt: p.publishedAt, approx: true };
  return { id: v.id, title: v.title, publishedAt: agoMs(v.ago) ?? now - i * 864e5, approx: true };
});
// 동영상 탭 순서가 곧 최신순. 어림 날짜가 앞뒤 정확한 날짜를 넘지 않게 맞춘다
for (let i = 1; i < videos.length; i++) if (videos[i].approx && videos[i].publishedAt > videos[i - 1].publishedAt) videos[i].publishedAt = videos[i - 1].publishedAt - 6e4;

mkdirSync(OUT_DIR, { recursive: true });
if (JSON.stringify(prev) === JSON.stringify(videos)) { console.log('변경 없음'); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), count: videos.length, videos }, null, 1) + '\n');
console.log(`youtube ${videos.length}개 저장 (정확한 날짜 ${videos.filter((v) => !v.approx).length}개)`);

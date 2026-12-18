// 치지직 다시보기 목록 수집기 (GitHub Actions에서 hagu.json과 같이 10분마다 실행, Node 20, 설치할 것 없음)
// B(johagu-gate) /api/gate 의 vods 는 최신 3개뿐이라, 달력의 지난 방송 날(streamLog)마다 썸네일을 붙일 수 있게 다시보기 전부를 준다.
// 결과: vods.json → { updatedAt, count, vods: [ {no,title,publishedAt,duration,start?,thumb,adult,cat?,catId?,catType?,poster?,art?}, ... ] } (최신 먼저)
// cat/catId/catType: 치지직 카테고리(목록 API에 들어 있음, 예: 마인크래프트/Minecraft/GAME, 잡담은 talk/talk/ETC). 카테고리가 없는 영상은 셋 다 뺌.
// poster: 카테고리 정보 API의 포스터(게임은 300x400, 잡담·쿡방 등 ETC는 치지직 기본 그림). 종류 상관없이 그림이 있으면 넣음.
//   카테고리마다 한 번만 묻고, 실패하거나 그림이 없으면 poster만 뺌 (2026-12-09, 사용자: 잡담·쿡방도 포스터)
// art: 카드를 채울 가로 게임 그림 (2026-12-09, 사용자가 세로 포스터를 16:9 칸에 넣은 것을 거절). GAME 카테고리만.
//   리그 오브 레전드 → 라이엇 Data Dragon 챔피언 스플래시(1215x717), 다시보기 번호로 챔피언을 고정해서 같은 영상은 늘 같은 그림.
//   그 밖의 게임 → 스팀 상점 검색. 이름이 정확히 같을 때만(®·™·기호·띄어쓰기·대소문자 무시) 스크린샷 첫 장(1920x1080),
//   없으면 background_raw → header_image. 애매하면 넣지 않음(사용자: 틀린 그림보다 없는 게 낫다). 마인크래프트는 스팀에 없어서 빠짐.
//   스팀에 없으면 → 위키데이터에서 그 게임(설명이 '비디오 게임'으로 끝나고 이름이 같은 항목)의 공식 사이트(P856)를 찾아
//   그 페이지의 og:image / twitter:image. 그림 머리를 읽어 가로가 더 긴 것만 씀 (2026-12-09, 사용자 동의. 나무위키는 쓰지 않음).
//   ETC(잡담·쿡방 등)은 art 없음. 실패하면 art만 뺌.
// 썸네일: 이전 파일에 있던 값은 지우지 않는다. null이면 다음 실행 때 다시 받아 본다.
//   단, 연령 제한(adult: true) 다시보기는 치지직이 로그인 안 한 사람에게 썸네일을 주지 않아서 계속 null이다 (2026-12-09 확인).
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const CH = 'c9e23f9b2d858601ac5f20f46634cce2'; // 조하구 치지직 채널
const MAX_PAGES = 4; // 50개씩. 다시보기 보관 기간(지금 약 3개월, 46개)보다 넉넉히
const OUT_DIR = process.env.OUT_DIR ? pathToFileURL(resolve(process.env.OUT_DIR) + '/') : new URL('../data/', import.meta.url);
const OUT = new URL('vods.json', OUT_DIR);
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'application/json',
};
// 치지직 날짜 문자열("2026-12-02 03:31:06")은 한국 시간 (B와 같은 계산)
const chzzkMs = (s) => (s ? Date.parse(s.replace(' ', 'T') + '+09:00') : null);

const list = [];
for (let page = 0; page < MAX_PAGES; page++) {
  const url = `https://api.chzzk.naver.com/service/v1/channels/${CH}/videos?sortType=LATEST&pagingType=PAGE&page=${page}&size=50`;
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const d = (await r.json())?.content?.data || [];
  if (!d.length) break;
  list.push(...d);
  if (d.length < 50) break;
}

let prev = [];
if (existsSync(OUT)) { try { prev = JSON.parse(readFileSync(OUT, 'utf8')).vods || []; } catch {} }
const prevThumb = new Map(prev.filter((v) => v.thumb).map((v) => [v.no, v.thumb]));

// 게임 포스터: 이전 파일에서 찾은 것은 다시 묻지 않는다. 새 카테고리만 한 번씩 묻는다
const ck = (type, id) => type + '/' + id;
const posterOf = new Map(prev.filter((v) => v.poster && v.catId && v.catType).map((v) => [ck(v.catType, v.catId), v.poster]));
for (const v of list) {
  if (v.videoType !== 'REPLAY' || !v.categoryType || !v.videoCategory) continue;
  const k = ck(v.categoryType, v.videoCategory);
  if (posterOf.has(k)) continue;
  posterOf.set(k, null);
  try {
    const r = await fetch(`https://api.chzzk.naver.com/service/v1/categories/${encodeURIComponent(v.categoryType)}/${encodeURIComponent(v.videoCategory)}/info`, { headers: HEADERS });
    const p = r.ok ? (await r.json())?.content?.posterImageUrl : null;
    if (p) posterOf.set(k, p);
  } catch (e) { console.error('포스터 실패', k, e.message); }
}

// ---------- 가로 게임 그림 (art) ----------
const norm = (t) => String(t || '').toLowerCase().replace(/[®™©:'’\-_.,!?()\[\]\s]/g, '');
const prevArt = new Map(prev.filter((v) => v.art && v.catType === 'GAME' && v.catId !== 'League_of_Legends').map((v) => [v.catId, v.art]));
const artOf = new Map(); // catId -> url | null
async function steamArt(id, value) {
  for (const term of [id.replace(/_/g, ' '), value]) {
    if (!term) continue;
    const j = await (await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=koreana&cc=KR`)).json();
    const hit = (j?.items || []).find((x) => norm(x.name) === norm(id.replace(/_/g, ' ')) || norm(x.name) === norm(value));
    if (!hit) continue;
    const d = (await (await fetch(`https://store.steampowered.com/api/appdetails?appids=${hit.id}`)).json())?.[hit.id]?.data;
    const url = d?.screenshots?.[0]?.path_full || d?.background_raw || d?.header_image;
    if (url) return url.split('?')[0];
  }
  return null;
}
// 그림 파일 앞부분만 받아 가로·세로를 읽는다 (PNG, GIF, JPEG, WebP). 모르면 null
async function imageSize(url) {
  const r = await fetch(url, { headers: { ...HEADERS, Accept: 'image/*', Range: 'bytes=0-131071' } });
  if (!r.ok) return null;
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const t = b.toString('ascii', 12, 16);
    if (t === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (t === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (t === 'VP8L') { const n = b.readUInt32LE(21); return { w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 }; }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}
const WIKI = { 'User-Agent': 'hagu-gate-data/1.0 (https://github.com/hagufan/gate)', Accept: 'application/json' };
async function siteArt(id, value) {
  let q = null;
  for (const [term, lang] of [[value, 'ko'], [id.replace(/_/g, ' '), 'en']]) {
    if (!term) continue;
    const j = await (await fetch(`https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(term)}&language=${lang}&uselang=${lang}&type=item&format=json&limit=10`, { headers: WIKI })).json();
    // 이름이 같고, 설명이 게임 자체인 것만 ('비디오 게임 대회'·'시리즈' 같은 것은 제외)
    const c = (j?.search || []).find((x) => norm(x.label) === norm(term) && /((video game|비디오 게임)( developed| published|$)|^(\d{4}\s*)?(video game|비디오 게임)$)/i.test((x.description || '').trim()));
    if (c) { q = c.id; break; }
  }
  if (!q) return null;
  const e = (await (await fetch(`https://www.wikidata.org/wiki/Special:EntityData/${q}.json`, { headers: WIKI })).json())?.entities?.[q];
  const sites = (e?.claims?.P856 || []).map((c) => c.mainsnak?.datavalue?.value).filter(Boolean);
  for (const site of sites) {
    try {
      const r = await fetch(site, { headers: { ...HEADERS, Accept: 'text/html' }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) continue;
      const html = (await r.text()).slice(0, 300000);
      for (const key of ['og:image', 'twitter:image']) {
        const tag = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, 'i'))?.[0];
        const raw = tag?.match(/content=["']([^"']+)/i)?.[1];
        if (!raw) continue;
        const url = new URL(raw.replace(/&amp;/g, '&'), r.url).href;
        const sz = await imageSize(url).catch(() => null);
        if (sz ? sz.w > sz.h : true) return url; // 크기를 못 읽으면 그대로 받아들임
      }
    } catch (err) { console.error('공식 사이트 실패', site, err.message); }
  }
  return null;
}
let lolChamps = null;
async function lolArt(no) {
  if (lolChamps === null) {
    lolChamps = [];
    const ver = (await (await fetch('https://ddragon.leagueoflegends.com/api/versions.json')).json())[0];
    const j = await (await fetch(`https://ddragon.leagueoflegends.com/cdn/${ver}/data/ko_KR/champion.json`)).json();
    lolChamps = Object.keys(j.data).sort();
  }
  return lolChamps.length ? `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${lolChamps[no % lolChamps.length]}_0.jpg` : null;
}
for (const v of list) {
  if (v.videoType !== 'REPLAY' || v.categoryType !== 'GAME' || !v.videoCategory || v.videoCategory === 'League_of_Legends' || artOf.has(v.videoCategory)) continue;
  if (prevArt.has(v.videoCategory)) { artOf.set(v.videoCategory, prevArt.get(v.videoCategory)); continue; }
  artOf.set(v.videoCategory, null);
  try { artOf.set(v.videoCategory, await steamArt(v.videoCategory, v.videoCategoryValue)); } catch (e) { console.error('스팀 그림 실패', v.videoCategory, e.message); }
  if (!artOf.get(v.videoCategory)) {
    try { artOf.set(v.videoCategory, await siteArt(v.videoCategory, v.videoCategoryValue)); } catch (e) { console.error('공식 사이트 그림 실패', v.videoCategory, e.message); }
  }
}
const lolByNo = new Map();
for (const v of list) {
  if (v.videoType !== 'REPLAY' || v.videoCategory !== 'League_of_Legends') continue;
  const was = prev.find((x) => x.no === v.videoNo && x.art); // 챔피언이 새로 나와도 한 번 정한 그림은 그대로
  if (was) { lolByNo.set(v.videoNo, was.art); continue; }
  try { lolByNo.set(v.videoNo, await lolArt(v.videoNo)); } catch (e) { console.error('롤 그림 실패', e.message); }
}
const artFor = (v) => (v.categoryType !== 'GAME' ? null : v.videoCategory === 'League_of_Legends' ? lolByNo.get(v.videoNo) : artOf.get(v.videoCategory)) || null;

// 실제 방송 시작 시각 (목록엔 없어서 다시보기마다 상세를 한 번 받음, 한 번 받은 건 그대로 씀)
const prevStart = new Map(prev.filter((x) => x.start).map((x) => [x.no, x.start]));
const startOf = new Map();
for (const v of list) {
  if (v.videoType !== 'REPLAY') continue;
  if (prevStart.has(v.videoNo)) { startOf.set(v.videoNo, prevStart.get(v.videoNo)); continue; }
  try {
    const r = await fetch(`https://api.chzzk.naver.com/service/v3/videos/${v.videoNo}`, { headers: HEADERS });
    const s = r.ok ? (await r.json())?.content?.liveOpenDate : null;
    if (s) startOf.set(v.videoNo, chzzkMs(s));
  } catch (e) { console.error('시작 시각 실패', v.videoNo, e.message); }
}

const vods = list.filter((v) => v.videoType === 'REPLAY').map((v) => ({
  no: v.videoNo,
  title: v.videoTitle,
  publishedAt: chzzkMs(v.publishDate),
  duration: v.duration,
  ...(startOf.get(v.videoNo) ? { start: startOf.get(v.videoNo) } : {}),
  thumb: v.thumbnailImageUrl || prevThumb.get(v.videoNo) || null,
  adult: !!v.adult,
  ...(v.videoCategory ? { cat: v.videoCategoryValue || v.videoCategory, catId: v.videoCategory, catType: v.categoryType } : {}),
  ...(v.videoCategory && posterOf.get(ck(v.categoryType, v.videoCategory)) ? { poster: posterOf.get(ck(v.categoryType, v.videoCategory)) } : {}),
  ...(artFor(v) ? { art: artFor(v) } : {}),
}));
if (!vods.length) throw new Error('다시보기가 0개 — API가 바뀌었을 수 있음. 이전 파일을 그대로 둠');

mkdirSync(OUT_DIR, { recursive: true });
if (JSON.stringify(prev) === JSON.stringify(vods)) { console.log('변경 없음'); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), count: vods.length, vods }, null, 1) + '\n');
console.log(`vods ${vods.length}개 저장 (썸네일 없음 ${vods.filter((v) => !v.thumb).length}개, 연령 제한 ${vods.filter((v) => v.adult).length}개, 포스터 ${vods.filter((v) => v.poster).length}개, 가로 그림 ${vods.filter((v) => v.art).length}개)`);

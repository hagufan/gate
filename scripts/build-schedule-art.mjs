// 일정표 제목 → 스팀 게임 그림 (GitHub Actions에서 10분마다, Node 20, 설치할 것 없음) — 2026-12-09
// 치지직 카테고리가 '잡담'인 날도 일정표에 게임 이름이 있으면 그림을 붙일 수 있게, 일정 제목에서 게임을 찾아 둔다.
// 일정 제목은 B 서버(/api/gate)의 dayPlan(날짜별 일정 글자)과 이번·다음 주 일정에서 받는다.
// + 관리자가 대문에서 고친 제목(Firebase sched)과 관리자 테스트 칸(test/sched)도 읽는다 (사용자 2026-12-14 '관리자 모드로 제목 바꿔도 안 함?'). 읽기만 함.
// 규칙 (사용자: 틀린 그림보다 없는 게 낫다)
//  1) 한 날의 제목을 '/', '+', '&', ' or '로 나누고, 괄호·(w.누구)·켠왕·큔앙·합방·쿡방·시각·'N일차' 같은 꼬리를 뗀다.
//  2) 검색어: 그 글자 그대로 + 숫자를 로마 숫자로 바꾼 것(5→V) + 위키데이터에서 한국어 이름이 똑같은 비디오 게임 항목의 영어 이름.
//  3) 스팀 상점 검색(한국어 → 영어). 결과 이름이 검색어 중 하나와 '정확히' 같을 때만(®·™·기호·띄어쓰기·대소문자 무시) 받아들인다.
//  4) 그림 = 한국어 상점의 header_image(상점 맨 위 대표 그림, 게임 이름 들어간 것) → 없으면 스크린샷 첫 장 → background_raw (사용자 2026-12-14 '저 헤더 사진').
//     예전 규칙(스크린샷 먼저)으로 찾아 둔 것도 한 번씩 다시 받아 바꿈 (v:2 표시).
// + 관리자가 그날 그림으로 스팀 상점 주소를 붙이면 'steam:<appid>' 로 저장됨 → 그 게임의 헤더 그림을 apps[appid]에 받아 두고(대문은 주소만 씀, 용량 0),
//   그날 제목(예: '퓨키 가디스 샷 트릭')을 그 게임으로 기억해 titles에도 넣음 → 다음부터 그 한글 제목은 자동으로 붙음 (사용자 2026-12-14)
// 결과: scheduleArt.json → { updatedAt, apps: { "<appid>": {name, art} }, caps: { "<appid>": 거의 정사각형 그림 주소 }, titles: { "<정리한 이름>": {name, appid, art} }, misses: { "<정리한 이름>": "마지막으로 찾아본 날" } }
//   대문에서 찾는 법: 일정 글자를 같은 방식으로 나누고 정리한 뒤(아래 cleanItem, keyOf) titles[key]를 본다.
//   못 찾은 이름은 일주일에 한 번만 다시 찾아본다.
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const GATE = 'https://johagu-gate.vercel.app/api/gate';
const OUT_DIR = process.env.OUT_DIR ? pathToFileURL(resolve(process.env.OUT_DIR) + '/') : new URL('../data/', import.meta.url);
const OUT = new URL('scheduleArt.json', OUT_DIR);
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', Accept: 'application/json' };
const WIKI = { 'User-Agent': 'hagu-gate-data/1.0 (https://github.com/hagufan/gate)', Accept: 'application/json' };
const RETRY_MS = 7 * 864e5;
const FB = 'https://hagu-omok-default-rtdb.asia-southeast1.firebasedatabase.app';
const ART_V = 3;   // 3: 성인 게임(스팀 내용 표시 3·4)은 자동으로 안 붙임 — 예전 것도 한 번 다시 확인 (사용자 2026-12-14)

// ---------- 글자 정리 (대문에서도 똑같이 쓰면 됨) ----------
export const norm = (t) => String(t || '').toLowerCase().normalize('NFKC').replace(/[®™©:'’"“”\-_.,!?()[\]{}~·\s]/g, '');
export function splitItems(title) {
  // 괄호 안('(+카페읽기)', '(w.누구)')은 나누기 전에 먼저 지운다
  return String(title || '').replace(/\((?:[^()]|\([^()]*\))*\)/g, ' ').split(/\s*(?:\/|\+|&|\bor\b)\s*/i).map(cleanItem).filter(Boolean);
}
export function cleanItem(s) {
  return String(s || '')
    .replace(/@?휴방@?/g, '')
    .replace(/\((?:[^()]|\([^()]*\))*\)/g, ' ')                    // 괄호 안 전부 ((w.누구), (큔앙), (오후 8시 오픈~))
    .replace(/w\.\s*\S+/gi, ' ')
    .replace(/(?:오전|오후|저녁|낮|밤|새벽)?\s*\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?(?:\s*(?:언저리|쯤|즘|경))?/g, ' ')
    .replace(/-?\s*시간\s*미정/g, ' ')
    .replace(/\d+\s*(?:일차|화\s*~\s*\d+\s*화|화|편|트)/g, ' ')
    .replace(/(?:실버|브\d|골드|마지막)?\s*(?:켠왕|큔앙|큐앙|합방|쿡방|게릴라\??|도전|입성하기|찍먹|오픈런)/g, ' ')
    .replace(/\s+-\s+.*$/, ' ')                                    // '롤 - 브4 입성하기' 뒤 설명
    .replace(/\s+/g, ' ').trim();
}
export const keyOf = (item) => norm(item);
const ROMAN = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI', 7: 'VII', 8: 'VIII', 9: 'IX', 10: 'X' };
const romanize = (t) => t.replace(/(?<![\d])(10|[1-9])(?![\d])/g, (m) => ROMAN[m]);

// ---------- 찾기 ----------
async function wikiEnglish(ko) {
  const j = await (await fetch(`https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(ko)}&language=ko&uselang=ko&type=item&format=json&limit=10`, { headers: WIKI })).json();
  const ids = (j?.search || []).filter((x) => norm(x.label) === norm(ko) || (x.aliases || []).some((a) => norm(a) === norm(ko))).map((x) => x.id).slice(0, 5);
  if (!ids.length) return [];
  const e = await (await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids.join('|')}&props=labels|claims&languages=en|mul&format=json`, { headers: WIKI })).json();
  const out = [];
  for (const id of ids) {
    const it = e?.entities?.[id];
    const isGame = (it?.claims?.P31 || []).some((c) => c.mainsnak?.datavalue?.value?.id === 'Q7889'); // '비디오 게임'의 한 종류
    const en = it?.labels?.en?.value || it?.labels?.mul?.value; // 영어 이름이 공통(mul) 칸에만 있는 항목이 많음
    if (isGame && en) out.push(en);
  }
  return out;
}
async function steamSearch(term, lang) {
  const j = await (await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=${lang}&cc=KR`, { headers: UA })).json();
  return j?.items || [];
}
// 성인 게임 거르기: 스팀 '내용 표시' 3 = 성인 전용 성적 콘텐츠, 4 = 잦은 노출·성적 콘텐츠 (일정 제목으로 자동으로 붙을 때만, 관리자가 주소를 직접 고른 건 그대로)
const isAdult = (d) => (d?.content_descriptors?.ids || []).some((x) => x === 3 || x === 4);
async function steamInfo(appid) {
  const d = (await (await fetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&l=koreana`, { headers: UA })).json())?.[appid]?.data;
  return { art: (d?.header_image || d?.screenshots?.[0]?.path_full || d?.background_raw || '').split('?')[0] || null, adult: isAdult(d) };
}
export async function find(item) {
  const terms = new Set([item, romanize(item)]);
  try { for (const en of await wikiEnglish(item)) { terms.add(en); terms.add(romanize(en)); } } catch (e) { console.error('위키데이터 실패', item, e.message); }
  // 스팀 검색은 ':' 같은 기호가 있으면 아무것도 못 찾음 ('BIOHAZARD RE:4' → 없음, 'BIOHAZARD RE 4' → 찾음) → 기호를 띄어쓰기로 바꾼 이름도 (사용자 2026-12-16)
  for (const t of [...terms]) { const p = t.replace(/[:：'’"“”®™©!?.,·]/g, ' ').replace(/\s+/g, ' ').trim(); if (p && p !== t) terms.add(p); }
  const want = new Set([...terms].map(norm));
  for (const term of terms) {
    for (const lang of ['koreana', 'english']) {
      const hit = (await steamSearch(term, lang)).find((x) => want.has(norm(x.name)));
      if (hit) { const s = await steamInfo(hit.id); if (s.adult) { console.log('성인 게임이라 안 붙임', item, hit.name); return null; } return { name: hit.name, appid: hit.id, art: s.art, v: ART_V }; }
    }
  }
  // 스팀 상점 검색 화면과 같은 검색으로 한 번 더 ('노움강도단'처럼 붙여 써도 '노움 강도단'이 나옴 — 위 storesearch API는 못 찾음, 사용자 2026-12-18)
  for (const term of terms) {
    let items = []; try { items = (await (await fetch(`https://store.steampowered.com/search/results/?term=${encodeURIComponent(term)}&json=1&l=koreana&cc=KR`, { headers: UA })).json())?.items || []; } catch (_) {}
    const hit = items.find((x) => want.has(norm(x.name))), id = hit && (/\/apps\/(\d+)\//.exec(String(hit.logo || '')) || [])[1];
    if (id) { const s = await steamInfo(id); if (s.adult) return null; return { name: hit.name, appid: Number(id), art: s.art, v: ART_V }; }
  }
  return null;
}
/* 이름으로는 못 찾는 줄임말 → 정해 둔 스팀 게임 (사용자 2026-12-18 '싸펑 DLC는 팬텀 리버티 사진으로') */
const FIXED = { '싸펑 DLC': 2138330 };

// ---------- 실행 ----------
async function main() {
  const g = await (await fetch(GATE, { headers: UA })).json();
  const titles = new Set(Object.values(g.dayPlan || {}));
  for (const w of [g.schedule?.current, g.schedule?.upcoming, g.schedule?.latest]) for (const d of w?.days || []) if (!d.off && d.title) titles.add(d.title);
  const links = [];   /* [제목, appid] — 관리자가 스팀 주소를 붙인 날 */
  const testApps = new Set();
  for (const path of ['sched', 'test/sched']) {   /* 관리자가 고친 제목 (휴방 표시는 뺌) */
    try { const v = await (await fetch(`${FB}/${path}.json`, { headers: UA })).json();
      for (const o of Object.values(v || {})) { if (!o || o.off) continue; if (o.title) titles.add(String(o.title));
        const ids = (Array.isArray(o.imgs) ? o.imgs : o.img ? [o.img] : []).map((x) => /^steam:(\d+)$/.exec(String(x))).filter(Boolean).map((m) => m[1]);
        if (path === 'sched') for (const id of ids) links.push([String(o.title || ''), id]); else for (const id of ids) testApps.add(id); } }   /* 테스트 칸 스팀 주소: 그림(apps)만 받고 제목은 기억 안 함 (사용자 2026-12-14 '새 그림 받았다는데 왜 안 돼') */   /* 테스트 칸(test/sched)의 스팀 주소는 실제 대문에 기억시키지 않음 (사용자 2026-12-14) */
    catch (e) { console.error('관리자 제목 못 받음', path, e.message); } }
  if (!titles.size) throw new Error('일정 제목 0개 — B 데이터를 못 받음. 이전 파일을 그대로 둠');

  let prev = { titles: {}, misses: {} };
  if (existsSync(OUT)) { try { prev = { titles: {}, misses: {}, ...JSON.parse(readFileSync(OUT, 'utf8')) }; } catch {} }
  const out = { apps: { ...(prev.apps || {}) }, titles: { ...prev.titles }, misses: { ...prev.misses } };
  const now = Date.now();
  const items = new Map();
  for (const t of titles) for (const it of splitItems(t)) if (keyOf(it).length >= 2) items.set(keyOf(it), it);
  for (const [key, item] of items) {
    if (out.titles[key] && out.titles[key].v === ART_V) continue;
    if (out.titles[key]) {   /* 예전 규칙으로 받은 그림 → 헤더 그림으로 다시 받기 */
      try { const s = await steamInfo(out.titles[key].appid); if (s.adult && out.titles[key].by !== 'link') { console.log('성인 게임이라 뺌', item); delete out.titles[key]; out.misses[key] = new Date(now).toISOString().slice(0, 10); } else if (s.art) out.titles[key] = { ...out.titles[key], art: s.art, v: ART_V }; } catch (e) { console.error('그림 다시 받기 실패', item, e.message); }
      continue; }
    if (out.misses[key] && now - Date.parse(out.misses[key]) < RETRY_MS && out.misses[key] >= '2026-12-18') continue;   /* 붙여 쓴 한글 찾기를 넣은 날 전에 못 찾은 이름은 한 번 다시 (2026-12-18) */
    try {
      const r = await find(item);
      if (r?.art) { out.titles[key] = r; delete out.misses[key]; } else out.misses[key] = new Date(now).toISOString().slice(0, 10);
    } catch (e) { console.error('찾기 실패', item, e.message); }
  }
  mkdirSync(OUT_DIR, { recursive: true });
  /* 스팀 주소로 기억한 제목: 그 주소를 쓴 날이 더는 없으면(그림을 빼거나 바꿈) 잊음 → 다음번에 이름으로 다시 찾음 (사용자 2026-12-14 '테스트로 넣은 게 자동으로 붙음') */
  for (const [k, id] of Object.entries(FIXED)) links.push([k, String(id)]);
  { const live = new Set(); for (const [title, id] of links) for (const it of splitItems(title)) live.add(keyOf(it) + '|' + id);
    for (const [k, v] of Object.entries(out.titles)) if (v && v.by === 'link' && !live.has(k + '|' + v.appid)) { delete out.titles[k]; delete out.misses[k]; } }
  /* 스팀 주소로 고른 게임: 헤더 그림 받기 + 그날 제목을 그 게임으로 기억 */
  for (const [title, id] of links) {
    if (!out.apps[id]) { try { const d = (await (await fetch(`https://store.steampowered.com/api/appdetails?appids=${id}&l=koreana`, { headers: UA })).json())?.[id]?.data;
      const art = (d?.header_image || d?.screenshots?.[0]?.path_full || '').split('?')[0]; if (d && art) out.apps[id] = { name: d.name, art }; } catch (e) { console.error('스팀 주소 그림 실패', id, e.message); } }
    const a = out.apps[id]; if (!a) continue;
    for (const it of splitItems(title)) { const key = keyOf(it); if (key.length < 2) continue; if (!out.titles[key] || out.titles[key].appid !== Number(id) || out.titles[key].label !== it) out.titles[key] = { name: a.name, appid: Number(id), art: a.art, v: ART_V, by: 'link', label: it };   /* label: 그림 별명 칸에 보일 원래 글자 ('싸펑 DLC', 사용자 2026-12-18) */ delete out.misses[key]; } }
  for (const id of testApps) if (!out.apps[id]) { try { const d = (await (await fetch(`https://store.steampowered.com/api/appdetails?appids=${id}&l=koreana`, { headers: UA })).json())?.[id]?.data;
      const art = (d?.header_image || d?.screenshots?.[0]?.path_full || '').split('?')[0]; if (d && art) out.apps[id] = { name: d.name, art }; } catch (e) { console.error('스팀 주소 그림 실패(테스트)', id, e.message); } }
  /* 위 상태 칸용 거의 정사각형 그림(스팀 hero_capsule 748x896, 상점 첫 화면 큰 추천 칸 그림) — 게임 번호마다 주소 (사용자 2026-12-18 '스팀 기준으로 테스트방에').
     주소 중간에 바뀌는 문자열이 있어 appdetails로는 못 얻음 → IStoreBrowseService 한 번에 묶어서. 대문 기본 그림 목록(_STU)의 게임도 같이 */
  { const ids = new Set(['4435490', '5245810', '5266240', '5160800', '2223980', '1091500', '8930']);
    for (const v of Object.values(out.titles)) if (v && v.appid) ids.add(String(v.appid)); for (const id of Object.keys(out.apps)) ids.add(String(id));
    out.caps = { ...(prev.caps || {}) };
    try { const q = encodeURIComponent(JSON.stringify({ ids: [...ids].map((x) => ({ appid: Number(x) })), context: { language: 'koreana', country_code: 'KR' }, data_request: { include_assets: true } }));
      const r = await (await fetch(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${q}`, { headers: UA })).json();
      for (const it of r?.response?.store_items || []) { const a = it?.assets; const f = a && (a.hero_capsule_2x || a.hero_capsule); if (it.appid && f && a.asset_url_format) out.caps[String(it.appid)] = 'https://shared.akamai.steamstatic.com/store_item_assets/' + a.asset_url_format.replace('${FILENAME}', f).split('?')[0]; }
    } catch (e) { console.error('정사각형 그림 못 받음', e.message); } }
  if (JSON.stringify({ apps: prev.apps || {}, titles: prev.titles, misses: prev.misses, caps: prev.caps || {} }) === JSON.stringify(out)) { console.log('변경 없음'); return; }
  writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), ...out }, null, 1) + '\n');
  console.log(`scheduleArt: 찾음 ${Object.keys(out.titles).length}개, 못 찾음 ${Object.keys(out.misses).length}개`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();

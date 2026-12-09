// 일정표 바로잡기 데이터 (GitHub Actions에서 10분마다, Node 20, 설치할 것 없음) — 2026-12-09
// 실제 방송이 카페 일정표와 다를 때 대문이 알 수 있게 두 가지를 낸다. 일정표 데이터 자체는 바꾸지 않는다.
//  1) notices: 하구가 공지사항·방송 일정표 게시판에 쓴 글(주간 일정표 글은 빼고)의 제목과 앞부분을 읽어
//     오늘·앞으로 날짜의 휴방(off)이나 일정 변경(change)을 찾는다. 네이버 로그인 없이 공개 목록 API만 씀.
//  2) overrides: 사람이 직접 적는 파일(main 브랜치의 overrides.json)을 그대로 옮긴다. 대문에서 일정표·notices보다 우선.
// 결과: schedule-fix.json → { updatedAt, today, notices: [...], overrides: {...} }
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const CAFE_ID = 31662361;
const OWNER_KEY = 'QSoUUjWzR1nnJuuv9s4kj4VS3bfNmQp2SDAd6uUyTQk'; // 조하구 회원 고유값 (B 공개 코드에 있는 값)
const MENUS = [[4, '공지사항'], [16, '방송 일정표']];
const LOOKBACK_DAYS = 14; // 이보다 오래된 글은 읽지 않음
const OUT_DIR = process.env.OUT_DIR ? pathToFileURL(resolve(process.env.OUT_DIR) + '/') : new URL('../data/', import.meta.url);
const OUT = new URL('schedule-fix.json', OUT_DIR);
const OVERRIDES = process.env.OVERRIDES || new URL('../overrides.json', import.meta.url);
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'application/json',
  Referer: 'https://cafe.naver.com/',
};
const KST = 9 * 3600e3;
const kstDate = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

// ---------- 글 하나 읽기 ----------
// 뒤집는 말: '휴방 아니에요', '휴방 없이', '휴방 취소', '안 쉬어요' → 휴방이 아님 (원래 휴방이던 날에 방송하면 change)
const NOT_OFF = /휴방\s*(?:은\s*)?(?:아니|아닙|아님|아냐|아녜|없이|없어|없습|없음|취소|철회)|안\s*쉬|쉬지\s*않|휴방\s*안\s*해/;
const OFF = /휴방|쉬어\s*가|쉬어요|쉬어용|쉽니다|쉬겠|쉴게|쉴께|방송\s*(?:은\s*)?(?:없|쉽|쉬)|(?:방송\s*)?못\s*(?:킬|켜|키|할)/;
const CHANGE = /일정\s*변경|시간\s*변경|방송\s*시간\s*변경|변경\s*(?:안내|공지|사항)|미뤄|미룰|미루|연기|늦게\s*(?:킬|켜|키)|늦어질|늦을|당겨|앞당/;
const GENERIC = /방송\s*공지|공지\s*안내|긴급\s*공지|방송\s*안내/; // 제목만으론 모를 때 본문 앞부분을 봄

// 제목(+앞부분)에서 날짜들을 찾는다. 못 찾으면 글 쓴 날로 본다(공지는 대부분 그날 얘기)
function datesOf(text, postedYmd) {
  const [py, pm] = postedYmd.split('-').map(Number);
  const ymd = (m, d) => {
    let y = py;
    if (m < pm - 6) y += 1; // 12월에 쓴 '1월 3일'
    else if (m > pm + 6) y -= 1;
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCMonth() === m - 1 ? t.toISOString().slice(0, 10) : null;
  };
  const out = [];
  // 12월 10일 ~ 12일 / 12월 10일~12월 12일 / 12/10~12/12
  let m;
  const range = /(\d{1,2})\s*월\s*(\d{1,2})\s*일?\s*[~～\-–]\s*(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일|(\d{1,2})\s*\/\s*(\d{1,2})\s*[~～\-–]\s*(?:(\d{1,2})\s*\/\s*)?(\d{1,2})(?!\d)/g;
  while ((m = range.exec(text))) {
    const a = m[1] ? ymd(+m[1], +m[2]) : ymd(+m[5], +m[6]);
    const b = m[1] ? ymd(+(m[3] || m[1]), +m[4]) : ymd(+(m[7] || m[5]), +m[8]);
    if (a && b && a <= b && (Date.parse(b) - Date.parse(a)) / 864e5 <= 14) for (let d = a; d <= b; d = addDays(d, 1)) out.push(d);
  }
  const rest = text.replace(range, ' ');
  for (const x of rest.matchAll(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) { const d = ymd(+x[1], +x[2]); if (d) out.push(d); }
  for (const x of rest.matchAll(/(?<![\d.])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/g)) { const d = ymd(+x[1], +x[2]); if (d) out.push(d); }
  if (!out.length) for (const x of rest.matchAll(/(?<![\d월])(\d{1,2})\s*일\s*(?:은|는|에|\(|[월화수목금토일]요일|방송|휴방|$)/g)) { const d = ymd(pm, +x[1]); if (d) out.push(d); }
  if (!out.length) {
    if (/모레/.test(text)) out.push(addDays(postedYmd, 2));
    else if (/내일/.test(text)) out.push(addDays(postedYmd, 1));
    else out.push(postedYmd); // '오늘', '금일', 날짜 없음
  }
  return [...new Set(out)];
}

export function readPost(title, summary, postedMs) {
  const t = String(title || '');
  if (/일정표|시간표/.test(t)) return []; // 주간 일정표 글은 일정 자체라서 여기서 안 봄
  const posted = kstDate(postedMs);
  let kind = null; let from = t;
  if (NOT_OFF.test(t)) kind = 'change';
  else if (OFF.test(t)) kind = 'off';
  else if (CHANGE.test(t)) kind = 'change';
  else if (GENERIC.test(t)) {
    // 제목이 '방송 공지' 같은 것뿐이면 본문 첫 두 문장만 본다. 다른 날 얘기('내일 휴방때 병원')가 섞이기 쉬워서 off로 단정하지 않고 change로
    const head = String(summary || '').split(/(?<=[.!?…~])\s+|\n/).slice(0, 2).join(' ').slice(0, 160);
    if (!/내일|다음\s*주|모레/.test(head) && !NOT_OFF.test(head) && (OFF.test(head) || CHANGE.test(head))) { kind = 'change'; from = t + ' ' + head; }
  }
  if (!kind) return [];
  return datesOf(from, posted).map((date) => ({ date, kind }));
}

// ---------- 실행 ----------
async function main() {
const now = process.env.NOW ? Date.parse(process.env.NOW) : Date.now();
const today = kstDate(now);
const since = now - LOOKBACK_DAYS * 864e5;
const notices = [];
for (const [menuId, menu] of MENUS) {
  const url = `https://apis.naver.com/cafe-web/cafe-boardlist-api/v1/cafes/${CAFE_ID}/menus/${menuId}/articles?page=1&pageSize=50&sortBy=TIME`;
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const list = ((await r.json())?.result?.articleList || []).filter((x) => x.type === 'ARTICLE').map((x) => x.item);
  for (const a of list) {
    if (a.writerInfo?.memberKey !== OWNER_KEY) continue;
    if (!process.env.ALL && a.writeDateTimestamp < since) continue;
    for (const hit of readPost(a.subject, a.summary, a.writeDateTimestamp)) {
      if (!process.env.ALL && hit.date < today) continue; // 지난 날짜는 뺌
      notices.push({ ...hit, title: a.subject, articleId: a.articleId, menu, postedAt: a.writeDateTimestamp });
    }
  }
}
// 같은 날에 글이 여러 개면 나중 글이 이김 (먼저 휴방 → 나중에 '휴방 취소')
notices.sort((a, b) => a.date.localeCompare(b.date) || a.postedAt - b.postedAt);
const byDate = new Map(); for (const n of notices) byDate.set(n.date, n);
const finalNotices = [...byDate.values()];

// 사람이 고치는 파일: { "2026-12-10": { "off": true } } / { "2026-12-10": { "title": "..." } } (note 칸은 메모용)
let overrides = {};
try {
  const raw = existsSync(OVERRIDES) ? JSON.parse(readFileSync(OVERRIDES, 'utf8')) : {};
  for (const [d, v] of Object.entries(raw)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !v || typeof v !== 'object') continue;
    const o = {};
    if (typeof v.off === 'boolean') o.off = v.off;
    if (typeof v.title === 'string' && v.title.trim()) o.title = v.title.trim();
    if (typeof v.time === 'string' && v.time.trim()) o.time = v.time.trim();
    if (typeof v.note === 'string' && v.note.trim()) o.note = v.note.trim();
    if (Object.keys(o).length) overrides[d] = o;
  }
} catch (e) { console.error('overrides.json 읽기 실패 — 비워 둠:', e.message); overrides = {}; }

if (process.env.ALL) { for (const n of notices) console.log(n.date, n.kind, n.title); return; }

mkdirSync(OUT_DIR, { recursive: true });
const body = { notices: finalNotices, overrides };
if (existsSync(OUT)) {
  try { const p = JSON.parse(readFileSync(OUT, 'utf8')); if (p.today === today && JSON.stringify({ notices: p.notices, overrides: p.overrides }) === JSON.stringify(body)) { console.log('변경 없음'); return; } } catch {}
}
writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), today, ...body }, null, 1) + '\n');
console.log(`notices ${finalNotices.length}개, overrides ${Object.keys(overrides).length}개 저장`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();

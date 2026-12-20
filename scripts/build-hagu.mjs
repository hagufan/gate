// 하구 글 수집기 (GitHub Actions에서 10분마다 실행, Node 20, 설치할 것 없음)
// B(johagu-gate)의 api/_core.js 와 같은 네이버 카페 공개 목록 API를 쓴다. 로그인·비밀번호 없음.
// 결과: data/hagu.json  →  { updatedAt, hagu: [ {id,title,menu,at,comments,img}, ... ], schedText: { "<글 번호>": [본문 줄, ...] } }
// schedText: 최근 주간 일정표 글 2개의 본문 줄 전체. B 서버는 한마디(notes)를 목록 요약(약 460자에서 잘림)에서 6줄까지만 가져와서
//   끝인사 줄이 빠진다 (2026-12-14 '항상 봐주셔서 감사해용~'). 대문은 B의 첫 한마디 줄을 이 본문에서 찾아 그 뒤를 다 쓴다.
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';

const CAFE_ID = 31662361;                                   // cafe.naver.com/johagu
const OWNER_KEY = 'QSoUUjWzR1nnJuuv9s4kj4VS3bfNmQp2SDAd6uUyTQk'; // 조하구 회원 고유값 (B 코드에 공개된 값, 닉네임이 바뀌어도 그대로)
const MENUS = [ // [메뉴 id, 이름(B와 같은 글자), 읽을 글 수]
  [4, '공지사항', 50],
  [16, '방송 일정표', 30],
  [5, '일기장', 50],
];
const MAX = 20;
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
// OUT_DIR 환경 변수가 있으면 그 폴더에 쓴다 (Actions에서는 data 브랜치를 꺼낸 폴더)
// 쇼츠 목록도 여기서 같이 만듦 (워크플로 파일을 바꾸려면 GitHub 추가 권한이 필요해서, 2026-12-21). 실패해도 하구 글은 계속
try { (await import('node:child_process')).execFileSync(process.execPath, [(await import('node:url')).fileURLToPath(new URL('./build-shorts.mjs', import.meta.url))], { stdio: 'inherit', env: process.env }); } catch (e) { console.log('쇼츠 실패', e.message); }
const OUT_DIR = process.env.OUT_DIR ? pathToFileURL(resolve(process.env.OUT_DIR) + '/') : new URL('../data/', import.meta.url);
const OUT = new URL('hagu.json', OUT_DIR);

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'application/json',
  Referer: 'https://cafe.naver.com/',
};

async function board(menuId, size) {
  const url = `https://apis.naver.com/cafe-web/cafe-boardlist-api/v1/cafes/${CAFE_ID}/menus/${menuId}/articles?page=1&pageSize=${size}&sortBy=TIME`;
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const j = await r.json();
  return (j?.result?.articleList || []).filter((x) => x.type === 'ARTICLE').map((x) => x.item);
}

const lists = await Promise.all(MENUS.map(([id, , n]) => board(id, n)));
let all = [];
MENUS.forEach(([, menu], i) => {
  for (const a of lists[i]) {
    if (a.writerInfo?.memberKey !== OWNER_KEY) continue;
    all.push({ id: a.articleId, title: a.subject, menu, at: a.writeDateTimestamp, comments: a.commentCount ?? 0, img: a.representImage ? a.representImage.split('?')[0] : null });
  }
});
// 같은 글이 두 게시판에 잡히면 하나만
all = [...new Map(all.map((x) => [x.id, x])).values()].sort((a, b) => b.at - a.at);
let hagu = all.slice(0, MAX);
// 세 게시판이 다 보이게: 어떤 게시판의 최신 글이 빠졌으면 맨 끝 글과 바꾼다
for (const [, menu] of MENUS) {
  if (hagu.some((x) => x.menu === menu)) continue;
  const latest = all.find((x) => x.menu === menu);
  if (latest) { hagu[hagu.length - 1] = latest; hagu.sort((a, b) => b.at - a.at); }
}
if (hagu.length < 3) throw new Error(`하구 글이 너무 적음 (${hagu.length}) — API가 바뀌었을 수 있음. 이전 파일을 그대로 둠`);

// 게시판별 최근 20개 (대문 하구 글의 [공지][일기장] 작은 탭용, 2026-12-20 '공지 왜 이렇게 적어'). hagu(전체 20개)와 따로 둠
const BOARD_N = 20;
const boards = {};
for (const [, menu] of MENUS.filter(([id]) => id !== 16)) boards[menu] = all.filter((x) => x.menu === menu).slice(0, BOARD_N);
// 카페 게시판 맨 위 고정 공지 (작성자 상관없이 카페가 고정한 그대로, 2026-12-20). 못 읽으면 빈 배열 → 대문은 예전 방식
let pinned = [];
try {
  const r = await fetch(`https://apis.naver.com/cafe-web/cafe-boardlist-api/v1/cafes/${CAFE_ID}/notices/menus/4`, { headers: HEADERS });
  if (r.ok) pinned = ((await r.json())?.result?.articleList || []).map((x) => x.item).filter(Boolean).slice(0, 6)
    .map((a) => ({ id: a.articleId, title: a.subject, menu: '공지사항', at: a.writeDateTimestamp, comments: a.commentCount ?? 0, img: a.representImage ? a.representImage.split('?')[0] : null }));
} catch {}
// 주간 일정표 글 본문 (한마디 전체를 위해). 못 읽으면 그 글은 빼고 넘어감
const htmlLines = (h) => String(h || '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|span)>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;|\u200b/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
const schedText = {};
for (const a of lists[MENUS.findIndex(([id]) => id === 16)].filter((x) => x.writerInfo?.memberKey === OWNER_KEY && /일정표|시간표/.test(x.subject || '')).slice(0, 2)) {
  try {
    const r = await fetch(`https://apis.naver.com/cafe-web/cafe-articleapi/v2.1/cafes/${CAFE_ID}/articles/${a.articleId}?useCafeId=true`, { headers: HEADERS });
    if (!r.ok) continue;
    const L = htmlLines((await r.json())?.result?.article?.contentHtml);
    if (L.length) schedText[a.articleId] = L.slice(0, 80).map((x) => x.slice(0, 300));
  } catch {}
}

// 글 목록이 그대로면 파일을 안 바꾼다 (쓸데없는 커밋 방지)
mkdirSync(OUT_DIR, { recursive: true });
if (existsSync(OUT)) {
  try { const p = JSON.parse(readFileSync(OUT, 'utf8')); if (JSON.stringify(p.hagu) === JSON.stringify(hagu) && JSON.stringify(p.schedText || {}) === JSON.stringify(schedText) && JSON.stringify(p.boards || {}) === JSON.stringify(boards) && JSON.stringify(p.pinned || []) === JSON.stringify(pinned)) { console.log('변경 없음'); process.exit(0); } } catch {}
}
writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), count: hagu.length, hagu, boards, pinned, schedText }, null, 1) + '\n');
console.log(`hagu ${hagu.length}개 저장 (공지 ${hagu.filter((x) => x.menu === '공지사항').length} / 일정표 ${hagu.filter((x) => x.menu === '방송 일정표').length} / 일기장 ${hagu.filter((x) => x.menu === '일기장').length})`);

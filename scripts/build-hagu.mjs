// 하구 글 수집기 (GitHub Actions에서 10분마다 실행, Node 20, 설치할 것 없음)
// B(johagu-gate)의 api/_core.js 와 같은 네이버 카페 공개 목록 API를 쓴다. 로그인·비밀번호 없음.
// 결과: data/hagu.json  →  { updatedAt, hagu: [ {id,title,menu,at,comments,img}, ... ] }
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

// 글 목록이 그대로면 파일을 안 바꾼다 (쓸데없는 커밋 방지)
mkdirSync(OUT_DIR, { recursive: true });
if (existsSync(OUT)) {
  try { if (JSON.stringify(JSON.parse(readFileSync(OUT, 'utf8')).hagu) === JSON.stringify(hagu)) { console.log('변경 없음'); process.exit(0); } } catch {}
}
writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), count: hagu.length, hagu }, null, 1) + '\n');
console.log(`hagu ${hagu.length}개 저장 (공지 ${hagu.filter((x) => x.menu === '공지사항').length} / 일정표 ${hagu.filter((x) => x.menu === '방송 일정표').length} / 일기장 ${hagu.filter((x) => x.menu === '일기장').length})`);

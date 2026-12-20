// 카페 글 하나를 읽어 data 브랜치 drafts/<글번호>.json 으로 저장 (스페셜 관리 창 '카페 글로 초안 채우기', 2026-12-21)
// 네이버 카페 글 API는 로그인 없이 읽히지만 브라우저에서는 막혀(CORS) 있어서 Actions가 대신 읽는다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const CAFE_ID = 31662361;
const id = String(process.env.ARTICLE_ID || '').replace(/\D/g, '');
if (!id) { console.error('ARTICLE_ID 없음'); process.exit(1); }
const OUT = resolve(process.env.OUT_DIR || 'data', 'drafts');
const url = `https://apis.naver.com/cafe-web/cafe-articleapi/v2.1/cafes/${CAFE_ID}/articles/${id}?useCafeId=true`;
const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', Accept: 'application/json', Referer: 'https://cafe.naver.com/' } });
let out;
if (!r.ok) out = { id: +id, ok: false, error: `글을 못 읽었어요 (${r.status}). 회원만 보는 글이거나 지워진 글일 수 있어요.` };
else {
  const a = (await r.json())?.result?.article || {};
  if (!a.contentHtml) out = { id: +id, ok: false, error: '글 본문이 비어 있어요. 회원만 보는 글일 수 있어요.' };
  else out = { id: +id, ok: true, subject: a.subject || '', menu: a.menu?.name || '', writeDate: a.writeDate || 0, contentHtml: a.contentHtml };
}
out.fetchedAt = Date.now();
mkdirSync(OUT, { recursive: true });
writeFileSync(resolve(OUT, `${id}.json`), JSON.stringify(out));
console.log(out.ok ? `읽음: ${out.subject}` : out.error);

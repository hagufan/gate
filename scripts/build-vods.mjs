// 치지직 다시보기 목록 수집기 (GitHub Actions에서 hagu.json과 같이 10분마다 실행, Node 20, 설치할 것 없음)
// B(johagu-gate) /api/gate 의 vods 는 최신 3개뿐이라, 달력의 지난 방송 날(streamLog)마다 썸네일을 붙일 수 있게 다시보기 전부를 준다.
// 결과: vods.json → { updatedAt, count, vods: [ {no,title,publishedAt,duration,thumb,adult}, ... ] } (최신 먼저)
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

const vods = list.filter((v) => v.videoType === 'REPLAY').map((v) => ({
  no: v.videoNo,
  title: v.videoTitle,
  publishedAt: chzzkMs(v.publishDate),
  duration: v.duration,
  thumb: v.thumbnailImageUrl || prevThumb.get(v.videoNo) || null,
  adult: !!v.adult,
}));
if (!vods.length) throw new Error('다시보기가 0개 — API가 바뀌었을 수 있음. 이전 파일을 그대로 둠');

mkdirSync(OUT_DIR, { recursive: true });
if (JSON.stringify(prev) === JSON.stringify(vods)) { console.log('변경 없음'); process.exit(0); }
writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), count: vods.length, vods }, null, 1) + '\n');
console.log(`vods ${vods.length}개 저장 (썸네일 없음 ${vods.filter((v) => !v.thumb).length}개, 연령 제한 ${vods.filter((v) => v.adult).length}개)`);

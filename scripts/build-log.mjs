// 방송 기록 쌓기 (hagu-data 자동 실행에서 build-vods.mjs 다음에 같이 돌린다. Node 20, 설치할 것 없음)
// 왜: 연말 돌아보기에 쓸 기록은 그때그때 적어 두지 않으면 나중에 구할 수 없다.
//   - /api/gate 는 마지막 방송 하나만 기억한다 → 다시보기가 안 올라온 방송은 다음 방송을 켜는 순간 사라진다
//   - 다시보기에는 카테고리가 하나뿐이다(64개 중 55개가 talk) → 방송 중에 게임을 바꾼 시각은 여기서만 남는다
//   - 시청자 수와 팔로워 수는 지금 값만 나온다
//   - vods.json 은 치지직 목록을 그대로 덮어쓴다 → 치지직이 지운 다시보기는 같이 사라진다. 여기에는 남긴다
// 결과: log.json → { updatedAt, streams:[ {d,open,close,dur,no,title,seg:[{t,cat,title}],peak,peakAt,sum,n} ], fans:{ '2027-01-01': 11169 } }
//   d 한국 날짜(새벽 6시 전에 켠 방송은 전날) / open·close 켜고 끈 시각(ms) / dur 방송 길이(초) / no 다시보기 번호
//   seg 카테고리나 방제가 바뀐 때마다 한 줄 / peak 본 것 중 가장 많은 시청자, sum÷n 평균. 자동 실행이 돌 때만 보므로(50분쯤마다) 정확한 최고는 아니다
//   fans 그날 마지막으로 본 팔로워 수
// 2027-01-01부터 우리 서버(hagu-live, 1분마다 치지직을 읽음)의 기록을 먼저 쓴다. 켠 직후부터 지켜본 방송은 그 기록이 정확하다.
//   seg 에 name(카테고리 한국어 이름)이 더 붙는다. 그 서버가 멈추면 전처럼 /api/gate 로 적는다
// 한 번 적은 방송은 지우지 않는다. 값이 비어 있을 때만 채운다
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const API = 'https://johagu-gate.vercel.app/api/gate';
const OURS = 'https://hagu-live.hagu-cafe.workers.dev/log';
const OUT_DIR = process.env.OUT_DIR ? pathToFileURL(resolve(process.env.OUT_DIR) + '/') : new URL('../data/', import.meta.url);
const OUT = new URL('log.json', OUT_DIR), VODS = new URL('vods.json', OUT_DIR);
const NOW = +process.env.NOW || Date.now(); // 시험할 때만 넣는다. GATE_FILE, OURS_FILE 도 같다
const read = (u, d) => { if (!existsSync(u)) return d; try { return JSON.parse(readFileSync(u, 'utf8')); } catch (e) { throw new Error('읽을 수 없는 파일 ' + u + ' (덮어쓰지 않고 멈춤): ' + e.message); } };
const kst = (ms, back = 0) => new Date(ms + (9 - back) * 3600e3).toISOString().slice(0, 10);
const dayOf = (ms) => kst(ms, 6);
const NEAR = 20 * 60e3; // 같은 방송으로 볼 시작 시각 차이

const old = read(OUT, {}), S = (old.streams || []).map((s) => ({ ...s, seg: s.seg || [] })), fans = { ...(old.fans || {}) };
const find = (open, no) => S.find((s) => no && s.no === no) || S.find((s) => Math.abs(s.open - open) < NEAR);
const add = (open) => { const s = { d: dayOf(open), open, close: 0, dur: 0, no: 0, title: '', seg: [], peak: 0, peakAt: 0, sum: 0, n: 0 }; S.push(s); return s; };

// 0. 우리 서버의 기록
let w = null;
try {
  w = process.env.OURS_FILE ? JSON.parse(readFileSync(process.env.OURS_FILE, 'utf8')) : await (async () => { const r = await fetch(OURS, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(r.status); return r.json(); })();
} catch (e) { console.error('우리 서버 기록을 못 읽음, 전처럼 적는다:', e.message); }
const fresh = w && NOW - w.at < 10 * 60e3, done = new Set();   // done: 우리 기록으로 적은 방송. 아래 1번이 또 더하지 않게
for (const x of (w && w.streams) || []) {
  if (x.from - x.open > 5 * 60e3 || !(x.close || fresh)) continue;   // 중간부터 본 방송, 보다가 멈춘 방송은 전 방식대로
  const s = find(x.open) || add(x.open);
  if (x.n >= s.n) Object.assign(s, { seg: x.seg, peak: x.peak, peakAt: x.peakAt, sum: x.sum, n: x.n });
  if (x.title) s.title = x.title;
  s.close = x.close; if (!s.no) s.dur = x.dur;
  done.add(s);
}
// 1. 지금 방송(또는 마지막 방송)
let g = null;
try {
  g = process.env.GATE_FILE ? JSON.parse(readFileSync(process.env.GATE_FILE, 'utf8')) : await (async () => { const r = await fetch(API, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(r.status); return r.json(); })();
} catch (e) { console.error('방송 상태를 못 읽음, 다시보기만 적는다:', e.message); }
const l = g && g.live;
if (l && l.openedAt && !done.has(find(l.openedAt))) {
  const s = find(l.openedAt) || add(l.openedAt);
  if (l.on) {
    const cat = l.category || '', title = (l.title || '').trim(), p = s.seg[s.seg.length - 1];
    if (!p || p.cat !== cat || p.title !== title) s.seg.push({ t: s.seg.length ? NOW : l.openedAt, cat, title });
    if (title) s.title = title;
    if (l.viewers > 0) { s.sum += l.viewers; s.n++; if (l.viewers > s.peak) { s.peak = l.viewers; s.peakAt = NOW; } }
    s.close = 0;
  } else {
    if (l.closedAt > l.openedAt) { s.close = l.closedAt; if (!s.dur) s.dur = Math.round((l.closedAt - l.openedAt) / 1000); }
    if (!s.title) s.title = (l.title || '').trim();
    if (!s.seg.length && l.category) s.seg.push({ t: l.openedAt, cat: l.category, title: s.title });
  }
}
// 2. 다시보기: 번호와 정확한 길이. 치지직에서 지워져도 여기 적힌 것은 남는다
for (const v of (read(VODS, {}).vods || [])) {
  const open = v.start || (v.publishedAt - v.duration * 1000);
  if (!open) continue;
  const s = find(open, v.no) || add(open);
  if (s.no && s.no !== v.no) { // 한 방송이 다시보기 여러 개로 나뉜 날: 번호가 다르면 따로 적는다
    if (!S.some((x) => x.no === v.no)) { const e = add(open); e.no = v.no; e.dur = v.duration; e.close = open + v.duration * 1000; e.title = v.title; if (v.cat) e.seg.push({ t: open, cat: v.cat, title: v.title }); }
    continue;
  }
  s.no = v.no; s.dur = v.duration; if (!s.close) s.close = open + v.duration * 1000; if (!s.title) s.title = v.title;
  if (!s.seg.length && v.cat) s.seg.push({ t: open, cat: v.cat, title: v.title });
}
// 3. 팔로워
Object.assign(fans, (w && w.fans) || {});
const f = g && g.channel && g.channel.followers;
if (f > 0 && !(fresh && fans[kst(NOW)])) fans[kst(NOW)] = f;

S.sort((a, b) => b.open - a.open);
const next = { streams: S, fans };
if (JSON.stringify({ streams: old.streams || [], fans: old.fans || {} }) === JSON.stringify(next)) { console.log('변경 없음'); process.exit(0); }
if (S.length < (old.streams || []).length) throw new Error('방송 수가 줄었음, 저장하지 않음');
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT, JSON.stringify({ updatedAt: new Date(NOW).toISOString(), ...next }, null, 1) + '\n');
console.log(`log ${S.length}개 저장 (다시보기 없는 방송 ${S.filter((s) => !s.no && s.close).length}개)`);

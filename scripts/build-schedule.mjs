// 일정표 데이터 (Node 20, 설치할 것 없음) — 2026-12-31
// 인터넷에 접속하지 않는다: build-hagu.mjs 가 받아 둔 hagu.json 의 schedText(일정표 글 본문)만 읽는다.
// 결과: schedule.json → { updatedAt, latest: { articleId, start, end, defaultTime, notes, days }, dayPlan: { "날짜": 제목 }, off: [날짜] }
// dayPlan·off 는 쌓인다. 새 글에 있는 날은 새 글이 이기고, 없는 날은 전 것을 그대로 둔다. 읽지 못한 글은 건너뛰고 전 것을 지킨다.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const DOW = '일월화수목금토';
const DAY = 864e5;
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const LINE = /^\s*(\d{1,2})\s*일?\s*[.(]?\s*([월화수목금토일])\s*(?:요일)?\s*[).:]?\s+(.+?)\s*$/;

// 본문 줄 → 한 주. at(올린 시각, ms)과 가장 가까우면서 날짜·요일이 모두 맞는 날을 찾는다(달 넘어가는 주도 됨)
export function parseWeek(lines, at) {
  const days = [], notes = [];
  let defaultTime = null, prev = null;
  const base = Date.parse(ymd(at + 9 * 36e5) + 'T00:00:00Z');
  for (const raw of lines) {
    const l = String(raw).trim();
    if (!l) continue;
    const tm = l.match(/^방송\s*시간\s*[:：]\s*(.+)$/);
    if (tm) { defaultTime = tm[1].trim(); continue; }
    const m = l.match(LINE);
    let hit = null;
    if (m) {
      const from = prev === null ? base - 45 * DAY : prev + DAY; // 올린 시각을 모르는 지난 글도 찾게 넉넉히
      const n = prev === null ? 60 : 7;
      const c = [];
      for (let i = 0; i < n; i++) {
        const t = from + i * DAY, d = new Date(t);
        if (d.getUTCDate() === +m[1] && DOW[d.getUTCDay()] === m[2]) c.push(t);
      }
      c.sort((a, b) => Math.abs(a - base) - Math.abs(b - base));
      hit = c[0] ?? null;
    }
    if (hit === null) { if (days.length) notes.push(l); continue; }
    prev = hit;
    const off = /^@?\s*휴\s*방\s*@?$/.test(m[3]);
    days.push({ date: ymd(hit), dow: m[2], title: off ? '휴방' : m[3], off });
  }
  if (days.length < 3) return null; // 일정표로 보기 어려우면 쓰지 않는다
  return { start: days[0].date, end: days.at(-1).date, defaultTime, notes, days };
}

export function build(hagu, old = {}) {
  const at = Object.fromEntries((hagu.hagu || []).map((a) => [a.id, a.at]));
  const dayPlan = { ...(old.dayPlan || {}) }, off = new Set(old.off || []);
  let latest = old.latest || null;
  for (const id of Object.keys(hagu.schedText || {}).sort((a, b) => a - b)) {
    const w = parseWeek(hagu.schedText[id], at[id] || old.at?.[id] || Date.parse(hagu.updatedAt));
    if (!w) { console.warn('일정표로 읽지 못함:', id); continue; }
    for (const d of w.days) {
      if (d.off) { off.add(d.date); delete dayPlan[d.date]; } else { dayPlan[d.date] = d.title; off.delete(d.date); }
    }
    if (!latest || w.start >= latest.start) latest = { articleId: +id, ...w };
  }
  const sorted = Object.fromEntries(Object.entries(dayPlan).sort(([a], [b]) => (a < b ? -1 : 1)));
  return { updatedAt: new Date().toISOString(), latest, dayPlan: sorted, off: [...off].sort() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.env.OUT_DIR ? pathToFileURL(resolve(process.env.OUT_DIR) + '/') : new URL('../data/', import.meta.url);
  const out = new URL('schedule.json', dir);
  const old = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
  const res = build(JSON.parse(readFileSync(new URL('hagu.json', dir), 'utf8')), old);
  const same = (a) => JSON.stringify([a.latest, a.dayPlan, a.off]);
  if (same(old) === same(res)) console.log('바뀐 것 없음');
  else { writeFileSync(out, JSON.stringify(res, null, 1) + '\n'); console.log('일정', Object.keys(res.dayPlan).length, '일 / 최근 주', res.latest?.start, '~', res.latest?.end); }
}

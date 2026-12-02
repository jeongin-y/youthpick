// 온통청년 API에서 청년정책을 받아 서울·전국 정책만 data/raw/yc-<정책번호>.txt 로 저장한다.
// 그다음 `npm run extract`가 바뀐 공고만 AI로 구조화한다.
//
//   npm run collect -- --inspect      첫 페이지만 받아서 필드 이름과 예시 값 출력 (저장 안 함)
//   npm run collect -- --limit 30     서울·전국 정책 중 30건만 저장 (MVP)
//   npm run collect                   전체 수집
//
// 원본 응답은 data/source/youthcenter.json 에 남긴다 (커밋 안 함).

import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ENDPOINT,
  readPage,
  regionScope,
  toNoticeText,
  fileIdFor,
  pick,
  applyStatus,
  todayKst,
  collectRank,
} from '../src/youthcenter.js';

const RAW_DIR = 'data/raw';
const SOURCE_FILE = 'data/source/youthcenter.json';
const PAGE_SIZE = 100;
const DELAY_MS = 1000; // 연속 호출 시 403이 난다는 사례가 있어 1초 간격

const argv = process.argv.slice(2);
const INSPECT = argv.includes('--inspect');
const limitIdx = argv.indexOf('--limit');
const LIMIT = limitIdx >= 0 ? Number(argv[limitIdx + 1]) : Infinity;
const KEY = process.env.YOUTHCENTER_API_KEY;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(pageNum) {
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({ apiKeyNm: KEY, pageNum, pageSize: PAGE_SIZE, rtnType: 'json' });
  const res = await fetch(url);
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`);
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error(`JSON이 아닌 응답: ${body.slice(0, 300)}`);
  }
  const page = readPage(json);
  if (!page) throw new Error(`예상과 다른 응답 구조. 최상위 키: ${Object.keys(json).join(', ')}\n${body.slice(0, 500)}`);
  return { json, ...page };
}

async function main() {
  if (!KEY) {
    console.error('YOUTHCENTER_API_KEY가 없습니다. .env에 온통청년 API 키를 넣어주세요.');
    process.exitCode = 1;
    return;
  }

  const first = await fetchPage(1);
  console.log(`전체 정책 ${first.total ?? '?'}건, 1페이지 ${first.list.length}건`);

  if (INSPECT) {
    const sample = first.list[0] ?? {};
    console.log('\n필드 목록 (예시 값):');
    for (const [k, v] of Object.entries(sample)) console.log(`  ${k}: ${String(v).slice(0, 60).replace(/\s+/g, ' ')}`);
    console.log('\n지역 판정:', first.list.slice(0, 10).map((it) => `${pick(it, 'title')} → ${regionScope(it)}`).join('\n  '));
    return;
  }

  const all = [...first.list];
  const pages = first.total ? Math.ceil(first.total / PAGE_SIZE) : 1;
  for (let p = 2; p <= pages; p++) {
    await sleep(DELAY_MS);
    const { list } = await fetchPage(p);
    all.push(...list);
    process.stdout.write(`\r${p}/${pages} 페이지`);
  }
  if (pages > 1) process.stdout.write('\n');

  await mkdir(path.dirname(SOURCE_FILE), { recursive: true });
  await writeFile(SOURCE_FILE, JSON.stringify({ fetchedAt: new Date().toISOString(), items: all }, null, 2));

  const today = todayKst();
  const counts = { seoul: 0, national: 0, other: 0, unknown: 0 };
  const skipped = { closed: 0, participation: 0, duplicate: 0 };
  const seenTitles = new Set();
  const targets = [];
  for (const it of all) {
    const scope = regionScope(it);
    counts[scope]++;
    if ((scope !== 'seoul' && scope !== 'national') || !pick(it, 'id')) continue;
    if (applyStatus(it, today) === 'closed') {
      skipped.closed++;
      continue;
    }
    const rank = collectRank(it);
    if (rank === null) {
      skipped.participation++;
      continue;
    }
    // 같은 정책이 여러 번 등록된 경우 (예: 청년 주택드림 디딤돌 대출)
    const titleKey = pick(it, 'title').replace(/\s+/g, '');
    if (seenTitles.has(titleKey)) {
      skipped.duplicate++;
      continue;
    }
    seenTitles.add(titleKey);
    targets.push({ it, rank });
  }
  // 서울+금액 → 전국+금액 → 서울 → 전국 (같은 순위 안에서는 API 순서 유지)
  targets.sort((a, b) => a.rank - b.rank);
  const byRank = [0, 1, 2, 3].map((r) => targets.filter((t) => t.rank === r).length);
  console.log(`지역: 서울 ${counts.seoul}, 전국 ${counts.national}, 기타 ${counts.other}, 판정 불가 ${counts.unknown}`);
  console.log(
    `서울·전국 중 제외: 마감 ${skipped.closed}, 참여·기반 ${skipped.participation}, 중복 ${skipped.duplicate}` +
      ` → 후보 ${targets.length}건 (금액 있음: 서울 ${byRank[0]}, 전국 ${byRank[1]} / 금액 없음: 서울 ${byRank[2]}, 전국 ${byRank[3]})`,
  );

  await mkdir(RAW_DIR, { recursive: true });
  let written = 0;
  let unchanged = 0;
  const selected = targets.slice(0, LIMIT).map((t) => t.it);
  const keep = new Set(selected.map((it) => `${fileIdFor(it)}.txt`));

  // 이번 선정에서 빠진 온통청년 공고(마감·순위 밀림)는 지운다. 가상 공고(sample-*)는 건드리지 않는다.
  let removed = 0;
  for (const f of await readdir(RAW_DIR)) {
    if (f.startsWith('yc-') && f.endsWith('.txt') && !keep.has(f)) {
      await unlink(path.join(RAW_DIR, f));
      removed++;
    }
  }

  for (const it of selected) {
    const file = path.join(RAW_DIR, `${fileIdFor(it)}.txt`);
    const text = toNoticeText(it);
    const prev = await readFile(file, 'utf8').catch(() => null);
    if (prev === text) {
      unchanged++;
      continue;
    }
    await writeFile(file, text);
    written++;
  }
  console.log(`${RAW_DIR}/ 에 새로 쓰거나 바뀐 공고 ${written}건, 그대로 ${unchanged}건, 지운 공고 ${removed}건`);
  console.log('다음 단계: npm run extract:dry 로 확인 후 npm run extract');
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

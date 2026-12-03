// 캘린더(B) 로직. 화면과 분리된 순수 함수라서 Node 테스트로 바로 확인한다.
// 날짜는 모두 'YYYY-MM-DD' 문자열로 다루고, "오늘"은 한국 시간 기준이다.

const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');

// 'YYYY-MM-DD' 형식의 실제 있는 날짜만 통과시킨다 (2026-02-30 같은 값은 null).
export function parseDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return toDateString(t) === value ? value : null;
}

const toTime = (date) => Date.parse(`${date}T00:00:00Z`);
function toDateString(time) {
  const d = new Date(time);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
export const addDays = (date, n) => toDateString(toTime(date) + n * DAY);
export const daysBetween = (from, to) => Math.round((toTime(to) - toTime(from)) / DAY);

// 기기 시간대와 상관없이 한국 날짜를 돌려준다.
export function todayKST(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

// 마감까지 남은 날. 마감 당일이 D-Day, 지나면 null.
export function dday(end, today) {
  if (!parseDate(end)) return null;
  const left = daysBetween(today, end);
  if (left < 0) return null;
  return { days: left, label: left === 0 ? 'D-Day' : `D-${left}` };
}

// 혜택 하나의 모집 상태.
//   open      모집 중 (시작일이 없거나 지났고, 마감 전)
//   upcoming  모집 예정
//   closed    마감됨
//   always    상시 모집 (period.always)
//   unknown   날짜가 하나도 없음 ("예산 소진 시 마감" 등)
export function classify(benefit, today) {
  const period = benefit?.period ?? {};
  const start = parseDate(period.start);
  const end = parseDate(period.end);
  if (period.always) return { kind: 'always', start, end, dday: null };
  if (!start && !end) return { kind: 'unknown', start, end, dday: null };
  if (end && end < today) return { kind: 'closed', start, end, dday: null };
  if (start && start > today) return { kind: 'upcoming', start, end, dday: dday(end, today) };
  return { kind: 'open', start, end, dday: dday(end, today) };
}

// 캘린더에 올릴 것(dated)과 캘린더 밖 목록으로 보낼 것을 나눈다.
// dated는 마감이 빠른 순, 마감일이 없으면 뒤로.
export function groupBenefits(benefits, today) {
  const groups = { dated: [], always: [], unknown: [], closed: [] };
  for (const benefit of benefits ?? []) {
    const status = classify(benefit, today);
    const key = status.kind === 'open' || status.kind === 'upcoming' ? 'dated' : status.kind;
    groups[key].push({ benefit, ...status });
  }
  const byEnd = (a, b) => (a.end ?? '9999').localeCompare(b.end ?? '9999') || a.benefit.title.localeCompare(b.benefit.title);
  groups.dated.sort(byEnd);
  groups.closed.sort((a, b) => (b.end ?? '').localeCompare(a.end ?? ''));
  return groups;
}

// 캘린더 막대. 날짜가 한쪽만 있으면 그날 하루짜리로 그린다.
export function toEvents(benefits, today) {
  return groupBenefits(benefits, today).dated.map(({ benefit, kind, start, end, dday: d }) => ({
    id: benefit.id,
    title: benefit.title,
    kind,
    start: start ?? end,
    end: end ?? start,
    hasStart: Boolean(start),
    hasEnd: Boolean(end),
    dday: d,
  }));
}

// 일요일부터 시작하는 주 단위 달력. 앞뒤 달 날짜도 채운다.
export function monthWeeks(year, month) {
  const first = `${year}-${pad(month)}-01`;
  const firstDow = new Date(toTime(first)).getUTCDay();
  const last = addDays(month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`, -1);
  let day = addDays(first, -firstDow);
  const weeks = [];
  while (day <= last) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)));
    day = addDays(day, 7);
  }
  return weeks;
}

// 한 주 안에서 막대 위치(1~7열)와 줄(lane)을 정한다. 겹치면 아래 줄로 내린다.
export function layoutWeek(week, events) {
  const first = week[0];
  const last = week[6];
  const bars = events
    .filter((e) => e.start <= last && e.end >= first)
    .map((e) => {
      const from = e.start < first ? first : e.start;
      const to = e.end > last ? last : e.end;
      return {
        event: e,
        col: daysBetween(first, from) + 1,
        span: daysBetween(from, to) + 1,
        startsHere: e.start >= first,
        endsHere: e.end <= last,
      };
    })
    // 주마다 같은 혜택이 같은 줄에 오도록 시작일·마감일 순으로 고정한다
    .sort((a, b) => a.event.start.localeCompare(b.event.start)
      || b.event.end.localeCompare(a.event.end) || String(a.event.id).localeCompare(String(b.event.id)));
  const laneEnds = [];
  for (const bar of bars) {
    let lane = laneEnds.findIndex((endCol) => endCol < bar.col);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = bar.col + bar.span - 1;
    bar.lane = lane;
  }
  return bars;
}

// ---------- .ics 내보내기 ----------

const icsText = (s) => String(s ?? '')
  .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// 한 줄 75바이트 제한. 한글이 중간에 잘리지 않게 글자 단위로 자른다.
function fold(line) {
  const encoder = new TextEncoder();
  const out = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // 이어지는 줄은 앞의 공백 1바이트
    if (bytes + size > limit) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

const icsDate = (date) => date.replaceAll('-', '');
function icsStamp(now) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

// 날짜가 있는 혜택만 일정으로 만든다.
//   - 모집 기간 전체를 종일 일정 하나로
//   - 마감일은 따로 종일 일정을 만들고 전날 오전 9시에 알림
// 상시 모집·날짜 없음·마감된 혜택은 넣지 않는다.
export function toIcs(benefits, { today, now = new Date(), linkOf = () => null } = {}) {
  const day = today ?? todayKST(now);
  const stamp = icsStamp(now);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//youthpick//calendar//KO',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:YoungLeap 관심 혜택', 'X-WR-TIMEZONE:Asia/Seoul',
  ];
  const included = [];
  for (const { benefit, start, end } of groupBenefits(benefits, day).dated) {
    included.push(benefit.id);
    const link = linkOf(benefit);
    const description = [benefit.summary, link && `신청·원문: ${link}`].filter(Boolean).join('\n');
    const from = start ?? end;
    const to = end ?? start;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${benefit.id}-period@youthpick`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(from)}`,
      `DTEND;VALUE=DATE:${icsDate(addDays(to, 1))}`,
      `SUMMARY:${icsText(`[모집] ${benefit.title}`)}`,
      `DESCRIPTION:${icsText(description)}`,
      ...(link ? [`URL:${icsText(link)}`] : []),
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
    if (end) {
      lines.push(
        'BEGIN:VEVENT',
        `UID:${benefit.id}-deadline@youthpick`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${icsDate(end)}`,
        `DTEND;VALUE=DATE:${icsDate(addDays(end, 1))}`,
        `SUMMARY:${icsText(`[마감] ${benefit.title}`)}`,
        `DESCRIPTION:${icsText(description)}`,
        ...(link ? [`URL:${icsText(link)}`] : []),
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15H',
        `DESCRIPTION:${icsText(`내일 마감: ${benefit.title}`)}`, 'END:VALARM',
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  return { ics: `${lines.map(fold).join('\r\n')}\r\n`, included };
}

// ---------- 관심 혜택 ----------

export const FAVORITES_KEY = 'youthpick:favorites';

// 로그인 없이 기기에 저장한다. storage는 localStorage 또는 테스트용 가짜 객체.
// 사생활 보호 모드처럼 저장이 막혀도 이번 화면에서는 동작하도록 메모리에도 들고 있는다.
export function createFavorites(storage) {
  let ids = [];
  try {
    const parsed = JSON.parse(storage?.getItem(FAVORITES_KEY) ?? '[]');
    if (Array.isArray(parsed)) ids = parsed.filter((x) => typeof x === 'string');
  } catch {
    ids = [];
  }
  const save = () => {
    try {
      storage?.setItem(FAVORITES_KEY, JSON.stringify(ids));
    } catch {
      // 저장 공간이 막혀 있으면 메모리에만 둔다
    }
  };
  return {
    list: () => [...ids],
    has: (id) => ids.includes(id),
    toggle(id) {
      ids = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
      save();
      return ids.includes(id);
    },
    remove(id) {
      ids = ids.filter((x) => x !== id);
      save();
    },
  };
}

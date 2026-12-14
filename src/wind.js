// 바람 예보 가져오기와 정리. 텔레그램과 상관없는 순수 계산 부분입니다.

// 풍력계급(보퍼트) 표. 사용자가 준 표의 m/s 범위 그대로입니다.
export const BEAUFORT = [
  { level: 0, name: "고요", min: 0 },
  { level: 1, name: "실바람", min: 0.3 },
  { level: 2, name: "남실바람", min: 1.6 },
  { level: 3, name: "산들바람", min: 3.4 },
  { level: 4, name: "건들바람", min: 5.5 },
  { level: 5, name: "흔들바람", min: 8.0 },
  { level: 6, name: "된바람", min: 10.8 },
  { level: 7, name: "센바람", min: 13.9 },
  { level: 8, name: "큰바람", min: 17.2 },
  { level: 9, name: "큰센바람", min: 20.8 },
  { level: 10, name: "노대바람", min: 24.5 },
  { level: 11, name: "왕바람", min: 28.5 },
  { level: 12, name: "싹쓸바람", min: 32.7 },
];

export function beaufort(ms) {
  // 예보값은 소수 둘째 자리까지 오므로 표처럼 소수 첫째 자리로 반올림해서 판정합니다.
  const v = Math.round((ms ?? 0) * 10) / 10;
  let b = BEAUFORT[0];
  for (const row of BEAUFORT) if (v >= row.min) b = row;
  return b;
}

// 계급별 표시. danger(기본 6) 이상은 위험.
export function emoji(level, danger = 6) {
  if (level >= danger) return "🔴";
  if (level === danger - 1) return "🟠";
  if (level === danger - 2) return "🟡";
  return "🟢";
}

const DIRS = ["북", "북북동", "북동", "동북동", "동", "동남동", "남동", "남남동", "남", "남남서", "남서", "서남서", "서", "서북서", "북서", "북북서"];
export function direction(deg) {
  if (deg == null) return "";
  return DIRS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16] + "풍";
}

export const MAX_FORECAST_DAYS = 16;

// Open-Meteo 무료 예보 API (키 없음, 비상업용 무료). 시간별 10m 풍속·풍향·돌풍, m/s, 한국 시간.
export async function fetchForecast(lat, lon, days = 7) {
  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${lat}&longitude=${lon}` +
    "&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m" +
    "&wind_speed_unit=ms&timezone=Asia%2FSeoul" +
    `&forecast_days=${Math.min(Math.max(days, 1), MAX_FORECAST_DAYS)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`예보를 가져오지 못했어요 (HTTP ${res.status})`);
  const j = await res.json();
  const h = j.hourly;
  if (!h?.time) throw new Error("예보 데이터 형식이 달라요");
  return h.time.map((time, i) => ({
    time, // "2026-12-20T15:00" (한국 시간)
    date: time.slice(0, 10),
    hour: Number(time.slice(11, 13)),
    speed: h.wind_speed_10m[i],
    dir: h.wind_direction_10m[i],
    gust: h.wind_gusts_10m[i],
  })).filter((r) => r.speed != null || r.gust != null);
}

const BLOCKS = [
  { name: "새벽", from: 0, to: 6 },
  { name: "오전", from: 6, to: 12 },
  { name: "오후", from: 12, to: 18 },
  { name: "밤", from: 18, to: 24 },
];

function peak(rows) {
  let p = null;
  for (const r of rows) if (!p || (r.gust ?? r.speed) > (p.gust ?? p.speed)) p = r;
  return p;
}

// 하루를 4개 시간대로 나눠 요약
export function summarizeDay(rows) {
  const blocks = [];
  for (const b of BLOCKS) {
    const rs = rows.filter((r) => r.hour >= b.from && r.hour < b.to);
    if (!rs.length) continue;
    const p = peak(rs);
    blocks.push({
      name: b.name,
      speed: Math.max(...rs.map((r) => r.speed ?? 0)),
      gust: Math.max(...rs.map((r) => r.gust ?? r.speed ?? 0)),
      dir: p.dir,
    });
  }
  return { blocks, peak: peak(rows) };
}

// 기간 [from, to] 안의 최대값(돌풍과 평균풍 중 큰 계급)
export function worst(rows) {
  let w = null;
  for (const r of rows) {
    const level = Math.max(beaufort(r.gust).level, beaufort(r.speed).level);
    if (!w || level > w.level || (level === w.level && (r.gust ?? 0) > (w.row.gust ?? 0))) w = { level, row: r };
  }
  return w;
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
export function dayLabel(date) {
  const [y, m, d] = date.split("-").map(Number);
  return `${m}/${d}(${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
}

const f1 = (v) => (v ?? 0).toFixed(1);

export function formatReport({ place, from, to, rows, nowHourKey }) {
  const danger = place.danger ?? 6;
  const inRange = rows.filter((r) => r.date >= from && r.date <= to && (!nowHourKey || r.time >= nowHourKey));
  const lines = [`🏕 ${place.name} 바람 예보`, `${dayLabel(from)}${to !== from ? ` ~ ${dayLabel(to)}` : ""}`, ""];
  if (!inRange.length) {
    lines.push("아직 예보 범위 밖이에요. 출발 16일 전부터 예보가 나와요.");
    return { text: lines.join("\n"), worst: null };
  }
  const w = worst(inRange);
  if (w.level >= danger) {
    lines.push(
      `⚠️ 위험: 최대 ${w.level}계급 ${beaufort(w.row.gust).name} 예상`,
      `   ${dayLabel(w.row.date)} ${w.row.hour}시, 돌풍 ${f1(w.row.gust)}m/s · 평균 ${f1(w.row.speed)}m/s, ${direction(w.row.dir)}`,
      `   (위험 기준: ${danger}계급 ${BEAUFORT[danger].min}m/s 이상)`,
      "",
    );
  } else {
    lines.push(`✅ 위험 기준(${danger}계급) 아래예요. 가장 센 때 돌풍 ${f1(w.row.gust)}m/s (${dayLabel(w.row.date)} ${w.row.hour}시)`, "");
  }
  const dates = [...new Set(inRange.map((r) => r.date))];
  for (const date of dates) {
    const { blocks } = summarizeDay(inRange.filter((r) => r.date === date));
    const dayW = worst(inRange.filter((r) => r.date === date));
    lines.push(`${emoji(dayW.level, danger)} ${dayLabel(date)} 최고 ${dayW.level}계급`);
    for (const b of blocks) {
      const lv = Math.max(beaufort(b.gust).level, beaufort(b.speed).level);
      lines.push(`  ${emoji(lv, danger)} ${b.name} 평균 ${f1(b.speed)} · 돌풍 ${f1(b.gust)}m/s ${direction(b.dir)}`);
    }
  }
  lines.push("", `🟢~${danger - 3}계급 🟡${danger - 2} 🟠${danger - 1} 🔴${danger}계급 이상(위험). 숫자는 m/s.`,"예보는 모델 계산값이라 해안 돌풍은 더 셀 수 있어요.");
  return { text: lines.join("\n"), worst: w };
}

export function windyUrl(lat, lon) {
  return `https://www.windy.com/?${lat},${lon},11`;
}

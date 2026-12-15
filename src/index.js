// Cloudflare Worker: 텔레그램에서 /wind 명령을 보내면 그때 바로 바람 예보를 답합니다.
// 자동으로 보내는 알림은 없습니다. 저장소(KV)도, 정기 실행(Cron)도 쓰지 않아요.
import { BEAUFORT, MAX_FORECAST_DAYS, fetchForecast, formatReport, windyUrl } from "./wind.js";

export const DEFAULT_PLACES = [
  // 첫 번째가 기본 위치입니다 (부산시청 부근)
  { name: "부산광역시", lat: 35.1796, lon: 129.0756 },
  // 진하해수욕장 옆 울주해양레포츠센터 부근 좌표 (/marine)
  { name: "울주해양레포츠센터", lat: 35.3836, lon: 129.3462 },
];
const DAY = 86400000;

export function kst(nowMs) {
  const d = new Date(nowMs + 9 * 3600000);
  const date = d.toISOString().slice(0, 10);
  return { date, hourKey: `${date}T${String(d.getUTCHours()).padStart(2, "0")}:00` };
}
export const addDays = (date, n) => new Date(Date.parse(date + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export function parseDate(s, today) {
  const m = String(s ?? "").match(/^(?:(\d{4})[-./])?(\d{1,2})[-./](\d{1,2})$/);
  if (!m) return null;
  const y = m[1] ? Number(m[1]) : Number(today.slice(0, 4));
  const mo = Number(m[2]), d = Number(m[3]);
  const make = (yy) => `${yy}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  let date = make(y);
  const back = new Date(date + "T00:00:00Z");
  if (isNaN(back) || back.getUTCMonth() + 1 !== mo || back.getUTCDate() !== d) return null;
  if (!m[1] && date < today) date = make(y + 1);
  return date;
}

// wrangler.toml 의 PLACES(선택)로 캠핑장을 더 넣을 수 있어요.
export function places(env) {
  let extra = [];
  try {
    extra = env.PLACES ? JSON.parse(env.PLACES) : [];
  } catch {
    extra = [];
  }
  const danger = Number(env.DANGER_LEVEL) || 6;
  return [...DEFAULT_PLACES, ...extra].map((p) => ({ danger, ...p }));
}

export function findPlace(list, q) {
  if (!q) return null;
  const s = q.replace(/\s/g, "");
  return list.find((p) => p.name.replace(/\s/g, "") === s) ?? list.find((p) => p.name.replace(/\s/g, "").includes(s));
}

// 이번 주말: 오늘이 토·일이면 이번 토~일, 아니면 다가오는 토~일
export function weekend(today) {
  const dow = new Date(today + "T00:00:00Z").getUTCDay(); // 0=일
  if (dow === 0) return { from: today, to: today };
  const sat = addDays(today, 6 - dow);
  return { from: sat, to: addDays(sat, 1) };
}

export function help(env) {
  const lv = Number(env.DANGER_LEVEL) || 6;
  return [
    "🏕 캠핑 바람 예보",
    "",
    "/wind  부산 오늘부터 7일",
    "/wind 12-20  그날 하루",
    "/wind 12-20 12-21  그 기간",
    "/wind 35.55,129.05 12-20  다른 곳 (지도에서 복사한 좌표)",
    "/marine  울주해양레포츠센터 7일",
    "/weekend  부산 이번 주말(토·일), /weekend 울주 처럼 장소도 가능",
    "/places  저장된 캠핑장",
    "",
    `풍력 ${lv}계급(${BEAUFORT[lv].name}, ${BEAUFORT[lv].min}m/s) 이상이면 위험으로 표시해요.`,
    "명령을 보낼 때만 답하고, 따로 보내는 알림은 없어요.",
  ].join("\n");
}

// "/wind 울주 12-20 12-21", "/wind 35.5, 129.0 12-20" 등을 해석
export function parseWind(text, env, today) {
  let rest = text.replace(/^\S+\s*/, "").trim();
  const list = places(env);
  let place = null;
  const coord = rest.match(/^(-?\d{1,3}\.\d+)\s*,?\s*(-?\d{1,3}\.\d+)(?:\s+|$)/);
  if (coord) {
    const lat = Number(coord[1]), lon = Number(coord[2]);
    if (lat < 33 || lat > 39 || lon < 124 || lon > 132) {
      return { error: "좌표가 한국 범위 밖이에요. 위도(33~39), 경도(124~132) 순서인지 확인해 주세요." };
    }
    place = { name: `좌표 ${lat}, ${lon}`, lat, lon, danger: Number(env.DANGER_LEVEL) || 6 };
    rest = rest.slice(coord[0].length);
  }
  const tokens = rest.split(/\s+/).filter(Boolean);
  if (!place && tokens.length && !parseDate(tokens[0], today)) {
    place = findPlace(list, tokens.shift());
    if (!place) return { error: `캠핑장을 못 찾았어요. 저장된 곳: ${list.map((p) => p.name).join(", ")}\n다른 곳은 좌표로: /wind 35.55,129.05` };
  }
  place ??= list[0];
  let from = today, to = addDays(today, 6);
  if (tokens.length) {
    from = parseDate(tokens[0], today);
    to = tokens[1] ? parseDate(tokens[1], from ?? today) : from;
    if (!from || !to) return { error: "날짜는 12-20 처럼 적어 주세요. 예: /wind 12-20 12-21" };
    if (to < from) return { error: "끝날이 시작일보다 앞이에요." };
  }
  if (daysBetween(today, from) >= MAX_FORECAST_DAYS) {
    return { error: `${from} 예보는 아직 없어요. 예보는 오늘부터 ${MAX_FORECAST_DAYS}일 뒤까지만 나와요.` };
  }
  if (daysBetween(today, to) >= MAX_FORECAST_DAYS) to = addDays(today, MAX_FORECAST_DAYS - 1);
  return { place, from, to };
}

// 텔레그램에서 "/" 를 누르면 뜨는 명령 목록과 예시
export const COMMANDS = [
  { command: "wind", description: "부산 7일 바람 · 예) /wind 12-20 · /wind 울주 12-20 12-21" },
  { command: "marine", description: "울주해양레포츠센터 7일 바람 예보" },
  { command: "weekend", description: "부산 이번 주말(토·일) 바람 · 예) /weekend 울주" },
  { command: "places", description: "저장된 캠핑장 보기" },
  { command: "help", description: "사용법과 예시" },
];
export const registerCommands = (env) => telegram(env, "setMyCommands", { commands: COMMANDS });

export async function telegram(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json().catch(() => ({ ok: false, status: res.status }));
}

function send(env, chatId, text, place) {
  const body = { chat_id: chatId, text, disable_web_page_preview: true };
  if (place) body.reply_markup = { inline_keyboard: [[{ text: "Windy에서 보기", url: windyUrl(place.lat, place.lon) }]] };
  return telegram(env, "sendMessage", body);
}

export async function handleUpdate(update, env, now = Date.now()) {
  const msg = update.message;
  if (!msg?.text) return;
  const chatId = String(msg.chat.id);
  const cmd = msg.text.trim().split(/\s+/)[0].split("@")[0].toLowerCase();
  if (!env.ALLOWED_CHAT_ID || env.ALLOWED_CHAT_ID === "0") {
    if (cmd === "/start") await send(env, chatId, `이 채팅의 ID는 ${chatId} 예요.\nCloudflare의 ALLOWED_CHAT_ID 비밀값에 넣어 주세요.`);
    return;
  }
  if (chatId !== String(env.ALLOWED_CHAT_ID)) return; // 다른 사람은 무시
  const today = kst(now).date;
  try {
    let text = msg.text;
    if (cmd === "/marine") text = "/wind 울주해양레포츠센터";
    if (cmd === "/weekend") {
      const { from, to } = weekend(today);
      const where = msg.text.trim().split(/\s+/).slice(1).join(" ");
      text = `/wind ${where} ${from} ${to}`;
    }
    if (["/wind", "/marine", "/weekend"].includes(cmd)) {
      const q = parseWind(text, env, today);
      if (q.error) return send(env, chatId, q.error);
      const days = daysBetween(today, q.to) + 1;
      const rows = await fetchForecast(q.place.lat, q.place.lon, days);
      const r = formatReport({ place: q.place, from: q.from, to: q.to, rows, nowHourKey: kst(now).hourKey });
      return send(env, chatId, r.text, q.place);
    }
    if (cmd === "/places") {
      return send(env, chatId, "저장된 캠핑장\n" + places(env).map((p) => `• ${p.name} (${p.lat}, ${p.lon})`).join("\n"));
    }
    if (cmd.startsWith("/")) return send(env, chatId, help(env));
  } catch (e) {
    return send(env, chatId, `예보를 가져오지 못했어요: ${e.message}\n잠시 뒤 다시 보내 주세요.`);
  }
}

let commandsRegistered = false;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (!env.WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      // "/" 명령 메뉴를 자동으로 등록 (Worker가 새로 뜰 때 한 번)
      if (!commandsRegistered) {
        const r = await registerCommands(env).catch(() => ({ ok: false }));
        commandsRegistered = !!r.ok;
      }
      await handleUpdate(await request.json(), env);
      return new Response("ok");
    }

    // 배포 후 한 번 열면 텔레그램과 연결합니다: /setup?key=<WEBHOOK_SECRET>
    if (url.pathname === "/setup") {
      if (!env.WEBHOOK_SECRET || url.searchParams.get("key") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      const result = await telegram(env, "setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ["message"],
      });
      const commands = await registerCommands(env);
      return new Response(JSON.stringify({ ...result, commands_ok: commands.ok }), { headers: { "content-type": "application/json" } });
    }

    return new Response("camping-wind-bot is running");
  },
};

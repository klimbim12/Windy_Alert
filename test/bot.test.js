import { test } from "node:test";
import assert from "node:assert/strict";
import { beaufort, direction, formatReport } from "../src/wind.js";
import worker, { handleUpdate, parseDate, parseWind } from "../src/index.js";

const at = (date, hour) => Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00+09:00`);
const ENV = { TELEGRAM_BOT_TOKEN: "t", ALLOWED_CHAT_ID: "111", WEBHOOK_SECRET: "s3cret", DANGER_LEVEL: "6" };

function fake(gustByDate) {
  const sent = [], calls = [];
  globalThis.fetch = async (url, init) => {
    url = String(url);
    if (url.includes("open-meteo")) {
      calls.push(url);
      const u = new URL(url);
      const days = Number(u.searchParams.get("forecast_days"));
      const start = "2026-12-14";
      const time = [], s = [], d = [], g = [];
      for (let i = 0; i < days * 24; i++) {
        const t = new Date(Date.parse(start + "T00:00:00Z") + i * 3600000).toISOString().slice(0, 16);
        const gust = gustByDate[t.slice(0, 10)] ?? 4;
        time.push(t); g.push(gust); s.push(gust * 0.6); d.push(315);
      }
      return new Response(JSON.stringify({ hourly: { time, wind_speed_10m: s, wind_direction_10m: d, wind_gusts_10m: g } }));
    }
    sent.push({ method: url.split("/").pop(), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true }));
  };
  return { sent, calls };
}
const say = (text, env = ENV, chat = 111) => handleUpdate({ message: { chat: { id: chat }, text } }, env, at("2026-12-14", 12));

test("풍력계급: 사용자 표 경계값", () => {
  assert.equal(beaufort(10.7).level, 5);
  assert.equal(beaufort(10.8).level, 6);
  assert.equal(beaufort(10.76).level, 6);
  assert.equal(beaufort(13.8).level, 6);
  assert.equal(beaufort(13.9).level, 7);
  assert.equal(beaufort(33).level, 12);
  assert.equal(direction(315), "북서풍");
  assert.equal(direction(100), "동풍");
});

test("날짜 해석", () => {
  assert.equal(parseDate("12-20", "2026-12-14"), "2026-12-20");
  assert.equal(parseDate("1/3", "2026-12-14"), "2027-01-03");
  assert.equal(parseDate("2-30", "2026-12-14"), null);
});

test("/wind 인자 해석", () => {
  const t = "2026-12-14";
  assert.deepEqual(
    (({ place, from, to }) => [place.name, from, to])(parseWind("/wind", ENV, t)),
    ["부산광역시", "2026-12-14", "2026-12-20"],
  );
  assert.deepEqual((({ from, to }) => [from, to])(parseWind("/wind 12-20", ENV, t)), ["2026-12-20", "2026-12-20"]);
  assert.deepEqual((({ place, from, to }) => [place.name, from, to])(parseWind("/wind 울주 12-20 12-21", ENV, t)), ["울주해양레포츠센터", "2026-12-20", "2026-12-21"]);
  const c = parseWind("/wind 35.55, 129.05 12-20", ENV, t);
  assert.deepEqual([c.place.lat, c.place.lon, c.from], [35.55, 129.05, "2026-12-20"]);
  assert.match(parseWind("/wind 129.05,35.55", ENV, t).error, /한국 범위 밖/);
  assert.match(parseWind("/wind 없는곳", ENV, t).error, /못 찾았어요/);
  assert.match(parseWind("/wind 2027-03-01", ENV, t).error, /아직 없어요/);
  const env2 = { ...ENV, PLACES: '[{"name":"간월재","lat":35.55,"lon":129.05}]' };
  assert.equal(parseWind("/wind 간월재", env2, t).place.lat, 35.55);
});

test("보고서: 6계급 이상이면 위험 표시", () => {
  const rows = [];
  for (let h = 0; h < 24; h++) rows.push({ time: `2026-12-20T${String(h).padStart(2, "0")}:00`, date: "2026-12-20", hour: h, speed: 6, dir: 315, gust: h === 21 ? 12.4 : 8 });
  const r = formatReport({ place: { name: "울주해양레포츠센터", danger: 6 }, from: "2026-12-20", to: "2026-12-20", rows });
  assert.match(r.text, /⚠️ 위험: 최대 6계급 된바람/);
  assert.match(r.text, /21시, 돌풍 12.4m\/s/);
  assert.match(r.text, /🔴 밤 평균 6.0 · 돌풍 12.4m\/s 북서풍/);
});

test("텔레그램: /wind 에 바로 답하고, 위험이면 경고, Windy 버튼", async () => {
  const f = fake({ "2026-12-15": 11.5, "2026-12-20": 6 });
  await say("/wind");
  const m = f.sent.at(-1).body;
  assert.match(m.text, /12\/14\(월\) ~ 12\/20\(일\)/);
  assert.match(m.text, /⚠️ 위험: 최대 6계급/);
  const todayPart = m.text.split("12/14(월) 최고")[1].split("12/15")[0];
  assert.doesNotMatch(todayPart, /새벽|오전/); // 오늘 지난 시간은 빼고
  assert.match(todayPart, /오후/);
  assert.equal(m.reply_markup.inline_keyboard[0][0].url, "https://www.windy.com/?35.1796,129.0756,11");
  const u = new URL(f.calls[0]);
  assert.equal(u.searchParams.get("wind_speed_unit"), "ms");
  assert.equal(u.searchParams.get("timezone"), "Asia/Seoul");
  assert.equal(u.searchParams.get("forecast_days"), "7");

  await say("/wind 12-20");
  assert.match(f.sent.at(-1).body.text, /✅ 위험 기준\(6계급\) 아래/);
  await say("/wind 12-15", { ...ENV, DANGER_LEVEL: "7" });
  assert.match(f.sent.at(-1).body.text, /✅ 위험 기준\(7계급\) 아래/);
});

test("텔레그램: 채팅 ID 잠금과 /start", async () => {
  const f = fake({});
  await say("/start", { ...ENV, ALLOWED_CHAT_ID: "" });
  assert.match(f.sent.at(-1).body.text, /이 채팅의 ID는 111/);
  const n = f.sent.length;
  await say("/wind", ENV, 999);
  assert.equal(f.sent.length, n);
  await say("/help");
  assert.match(f.sent.at(-1).body.text, /따로 보내는 알림은 없어요/);
});

test("Worker: 웹훅 비밀값 확인과 /setup", async () => {
  const f = fake({});
  const bad = await worker.fetch(new Request("https://x.workers.dev/webhook", { method: "POST", body: "{}" }), ENV);
  assert.equal(bad.status, 403);
  const ok = await worker.fetch(
    new Request("https://x.workers.dev/webhook", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": "s3cret" },
      body: JSON.stringify({ message: { chat: { id: 111 }, text: "/places" } }),
    }),
    ENV,
  );
  assert.equal(ok.status, 200);
  assert.deepEqual(f.sent.map((x) => x.method), ["setMyCommands", "sendMessage"]); // 첫 요청 때 메뉴 자동 등록
  assert.match(f.sent.at(-1).body.text, /울주해양레포츠센터/);
  assert.equal((await worker.fetch(new Request("https://x.workers.dev/setup?key=nope"), ENV)).status, 403);
  await worker.fetch(new Request("https://x.workers.dev/setup?key=s3cret"), ENV);
  const hook = f.sent.find((x) => x.method === "setWebhook");
  const cmds = f.sent.at(-1);
  assert.equal(cmds.method, "setMyCommands");
  assert.ok(cmds.body.commands.every((c) => c.description.length <= 256));
  assert.deepEqual(cmds.body.commands.map((c) => c.command), ["wind", "marine", "weekend", "places", "help"]);
  assert.equal(hook.body.url, "https://x.workers.dev/webhook");
});

test("/marine, /weekend 바로가기", async () => {
  const { weekend } = await import("../src/index.js");
  assert.deepEqual(weekend("2026-12-14"), { from: "2026-12-19", to: "2026-12-20" }); // 월
  assert.deepEqual(weekend("2026-12-19"), { from: "2026-12-19", to: "2026-12-20" }); // 토
  assert.deepEqual(weekend("2026-12-20"), { from: "2026-12-20", to: "2026-12-20" }); // 일
  const f = fake({});
  await say("/weekend");
  assert.match(f.sent.at(-1).body.text, /부산광역시[\s\S]*12\/19\(토\) ~ 12\/20\(일\)/);
  await say("/weekend 울주");
  assert.match(f.sent.at(-1).body.text, /울주해양레포츠센터[\s\S]*12\/19\(토\) ~ 12\/20\(일\)/);
  await say("/marine");
  assert.match(f.sent.at(-1).body.text, /울주해양레포츠센터[\s\S]*12\/14\(월\) ~ 12\/20\(일\)/);
});

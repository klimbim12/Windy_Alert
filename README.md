# 캠핑 바람 예보 봇 (Cloudflare Workers)

텔레그램에서 `/wind`를 보내면 그때 바로 캠핑장 바람 예보를 답해 주는 봇입니다. 기본 위치는 부산광역시이고, 울주해양레포츠센터는 `/marine`으로 따로 볼 수 있습니다. 풍력 6계급(된바람, 10.8m/s) 이상이면 위험으로 표시합니다.

## 하는 일과 못 하는 일

- 하는 일: 명령을 보낼 때만, Open-Meteo(무료, Windy와 같은 계열의 예보 모델)의 시간별 풍속·풍향·돌풍을 시간대별로 정리해 답합니다. 돌풍이나 평균풍이 6계급 이상이면 맨 위에 ⚠️ 위험이 붙습니다. Windy 지도 버튼도 함께 옵니다.
- 하지 않는 일: 명령 없이 먼저 보내는 알림은 없습니다. 저장 공간(KV)이나 정기 실행(Cron)도 쓰지 않습니다.
- 한계: 실제 현장 바람이 아니라 예보입니다. 예보 격자가 수 km 단위라 해안 바로 앞의 돌풍은 예보보다 셀 수 있고, 3일 넘게 남은 예보는 자주 바뀝니다. 예보는 오늘부터 16일 뒤까지만 있습니다. 강풍주의보는 기상청 특보로 따로 확인해 주세요.

## 명령어

| 명령 | 답 |
|---|---|
| `/wind` | 부산광역시, 오늘부터 7일 |
| `/wind 울주 12-20 12-21` | 울주해양레포츠센터, 그 기간 |
| `/wind 12-20` | 그날 하루 |
| `/wind 12-20 12-21` | 그 기간 |
| `/wind 35.55,129.05 12-20` | 다른 곳 (지도에서 길게 눌러 복사한 좌표) |
| `/marine` | 울주해양레포츠센터, 오늘부터 7일 |
| `/weekend` | 부산광역시, 이번 주말(토·일) (`/weekend 울주`도 가능) |
| `/places` | 저장된 캠핑장 |
| `/help` | 도움말 |

텔레그램 입력창에 `/`를 치면 명령 목록과 예시가 뜹니다. (배포 후 봇에게 아무 메시지나 한 번 보내면 자동으로 등록됩니다.)

## 설치

1. **깃허브**: 이 코드는 `klimbim12/Windy_Alert` 저장소에 있습니다.
2. **Cloudflare에 연결**: Cloudflare 대시보드 → Workers & Pages → Create → Import a repository → `Windy_Alert` 선택 → Worker 이름은 `windy-alert`(wrangler.toml의 name과 같아야 함), 나머지 설정은 그대로 두고 Deploy.
3. **비밀값 3개 넣기**: 만들어진 Worker → Settings → Variables and Secrets → Add, 종류는 Secret.
   - `TELEGRAM_BOT_TOKEN`: 봇 토큰 (텔레그램 @BotFather → /mybots → 봇 선택 → API Token)
   - `WEBHOOK_SECRET`: 영문·숫자로 아무렇게나 긴 문자열 (예: 32자)
   - `ALLOWED_CHAT_ID`: 내 채팅 ID. 모르면 `0`을 넣고, 5단계 뒤 봇에게 `/start`를 보내면 알려 줍니다.
4. **텔레그램과 연결**: 브라우저에서 한 번 엽니다.
   `https://windy-alert.<내계정>.workers.dev/setup?key=<WEBHOOK_SECRET 값>`
   `"ok":true`가 보이면 성공입니다.
5. 텔레그램에서 봇에게 `/wind`를 보냅니다.

## 바꾸기

깃허브에서 `wrangler.toml`을 고쳐 Commit 하면 Cloudflare가 자동으로 다시 배포합니다.
- 위험 기준: `DANGER_LEVEL = "6"`을 다른 계급으로.
- 캠핑장 추가: `PLACES` 줄 앞의 `#`을 지우고 이름·좌표를 넣습니다. 여러 곳은 `[{"name":"A","lat":35.1,"lon":129.1},{"name":"B","lat":36.2,"lon":128.3}]`처럼.

## 참고

- 데이터: [Open-Meteo](https://open-meteo.com) (비상업 개인 사용 무료, 키 없음). 명령 한 번에 요청 한 번입니다.
- 테스트: `npm install && npm test`

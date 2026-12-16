# 프로필 체스 서버

프로필 README의 체스판(64칸 이미지 링크)을 처리하는 Cloudflare Worker입니다.

- `GET /sq/e2.svg`: 칸 이미지
- `GET /status.svg`: 상태줄 이미지 (게임이 끝나면 누르면 새 게임)
- `GET /click/e2`: 칸 클릭. 기물을 누르면 선택, 옮길 칸을 누르면 이동하고 프로필로 돌아감
- `GET /callback`: GitHub 로그인 (같은 사람의 연속 두기 방지용)

상태는 Durable Object 하나(`ChessGame`)에 저장합니다.

## 배포

`worker/`가 바뀌어 main에 올라오면 `.github/workflows/deploy-chess.yml`이 자동으로 배포하고 README의 주소를 맞춥니다.
Actions 탭에서 **Deploy chess → Run workflow**로 직접 실행할 수도 있습니다.

필요한 저장소 Secrets:

| 이름 | 내용 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | "Edit Cloudflare Workers" 권한 토큰 |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 계정 ID |
| `CHESS_GH_CLIENT_ID` | GitHub OAuth App Client ID |
| `CHESS_GH_CLIENT_SECRET` | GitHub OAuth App Client secret |

OAuth App의 Callback URL은 `<Worker 주소>/callback`입니다.

## 로컬 실행

```sh
cd worker
npm install
echo DEV_LOGIN=true > .dev.vars   # localhost에서만 /dev-login?u=아이디 로 로그인 흉내
npx wrangler dev
```

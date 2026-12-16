# 프로필 체스 서버

프로필 README의 체스판(64칸 이미지 링크)을 처리하는 Cloudflare Worker입니다.

- `GET /sq/e2.svg`: 칸 이미지
- `GET /status.svg`: 상태줄 이미지 (게임이 끝나면 누르면 새 게임)
- `GET /click/e2`: 칸 클릭. 기물을 누르면 선택, 옮길 칸을 누르면 이동하고 프로필로 돌아감
- `GET /callback`: GitHub 로그인 (같은 사람의 연속 두기 방지용)

상태는 Durable Object 하나(`ChessGame`)에 저장합니다.

## 배포

Cloudflare Workers Builds가 이 저장소에 연결돼 있어서, main에 올라오면 저장소 루트의 `wrangler.toml`로 자동 배포됩니다 (Worker 이름 `dbsrydl`).

GitHub 로그인(연속 두기 방지)을 켜려면 Cloudflare 대시보드 → Workers → dbsrydl → Settings → Variables and Secrets에 **Secret** 타입으로 넣습니다.

| 이름 | 내용 |
|---|---|
| `GH_CLIENT_ID` | GitHub OAuth App Client ID |
| `GH_CLIENT_SECRET` | GitHub OAuth App Client secret |

OAuth App의 Callback URL은 `<Worker 주소>/callback`입니다.
README의 체스판 주소는 `python worker/readme.py <Worker 주소>`로 다시 만듭니다.

## 로컬 실행

```sh
npm install
echo DEV_LOGIN=true > .dev.vars   # localhost에서만 /dev-login?u=아이디 로 로그인 흉내
npx wrangler dev
```

// README 클릭 체스 서버 (Cloudflare Worker + Durable Object)
//
// README에는 64칸이 각각 이미지 링크로 들어간다.
//   이미지: /sq/e2.svg  -> 그 칸의 현재 모습
//   링크:   /click/e2   -> 칸 선택 또는 이동, 끝나면 프로필로 되돌아감
// 연속 두기를 막기 위해 처음 한 번 GitHub 로그인(OAuth)을 거친다.

import { Chess } from "chess.js";
import { PIECES } from "./pieces.js";

const FILES = "abcdefgh";
const SQ_RE = /^[a-h][1-8]$/;
const SESSION_DAYS = 30;
const SELECT_TTL_MS = 5 * 60 * 1000;
const NO_CACHE = "max-age=0, no-cache, no-store, must-revalidate";

export default {
  async fetch(request, env) {
    const id = env.GAME.idFromName("main");
    return env.GAME.get(id).fetch(request);
  },
};

export class ChessGame {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.state = null;
  }

  async load() {
    if (!this.state) {
      // 처음 켤 때 START_* 값이 있으면 그 국면에서 이어서 시작 (이슈 방식에서 넘어온 게임)
      const last = this.env.START_LAST ? JSON.parse(this.env.START_LAST) : null;
      this.state = (await this.ctx.storage.get("state")) || {
        game: 1,
        fen: this.env.START_FEN || new Chess().fen(),
        last, // { from, to, san, user }
        pending: null, // { user, sq, at } 가장 최근 선택 (모두에게 보이는 표시용)
        plies: Number(this.env.START_PLIES || 0),
      };
      if (!this.state.history) {
        // 기보 기능 이전에 시작된 게임: 알고 있는 수로 복원
        const h = [];
        if (this.state.game === 1 && last) h.push({ san: last.san, user: last.user });
        if (this.state.last && this.state.plies > h.length) h.push({ san: this.state.last.san, user: this.state.last.user });
        this.state.history = h.length === this.state.plies ? h : [];
      }
    }
    return this.state;
  }

  async save() {
    await this.ctx.storage.put("state", this.state);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    this.origin = url.origin;
    try {
      let m;
      if ((m = path.match(/^\/sq\/([a-h][1-8])\.svg$/))) return this.squareImage(m[1]);
      if (path === "/status.svg") return this.statusImage();
      if (path === "/moves.svg") return this.movesImage();
      if ((m = path.match(/^\/click\/([a-h][1-8])$/))) return this.click(request, m[1]);
      if (path === "/new") return this.newGame(request);
      if (path === "/callback") return this.callback(request, url);
      if (path === "/dev-login") return this.devLogin(request, url);
      if (path === "/" || path === "") return Response.redirect(this.env.PROFILE_URL, 302);
      return new Response("Not found", { status: 404 });
    } catch (e) {
      console.error(e);
      return this.notice("문제가 생겼어요. 잠시 뒤 다시 시도해주세요.");
    }
  }

  // ---------- 그림 ----------

  async squareImage(sq) {
    const s = await this.load();
    const chess = new Chess(s.fen);
    const size = 60;
    const fileIdx = FILES.indexOf(sq[0]);
    const rank = Number(sq[1]);
    const light = (fileIdx + rank) % 2 === 1;
    let fill = light ? "#f0d9b5" : "#b58863";

    if (s.last && (s.last.from === sq || s.last.to === sq)) fill = light ? "#cdd26a" : "#aaa23a";
    const pending = this.activePending(s);
    if (pending && pending.sq === sq) fill = light ? "#9ec7f0" : "#6a9fd6";

    let extra = "";
    const piece = chess.get(sq);
    if (piece && piece.type === "k" && piece.color === chess.turn() && chess.inCheck()) {
      extra += `<circle cx="30" cy="30" r="28" fill="#e33" opacity="0.55"/>`;
    }
    if (piece) {
      const key = piece.color === "w" ? piece.type.toUpperCase() : piece.type;
      const scale = (size / 45).toFixed(4);
      extra += `<g transform="scale(${scale})">${PIECES[key]}</g>`;
    }
    const coordColor = light ? "#b58863" : "#f0d9b5";
    if (sq[0] === "a") extra += `<text x="3" y="13" font-size="11" font-family="sans-serif" font-weight="bold" fill="${coordColor}">${rank}</text>`;
    if (rank === 1) extra += `<text x="${size - 10}" y="${size - 3}" font-size="11" font-family="sans-serif" font-weight="bold" fill="${coordColor}">${sq[0]}</text>`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${fill}"/>${extra}</svg>`;
    return svgResponse(svg);
  }

  async statusImage() {
    const s = await this.load();
    const chess = new Chess(s.fen);
    let line1, line2;
    if (chess.isGameOver()) {
      line1 = `게임 ${s.game} 종료 · ${resultText(chess)}`;
      line2 = "▶ 여기를 누르면 새 게임이 시작돼요";
    } else {
      const turn = chess.turn() === "w" ? "⚪ 백 차례" : "⚫ 흑 차례";
      const check = chess.inCheck() ? " · 체크!" : "";
      line1 = `게임 ${s.game} · ${Math.floor(s.plies / 2) + 1}수째 · ${turn}${check}`;
      const pending = this.activePending(s);
      if (pending) {
        line2 = `@${pending.user} 님이 ${pending.sq} 선택 → 옮길 칸을 누르세요`;
      } else if (s.last) {
        line2 = `마지막 수: ${s.last.san} (@${s.last.user}) · 같은 사람은 연달아 못 둬요`;
      } else {
        line2 = "기물을 누르고, 옮길 칸을 누르면 바로 둬져요";
      }
    }
    const w = 480;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="52" viewBox="0 0 ${w} 52"><rect width="${w}" height="52" rx="8" fill="#262421"/><text x="${w / 2}" y="21" text-anchor="middle" font-size="15" font-weight="bold" font-family="-apple-system,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif" fill="#fff">${esc(line1)}</text><text x="${w / 2}" y="41" text-anchor="middle" font-size="12" font-family="-apple-system,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif" fill="#bbb">${esc(line2)}</text></svg>`;
    return svgResponse(svg);
  }

  async movesImage() {
    const s = await this.load();
    const chess = new Chess(s.fen);
    const hist = s.history || [];
    const W = 250, H = 400, ROWS = 16, ROW_H = 20, TOP = 46;
    const font = "-apple-system,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif";

    // 수 번호별로 묶기 (백, 흑)
    const pairs = [];
    for (let i = 0; i < hist.length; i += 2) pairs.push([hist[i], hist[i + 1]]);
    const shown = pairs.slice(-ROWS);
    const firstNo = pairs.length - shown.length + 1;

    let rows = "";
    shown.forEach(([w, b], i) => {
      const y = TOP + i * ROW_H;
      const isLastRow = i === shown.length - 1;
      if (i % 2 === 1) rows += `<rect x="8" y="${y - 14}" width="${W - 16}" height="${ROW_H}" fill="#2f2c29"/>`;
      rows += `<text x="20" y="${y}" font-size="12" fill="#8a8580" font-family="${font}">${firstNo + i}.</text>`;
      const lastW = isLastRow && !b;
      rows += `<text x="56" y="${y}" font-size="13" font-weight="${lastW ? "bold" : "normal"}" fill="${lastW ? "#f6e27a" : "#eee"}" font-family="${font}">${esc(w.san)}</text>`;
      if (b) rows += `<text x="150" y="${y}" font-size="13" font-weight="${isLastRow ? "bold" : "normal"}" fill="${isLastRow ? "#f6e27a" : "#eee"}" font-family="${font}">${esc(b.san)}</text>`;
    });
    if (!hist.length) rows = `<text x="${W / 2}" y="${TOP + 10}" text-anchor="middle" font-size="12" fill="#8a8580" font-family="${font}">아직 둔 수가 없어요</text>`;
    if (pairs.length > ROWS) rows = `<text x="${W / 2}" y="${TOP - 18}" text-anchor="middle" font-size="10" fill="#8a8580" font-family="${font}">… 앞의 ${firstNo - 1}수 생략</text>` + rows;

    let footer = "";
    if (chess.isGameOver()) footer = `<text x="${W / 2}" y="${H - 14}" text-anchor="middle" font-size="12" font-weight="bold" fill="#f6e27a" font-family="${font}">${esc(resultText(chess))}</text>`;
    else if (hist.length) {
      const last = hist[hist.length - 1];
      footer = `<text x="${W / 2}" y="${H - 14}" text-anchor="middle" font-size="11" fill="#8a8580" font-family="${font}">마지막: ${esc(last.san)} · @${esc(last.user)}</text>`;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" rx="8" fill="#262421"/><text x="${W / 2}" y="22" text-anchor="middle" font-size="15" font-weight="bold" fill="#fff" font-family="${font}">기보 · 게임 ${s.game}</text><text x="56" y="${TOP - 26 + 6}" font-size="10" fill="#8a8580" font-family="${font}">⚪ 백</text><text x="150" y="${TOP - 26 + 6}" font-size="10" fill="#8a8580" font-family="${font}">⚫ 흑</text>${rows}${footer}</svg>`;
    return svgResponse(svg);
  }

  activePending(s) {
    if (!s.pending) return null;
    if (Date.now() - s.pending.at > SELECT_TTL_MS) return null;
    return s.pending;
  }

  // ---------- 두기 ----------

  async click(request, sq) {
    const login = (await this.sessionUser(request)) || (await this.anonUser(request));
    if (!login) return this.startLogin(sq);
    return this.handleClick(login, sq);
  }

  async handleClick(login, sq) {
    const s = await this.load();
    const chess = new Chess(s.fen);

    if (chess.isGameOver()) {
      return this.notice("게임이 끝났어요. 체스판 위 상태줄을 누르면 새 게임이 시작돼요.");
    }
    if (s.last && s.last.user.toLowerCase() === login.toLowerCase()) {
      return this.notice(`방금 수를 둔 사람은 연달아 둘 수 없어요. 다른 사람이 둔 뒤에 다시 와주세요!`);
    }

    const piece = chess.get(sq);
    const selKey = "sel:" + login.toLowerCase();

    // 차례인 색의 기물을 누르면 선택(또는 다시 선택)
    if (piece && piece.color === chess.turn()) {
      const hasMoves = chess.moves({ square: sq }).length > 0;
      if (!hasMoves) return this.notice(`${sq}의 기물은 지금 움직일 수 있는 곳이 없어요. 다른 기물을 눌러주세요.`);
      await this.ctx.storage.put(selKey, { sq, at: Date.now() });
      s.pending = { user: login, sq, at: Date.now() };
      await this.save();
      return this.back();
    }

    const sel = await this.ctx.storage.get(selKey);
    if (!sel || Date.now() - sel.at > SELECT_TTL_MS) {
      const color = chess.turn() === "w" ? "흰색(백)" : "검은색(흑)";
      return this.notice(`먼저 움직일 ${color} 기물을 눌러주세요.`);
    }

    let move = null;
    try {
      move = chess.move({ from: sel.sq, to: sq, promotion: "q" });
    } catch {
      move = null;
    }
    if (!move) {
      return this.notice(`${sel.sq}에서 ${sq}(으)로는 갈 수 없어요. 다른 칸을 누르거나 기물을 다시 골라주세요.`);
    }

    await this.ctx.storage.delete(selKey);
    s.fen = chess.fen();
    s.last = { from: move.from, to: move.to, san: move.san, user: login };
    (s.history ||= []).push({ san: move.san, user: login });
    s.pending = null;
    s.plies += 1;
    await this.save();

    const players = (await this.ctx.storage.get("players")) || {};
    players[login] = (players[login] || 0) + 1;
    await this.ctx.storage.put("players", players);

    return this.back();
  }

  async newGame(request) {
    const s = await this.load();
    const chess = new Chess(s.fen);
    if (!chess.isGameOver()) return this.back();
    const login = (await this.sessionUser(request)) || (await this.anonUser(request));
    if (!login) return this.startLogin("new");
    this.state = { game: s.game + 1, fen: new Chess().fen(), last: null, pending: null, plies: 0, history: [] };
    await this.save();
    return this.back();
  }

  // ---------- 로그인 ----------

  async sessionUser(request) {
    const cookie = request.headers.get("Cookie") || "";
    const m = cookie.match(/(?:^|;\s*)cs=([A-Za-z0-9_-]{20,})/);
    if (!m) return null;
    const sess = await this.ctx.storage.get("sess:" + m[1]);
    if (!sess || sess.exp < Date.now()) return null;
    return sess.login;
  }

  // GitHub 로그인 설정(GH_CLIENT_ID)이 없을 때만: 접속 IP를 해시해서 "익명-xxxx"로 구분 (임시)
  async anonUser(request) {
    if (this.env.GH_CLIENT_ID) return null;
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const data = new TextEncoder().encode("dbsrydl-chess:" + ip);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
    return "익명-" + [...hash.slice(0, 2)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async startLogin(next) {
    if (!this.env.GH_CLIENT_ID) return this.notice("아직 로그인 설정이 안 돼 있어요. (GH_CLIENT_ID 없음)");
    const state = randomId();
    await this.ctx.storage.put("oauth:" + state, { next, at: Date.now() });
    const u = new URL("https://github.com/login/oauth/authorize");
    u.searchParams.set("client_id", this.env.GH_CLIENT_ID);
    u.searchParams.set("redirect_uri", this.origin + "/callback");
    u.searchParams.set("state", state);
    u.searchParams.set("allow_signup", "false");
    return Response.redirect(u.toString(), 302);
  }

  async callback(request, url) {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") || "";
    const saved = await this.ctx.storage.get("oauth:" + state);
    await this.ctx.storage.delete("oauth:" + state);
    if (!code || !saved || Date.now() - saved.at > 10 * 60 * 1000) {
      return this.notice("로그인이 만료됐어요. 다시 눌러주세요.");
    }

    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: this.env.GH_CLIENT_ID,
        client_secret: this.env.GH_CLIENT_SECRET,
        code,
        redirect_uri: this.origin + "/callback",
      }),
    });
    const token = (await tokenRes.json()).access_token;
    if (!token) return this.notice("GitHub 로그인에 실패했어요. 다시 시도해주세요.");

    const userRes = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "dbsrydl-chess", Accept: "application/vnd.github+json" },
    });
    const login = (await userRes.json()).login;
    if (!login) return this.notice("GitHub 아이디를 확인하지 못했어요.");

    return this.finishLogin(login, saved.next);
  }

  // 로컬 테스트 전용: wrangler dev에서 .dev.vars에 DEV_LOGIN=true를 줄 때만, localhost에서만 동작
  async devLogin(request, url) {
    const host = url.hostname;
    if (this.env.DEV_LOGIN !== "true" || !(host === "localhost" || host === "127.0.0.1")) {
      return new Response("Not found", { status: 404 });
    }
    const login = url.searchParams.get("u") || "tester";
    const sid = randomId();
    await this.ctx.storage.put("sess:" + sid, { login, exp: Date.now() + 3600e3 });
    return new Response(sid, { headers: { "Set-Cookie": `cs=${sid}; Path=/` } });
  }

  async finishLogin(login, next) {
    const sid = randomId();
    await this.ctx.storage.put("sess:" + sid, { login, exp: Date.now() + SESSION_DAYS * 864e5 });
    const cookie = `cs=${sid}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;

    let res;
    if (next === "new") {
      const s = await this.load();
      if (new Chess(s.fen).isGameOver()) {
        this.state = { game: s.game + 1, fen: new Chess().fen(), last: null, pending: null, plies: 0, history: [] };
        await this.save();
      }
      res = this.back();
    } else if (SQ_RE.test(next || "")) {
      res = await this.handleClick(login, next);
    } else {
      res = this.back();
    }
    const out = new Response(res.body, res);
    out.headers.append("Set-Cookie", cookie);
    return out;
  }

  // ---------- 응답 ----------

  back() {
    return new Response(null, {
      status: 302,
      headers: { Location: this.env.PROFILE_URL, "Cache-Control": "no-store" },
    });
  }

  notice(message) {
    const profile = this.env.PROFILE_URL;
    const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="3;url=${esc(profile)}"><title>체스</title><style>body{font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;background:#262421;color:#eee;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;text-align:center}a{color:#9ec7f0}</style></head><body><div><p style="font-size:2em;margin:0">♟️</p><p style="font-size:1.1em">${esc(message)}</p><p><a href="${esc(profile)}">프로필로 돌아가기</a> (3초 뒤 자동 이동)</p></div></body></html>`;
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
}

function svgResponse(svg) {
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": NO_CACHE,
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}

function resultText(chess) {
  if (chess.isCheckmate()) return chess.turn() === "w" ? "체크메이트, 흑 승리" : "체크메이트, 백 승리";
  if (chess.isStalemate()) return "스테일메이트, 무승부";
  if (chess.isInsufficientMaterial()) return "기물 부족, 무승부";
  if (chess.isThreefoldRepetition()) return "3회 반복, 무승부";
  return "무승부";
}

function randomId() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

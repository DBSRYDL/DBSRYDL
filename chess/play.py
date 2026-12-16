"""README 커뮤니티 체스.

이슈 제목으로 들어온 수를 검사해서 두고, 체스판 이미지와 README를 다시 만든다.
GitHub Actions(.github/workflows/chess.yml)에서 실행된다.

환경 변수
  ISSUE_TITLE   이슈 제목 (예: "chess: move e2e4", "chess: new game")
  ISSUE_USER    이슈를 연 사람의 GitHub 아이디
  REPO          owner/repo (예: DBSRYDL/DBSRYDL)
  RESULT_FILE   이슈에 남길 답글을 쓸 파일 경로

로컬에서 README만 다시 만들 때: python chess/play.py --render
"""

import json
import os
import re
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import quote

import chess
import chess.svg

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "chess"
STATE = DIR / "state.json"
BOARD_SVG = DIR / "board.svg"
README = ROOT / "README.md"

START_MARK = "<!-- CHESS:START -->"
END_MARK = "<!-- CHESS:END -->"

MOVE_RE = re.compile(r"^chess:\s*move\s+([a-h][1-8][a-h][1-8][qrbn]?)\s*$", re.I)
NEW_RE = re.compile(r"^chess:\s*new\s*game\s*$", re.I)
USER_RE = re.compile(r"^[A-Za-z0-9-]{1,39}$")

PIECE_KO = {
    chess.PAWN: "폰",
    chess.KNIGHT: "나이트",
    chess.BISHOP: "비숍",
    chess.ROOK: "룩",
    chess.QUEEN: "퀸",
    chess.KING: "킹",
}


def empty_state():
    return {"game": 1, "fen": chess.STARTING_FEN, "moves": [], "players": {}, "finished": []}


def load_state():
    if STATE.exists():
        return json.loads(STATE.read_text(encoding="utf-8"))
    return empty_state()


def save_state(state):
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def result_text(board):
    outcome = board.outcome(claim_draw=True)
    if outcome is None:
        return None
    if outcome.winner is chess.WHITE:
        who = "백 승리"
    elif outcome.winner is chess.BLACK:
        who = "흑 승리"
    else:
        who = "무승부"
    reason = {
        chess.Termination.CHECKMATE: "체크메이트",
        chess.Termination.STALEMATE: "스테일메이트",
        chess.Termination.INSUFFICIENT_MATERIAL: "기물 부족",
        chess.Termination.SEVENTYFIVE_MOVES: "75수 규칙",
        chess.Termination.FIVEFOLD_REPETITION: "5회 반복",
        chess.Termination.FIFTY_MOVES: "50수 규칙",
        chess.Termination.THREEFOLD_REPETITION: "3회 반복",
    }.get(outcome.termination, str(outcome.termination))
    return f"{who} ({reason})"


def issue_link(repo, title):
    body = "제목 그대로 제출하세요 ♟️"
    return f"https://github.com/{repo}/issues/new?title={quote(title)}&body={quote(body)}"


def render(state, repo):
    board = chess.Board(state["fen"])
    last = chess.Move.from_uci(state["moves"][-1]["uci"]) if state["moves"] else None
    check_sq = board.king(board.turn) if board.is_check() else None
    svg = chess.svg.board(
        board,
        lastmove=last,
        check=check_sq,
        size=400,
        colors={"square light": "#f0d9b5", "square dark": "#b58863"},
    )
    BOARD_SVG.write_text(svg, encoding="utf-8")

    ply = len(state["moves"])
    lines = [START_MARK, "", "### ♟️ 같이 두는 체스", ""]
    lines.append(
        "누구나 다음 수를 둘 수 있어요. 아래에서 수를 누르면 이슈 작성 화면이 열리고, "
        "그대로 제출하면 1분 안에 체스판이 업데이트돼요. 같은 사람이 연달아 둘 수는 없어요."
    )
    lines.append("")
    lines.append(f'<img src="chess/board.svg?ply={state["game"]}-{ply}" width="400" alt="체스판">')
    lines.append("")

    result = result_text(board)
    if result:
        lines.append(f"**게임 {state['game']} 종료: {result}**")
        lines.append("")
        lines.append(f"[🔄 새 게임 시작하기]({issue_link(repo, 'chess: new game')})")
    else:
        turn = "⚪ 백" if board.turn == chess.WHITE else "⚫ 흑"
        status = " · **체크!**" if board.is_check() else ""
        lines.append(f"**게임 {state['game']} · {ply // 2 + 1}수째 · {turn} 차례**{status}")
        lines.append("")
        by_from = {}
        for mv in board.legal_moves:
            by_from.setdefault(mv.from_square, []).append(mv)
        lines.append("| 기물 | 둘 수 있는 수 |")
        lines.append("|---|---|")
        for sq in sorted(by_from, key=lambda s: (board.piece_type_at(s), s)):
            piece = board.piece_at(sq)
            label = f"{piece.unicode_symbol()} {PIECE_KO[piece.piece_type]} {chess.square_name(sq)}"
            links = []
            seen = set()
            for mv in sorted(by_from[sq], key=lambda m: m.uci()):
                if mv.promotion and mv.promotion != chess.QUEEN:
                    continue  # 승급은 퀸만 링크로 제공 (다른 기물은 제목을 직접 고치면 됨)
                text = chess.square_name(mv.to_square)
                if text in seen:
                    continue
                seen.add(text)
                if board.is_capture(mv):
                    text += "×"
                links.append(f"[{text}]({issue_link(repo, f'chess: move {mv.uci()}')})")
            lines.append(f"| {label} | {' '.join(links)} |")
        lines.append("")

    if state["moves"]:
        recent = state["moves"][-5:][::-1]
        lines.append("<details><summary>최근 수</summary>")
        lines.append("")
        lines.append("| 수 | 둔 사람 |")
        lines.append("|---|---|")
        for m in recent:
            lines.append(f"| {m['san']} | [@{m['user']}](https://github.com/{m['user']}) |")
        lines.append("")
        lines.append("</details>")
        lines.append("")

    if state["players"]:
        top = Counter(state["players"]).most_common(5)
        lines.append("<details><summary>많이 둔 사람</summary>")
        lines.append("")
        lines.append("| 순위 | 아이디 | 수 |")
        lines.append("|---|---|---|")
        for i, (user, n) in enumerate(top, 1):
            lines.append(f"| {i} | [@{user}](https://github.com/{user}) | {n} |")
        lines.append("")
        lines.append("</details>")
        lines.append("")

    lines.append(END_MARK)
    block = "\n".join(lines)

    text = README.read_text(encoding="utf-8")
    if START_MARK in text and END_MARK in text:
        pre = text.split(START_MARK)[0]
        post = text.split(END_MARK, 1)[1]
        text = pre + block + post
    else:
        text = text.rstrip() + "\n\n" + block + "\n"
    README.write_text(text, encoding="utf-8")


def play(state, title, user):
    """수를 처리하고 (바뀌었는지, 답글) 를 돌려준다."""
    if not USER_RE.match(user or ""):
        return False, "아이디를 확인할 수 없어요."

    if NEW_RE.match(title):
        board = chess.Board(state["fen"])
        if board.outcome(claim_draw=True) is None and state["moves"]:
            return False, "아직 게임이 진행 중이에요. 끝난 뒤에 새 게임을 시작할 수 있어요."
        if state["moves"]:
            state["finished"].append(
                {"game": state["game"], "result": result_text(board), "moves": len(state["moves"])}
            )
        state.update({"game": state["game"] + 1, "fen": chess.STARTING_FEN, "moves": []})
        return True, f"🔄 게임 {state['game']}을 시작했어요! 첫 수를 둬주세요."

    m = MOVE_RE.match(title)
    if not m:
        return False, "형식을 알 수 없어요. 프로필의 체스판에서 수를 눌러 이슈를 만들어주세요."

    board = chess.Board(state["fen"])
    if board.outcome(claim_draw=True) is not None:
        return False, "게임이 이미 끝났어요. 프로필에서 새 게임을 시작해주세요."

    if state["moves"] and state["moves"][-1]["user"].lower() == user.lower():
        return False, "직전 수를 둔 사람은 연달아 둘 수 없어요. 다른 사람이 둔 뒤에 다시 와주세요!"

    try:
        move = chess.Move.from_uci(m.group(1).lower())
    except ValueError:
        move = None
    if move is None or move not in board.legal_moves:
        return False, f"`{m.group(1)}`는 지금 둘 수 없는 수예요. 그 사이에 다른 사람이 먼저 뒀을 수 있어요. 프로필을 새로고침해서 다시 골라주세요."

    san = board.san(move)
    board.push(move)
    state["fen"] = board.fen()
    state["moves"].append({"uci": move.uci(), "san": san, "user": user})
    state["players"][user] = state["players"].get(user, 0) + 1

    msg = f"✅ **{san}** 을(를) 뒀어요. 고마워요, @{user}!"
    result = result_text(board)
    if result:
        msg += f"\n\n🏁 게임 종료: **{result}**"
    return True, msg


def main():
    repo = os.environ.get("REPO", "DBSRYDL/DBSRYDL")
    state = load_state()

    if "--render" in sys.argv:
        render(state, repo)
        save_state(state)
        return

    title = os.environ.get("ISSUE_TITLE", "")
    user = os.environ.get("ISSUE_USER", "")
    changed, msg = play(state, title, user)
    if changed:
        save_state(state)
        render(state, repo)
    result_file = os.environ.get("RESULT_FILE")
    if result_file:
        Path(result_file).write_text(msg + "\n", encoding="utf-8")
    print(msg)


if __name__ == "__main__":
    main()

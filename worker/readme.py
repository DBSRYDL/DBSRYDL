"""README의 체스 섹션을 배포된 Worker 주소로 다시 쓴다.

사용: python worker/readme.py https://dbsrydl-chess.xxx.workers.dev
주소 없이 실행하면 '준비 중' 안내를 넣는다.
"""

import sys
from pathlib import Path

README = Path(__file__).resolve().parent.parent / "README.md"
START, END = "<!-- CHESS:START -->", "<!-- CHESS:END -->"


def block(base):
    lines = [START, "", "### ♟️체스 한 판 하시죠♟️", ""]
    if not base:
        lines += ["체스판 준비 중이에요.", "", END]
        return "\n".join(lines)
    base = base.rstrip("/")
    lines.append("1. 기물 클릭,")
    lines.append("2. 이동할 칸 클릭.")
    lines.append("")
    lines.append('<table><tr><td valign="top">')
    lines.append(f'<a href="{base}/new"><img src="{base}/status.svg" width="304" align="top" alt="상태"></a><br>')
    for rank in "87654321":
        cells = "".join(
            f'<a href="{base}/click/{f}{rank}"><img src="{base}/sq/{f}{rank}.svg" width="38" height="38" align="top" alt="{f}{rank}"></a>'
            for f in "abcdefgh"
        )
        lines.append(cells + "<br>")
    lines.append('</td><td valign="top">')
    lines.append(f'<img src="{base}/moves.svg" width="160" height="332" alt="기보">')
    lines.append("</td></tr></table>")
    lines.append("")
    lines.append(END)
    return "\n".join(lines)


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else ""
    text = README.read_text(encoding="utf-8")
    new = block(base)
    if START in text and END in text:
        text = text.split(START)[0] + new + text.split(END, 1)[1]
    else:
        text = text.rstrip() + "\n\n" + new + "\n"
    README.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Regenerate web/docs.html (the in-app Help -> Documentation page) from DOCUMENTATION.md.

    python3 tools/build_docs.py

Only the <main> content is replaced; the page's head and styles are kept. Needs python-markdown
(pip install markdown, or apt install python3-markdown).
"""
import re
import sys
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'DOCUMENTATION.md'
DST = ROOT / 'ros2_ws' / 'src' / 'socnav_bridge' / 'web' / 'docs.html'


def main():
    page = DST.read_text(encoding='utf-8')
    m = re.search(r'(<main[^>]*>)(.*?)(</main>)', page, re.S)
    if not m:
        sys.exit(f'{DST}: no <main> element to fill')
    body = markdown.markdown(SRC.read_text(encoding='utf-8'), extensions=['tables', 'fenced_code', 'toc'])
    out = page[:m.start(2)] + '\n' + body + '\n\n' + page[m.end(2):]
    if out != page:
        DST.write_text(out, encoding='utf-8')
        print(f'Updated {DST.relative_to(ROOT)}')
    else:
        print('docs.html is up to date')


if __name__ == '__main__':
    main()

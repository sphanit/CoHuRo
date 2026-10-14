#!/usr/bin/env python3
"""Regenerate web/docs.html (the in-app Help -> Documentation page) from DOCUMENTATION.md.

    python3 tools/build_docs.py

Only the <main> content and the <nav> section list are replaced; the page's head and styles are kept. Needs
python-markdown (pip install markdown, or apt install python3-markdown). With Pygments installed, code blocks are
syntax-coloured; without it they are plain.

DOCUMENTATION.md is written so it also reads well on GitHub. A few GitHub conventions become styled HTML here:
  > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]   ->  coloured callout boxes
  ![alt](path "caption")  alone in a paragraph                    ->  <figure> with a caption
  <p align="center"> with several <img>                           ->  an image gallery (captions from alt text)
  image paths ros2_ws/src/socnav_bridge/web/...                   ->  relative to the page (docs/img/...)
"""
import html
import re
import sys
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'DOCUMENTATION.md'
DST = ROOT / 'ros2_ws' / 'src' / 'socnav_bridge' / 'web' / 'docs.html'
WEB_PREFIX = 'ros2_ws/src/socnav_bridge/web/'   # image paths in the Markdown are relative to the repository root

ALERTS = {'NOTE': 'Note', 'TIP': 'Tip', 'IMPORTANT': 'Important', 'WARNING': 'Warning', 'CAUTION': 'Caution'}


def alerts_to_html(md):
    """GitHub alert blocks (a blockquote starting with [!KIND]) -> <div class="callout kind"> parsed as Markdown."""
    out, lines, i = [], md.split('\n'), 0
    while i < len(lines):
        m = re.match(r'^> \[!(\w+)\]\s*$', lines[i])
        if m and m.group(1).upper() in ALERTS:
            kind = m.group(1).upper()
            body = []
            i += 1
            while i < len(lines) and lines[i].startswith('>'):
                body.append(lines[i][2:] if lines[i].startswith('> ') else lines[i][1:])
                i += 1
            out += [f'<div class="callout {kind.lower()}" markdown="1">',
                    f'<p class="callout-title">{ALERTS[kind]}</p>', '', *body, '', '</div>', '']
            continue
        out.append(lines[i])
        i += 1
    return '\n'.join(out)


def nest_in_lists(md):
    """GitHub continues a list item with lines indented by 2 or 3 spaces and allows fenced code there; Python-Markdown
    wants 4 spaces and has no fenced code inside lists. So, inside a list item: indented continuation lines get 4
    spaces, and an indented ``` block becomes an indented code block (8 spaces) whose first line names its language
    for codehilite (:::lang). Top-level text and fences are left alone."""
    out, lines, i, in_item = [], md.split('\n'), 0, False
    while i < len(lines):
        line = lines[i]
        fence = re.match(r'^( {2,3})```(\w*)\s*$', line)
        if in_item and fence:
            k, lang = len(fence.group(1)), fence.group(2)
            i += 1
            code = []
            while i < len(lines) and not re.match(r'^ {0,3}```\s*$', lines[i]):
                code.append(lines[i][k:] if lines[i][:k].strip() == '' else lines[i].lstrip())
                i += 1
            i += 1  # the closing fence
            out += ([' ' * 8 + ':::' + lang] if lang else []) + [' ' * 8 + c if c else '' for c in code]
            continue
        if re.match(r'^ {0,3}(?:[-*]|\d+\.) ', line):
            in_item = True
        elif line.strip() and not line.startswith(' '):
            in_item = False     # back to top-level text: the list has ended
        elif in_item and re.match(r'^ {2,3}\S', line):
            line = '    ' + line.lstrip()
        out.append(line)
        i += 1
    return '\n'.join(out)


def figures(body):
    """A paragraph holding just one image becomes a figure, its title (or alt text) the caption. A centred paragraph
    of several images (GitHub's way of placing them side by side) becomes a gallery of captioned figures."""
    def one(m):
        img = m.group(1)
        title = re.search(r'title="([^"]*)"', img)
        alt = re.search(r'alt="([^"]*)"', img)
        cap = (title or alt).group(1) if (title or alt) else ''
        img = re.sub(r'\s+title="[^"]*"', '', img)
        return f'<figure>{img}<figcaption>{cap}</figcaption></figure>' if cap else f'<figure>{img}</figure>'
    body = re.sub(r'<p>\s*(<img [^>]+>)\s*</p>', one, body)

    def gallery(m):
        imgs = re.findall(r'<img [^>]+>', m.group(1))
        items = []
        for img in imgs:
            alt = re.search(r'alt="([^"]*)"', img)
            img = re.sub(r'\s+width="[^"]*"', '', img)
            items.append(f'<figure>{img}<figcaption>{alt.group(1) if alt else ""}</figcaption></figure>')
        return '<div class="gallery">' + ''.join(items) + '</div>'
    return re.sub(r'<p align="center">\s*((?:<img [^>]+>\s*)+)</p>', gallery, body)


def build_body(md):
    md = nest_in_lists(alerts_to_html(md))
    exts = ['tables', 'fenced_code', 'toc', 'md_in_html', 'attr_list', 'sane_lists']
    cfg = {'toc': {'toc_depth': '2-4'}}
    try:
        import pygments  # noqa: F401  (only to know whether code can be coloured)
        exts.append('codehilite')
        cfg['codehilite'] = {'css_class': 'hl', 'guess_lang': False}
    except ImportError:
        pass
    body = markdown.markdown(md, extensions=exts, extension_configs=cfg)
    body = body.replace(f'src="{WEB_PREFIX}', 'src="')
    body = body.replace(f'href="{WEB_PREFIX}', 'href="')
    body = figures(body)
    # The first figure, right under the title, is the banner.
    body = body.replace('<figure>', '<figure class="hero">', 1)
    # Tables scroll sideways on narrow screens instead of widening the page.
    body = re.sub(r'<table>', '<div class="table"><table>', body)
    body = body.replace('</table>', '</table></div>')
    # Images load lazily, except the banner.
    body = re.sub(r'<img (?![^>]*loading=)', '<img loading="lazy" ', body)
    body = body.replace('<figure class="hero"><img loading="lazy" ', '<figure class="hero"><img ', 1)
    return body


def build_nav(body):
    """The sidebar: one link per section (h2)."""
    links = []
    for i, (hid, text) in enumerate(re.findall(r'<h2 id="([^"]+)">(.*?)</h2>', body)):
        label = html.unescape(re.sub(r'<[^>]+>', '', text))
        links.append(f'<a href="#{hid}" data-n="{i + 1:02d}">{html.escape(label)}</a>')
    return '\n'.join(links)


def main():
    page = DST.read_text(encoding='utf-8')
    # Search from <body> on, so a mention of <main> in a comment in the head is never taken for the element.
    m = re.compile(r'(<main[^>]*>)(.*?)(</main>)', re.S).search(page, page.find('<body'))
    if not m:
        sys.exit(f'{DST}: no <main> element to fill')
    body = build_body(SRC.read_text(encoding='utf-8'))
    out = page[:m.start(2)] + '\n' + body + '\n\n' + page[m.end(2):]
    # The section list sits between these two markers in the page's <nav>.
    n = re.search(r'(<!-- sections -->)(.*?)(<!-- /sections -->)', out, re.S)
    if n:
        out = out[:n.start(2)] + '\n' + build_nav(body) + '\n' + out[n.end(2):]
    if out != page:
        DST.write_text(out, encoding='utf-8')
        print(f'Updated {DST.relative_to(ROOT)}')
    else:
        print('docs.html is up to date')


if __name__ == '__main__':
    main()

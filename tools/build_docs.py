#!/usr/bin/env python3
"""Build the documentation site (web/docs/, shown under Help -> Documentation) from the Markdown pages in docs/.

    python3 tools/build_docs.py

docs/README.md is the home page. Its "## " headings are the parts of the guide, and the links to pages in the lists
under them give the order of the pages. Every page becomes web/docs/<page>.html on the page template
tools/docs_template.html, with the list of pages in the sidebar, the page's own sections under it, and links to the
previous and next page. web/docs/search.js holds the text of every section, for the search box. Links between pages
are checked: the build lists any that point to a page or section that does not exist, and exits with status 1.

Needs python-markdown (pip install markdown, or apt install python3-markdown). With Pygments installed, code blocks
are syntax-coloured; without it they are plain.

The pages are written so they also read well on GitHub. A few GitHub conventions become styled HTML here:
  > [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]   ->  coloured callout boxes
  ![alt](path "caption")  alone in a paragraph                    ->  <figure> with a caption
  <p align="center"> with several <img>                           ->  an image gallery (captions from alt text)
  image paths ../ros2_ws/src/cohuro_bridge/web/docs/...            ->  relative to the page (img/...)
  other paths into ../ros2_ws/src/cohuro_bridge/web/ (the logo)   ->  relative to the page (../assets/...)
  links to other-page.md#section                                  ->  other-page.html#section
"""
import html
import json
import re
import sys
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'docs'
OUT = ROOT / 'ros2_ws' / 'src' / 'cohuro_bridge' / 'web' / 'docs'
TEMPLATE = ROOT / 'tools' / 'docs_template.html'
WEB_PREFIX = '../ros2_ws/src/cohuro_bridge/web/docs/'   # image paths in the Markdown are relative to docs/
WEB_ROOT = '../ros2_ws/src/cohuro_bridge/web/'          # ... and other files of the page, such as assets/logo.svg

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
    """A paragraph holding just one image becomes a figure, its title (or alt text) the caption, unless the image is
    aligned (align="right": GitHub's way of setting it beside the text, as the logo on the home page). A centred
    paragraph of several images (GitHub's way of placing them side by side) becomes a gallery of captioned figures."""
    def one(m):
        img = m.group(1)
        title = re.search(r'title="([^"]*)"', img)
        alt = re.search(r'alt="([^"]*)"', img)
        cap = (title or alt).group(1) if (title or alt) else ''
        img = re.sub(r'\s+title="[^"]*"', '', img)
        return f'<figure>{img}<figcaption>{cap}</figcaption></figure>' if cap else f'<figure>{img}</figure>'
    body = re.sub(r'<p>\s*(<img (?![^>]*\balign=)[^>]+>)\s*</p>', one, body)

    def gallery(m):
        imgs = re.findall(r'<img [^>]+>', m.group(1))
        items = []
        for img in imgs:
            alt = re.search(r'alt="([^"]*)"', img)
            img = re.sub(r'\s+width="[^"]*"', '', img)
            items.append(f'<figure>{img}<figcaption>{alt.group(1) if alt else ""}</figcaption></figure>')
        return '<div class="gallery">' + ''.join(items) + '</div>'
    return re.sub(r'<p align="center">\s*((?:<img [^>]+>\s*)+)</p>', gallery, body)


def to_html(md, home=False):
    md = nest_in_lists(alerts_to_html(md))
    exts = ['tables', 'fenced_code', 'toc', 'md_in_html', 'attr_list', 'sane_lists']
    cfg = {'toc': {'toc_depth': '1-4'}}
    try:
        import pygments  # noqa: F401  (only to know whether code can be coloured)
        exts.append('codehilite')
        cfg['codehilite'] = {'css_class': 'hl', 'guess_lang': False}
    except ImportError:
        pass
    body = markdown.markdown(md, extensions=exts, extension_configs=cfg)
    body = body.replace(f'src="{WEB_PREFIX}', 'src="').replace(f'href="{WEB_PREFIX}', 'href="')
    body = body.replace(f'src="{WEB_ROOT}', 'src="../').replace(f'href="{WEB_ROOT}', 'href="../')
    # links between pages: page.md -> page.html, README.md -> index.html
    body = re.sub(r'href="(?:\./)?README\.md(#[^"]*)?"', lambda m: f'href="index.html{m.group(1) or ""}"', body)
    body = re.sub(r'href="(?:\./)?([\w-]+)\.md(#[^"]*)?"', lambda m: f'href="{m.group(1)}.html{m.group(2) or ""}"', body)
    body = figures(body)
    if home:  # the banner under the title, and the page lists as cards (the link, then its description)
        body = body.replace('<figure>', '<figure class="hero">', 1)
        body = re.sub(r'(<li><a href="[\w-]+\.html">[^<]*</a>):\s*(\w)', lambda m: m.group(1) + m.group(2).upper(), body)
    # Tables scroll sideways on narrow screens instead of widening the page.
    body = body.replace('<table>', '<div class="table"><table>').replace('</table>', '</table></div>')
    # Images load lazily, except the banner.
    body = re.sub(r'<img (?![^>]*loading=)', '<img loading="lazy" ', body)
    return body.replace('<figure class="hero"><img loading="lazy" ', '<figure class="hero"><img ', 1)


def strip(s):
    return html.unescape(re.sub(r'<[^>]+>', '', s)).strip()


def read_index():
    """The parts and pages, in order, from docs/README.md: [(part, [(page, title)])]."""
    parts, cur = [], None
    for line in (SRC / 'README.md').read_text(encoding='utf-8').split('\n'):
        m = re.match(r'^## (.+)', line)
        if m:
            cur = (re.sub(r'^\W+\s*', '', m.group(1)).strip(), [])
            parts.append(cur)
        m = re.match(r'^\s*[-*] \*{0,2}\[([^\]]+)\]\(([\w-]+)\.md\)', line)
        if m and cur:
            cur[1].append((m.group(2), m.group(1)))
    return [p for p in parts if p[1]]


def build_nav(parts, page, sections):
    """The sidebar: the parts and their pages; under the current page, its sections (h2)."""
    out = [f'<a href="index.html" class="home{" on" if page == "index" else ""}">Home</a>']
    for n, (part, pages) in enumerate(parts, 1):
        out.append(f'<p class="part" data-part="{n}">{html.escape(part)}</p>')
        for key, title in pages:
            on = ' class="on"' if key == page else ''
            out.append(f'<a href="{key}.html"{on}>{html.escape(title)}</a>')
            if key == page and sections:
                out.append('<div class="subs">' + ''.join(f'<a href="#{a}">{html.escape(t)}</a>' for a, t in sections) + '</div>')
    return '\n'.join(out)


def search_entries(key, title, body):
    """One entry per section (h2, h3) of a page, the text before the first one belonging to the page itself: its
    anchor, heading and plain text, for the search box."""
    out, head, anchor = [], title, ''
    for chunk in re.split(r'(<h[23] id="[^"]+">.*?</h[23]>)', body):
        m = re.match(r'<h[23] id="([^"]+)">(.*?)</h[23]>', chunk)
        if m:
            anchor, head = m.group(1), strip(m.group(2))
            continue
        text = re.sub(r'\s+', ' ', strip(re.sub(r'<pre.*?</pre>', ' ', chunk, flags=re.S)))
        if text or anchor:
            out.append({'p': f'{key}.html', 'page': title, 'h': head, 'a': anchor, 't': text[:2000]})
    return out


def main():
    template = TEMPLATE.read_text(encoding='utf-8')
    parts = read_index()
    order = [(key, title, n) for n, (_, pages) in enumerate(parts, 1) for key, title in pages]
    built = {'index': ('CoHuRo documentation', to_html((SRC / 'README.md').read_text(encoding='utf-8'), home=True), 0)}
    for key, title, n in order:
        built[key] = (title, to_html((SRC / f'{key}.md').read_text(encoding='utf-8')), n)
    # every link between pages, and within a page, must land on a page and a section that exist
    ids, links = {}, []
    for key, (_, body, _) in built.items():
        ids[key] = set(re.findall(r'id="([^"]+)"', body))
        links += [(key, p, a) for p, a in re.findall(r'href="([\w-]+)\.html(?:#([^"]*))?"', body)]
        links += [(key, key, a) for a in re.findall(r'href="#([^"]+)"', body)]
    bad = [f'{src}.md -> {p}.html' + (f'#{a}' if a else '') for src, p, a in links if p not in ids or (a and a not in ids[p])]
    for b in bad:
        print('Broken link:', b, file=sys.stderr)
    OUT.mkdir(parents=True, exist_ok=True)
    pages = [('index', 'Home')] + [(k, t) for k, t, _ in order]
    index = []
    for i, (key, (title, body, n)) in enumerate(built.items()):
        prev_, next_ = (pages[i - 1] if i else None), (pages[i + 1] if i + 1 < len(pages) else None)
        pager = '<nav class="pager" aria-label="Previous and next page">' + \
            (f'<a class="prev" href="{prev_[0]}.html"><small>Previous</small>{html.escape(prev_[1])}</a>' if prev_ else '<span></span>') + \
            (f'<a class="next" href="{next_[0]}.html"><small>Next</small>{html.escape(next_[1])}</a>' if next_ else '<span></span>') + '</nav>'
        crumb = f'<p class="crumb" data-part="{n}">Part {n} · {html.escape(parts[n - 1][0])}</p>\n' if n else ''
        sections = [(a, strip(t)) for a, t in re.findall(r'<h2 id="([^"]+)">(.*?)</h2>', body)] if n else []
        out = (template.replace('<!--TITLE-->', html.escape(title if not n else f'{title} · CoHuRo docs'))
               .replace('<!--NAV-->', build_nav(parts, key, sections))
               .replace('<!--MAINCLASS-->', 'home' if not n else 'page')
               .replace('<!--MAIN-->', crumb + body).replace('<!--PAGER-->', pager))
        index += search_entries(key, title if n else 'Home', body)
        path = OUT / f'{key}.html'
        if not path.exists() or path.read_text(encoding='utf-8') != out:
            path.write_text(out, encoding='utf-8')
    (OUT / 'search.js').write_text('window.DOCS_INDEX = ' + json.dumps(index, ensure_ascii=False, separators=(',', ':')) + ';\n', encoding='utf-8')
    for p in OUT.glob('*.html'):
        if p.stem not in built:
            print('Not a page any more, delete it:', p.relative_to(ROOT), file=sys.stderr)
    print(f'Built {len(built)} pages in {OUT.relative_to(ROOT)}: ' + (f'{len(bad)} broken links' if bad else 'all links resolve'))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()

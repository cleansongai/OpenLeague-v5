"""For the browser tests: open the inventory tab or the Map panel an editor control is in, the way a person would."""
FIND = """q => { const e = document.getElementById('editor'); if (!e || e.hidden || !/data-(add|zone|build|part|rule|map=|act=check|wipe|template)/.test(q)) return null;
  const el = document.querySelector(q), g = el && el.closest('[data-group]'); if (g && g.hidden) return `#editor [data-cat=${g.dataset.group}]`;
  return !el && /data-(rule|map=|act=check|wipe|template)/.test(q) ? '#editor [data-act=map]' : null; }"""
def patch(page):
    click = page.click
    def reveal(q):
        way = page.evaluate(FIND, q)
        if way: click(way); page.wait_for_timeout(200)
    def wrap(name):
        f = getattr(page, name)
        def g(q, *a, **k): reveal(q); return f(q, *a, **k)
        setattr(page, name, g)
    for n in ("click", "hover", "fill", "select_option", "check", "uncheck"): wrap(n)
    page.reveal = reveal; return page

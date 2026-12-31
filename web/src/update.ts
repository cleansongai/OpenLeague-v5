// Notices when play.py has fetched a newer version than the one on screen. Only on your own computer: a hosted page is
// always the newest already.
export function watchUpdates(every = 60_000) {
  const mine = document.querySelector<HTMLMetaElement>('meta[name=build]')?.content; if (!mine || !['localhost', '127.0.0.1'].includes(location.hostname)) return;
  const look = async () => {
    try {
      const r = await fetch('version.json', { cache: 'no-store' }); if (!r.ok) return; const v = await r.json() as { build?: string; note?: string }, box = document.getElementById('update')!;
      if (!v.build || v.build === mine || !box.hidden) return;
      const text = document.createElement('span'), go = document.createElement('button'), later = document.createElement('button');
      text.textContent = `New version ready${v.note ? `: ${String(v.note).slice(0, 160)}` : ''}`; go.textContent = 'Restart game'; later.textContent = 'Later';
      go.onclick = () => location.reload(); later.onclick = () => { box.hidden = true; clearInterval(timer); document.getElementById('view')?.focus(); }; box.replaceChildren(text, go, later); box.hidden = false;
    } catch { /* the launcher was closed: keep playing */ }
  };
  const timer = setInterval(look, every); void look();
}

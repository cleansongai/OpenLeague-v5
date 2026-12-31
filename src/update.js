// Built from src/update.ts (GPL-3.0). Edit the .ts source, not this file.
function watchUpdates(every = 6e4) {
  const mine = document.querySelector("meta[name=build]")?.content;
  if (!mine || !["localhost", "127.0.0.1"].includes(location.hostname)) return;
  const look = async () => {
    try {
      const r = await fetch("version.json", { cache: "no-store" });
      if (!r.ok) return;
      const v = await r.json(), box = document.getElementById("update");
      if (!v.build || v.build === mine || !box.hidden) return;
      const text = document.createElement("span"), go = document.createElement("button"), later = document.createElement("button");
      text.textContent = `New version ready${v.note ? `: ${String(v.note).slice(0, 160)}` : ""}`;
      go.textContent = "Restart game";
      later.textContent = "Later";
      go.onclick = () => location.reload();
      later.onclick = () => {
        box.hidden = true;
        clearInterval(timer);
        document.getElementById("view")?.focus();
      };
      box.replaceChildren(text, go, later);
      box.hidden = false;
    } catch {
    }
  };
  const timer = setInterval(look, every);
  void look();
}
export {
  watchUpdates
};

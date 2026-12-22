/*
 * HTML Pages: added automatically to every HTML page. It provides the theme
 * colours, the button to switch pages, and the global `HA` object.
 *
 * `HA` only works when the page is opened inside Home Assistant (sidebar), where
 * the visitor is logged in. On the port without login, HA.available is false and
 * HA.ready never resolves.
 */
(() => {
  if (window.HA) return;
  const script = document.currentScript;
  const root = new URL("../../", script.src).href;

  // ---- Home Assistant around us, if any ----

  let element = null;
  try {
    element = window.top.document.querySelector("home-assistant");
  } catch (err) {
    // Embedded by another website.
  }
  const current = () => (element && element.hass) || null;
  const hass = () => {
    const value = current();
    if (!value) throw new Error("Home Assistant is not available. Check HA.available, and open the page from the Home Assistant sidebar.");
    return value;
  };

  // ---- Theme ----

  const LIGHT = {
    "primary-color": "#009ac7", "accent-color": "#ff9800", "text-primary-color": "#fff",
    "primary-text-color": "#141414", "secondary-text-color": "#5e5e5e", "disabled-text-color": "#bdbdbd",
    "primary-background-color": "#fafafa", "secondary-background-color": "#e5e5e5", "card-background-color": "#fff",
    "divider-color": "rgba(0,0,0,.12)", "error-color": "#db4437", "warning-color": "#ffa600", "success-color": "#43a047",
    "info-color": "#039be5", "state-icon-color": "#44739e", "state-active-color": "#ffc107", "ha-card-border-radius": "12px",
  };
  const DARK = {
    ...LIGHT,
    "primary-text-color": "#e1e1e1", "secondary-text-color": "#9b9b9b", "disabled-text-color": "#6f6f6f",
    "primary-background-color": "#111", "secondary-background-color": "#282828", "card-background-color": "#1c1c1c",
    "divider-color": "rgba(225,225,225,.12)",
  };
  const darkQuery = matchMedia("(prefers-color-scheme: dark)");
  const isDark = () => {
    const value = current();
    return value && value.themes ? Boolean(value.themes.darkMode) : darkQuery.matches;
  };
  const themeStyle = document.createElement("style");
  script.before(themeStyle);
  const applyTheme = () => {
    const colors = { ...(isDark() ? DARK : LIGHT) };
    if (current()) {
      const style = window.top.getComputedStyle(window.top.document.documentElement);
      for (const name of Object.keys(colors)) colors[name] = style.getPropertyValue(`--${name}`).trim() || colors[name];
    }
    // :where() lets the page override everything.
    themeStyle.textContent = `:where(:root){${Object.entries(colors).map(([name, value]) => `--${name}:${value}`).join(";")}}`;
    document.documentElement.dataset.theme = isDark() ? "dark" : "light";
  };
  applyTheme();
  darkQuery.addEventListener("change", applyTheme);

  // ---- HA ----

  const watchers = new Set();
  const runWatcher = (watcher) => {
    const states = hass().states;
    for (const id of watcher.ids || Object.keys({ ...watcher.last, ...states })) {
      const now = states[id];
      const before = watcher.last[id];
      if (watcher.started && now === before) continue;
      // Without a list of entities only changes are reported, not every entity.
      if (!watcher.started && !watcher.ids) continue;
      try {
        watcher.callback(now, before, id);
      } catch (err) {
        console.error(err);
      }
    }
    watcher.last = watcher.ids ? Object.fromEntries(watcher.ids.map((id) => [id, states[id]])) : states;
    watcher.started = true;
  };

  let markReady;
  const HA = {
    ready: new Promise((resolve) => (markReady = resolve)),
    get available() { return Boolean(current()); },
    get hass() { return hass(); },
    get states() { return hass().states; },
    get user() { return hass().user; },
    get darkMode() { return isDark(); },
    get data() { return {}; },
    on(entities, callback) {
      const watcher = { ids: entities === "*" ? null : [].concat(entities), callback, last: {}, started: false };
      watchers.add(watcher);
      if (current()) runWatcher(watcher);
      return () => watchers.delete(watcher);
    },
    callService: (domain, service, data, target) => hass().callService(domain, service, data, target),
    toggle: (entityId) => hass().callService("homeassistant", "toggle", { entity_id: entityId }),
    callApi: (method, path, data) => hass().callApi(method, path, data),
    callWS: (message) => hass().callWS(message),
    subscribeEvents: (callback, type) => hass().connection.subscribeEvents(callback, type),
    url: (path) => hass().hassUrl(path),
    navigate(path) {
      hass();
      window.top.history.pushState(null, "", path);
      window.top.dispatchEvent(new window.top.CustomEvent("location-changed", { detail: { replace: false } }));
    },
    moreInfo(entityId) {
      hass();
      element.dispatchEvent(new window.top.CustomEvent("hass-more-info", { detail: { entityId } }));
    },
  };
  Object.defineProperty(window, "HA", { value: HA });

  if (element) {
    let last;
    let themes;
    const check = () => {
      const now = current();
      if (!now || !now.states || now === last) return;
      last = now;
      if (now.themes !== themes) {
        themes = now.themes;
        applyTheme();
      }
      markReady(HA);
      for (const watcher of [...watchers]) runWatcher(watcher);
    };
    check();
    setInterval(check, 200);
  }

  // ---- Button to switch pages ----

  const isPart = () => {
    if (script.hasAttribute("data-home") || window.name === "html-pages-preview") return true;
    try {
      // A frame inside another page.
      return window.parent !== window && Boolean(window.parent.HA);
    } catch (err) {
      // Embedded elsewhere, such as in a dashboard card.
      return true;
    }
  };
  if (isPart()) return;

  const addSwitcher = () => {
    const holder = document.createElement("html-pages-switcher");
    const shadow = holder.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      [hidden] { display: none !important; }
      button, nav { position: fixed; z-index: 2147483647; right: calc(16px + env(safe-area-inset-right)); font: 14px system-ui, sans-serif;
        color: var(--primary-text-color); background: var(--card-background-color); border: 1px solid var(--divider-color); }
      button { bottom: calc(16px + env(safe-area-inset-bottom)); width: 44px; height: 44px; padding: 0; border-radius: 50%; display: grid;
        place-items: center; cursor: pointer; opacity: .75; box-shadow: 0 2px 8px rgba(0,0,0,.35); }
      button:hover, button:focus-visible { opacity: 1; }
      nav { bottom: calc(68px + env(safe-area-inset-bottom)); width: 240px; max-width: calc(100vw - 32px); max-height: calc(100vh - 100px);
        overflow: auto; padding: 6px; border-radius: 12px; box-shadow: 0 4px 16px rgba(0,0,0,.35); }
      a { display: flex; align-items: center; gap: 12px; padding: 10px; border-radius: 8px; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
      a:hover, a:focus-visible, a[aria-current] { background: var(--secondary-background-color); }
      i { flex: none; width: 24px; height: 24px; background: currentColor; -webkit-mask: var(--icon) center / contain no-repeat; mask: var(--icon) center / contain no-repeat; }
      @media print { :host { display: none; } }
    </style><nav hidden></nav><button aria-label="Switch page" aria-expanded="false"><i></i></button>`;
    const menu = shadow.querySelector("nav");
    const button = shadow.querySelector("button");
    const setIcon = (i, name) => i.style.setProperty("--icon", `url("${root}_app/icon/${name}.svg")`);
    setIcon(button.firstElementChild, "home");
    const close = () => {
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
    };
    const link = (href, icon, title) => {
      const a = document.createElement("a");
      a.href = href;
      if (icon !== "home" && location.href.startsWith(href)) a.setAttribute("aria-current", "page");
      const i = document.createElement("i");
      setIcon(i, icon);
      a.append(i, title);
      return a;
    };
    button.addEventListener("click", async () => {
      if (!menu.hidden) return close();
      menu.replaceChildren(link(root, "home", "Home"));
      menu.hidden = false;
      button.setAttribute("aria-expanded", "true");
      const { pages } = await (await fetch(`${root}_app/pages`)).json();
      menu.append(...pages.map((p) => link(`${root}${p.slug}/`, p.icon.replace("mdi:", ""), p.title)));
    });
    document.addEventListener("pointerdown", (ev) => { if (!ev.composedPath().includes(holder)) close(); });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !menu.hidden) {
        close();
        button.focus();
      }
    });
    document.body.append(holder);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addSwitcher);
  else addSwitcher();
})();

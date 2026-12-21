/* HTML Pages: the home page on its own port, with Home Assistant login. */

const { port, ssl } = window.htmlPagesPortal;
const HASS_URL = `${ssl ? "https" : "http"}://${location.hostname}:${port}`;
const TOKENS_KEY = "htmlPagesTokens";
const HAWS = window.HAWS;

// ---- Icons: the part of Home Assistant's <ha-icon> that pages need ----

let iconParts;
const iconFiles = new Map();
const loadJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
};
const iconPath = async (icon) => {
  const [set, name] = icon.split(":");
  if (set !== "mdi") return undefined;
  iconParts ??= loadJson("/static/mdi/iconMetadata.json");
  const { parts } = await iconParts;
  const part = parts.findLast((p) => p.start === undefined || name >= p.start);
  if (!iconFiles.has(part.file)) iconFiles.set(part.file, loadJson(`/static/mdi/${part.file}.json`));
  return (await iconFiles.get(part.file))[name];
};
customElements.define("ha-icon", class extends HTMLElement {
  set icon(icon) {
    this._icon = icon;
    this._show(icon);
  }

  async _show(icon) {
    const path = (await iconPath(icon).catch(() => undefined)) || (await iconPath("mdi:language-html5").catch(() => undefined));
    if (this._icon !== icon || !path) return;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.shadowRoot.innerHTML = `<style>:host{display:inline-flex}svg{width:var(--mdc-icon-size,24px);height:var(--mdc-icon-size,24px);fill:currentColor}</style><svg viewBox="0 0 24 24"><path/></svg>`;
    this.shadowRoot.querySelector("path").setAttribute("d", path);
  }
});

await import(`./html-pages.js${new URL(import.meta.url).search}`);

// ---- Screen ----

document.head.insertAdjacentHTML("beforeend", `<style>
  :root {
    --primary-color: #009ac7; --accent-color: #ff9800; --text-primary-color: #fff;
    --primary-text-color: #141414; --secondary-text-color: #5e5e5e; --disabled-text-color: #bdbdbd;
    --primary-background-color: #fafafa; --secondary-background-color: #e5e5e5; --card-background-color: #fff;
    --divider-color: rgba(0,0,0,.12); --error-color: #db4437; --warning-color: #ffa600; --success-color: #43a047;
    --info-color: #039be5; --state-icon-color: #44739e; --state-active-color: #ffc107; --ha-card-border-radius: 12px;
  }
  @media (prefers-color-scheme: dark) { :root {
    --primary-text-color: #e1e1e1; --secondary-text-color: #9b9b9b; --disabled-text-color: #6f6f6f;
    --primary-background-color: #111; --secondary-background-color: #282828; --card-background-color: #1c1c1c;
    --divider-color: rgba(225,225,225,.12);
  } }
  [hidden] { display: none !important; }
  html, body { height: 100%; margin: 0; }
  body { background: var(--primary-background-color); color: var(--primary-text-color); font: 14px system-ui, sans-serif; }
  #home { height: 100%; overflow: auto; }
  #home > header { display: flex; align-items: center; gap: 12px; max-width: 1100px; margin: 0 auto; padding: 24px 16px 0; box-sizing: border-box; }
  #home h1 { flex: 1; margin: 0; font-size: 24px; font-weight: 500; }
  #viewer { position: fixed; inset: 0; }
  #viewer html-page-frame { height: 100%; }
  .button { font: inherit; font-weight: 500; padding: 8px 14px; border-radius: 8px; cursor: pointer;
            border: 1px solid var(--divider-color); background: var(--card-background-color); color: inherit; }
  #switch { position: fixed; right: calc(16px + env(safe-area-inset-right)); bottom: calc(16px + env(safe-area-inset-bottom));
            width: 44px; height: 44px; padding: 0; border-radius: 50%; display: grid; place-items: center; opacity: .75;
            box-shadow: 0 2px 8px rgba(0,0,0,.35); }
  #switch:hover, #switch:focus-visible { opacity: 1; }
  #menu { position: fixed; right: calc(16px + env(safe-area-inset-right)); bottom: calc(68px + env(safe-area-inset-bottom)); width: 240px; max-width: calc(100vw - 32px);
          max-height: calc(100vh - 100px); overflow: auto; padding: 6px; box-sizing: border-box; border-radius: 12px;
          background: var(--card-background-color); border: 1px solid var(--divider-color); box-shadow: 0 4px 16px rgba(0,0,0,.35); }
  #menu a { display: flex; align-items: center; gap: 12px; padding: 10px; border-radius: 8px; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
  #menu a:hover, #menu a[aria-current] { background: var(--secondary-background-color); }
  #shade { position: fixed; inset: 0; }
  #notice { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); padding: 10px 16px; border-radius: 8px; background: #323232; color: #fff; }
  #problem { max-width: 420px; margin: 20vh auto 0; padding: 0 16px; text-align: center; line-height: 1.5; }
  dialog { width: min(420px, 92vw); box-sizing: border-box; border: 0; border-radius: 16px; padding: 20px; background: var(--card-background-color); color: var(--primary-text-color); }
  dialog::backdrop { background: rgba(0,0,0,.5); }
  dialog h2 { margin: 0 0 4px; font-size: 18px; font-weight: 500; }
  dialog table { width: 100%; margin: 12px 0; border-collapse: collapse; }
  dialog td { padding: 4px 0; vertical-align: top; overflow-wrap: anywhere; }
  dialog td:first-child { color: var(--secondary-text-color); padding-right: 12px; }
</style>`);
document.body.innerHTML = `
  <div id="problem" role="alert" hidden><p></p><button class="button"></button></div>
  <div id="home" hidden>
    <header><h1>HTML Pages</h1><button id="logout" class="button">Log out</button></header>
    <html-pages-grid></html-pages-grid>
  </div>
  <div id="viewer" hidden>
    <div id="shade" hidden></div>
    <nav id="menu" hidden></nav>
    <button id="switch" class="button" aria-label="Switch page" aria-expanded="false"><ha-icon></ha-icon></button>
  </div>
  <div id="notice" role="status" hidden>Connection lost. Reconnecting…</div>`;
const $ = (id) => document.getElementById(id);
$("switch").firstElementChild.icon = "mdi:home";
const grid = document.querySelector("html-pages-grid");

const showProblem = (text, action, onclick) => {
  $("home").hidden = $("viewer").hidden = true;
  $("problem").hidden = false;
  $("problem").firstElementChild.textContent = text;
  const button = $("problem").lastElementChild;
  button.textContent = action;
  button.onclick = onclick;
};

// ---- Login ----

const saveTokens = (tokens) => {
  if (tokens) localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  else localStorage.removeItem(TOKENS_KEY);
};
const loadTokens = async () => {
  try {
    return JSON.parse(localStorage.getItem(TOKENS_KEY)) || undefined;
  } catch (err) {
    return undefined;
  }
};
const loginAgain = () => {
  saveTokens(null);
  location.reload();
};

/** Remove what the login added to the address. */
const cleanAddress = () => {
  const query = new URLSearchParams(location.search);
  if (!query.has("auth_callback")) return;
  for (const name of ["auth_callback", "code", "state", "storeToken"]) query.delete(name);
  history.replaceState(null, "", location.pathname + (query.size ? `?${query}` : "") + location.hash);
};

const connect = async () => {
  let auth;
  try {
    auth = await HAWS.getAuth({ hassUrl: HASS_URL, limitHassInstance: true, saveTokens, loadTokens });
  } finally {
    cleanAddress();
  }
  return { auth, connection: await HAWS.createConnection({ auth }) };
};

// ---- Home Assistant data, in the same form as inside Home Assistant ----

let hass;
let frame;
const setHass = (changes) => {
  hass = { ...hass, ...changes };
  if (frame) frame.hass = hass;
};

const createHass = async ({ auth, connection }) => {
  const fetchWithAuth = async (path, init = {}) => {
    if (auth.expired) await auth.refreshAccessToken();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${auth.accessToken}`);
    return fetch(path, { ...init, headers });
  };
  const callApi = async (method, path, data, headers = {}) => {
    const init = { method, headers };
    if (data instanceof FormData) init.body = data;
    else if (data !== undefined) {
      init.body = JSON.stringify(data);
      init.headers = { "Content-Type": "application/json", ...headers };
    }
    const response = await fetchWithAuth(`/api/${path}`, init);
    const isJson = (response.headers.get("content-type") || "").includes("application/json");
    const body = isJson ? await response.json() : await response.text();
    if (!response.ok) throw { error: `Response error: ${response.status}`, status_code: response.status, body };
    return body;
  };
  const callWS = (message) => connection.sendMessagePromise(message);
  const callService = (domain, service, service_data, target, _notifyOnError, return_response) =>
    callWS({ type: "call_service", domain, service, service_data, target, ...(return_response ? { return_response } : {}) });

  const dark = matchMedia("(prefers-color-scheme: dark)");
  dark.addEventListener("change", () => setHass({ themes: { darkMode: dark.matches } }));

  const first = (subscribe, key) => new Promise((resolve) => {
    subscribe(connection, (value) => {
      setHass({ [key]: value });
      resolve();
    });
  });
  hass = {
    auth, connection, connected: true, themes: { darkMode: dark.matches }, services: {}, language: navigator.language,
    callApi, callWS, callService, fetchWithAuth, hassUrl: (path = "") => new URL(path, HASS_URL).href,
  };
  // Few pages need the list of services, so do not wait for it.
  first(HAWS.subscribeServices, "services");
  const needed = Promise.all([
    HAWS.getUser(connection).then((user) => setHass({ user })),
    first(HAWS.subscribeEntities, "states"),
    first(HAWS.subscribeConfig, "config"),
  ]);
  const timeout = new Promise((_, fail) => setTimeout(() => fail(new Error("Home Assistant sends no data")), 20000));
  await Promise.race([needed, timeout]);
};

// ---- Navigation ----

let pages = [];
const address = (page) => `/${page.slug}/`;

const closeMenu = () => {
  $("menu").hidden = $("shade").hidden = true;
  $("switch").setAttribute("aria-expanded", "false");
};

const loadPages = async () => {
  pages = await hass.callWS({ type: "html_pages/list" });
  grid.pages = pages;
};

const show = async () => {
  closeMenu();
  // Pages may use Home Assistant's own addresses: /page-<name>.
  const slug = decodeURIComponent(location.pathname).replace(/^\/|\/$/g, "");
  const inHass = slug.startsWith("page-") && !pages.some((p) => p.slug === slug) ? slug.slice(5) : slug;
  if (inHass !== slug) history.replaceState(null, "", `/${inHass}/`);

  const home = !inHass;
  $("problem").hidden = true;
  $("home").hidden = !home;
  $("viewer").hidden = home;
  const page = pages.find((p) => p.slug === inHass);
  document.title = home ? "HTML Pages" : page ? page.title : "Page not found";
  if (frame && (home || frame.dataset.slug !== inHass)) {
    // A new frame per page: nothing of the previous page keeps running.
    frame.remove();
    frame = undefined;
  }
  if (home) {
    loadPages().catch(() => {});
  } else if (!frame) {
    frame = document.createElement("html-page-frame");
    frame.dataset.slug = inHass;
    frame.page = inHass;
    frame.hass = hass;
    $("viewer").prepend(frame);
  }
};

const go = (path) => {
  history.pushState(null, "", path);
  show();
};

const openMenu = async () => {
  const link = (href, icon, title, current) => {
    const a = document.createElement("a");
    a.href = href;
    if (current) a.setAttribute("aria-current", "page");
    const image = document.createElement("ha-icon");
    image.icon = icon;
    a.append(image, title);
    a.addEventListener("click", (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      ev.preventDefault();
      go(href);
    });
    return a;
  };
  const fill = () => $("menu").replaceChildren(
    link("/", "mdi:home", "Home"),
    ...pages.map((p) => link(address(p), p.icon, p.title, frame && frame.dataset.slug === p.slug))
  );
  fill();
  $("menu").hidden = $("shade").hidden = false;
  $("switch").setAttribute("aria-expanded", "true");
  $("menu").querySelector("a").focus();
  await loadPages().then(fill, () => {});
};

$("switch").addEventListener("click", () => ($("menu").hidden ? openMenu() : closeMenu()));
$("shade").addEventListener("click", closeMenu);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !$("menu").hidden) {
    closeMenu();
    $("switch").focus();
  }
});
grid.address = address;
grid.addEventListener("open-page", (ev) => go(address(ev.detail)));
$("logout").addEventListener("click", async () => {
  await hass.auth.revoke().catch(() => {});
  hass.connection.close();
  saveTokens(null);
  showProblem("You are logged out.", "Log in", loginAgain);
});
window.addEventListener("popstate", show);

// HA.navigate(): our own pages open here, everything else in Home Assistant.
window.addEventListener("location-changed", () => {
  const path = location.pathname + location.search + location.hash;
  const slug = location.pathname.replace(/^\/(page-)?|\/$/g, "");
  if (!slug || pages.some((p) => p.slug === slug)) show();
  else location.replace(slug === "html-pages" ? "/" : HASS_URL + path);
});

// HA.moreInfo(): a simple version of Home Assistant's dialog.
document.addEventListener("hass-more-info", (ev) => {
  const id = ev.detail.entityId;
  const state = hass.states[id];
  const dialog = document.createElement("dialog");
  dialog.innerHTML = `<h2></h2><div></div><table></table><button class="button">Close</button>`;
  dialog.querySelector("h2").textContent = (state && state.attributes.friendly_name) || id;
  dialog.querySelector("div").textContent = state ? [state.state, state.attributes.unit_of_measurement].filter(Boolean).join(" ") : "Not found";
  for (const [name, value] of Object.entries(state ? state.attributes : {})) {
    const row = dialog.querySelector("table").insertRow();
    row.insertCell().textContent = name;
    row.insertCell().textContent = typeof value === "object" ? JSON.stringify(value) : value;
  }
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
});

// ---- Start ----

try {
  const connected = await connect();
  connected.connection.addEventListener("disconnected", () => ($("notice").hidden = false));
  connected.connection.addEventListener("ready", () => {
    $("notice").hidden = true;
    loadPages().catch(() => {});
  });
  connected.connection.addEventListener("reconnect-error", (_conn, err) => {
    if (err === HAWS.ERR_INVALID_AUTH) {
      $("notice").hidden = true;
      saveTokens(null);
      showProblem("Your login is no longer valid.", "Log in", loginAgain);
    }
  });
  await createHass(connected);
  await loadPages();
  show();
} catch (err) {
  console.error(err);
  if (err === HAWS.ERR_INVALID_AUTH || err === HAWS.ERR_INVALID_AUTH_CALLBACK) {
    saveTokens(null);
    showProblem("Logging in did not work, or your login has expired.", "Log in", loginAgain);
  } else {
    showProblem(`Home Assistant cannot be reached at ${HASS_URL}.`, "Try again", () => location.reload());
  }
}

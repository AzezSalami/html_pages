/* HTML Pages: page frame, sidebar page panel and dashboard card. */

/** Version of the integration, taken from the address of this file (?v=…). */
export const VERSION = new URL(import.meta.url).searchParams.get("v");

const define = (name, cls) => {
  if (!customElements.get(name)) customElements.define(name, cls);
};

/**
 * Home Assistant may create an element and set its properties before this file
 * has loaded. Such values hide our setters, so hand them over to the setters.
 */
export const adoptProperties = (element, ...names) => {
  for (const name of names) {
    if (!Object.hasOwn(element, name)) continue;
    const value = element[name];
    delete element[name];
    element[name] = value;
  }
};

/**
 * Shows one page in an iframe and connects it to Home Assistant.
 * Properties: hass, page (slug), data (any), file (optional file to show).
 */
class HtmlPageFrame extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: block; position: relative; overflow: hidden; }
        iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0;
                 background: #fff; color-scheme: light; }
        /* No white flash on dark themes while a page loads. */
        iframe.loading { visibility: hidden; }
        :host([transparent]) iframe { background: transparent; }
        p { margin: 0; padding: 16px; color: var(--error-color, #b00); }
        [hidden] { display: none; }
      </style>
      <iframe allow="fullscreen; clipboard-write; autoplay; microphone; camera; geolocation" hidden></iframe>
      <p hidden></p>`;
    this._iframe = this.shadowRoot.querySelector("iframe");
    this._message = this.shadowRoot.querySelector("p");
    this._host = { hass: undefined, data: undefined, listeners: new Set(), element: this };
    this._iframe.__htmlPagesHost = this._host;
    this._iframe.addEventListener("load", () => {
      if (this._url) this._iframe.classList.remove("loading");
    });
    this._onReconnect = () => this.refresh();
    adoptProperties(this, "data", "page", "hass");
  }

  set hass(hass) {
    const first = !this._host.hass;
    this._host.hass = hass;
    if (first) this._start();
    for (const listener of [...this._host.listeners]) listener();
  }

  set data(data) {
    this._host.data = data;
  }

  set page(page) {
    if (this._page === page) return;
    this._page = page;
    this.refresh();
  }

  connectedCallback() {
    this._start();
  }

  disconnectedCallback() {
    if (this._connection) this._connection.removeEventListener("ready", this._onReconnect);
    this._connection = undefined;
    // The browser discards the iframe content now; load it again if re-added.
    this._url = undefined;
  }

  _start() {
    if (!this.isConnected || !this._host.hass || this._connection) return;
    this._connection = this._host.hass.connection;
    // Page addresses change when Home Assistant restarts.
    this._connection.addEventListener("ready", this._onReconnect);
    this.refresh();
  }

  /** Look up the page address and show it. `reload` forces a fresh load. */
  async refresh(reload = false) {
    if (!this.isConnected || !this._host.hass || !this._page) return;
    const request = (this._request = {});
    let pages;
    try {
      pages = await this._host.hass.callWS({ type: "html_pages/list" });
    } catch (err) {
      // While Home Assistant starts, the integration may not be loaded yet.
      if (request !== this._request || !this.isConnected) return;
      if (!this._url) this._showMessage(err.message || "HTML Pages is not available");
      this._retry = setTimeout(() => request === this._request && this.refresh(), 5000);
      return;
    }
    if (request !== this._request || !this.isConnected) return;
    const page = pages.find((p) => p.slug === this._page);
    if (!page) {
      this._url = undefined;
      this._showMessage(`Page "${this._page}" does not exist or you may not open it.`);
      return;
    }
    const url = page.base_url + page.entry.split("/").map(encodeURIComponent).join("/");
    if (url === this._url && !reload) return;
    if (!this._url) {
      this._iframe.classList.add("loading");
      // Do not wait for slow images or scripts forever.
      setTimeout(() => this._iframe.classList.remove("loading"), 1500);
    }
    this._url = url;
    this._message.hidden = true;
    this._iframe.hidden = false;
    // replace() keeps the browser's back button working as expected.
    this._iframe.contentWindow.location.replace(new URL(url, location.origin).href);
  }

  _showMessage(text) {
    this._message.textContent = text;
    this._message.hidden = false;
    this._iframe.hidden = true;
  }
}
define("html-page-frame", HtmlPageFrame);

/** Full-screen page opened from the sidebar. */
class HtmlPagePanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: flex; flex-direction: column; height: calc(100dvh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px)); }
        header { display: none; align-items: center; gap: 8px; height: 48px; flex: none; padding: 0 4px;
                 background: var(--app-header-background-color, var(--primary-color));
                 color: var(--app-header-text-color, #fff); font-size: 18px; }
        header.show { display: flex; }
        button { background: none; border: 0; color: inherit; padding: 12px; cursor: pointer; line-height: 0; }
        html-page-frame { flex: 1; min-height: 0; }
      </style>
      <header>
        <button aria-label="Menu"><svg width="24" height="24" fill="currentColor"><path d="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z"/></svg></button>
        <span></span>
      </header>
      <html-page-frame></html-page-frame>`;
    this._header = this.shadowRoot.querySelector("header");
    this._frame = this.shadowRoot.querySelector("html-page-frame");
    this.shadowRoot.querySelector("button").addEventListener("click", () =>
      this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }))
    );
    adoptProperties(this, "panel", "narrow", "hass");
  }

  set hass(hass) {
    this._hass = hass;
    this._frame.hass = hass;
    this._updateHeader();
  }

  set narrow(narrow) {
    this._narrow = narrow;
    this._updateHeader();
  }

  set panel(panel) {
    this.shadowRoot.querySelector("span").textContent = panel.config.title;
    this._frame.page = panel.config.page;
  }

  // Only needed when the sidebar is not visible.
  _updateHeader() {
    const hidden = this._hass && this._hass.dockedSidebar === "always_hidden";
    this._header.classList.toggle("show", Boolean(this._narrow || hidden));
  }
}
define("html-page-panel", HtmlPagePanel);

/** Tiles for all pages. Fires `open-page`; `address(page)` gives the links. */
class HtmlPagesGrid extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: block; max-width: 1100px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
        div { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
        a { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 130px;
            padding: 12px; box-sizing: border-box; text-align: center; text-decoration: none; overflow-wrap: anywhere;
            font-size: 15px; font-weight: 500; color: var(--primary-text-color); background: var(--card-background-color);
            border: 1px solid var(--divider-color); border-radius: var(--ha-card-border-radius, 12px); }
        a:hover, a:focus-visible { border-color: var(--primary-color); }
        ha-icon { --mdc-icon-size: 40px; color: var(--primary-color); }
        p, footer { color: var(--secondary-text-color); }
        footer { margin-top: 24px; font-size: 12px; text-align: center; }
      </style><div></div><p hidden>There are no pages yet. An administrator can add them in Home Assistant: HTML Pages, then Manage.</p><footer>HTML Pages ${VERSION}</footer>`;
    adoptProperties(this, "address", "pages");
  }

  set pages(pages) {
    this.shadowRoot.querySelector("p").hidden = pages.length > 0;
    this.shadowRoot.querySelector("div").replaceChildren(...pages.map((page) => {
      const link = document.createElement("a");
      link.href = this.address(page);
      const icon = document.createElement("ha-icon");
      icon.icon = page.icon;
      link.append(icon, page.title);
      link.addEventListener("click", (ev) => {
        // Leave opening in a new tab to the browser.
        if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
        ev.preventDefault();
        this.dispatchEvent(new CustomEvent("open-page", { detail: page }));
      });
      return link;
    }));
  }
}
define("html-pages-grid", HtmlPagesGrid);

/** "HTML Pages" in the sidebar: tiles for everyone, managing for administrators. */
class HtmlPagesHomePanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: block; overflow: auto; background: var(--primary-background-color);
                height: calc(100dvh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px)); }
        header { position: sticky; top: 0; display: flex; align-items: center; gap: 8px; height: 56px; padding: 0 12px;
                 background: var(--app-header-background-color, var(--primary-color));
                 color: var(--app-header-text-color, #fff); font-size: 20px; }
        button { background: none; border: 0; color: inherit; padding: 12px; cursor: pointer; line-height: 0; }
        span { flex: 1; }
        #manage { font: inherit; font-size: 14px; font-weight: 500; line-height: 1; border-radius: 8px;
                  border: 1px solid currentColor; padding: 9px 14px; }
        [hidden] { display: none !important; }
      </style>
      <div id="home"><header>
        <button aria-label="Menu"><svg width="24" height="24" fill="currentColor"><path d="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z"/></svg></button>
        <span>HTML Pages</span>
        <button id="manage" hidden>Manage</button>
      </header>
      <html-pages-grid></html-pages-grid></div>`;
    this._home = this.shadowRoot.querySelector("#home");
    this._manage = this.shadowRoot.querySelector("#manage");
    this._manage.addEventListener("click", () => this._openManager());
    this._grid = this.shadowRoot.querySelector("html-pages-grid");
    this._grid.address = (page) => `/page-${page.slug}`;
    this._grid.addEventListener("open-page", (ev) => {
      history.pushState(null, "", `/page-${ev.detail.slug}`);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    });
    this.shadowRoot.querySelector("button").addEventListener("click", () =>
      this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }))
    );
    adoptProperties(this, "hass");
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    this._manage.hidden = !hass.user.is_admin;
    if (this._manager) this._manager.hass = hass;
    if (first && this.isConnected) this._load();
  }

  connectedCallback() {
    if (this._hass) this._load();
  }

  async _load() {
    this._grid.pages = await this._hass.callWS({ type: "html_pages/list" }).catch(() => []);
  }

  async _openManager() {
    this._manage.disabled = true;
    try {
      await import(`./manager.js?v=${VERSION}`);
    } finally {
      this._manage.disabled = false;
    }
    if (this._manager) return;
    this._manager = document.createElement("html-pages-manager");
    this._manager.addEventListener("close-manager", () => {
      this._manager.remove();
      this._manager = undefined;
      this._home.hidden = false;
      this._load();
    });
    this._manager.hass = this._hass;
    this._home.hidden = true;
    this.shadowRoot.append(this._manager);
  }
}
define("html-pages-home-panel", HtmlPagesHomePanel);

/** Dashboard card. */
class HtmlPageCard extends HTMLElement {
  constructor() {
    super();
    adoptProperties(this, "hass");
  }

  static async getStubConfig(hass) {
    const pages = await hass.callWS({ type: "html_pages/list" }).catch(() => []);
    return { page: pages.length ? pages[0].slug : "" };
  }

  static getConfigElement() {
    return document.createElement("html-page-card-editor");
  }

  setConfig(config) {
    if (config.page !== undefined && typeof config.page !== "string") throw new Error("'page' must be the address of a page");
    if (config.height !== undefined && !/^\d+(\.\d+)?(px|vh|dvh|em|rem)?$/.test(String(config.height))) {
      throw new Error("'height' must be a size like 400 or 50vh");
    }
    if (!this._frame) {
      this.attachShadow({ mode: "open" }).innerHTML = `
        <style>
          :host { display: block; height: 100%; }
          ha-card { display: flex; flex-direction: column; height: 100%; overflow: hidden; box-sizing: border-box; }
          ha-card.plain { background: none; border: 0; box-shadow: none; }
          .title { padding: 12px 16px; font-size: 18px; }
          .title:empty { display: none; }
          html-page-frame { flex: 1 1 300px; min-height: 0; }
        </style>
        <ha-card><div class="title"></div><html-page-frame></html-page-frame></ha-card>`;
      this._frame = this.shadowRoot.querySelector("html-page-frame");
    }
    this._config = config;
    this.shadowRoot.querySelector(".title").textContent = config.title || "";
    this.shadowRoot.querySelector("ha-card").classList.toggle("plain", Boolean(config.transparent));
    this._frame.toggleAttribute("transparent", Boolean(config.transparent));
    const height = String(config.height ?? "");
    this._frame.style.flex = height ? `0 0 ${/^[\d.]+$/.test(height) ? `${height}px` : height}` : "";
    this._frame.data = config.data;
    this._frame.page = config.page;
    if (this._hass) this._frame.hass = this._hass;
  }

  set hass(hass) {
    this._hass = hass;
    if (this._frame) this._frame.hass = hass;
  }

  getCardSize() {
    return Math.ceil((parseInt(this._config.height, 10) || 300) / 50);
  }

  getGridOptions() {
    // A fixed height decides the number of rows itself.
    return this._config.height ? { columns: 12 } : { columns: 12, rows: 6, min_rows: 2, min_columns: 3 };
  }
}
define("html-page-card", HtmlPageCard);

const LABELS = {
  page: "Page",
  title: "Title (optional)",
  height: "Height, e.g. 400 or 50vh (optional)",
  transparent: "Transparent background",
  data: "Data passed to the page as HA.data (optional)",
};

class HtmlPageCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      hass.callWS({ type: "html_pages/list" }).then(
        (pages) => { this._pages = pages; this._render(); },
        () => { this._pages = []; this._render(); }
      );
    } else if (this._form) {
      this._form.hass = hass;
    }
  }

  _render() {
    if (!this._config || !this._pages) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (field) => LABELS[field.name] || field.name;
      this._form.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        const config = { ...ev.detail.value };
        for (const key of ["title", "height", "data"]) if (config[key] === "" || config[key] == null) delete config[key];
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
      });
      this._form.schema = [
        { name: "page", required: true, selector: { select: { mode: "dropdown", options: this._pages.map((p) => ({ value: p.slug, label: p.title })) } } },
        { name: "title", selector: { text: {} } },
        { name: "height", selector: { text: {} } },
        { name: "transparent", selector: { boolean: {} } },
        { name: "data", selector: { object: {} } },
      ];
      this.append(this._form);
    }
    this._form.hass = this._hass;
    this._form.data = this._config;
  }
}
define("html-page-card-editor", HtmlPageCardEditor);

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === "html-page-card")) {
  window.customCards.push({
    type: "html-page-card",
    name: "HTML Page",
    description: "Shows one of your own HTML/JS pages.",
  });
}

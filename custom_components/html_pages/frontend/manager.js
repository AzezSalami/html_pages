/* HTML Pages: the administrator screen for adding and editing pages. */
const { adoptProperties, VERSION } = await import(`./html-pages.js${new URL(import.meta.url).search}`);

const TEXT_FILE = /\.(html?|m?js|css|json|txt|md|svg|xml|csv|ya?ml|webmanifest|map|ts)$/i;
const slugify = (text) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const formatSize = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

/** Small DOM builder; text is always inserted as text, never as HTML. */
const h = (tag, props = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== "list") el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
};

const STYLE = `
  :host { display: block; height: calc(100dvh - var(--safe-area-inset-top, 0px) - var(--safe-area-inset-bottom, 0px)); overflow: auto; background: var(--primary-background-color);
          color: var(--primary-text-color); font-size: 14px; }
  * { box-sizing: border-box; }
  header { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 8px; min-height: 56px;
           padding: 0 12px; background: var(--app-header-background-color, var(--primary-color));
           color: var(--app-header-text-color, #fff); }
  header h1 { flex: 1; margin: 0; font-size: 20px; font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  header button { background: none; border: 0; color: inherit; }
  main { max-width: 900px; margin: 0 auto; padding: 16px; }
  main.wide { max-width: none; }
  .card { background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 12px;
          padding: 16px; margin-bottom: 12px; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .grow { flex: 1; min-width: 160px; }
  .name { font-size: 16px; font-weight: 500; }
  a { color: var(--primary-color); }
  .version { font-size: 12px; text-align: center; margin-top: 24px; }
  .muted { color: var(--secondary-text-color); }
  .drop { border: 2px dashed var(--divider-color); text-align: center; padding: 24px; }
  .drop.over { border-color: var(--primary-color); }
  .drop .row { justify-content: center; margin-top: 12px; }
  button, .button { font: inherit; font-weight: 500; padding: 8px 14px; border-radius: 8px; cursor: pointer;
           border: 1px solid var(--divider-color); background: transparent; color: var(--primary-text-color); }
  button.primary { background: var(--primary-color); border-color: var(--primary-color); color: var(--text-primary-color, #fff); }
  button.danger { color: var(--error-color); }
  button:disabled { opacity: .5; cursor: default; }
  button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
  label.field { display: block; margin-bottom: 12px; }
  label.field span { display: block; margin-bottom: 4px; color: var(--secondary-text-color); }
  label.check { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; }
  input[type=text], select, textarea { font: inherit; width: 100%; padding: 8px 10px; border-radius: 8px;
      border: 1px solid var(--divider-color); background: var(--primary-background-color); color: inherit; }
  dialog { width: min(440px, 92vw); border: 0; border-radius: 16px; padding: 20px; background: var(--card-background-color); color: var(--primary-text-color); }
  dialog::backdrop { background: rgba(0,0,0,.5); }
  dialog h2 { margin: 0 0 16px; font-size: 18px; font-weight: 500; }
  dialog .row { justify-content: flex-end; }
  .error { color: var(--error-color); min-height: 1.2em; margin: 0 0 8px; }
  .editor { display: grid; grid-template-columns: 220px 1fr 1fr; gap: 12px; height: calc(100vh - 88px); }
  .editor > div { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--card-background-color);
      border: 1px solid var(--divider-color); border-radius: 12px; overflow: hidden; }
  .bar { display: flex; align-items: center; gap: 6px; padding: 8px; border-bottom: 1px solid var(--divider-color); min-height: 52px; }
  .bar b { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
  .bar button { padding: 6px 10px; }
  .files { flex: 1; overflow: auto; }
  .file { display: flex; align-items: center; }
  .file button { border: 0; border-radius: 0; text-align: left; font-weight: 400; }
  .file button:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .file.active { background: var(--secondary-background-color); }
  textarea.code { flex: 1; border: 0; border-radius: 0; resize: none; font: 13px/1.5 ui-monospace, Consolas, monospace; tab-size: 2; white-space: pre; }
  html-page-frame { flex: 1; }
  .toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); padding: 12px 18px; border-radius: 8px;
           background: #323232; color: #fff; z-index: 5; max-width: 90vw; }
  @media (max-width: 1000px) {
    .editor { grid-template-columns: 1fr; height: auto; }
    .editor > div { height: 60vh; }
    .editor > div:first-child { height: 220px; }
  }`;

class HtmlPagesManager extends HTMLElement {
  constructor() {
    super();
    this._root = this.attachShadow({ mode: "open" });
    this._beforeUnload = (ev) => { if (this._dirty) ev.preventDefault(); };
    adoptProperties(this, "hass");
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (this._preview) this._preview.hass = hass;
    if (first) this._showList();
  }

  connectedCallback() { window.addEventListener("beforeunload", this._beforeUnload); }
  disconnectedCallback() { window.removeEventListener("beforeunload", this._beforeUnload); }

  // ---- helpers ----

  _ws(type, data = {}) { return this._hass.callWS({ type: `html_pages/${type}`, ...data }); }

  async _file(method, slug, path, body) {
    const url = `/api/html_pages/file/${slug}/${path.split("/").map(encodeURIComponent).join("/")}`;
    const response = await this._hass.fetchWithAuth(url, { method, body });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `Request failed (${response.status})`);
    }
    return response;
  }

  _toast(text) {
    this._root.querySelector(".toast")?.remove();
    const toast = h("div", { className: "toast", role: "status" }, text);
    this._root.append(toast);
    setTimeout(() => toast.remove(), 5000);
  }

  /** Run an action and show any error. */
  async _try(action) {
    try {
      return await action();
    } catch (err) {
      this._toast(err.message || String(err));
      return undefined;
    }
  }

  _layout(title, back, actions, main) {
    this._preview = undefined;
    const menu = () => this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }));
    this._root.replaceChildren(
      h("style", {}, STYLE),
      h("header", {},
        h("button", { onclick: back || menu, title: back ? "Back" : "Menu", ariaLabel: back ? "Back" : "Menu" },
          h("ha-icon", { icon: back ? "mdi:arrow-left" : "mdi:menu" })),
        h("h1", {}, title), actions),
      main
    );
  }

  _dialog(title, body, action, onconfirm, danger = false) {
    const error = h("p", { className: "error" });
    const confirm = h("button", { type: "submit", className: danger ? "danger" : "primary" }, action);
    const dialog = h("dialog", { onclose: () => dialog.remove() },
      h("form", {
        onsubmit: async (ev) => {
          ev.preventDefault();
          confirm.disabled = true;
          error.textContent = "";
          try {
            await onconfirm();
            dialog.close();
          } catch (err) {
            error.textContent = err.message || String(err);
          }
          confirm.disabled = false;
        },
      }, h("h2", {}, title), body, error,
      h("div", { className: "row" }, h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), confirm)));
    this._root.append(dialog);
    dialog.showModal();
  }

  // ---- page list ----

  async _showList() {
    const pages = (await this._try(() => this._ws("list", { scan: true }))) || [];
    const picker = (props) => h("input", { type: "file", multiple: true, hidden: true, ...props,
      onchange: (ev) => { const files = [...ev.target.files]; ev.target.value = ""; this._newFromFiles(files.map((file) => ({ file, path: file.webkitRelativePath || file.name }))); } });
    const files = picker({});
    const folder = picker({ webkitdirectory: true });
    const drop = h("div", {
      className: "card drop",
      ondragover: (ev) => { ev.preventDefault(); drop.classList.add("over"); },
      ondragleave: () => drop.classList.remove("over"),
      ondrop: async (ev) => {
        ev.preventDefault();
        drop.classList.remove("over");
        this._newFromFiles(await this._dropped(ev.dataTransfer));
      },
    }, "Drop an HTML file or a whole folder here to add a page",
    h("div", { className: "row" },
      h("button", { onclick: () => files.click() }, "Choose files"),
      h("button", { onclick: () => folder.click() }, "Choose folder"),
      h("button", { className: "primary", onclick: () => this._newEmpty() }, "Start from a template")), files, folder);

    const portal = await this._ws("portal").catch(() => null);
    const homeUrl = portal && `${portal.ssl ? "https" : "http"}://${location.hostname}:${portal.port}/`;
    this._layout("HTML Pages", null, null, h("main", {}, drop,
      homeUrl && h("p", {}, "Home page: ", h("a", { href: homeUrl, target: "_blank", rel: "noopener" }, homeUrl)),
      pages.map((page) => h("div", { className: "card row" },
        h("ha-icon", { icon: page.icon }),
        h("div", { className: "grow" },
          h("div", { className: "name" }, page.title),
          h("div", { className: "muted" }, `/page-${page.slug}`, page.sidebar ? "" : " · not in sidebar", page.admin_only ? " · admins only" : "")),
        h("button", { onclick: () => this._navigate(`/page-${page.slug}`) }, "Open"),
        h("button", { onclick: () => this._showEditor(page) }, "Edit"),
        h("button", { onclick: () => this._settings(page) }, "Settings"),
        h("button", { className: "danger", onclick: () => this._deletePage(page) }, "Delete"))),
      !pages.length && h("p", { className: "muted" }, "No pages yet."),
      h("p", { className: "muted version" }, `Version ${VERSION}`)));
  }

  _navigate(path) {
    history.pushState(null, "", path);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  /** Read dropped files, including the contents of folders. */
  async _dropped(transfer) {
    // Entries must be collected before the first await.
    const entries = [...transfer.items].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
    const result = [];
    const walk = async (entry, prefix) => {
      if (entry.isFile) {
        const file = await new Promise((ok, fail) => entry.file(ok, fail));
        result.push({ file, path: prefix + entry.name });
        return;
      }
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((ok, fail) => reader.readEntries(ok, fail));
        if (!batch.length) break;
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      }
    };
    await this._try(async () => { for (const entry of entries) await walk(entry, ""); });
    return result;
  }

  _pageForm(title) {
    const name = h("input", { type: "text", required: true, maxLength: 100, value: title });
    const slug = h("input", { type: "text", required: true, pattern: "[a-z0-9][a-z0-9_\\-]*", maxLength: 63, value: slugify(title) });
    let edited = false;
    slug.addEventListener("input", () => (edited = true));
    name.addEventListener("input", () => { if (!edited) slug.value = slugify(name.value); });
    return { name, slug, body: [
      h("label", { className: "field" }, h("span", {}, "Title"), name),
      h("label", { className: "field" }, h("span", {}, "Address (a-z, 0-9, - and _), opens at /page-…"), slug)] };
  }

  _newEmpty() {
    const form = this._pageForm("");
    this._dialog("New page", form.body, "Create", async () => {
      const page = await this._ws("create", { slug: form.slug.value, title: form.name.value });
      this._showEditor(page);
    });
  }

  _newFromFiles(items) {
    // Skip hidden files such as .git and .DS_Store.
    items = items.filter(({ path }) => !path.split("/").some((part) => part.startsWith(".")));
    if (!items.length) return;
    // Uploading one folder: its content becomes the page.
    const top = items[0].path.split("/")[0];
    const isFolder = items.every(({ path }) => path.startsWith(`${top}/`));
    if (isFolder) items = items.map(({ file, path }) => ({ file, path: path.slice(top.length + 1) }));
    const html = items.filter(({ path }) => /\.html?$/i.test(path));
    if (!html.length) { this._toast("There is no HTML file in this selection."); return; }
    const form = this._pageForm(isFolder ? top : html[0].path.replace(/^.*\/|\.html?$/gi, ""));
    let created;
    this._dialog(`Add page (${items.length} file${items.length > 1 ? "s" : ""})`, form.body, "Upload", async () => {
      // If an upload fails, trying again continues with the page already made.
      if (!created) {
        created = await this._ws("create", { slug: form.slug.value, title: form.name.value, starter: false });
        form.slug.disabled = form.name.disabled = true;
      }
      for (const { file, path } of items) await this._file("PUT", created.slug, path, file);
      this._toast("Page added.");
      this._showList();
    });
  }

  async _settings(page) {
    const files = await this._try(() => this._ws("files", { slug: page.slug }));
    if (!files) return;
    const html = files.map((f) => f.path).filter((p) => /\.html?$/i.test(p));
    const title = h("input", { type: "text", required: true, maxLength: 100, value: page.title });
    const icon = h("input", { type: "text", required: true, value: page.icon });
    const preview = h("ha-icon", { icon: page.icon });
    icon.addEventListener("input", () => { if (/^[a-z0-9_-]+:[a-z0-9_-]+$/.test(icon.value)) preview.icon = icon.value; });
    const sidebar = h("input", { type: "checkbox", checked: page.sidebar });
    const admin = h("input", { type: "checkbox", checked: page.admin_only });
    const entry = h("select", {}, html.map((p) => h("option", { value: p, selected: p === page.entry }, p)));
    this._dialog(`Settings for ${page.title}`, [
      h("label", { className: "field" }, h("span", {}, "Title"), title),
      h("label", { className: "field" }, h("span", {}, "Icon ", preview), icon),
      html.length > 1 && h("label", { className: "field" }, h("span", {}, "Start file"), entry),
      h("label", { className: "check" }, sidebar, "Show in sidebar"),
      h("label", { className: "check" }, admin, "Only administrators may open it"),
    ], "Save", async () => {
      await this._ws("update", { slug: page.slug, title: title.value, icon: icon.value.trim(), sidebar: sidebar.checked,
        admin_only: admin.checked, ...(html.length > 1 ? { entry: entry.value } : {}) });
      this._showList();
    });
  }

  _deletePage(page) {
    this._dialog(`Delete ${page.title}?`, h("p", {}, "The page and all its files are deleted permanently."), "Delete", async () => {
      await this._ws("delete", { slug: page.slug });
      this._showList();
    }, true);
  }

  // ---- editor ----

  _leaveOk() {
    if (this._dirty && !confirm("Discard unsaved changes?")) return false;
    this._dirty = false;
    return true;
  }

  async _showEditor(page) {
    this._dirty = false;
    let current;
    let loaded = false;
    const list = h("div", { className: "files" });
    const name = h("b", {}, "");
    const code = h("textarea", { className: "code", spellcheck: false, disabled: true, ariaLabel: "File content" });
    const save = h("button", { className: "primary", disabled: true }, "Save");
    const setDirty = (dirty) => {
      this._dirty = dirty;
      save.disabled = !dirty;
      name.textContent = `${current || ""}${dirty ? " •" : ""}`;
    };

    const showFiles = async () => {
      const files = (await this._try(() => this._ws("files", { slug: page.slug }))) || [];
      list.replaceChildren(...files.map(({ path, size }) => h("div", { className: `file${path === current ? " active" : ""}` },
        h("button", { title: `${path} (${formatSize(size)})`, onclick: () => open(path) }, path),
        h("button", { className: "danger", title: `Delete ${path}`, ariaLabel: `Delete ${path}`, onclick: () =>
          this._dialog(`Delete ${path}?`, h("p", {}, "This cannot be undone."), "Delete", async () => {
            await this._file("DELETE", page.slug, path);
            if (path === current) { current = undefined; loaded = false; code.value = ""; code.disabled = true; setDirty(false); }
            await showFiles();
            preview.refresh(true);
          }, true) }, "×"))));
      return files;
    };

    const open = async (path) => {
      if (!this._leaveOk()) return;
      loaded = false;
      code.disabled = true;
      current = path;
      setDirty(false);
      if (!TEXT_FILE.test(path)) {
        code.value = "This file cannot be edited as text. Upload a new version to replace it.";
      } else {
        const text = await this._try(async () => (await this._file("GET", page.slug, path)).text());
        if (current !== path) return;
        code.value = text ?? "";
        loaded = text !== undefined;
        code.disabled = !loaded;
        code.scrollTop = 0;
      }
      showFiles();
    };

    const doSave = () => this._try(async () => {
      if (!this._dirty || !loaded) return;
      const text = code.value;
      await this._file("PUT", page.slug, current, text);
      // Keep the marker if typing continued during the upload.
      setDirty(code.value !== text);
      preview.refresh(true);
    });

    save.addEventListener("click", doSave);
    code.addEventListener("input", () => setDirty(true));
    code.addEventListener("keydown", (ev) => {
      // Home Assistant has single-key shortcuts; keep typing to ourselves.
      ev.stopPropagation();
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); doSave(); }
      else if (ev.key === "Tab" && !ev.shiftKey && !ev.ctrlKey && !ev.altKey) {
        ev.preventDefault();
        code.setRangeText("  ", code.selectionStart, code.selectionEnd, "end");
        setDirty(true);
      }
    });

    const upload = h("input", { type: "file", multiple: true, hidden: true, onchange: () => this._try(async () => {
      const files = [...upload.files];
      upload.value = "";
      if (files.some((f) => f.name === current) && !this._leaveOk()) return;
      for (const file of files) await this._file("PUT", page.slug, file.name, file);
      await showFiles();
      if (files.some((f) => f.name === current)) await open(current);
      preview.refresh(true);
    }) });

    const newFile = () => {
      const path = h("input", { type: "text", required: true, placeholder: "script.js or css/style.css" });
      this._dialog("New file", h("label", { className: "field" }, h("span", {}, "File name"), path), "Create", async () => {
        const files = await this._ws("files", { slug: page.slug });
        if (files.some((f) => f.path === path.value)) throw new Error("This file already exists.");
        await this._file("PUT", page.slug, path.value, "");
        await showFiles();
        open(path.value);
      });
    };

    const preview = h("html-page-frame", { page: page.slug });
    this._layout(page.title, () => this._leaveOk() && this._showList(),
      h("button", { onclick: () => this._leaveOk() && this._navigate(`/page-${page.slug}`) }, "Open page"),
      h("main", { className: "wide" }, h("div", { className: "editor" },
        h("div", {}, h("div", { className: "bar" }, h("button", { onclick: newFile }, "New file"),
          h("button", { onclick: () => upload.click() }, "Upload"), upload), list),
        h("div", {}, h("div", { className: "bar" }, name, save), code),
        h("div", {}, h("div", { className: "bar" }, h("b", {}, "Preview"),
          h("button", { onclick: () => preview.refresh(true) }, "Reload")), preview))));
    this._preview = preview;
    preview.hass = this._hass;

    const files = await showFiles();
    if (files.some((f) => f.path === page.entry)) open(page.entry);
  }
}
if (!customElements.get("html-pages-manager")) customElements.define("html-pages-manager", HtmlPagesManager);

/* HTML Pages: the home page and, inside Home Assistant, the manage screen. */
const ROOT = new URL("../../", import.meta.url).href;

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

const icon = (name, props = {}) => {
  const el = h("span", { className: "icon", ...props });
  el.style.setProperty("--icon", `url("${ROOT}_app/icon/${name.replace("mdi:", "")}.svg")`);
  return el;
};

class App {
  constructor() {
    this._root = document.body;
    window.addEventListener("beforeunload", (ev) => { if (this._dirty) ev.preventDefault(); });
  }

  async start() {
    await this._showHome();
  }

  // ---- helpers ----

  async _request(path, init) {
    const response = await fetch(`${ROOT}_app/${path}`, init);
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.message || `Request failed (${response.status})`);
    }
    return response;
  }

  async _call(action, data) {
    const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
    return (await this._request(`manage/${action}`, init)).json();
  }

  async _info() { return (await this._request("pages")).json(); }

  _file(method, slug, path, body) {
    return this._request(`file/${slug}/${path.split("/").map(encodeURIComponent).join("/")}`, { method, body });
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
    const wide = main.classList.contains("wide") ? "wide" : "";
    this._root.replaceChildren(
      h("header", { className: wide },
        back && h("button", { className: "back", onclick: back, title: "Back", ariaLabel: "Back" }, icon("arrow-left")),
        h("h1", {}, title), actions || ""),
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

  // ---- home page ----

  async _showHome() {
    const info = await this._try(() => this._info());
    if (!info) return;
    this._layout("HTML Pages", null, info.manage && h("button", { onclick: () => this._showList() }, "Manage"), h("main", {},
      h("div", { className: "tiles" }, info.pages.map((page) =>
        h("a", { className: "tile", href: `${ROOT}${page.slug}/` }, icon(page.icon), page.title))),
      !info.pages.length && h("p", { className: "muted" }, info.manage
        ? "There are no pages yet. Choose Manage to add one."
        : "There are no pages to show. Add pages in Home Assistant: HTML Pages, then Manage."),
      h("footer", {}, `HTML Pages ${info.version}`)));
  }

  // ---- page list ----

  async _showList() {
    const [info, { port }] = (await this._try(async () => [await this._info(), await (await this._request("port")).json()])) || [{ pages: [] }, {}];
    const { pages } = info;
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

    const homeUrl = port && `http://${location.hostname}:${port}/`;
    this._layout("Manage pages", () => this._showHome(), null, h("main", {}, drop,
      homeUrl && h("p", {}, "Home page without login: ", h("a", { href: homeUrl, target: "_blank", rel: "noopener" }, homeUrl)),
      pages.map((page) => h("div", { className: "card row" },
        icon(page.icon),
        h("div", { className: "grow" },
          h("div", { className: "name" }, page.title),
          h("div", { className: "muted" }, `/${page.slug}/`, page.public ? "" : " · only inside Home Assistant")),
        h("button", { onclick: () => this._navigate(page) }, "Open"),
        h("button", { onclick: () => this._showEditor(page) }, "Edit"),
        h("button", { onclick: () => this._settings(page) }, "Settings"),
        h("button", { className: "danger", onclick: () => this._deletePage(page) }, "Delete"))),
      !pages.length && h("p", { className: "muted" }, "No pages yet."),
      h("footer", {}, `HTML Pages ${info.version || ""}`)));
  }

  _navigate(page) { location.href = `${ROOT}${page.slug}/`; }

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
      h("label", { className: "field" }, h("span", {}, "Address (a-z, 0-9, - and _), for example: clock"), slug)] };
  }

  _newEmpty() {
    const form = this._pageForm("");
    this._dialog("New page", form.body, "Create", async () => {
      const page = await this._call("create", { slug: form.slug.value, title: form.name.value });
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
        created = await this._call("create", { slug: form.slug.value, title: form.name.value, starter: false });
        form.slug.disabled = form.name.disabled = true;
      }
      for (const { file, path } of items) await this._file("PUT", created.slug, path, file);
      this._toast("Page added.");
      this._showList();
    });
  }

  async _settings(page) {
    const files = await this._try(() => this._call("files", { slug: page.slug }));
    if (!files) return;
    const html = files.map((f) => f.path).filter((p) => /\.html?$/i.test(p));
    const title = h("input", { type: "text", required: true, maxLength: 100, value: page.title });
    const iconName = h("input", { type: "text", required: true, value: page.icon });
    const preview = h("span", {}, icon(page.icon));
    iconName.addEventListener("input", () => { if (/^mdi:[a-z0-9-]+$/.test(iconName.value)) preview.replaceChildren(icon(iconName.value)); });
    const open = h("input", { type: "checkbox", checked: page.public });
    const entry = h("select", {}, html.map((p) => h("option", { value: p, selected: p === page.entry }, p)));
    this._dialog(`Settings for ${page.title}`, [
      h("label", { className: "field" }, h("span", {}, "Title"), title),
      h("label", { className: "field" }, h("span", {}, "Icon, from pictogrammers.com/library/mdi ", preview), iconName),
      html.length > 1 && h("label", { className: "field" }, h("span", {}, "Start file"), entry),
      h("label", { className: "check" }, open, "Anyone on the network may open it, without login"),
    ], "Save", async () => {
      await this._call("update", { slug: page.slug, title: title.value, icon: iconName.value.trim(), public: open.checked, ...(html.length > 1 ? { entry: entry.value } : {}) });
      this._showList();
    });
  }

  _deletePage(page) {
    this._dialog(`Delete ${page.title}?`, h("p", {}, "The page and all its files are deleted permanently."), "Delete", async () => {
      await this._call("delete", { slug: page.slug });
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
    const code = h("textarea", { spellcheck: false, disabled: true, ariaLabel: "File content" });
    const save = h("button", { className: "primary", disabled: true }, "Save");
    const setDirty = (dirty) => {
      this._dirty = dirty;
      save.disabled = !dirty;
      name.textContent = `${current || ""}${dirty ? " •" : ""}`;
    };

    const showFiles = async () => {
      const files = (await this._try(() => this._call("files", { slug: page.slug }))) || [];
      list.replaceChildren(...files.map(({ path, size }) => h("div", { className: `file${path === current ? " active" : ""}` },
        h("button", { title: `${path} (${formatSize(size)})`, onclick: () => open(path) }, path),
        h("button", { className: "danger", title: `Delete ${path}`, ariaLabel: `Delete ${path}`, onclick: () =>
          this._dialog(`Delete ${path}?`, h("p", {}, "This cannot be undone."), "Delete", async () => {
            await this._file("DELETE", page.slug, path);
            if (path === current) { current = undefined; loaded = false; code.value = ""; code.disabled = true; setDirty(false); }
            await showFiles();
            reload();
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
      reload();
    });

    save.addEventListener("click", doSave);
    code.addEventListener("input", () => setDirty(true));
    code.addEventListener("keydown", (ev) => {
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
      reload();
    }) });

    const newFile = () => {
      const path = h("input", { type: "text", required: true, placeholder: "script.js or css/style.css" });
      this._dialog("New file", h("label", { className: "field" }, h("span", {}, "File name"), path), "Create", async () => {
        const files = await this._call("files", { slug: page.slug });
        if (files.some((f) => f.path === path.value)) throw new Error("This file already exists.");
        await this._file("PUT", page.slug, path.value, "");
        await showFiles();
        open(path.value);
      });
    };

    const preview = h("iframe", { name: "html-pages-preview", title: "Preview", src: `${ROOT}${page.slug}/` });
    const reload = () => preview.contentWindow.location.replace(`${ROOT}${page.slug}/`);
    this._layout(page.title, () => this._leaveOk() && this._showList(),
      h("button", { onclick: () => this._leaveOk() && this._navigate(page) }, "Open page"),
      h("main", { className: "wide" }, h("div", { className: "editor" },
        h("div", {}, h("div", { className: "bar" }, h("button", { onclick: newFile }, "New file"),
          h("button", { onclick: () => upload.click() }, "Upload"), upload), list),
        h("div", {}, h("div", { className: "bar" }, name, save), code),
        h("div", {}, h("div", { className: "bar" }, h("b", {}, "Preview"),
          h("button", { onclick: () => reload() }, "Reload")), preview))));

    const files = await showFiles();
    if (files.some((f) => f.path === page.entry)) open(page.entry);
  }
}
new App().start();

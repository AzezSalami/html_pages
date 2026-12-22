"""Page storage: files on disk plus a little metadata."""

from __future__ import annotations

import asyncio
from dataclasses import asdict, dataclass, field
import os
from pathlib import Path
import re
import secrets
import shutil
import tempfile
from typing import TYPE_CHECKING, Any

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store

from .const import DEFAULT_ICON, DOMAIN, PAGES_DIR, VIEW_URL

if TYPE_CHECKING:
    from .portal import Portal

SLUG_RE = re.compile(r"[a-z0-9][a-z0-9_-]{0,62}")
HTML_SUFFIXES = (".html", ".htm")

STARTER_HTML = """<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: system-ui, sans-serif; margin: 24px;
           background: var(--primary-background-color); color: var(--primary-text-color); }
  </style>
</head>
<body>
  <h1>Hello <span id="name"></span></h1>
  <p>The sun is <b id="sun">unknown</b>.</p>
  <script>
    HA.ready.then(() => {
      document.getElementById("name").textContent = HA.user.name;
      HA.on("sun.sun", (state) => {
        document.getElementById("sun").textContent = state ? state.state : "not available";
      });
    });
  </script>
</body>
</html>
"""


class PageError(HomeAssistantError):
    """A problem that should be shown to the user."""


@dataclass
class Page:
    """Metadata of one page. The token only lives in memory."""

    slug: str
    title: str
    icon: str = DEFAULT_ICON
    sidebar: bool = False
    admin_only: bool = False
    entry: str = "index.html"
    token: str = field(default_factory=lambda: secrets.token_urlsafe(24))

    def stored(self) -> dict[str, Any]:
        """Return what is persisted."""
        data = asdict(self)
        del data["token"]
        return data


class PageManager:
    """Owns the pages folder and its metadata."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Initialize."""
        self.hass = hass
        self.root = Path(hass.config.path(PAGES_DIR))
        self.pages: dict[str, Page] = {}
        # The separate web server, if it runs.
        self.portal: Portal | None = None
        self._store: Store[dict[str, Any]] = Store(hass, 1, DOMAIN)
        # Scans and changes must not interleave, or a new page could get lost.
        self._lock = asyncio.Lock()

    async def async_load(self) -> None:
        """Load metadata and pick up folders."""
        data = await self._store.async_load() or {}
        self.pages = {p["slug"]: Page(**p) for p in data.get("pages", [])}
        if not data.get("sidebar_opt_in"):
            # Up to 1.0.1 every page was put in the sidebar without asking.
            for page in self.pages.values():
                page.sidebar = False
            await self.async_save()
        await self.async_scan()

    async def async_scan(self) -> None:
        """Sync with the folders on disk, so pages can be added by file share."""
        async with self._lock:
            found = await self.hass.async_add_executor_job(self._scan)
            before = [p.stored() for p in self.pages.values()]
            self.pages = {s: p for s, p in self.pages.items() if s in found}
            for slug, files in found.items():
                if slug not in self.pages:
                    title = re.sub(r"[-_]+", " ", slug).strip().capitalize() or slug
                    self.pages[slug] = Page(slug=slug, title=title)
                page = self.pages[slug]
                page.entry = pick_entry(page.entry, files) or page.entry
            if before != [p.stored() for p in self.pages.values()]:
                await self.async_save()

    def _scan(self) -> dict[str, list[dict[str, Any]]]:
        """Return the files of every page folder."""
        self.root.mkdir(parents=True, exist_ok=True)
        return {
            folder.name: self._list_files(folder.name)
            for folder in sorted(self.root.iterdir())
            if folder.is_dir() and SLUG_RE.fullmatch(folder.name)
        }

    async def async_save(self) -> None:
        """Persist metadata."""
        await self._store.async_save(
            {
                "sidebar_opt_in": True,
                "pages": [p.stored() for p in self.pages.values()],
            }
        )

    async def async_remove_store(self) -> None:
        """Delete metadata (page files are kept)."""
        await self._store.async_remove()

    def get(self, slug: str) -> Page:
        """Return a page or raise."""
        if page := self.pages.get(slug):
            return page
        raise PageError(f"Page '{slug}' does not exist")

    async def async_create(self, slug: str, title: str, *, starter: bool) -> Page:
        """Create a page folder."""
        if not SLUG_RE.fullmatch(slug):
            raise PageError(
                "The address may only use a-z, 0-9, '-' and '_' (max. 63 characters)"
            )

        def create() -> None:
            folder = self.root / slug
            try:
                folder.mkdir(parents=True)
            except FileExistsError as err:
                raise PageError(f"A page with address '{slug}' already exists") from err
            if starter:
                (folder / "index.html").write_text(STARTER_HTML, encoding="utf-8")

        async with self._lock:
            await self.hass.async_add_executor_job(create)
            page = self.pages[slug] = Page(slug=slug, title=title)
            await self.async_save()
        return page

    async def async_update(self, slug: str, changes: dict[str, Any]) -> Page:
        """Change metadata."""
        page = self.get(slug)
        if "entry" in changes:
            path = self.resolve(slug, changes["entry"])
            if not changes["entry"].lower().endswith(HTML_SUFFIXES):
                raise PageError("The start file must be an HTML file")
            if not await self.hass.async_add_executor_job(path.is_file):
                raise PageError(f"'{changes['entry']}' does not exist")
        if changes.get("admin_only", page.admin_only) != page.admin_only:
            # Addresses handed out earlier must stop working.
            page.token = secrets.token_urlsafe(24)
        for key, value in changes.items():
            setattr(page, key, value)
        await self.async_save()
        return page

    async def async_delete(self, slug: str) -> None:
        """Delete a page including its files."""
        self.get(slug)
        folder = self.root / slug

        def delete() -> None:
            if folder.is_symlink():
                folder.unlink()
            elif folder.exists():
                shutil.rmtree(folder)

        async with self._lock:
            await self.hass.async_add_executor_job(delete)
            self.pages.pop(slug, None)
            await self.async_save()

    def resolve(self, slug: str, relative: str) -> Path:
        """Map a relative path to a file inside the page folder, or raise."""
        self.get(slug)
        parts = relative.split("/")
        if len(relative) > 500 or any(
            not part or part.startswith(".") or re.search(r'[\\:*?"<>|\x00-\x1f]', part)
            for part in parts
        ):
            raise PageError(f"Invalid file name '{relative}'")
        return self.root.joinpath(slug, *parts)

    def read_path(self, slug: str, relative: str) -> Path | None:
        """Return an existing file, never following links out of the folder.

        Does disk I/O.
        """
        path = self.resolve(slug, relative)
        try:
            real = path.resolve(strict=True)
        except (OSError, RuntimeError):
            return None
        inside = real.is_relative_to((self.root / slug).resolve())
        return real if inside and real.is_file() else None

    def _list_files(self, slug: str) -> list[dict[str, Any]]:
        folder = self.root / slug
        files = []
        for base, dirs, names in os.walk(folder):
            dirs[:] = sorted(d for d in dirs if not d.startswith("."))
            for name in sorted(names):
                path = Path(base, name)
                if name.startswith(".") or not path.is_file():
                    continue
                files.append(
                    {
                        "path": path.relative_to(folder).as_posix(),
                        "size": path.stat().st_size,
                    }
                )
        return files

    async def async_files(self, slug: str) -> list[dict[str, Any]]:
        """List the files of a page."""
        self.get(slug)
        return await self.hass.async_add_executor_job(self._list_files, slug)

    async def async_write(self, slug: str, relative: str, content: bytes) -> None:
        """Create or replace a file."""
        path = self.resolve(slug, relative)

        def write() -> None:
            folder = (self.root / slug).resolve()
            if not path.parent.resolve().is_relative_to(folder):
                raise PageError("Invalid folder")
            if path.is_dir():
                raise PageError(f"'{relative}' is a folder")
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                handle, temp = tempfile.mkstemp(dir=path.parent, prefix=".upload-")
            except OSError as err:
                raise PageError(f"Could not save '{relative}': {err.strerror}") from err
            try:
                with os.fdopen(handle, "wb") as file:
                    file.write(content)
                os.chmod(temp, 0o644)
                os.replace(temp, path)
            except OSError as err:
                Path(temp).unlink(missing_ok=True)
                raise PageError(f"Could not save '{relative}': {err.strerror}") from err

        await self.hass.async_add_executor_job(write)
        await self._async_refresh_entry(slug)

    async def async_delete_file(self, slug: str, relative: str) -> None:
        """Delete one file and any folders left empty."""
        path = self.resolve(slug, relative)

        def delete() -> None:
            folder = self.root / slug
            if not path.parent.resolve().is_relative_to(folder.resolve()):
                raise PageError("Invalid folder")
            try:
                path.unlink()
            except OSError as err:
                raise PageError(f"Could not delete '{relative}'") from err
            parent = path.parent
            while parent != folder and not any(parent.iterdir()):
                parent.rmdir()
                parent = parent.parent

        await self.hass.async_add_executor_job(delete)
        await self._async_refresh_entry(slug)

    async def _async_refresh_entry(self, slug: str) -> None:
        page = self.get(slug)
        entry = pick_entry(page.entry, await self.async_files(slug))
        if entry and entry != page.entry:
            page.entry = entry
            await self.async_save()


def pick_entry(current: str, files: list[dict[str, Any]]) -> str | None:
    """Keep the current start file if it exists, else choose a sensible one."""
    paths = [f["path"] for f in files]
    if current in paths:
        return current
    html = [p for p in paths if p.lower().endswith(HTML_SUFFIXES)]
    if "index.html" in html:
        return "index.html"
    html.sort(key=lambda p: (p.count("/"), p))
    return html[0] if html else None


def page_info(page: Page) -> dict[str, Any]:
    """Describe a page for the frontend, including its address."""
    return {
        **page.stored(),
        "base_url": f"{VIEW_URL}/{page.token}/{page.slug}/",
    }

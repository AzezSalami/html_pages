"""Page storage: one folder per page plus a small settings file."""

from __future__ import annotations

from dataclasses import asdict, dataclass, replace
import json
import logging
import os
from pathlib import Path
import re
import shutil
import tempfile
from typing import Any

_LOGGER = logging.getLogger(__name__)

SLUG_RE = re.compile(r"[a-z0-9][a-z0-9_-]{0,62}")
ICON_RE = re.compile(r"mdi:[a-z0-9-]+")
HTML_SUFFIXES = (".html", ".htm")
DEFAULT_ICON = "mdi:language-html5"
SETTINGS_FILE = "pages.json"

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
  <h1>Hello!</h1>
  <p>It is <b id="time"></b>.</p>
  <script>
    const show = () => {
      document.getElementById("time").textContent = new Date().toLocaleTimeString();
    };
    show();
    setInterval(show, 1000);
  </script>
</body>
</html>
"""


class PageError(Exception):
    """A problem that should be shown to the user."""


@dataclass
class Page:
    """Settings of one page."""

    slug: str
    title: str
    icon: str = DEFAULT_ICON
    # Whether the page can be opened without login on the public port.
    public: bool = True
    entry: str = "index.html"


class Store:
    """Owns the pages folder. All methods do blocking disk I/O.

    The settings are kept next to the pages, so they stay together.
    """

    def __init__(self, root: Path) -> None:
        """Load the settings and find the pages."""
        self.root = root
        self._file = root / SETTINGS_FILE
        self.pages: dict[str, Page] = {}
        # Settings of pages whose folder is gone. If it comes back, a private
        # page must not suddenly be public.
        self._missing: dict[str, Page] = {}
        # Names that are not shown, because they cannot be an address.
        self.ignored: list[str] = []
        self._new_public = True
        root.mkdir(parents=True, exist_ok=True)
        self.is_new = not self._file.exists()
        if not self.is_new:
            try:
                items = json.loads(self._file.read_text(encoding="utf-8"))
                self._missing = {item["slug"]: Page(**item) for item in items}
            except (ValueError, TypeError, KeyError):
                broken = self._file.with_suffix(".broken")
                os.replace(self._file, broken)
                _LOGGER.error(
                    "The settings were damaged and are now in %s. To be safe, all "
                    "pages are hidden from the port without login",
                    broken,
                )
                self._new_public = False
        self.scan()
        self._new_public = True

    def scan(self) -> None:
        """Pick up page folders that were added or removed by hand."""
        folders = set()
        ignored = []
        for item in sorted(self.root.iterdir()):
            if item.name.startswith(".") or item.is_symlink():
                continue
            if not item.is_dir():
                if item.name.lower().endswith(HTML_SUFFIXES):
                    ignored.append(item.name)
            elif SLUG_RE.fullmatch(item.name):
                folders.add(item.name)
            else:
                ignored.append(item.name)
        self.ignored = ignored

        changed = False
        for slug in [s for s in self.pages if s not in folders]:
            self._missing[slug] = self.pages.pop(slug)
        for slug in sorted(folders - set(self.pages)):
            page = self._missing.pop(slug, None)
            if page is None:
                page = Page(slug=slug, title=_title(slug), public=self._new_public)
                changed = True
            self.pages[slug] = page
        for page in self.pages.values():
            entry = pick_entry(page.entry, self.files(page.slug))
            if entry != page.entry:
                page.entry = entry
                changed = True
        if changed or not self._file.exists():
            self.save()

    def add_copy(self, folder: Path, page: Page) -> bool:
        """Copy a page folder into this store, unless the address is taken."""
        target = self.root / page.slug
        if target.exists() or page.slug in self._missing:
            return False
        temp = self.root / f".copy-{page.slug}"
        shutil.rmtree(temp, ignore_errors=True)
        try:
            shutil.copytree(folder, temp, ignore=_skip)
            page = replace(page, entry=pick_entry(page.entry, _list_files(temp)))
            # Settings first: the page must never be visible with other settings.
            self._missing[page.slug] = page
            self.save()
            os.replace(temp, target)
        except (OSError, shutil.Error) as err:
            self._missing.pop(page.slug, None)
            shutil.rmtree(temp, ignore_errors=True)
            raise PageError(f"Could not copy page {page.slug}: {err}") from err
        self.pages[page.slug] = self._missing.pop(page.slug)
        return True

    def save(self) -> None:
        """Write the settings; a crash never leaves half a file."""
        pages = [*self.pages.values(), *self._missing.values()]
        temp = self.root / ".pages.tmp"
        temp.write_text(json.dumps([asdict(p) for p in pages], indent=2), "utf-8")
        os.replace(temp, self._file)

    def get(self, slug: str) -> Page:
        """Return a page or raise."""
        if page := self.pages.get(slug):
            return page
        raise PageError(f"Page '{slug}' does not exist")

    def create(self, slug: str, title: str, starter: bool) -> Page:
        """Create a page."""
        if not SLUG_RE.fullmatch(slug):
            raise PageError(
                "The address may only use a-z, 0-9, '-' and '_' (max. 63 characters)"
            )
        page = Page(slug=slug, title=_check_title(title))
        if slug in self.pages:
            raise PageError(f"A page with address '{slug}' already exists")
        folder = self.root / slug
        try:
            folder.mkdir()
        except FileExistsError as err:
            raise PageError(f"A folder with the name '{slug}' already exists") from err
        self._missing.pop(slug, None)
        if starter:
            (folder / "index.html").write_text(STARTER_HTML, encoding="utf-8")
        self.pages[slug] = page
        self.save()
        return page

    def update(self, slug: str, changes: dict[str, Any]) -> Page:
        """Change the settings of a page. Nothing changes if one is invalid."""
        page = self.get(slug)
        new = {}
        if "title" in changes:
            new["title"] = _check_title(changes["title"])
        if "icon" in changes:
            if not ICON_RE.fullmatch(str(changes["icon"])):
                raise PageError("Icons look like mdi:home")
            new["icon"] = changes["icon"]
        if "public" in changes:
            if not isinstance(changes["public"], bool):
                raise PageError("Invalid value for 'public'")
            new["public"] = changes["public"]
        if "entry" in changes:
            entry = str(changes["entry"])
            if not entry.lower().endswith(HTML_SUFFIXES) or not self.find(slug, entry):
                raise PageError("The start file must be an existing HTML file")
            new["entry"] = entry
        for key, value in new.items():
            setattr(page, key, value)
        self.save()
        return page

    def delete(self, slug: str) -> None:
        """Delete a page and its files."""
        self.get(slug)
        # Renamed first: a half deleted folder must not come back as a new page.
        trash = self.root / f".deleted-{slug}"
        shutil.rmtree(trash, ignore_errors=True)
        try:
            os.replace(self.root / slug, trash)
        except OSError as err:
            raise PageError(f"Could not delete '{slug}': {err.strerror}") from err
        del self.pages[slug]
        self.save()
        shutil.rmtree(trash, ignore_errors=True)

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

    def find(self, slug: str, relative: str) -> Path | None:
        """Return an existing file, never following links out of the folder."""
        try:
            real = self.resolve(slug, relative).resolve(strict=True)
        except (OSError, RuntimeError):
            return None
        inside = real.is_relative_to((self.root / slug).resolve())
        return real if inside and real.is_file() else None

    def files(self, slug: str) -> list[dict[str, Any]]:
        """List the files of a page."""
        self.get(slug)
        return _list_files(self.root / slug)

    def write(self, slug: str, relative: str, content: bytes) -> None:
        """Create or replace a file."""
        path = self.resolve(slug, relative)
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
        self._refresh_entry(slug)

    def delete_file(self, slug: str, relative: str) -> None:
        """Delete one file and any folders left empty."""
        path = self.resolve(slug, relative)
        try:
            path.unlink()
        except OSError as err:
            raise PageError(f"Could not delete '{relative}'") from err
        parent = path.parent
        while parent != self.root / slug and not any(parent.iterdir()):
            parent.rmdir()
            parent = parent.parent
        self._refresh_entry(slug)

    def _refresh_entry(self, slug: str) -> None:
        page = self.get(slug)
        entry = pick_entry(page.entry, self.files(slug))
        if entry != page.entry:
            page.entry = entry
            self.save()


def _list_files(folder: Path) -> list[dict[str, Any]]:
    files = []
    for base, dirs, names in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for name in sorted(names):
            path = Path(base, name)
            try:
                if not name.startswith(".") and path.is_file():
                    size = path.stat().st_size
                    files.append(
                        {"path": path.relative_to(folder).as_posix(), "size": size}
                    )
            except OSError:
                # Removed by someone else at this moment.
                continue
    return files


def pick_entry(current: str, files: list[dict[str, Any]]) -> str:
    """Keep the current start file if it exists, else choose a sensible one."""
    paths = [f["path"] for f in files]
    html = [p for p in paths if p.lower().endswith(HTML_SUFFIXES)]
    if current in paths or not html:
        return current
    if "index.html" in html:
        return "index.html"
    return min(html, key=lambda p: (p.count("/"), p))


def _title(slug: str) -> str:
    return re.sub(r"[-_]+", " ", slug).strip().capitalize() or slug


def _check_title(title: Any) -> str:
    title = title.strip() if isinstance(title, str) else ""
    if not 1 <= len(title) <= 100:
        raise PageError("The title must have 1 to 100 characters")
    return title


def _skip(folder: str, names: list[str]) -> list[str]:
    return [n for n in names if n.startswith(".") or Path(folder, n).is_symlink()]

"""Page storage: one folder per page plus a small settings file."""

from __future__ import annotations

from dataclasses import asdict, dataclass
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
    """Owns the pages folder. All methods do blocking disk I/O."""

    def __init__(self, data: Path) -> None:
        """Load the settings."""
        self.root = data / "pages"
        self._file = data / "pages.json"
        self.is_new = not self._file.exists()
        self.root.mkdir(parents=True, exist_ok=True)
        self.pages: dict[str, Page] = {}
        if not self.is_new:
            for item in json.loads(self._file.read_text(encoding="utf-8")):
                if (self.root / item["slug"]).is_dir():
                    self.pages[item["slug"]] = Page(**item)

    def import_integration(self, config: Path) -> None:
        """Copy the pages of the HTML Pages integration, on the first start only."""
        if not self.is_new:
            return
        source = config / "html_pages"
        settings: dict[str, dict[str, Any]] = {}
        try:
            stored = json.loads((config / ".storage" / "html_pages").read_text("utf-8"))
            settings = {p["slug"]: p for p in stored["data"]["pages"]}
        except (OSError, ValueError, KeyError, TypeError):
            pass
        folders = sorted(source.iterdir()) if source.is_dir() else []
        for folder in folders:
            slug = folder.name
            if folder.is_symlink() or not folder.is_dir() or not SLUG_RE.fullmatch(slug):
                continue
            try:
                shutil.copytree(folder, self.root / slug, ignore=_skip, dirs_exist_ok=True)
            except (OSError, shutil.Error) as err:
                _LOGGER.error("Could not copy page %s: %s", slug, err)
                shutil.rmtree(self.root / slug, ignore_errors=True)
                continue
            old = settings.get(slug, {})
            icon = str(old.get("icon", ""))
            page = Page(
                slug=slug,
                title=str(old.get("title") or _title(slug)),
                icon=icon if ICON_RE.fullmatch(icon) else DEFAULT_ICON,
                # Pages for administrators must not become readable without login.
                public=not old.get("admin_only", False),
                entry=str(old.get("entry", "index.html")),
            )
            page.entry = pick_entry(page.entry, self.files(slug, check=False))
            self.pages[slug] = page
            _LOGGER.info("Took over page %s from the integration", slug)
        self.save()

    def save(self) -> None:
        """Write the settings; a crash never leaves half a file."""
        temp = self._file.with_suffix(".tmp")
        temp.write_text(
            json.dumps([asdict(p) for p in self.pages.values()], indent=2), "utf-8"
        )
        os.replace(temp, self._file)
        self.is_new = False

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
        # Without settings this can only be a leftover of an interrupted change.
        if folder.exists():
            shutil.rmtree(folder)
        folder.mkdir()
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
        del self.pages[slug]
        self.save()
        shutil.rmtree(self.root / slug, ignore_errors=True)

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

    def files(self, slug: str, check: bool = True) -> list[dict[str, Any]]:
        """List the files of a page."""
        if check:
            self.get(slug)
        folder = self.root / slug
        files = []
        for base, dirs, names in os.walk(folder):
            dirs[:] = sorted(d for d in dirs if not d.startswith("."))
            for name in sorted(names):
                path = Path(base, name)
                if not name.startswith(".") and path.is_file():
                    files.append(
                        {
                            "path": path.relative_to(folder).as_posix(),
                            "size": path.stat().st_size,
                        }
                    )
        return files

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

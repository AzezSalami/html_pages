"""Where the pages are stored, and moving them when that changes."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import re
import shutil
from typing import Any

from store import DEFAULT_ICON, ICON_RE, SETTINGS_FILE, SLUG_RE, Page, Store, _title

_LOGGER = logging.getLogger(__name__)

DEFAULT_FOLDER = "/share/html_pages"
FOLDER_RE = re.compile(r"/(share|media)(/[A-Za-z0-9_-][A-Za-z0-9 ._-]*)+")


class LocationError(Exception):
    """The chosen folder cannot be used."""


def open_store(data: Path, config: Path, base: Path = Path("/")) -> Store:
    """Open the chosen folder and bring the existing pages along.

    `base` is only different in tests.
    """
    folder = _chosen_folder(data)
    root = base / folder.lstrip("/")
    state_file = data / "state.json"
    old_data = data / SETTINGS_FILE
    state = json.loads(state_file.read_text("utf-8")) if state_file.exists() else {}
    first_start = not state and not old_data.exists()

    previous = base / state["folder"].lstrip("/") if state else None
    if previous and previous != root:
        if root.is_relative_to(previous) or previous.is_relative_to(root):
            raise LocationError(
                f"'{folder}' and the previous folder '{state['folder']}' may not be "
                "inside each other"
            )
    try:
        store = Store(root)
        if first_start and store.is_new:
            _import_integration(store, config)
        elif not state and old_data.exists():
            _move_from_data(store, data)
        elif previous and previous != root and previous.is_dir():
            _copy_all(Store(previous), store)
            _LOGGER.info("Your pages are still in %s too", state["folder"])
    except OSError as err:
        raise LocationError(f"Cannot use '{folder}': {err}") from err

    temp = state_file.with_suffix(".tmp")
    temp.write_text(json.dumps({"folder": folder}), "utf-8")
    os.replace(temp, state_file)
    _LOGGER.info("The pages are in %s", folder)
    return store


def _chosen_folder(data: Path) -> str:
    try:
        options = json.loads((data / "options.json").read_text("utf-8"))
    except FileNotFoundError:
        options = {}
    folder = str(options.get("pages_folder") or DEFAULT_FOLDER).rstrip("/ ")
    if not FOLDER_RE.fullmatch(folder):
        raise LocationError(
            f"'{folder}' cannot be used. Choose a folder inside /share or /media, "
            f"such as {DEFAULT_FOLDER}"
        )
    return folder


def _copy_all(source: Store, target: Store) -> bool:
    """Copy all pages. Pages that exist in the target are left alone."""
    complete = True
    for slug, page in source.pages.items():
        if target.add_copy(source.root / slug, page):
            _LOGGER.info("Copied page %s", slug)
        else:
            _LOGGER.warning(
                "Page %s already exists in the new folder and was not replaced", slug
            )
            complete = False
            existing = target.pages.get(slug)
            if existing and existing.public and not page.public:
                # What was hidden stays hidden.
                target.update(slug, {"public": False})
    return complete


def _move_from_data(store: Store, data: Path) -> None:
    """Move the pages out of the private storage used up to version 1.0.1."""
    old_root = data / "pages"
    old_file = data / SETTINGS_FILE
    if old_root.is_dir():
        # That version kept the settings outside the pages folder.
        shutil.copyfile(old_file, old_root / SETTINGS_FILE)
        if not _copy_all(Store(old_root), store):
            _LOGGER.warning("The original pages are kept in the private storage")
            return
        shutil.rmtree(old_root)
    old_file.unlink()


def _import_integration(store: Store, config: Path) -> None:
    """Copy the pages of the HTML Pages integration, on the first start only."""
    source = config / "html_pages"
    settings: dict[str, dict[str, Any]] = {}
    try:
        stored = json.loads((config / ".storage" / "html_pages").read_text("utf-8"))
        settings = {p["slug"]: p for p in stored["data"]["pages"]}
    except (OSError, ValueError, KeyError, TypeError):
        pass
    for folder in sorted(source.iterdir()) if source.is_dir() else []:
        slug = folder.name
        if folder.is_symlink() or not folder.is_dir() or not SLUG_RE.fullmatch(slug):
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
        if store.add_copy(folder, page):
            _LOGGER.info("Took over page %s from the integration", slug)

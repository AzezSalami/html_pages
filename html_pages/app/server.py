"""HTML Pages add-on.

Two web servers share the same pages:

* public (port 8125): shows public pages to anyone who can reach the port. It
  has no routes that change anything or that reveal other pages.
* ingress (port 8099): shows and manages all pages. Only Home Assistant's
  Supervisor may connect; it has already checked the login.

The add-on has no permission to control Home Assistant.
"""

from __future__ import annotations

import asyncio
from dataclasses import asdict
import gzip
import json
import logging
import os
from pathlib import Path
import re
import signal
from typing import Any
from urllib.parse import quote

import aiohttp
from aiohttp import web

from store import HTML_SUFFIXES, Page, PageError, Store

VERSION = "1.0.0"
PUBLIC_PORT = 8125
INGRESS_PORT = 8099
MAX_FILE_SIZE = 32 * 1024 * 1024
APP = Path(__file__).parent

STORE = web.AppKey("store", Store)
LOCK = web.AppKey("lock", asyncio.Lock)
ICONS = web.AppKey("icons", dict)
MANAGE = web.AppKey("manage", bool)

_LOGGER = logging.getLogger("html_pages")

# Later alternatives are only used when the earlier tags are missing.
INSERT_AFTER = [
    re.compile(rb"<head(?:\s[^>]*)?>", re.I),
    re.compile(rb"<html(?:\s[^>]*)?>", re.I),
    re.compile(rb"<!doctype[^>]*>", re.I),
]


def inject_helper(html: bytes, depth: int) -> bytes:
    """Add the helper script before any script of the page runs."""
    # Relative, because ingress serves everything below its own address.
    tag = f'<script src="{"../" * depth}_app/static/page.js?v={VERSION}"></script>'
    for pattern in INSERT_AFTER:
        if match := pattern.search(html):
            return html[: match.end()] + tag.encode() + html[match.end() :]
    return tag.encode() + html


def visible(request: web.Request) -> list[Page]:
    """Return the pages this server may show."""
    pages = list(request.app[STORE].pages.values())
    return [p for p in pages if p.public or request.app[MANAGE]]


# ---- Both servers ----


async def home(request: web.Request) -> web.Response:
    """Home page."""
    html = await asyncio.to_thread((APP / "static" / "index.html").read_text, "utf-8")
    return web.Response(
        text=html.replace("{{version}}", VERSION), content_type="text/html"
    )


async def list_pages(request: web.Request) -> web.Response:
    """List pages, for the home page and the page switcher."""
    pages = [asdict(p) for p in visible(request)]
    if not request.app[MANAGE]:
        pages = [{k: p[k] for k in ("slug", "title", "icon")} for p in pages]
    return web.json_response(
        {"version": VERSION, "manage": request.app[MANAGE], "pages": pages}
    )


async def icon(request: web.Request) -> web.Response:
    """Return an icon as SVG."""
    icons = request.app[ICONS]
    path = icons.get(request.match_info["name"], icons["language-html5"])
    return web.Response(
        text=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="{path}"/></svg>',
        content_type="image/svg+xml",
        headers={"Cache-Control": "max-age=86400"},
    )


async def app_icon(request: web.Request) -> web.FileResponse:
    """Icon of the browser tab."""
    return web.FileResponse(APP / "static" / "icon.png")


async def health(request: web.Request) -> web.Response:
    """Tell the Supervisor that the add-on works."""
    return web.Response(text="ok")


async def add_slash(request: web.Request) -> web.Response:
    """/name -> /name/, so that relative links in pages work."""
    raise web.HTTPFound(f"{request.match_info['slug']}/")


async def page_file(request: web.Request) -> web.StreamResponse:
    """Serve a file of a page."""
    slug, path = request.match_info["slug"], request.match_info["path"]
    page = next((p for p in visible(request) if p.slug == slug), None)
    if page is None:
        raise web.HTTPNotFound(text="This page does not exist.")
    if not path:
        if page.entry != "index.html":
            raise web.HTTPFound(quote(page.entry))
        path = page.entry
    try:
        file = await asyncio.to_thread(request.app[STORE].find, slug, path)
    except PageError:
        file = None
    if file is None:
        raise web.HTTPNotFound(text="This file does not exist.")
    if file.name.lower().endswith(HTML_SUFFIXES):
        html = await asyncio.to_thread(file.read_bytes)
        return web.Response(
            body=inject_helper(html, path.count("/") + 1),
            headers={"Content-Type": "text/html"},
        )
    return web.FileResponse(file)


# ---- Managing, only on the ingress server ----


async def manage(request: web.Request) -> web.Response:
    """Run one of the JSON actions."""
    try:
        data = await request.json()
        slug = str(data["slug"]) if "slug" in data else ""
    except (ValueError, TypeError):
        raise web.HTTPBadRequest from None
    store = request.app[STORE]
    action = request.match_info["action"]

    def run() -> Any:
        if action == "create":
            starter = data.get("starter", True) is True
            return asdict(store.create(slug, data.get("title"), starter))
        if action == "update":
            return asdict(store.update(slug, data))
        if action == "delete":
            return store.delete(slug)
        return store.files(slug)

    async with request.app[LOCK]:
        return web.json_response(await asyncio.to_thread(run))


async def read_file(request: web.Request) -> web.Response:
    """Return the unmodified source of a file."""
    info = request.match_info
    file = await asyncio.to_thread(request.app[STORE].find, info["slug"], info["path"])
    if file is None:
        raise PageError("File not found")
    return web.Response(
        body=await asyncio.to_thread(file.read_bytes),
        content_type="application/octet-stream",
    )


async def write_file(request: web.Request) -> web.Response:
    """Create or replace a file with the request body."""
    content = bytearray()
    async for chunk in request.content.iter_chunked(65536):
        content += chunk
        if len(content) > MAX_FILE_SIZE:
            raise PageError(f"File is larger than {MAX_FILE_SIZE // 1024 // 1024} MB")
    info = request.match_info
    async with request.app[LOCK]:
        await asyncio.to_thread(
            request.app[STORE].write, info["slug"], info["path"], bytes(content)
        )
    return web.json_response({})


async def delete_file(request: web.Request) -> web.Response:
    """Delete a file."""
    info = request.match_info
    async with request.app[LOCK]:
        await asyncio.to_thread(
            request.app[STORE].delete_file, info["slug"], info["path"]
        )
    return web.json_response({})


async def public_port(request: web.Request) -> web.Response:
    """Return the port that the user chose for the public server."""
    port = None
    if token := os.environ.get("SUPERVISOR_TOKEN"):
        try:
            async with (
                aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=5)) as session,
                session.get(
                    "http://supervisor/addons/self/info",
                    headers={"Authorization": f"Bearer {token}"},
                ) as response,
            ):
                info = (await response.json())["data"]
                port = (info.get("network") or {}).get(f"{PUBLIC_PORT}/tcp")
        except (aiohttp.ClientError, TimeoutError, ValueError, KeyError) as err:
            _LOGGER.warning("Could not read the port from the Supervisor: %s", err)
    return web.json_response({"port": port})


# ---- Set-up ----


@web.middleware
async def errors(request: web.Request, handler: Any) -> web.StreamResponse:
    """Show problems to the user in a readable form."""
    try:
        return await handler(request)
    except PageError as err:
        return web.json_response({"message": str(err)}, status=400)


@web.middleware
async def only_supervisor(request: web.Request, handler: Any) -> web.StreamResponse:
    """Refuse everything that did not pass Home Assistant's login."""
    if request.remote != os.environ.get("INGRESS_FROM", "172.30.32.2"):
        raise web.HTTPForbidden
    return await handler(request)


async def add_headers(request: web.Request, response: web.StreamResponse) -> None:
    """Always check for new versions of files; do not guess file types."""
    response.headers.setdefault("Cache-Control", "no-cache")
    response.headers["X-Content-Type-Options"] = "nosniff"
    if request.app[MANAGE]:
        response.headers["X-Frame-Options"] = "SAMEORIGIN"


def make_app(store: Store, lock: asyncio.Lock, icons: dict, managing: bool) -> web.Application:
    """Create one of the two servers."""
    app = web.Application(middlewares=[only_supervisor, errors] if managing else [errors])
    app[STORE], app[LOCK], app[ICONS], app[MANAGE] = store, lock, icons, managing
    app.on_response_prepare.append(add_headers)
    router = app.router
    router.add_get("/", home)
    router.add_get("/favicon.ico", app_icon)
    router.add_get("/_app/health", health)
    router.add_get("/_app/pages", list_pages)
    router.add_get("/_app/icon/{name}.svg", icon)
    router.add_static("/_app/static", APP / "static")
    if managing:
        router.add_get("/_app/port", public_port)
        router.add_post("/_app/manage/{action:create|update|delete|files}", manage)
        router.add_get("/_app/file/{slug}/{path:.+}", read_file)
        router.add_put("/_app/file/{slug}/{path:.+}", write_file)
        router.add_delete("/_app/file/{slug}/{path:.+}", delete_file)
    router.add_get("/{slug:[a-z0-9][a-z0-9_-]*}", add_slash)
    router.add_get("/{slug:[a-z0-9][a-z0-9_-]*}/{path:.*}", page_file)
    return app


async def main() -> None:
    """Run both servers until the add-on is stopped."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
    store = Store(Path(os.environ.get("DATA_DIR", "/data")))
    store.import_integration(Path(os.environ.get("HASS_CONFIG", "/homeassistant")))
    icons = json.loads(gzip.decompress((APP / "icons.json.gz").read_bytes()))
    lock = asyncio.Lock()
    runners = []
    for port, managing in ((PUBLIC_PORT, False), (INGRESS_PORT, True)):
        runner = web.AppRunner(
            make_app(store, lock, icons, managing), access_log=None, shutdown_timeout=3
        )
        await runner.setup()
        await web.TCPSite(runner, port=port).start()
        runners.append(runner)
    _LOGGER.info("HTML Pages %s is running with %d pages", VERSION, len(store.pages))
    stop = asyncio.Event()
    for name in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(name, stop.set)
    await stop.wait()
    for runner in runners:
        await runner.cleanup()


if __name__ == "__main__":
    asyncio.run(main())

"""HTTP endpoints: serving pages and managing their files."""

from __future__ import annotations

import hmac
import re

from aiohttp import web

from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.exceptions import Unauthorized

from .const import DOMAIN, FILE_URL, MAX_FILE_SIZE, STATIC_URL, VERSION, VIEW_URL
from .pages import HTML_SUFFIXES, PageError, PageManager

HELPER_TAG = f'<script src="{STATIC_URL}/ha.js?v={VERSION}"></script>'.encode()
# Later alternatives are only used when the earlier tags are missing.
INSERT_AFTER = [
    re.compile(rb"<head(?:\s[^>]*)?>", re.I),
    re.compile(rb"<html(?:\s[^>]*)?>", re.I),
    re.compile(rb"<!doctype[^>]*>", re.I),
]
HEADERS = {
    "Cache-Control": "no-cache",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
}


def inject_helper(html: bytes) -> bytes:
    """Make the `HA` helper available before any script of the page runs."""
    for pattern in INSERT_AFTER:
        if match := pattern.search(html):
            return html[: match.end()] + HELPER_TAG + html[match.end() :]
    return HELPER_TAG + html


def _manager(request: web.Request) -> PageManager:
    manager = request.app[KEY_HASS].data.get(DOMAIN)
    if manager is None:
        raise web.HTTPNotFound
    return manager


class PageView(HomeAssistantView):
    """Serve page files.

    Browsers cannot send Home Assistant's login token for iframes, scripts or
    images, so access is granted by an unguessable per-page token in the
    address. It is only given to logged-in users and changes on every restart.
    """

    url = VIEW_URL + "/{token}/{slug}/{path:.+}"
    name = "api:html_pages:view"
    requires_auth = False

    async def get(
        self, request: web.Request, token: str, slug: str, path: str
    ) -> web.StreamResponse:
        """Return a file."""
        manager = _manager(request)
        page = manager.pages.get(slug)
        if page is None or not hmac.compare_digest(
            token.encode("utf-8", "replace"), page.token.encode()
        ):
            raise web.HTTPNotFound
        run = request.app[KEY_HASS].async_add_executor_job
        try:
            file = await run(manager.read_path, slug, path)
        except PageError as err:
            raise web.HTTPNotFound from err
        if file is None:
            raise web.HTTPNotFound
        if file.name.lower().endswith(HTML_SUFFIXES):
            return web.Response(
                body=inject_helper(await run(file.read_bytes)),
                headers={**HEADERS, "Content-Type": "text/html"},
            )
        return web.FileResponse(file, headers=HEADERS)


class FileView(HomeAssistantView):
    """Read, write and delete page files (administrators only)."""

    url = FILE_URL + "/{slug}/{path:.+}"
    name = "api:html_pages:file"

    def _check(self, request: web.Request) -> PageManager:
        if not request["hass_user"].is_admin:
            raise Unauthorized
        return _manager(request)

    async def get(self, request: web.Request, slug: str, path: str) -> web.Response:
        """Return the unmodified source of a file."""
        manager = self._check(request)
        run = request.app[KEY_HASS].async_add_executor_job
        try:
            file = await run(manager.read_path, slug, path)
        except PageError as err:
            return self.json_message(str(err), 400)
        if file is None:
            return self.json_message("File not found", 404)
        return web.Response(
            body=await run(file.read_bytes),
            headers={**HEADERS, "Content-Type": "application/octet-stream"},
        )

    async def put(self, request: web.Request, slug: str, path: str) -> web.Response:
        """Create or replace a file with the request body."""
        manager = self._check(request)
        content = bytearray()
        async for chunk in request.content.iter_chunked(65536):
            content += chunk
            if len(content) > MAX_FILE_SIZE:
                return self.json_message(
                    f"File is larger than {MAX_FILE_SIZE // 1024 // 1024} MB", 413
                )
        try:
            await manager.async_write(slug, path, bytes(content))
        except PageError as err:
            return self.json_message(str(err), 400)
        return self.json({"success": True})

    async def delete(self, request: web.Request, slug: str, path: str) -> web.Response:
        """Delete a file."""
        manager = self._check(request)
        try:
            await manager.async_delete_file(slug, path)
        except PageError as err:
            return self.json_message(str(err), 400)
        return self.json({"success": True})

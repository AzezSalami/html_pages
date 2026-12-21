"""The home page on its own port.

The home page itself is public but contains nothing private: it sends visitors
to Home Assistant's login, then talks to Home Assistant with their login.
"""

from __future__ import annotations

import asyncio
from ipaddress import ip_address
import json
import logging
from pathlib import Path
import ssl

from aiohttp import ClientError, web
import hass_frontend
from yarl import URL

from homeassistant.components.http import KEY_HASS
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.util.network import is_local

from .const import STATIC_URL, VERSION, VIEW_URL
from .http import PageView

_LOGGER = logging.getLogger(__name__)

SHELL = """<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>HTML Pages</title>
  <link rel="icon" href="/icon.png">
  <script>window.htmlPagesPortal = %(config)s;</script>
  <script src="%(static)s/vendor/haws.umd.js?v=%(version)s"></script>
  <script type="module" src="%(static)s/portal.js?v=%(version)s"></script>
</head>
<body></body>
</html>
"""


class Portal:
    """A small web server for the home page and the pages."""

    def __init__(self, hass: HomeAssistant, port: int) -> None:
        """Initialize."""
        self.hass = hass
        self.port = port
        self._runner: web.AppRunner | None = None

    @property
    def uses_ssl(self) -> bool:
        """Return whether Home Assistant, and so this server, uses HTTPS."""
        return self.hass.http.ssl_certificate is not None

    async def async_start(self) -> None:
        """Start listening. Raises OSError if that is impossible."""
        app = web.Application(client_max_size=16 * 1024 * 1024)
        app[KEY_HASS] = self.hass
        app.on_response_prepare.append(_add_headers)
        app.router.add_get(VIEW_URL + "/{token}/{slug}/{path:.+}", self._page_file)
        app.router.add_route("*", "/api/{path:.+}", self._api)
        app.router.add_static(STATIC_URL, Path(__file__).parent / "frontend")
        app.router.add_static("/static/mdi", hass_frontend.where() / "static" / "mdi")
        app.router.add_get("/icon.png", self._icon)
        app.router.add_get("/", self._shell)
        app.router.add_get("/{slug:[a-z0-9][a-z0-9_-]*}{slash:/?}", self._shell)

        context = None
        if self.uses_ssl:
            context = await self.hass.async_add_executor_job(self._ssl_context)
        runner = web.AppRunner(app, access_log=None, shutdown_timeout=5)
        await runner.setup()
        try:
            await web.TCPSite(runner, port=self.port, ssl_context=context).start()
        except OSError:
            await runner.cleanup()
            raise
        self._runner = runner

    async def async_stop(self) -> None:
        """Stop listening."""
        if self._runner:
            runner, self._runner = self._runner, None
            await runner.cleanup()

    def _ssl_context(self) -> ssl.SSLContext:
        """Use the same certificates as Home Assistant."""
        http = self.hass.http
        context = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
        context.load_cert_chain(http.ssl_certificate, http.ssl_key)
        if http.ssl_peer_certificate:
            context.verify_mode = ssl.CERT_REQUIRED
            context.load_verify_locations(http.ssl_peer_certificate)
        return context

    async def _shell(self, request: web.Request) -> web.Response:
        config = {"port": self.hass.http.server_port, "ssl": self.uses_ssl}
        return web.Response(
            text=SHELL
            % {"config": json.dumps(config), "static": STATIC_URL, "version": VERSION},
            content_type="text/html",
            headers={"Cache-Control": "no-cache", "Referrer-Policy": "same-origin"},
        )

    async def _icon(self, request: web.Request) -> web.FileResponse:
        return web.FileResponse(Path(__file__).parent / "brand" / "icon.png")

    async def _page_file(self, request: web.Request) -> web.StreamResponse:
        info = request.match_info
        return await PageView().get(request, info["token"], info["slug"], info["path"])

    async def _api(self, request: web.Request) -> web.StreamResponse:
        """Pass REST calls of logged-in users on to Home Assistant.

        Browsers do not allow pages on this port to call it directly. The login
        is checked here first: Home Assistant sees these requests as coming from
        itself, so failed logins and remote users must not get that far.
        """
        scheme, _, token = request.headers.get("Authorization", "").partition(" ")
        refresh = (
            self.hass.auth.async_validate_access_token(token)
            if scheme == "Bearer"
            else None
        )
        if refresh is None or not _may_connect(refresh.user, request.remote):
            return web.json_response({"message": "Unauthorized"}, status=401)

        hosts = self.hass.http.server_host
        host = hosts[0] if hosts and hosts[0] not in ("0.0.0.0", "::") else "127.0.0.1"
        if ":" in host:
            host = f"[{host}]"
        url = f"{'https' if self.uses_ssl else 'http'}://{host}:{self.hass.http.server_port}"
        headers = {
            name: request.headers[name]
            for name in ("Authorization", "Content-Type", "Accept")
            if name in request.headers
        }
        session = async_get_clientsession(self.hass, verify_ssl=False)
        response = None
        try:
            async with session.request(
                request.method,
                # Keep the address exactly as sent.
                URL(url + request.raw_path, encoded=True),
                headers=headers,
                data=await request.read() if request.can_read_body else None,
                allow_redirects=False,
            ) as upstream:
                response = web.StreamResponse(status=upstream.status)
                if "Content-Type" in upstream.headers:
                    response.headers["Content-Type"] = upstream.headers["Content-Type"]
                await response.prepare(request)
                async for chunk in upstream.content.iter_chunked(65536):
                    await response.write(chunk)
                await response.write_eof()
                return response
        except (ClientError, asyncio.TimeoutError) as err:
            _LOGGER.debug("Request to Home Assistant failed: %s", err)
            if response is not None and response.prepared:
                raise
            return web.json_response({"message": "Bad gateway"}, status=502)


def _may_connect(user, remote: str | None) -> bool:
    """Apply the 'active' and 'local network only' settings of a user."""
    if not user.is_active:
        return False
    if not user.local_only:
        return True
    try:
        return is_local(ip_address(remote or ""))
    except ValueError:
        return False


async def _add_headers(request: web.Request, response: web.StreamResponse) -> None:
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("X-Content-Type-Options", "nosniff")

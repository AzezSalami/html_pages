"""WebSocket commands used by the manager panel, page panels and card."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from functools import wraps
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN
from .pages import PageError, PageManager, page_info
from .panels import async_sync_panels

Handler = Callable[
    [HomeAssistant, PageManager, websocket_api.ActiveConnection, dict[str, Any]],
    Awaitable[Any],
]

TITLE = vol.All(str, vol.Strip, vol.Length(min=1, max=100))
ICON = vol.Match(r"^[a-z0-9_-]+:[a-z0-9_-]+$", msg="Icons look like mdi:home")


@callback
def async_register(hass: HomeAssistant) -> None:
    """Register all commands."""
    for command in (ws_list, ws_create, ws_update, ws_delete, ws_files, ws_portal):
        websocket_api.async_register_command(hass, command)


def _command(func: Handler):
    """Send the return value as result and PageErrors as readable errors."""

    @wraps(func)
    async def wrapper(hass, connection, msg):
        if (manager := hass.data.get(DOMAIN)) is None:
            connection.send_error(msg["id"], "not_loaded", "HTML Pages is not loaded")
            return
        try:
            result = await func(hass, manager, connection, msg)
        except PageError as err:
            connection.send_error(msg["id"], "page_error", str(err))
            return
        connection.send_result(msg["id"], result)

    return wrapper


@websocket_api.websocket_command(
    {vol.Required("type"): "html_pages/list", vol.Optional("scan"): bool}
)
@websocket_api.async_response
@_command
async def ws_list(hass, manager, connection, msg):
    """List the pages this user may open."""
    if msg.get("scan") and connection.user.is_admin:
        await manager.async_scan()
        await async_sync_panels(hass, manager)
    return [
        page_info(page)
        for page in manager.pages.values()
        if connection.user.is_admin or not page.admin_only
    ]


@websocket_api.websocket_command(
    {
        vol.Required("type"): "html_pages/create",
        vol.Required("slug"): str,
        vol.Required("title"): TITLE,
        vol.Optional("starter", default=True): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
@_command
async def ws_create(hass, manager, connection, msg):
    """Create a page."""
    page = await manager.async_create(
        msg["slug"], msg["title"], starter=msg["starter"]
    )
    await async_sync_panels(hass, manager)
    return page_info(page)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "html_pages/update",
        vol.Required("slug"): str,
        vol.Optional("title"): TITLE,
        vol.Optional("icon"): ICON,
        vol.Optional("sidebar"): bool,
        vol.Optional("admin_only"): bool,
        vol.Optional("entry"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
@_command
async def ws_update(hass, manager, connection, msg):
    """Change page settings."""
    changes = {k: v for k, v in msg.items() if k not in ("id", "type", "slug")}
    page = await manager.async_update(msg["slug"], changes)
    await async_sync_panels(hass, manager)
    return page_info(page)


@websocket_api.websocket_command(
    {vol.Required("type"): "html_pages/delete", vol.Required("slug"): str}
)
@websocket_api.require_admin
@websocket_api.async_response
@_command
async def ws_delete(hass, manager, connection, msg):
    """Delete a page and its files."""
    await manager.async_delete(msg["slug"])
    await async_sync_panels(hass, manager)


@websocket_api.websocket_command(
    {vol.Required("type"): "html_pages/files", vol.Required("slug"): str}
)
@websocket_api.require_admin
@websocket_api.async_response
@_command
async def ws_files(hass, manager, connection, msg):
    """List the files of a page."""
    return await manager.async_files(msg["slug"])


@websocket_api.websocket_command({vol.Required("type"): "html_pages/portal"})
@websocket_api.require_admin
@websocket_api.async_response
@_command
async def ws_portal(hass, manager, connection, msg):
    """Return where the home page is served, or None."""
    if (portal := manager.portal) is None:
        return None
    return {"port": portal.port, "ssl": portal.uses_ssl}

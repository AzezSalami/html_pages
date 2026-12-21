"""HTML Pages: add your own HTML/JS pages to Home Assistant."""

from __future__ import annotations

import logging
from pathlib import Path

from homeassistant.components.frontend import add_extra_js_url, remove_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_PORT, EVENT_HOMEASSISTANT_STOP
from homeassistant.core import Event, HomeAssistant
from homeassistant.helpers import config_validation as cv, issue_registry as ir
from homeassistant.helpers.typing import ConfigType

from . import websocket
from .const import CONF_HOME_PANEL, CONF_PORT_ENABLED, DOMAIN, STATIC_URL
from .http import FileView, PageView
from .pages import PageManager
from .panels import PAGES_JS, async_remove_panels, async_sync_panels
from .portal import Portal

_LOGGER = logging.getLogger(__name__)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register endpoints once; they cannot be unregistered."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig(STATIC_URL, str(Path(__file__).parent / "frontend"), False)]
    )
    hass.http.register_view(PageView())
    hass.http.register_view(FileView())
    websocket.async_register(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Load pages and show them."""
    manager = PageManager(hass)
    manager.home_panel = entry.options.get(CONF_HOME_PANEL, True)
    await manager.async_load()
    hass.data[DOMAIN] = manager
    await async_sync_panels(hass, manager)
    # Loads the dashboard card on every Home Assistant page.
    add_extra_js_url(hass, PAGES_JS)
    await _async_start_portal(hass, entry, manager)
    entry.async_on_unload(entry.add_update_listener(_async_options_changed))
    return True


async def _async_start_portal(
    hass: HomeAssistant, entry: ConfigEntry, manager: PageManager
) -> None:
    """Serve the home page on its own port, if enabled."""
    ir.async_delete_issue(hass, DOMAIN, "port_failed")
    if not entry.options.get(CONF_PORT_ENABLED):
        return
    portal = Portal(hass, entry.options[CONF_PORT])
    try:
        await portal.async_start()
    except OSError as err:
        # The rest of the integration still works.
        _LOGGER.error("Could not open port %s: %s", portal.port, err)
        ir.async_create_issue(
            hass,
            DOMAIN,
            "port_failed",
            is_fixable=False,
            severity=ir.IssueSeverity.ERROR,
            translation_key="port_failed",
            translation_placeholders={"port": str(portal.port), "error": str(err)},
        )
        return
    manager.portal = portal

    async def stop(event: Event) -> None:
        await portal.async_stop()

    entry.async_on_unload(hass.bus.async_listen(EVENT_HOMEASSISTANT_STOP, stop))


async def _async_options_changed(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Apply changed options."""
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Remove panels and the card."""
    remove_extra_js_url(hass, PAGES_JS)
    async_remove_panels(hass)
    manager: PageManager = hass.data.pop(DOMAIN)
    if manager.portal:
        await manager.portal.async_stop()
    return True


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Forget page settings. The page files themselves are kept."""
    await PageManager(hass).async_remove_store()

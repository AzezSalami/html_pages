"""HTML Pages: add your own HTML/JS pages to Home Assistant."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components.frontend import add_extra_js_url, remove_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from . import websocket
from .const import DOMAIN, STATIC_URL
from .http import FileView, PageView
from .pages import PageManager
from .panels import PAGES_JS, async_remove_panels, async_sync_panels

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
    await manager.async_load()
    hass.data[DOMAIN] = manager
    await async_sync_panels(hass, manager)
    # Loads the dashboard card on every Home Assistant page.
    add_extra_js_url(hass, PAGES_JS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Remove panels and the card."""
    remove_extra_js_url(hass, PAGES_JS)
    async_remove_panels(hass)
    hass.data.pop(DOMAIN, None)
    return True


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Forget page settings. The page files themselves are kept."""
    await PageManager(hass).async_remove_store()

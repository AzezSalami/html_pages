"""Sidebar panels."""

from __future__ import annotations

import logging

from homeassistant.components import frontend, panel_custom
from homeassistant.core import HomeAssistant, callback

from .const import (
    DOMAIN,
    HOME_PANEL,
    MANAGER_PANEL,
    PAGE_PANEL_PREFIX,
    STATIC_URL,
    VERSION,
)
from .pages import PageManager

_LOGGER = logging.getLogger(__name__)

PAGES_JS = f"{STATIC_URL}/html-pages.js?v={VERSION}"
MANAGER_JS = f"{STATIC_URL}/manager.js?v={VERSION}"

# url path -> settings the panel was registered with
DATA_PANELS = f"{DOMAIN}_panels"


async def async_sync_panels(hass: HomeAssistant, manager: PageManager) -> None:
    """Make the registered panels match the current pages."""
    wanted = {
        MANAGER_PANEL: {
            "webcomponent_name": "html-pages-manager",
            "module_url": MANAGER_JS,
            "sidebar_title": "HTML Pages",
            "sidebar_icon": "mdi:language-html5",
            "require_admin": True,
            "config": {},
        }
    }
    if manager.home_panel:
        wanted[HOME_PANEL] = {
            "webcomponent_name": "html-pages-home-panel",
            "module_url": PAGES_JS,
            "sidebar_title": "My pages",
            "sidebar_icon": "mdi:view-grid",
            "require_admin": False,
            "config": {},
        }
    for page in manager.pages.values():
        wanted[PAGE_PANEL_PREFIX + page.slug] = {
            "webcomponent_name": "html-page-panel",
            "module_url": PAGES_JS,
            # Without a title the page keeps its address but is not listed.
            "sidebar_title": page.title if page.sidebar else None,
            "sidebar_icon": page.icon if page.sidebar else None,
            "require_admin": page.admin_only,
            "config": {"page": page.slug, "title": page.title},
        }

    current = hass.data.setdefault(DATA_PANELS, {})
    for path in [p for p, options in current.items() if wanted.get(p) != options]:
        del current[path]
        frontend.async_remove_panel(hass, path)
    for path, options in wanted.items():
        if path in current:
            continue
        current[path] = options
        try:
            await panel_custom.async_register_panel(
                hass, frontend_url_path=path, **options
            )
        except ValueError:
            del current[path]
            _LOGGER.error("Address /%s is already used by another dashboard", path)


@callback
def async_remove_panels(hass: HomeAssistant) -> None:
    """Remove every panel we registered."""
    for path in hass.data.pop(DATA_PANELS, {}):
        frontend.async_remove_panel(hass, path)

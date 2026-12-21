"""Config flow for HTML Pages."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .const import DOMAIN


class HtmlPagesConfigFlow(ConfigFlow, domain=DOMAIN):
    """Single-step setup; everything else is managed from the sidebar panel."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle setup from the UI."""
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        if user_input is not None:
            return self.async_create_entry(title="HTML Pages", data={})
        return self.async_show_form(step_id="user")

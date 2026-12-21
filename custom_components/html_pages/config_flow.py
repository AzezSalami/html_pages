"""Config flow for HTML Pages."""

from __future__ import annotations

import socket
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.const import CONF_PORT
from homeassistant.core import callback
from homeassistant.helpers import config_validation as cv

from .const import CONF_HOME_PANEL, CONF_PORT_ENABLED, DEFAULT_PORT, DOMAIN


class HtmlPagesConfigFlow(ConfigFlow, domain=DOMAIN):
    """Single-step setup; everything else is managed from the sidebar panel."""

    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Return the options flow."""
        return HtmlPagesOptionsFlow()

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Handle setup from the UI."""
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        if user_input is not None:
            return self.async_create_entry(title="HTML Pages", data={})
        return self.async_show_form(step_id="user")


class HtmlPagesOptionsFlow(OptionsFlow):
    """Home page settings."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Show and save the settings."""
        errors = {}
        options = self.config_entry.options
        if user_input is not None:
            in_use = options.get(CONF_PORT) if options.get(CONF_PORT_ENABLED) else None
            port = user_input[CONF_PORT]
            if (
                user_input[CONF_PORT_ENABLED]
                and port != in_use
                and not await self.hass.async_add_executor_job(_port_is_free, port)
            ):
                errors[CONF_PORT] = "port_in_use"
            else:
                return self.async_create_entry(data=user_input)
        values = user_input or options
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_PORT_ENABLED, default=values.get(CONF_PORT_ENABLED, False)
                    ): bool,
                    vol.Required(
                        CONF_PORT, default=values.get(CONF_PORT, DEFAULT_PORT)
                    ): vol.All(cv.port, vol.Range(min=1024)),
                    vol.Required(
                        CONF_HOME_PANEL, default=values.get(CONF_HOME_PANEL, True)
                    ): bool,
                }
            ),
            errors=errors,
        )


def _port_is_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("", port))
        except OSError:
            return False
    return True

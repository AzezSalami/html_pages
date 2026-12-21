"""Constants for HTML Pages."""

DOMAIN = "html_pages"
# Keep equal to the version in manifest.json.
VERSION = "1.1.1"

# Folder inside the Home Assistant config directory; one sub-folder per page.
PAGES_DIR = "html_pages"

STATIC_URL = "/html_pages_static"
VIEW_URL = "/api/html_pages/view"
FILE_URL = "/api/html_pages/file"

MANAGER_PANEL = "html-pages"
HOME_PANEL = "my-pages"
PAGE_PANEL_PREFIX = "page-"

CONF_HOME_PANEL = "home_panel"
CONF_PORT_ENABLED = "port_enabled"
DEFAULT_PORT = 8125

DEFAULT_ICON = "mdi:language-html5"
MAX_FILE_SIZE = 32 * 1024 * 1024

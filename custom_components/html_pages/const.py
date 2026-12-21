"""Constants for HTML Pages."""

DOMAIN = "html_pages"
VERSION = "1.0.0"

# Folder inside the Home Assistant config directory; one sub-folder per page.
PAGES_DIR = "html_pages"

STATIC_URL = "/html_pages_static"
VIEW_URL = "/api/html_pages/view"
FILE_URL = "/api/html_pages/file"

MANAGER_PANEL = "html-pages"
PAGE_PANEL_PREFIX = "page-"

DEFAULT_ICON = "mdi:language-html5"
MAX_FILE_SIZE = 32 * 1024 * 1024

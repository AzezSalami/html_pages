<picture>
  <source media="(prefers-color-scheme: dark)" srcset="custom_components/html_pages/brand/dark_logo.png">
  <img alt="HTML Pages" src="custom_components/html_pages/brand/logo.png">
</picture>

# HTML Pages for Home Assistant

Add your own HTML/JS pages to Home Assistant, open them from the sidebar, show
them on dashboards, and let them read and control your entities.

## Install

1. Copy the folder `custom_components/html_pages` into the `custom_components`
   folder of your Home Assistant configuration (next to `configuration.yaml`;
   create `custom_components` if it does not exist).
2. Restart Home Assistant.
3. Go to **Settings → Devices & services → Add integration** and choose
   **HTML Pages**.
4. Reload the browser page once, so the dashboard card is loaded too.

## Add a page

Open **HTML Pages** in the sidebar, choose **Manage** (administrators only) and drop an HTML file
or a folder there, or choose **Start from a template**. Each page gets
the address `/page-<name>` and a tile under **HTML Pages**. To also give a page its
own sidebar entry, turn on **Show in sidebar** in its settings. **Edit** opens a code editor with
a preview; Ctrl+S saves. **Settings** changes the title, icon, start file,
sidebar visibility and whether only administrators may open it.

You can also copy folders to `<config>/html_pages/<name>/`, for example with the
Samba or File editor app. Folder names may use `a-z`, `0-9`, `-` and `_`. Open
the **Manage** screen once afterwards so they are picked up.

Use relative links between files (`app.js`, `css/style.css`), not `/app.js`.

`examples/entity-buttons` is a complete example you can drop in.

## Home page

**HTML Pages** in the sidebar shows all pages as tiles. Administrators also see
a **Manage** button there.

The same home page can run on its own port, full screen and without the Home
Assistant interface, for example for wall tablets:

1. Go to **Settings → Devices & services → HTML Pages** and open its options
   (gear icon).
2. Turn on **Open the home page on its own port**. The default port is 8125.
3. Open `http://<your Home Assistant address>:8125` and log in with your Home
   Assistant account. The login screen says that you give this address access;
   that is your own home page. The browser stays logged in.

Use the round button in the corner to go home or switch to another page. Each
page has a fixed address to bookmark, such as `http://<address>:8125/entity-buttons/`.

- Each user sees only the pages they may open.
- The browser also connects to Home Assistant's normal port, on the same host
  name. If you changed it with a Docker port mapping, this does not work.
- With Docker without host networking, publish the extra port as well.
- If Home Assistant uses its own SSL certificate, the home page uses it too, so
  open it with `https://`.
- Do not forward the port to the internet. Remote access through Home Assistant
  Cloud does not include it; use **HTML Pages** in the sidebar instead.
- `HA.moreInfo()` shows a simple list of attributes on this port.

## Show a page on a dashboard

Add the **HTML Page** card, or use YAML:

```yaml
type: custom:html-page-card
page: entity-buttons
title: Lights          # optional
height: 400            # optional; also 50vh and similar
transparent: true      # optional; needs a page without its own background
data:                  # optional; available in the page as HA.data
  entities:
    - light.kitchen
```

## Use Home Assistant in a page

Every HTML page automatically gets a global `HA` object. No access token needed.

```html
<button id="toggle">Toggle</button> <span id="temp"></span>
<script>
  HA.ready.then(() => {
    HA.on("sensor.temperature", (state) => {
      document.getElementById("temp").textContent = state ? state.state : "?";
    });
    document.getElementById("toggle").onclick = () => HA.toggle("light.kitchen");
  });
</script>
```

| | |
|---|---|
| `HA.ready` | Promise; wait for it before using anything else |
| `HA.states["light.kitchen"]` | Current state and attributes |
| `HA.on(ids, (state, old, id) => …)` | Runs now and on each change; `"*"` for changes of any entity. Returns a function that stops it |
| `HA.toggle(id)` | Toggle an entity |
| `HA.callService("light", "turn_on", {brightness: 80}, {entity_id: "light.kitchen"})` | Perform an action |
| `HA.callWS(message)`, `HA.callApi(method, path, data)` | WebSocket and REST API |
| `HA.subscribeEvents(callback, type)` | Listen to events |
| `HA.navigate("/lovelace/0")`, `HA.moreInfo(id)` | Open a screen or an entity's dialog |
| `HA.url(path)` | Full address of something in Home Assistant, such as an `entity_picture`; needed for pages on their own port |
| `HA.user`, `HA.data`, `HA.darkMode`, `HA.hass` | User, card data, dark theme, full `hass` object |

Theme colours are available as CSS variables, such as `var(--primary-color)`,
`var(--primary-background-color)`, `var(--primary-text-color)` and
`var(--card-background-color)`. `<html data-theme="dark">` marks dark themes.

## Good to know

- **Only add code you trust.** A page can do anything in Home Assistant that the
  person viewing it can do, and so can scripts it loads from other websites.
- The addresses files are loaded from contain a secret that changes on every
  restart. Do not link to them; use `/page-<name>`, or the address on your own port.
- Files may be up to 32 MB each.
- Removing the integration keeps the files in `<config>/html_pages`.

## Credits

Includes [home-assistant-js-websocket](https://github.com/home-assistant/home-assistant-js-websocket)
9.11.0 (Apache License 2.0).

/*
 * HTML Pages helper. Added automatically to every HTML page, so pages can use
 * the global `HA` object. See the README for examples.
 */
(() => {
  if (window.HA) return;

  // The element showing this page puts a `__htmlPagesHost` on its iframe.
  // Look upwards so that pages inside iframes of a page work too.
  const findHost = () => {
    try {
      for (let win = window; win.frameElement; win = win.parent) {
        if (win.frameElement.__htmlPagesHost) return win.frameElement.__htmlPagesHost;
      }
    } catch (err) {
      // Embedded by another website.
    }
    return null;
  };

  const THEME_VARS = [
    "primary-color", "accent-color", "primary-text-color", "secondary-text-color",
    "text-primary-color", "disabled-text-color", "primary-background-color",
    "secondary-background-color", "card-background-color", "divider-color",
    "error-color", "warning-color", "success-color", "info-color",
    "state-icon-color", "state-active-color", "ha-card-border-radius",
    "ha-card-border-color", "ha-card-box-shadow",
  ];

  const host = findHost();
  const watchers = new Set();
  let themes;

  const hass = () => {
    if (!host || !host.hass) {
      throw new Error("Not connected to Home Assistant. Wait for HA.ready, and open the page inside Home Assistant.");
    }
    return host.hass;
  };

  const applyTheme = () => {
    if (host.hass.themes === themes) return;
    themes = host.hass.themes;
    const root = document.documentElement;
    const style = window.top.getComputedStyle(window.top.document.documentElement);
    for (const name of THEME_VARS) {
      const value = style.getPropertyValue(`--${name}`).trim();
      if (value) root.style.setProperty(`--${name}`, value);
    }
    root.dataset.theme = themes && themes.darkMode ? "dark" : "light";
  };

  const runWatcher = (watcher) => {
    const states = host.hass.states;
    for (const id of watcher.ids || Object.keys({ ...watcher.last, ...states })) {
      const now = states[id];
      const before = watcher.last[id];
      if (watcher.started && now === before) continue;
      // Without a list of entities only changes are reported, not every entity.
      if (!watcher.started && !watcher.ids) continue;
      try {
        watcher.callback(now, before, id);
      } catch (err) {
        console.error(err);
      }
    }
    watcher.last = watcher.ids
      ? Object.fromEntries(watcher.ids.map((id) => [id, states[id]]))
      : states;
    watcher.started = true;
  };

  let markReady;
  const HA = {
    /** Resolves once Home Assistant data is available. */
    ready: new Promise((resolve) => (markReady = resolve)),
    /** The full Home Assistant frontend object. */
    get hass() { return hass(); },
    /** All entities: HA.states["light.kitchen"].state */
    get states() { return hass().states; },
    /** The logged-in user. */
    get user() { return hass().user; },
    /** Whether Home Assistant is using a dark theme. */
    get darkMode() { return Boolean(hass().themes && hass().themes.darkMode); },
    /** The `data` option of the dashboard card showing this page. */
    get data() { return (host && host.data) || {}; },

    /** Call `callback(state, oldState, entityId)` now and on each change. */
    on(entities, callback) {
      const ids = entities === "*" ? null : [].concat(entities);
      const watcher = { ids, callback, last: {}, started: false };
      watchers.add(watcher);
      if (host && host.hass) runWatcher(watcher);
      return () => watchers.delete(watcher);
    },
    /** HA.callService("light", "turn_on", { brightness: 80 }, { entity_id: "light.x" }) */
    callService: (domain, service, data, target) => hass().callService(domain, service, data, target),
    /** Toggle an entity. */
    toggle: (entityId) => hass().callService("homeassistant", "toggle", { entity_id: entityId }),
    /** HA.callApi("GET", "config") */
    callApi: (method, path, data) => hass().callApi(method, path, data),
    /** HA.callWS({ type: "config/area_registry/list" }) */
    callWS: (message) => hass().callWS(message),
    /** Listen to events; resolves to an unsubscribe function. */
    subscribeEvents: (callback, type) => hass().connection.subscribeEvents(callback, type),
    /** Open another Home Assistant screen: HA.navigate("/lovelace/0") */
    navigate(path) {
      window.top.history.pushState(null, "", path);
      window.top.dispatchEvent(new window.top.CustomEvent("location-changed", { detail: { replace: false } }));
    },
    /** Full address of something in Home Assistant, such as an entity_picture. */
    url: (path) => hass().hassUrl(path),
    /** Show the standard dialog of an entity. */
    moreInfo(entityId) {
      host.element.dispatchEvent(new window.top.CustomEvent("hass-more-info", {
        detail: { entityId }, bubbles: true, composed: true,
      }));
    },
  };
  Object.defineProperty(window, "HA", { value: HA });

  if (!host) {
    console.warn("HTML Pages: this page is not open inside Home Assistant, so HA is unavailable.");
    return;
  }

  const update = () => {
    if (!host.hass) return;
    applyTheme();
    markReady(HA);
    for (const watcher of [...watchers]) runWatcher(watcher);
  };
  host.listeners.add(update);
  window.addEventListener("pagehide", () => host.listeners.delete(update));
  window.addEventListener("pageshow", () => host.listeners.add(update));
  update();
})();

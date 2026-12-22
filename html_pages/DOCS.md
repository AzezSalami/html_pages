# HTML Pages app (add-on)

Add your own HTML/JS pages and open them from a home page on its own port,
without logging in. You manage the pages inside Home Assistant.

## Install

1. In Home Assistant, go to **Settings → Apps → App store** (**Add-ons** in older
   versions).
2. Open the menu in the top right corner, choose **Repositories** and add
   `https://github.com/AzezSalami/html_pages`.
3. Open **HTML Pages** in the store and choose **Install**. This takes a few
   minutes, because it is built on your own device.
4. Choose **Start** and turn on **Show in sidebar**.

### Coming from the HTML Pages integration

Install and start the app first. On its first start it copies the pages of the
integration, with their titles and icons. Pages that were only for administrators
stay hidden on the port without login. Check that your pages are there, and then
delete the integration, so that there are not two **HTML Pages** in the sidebar.
Your original files stay in the `html_pages` folder of your configuration.

If the integration already uses port 8125, turn that off first or choose another
port for the app.

## Use

- **Add and edit pages:** open **HTML Pages** in the sidebar and choose **Manage**.
- **Open pages without login:** go to `http://<your Home Assistant address>:8125`.
  Every page also has its own address, such as `http://<address>:8125/clock/`.
- **Switch pages:** use the round button in the corner.
- **Change the port:** go to the app's **Configuration** tab, change the number under
  **Network** and save. The app restarts with the new port.
- **Hide a page from the port without login:** in its settings, turn off
  **Anyone on the network may open it, without login**.
- **Show a page on a dashboard:** add a **Webpage** card with the address of the page.
  This does not work if you open Home Assistant with `https://`, because browsers
  then block pages with `http://`.

Use relative links between the files of a page (`app.js`, not `/app.js`).

## Home Assistant in your pages

On the port without login, pages cannot read or control Home Assistant. Otherwise
everyone on your network could.

When an administrator opens a page from the Home Assistant sidebar, the global `HA`
object works, with that person's permissions:

```js
if (HA.available) {
  HA.on("light.kitchen", (state) => console.log(state && state.state));
  HA.toggle("light.kitchen");
}
```

`HA.ready`, `HA.states`, `HA.callService()`, `HA.callWS()`, `HA.callApi()`,
`HA.subscribeEvents()`, `HA.url()`, `HA.navigate()`, `HA.moreInfo()`, `HA.user` and
`HA.darkMode` are available too.

Theme colours such as `var(--primary-color)` work everywhere.

## Security

- Everyone who can reach the port can read the public pages and all their files. Do
  not put passwords or access tokens in them, and do not forward the port to the
  internet.
- Pages can only be changed inside Home Assistant.
- Only add code you trust: opened from the sidebar, a page can do anything in Home
  Assistant that you can do.
- The app can read your configuration folder, which it only uses to copy the pages of
  the integration on its first start.

Pages are part of the app's backup. Uninstalling the app deletes them.

## Credits

Icons: [Material Design Icons](https://pictogrammers.com/library/mdi/) (Apache 2.0).

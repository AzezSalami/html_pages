// Shows a button for every light, switch and toggle helper.
if (!HA.available) {
  document.getElementById("list").textContent =
    "Open this page from the Home Assistant sidebar to control your home.";
}

HA.ready.then(() => {
  const list = document.getElementById("list");
  const ids = Object.keys(HA.states).filter((id) => /^(light|switch|input_boolean)\./.test(id));

  if (!ids.length) list.textContent = "No lights or switches found.";

  for (const id of ids) {
    const button = document.createElement("button");
    button.onclick = () => HA.toggle(id);
    list.append(button);

    HA.on(id, (state) => {
      const name = state ? state.attributes.friendly_name || id : id;
      button.textContent = `${name}: ${state ? state.state : "not found"}`;
      button.classList.toggle("on", Boolean(state) && state.state === "on");
    });
  }
});

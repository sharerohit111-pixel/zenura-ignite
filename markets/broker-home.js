"use strict";
(function () {
  const grid = document.querySelector("[data-home-brokers]");
  if (!grid) return;
  const referrals = window.ZENURA_BROKER_REFERRALS || {};
  const brokers = [
    { id: "upstox", name: "Upstox", mark: "U", label: "UPSTOX API", description: "Connect your own Upstox account from the Paper Trading workspace." },
    { id: "fyers", name: "FYERS", mark: "F", label: "FYERS API", description: "Authorize your FYERS account securely from the Paper Trading workspace." },
    { id: "angel_one", name: "Angel One", mark: "A", label: "SMARTAPI", description: "Connect Angel One with Client ID, PIN and current TOTP." }
  ];
  for (const broker of brokers) {
    const card = document.createElement("article");
    card.className = "broker-home-card";
    const top = document.createElement("div");
    top.className = "broker-home-card-top";
    const mark = document.createElement("span");
    mark.className = "broker-home-mark";
    mark.textContent = broker.mark;
    const title = document.createElement("div");
    const name = document.createElement("h3");
    name.textContent = broker.name;
    const label = document.createElement("small");
    label.className = "broker-home-label";
    label.textContent = broker.label;
    title.append(name, label);
    top.append(mark, title);
    const description = document.createElement("p");
    description.textContent = broker.description;
    const actions = document.createElement("div");
    actions.className = "broker-home-actions";
    const connect = document.createElement("a");
    connect.className = "broker-home-link primary";
    connect.href = "./stocks/";
    connect.textContent = "Connect Account";
    const account = document.createElement("a");
    account.className = "broker-home-link";
    account.href = referrals[broker.id] || "#";
    account.textContent = "Open Account ↗";
    account.target = "_blank";
    account.rel = "noopener noreferrer sponsored";
    if (!referrals[broker.id]) {
      account.removeAttribute("target");
      account.removeAttribute("rel");
      account.setAttribute("aria-disabled", "true");
      account.addEventListener("click", event => event.preventDefault());
    }
    actions.append(connect, account);
    card.append(top, description, actions);
    grid.append(card);
  }
})();

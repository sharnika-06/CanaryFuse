const mockMode = new URLSearchParams(window.location.search).get("mock") === "1";
const mockQuery = mockMode ? "?mock=1" : "";
const results = document.querySelector("#action-results");
const actionButtons = Array.from(document.querySelectorAll("[data-action]"));
const txHashPattern = /^[a-f0-9]{64}$/i;
const actionDescriptions = {
  "tricked-refund": {
    live: "Submit one unit over the bot cap; Guard should deny it.",
    simulated: "Simulate an over-cap denial locally; no payment is submitted.",
  },
  "alarm-tighten": {
    live: "Temporarily pause the fleet for 12 ledgers.",
    simulated: "Set simulated pause state only; no on-ledger expiry is tested.",
  },
  "alarm-upgrade": {
    live: "Try the owner-only Upgrade Manager action; it should reject.",
    simulated: "Show the expected alarm-key denial locally; no RPC call is made.",
  },
  burst: {
    live: "10 clearly simulated requests routed through the deployed wallets.",
    simulated: "Simulate ten requests locally; no wallet contracts or payments are used.",
  },
};

function formatTokenAmount(raw, decimals) {
  const amount = BigInt(raw);
  const precision = BigInt(decimals);
  const divisor = 10n ** precision;
  const whole = amount / divisor;
  if (decimals === 0) return whole.toString();
  const fraction = (amount % divisor).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function appendText(parent, tagName, className, value) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  element.textContent = value;
  parent.append(element);
  return element;
}

function appendExplorerLink(parent, txHash) {
  if (!txHash || !txHashPattern.test(txHash)) return;
  const link = document.createElement("a");
  link.href = `https://stellar.expert/explorer/testnet/tx/${txHash}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "View on Stellar Expert";
  parent.append(link);
}

function renderPause(element, detail, pause, simulated) {
  if (!pause) {
    element.textContent = "Clear";
    detail.textContent = "No active fleet pause";
    return;
  }
  element.textContent = "Active";
  detail.textContent = simulated
    ? "Mock-only pause state; no ledger expiry is simulated."
    : `Expires at ledger ${pause.expires_at}; cooldown through ledger ${pause.cooldown_until}`;
}

function renderBots(state) {
  const list = document.querySelector("#bots");
  list.replaceChildren();
  for (const bot of state.bots) {
    const row = document.createElement("article");
    row.className = "bot";

    const identity = document.createElement("div");
    identity.className = "bot-identity";
    appendText(
      identity,
      "strong",
      "",
      bot.simulated ? `${bot.label || bot.id} · simulated` : bot.label,
    );
    appendText(identity, "code", "address", bot.id);

    const balance = document.createElement("div");
    balance.className = "bot-balance";
    appendText(
      balance,
      "span",
      "",
      `Balance: ${formatTokenAmount(bot.balance, state.token.decimals)} ${state.token.symbol}`,
    );

    const status = document.createElement("span");
    status.className = `status ${bot.status}`;
    status.textContent = bot.status.replace("-", " ");
    row.append(identity, balance, status);
    if (bot.pause) {
      appendText(
        row,
        "small",
        "pause-detail",
        bot.simulated ? "Mock-only pause state" : `Pause expires at ledger ${bot.pause.expires_at}`,
      );
    }
    list.append(row);
  }
}

function renderState(state) {
  const simulated = state.mode === "simulated";
  document.querySelector("#network-mode").textContent = simulated ? "SIMULATED MOCK" : "LIVE TESTNET";
  document.querySelector("#mode-notice").hidden = !simulated;
  document.querySelector("#mode-notice").textContent =
    "Mock mode only: all balances, pauses, and action results are simulated. No Testnet transaction is submitted.";
  document.querySelector("#subtitle").textContent = simulated
    ? "Explicit in-memory fallback. No Testnet state is read and no transaction is submitted."
    : "Live Guard state and Testnet actions. Signing stays in the local Stellar CLI keystore.";
  document.querySelector("#wallet-label").textContent = simulated ? "SIMULATED BOTS" : "WALLET CONTRACTS";
  document.querySelector("#wallet-description").textContent = simulated
    ? "Mock balances and pauses are generated locally for demo purposes."
    : "Balances are read from the configured SEP-41/SAC token contract.";
  document.querySelector("#actions-label").textContent = simulated ? "SIMULATED SCENARIOS" : "TESTNET ACTIONS";
  document.querySelector("#action-description").textContent = simulated
    ? "These in-memory scenarios never call Stellar RPC or the CLI."
    : "Each action uses the Testnet deployment in deployments/testnet.json.";
  for (const button of actionButtons) {
    const description = actionDescriptions[button.dataset.action];
    if (description) button.querySelector("small").textContent = description[simulated ? "simulated" : "live"];
  }
  document.querySelector("#footer-note").textContent = simulated
    ? "Simulation only. Ten burst request sources are shown across three simulated wallets."
    : "Testnet only. The 10-bot burst simulates ten request sources; it does not create ten on-chain wallet contracts.";

  const symbol = state.token.symbol || "TOKEN";
  document.querySelector("#token-symbol").textContent = `${symbol} · ${state.network}`;
  document.querySelector("#guard-id").textContent = state.guardId
    ? `Guard ${state.guardId}`
    : "Simulated Guard";
  document.querySelector("#epoch").textContent =
    `${state.epoch.epoch} · ${formatTokenAmount(state.epoch.used, state.token.decimals)} / ` +
    `${formatTokenAmount(state.limits.fleet_budget, state.token.decimals)} ${symbol}`;
  document.querySelector("#recipient-usage").textContent =
    `Fresh-recipient budget: ${formatTokenAmount(state.epoch.recipient_used, state.token.decimals)} / ` +
    `${formatTokenAmount(state.limits.recipient_fleet_budget, state.token.decimals)} ${symbol}`;

  renderPause(
    document.querySelector("#fleet-pause"),
    document.querySelector("#fleet-pause-detail"),
    state.fleetPause,
    simulated,
  );
  renderBots(state);
}

async function refresh() {
  const errorBanner = document.querySelector("#load-error");
  try {
    const response = await fetch(`/api/status${mockQuery}`, { cache: "no-store" });
    const state = await response.json();
    if (!response.ok) throw new Error(state.error || "Could not load Guard state.");
    renderState(state);
    errorBanner.hidden = true;
    errorBanner.textContent = "";
  } catch (error) {
    document.querySelector("#network-mode").textContent = "UNAVAILABLE";
    errorBanner.hidden = false;
    errorBanner.textContent = error.message;
  }
}

function resultCard(title) {
  const card = document.createElement("article");
  card.className = "result-card";
  appendText(card, "h3", "", title);
  const badge = appendText(card, "span", "status pending", "pending");
  const message = appendText(card, "p", "result-message", "Waiting for the local server…");
  const links = document.createElement("div");
  links.className = "result-links";
  const attemptList = document.createElement("ol");
  attemptList.className = "attempt-list";
  card.append(links, attemptList);
  results.prepend(card);
  while (results.children.length > 6) results.lastElementChild.remove();
  return { card, badge, message, links, attemptList };
}

function renderResult(target, result) {
  const status = result.status || "failure";
  target.card.className = `result-card ${status}`;
  target.badge.className = `status ${status}`;
  target.badge.textContent =
    status === "success" && result.outcome === "rejected"
      ? "SUCCESS · REJECTED AS EXPECTED"
      : status;
  target.message.textContent = result.message || result.error || "Action completed without a message.";
  target.links.replaceChildren();
  target.attemptList.replaceChildren();
  appendExplorerLink(target.links, result.transactionHash);

  for (const attempt of result.attempts || []) {
    const item = document.createElement("li");
    appendText(item, "strong", "", attempt.simulatedBot);
    appendText(item, "span", `attempt-status ${attempt.status}`, attempt.status);
    appendText(item, "p", "", attempt.message);
    appendText(item, "code", "address", attempt.wallet);
    appendExplorerLink(item, attempt.transactionHash);
    target.attemptList.append(item);
  }
}

async function runAction(button) {
  const action = button.dataset.action;
  const title = button.querySelector("span").textContent;
  const target = resultCard(title);
  for (const item of actionButtons) item.disabled = true;
  document.querySelector("#refresh").disabled = true;

  try {
    const response = await fetch(`/api/actions/${action}${mockQuery}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
    const result = await response.json();
    if (!response.ok && !result.status) {
      result.status = "failure";
      result.error = "The action failed without a server error message.";
    }
    renderResult(target, result);
  } catch (error) {
    renderResult(target, { status: "failure", error: error.message });
  } finally {
    for (const item of actionButtons) item.disabled = false;
    document.querySelector("#refresh").disabled = false;
    await refresh();
  }
}

for (const button of actionButtons) {
  button.addEventListener("click", () => runAction(button));
}
document.querySelector("#refresh").addEventListener("click", refresh);

refresh();
window.setInterval(refresh, 15000);


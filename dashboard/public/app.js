async function refresh() {
  const state = await fetch("/api/status").then((response) => response.json());
  document.querySelector("#pool").textContent = `$${state.poolBalance.toLocaleString()}`;
  document.querySelector("#epoch").textContent =
    `$${state.epochUsed.toLocaleString()} / $${state.epochBudget.toLocaleString()}`;
  document.querySelector("#bots").innerHTML = state.bots
    .map(
      (bot) => `
        <div class="bot">
          <span>${bot.id}</span>
          <span>$${bot.spent} spent</span>
          <span class="status ${bot.status}">${bot.status}</span>
        </div>`,
    )
    .join("");
}

async function runDemo(name) {
  const response = await fetch(`/api/demo/${name}`, { method: "POST" });
  const result = await response.json();
  document.querySelector("#result").textContent = JSON.stringify(result, null, 2);
  await refresh();
}

document.querySelector("#reject").addEventListener("click", () => runDemo("reject"));
document.querySelector("#burst").addEventListener("click", () => runDemo("burst"));
refresh();


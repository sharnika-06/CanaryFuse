const http = require("http");
const fs = require("fs");
const path = require("path");

const port = Number(process.env.PORT || 5173);

const state = {
  poolBalance: 10000,
  epochBudget: 500,
  epochUsed: 0,
  bots: [
    { id: "bot-7", status: "paused", spent: 0, cap: 50 },
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `bot-${i + 1}`,
      status: "active",
      spent: i * 10,
      cap: 50,
    })),
  ],
};

const publicDir = path.join(__dirname, "public");

const server = http.createServer((req, res) => {
  if (req.url === "/api/status") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(state));
    return;
  }

  if (req.url === "/api/demo/reject" && req.method === "POST") {
    state.epochUsed = Math.min(state.epochBudget, state.epochUsed);
    const bot = state.bots.find((item) => item.id === "bot-7");
    if (bot) bot.status = "paused";
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ result: "rejected", reason: "over per-bot cap", amount: 400 }));
    return;
  }

  if (req.url === "/api/demo/burst" && req.method === "POST") {
    state.epochUsed = state.epochBudget;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ result: "declined", reason: "fleet budget exhausted", amount: 200 }));
    return;
  }

  let filePath = path.join(publicDir, req.url === "/" ? "index.html" : req.url.slice(1));
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const extension = path.extname(filePath);
    const contentTypes = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
    res.writeHead(200, { "content-type": contentTypes[extension] || "application/octet-stream" });
    res.end(content);
  });
});

server.listen(port, () => {
  console.log(`CanaryFuse dashboard: http://localhost:${port}`);
});


"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const {
  BASE_FEE,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} = require("@stellar/stellar-sdk");

const port = Number(process.env.PORT || 5173);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const rpcUrl = "https://soroban-testnet.stellar.org:443";
const rpcServer = new rpc.Server(rpcUrl);
const publicDir = path.join(__dirname, "public");
const deploymentPath = path.resolve(__dirname, "..", "deployments", "testnet.json");
const accountAddressPattern = /^G[A-Z2-7]{55}$/;
const contractAddressPattern = /^C[A-Z2-7]{55}$/;
const hashPattern = /^[a-f0-9]{64}$/i;
const aliasPattern = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;
const explorerBase = "https://stellar.expert/explorer/testnet";
const stellarExecutable = process.platform === "win32" ? "stellar.exe" : "stellar";
const allowedOrigins = new Set([
  `http://localhost:${port}`,
  `http://127.0.0.1:${port}`,
]);

const mockState = {
  mode: "simulated",
  network: "simulated",
  generatedAt: new Date().toISOString(),
  token: { id: "SIMULATED", symbol: "SIM", decimals: 2 },
  epoch: { epoch: "1", used: "0", recipient_used: "0" },
  limits: {
    fleet_budget: "500",
    bot_cap: "100",
    recipient_cap: "20",
    recipient_fleet_budget: "100",
    epoch_ledgers: 10,
    warmup_ledgers: 5,
  },
  fleetPause: null,
  bots: [
    { id: "sim-bot-7", simulated: true, balance: "3500", pause: null, status: "active" },
    ...Array.from({ length: 4 }, (_, index) => ({
      id: `sim-bot-${index + 1}`,
      simulated: true,
      balance: String(5000 - index * 250),
      pause: null,
      status: "active",
    })),
  ],
};

class DashboardError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
}

function validateString(value, pattern, label) {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new DashboardError(503, `The deployment manifest has an invalid ${label}.`);
  }
  return value;
}

function loadDeployment() {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new DashboardError(
        503,
        "No Testnet deployment manifest was found. Run scripts/deploy_testnet.sh first.",
      );
    }
    if (error instanceof SyntaxError) {
      throw new DashboardError(503, "deployments/testnet.json is not valid JSON.");
    }
    throw new DashboardError(500, "Could not read deployments/testnet.json.");
  }

  if (!manifest || manifest.network !== "testnet") {
    throw new DashboardError(503, "The dashboard only accepts a Testnet deployment manifest.");
  }

  const identities = manifest.identities || {};
  const contracts = manifest.contracts || {};
  for (const role of ["owner", "alarm"]) {
    const identity = identities[role];
    if (!identity || typeof identity !== "object") {
      throw new DashboardError(503, `The Testnet manifest is missing the ${role} identity.`);
    }
    validateString(identity.alias, aliasPattern, `${role} CLI identity alias`);
    validateString(identity.address, accountAddressPattern, `${role} public address`);
  }

  const botWallets = contracts.bot_wallets;
  if (!Array.isArray(botWallets) || botWallets.length === 0) {
    throw new DashboardError(503, "The Testnet manifest has no bot wallet contracts.");
  }

  return {
    owner: identities.owner,
    alarm: identities.alarm,
    guard: validateString(contracts.guard, contractAddressPattern, "Guard contract ID"),
    upgradeManager: validateString(
      contracts.upgrade_manager,
      contractAddressPattern,
      "Upgrade Manager contract ID",
    ),
    botWallets: botWallets.map((address) =>
      validateString(address, contractAddressPattern, "bot wallet contract ID"),
    ),
    token: validateString(manifest.token_contract_id, contractAddressPattern, "token contract ID"),
  };
}

function normalizeValue(value) {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Map) {
    return Object.fromEntries(
      Array.from(value, ([key, item]) => [String(key), normalizeValue(item)]),
    );
  }
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (Buffer.isBuffer(value)) return value.toString("hex");
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalizeValue(item)]),
    );
  }
  return value;
}

function normalizeOption(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    if (value.length === 1) return value[0];
  }
  return value;
}

async function simulateRead(deployment, contractId, functionName, args = []) {
  const account = await rpcServer.getAccount(deployment.owner.address);
  const transaction = new TransactionBuilder(account, { fee: BASE_FEE })
    .setNetworkPassphrase(Networks.TESTNET)
    .setTimeout(30)
    .addOperation(
      Operation.invokeContractFunction({
        contract: contractId,
        function: functionName,
        args,
      }),
    )
    .build();

  const simulation = await rpcServer.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new DashboardError(
      502,
      `Testnet RPC could not read ${functionName}: ${simulation.error}`,
    );
  }
  if (!simulation.result) {
    throw new DashboardError(502, `Testnet RPC returned no value for ${functionName}.`);
  }
  return normalizeValue(scValToNative(simulation.result.retval));
}

function addressArgument(address) {
  return nativeToScVal(address, { type: "address" });
}

async function readGuardState(deployment, botWallet) {
  const [epoch, limits, fleetPause, botPause] = await Promise.all([
    simulateRead(deployment, deployment.guard, "get_epoch_state"),
    simulateRead(deployment, deployment.guard, "get_limits"),
    simulateRead(deployment, deployment.guard, "get_fleet_pause"),
    simulateRead(deployment, deployment.guard, "get_bot_pause", [addressArgument(botWallet)]),
  ]);
  return {
    epoch,
    limits,
    fleetPause: normalizeOption(fleetPause),
    botPause: normalizeOption(botPause),
  };
}

async function readLiveStatus(deployment) {
  const [epoch, limits, fleetPause, tokenDecimals, tokenSymbol] = await Promise.all([
    simulateRead(deployment, deployment.guard, "get_epoch_state"),
    simulateRead(deployment, deployment.guard, "get_limits"),
    simulateRead(deployment, deployment.guard, "get_fleet_pause"),
    simulateRead(deployment, deployment.token, "decimals"),
    simulateRead(deployment, deployment.token, "symbol"),
  ]);
  const normalizedFleetPause = normalizeOption(fleetPause);
  const decimals = Number(tokenDecimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new DashboardError(502, "The token contract returned an invalid decimals value.");
  }

  const bots = await Promise.all(
    deployment.botWallets.map(async (id, index) => {
      const [balance, pause] = await Promise.all([
        simulateRead(deployment, deployment.token, "balance", [addressArgument(id)]),
        simulateRead(deployment, deployment.guard, "get_bot_pause", [addressArgument(id)]),
      ]);
      const normalizedPause = normalizeOption(pause);
      return {
        id,
        label: `On-chain wallet ${index + 1}`,
        simulated: false,
        balance,
        pause: normalizedPause,
        status: normalizedFleetPause ? "fleet-paused" : normalizedPause ? "paused" : "active",
      };
    }),
  );

  return {
    mode: "testnet",
    network: "testnet",
    generatedAt: new Date().toISOString(),
    guardId: deployment.guard,
    token: {
      id: deployment.token,
      symbol: String(tokenSymbol),
      decimals,
    },
    epoch: normalizeValue(epoch),
    limits: normalizeValue(limits),
    fleetPause: normalizeOption(normalizedFleetPause),
    bots,
  };
}

function extractTransactionHash(text) {
  const value = String(text || "");
  const patterns = [
    /Signing transaction:\s*([a-f0-9]{64})/i,
    /Transaction hash(?: is|:)\s*([a-f0-9]{64})/i,
    /Hash:\s*([a-f0-9]{64})/i,
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (match) return match[1].toLowerCase();
  }
  return null;
}

function safeCliMessage(text) {
  const lines = String(text || "")
    .replace(/\bS[A-Z2-7]{55}\b/g, "[redacted key]")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return (lines.slice(-3).join(" ") || "Stellar CLI invocation failed.").slice(0, 500);
}

function runStellar(args) {
  return new Promise((resolve, reject) => {
    execFile(
      stellarExecutable,
      args,
      { timeout: 120000, maxBuffer: 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const output = `${stderr || ""}\n${stdout || ""}`;
        const txHash = extractTransactionHash(output);
        if (error) {
          if (error.code === "ENOENT") {
            reject(
              new DashboardError(
                503,
                "Stellar CLI is not installed or is not available on PATH.",
              ),
            );
            return;
          }
          const failure = new DashboardError(502, safeCliMessage(stderr || stdout || error.message));
          failure.transactionHash = txHash;
          reject(failure);
          return;
        }
        resolve({ stdout: String(stdout || "").trim(), transactionHash: txHash });
      },
    );
  });
}

function contractInvokeArgs(identity, contractId, functionName, args) {
  return [
    "contract",
    "invoke",
    "--contract-id",
    contractId,
    "--source",
    identity.alias,
    "--network",
    "testnet",
    "--",
    functionName,
    ...args,
  ];
}

async function invokeContract(identity, contractId, functionName, args) {
  return runStellar(contractInvokeArgs(identity, contractId, functionName, args));
}

function parseBooleanOutput(output) {
  const value = String(output).trim().replace(/^["']|["']$/g, "").toLowerCase();
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

function transactionFields(txHash) {
  if (!txHash || !hashPattern.test(txHash)) return { transactionHash: null, explorerUrl: null };
  return {
    transactionHash: txHash,
    explorerUrl: `${explorerBase}/tx/${txHash}`,
  };
}

function isAuthorizationRejection(message) {
  return /authorization|unauthorized|auth(?:entication)?|InvalidAction/i.test(message);
}

async function runTrickedRefund(deployment) {
  const botWallet = deployment.botWallets[0];
  const guardState = await readGuardState(deployment, botWallet);
  if (guardState.fleetPause || guardState.botPause) {
    throw new DashboardError(409, "The selected wallet or fleet is paused; wait for its pause to expire.");
  }

  const amount = (BigInt(guardState.limits.bot_cap) + 1n).toString();
  const result = await invokeContract(deployment.owner, botWallet, "send_payment", [
    "--recipient",
    deployment.owner.address,
    "--amount",
    amount,
  ]);
  const allowed = parseBooleanOutput(result.stdout);
  if (allowed !== false) {
    const failure = new DashboardError(
      502,
      "The Guard did not return false for a payment one base unit above the bot cap.",
    );
    failure.transactionHash = result.transactionHash;
    throw failure;
  }

  return {
    status: "success",
    outcome: "rejected",
    message: "Guard denied the over-cap payment; the wallet did not transfer tokens.",
    ...transactionFields(result.transactionHash),
  };
}

async function runAlarmTighten(deployment) {
  const result = await invokeContract(deployment.alarm, deployment.guard, "tighten", [
    "--duration-ledgers",
    "12",
  ]);
  return {
    status: "success",
    outcome: "fleet-paused",
    message: "Alarm identity tightened the Guard for 12 ledgers (about one minute).",
    ...transactionFields(result.transactionHash),
  };
}

async function runAlarmUpgradeAttempt(deployment) {
  const candidate = "0".repeat(64);
  try {
    const result = await invokeContract(
      deployment.alarm,
      deployment.upgradeManager,
      "execute",
      ["--candidate", candidate],
    );
    return {
      status: "failure",
      outcome: "unexpectedly-accepted",
      message: "The alarm identity unexpectedly executed the upgrade-manager action.",
      ...transactionFields(result.transactionHash),
    };
  } catch (error) {
    if (
      error instanceof DashboardError &&
      error.statusCode === 502 &&
      isAuthorizationRejection(error.message)
    ) {
      return {
        status: "success",
        outcome: "rejected",
        message: "Upgrade Manager rejected the alarm identity during simulation; no transaction was submitted.",
        ...transactionFields(error.transactionHash),
      };
    }
    throw error;
  }
}

async function createBurstRecipient() {
  const alias = `canary-burst-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  await runStellar([
    "keys",
    "generate",
    alias,
    "--network",
    "testnet",
    "--secure-store",
    "--fund",
  ]);
  const result = await runStellar(["keys", "address", alias]);
  if (!accountAddressPattern.test(result.stdout)) {
    throw new DashboardError(502, "Stellar CLI returned an invalid burst-recipient address.");
  }
  return result.stdout;
}

function classifyBurstRejection(error) {
  if (
    /FleetBudgetExceeded|RecipientLimitExceeded|RecipientFleetLimitExceeded|BotPaused|FleetPaused|NewRecipientsBlocked|Contract,?\s*#(?:3|5|6|7|8|12)\b/i.test(
      error.message || "",
    )
  ) {
    return "rejected";
  }
  return "failure";
}

async function runBurst(deployment) {
  const initialState = await simulateRead(deployment, deployment.guard, "get_limits");
  const recipientCap = BigInt(initialState.recipient_cap);
  const botCap = BigInt(initialState.bot_cap);
  const amount = [recipientCap / 4n, botCap, recipientCap]
    .reduce((smallest, value) => (value < smallest ? value : smallest));
  const paymentAmount = amount > 0n ? amount : 1n;
  const recipient = await createBurstRecipient();
  const attempts = [];

  for (let index = 0; index < 10; index += 1) {
    const wallet = deployment.botWallets[index % deployment.botWallets.length];
    const attempt = {
      simulatedBot: `Simulated bot ${index + 1}`,
      wallet,
    };
    try {
      const result = await invokeContract(deployment.owner, wallet, "send_payment", [
        "--recipient",
        recipient,
        "--amount",
        paymentAmount.toString(),
      ]);
      const allowed = parseBooleanOutput(result.stdout);
      if (allowed === null) {
        throw new DashboardError(502, "Bot wallet did not return a boolean payment result.");
      }
      attempt.status = allowed ? "success" : "rejected";
      attempt.message = allowed
        ? `Payment of ${paymentAmount} base units succeeded.`
        : "Guard rejected the payment.";
      Object.assign(attempt, transactionFields(result.transactionHash));
    } catch (error) {
      attempt.status = classifyBurstRejection(error);
      attempt.message = error.message || "The payment attempt failed.";
      Object.assign(attempt, transactionFields(error.transactionHash));
    }
    attempts.push(attempt);
  }

  const failures = attempts.filter((attempt) => attempt.status === "failure").length;
  const rejected = attempts.filter((attempt) => attempt.status === "rejected").length;
  return {
    status: failures === 0 ? "success" : "failure",
    outcome: rejected > 0 ? "bounded" : "completed",
    message: `10 simulated bot requests used ${deployment.botWallets.length} on-chain wallet contracts and one fresh recipient. ${rejected} requests were rejected by the Guard; ${failures} attempts failed for another reason.`,
    attempts,
  };
}

let writeQueue = Promise.resolve();
function serializeWrite(operation) {
  const current = writeQueue.then(operation, operation);
  writeQueue = current.then(
    () => undefined,
    () => undefined,
  );
  return current;
}

function setMockPause(duration) {
  const expiresAt = Number(mockState.epoch.epoch) * mockState.limits.epoch_ledgers + duration;
  return { expires_at: expiresAt, cooldown_until: expiresAt + duration };
}

function runMockAction(action) {
  mockState.generatedAt = new Date().toISOString();
  if (action === "tricked-refund") {
    const bot = mockState.bots[0];
    bot.status = "paused";
    bot.pause = setMockPause(mockState.limits.warmup_ledgers);
    return {
      status: "success",
      outcome: "rejected",
      message: "SIMULATED: over-cap refund rejected; no Testnet transaction was sent.",
    };
  }
  if (action === "alarm-tighten") {
    mockState.fleetPause = setMockPause(12);
    return {
      status: "success",
      outcome: "fleet-paused",
      message: "SIMULATED: alarm tightening; no Testnet transaction was sent.",
    };
  }
  if (action === "alarm-upgrade") {
    return {
      status: "success",
      outcome: "rejected",
      message: "SIMULATED: alarm-key upgrade attempt rejected; no Testnet transaction was sent.",
    };
  }
  if (action === "burst") {
    mockState.epoch.used = mockState.limits.fleet_budget;
    const attempts = Array.from({ length: 10 }, (_, index) => ({
      simulatedBot: `Simulated bot ${index + 1}`,
      wallet: `sim-bot-${(index % 3) + 1}`,
      status: index < 4 ? "success" : "rejected",
      message: index < 4 ? "SIMULATED: payment allowed." : "SIMULATED: Guard bounded the request.",
      transactionHash: null,
      explorerUrl: null,
    }));
    return {
      status: "success",
      outcome: "bounded",
      message: "SIMULATED: 10 requests across three simulated wallet contracts; no Testnet transaction was sent.",
      attempts,
    };
  }
  throw new DashboardError(404, "Unknown demo action.");
}

function requireLocalOrigin(req) {
  const origin = req.headers.origin;
  if (!origin || !allowedOrigins.has(origin)) {
    throw new DashboardError(403, "POST requests are accepted only from this local dashboard.");
  }
}

function safeMessage(error) {
  return String(error && error.message ? error.message : "The dashboard request failed.")
    .replace(/\bS[A-Z2-7]{55}\b/g, "[redacted key]")
    .slice(0, 600);
}

function sendError(res, error) {
  const statusCode =
    error instanceof DashboardError && Number.isInteger(error.statusCode)
      ? error.statusCode
      : 500;
  const data = { status: "failure", error: safeMessage(error) };
  const txFields = transactionFields(error.transactionHash);
  if (txFields.transactionHash) Object.assign(data, txFields);
  sendJson(res, statusCode, data);
}

function serveStatic(requestUrl, res) {
  let relativePath;
  try {
    relativePath = decodeURIComponent(requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname);
  } catch {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }

  const filePath = path.resolve(publicDir, `.${relativePath}`);
  const publicRoot = path.resolve(publicDir);
  if (
    filePath !== publicRoot &&
    !filePath.toLowerCase().startsWith(`${publicRoot.toLowerCase()}${path.sep}`)
  ) {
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
    const contentTypes = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
    };
    res.writeHead(200, {
      "content-type": contentTypes[extension] || "application/octet-stream",
      "x-content-type-options": "nosniff",
    });
    res.end(content);
  });
}

async function handleRequest(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const mock = requestUrl.searchParams.get("mock") === "1";

  if (requestUrl.pathname === "/api/status" && req.method === "GET") {
    if (mock) {
      mockState.generatedAt = new Date().toISOString();
      sendJson(res, 200, mockState);
      return;
    }
    const deployment = loadDeployment();
    sendJson(res, 200, await readLiveStatus(deployment));
    return;
  }

  const actionMatch = requestUrl.pathname.match(/^\/api\/actions\/([a-z-]+)$/);
  if (actionMatch && req.method === "POST") {
    requireLocalOrigin(req);
    const action = actionMatch[1];
    if (!["tricked-refund", "alarm-tighten", "alarm-upgrade", "burst"].includes(action)) {
      throw new DashboardError(404, "Unknown dashboard action.");
    }
    if (mock) {
      sendJson(res, 200, runMockAction(action));
      return;
    }
    const result = await serializeWrite(async () => {
      const deployment = loadDeployment();
      if (action === "tricked-refund") return runTrickedRefund(deployment);
      if (action === "alarm-tighten") return runAlarmTighten(deployment);
      if (action === "alarm-upgrade") return runAlarmUpgradeAttempt(deployment);
      if (action === "burst") return runBurst(deployment);
      throw new DashboardError(404, "Unknown Testnet action.");
    });
    sendJson(res, result.status === "failure" ? 502 : 200, result);
    return;
  }

  if (requestUrl.pathname.startsWith("/api/")) {
    if (
      mock &&
      req.method === "POST" &&
      (requestUrl.pathname === "/api/demo/reject" || requestUrl.pathname === "/api/demo/burst")
    ) {
      requireLocalOrigin(req);
      if (requestUrl.pathname.endsWith("/reject")) {
        const result = runMockAction("tricked-refund");
        sendJson(res, 200, {
          result: result.outcome,
          reason: "over per-bot cap",
          amount: 400,
          simulated: true,
        });
      } else {
        runMockAction("burst");
        sendJson(res, 200, {
          result: "declined",
          reason: "fleet budget exhausted",
          amount: 200,
          simulated: true,
        });
      }
      return;
    }
    sendJson(res, 404, { status: "failure", error: "API route not found." });
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" });
    res.end("Method not allowed");
    return;
  }
  serveStatic(requestUrl, res);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => sendError(res, error));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`CanaryFuse dashboard: http://localhost:${port}`);
});

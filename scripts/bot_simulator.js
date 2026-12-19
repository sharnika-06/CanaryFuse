const scenario = process.argv[2] || "burst";

const payments = {
  reject: [{ bot: "bot-7", recipient: "shop", amount: 400 }],
  burst: Array.from({ length: 10 }, (_, i) => ({
    bot: `bot-${i + 1}`,
    recipient: "new-wallet",
    amount: 20,
  })),
};

console.log(JSON.stringify({ scenario, payments: payments[scenario] || payments.burst }, null, 2));


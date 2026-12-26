'use strict';

// Experimental, not connected to promotion.

const { rpc, StrKey, TransactionBuilder, inspectTransaction } = require('@stellar/stellar-sdk');
const { validateRequest } = require('./live');
const { requestHash } = require('./request-id');

// Confirms one included, top-level wallet invocation against a trusted RPC.
// This does not prove feed completeness or cover simulations/nested calls.
async function verifyIncludedRequest(server, networkPassphrase, transactionHash, request) {
  const amount = validateRequest(request);
  if (!StrKey.isValidContract(request.bot) || typeof transactionHash !== 'string' || !/^[0-9a-f]{64}$/.test(transactionHash)) {
    throw new Error('Expected a wallet contract and lowercase transaction hash');
  }
  const response = await server.getTransaction(transactionHash);
  if (!response || !['SUCCESS', 'FAILED'].includes(response.status) || !Number.isSafeInteger(response.ledger) || !response.envelopeXdr) {
    throw new Error('Transaction is not available in RPC history');
  }
  const tx = TransactionBuilder.fromXdr(response.envelopeXdr, networkPassphrase);
  if (Buffer.from(tx.hash()).toString('hex') !== transactionHash) throw new Error('Transaction hash or network mismatch');
  const inspected = inspectTransaction(tx);
  const body = inspected.inner || inspected;
  if (body.operations.length !== 1) throw new Error('Expected one direct wallet invocation');
  const invocation = body.operations[0].invocation;
  if (!invocation || invocation.type !== 'execute' || invocation.args.source !== request.bot ||
      invocation.args.function !== 'send_payment' || !Array.isArray(invocation.args.args) ||
      invocation.args.args.length !== 3 || invocation.args.args[0] !== request.recipient ||
      invocation.args.args[1] !== amount || !(invocation.args.args[2] instanceof Uint8Array) ||
      Buffer.from(invocation.args.args[2]).toString('hex') !== requestHash(request.id)) throw new Error('Transaction does not match the supplied wallet request');
  return { id: request.id, transaction_hash: transactionHash, ledger: response.ledger,
    status: response.status, scope: 'included-top-level-wallet-invocation', advisory: true };
}

async function main() {
  const [url, networkPassphrase, transactionHash, requestJson] = process.argv.slice(2);
  if (!url || !networkPassphrase || !transactionHash || !requestJson) throw new Error('Usage: node ledger-provenance.js <rpc-url> <network-passphrase> <tx-hash> <request-json>');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) throw new Error('RPC must use HTTPS, except on loopback');
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  if ((await server.getNetwork()).passphrase !== networkPassphrase) throw new Error('RPC network mismatch');
  console.log(JSON.stringify(await verifyIncludedRequest(server, networkPassphrase, transactionHash, JSON.parse(requestJson))));
}

if (require.main === module) main().catch(error => { console.error('Provenance check failed:', error.message); process.exitCode = 1; });
module.exports = { verifyIncludedRequest };

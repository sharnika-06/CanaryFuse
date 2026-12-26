import { Address, Contract, Networks, StrKey, TransactionBuilder, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';

export const dynamic = 'force-dynamic';
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const network = Networks.TESTNET;

export async function POST(request) {
  try {
    const body = await request.json();
    if (body.operation === 'submit') {
      if (typeof body.xdr !== 'string' || body.xdr.length > 40000) throw new Error('Invalid signed transaction');
      const transaction = TransactionBuilder.fromXdr(body.xdr, network);
      const sent = await server.sendTransaction(transaction);
      if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') throw new Error(`Submission rejected: ${sent.status}`);
      return Response.json({ hash: sent.hash, status: sent.status });
    }
    const { operation, account, contract, recipient, amount, requestHash, duration } = body;
    if (!StrKey.isValidEd25519PublicKey(account || '') || !StrKey.isValidContract(contract || '')) throw new Error('Invalid account or contract address');
    let args;
    let method;
    if (operation === 'pause') {
      const n = Number(duration);
      if (!Number.isInteger(n) || n < 1 || n > 360) throw new Error('Pause duration must be between 1 and 360 ledgers');
      method = 'tighten'; args = [xdr.ScVal.scvVec([nativeToScVal('Fleet', { type: 'symbol' })]), nativeToScVal(n, { type: 'u32' })];
    } else if (operation === 'register' || operation === 'pay') {
      if (!(StrKey.isValidEd25519PublicKey(recipient || '') || StrKey.isValidContract(recipient || '')) ||
          typeof amount !== 'string' || !/^[1-9][0-9]{0,38}$/.test(amount) || BigInt(amount) > (1n << 127n) - 1n || !/^[0-9a-f]{64}$/.test(requestHash || '') || /^0+$/.test(requestHash)) throw new Error('Invalid payment details');
      method = operation === 'register' ? 'register_request' : 'send_payment';
      args = [new Address(recipient).toScVal(), nativeToScVal(BigInt(amount), { type: 'i128' }), nativeToScVal(Buffer.from(requestHash, 'hex'), { type: 'bytes' })];
    } else throw new Error('Unsupported operation');
    if ((await server.getNetwork()).passphrase !== network) throw new Error('Unexpected network');
    const source = await server.getAccount(account);
    const tx = new TransactionBuilder(source, { fee: '100000', networkPassphrase: network }).addOperation(new Contract(contract).call(method, ...args)).setTimeout(180).build();
    const simulation = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(simulation)) {
      if (operation === 'pause' && /Error\(Contract,\s*#11\)/.test(simulation.error || '')) throw new Error('The alarm is cooling down after a previous action. Wait until the cooldown ends before pausing again.');
      throw new Error(`Simulation failed: ${simulation.error || 'unknown error'}`);
    }
    const prepared = rpc.assembleTransaction(tx, simulation).build();
    return Response.json({ xdr: prepared.toXDR(), fee: prepared.fee });
  } catch (error) {
    return Response.json({ error: error.message || 'Transaction failed' }, { status: 400 });
  }
}

export async function GET(request) {
  const hash = new URL(request.url).searchParams.get('hash');
  if (!/^[0-9a-f]{64}$/.test(hash || '')) return Response.json({ error: 'Invalid transaction hash' }, { status: 400 });
  try { const result = await server.getTransaction(hash); return Response.json({ status: result.status, ledger: result.ledger || null }); }
  catch { return Response.json({ error: 'Could not check transaction status' }, { status: 502 }); }
}

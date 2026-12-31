import { Contract, Networks, StrKey, TransactionBuilder, nativeToScVal, rpc } from '@stellar/stellar-sdk';

export const dynamic = 'force-dynamic';
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const hashPattern = /^[0-9a-fA-F]{64}$/;

function clean(value) {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    if (typeof value.isErr === 'function' && value.isErr()) throw new Error('Contract returned an error.');
    if (typeof value.isOk === 'function' && value.isOk()) return clean(value.unwrap());
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)]));
  }
  return value;
}

async function query(manager, method, args = {}) {
  const result = await server.queryContract(manager, method, args);
  return clean(result.result);
}

export async function GET(request) {
  try {
    const params = new URL(request.url).searchParams;
    const manager = params.get('manager');
    const candidate = params.get('candidate');
    if (!StrKey.isValidContract(manager || '')) throw new Error('Enter a valid upgrade manager contract address.');
    if (candidate && !hashPattern.test(candidate)) throw new Error('Enter a 64-character candidate hash.');
    if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network.');
    const [target, currentHash, rollbackAttestation, latest, proposal] = await Promise.all([
      query(manager, 'get_target'), query(manager, 'get_current_wasm_hash'),
      query(manager, 'get_rollback_attestation'), server.getLatestLedger(),
      candidate ? query(manager, 'get_proposal', { candidate: Buffer.from(candidate, 'hex') }) : null,
    ]);
    return Response.json({ manager, target, currentHash, rollbackAttestation, proposal, ledger: latest.sequence }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return Response.json({ error: error.message || 'Could not read the upgrade manager.' }, { status: 400 });
  }
}

export async function POST(request) {
  try {
    const { operation, account, manager, candidate, policy, timelock } = await request.json();
    if (!StrKey.isValidEd25519PublicKey(account || '') || !StrKey.isValidContract(manager || '')) throw new Error('Connect a valid testnet wallet and enter a manager address.');
    if (!['propose', 'execute', 'rollback'].includes(operation)) throw new Error('Unsupported upgrade operation.');
    if (operation !== 'rollback' && !hashPattern.test(candidate || '')) throw new Error('Enter a 64-character candidate hash.');
    if (operation === 'propose' && (!StrKey.isValidContract(policy || '') || !Number.isInteger(timelock) || timelock < 360 || timelock > 4294967295)) throw new Error('Enter a candidate policy and a timelock of at least 360 ledgers.');
    if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network.');
    const source = await server.getAccount(account);
    const args = operation === 'rollback' ? [] : [nativeToScVal(Buffer.from(candidate, 'hex'), { type: 'bytes' })];
    if (operation === 'propose') args.push(nativeToScVal(policy, { type: 'address' }), nativeToScVal(timelock, { type: 'u32' }));
    const tx = new TransactionBuilder(source, { fee: '100000', networkPassphrase: Networks.TESTNET })
      .addOperation(new Contract(manager).call(operation, ...args)).setTimeout(180).build();
    const simulation = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(simulation)) {
      const detail = simulation.error || 'unknown error';
      const hints = { '2': 'Shadow approval is missing.', '3': 'The antibody approval is missing or stale.', '4': 'The timelock has not elapsed.', '5': 'No matching proposal exists.', '8': 'Evidence is invalid.', '12': 'The policy executable hash does not match.', '13': 'A fresh rollback attestation is required.', '14': 'Wallet coverage is invalid.' };
      const code = /Error\(Contract,\s*#(\d+)\)/.exec(detail)?.[1];
      throw new Error(`Simulation failed: ${detail}${hints[code] ? ` ${hints[code]} Contract error codes can also come from called contracts.` : ''}`);
    }
    const prepared = rpc.assembleTransaction(tx, simulation).build();
    return Response.json({ xdr: prepared.toXDR(), fee: prepared.fee });
  } catch (error) {
    return Response.json({ error: error.message || 'Could not prepare the upgrade transaction.' }, { status: 400 });
  }
}

import { Networks, rpc, StrKey } from '@stellar/stellar-sdk';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const guard = new URL(request.url).searchParams.get('guard');
  if (!StrKey.isValidContract(guard || '')) return Response.json({ error: 'Enter a valid Stellar contract address.' }, { status: 400 });
  try {
    const server = new rpc.Server('https://soroban-testnet.stellar.org');
    if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network');
    const [limits, epoch] = await Promise.all([
      server.queryContract(guard, 'get_limits', {}),
      server.queryContract(guard, 'get_epoch_state', {}),
    ]);
    if (!limits.result || !epoch.result) throw new Error('Invalid contract response');
    // queryContract only simulates: an archived entry can give a writable footprint
    // when the RPC includes restoration, even though no transaction was sent.
    const simulatedWrites = !limits.isReadCall || !epoch.isReadCall;
    const data = JSON.parse(JSON.stringify({ guard, network: 'Stellar testnet', limits: limits.result, epoch: epoch.result, simulatedWrites },
      (_, value) => typeof value === 'bigint' ? value.toString() : value));
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Guard read failed:', error.message);
    return Response.json({ error: 'Could not read this guard on Stellar testnet. Check the address and try again.' }, { status: 502 });
  }
}

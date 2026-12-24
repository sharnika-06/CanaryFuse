'use client';

import { useEffect, useState } from 'react';

const display = value => value == null ? '—' : String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export default function Dashboard() {
  const [address, setAddress] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [wallet, setWallet] = useState('');
  const [walletError, setWalletError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [walletContract, setWalletContract] = useState('');
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [duration, setDuration] = useState('10');
  const [pendingPayment, setPendingPayment] = useState(null);
  const [txMessage, setTxMessage] = useState('');
  const [txBusy, setTxBusy] = useState(false);
  useEffect(() => {
    try { const saved = sessionStorage.getItem('canaryfuse-pending-payment'); if (saved) setPendingPayment(JSON.parse(saved)); } catch { /* storage may be unavailable */ }
  }, []);
  async function transact(operation) {
    if (!wallet || txBusy) return;
    setTxBusy(true); setTxMessage('');
    let payment = pendingPayment;
    try {
      const sdk = await import('@stellar/stellar-sdk');
      const module = await import('@stellar/varial-sdk');
      const api = module.default || module;
      const active = await api.getAddress();
      const selectedNetwork = await api.getNetwork();
      if (active.error || active.address !== wallet || selectedNetwork.error || selectedNetwork.networkPassphrase !== sdk.Networks.TESTNET) throw new Error('Wallet account or network changed. Reconnect on testnet.');
      if (operation === 'register') {
        const id = crypto.randomUUID();
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('canaryfuse-request/v1\0' + id));
        payment = { id, account: wallet, requestHash: Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join(''), walletContract: walletContract.trim(), recipient: recipient.trim(), amount };
        setPendingPayment(payment);
        sessionStorage.setItem('canaryfuse-pending-payment', JSON.stringify(payment));
      }
      if (operation === 'pay' && !payment?.registered) throw new Error('A confirmed request registration is required first.');
      if (operation === 'pay' && payment.account !== wallet) throw new Error('Reconnect the account that registered this request.');
      const body = operation === 'pause' ? { operation, account: wallet, contract: address.trim(), duration } :
        { operation, account: wallet, contract: payment.walletContract, recipient: payment.recipient, amount: payment.amount, requestHash: payment.requestHash };
      const preparedResponse = await fetch('/api/transaction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const prepared = await preparedResponse.json();
      if (!preparedResponse.ok) throw new Error(prepared.error);
      setTxMessage(`Review and sign in your wallet. Estimated fee: ${prepared.fee} stroops.`);
      const signed = await api.signTransaction(prepared.xdr, { networkPassphrase: sdk.Networks.TESTNET, address: wallet });
      if (signed.error || !signed.signedTxXdr || signed.signerAddress !== wallet) throw new Error(signed.error?.message || 'Signing was not completed by the connected account.');
      const original = sdk.TransactionBuilder.fromXdr(prepared.xdr, sdk.Networks.TESTNET);
      const signedTx = sdk.TransactionBuilder.fromXdr(signed.signedTxXdr, sdk.Networks.TESTNET);
      if (Array.from(original.hash()).join(',') !== Array.from(signedTx.hash()).join(',')) throw new Error('Signed transaction differs from the reviewed transaction.');
      const expectedHash = Array.from(signedTx.hash(), b => b.toString(16).padStart(2, '0')).join('');
      if (operation === 'register' || operation === 'pay') {
        payment = { ...payment, [operation === 'register' ? 'registerHash' : 'paymentHash']: expectedHash };
        setPendingPayment(payment);
        try { sessionStorage.setItem('canaryfuse-pending-payment', JSON.stringify(payment)); } catch { /* state remains in this tab */ }
      }
      setTxMessage(`Submitting ${expectedHash}. Check its status before retrying if the connection fails.`);
      const response = await fetch('/api/transaction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'submit', xdr: signed.signedTxXdr }) });
      const sent = await response.json();
      if (!response.ok) throw new Error(sent.error);
      if (sent.hash !== expectedHash) throw new Error(`RPC returned a different transaction hash. Check ${expectedHash} before retrying.`);
      if (operation === 'register') {
        payment = { ...payment, registerHash: sent.hash };
        setPendingPayment(payment);
        try { sessionStorage.setItem('canaryfuse-pending-payment', JSON.stringify(payment)); } catch { /* keep the transaction hash visible */ }
      }
      if (operation === 'pay') {
        payment = { ...payment, paymentHash: sent.hash };
        setPendingPayment(payment);
        try { sessionStorage.setItem('canaryfuse-pending-payment', JSON.stringify(payment)); } catch { /* keep the transaction hash visible */ }
      }
      setTxMessage(`Submitted ${sent.hash}. Checking confirmation…`);
      for (let i = 0; i < 30; i++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const check = await fetch('/api/transaction?hash=' + encodeURIComponent(sent.hash), { cache: 'no-store' });
        const result = await check.json();
        if (!check.ok) throw new Error(`Submitted ${sent.hash}; status could not be checked. Verify it before retrying.`);
        if (result.status === 'SUCCESS') {
          setTxMessage(operation === 'register' ? `Request registered in ledger ${result.ledger}. Wait for the next ledger before sending. Request ID: ${payment.id}` : `Confirmed in ledger ${result.ledger}. Transaction: ${sent.hash}`);
          if (operation === 'register') { const confirmed = { ...payment, registered: true }; setPendingPayment(confirmed); try { sessionStorage.setItem('canaryfuse-pending-payment', JSON.stringify(confirmed)); } catch { /* state remains in this tab */ } }
          if (operation === 'pay') { setPendingPayment(null); try { sessionStorage.removeItem('canaryfuse-pending-payment'); } catch { /* state remains cleared */ } }
          return;
        }
        if (result.status === 'FAILED') throw new Error(`Transaction failed: ${sent.hash}`);
      }
      throw new Error(`Confirmation pending: ${sent.hash}. Check its status before retrying.`);
    } catch (e) { setTxMessage(e.message || 'Transaction failed.'); }
    finally { setTxBusy(false); }
  }
  async function checkRegistration() {
    if (!pendingPayment?.registerHash || txBusy) return;
    setTxBusy(true); setTxMessage('');
    try {
      const response = await fetch('/api/transaction?hash=' + encodeURIComponent(pendingPayment.registerHash), { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.status === 'SUCCESS') {
        const confirmed = { ...pendingPayment, registered: true }; setPendingPayment(confirmed);
        try { sessionStorage.setItem('canaryfuse-pending-payment', JSON.stringify(confirmed)); } catch { /* state remains in this tab */ }
        setTxMessage(`Request registered in ledger ${result.ledger}. Wait for the next ledger before sending.`);
      } else setTxMessage(`Registration ${pendingPayment.registerHash}: ${result.status}. ${result.status === 'FAILED' ? 'You may register a new request.' : 'Check again before retrying.'}`);
      if (result.status === 'FAILED') { setPendingPayment(null); try { sessionStorage.removeItem('canaryfuse-pending-payment'); } catch {} }
    } catch (e) { setTxMessage(e.message || 'Unable to check registration.'); }
    finally { setTxBusy(false); }
  }
  async function checkPayment() {
    if (!pendingPayment?.paymentHash || txBusy) return;
    setTxBusy(true); setTxMessage('');
    try {
      const response = await fetch('/api/transaction?hash=' + encodeURIComponent(pendingPayment.paymentHash), { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setTxMessage(`Payment ${pendingPayment.paymentHash}: ${result.status}${result.ledger ? ` in ledger ${result.ledger}` : ''}.`);
      if (result.status === 'SUCCESS') { setPendingPayment(null); try { sessionStorage.removeItem('canaryfuse-pending-payment'); } catch {} }
      if (result.status === 'FAILED') { const retry = { ...pendingPayment, paymentHash: null }; setPendingPayment(retry); try { sessionStorage.setItem('canaryfuse-pending-payment', JSON.stringify(retry)); } catch {} }
    } catch (e) { setTxMessage(e.message || 'Unable to check payment.'); }
    finally { setTxBusy(false); }
  }
  async function connectWallet() {
    setConnecting(true); setWalletError(''); setWallet('');
    try {
      const module = await import('@stellar/varial-sdk');
      const { isConnected, requestAccess, getNetwork } = module.default || module;
      const installed = await isConnected();
      if (installed.error || !installed.isConnected) throw new Error('Install and unlock the Varial (formerly Freighter) browser extension to connect.');
      const access = await requestAccess();
      if (access.error || !access.address) throw new Error(access.error?.message || 'Wallet access was not granted.');
      const network = await getNetwork();
      if (network.error || network.networkPassphrase !== 'Test SDF Network ; September 2015') throw new Error('Switch your wallet to Stellar testnet and connect again.');
      setWallet(access.address);
    } catch (e) { setWalletError(e.message || 'Wallet connection failed.'); }
    finally { setConnecting(false); }
  }
  async function disconnectWallet() {
    setConnecting(true); setWalletError('');
    try {
      const module = await import('@stellar/varial-sdk');
      const { disconnect } = module.default || module;
      const result = await disconnect();
      if (result.error) throw new Error(result.error.message || 'Unable to disconnect.');
      setWallet('');
    } catch (e) { setWalletError(e.message || 'Unable to disconnect.'); }
    finally { setConnecting(false); }
  }
  async function load(event) {
    event.preventDefault();
    setLoading(true); setError(''); setData(null);
    try {
      const response = await fetch('/api/guard?guard=' + encodeURIComponent(address.trim()), { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to read the guard.');
      setData(result);
    } catch (e) { setError(e.message || 'Unable to connect.'); }
    finally { setLoading(false); }
  }
  const stats = data && [
    ['Fleet budget', data.limits.fleet_budget, 'per epoch'],
    ['Fleet used', data.epoch.used, 'current epoch'],
    ['Agent cap', data.limits.bot_cap, 'per epoch'],
    ['New-recipient cap', data.limits.recipient_cap, 'warm-up period'],
    ['New-recipient fleet cap', data.limits.recipient_fleet_budget, 'per epoch'],
    ['Epoch length', data.limits.epoch_ledgers, 'ledgers'],
  ];
  return <main className="dash">
    <header className="project-header"><a href="/" className="brand"><span>✳</span> canaryFuse</a><nav><a href="/project">About the project</a><a className="project-header-link" href="https://github.com/sharnika-06/CanaryFuse">GitHub ↗</a></nav></header>
    <section className="dash-body"><div className="dash-top"><div><span className="dash-kicker">FLEET OVERVIEW / TESTNET</span><h1>Keep a little<br /><em>closer watch.</em></h1><p>Read the current limits and usage from a deployed CanaryFuse guard.</p></div><span className="dash-status"><i /> STELLAR TESTNET</span></div>
      <section className="dash-connect" aria-label="Wallet connection"><label>TESTNET WALLET</label><div><p>{wallet ? `Connected: ${wallet.slice(0, 2)}…${wallet.slice(-2)}` : 'Connect Varial (formerly Freighter) to prepare for testnet controls.'}</p><button type="button" disabled={connecting} onClick={wallet ? disconnectWallet : connectWallet}>{connecting ? 'Connecting…' : wallet ? 'Disconnect' : 'Connect wallet ↗'}</button></div>{walletError && <p className="dash-error" role="alert">{walletError}</p>}</section>
      <form onSubmit={load} className="dash-connect"><label htmlFor="guard">GUARD CONTRACT ADDRESS</label><div><input id="guard" value={address} onChange={e => setAddress(e.target.value)} placeholder="C…" spellCheck="false" autoComplete="off" required /><button type="submit" disabled={loading}>{loading ? 'Reading…' : data ? 'Refresh ↗' : 'Read guard ↗'}</button></div><p>Use the address of an initialized CanaryFuse guard deployed on testnet.</p></form>
      {error && <p className="dash-error" role="alert">{error}</p>}
      <section className="dash-controls" aria-labelledby="actions-title"><div className="dash-section-heading"><div><span>TESTNET ACTIONS</span><h2 id="actions-title">Act with care.</h2></div></div><p className="dash-note">Prototype only. Confirm contract addresses and transaction details in your wallet. The connected account must hold the appropriate contract role.</p><div className="dash-action-grid">
        <form className="dash-connect" onSubmit={e => { e.preventDefault(); transact('pause'); }}><label htmlFor="duration">PAUSE THE FLEET</label><p>Temporarily pause the guard above using its alarm key.</p><div><input id="duration" type="number" min="1" max="360" value={duration} onChange={e => setDuration(e.target.value)} required /><button disabled={!wallet || txBusy} type="submit">Pause fleet ↗</button></div><p>Duration in ledgers, from 1 to 360.</p></form>
        <form className="dash-connect" onSubmit={e => { e.preventDefault(); transact('register'); }}><label htmlFor="wallet-contract">REGISTER A PAYMENT</label><p>A payment requires two separately signed transactions: register, then send after a later ledger.</p><input id="wallet-contract" value={walletContract} onChange={e => setWalletContract(e.target.value)} placeholder="Wallet contract C…" required /><input aria-label="Recipient address" value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="Recipient G… or C…" required /><input aria-label="Amount in token units" value={amount} onChange={e => setAmount(e.target.value)} inputMode="numeric" placeholder="Amount in token units" required /><button disabled={!wallet || txBusy || Boolean(pendingPayment?.registerHash)} type="submit">Register request ↗</button></form>
      </div>{pendingPayment && <div className="dash-pending"><span>PAYMENT REQUEST</span><p>{pendingPayment.registered ? 'Registration confirmed.' : 'Registration is not confirmed. Verify its status before retrying.'} Request ID: {pendingPayment.id}</p><p>Wallet: {pendingPayment.walletContract}<br />Recipient: {pendingPayment.recipient}<br />Amount: {pendingPayment.amount} token units{pendingPayment.registerHash && <><br />Registration transaction: {pendingPayment.registerHash}</>}{pendingPayment.paymentHash && <><br />Payment transaction: {pendingPayment.paymentHash}</>}</p>{!pendingPayment.registered && pendingPayment.registerHash && <button type="button" disabled={txBusy} onClick={checkRegistration}>Check registration status ↗</button>} {pendingPayment.paymentHash && <button type="button" disabled={txBusy} onClick={checkPayment}>Check payment status ↗</button>} <button type="button" disabled={!wallet || txBusy || !pendingPayment.registered || Boolean(pendingPayment.paymentHash)} onClick={() => transact('pay')}>Send registered payment ↗</button></div>}{txMessage && <p className="dash-note" role="status">{txMessage}</p>}</section>
      {data ? <><div className="dash-section-heading"><div><span>ON-CHAIN READ</span><h2>A view of the fleet.</h2></div><span>EPOCH {display(data.epoch.epoch)}</span></div><div className="dash-grid">{stats.map(([label, value, unit], i) => <article key={label}><span>{String(i + 1).padStart(2, '0')} / {label.toUpperCase()}</span><strong>{display(value)}</strong><p>{unit}</p></article>)}</div><p className="dash-note">Amounts are shown in the guard’s configured token units, not dollars. Limits and usage are read separately and may reflect different ledgers. These values are advisory.</p></> : <div className="dash-empty"><span>01 / A PLACE TO BEGIN</span><h2>Bring your guard<br /><em>into view.</em></h2><p>Enter a contract address above to see its live testnet data. No wallet connection is required for this read.</p></div>}
      <section className="dash-pending" aria-labelledby="upgrade-title"><span>UPGRADE CONTROLS</span><h3 id="upgrade-title">Promotion and rollback</h3><p>Unavailable: the upgrade manager currently rejects both operations until its evidence and atomic switching safeguards are complete.</p><button disabled type="button">Promote</button> <button disabled type="button">Rollback</button></section>
      <div className="dash-prototype"><span>PROTOTYPE NOTICE</span><p>CanaryFuse is in development and is not ready to protect real funds. Upgrade, rollback and complete evidence verification remain unfinished.</p><a href="/project">Explore the project ↗</a></div>
    </section><footer className="project-footer"><a href="/" className="brand"><span>✳</span> canaryFuse</a><p>Prototype · Stellar / Soroban</p><a href="/">Back to story ↑</a></footer>
  </main>;
}

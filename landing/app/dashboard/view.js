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
  const [setup, setSetup] = useState(null);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupMessage, setSetupMessage] = useState('');
  const [upgradeManager, setUpgradeManager] = useState('');
  const [candidateHash, setCandidateHash] = useState('');
  const [candidatePolicy, setCandidatePolicy] = useState('');
  const [upgradeTimelock, setUpgradeTimelock] = useState('360');
  const [upgradeState, setUpgradeState] = useState(null);
  const [upgradeBusy, setUpgradeBusy] = useState(false);
  const [upgradeMessage, setUpgradeMessage] = useState('');
  const [pendingUpgrade, setPendingUpgrade] = useState(null);
  const [upgradeDemo, setUpgradeDemo] = useState(null);
  const [upgradeDemoRecipient, setUpgradeDemoRecipient] = useState('');
  const [upgradeDemoBusy, setUpgradeDemoBusy] = useState(false);
  const [upgradeDemoMessage, setUpgradeDemoMessage] = useState('');
  const showUpgradeDemo = process.env.NODE_ENV === 'development' || process.env.NEXT_PUBLIC_ENABLE_EXPERIMENTAL_UPGRADE_DEMO === 'true';
  useEffect(() => {
    try { const saved = sessionStorage.getItem('canaryfuse-pending-payment'); if (saved) { const value = JSON.parse(saved); if (value.registerHash) setPendingPayment(value); else sessionStorage.removeItem('canaryfuse-pending-payment'); } } catch { /* storage may be unavailable */ }
    try { const saved = sessionStorage.getItem('canaryfuse-demo-setup'); if (saved) setSetup(JSON.parse(saved)); } catch { /* storage may be unavailable */ }
    try { const saved = sessionStorage.getItem('canaryfuse-pending-upgrade'); if (saved) setPendingUpgrade(JSON.parse(saved)); } catch { /* optional */ }
    try { const saved = sessionStorage.getItem('canaryfuse-upgrade-demo'); if (saved) setUpgradeDemo(JSON.parse(saved)); } catch { /* optional */ }
  }, []);
  useEffect(() => {
    if (!showUpgradeDemo || !upgradeDemo?.job || upgradeDemo.stage !== 'proposed' || upgradeDemo.pending) return;
    const job = upgradeDemo.job;
    const timer = setInterval(async () => {
      try {
        const response = await fetch('/api/upgrade-demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'status', job }) });
        if (!response.ok) return;
        const result = await response.json();
        setUpgradeDemo(previous => {
          if (!previous || previous.job !== job || previous.stage !== 'proposed' || previous.pending) return previous;
          const current = { ...previous, ...result, pending: null };
          try { sessionStorage.setItem('canaryfuse-upgrade-demo', JSON.stringify(current)); } catch { /* optional */ }
          return current;
        });
      } catch { /* manual refresh remains available */ }
    }, 30000);
    return () => clearInterval(timer);
  }, [upgradeDemo?.job, upgradeDemo?.stage, upgradeDemo?.pending]);
  function saveUpgradeDemo(value) {
    setUpgradeDemo(value);
    try { sessionStorage.setItem('canaryfuse-upgrade-demo', JSON.stringify(value)); } catch { /* state remains in this tab */ }
  }
  async function upgradeDemoCall(body) {
    const response = await fetch('/api/upgrade-demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Upgrade demo failed.');
    return result;
  }
  async function refreshUpgradeDemo(value) {
    const result = await upgradeDemoCall({ operation: 'status', job: value.job });
    const current = { ...value, ...result, pending: null, preparedDeployment: undefined };
    saveUpgradeDemo(current);
    setUpgradeManager(result.manager); setCandidateHash(result.candidateHash); setCandidatePolicy(result.candidate);
    if (value.stage === 'deployment' && !pendingPayment?.registerHash) {
      setAddress(result.guard); setData(null); setWalletContract(result.wallet); setRecipient(result.recipient);
    }
    return current;
  }
  async function confirmUpgradeDemo(value) {
    const response = await fetch('/api/transaction?hash=' + encodeURIComponent(value.pending.hash), { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error('Unable to check the transaction. Check its status before retrying.');
    if (result.status === 'NOT_FOUND') { setUpgradeDemoMessage(`Transaction ${value.pending.hash} is not confirmed yet. Check its status before retrying.`); return false; }
    if (result.status !== 'SUCCESS') {
      if (value.pending.operation === 'confirm-step') await upgradeDemoCall({ operation: 'confirm-step', job: value.job, hash: value.pending.hash }).catch(() => {});
      saveUpgradeDemo(value.pending.operation === 'confirm' ? null : { ...value, pending: null });
      throw new Error(`Transaction ${value.pending.hash} failed.`);
    }
    await upgradeDemoCall({ operation: value.pending.operation, job: value.job, hash: value.pending.hash });
    const current = await refreshUpgradeDemo({ ...value, pending: null });
    setUpgradeDemoMessage(`Confirmed in ledger ${result.ledger}. Current step: ${current.stage}.`);
    return true;
  }
  async function signUpgradeDemo(prepared, value, operation) {
    const sdk = await import('@stellar/stellar-sdk');
    const module = await import('@stellar/varial-sdk');
    const api = module.default || module;
    const active = await api.getAddress(), network = await api.getNetwork();
    if (active.error || active.address !== wallet || network.error || network.networkPassphrase !== sdk.Networks.TESTNET) throw new Error('Reconnect the setup owner on Stellar testnet.');
    setUpgradeDemoMessage(`Review the testnet transaction in Varial. Estimated fee: ${prepared.fee} stroops.`);
    const signed = await api.signTransaction(prepared.xdr, { networkPassphrase: sdk.Networks.TESTNET, address: wallet });
    if (signed.error || !signed.signedTxXdr || signed.signerAddress !== wallet) throw new Error(signed.error?.message || 'Wallet signing was not completed.');
    const original = sdk.TransactionBuilder.fromXdr(prepared.xdr, sdk.Networks.TESTNET);
    const signedTx = sdk.TransactionBuilder.fromXdr(signed.signedTxXdr, sdk.Networks.TESTNET);
    if (Array.from(original.hash()).join(',') !== Array.from(signedTx.hash()).join(',')) throw new Error('Signed transaction differs from the reviewed transaction.');
    const hash = Array.from(signedTx.hash(), b => b.toString(16).padStart(2, '0')).join('');
    if (prepared.hash && prepared.hash !== hash) throw new Error('Prepared transaction hash does not match.');
    const current = { ...value, account: wallet, pending: { operation, hash } };
    saveUpgradeDemo(current);
    const response = await fetch('/api/transaction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'submit', xdr: signed.signedTxXdr }) });
    const result = await response.json();
    if (!response.ok || result.hash !== hash) throw new Error(`${result.error || 'Unexpected submission response.'} Check ${hash} before retrying.`);
    for (let i = 0; i < 30; i++) { await new Promise(resolve => setTimeout(resolve, 2000)); if (await confirmUpgradeDemo(current)) return; }
  }
  async function advanceUpgradeDemo() {
    if (!wallet || upgradeDemoBusy || upgradeBusy || txBusy || setupBusy || pendingUpgrade) return;
    setUpgradeDemoBusy(true); setUpgradeDemoMessage('');
    try {
      if (upgradeDemo?.account && upgradeDemo.account !== wallet) throw new Error('Reconnect the wallet that created this upgrade demo.');
      if (upgradeDemo?.pending) { await confirmUpgradeDemo(upgradeDemo); return; }
      if (!upgradeDemo?.job) {
        setUpgradeDemoMessage('Preparing disposable testnet contracts. This takes several minutes.');
        const prepared = await upgradeDemoCall({ operation: 'prepare', account: wallet, recipient: upgradeDemoRecipient.trim() });
        const current = { job: prepared.job, account: wallet, stage: 'deployment', preparedDeployment: { xdr: prepared.xdr, fee: prepared.fee } };
        saveUpgradeDemo(current);
        await signUpgradeDemo(prepared, current, 'confirm');
      } else if (upgradeDemo.stage === 'deployment' && upgradeDemo.preparedDeployment) {
        await signUpgradeDemo(upgradeDemo.preparedDeployment, upgradeDemo, 'confirm');
      } else if (['registered', 'rollback_suite'].includes(upgradeDemo.stage)) {
        setUpgradeDemoMessage('Running on-chain verifier checks. This may take a minute.');
        try {
          const state = await upgradeDemoCall({ operation: 'verify', job: upgradeDemo.job });
          saveUpgradeDemo({ ...upgradeDemo, ...state });
        } catch (error) {
          // The verifier may have committed before a response was lost.
          try { await refreshUpgradeDemo(upgradeDemo); } catch { /* show the original error */ }
          throw error;
        }
        setUpgradeDemoMessage('Verifier checks completed. Continue to the next step.');
      } else {
        const prepared = await upgradeDemoCall({ operation: 'prepare-step', job: upgradeDemo.job });
        await signUpgradeDemo(prepared, upgradeDemo, 'confirm-step');
      }
    } catch (e) { setUpgradeDemoMessage(e.message || 'Upgrade demo failed.'); }
    finally { setUpgradeDemoBusy(false); }
  }
  async function readUpgrade() {
    const params = new URLSearchParams({ manager: upgradeManager.trim() });
    if (candidateHash.trim()) params.set('candidate', candidateHash.trim());
    const response = await fetch('/api/upgrade?' + params, { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not read upgrade manager.');
    setUpgradeState(result);
    return result;
  }
  async function refreshUpgrade() {
    setUpgradeBusy(true); setUpgradeMessage('');
    try { await readUpgrade(); } catch (e) { setUpgradeState(null); setUpgradeMessage(e.message || 'Could not read upgrade manager.'); }
    finally { setUpgradeBusy(false); }
  }
  async function checkUpgrade(value) {
    const response = await fetch('/api/transaction?hash=' + encodeURIComponent(value.hash), { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(`Could not check ${value.hash}. Verify its status before retrying.`);
    if (result.status === 'SUCCESS' || result.status === 'FAILED') {
      setPendingUpgrade(null);
      try { sessionStorage.removeItem('canaryfuse-pending-upgrade'); } catch { /* optional */ }
      const label = value.operation === 'propose' ? 'Proposal' : value.operation === 'execute' ? 'Promotion' : 'Rollback';
      setUpgradeMessage(`${label} ${result.status === 'SUCCESS' ? `confirmed in ledger ${result.ledger}` : 'failed'}. Transaction: ${value.hash}`);
      if (result.status === 'SUCCESS' && value.manager === upgradeManager.trim()) {
        try { await readUpgrade(); } catch { setUpgradeState(null); }
      }
      return true;
    }
    setUpgradeMessage(`Transaction ${value.hash} is ${result.status}. Check its status before retrying.`);
    return false;
  }
  async function checkPendingUpgrade() {
    if (!pendingUpgrade || upgradeBusy) return;
    setUpgradeBusy(true);
    try { await checkUpgrade(pendingUpgrade); } catch (e) { setUpgradeMessage(e.message || 'Unable to check transaction.'); }
    finally { setUpgradeBusy(false); }
  }
  async function runUpgrade(operation) {
    if (!wallet || upgradeBusy || upgradeDemoBusy || txBusy || setupBusy || pendingUpgrade || (showUpgradeDemo && upgradeDemo?.job && !['rolled_back', 'verification_failed'].includes(upgradeDemo.stage))) return;
    setUpgradeBusy(true); setUpgradeMessage('');
    try {
      const sdk = await import('@stellar/stellar-sdk');
      const module = await import('@stellar/varial-sdk');
      const api = module.default || module;
      const active = await api.getAddress();
      const selectedNetwork = await api.getNetwork();
      if (active.error || active.address !== wallet || selectedNetwork.error || selectedNetwork.networkPassphrase !== sdk.Networks.TESTNET) throw new Error('Wallet account or network changed. Reconnect on testnet.');
      const manager = upgradeManager.trim();
      const candidate = candidateHash.trim();
      const response = await fetch('/api/upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, account: wallet, manager, candidate, policy: candidatePolicy.trim(), timelock: Number(upgradeTimelock) }) });
      const prepared = await response.json();
      if (!response.ok) throw new Error(prepared.error || 'Could not prepare upgrade transaction.');
      const label = operation === 'propose' ? 'proposal' : operation === 'execute' ? 'promotion' : 'rollback';
      setUpgradeMessage(`Review the ${label} in Varial. Estimated fee: ${prepared.fee} stroops.`);
      const signed = await api.signTransaction(prepared.xdr, { networkPassphrase: sdk.Networks.TESTNET, address: wallet });
      if (signed.error || !signed.signedTxXdr || signed.signerAddress !== wallet) throw new Error(signed.error?.message || 'Signing was not completed by the connected account.');
      const original = sdk.TransactionBuilder.fromXdr(prepared.xdr, sdk.Networks.TESTNET);
      const signedTx = sdk.TransactionBuilder.fromXdr(signed.signedTxXdr, sdk.Networks.TESTNET);
      if (Array.from(original.hash()).join(',') !== Array.from(signedTx.hash()).join(',')) throw new Error('Signed transaction differs from the reviewed transaction.');
      const hash = Array.from(signedTx.hash(), b => b.toString(16).padStart(2, '0')).join('');
      const value = { hash, manager, operation };
      setPendingUpgrade(value);
      try { sessionStorage.setItem('canaryfuse-pending-upgrade', JSON.stringify(value)); } catch { /* state remains in this tab */ }
      setUpgradeMessage(`Submitting ${hash}. Check its status before retrying.`);
      const sentResponse = await fetch('/api/transaction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'submit', xdr: signed.signedTxXdr }) });
      const sent = await sentResponse.json();
      if (!sentResponse.ok || sent.hash !== hash) throw new Error(`${sent.error || 'Unexpected submission response.'} Check ${hash} before retrying.`);
      for (let i = 0; i < 30; i++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        if (await checkUpgrade(value)) return;
      }
    } catch (e) { setUpgradeMessage(e.message || 'Upgrade transaction failed.'); }
    finally { setUpgradeBusy(false); }
  }
  function saveSetup(value) {
    setSetup(value);
    try { sessionStorage.setItem('canaryfuse-demo-setup', JSON.stringify(value)); } catch { /* state remains available in this tab */ }
  }
  async function completeSetup(value) {
    const response = await fetch('/api/demo-setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'fund', job: value.job, hash: value.hash }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not finish the testnet setup.');
    const complete = { ...value, complete: true };
    saveSetup(complete);
    setAddress(value.guard); setData(null); setWalletContract(value.wallet);
    if (value.recipient) setRecipient(value.recipient);
    if (!pendingPayment?.registerHash) {
      setPendingPayment(null);
      try { sessionStorage.removeItem('canaryfuse-pending-payment'); } catch { /* optional */ }
    }
    setSetupMessage('Testnet setup complete. Read the guard, then register your payment below.');
  }
  async function checkSetup(value) {
    if (!value?.hash) throw new Error('No submitted setup transaction to check.');
    const response = await fetch('/api/transaction?hash=' + encodeURIComponent(value.hash), { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not check setup confirmation.');
    if (result.status === 'FAILED') {
      setSetup(null);
      try { sessionStorage.removeItem('canaryfuse-demo-setup'); } catch { /* optional */ }
      throw new Error(`Setup transaction failed: ${value.hash}. You can start a new demo.`);
    }
    if (result.status !== 'SUCCESS') { setSetupMessage(`Setup transaction ${value.hash} is pending. Check its status before retrying.`); return false; }
    await completeSetup(value);
    return true;
  }
  async function startSetup() {
    if (!wallet || setupBusy || txBusy || upgradeBusy || upgradeDemoBusy) return;
    setSetupBusy(true); setSetupMessage('');
    try {
      if (setup?.hash && !setup.complete) { await checkSetup(setup); return; }
      const sdk = await import('@stellar/stellar-sdk');
      const module = await import('@stellar/varial-sdk');
      const api = module.default || module;
      const active = await api.getAddress();
      const selectedNetwork = await api.getNetwork();
      if (active.error || active.address !== wallet || selectedNetwork.error || selectedNetwork.networkPassphrase !== sdk.Networks.TESTNET) throw new Error('Wallet account or network changed. Reconnect on testnet.');
      setSetupMessage('Preparing a disposable testnet setup. This may take several minutes.');
      const response = await fetch('/api/demo-setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'prepare', account: wallet }) });
      const prepared = await response.json();
      if (!response.ok) throw new Error(prepared.error || 'Could not prepare the testnet setup.');
      setSetupMessage(`Review the testnet setup transaction in Varial. Estimated fee: ${prepared.fee} stroops.`);
      const signed = await api.signTransaction(prepared.xdr, { networkPassphrase: sdk.Networks.TESTNET, address: wallet });
      if (signed.error || !signed.signedTxXdr || signed.signerAddress !== wallet) throw new Error(signed.error?.message || 'Signing was not completed by the connected account.');
      const original = sdk.TransactionBuilder.fromXdr(prepared.xdr, sdk.Networks.TESTNET);
      const signedTx = sdk.TransactionBuilder.fromXdr(signed.signedTxXdr, sdk.Networks.TESTNET);
      if (Array.from(original.hash()).join(',') !== Array.from(signedTx.hash()).join(',')) throw new Error('Signed transaction differs from the reviewed transaction.');
      const hash = Array.from(signedTx.hash(), b => b.toString(16).padStart(2, '0')).join('');
      const current = { account: wallet, job: prepared.job, guard: prepared.guard, wallet: prepared.wallet, token: prepared.token, hash };
      saveSetup(current);
      setSetupMessage(`Submitting setup transaction ${hash}. Check its status before retrying.`);
      const submitted = await fetch('/api/transaction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'submit', xdr: signed.signedTxXdr }) });
      const sent = await submitted.json();
      if (!submitted.ok) throw new Error(sent.error || 'Setup submission failed. Check its status before retrying.');
      if (sent.hash !== hash) throw new Error(`RPC returned a different transaction hash. Check ${hash} before retrying.`);
      for (let i = 0; i < 30; i++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        if (await checkSetup(current)) return;
      }
    } catch (e) { setSetupMessage(e.message || 'Testnet setup failed.'); }
    finally { setSetupBusy(false); }
  }
  async function transact(operation) {
    if (!wallet || txBusy || upgradeBusy || upgradeDemoBusy || setupBusy) return;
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
  const demoActive = showUpgradeDemo && Boolean(upgradeDemo?.job) && !['rolled_back', 'verification_failed'].includes(upgradeDemo.stage);
  const demoWaiting = upgradeDemo?.stage === 'proposed' && upgradeDemo.executeAfter != null && upgradeDemo.ledger < upgradeDemo.executeAfter;
  const demoSteps = { created: 'Configure the verifier', configured: 'Propose the candidate', proposed: 'Register a test request after the timelock', registered: 'Run verifier', attested: 'Promote the candidate', promoted: 'Set the rollback test suite', rollback_suite: 'Verify the rollback target', rollback_attested: 'Roll back', rolled_back: 'Rollback complete', verification_failed: 'Verification needs investigation' };
  return <main className="dash">
    <header className="project-header"><a href="/" className="brand"><span>✳</span> canaryFuse</a><nav><a href="/project">About the project</a><a className="project-header-link" href="https://github.com/sharnika-06/CanaryFuse">GitHub ↗</a></nav></header>
    <section className="dash-body"><div className="dash-top"><div><span className="dash-kicker">FLEET OVERVIEW / TESTNET</span><h1>Keep a little<br /><em>closer watch.</em></h1><p>Read the current limits and usage from a deployed CanaryFuse guard.</p></div><span className="dash-status"><i /> STELLAR TESTNET</span></div>
      <section className="dash-connect" aria-label="Wallet connection"><label>TESTNET WALLET</label><div><p>{wallet ? `Connected: ${wallet.slice(0, 2)}…${wallet.slice(-2)}` : 'Connect Varial (formerly Freighter) to prepare for testnet controls.'}</p><button type="button" disabled={connecting} onClick={wallet ? disconnectWallet : connectWallet}>{connecting ? 'Connecting…' : wallet ? 'Disconnect' : 'Connect wallet ↗'}</button></div>{walletError && <p className="dash-error" role="alert">{walletError}</p>}</section>
      <section className="dash-connect" aria-label="Testnet demo setup"><label>CREATE A TESTNET DEMO</label><p>Set up a disposable guard and wallet for a test payment. Approve the setup transaction in Varial. Testnet only; the demo guard uses a temporary owner.</p><button type="button" disabled={!wallet || setupBusy || txBusy || (setup?.hash && !setup.complete && setup.account !== wallet)} onClick={startSetup}>{setupBusy ? 'Preparing…' : setup?.hash && !setup.complete ? 'Check setup status ↗' : 'Create testnet demo ↗'}</button>{setupMessage && <p className="dash-note" role="status">{setupMessage}</p>}</section>
      <form onSubmit={load} className="dash-connect"><label htmlFor="guard">GUARD CONTRACT ADDRESS</label><div><input id="guard" value={address} onChange={e => setAddress(e.target.value)} placeholder="C…" spellCheck="false" autoComplete="off" required /><button type="submit" disabled={loading}>{loading ? 'Reading…' : data ? 'Refresh ↗' : 'Read guard ↗'}</button></div><p>Use the address of an initialized CanaryFuse guard deployed on testnet.</p></form>
      {error && <p className="dash-error" role="alert">{error}</p>}
      <section className="dash-controls" aria-labelledby="actions-title"><div className="dash-section-heading"><div><span>TESTNET ACTIONS</span><h2 id="actions-title">Act with care.</h2></div></div><p className="dash-note">Prototype only. Confirm contract addresses and transaction details in your wallet. The connected account must hold the appropriate contract role.</p><div className="dash-action-grid">
        <form className="dash-connect" onSubmit={e => { e.preventDefault(); transact('pause'); }}><label htmlFor="duration">PAUSE THE FLEET</label><p>Temporarily pause the guard above using its alarm key.</p><div><input id="duration" type="number" min="1" max="360" value={duration} onChange={e => setDuration(e.target.value)} required /><button disabled={!wallet || txBusy} type="submit">Pause fleet ↗</button></div><p>Duration in ledgers, from 1 to 360.</p></form>
        <form className="dash-connect" onSubmit={e => { e.preventDefault(); transact('register'); }}><label htmlFor="wallet-contract">REGISTER A PAYMENT</label><p>A payment requires two separately signed transactions: register, then send after a later ledger.</p><input id="wallet-contract" value={walletContract} onChange={e => setWalletContract(e.target.value)} placeholder="Wallet contract C…" required /><input aria-label="Recipient address" value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="Recipient G… or C…" required /><input aria-label="Amount in token units" value={amount} onChange={e => setAmount(e.target.value)} inputMode="numeric" placeholder="Amount in token units" required /><button disabled={!wallet || txBusy || Boolean(pendingPayment?.registerHash)} type="submit">Register request ↗</button></form>
      </div>{pendingPayment && <div className="dash-pending"><span>PAYMENT REQUEST</span><p>{pendingPayment.registered ? 'Registration confirmed.' : 'Registration is not confirmed. Verify its status before retrying.'} Request ID: {pendingPayment.id}</p><p>Wallet: {pendingPayment.walletContract}<br />Recipient: {pendingPayment.recipient}<br />Amount: {pendingPayment.amount} token units{pendingPayment.registerHash && <><br />Registration transaction: {pendingPayment.registerHash}</>}{pendingPayment.paymentHash && <><br />Payment transaction: {pendingPayment.paymentHash}</>}</p>{!pendingPayment.registered && pendingPayment.registerHash && <button type="button" disabled={txBusy} onClick={checkRegistration}>Check registration status ↗</button>} {pendingPayment.paymentHash && <button type="button" disabled={txBusy} onClick={checkPayment}>Check payment status ↗</button>} <button type="button" disabled={!wallet || txBusy || !pendingPayment.registered || Boolean(pendingPayment.paymentHash)} onClick={() => transact('pay')}>Send registered payment ↗</button></div>}{txMessage && <p className="dash-note" role="status">{txMessage}</p>}</section>
      {data ? <><div className="dash-section-heading"><div><span>ON-CHAIN READ</span><h2>A view of the fleet.</h2></div><span>EPOCH {display(data.epoch.epoch)}</span></div><div className="dash-grid">{stats.map(([label, value, unit], i) => <article key={label}><span>{String(i + 1).padStart(2, '0')} / {label.toUpperCase()}</span><strong>{display(value)}</strong><p>{unit}</p></article>)}</div><p className="dash-note">Amounts are shown in the guard’s configured token units, not dollars. Limits and usage are read separately and may reflect different ledgers. These values are advisory.{data.simulatedWrites && ' The simulation includes potential ledger writes; no transaction was submitted. Archived contract entries may need restoration before transactions can succeed.'}</p></> : <div className="dash-empty"><span>01 / A PLACE TO BEGIN</span><h2>Bring your guard<br /><em>into view.</em></h2><p>Enter a contract address above to see its live testnet data. No wallet connection is required for this read.</p></div>}
      {showUpgradeDemo && <section className="dash-pending" aria-labelledby="upgrade-demo-title"><span>EXPERIMENTAL TESTNET UPGRADE DEMO</span><h3 id="upgrade-demo-title">Try a policy change</h3><p>Create a disposable wallet and manager controlled by your connected wallet. The demo guard has a temporary owner, and the local server runs a separate verifier with a temporary key. The demo expires after two hours, and restarting the server loses it. Promotion requires a 360-ledger wait. This demo is not for real funds.</p>{!upgradeDemo?.job && <div className="dash-connect"><label htmlFor="upgrade-demo-recipient">TESTNET RECIPIENT ADDRESS</label><input id="upgrade-demo-recipient" value={upgradeDemoRecipient} onChange={e => setUpgradeDemoRecipient(e.target.value)} placeholder="Recipient G…" spellCheck="false" autoComplete="off" /></div>}{upgradeDemo?.job && <p>Step: {demoSteps[upgradeDemo.stage] || upgradeDemo.stage}{upgradeDemo.executeAfter && <> · Ledger {display(upgradeDemo.ledger)} / {display(upgradeDemo.executeAfter)}</>}<br />Manager: {upgradeDemo.manager || 'Awaiting confirmation'}</p>}<button type="button" disabled={!wallet || upgradeDemoBusy || upgradeBusy || txBusy || setupBusy || Boolean(pendingUpgrade) || (!upgradeDemo?.job && !upgradeDemoRecipient.trim()) || demoWaiting || ['rolled_back', 'verification_failed'].includes(upgradeDemo?.stage)} onClick={advanceUpgradeDemo}>{upgradeDemoBusy ? 'Working…' : demoWaiting ? 'Waiting for timelock…' : upgradeDemo?.pending ? 'Check transaction ↗' : !upgradeDemo?.job ? 'Create upgrade demo ↗' : `${demoSteps[upgradeDemo.stage] || 'Continue'} ↗`}</button> {upgradeDemo?.job && !upgradeDemo.pending && <button type="button" disabled={upgradeDemoBusy} onClick={async () => { setUpgradeDemoBusy(true); try { await refreshUpgradeDemo(upgradeDemo); } catch (e) { setUpgradeDemoMessage(e.message); } finally { setUpgradeDemoBusy(false); } }}>Refresh demo status ↗</button>}{upgradeDemo?.job && !upgradeDemo.pending && (['rolled_back', 'verification_failed'].includes(upgradeDemo.stage) || /expired or the server restarted/i.test(upgradeDemoMessage)) && <button type="button" disabled={upgradeDemoBusy} onClick={() => { saveUpgradeDemo(null); setUpgradeDemoMessage('The local demo record was cleared.'); }}>Start a new demo ↗</button>}{upgradeDemoMessage && <p className="dash-note" role="status">{upgradeDemoMessage}</p>}{upgradeDemo?.evidence && <details><summary>Verifier transactions</summary>{Object.entries(upgradeDemo.evidence).map(([name, hash]) => <p className="dash-note" key={name} style={{ overflowWrap: 'anywhere' }}>{name}: {hash}</p>)}</details>}</section>}
      <section className="dash-pending" aria-labelledby="proposal-title"><span>TESTNET UPGRADE PROPOSAL</span><h3 id="proposal-title">Propose a policy</h3><p>For an independently configured manager, enter its address and candidate WASM hash in the upgrade controls below. The connected account must be the manager owner. Configure its verifier and evidence separately.</p><div className="dash-connect"><label htmlFor="candidate-policy">CANDIDATE POLICY CONTRACT</label><input id="candidate-policy" value={candidatePolicy} onChange={e => setCandidatePolicy(e.target.value)} placeholder="Policy contract C…" spellCheck="false" autoComplete="off" /><label htmlFor="upgrade-timelock">TIMELOCK IN LEDGERS</label><input id="upgrade-timelock" type="number" min="360" max="4294967295" value={upgradeTimelock} onChange={e => setUpgradeTimelock(e.target.value)} /><button type="button" disabled={!wallet || !upgradeManager.trim() || !candidateHash.trim() || !candidatePolicy.trim() || demoActive || upgradeBusy || upgradeDemoBusy || txBusy || setupBusy || Boolean(pendingUpgrade)} onClick={() => runUpgrade('propose')}>Propose ↗</button></div></section>
      <section className="dash-pending" aria-labelledby="upgrade-title"><span>UPGRADE CONTROLS</span><h3 id="upgrade-title">Promotion and rollback</h3><p>Use a configured testnet upgrade manager. Promotion requires an approved candidate and an elapsed timelock; rollback requires a fresh rollback attestation. The connected account must hold the appropriate role. The disposable payment demo uses a temporary manager owner and cannot authorize these operations.</p><div className="dash-connect"><label htmlFor="upgrade-manager">UPGRADE MANAGER ADDRESS</label><input id="upgrade-manager" disabled={demoActive} value={upgradeManager} onChange={e => { setUpgradeManager(e.target.value); setUpgradeState(null); }} placeholder="Manager contract C…" spellCheck="false" autoComplete="off" /><label htmlFor="candidate-hash">CANDIDATE WASM HASH</label><input id="candidate-hash" disabled={demoActive} value={candidateHash} onChange={e => { setCandidateHash(e.target.value); setUpgradeState(null); }} placeholder="64-character hex hash (for promotion)" spellCheck="false" autoComplete="off" /><button type="button" disabled={upgradeBusy || !upgradeManager.trim()} onClick={refreshUpgrade}>Read upgrade status ↗</button></div>{upgradeState && <p>Target: {upgradeState.target || 'Not bound'}<br />Current policy hash: {upgradeState.currentHash || 'Unavailable'}<br />Ledger: {display(upgradeState.ledger)}<br />Candidate proposal: {candidateHash.trim() ? (upgradeState.proposal ? 'Found' : 'Not found') : 'Enter a candidate hash to check'}<br />Rollback attestation: {upgradeState.rollbackAttestation ? 'Found; manager will verify freshness' : 'Not found'}</p>}<button type="button" disabled={!wallet || !upgradeManager.trim() || !candidateHash.trim() || upgradeBusy || upgradeDemoBusy || txBusy || setupBusy || Boolean(pendingUpgrade) || (demoActive ? upgradeDemo.stage !== 'attested' || Boolean(upgradeDemo.pending) : !upgradeState?.proposal || upgradeState.ledger < upgradeState.proposal.execute_after || !upgradeState.proposal.antibodies_passed || !upgradeState.proposal.shadow_passed)} onClick={() => demoActive ? advanceUpgradeDemo() : runUpgrade('execute')}>Promote ↗</button> <button type="button" disabled={!wallet || !upgradeManager.trim() || upgradeBusy || upgradeDemoBusy || txBusy || setupBusy || Boolean(pendingUpgrade) || (demoActive ? upgradeDemo.stage !== 'rollback_attested' || Boolean(upgradeDemo.pending) : !upgradeState?.rollbackAttestation)} onClick={() => demoActive ? advanceUpgradeDemo() : runUpgrade('rollback')}>Rollback ↗</button>{pendingUpgrade && <p>Transaction awaiting confirmation: {pendingUpgrade.hash} <button type="button" disabled={upgradeBusy} onClick={checkPendingUpgrade}>Check status ↗</button></p>}{upgradeMessage && <p className="dash-note" role="status">{upgradeMessage}</p>}</section>
      <p className="dash-note">Read upgrade status to enable eligible controls. Refresh it after the timelock or an attestation changes.</p>
      {upgradeState?.proposal && <p className="dash-note">Proposal can execute from ledger {display(upgradeState.proposal.execute_after)}. Current ledger: {display(upgradeState.ledger)}. Antibody approval: {upgradeState.proposal.antibodies_passed ? 'recorded' : 'pending'}. Shadow approval: {upgradeState.proposal.shadow_passed ? 'recorded' : 'pending'}. The manager checks these requirements and authorization again when the transaction is submitted.</p>}
      <div className="dash-prototype"><span>PROTOTYPE NOTICE</span><p>CanaryFuse is in development and is not ready to protect real funds. Complete evidence verification remains unfinished.</p><a href="/project">Explore the project ↗</a></div>
    </section><footer className="project-footer"><a href="/" className="brand"><span>✳</span> canaryFuse</a><p>Prototype · Stellar / Soroban</p><a href="/">Back to story ↑</a></footer>
  </main>;
}

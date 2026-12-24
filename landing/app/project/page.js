export const metadata = {
  title: 'The project — canaryFuse',
  description: 'Explore the design and current prototype status of CanaryFuse.',
};

const principles = [
  { number: '01', label: 'THE SHARED GUARD', title: 'One budget.\nMany agents.', text: 'Every participating wallet routes its payments through a shared guard. Fleet, agent and recipient limits are checked together before a transfer goes through.' },
  { number: '02', label: 'THE ALARM', title: 'A smaller key.\nA faster response.', text: 'An alarm key can pause spending, temporarily reduce limits or block a recipient. It cannot move funds or grant itself a higher spending limit.' },
  { number: '03', label: 'THE RULEBOOK', title: 'Make room\nto learn.', text: 'The design separates the guard from a policy rulebook. New policies are intended to be reviewed with replayed attack cases, shadow comparisons and a waiting period.' },
];

export default function ProjectPage() {
  return <main className="project-page" id="top">
    <header className="project-header">
      <a href="/" className="brand"><span>✳</span> canaryFuse</a>
      <nav aria-label="Project navigation"><a href="/#how-it-works">How it works</a><a className="project-header-link" href="https://github.com/sharnika-06/CanaryFuse">View on GitHub ↗</a></nav>
    </header>

    <section className="project-intro" aria-labelledby="project-title">
      <div className="project-kicker"><i /> THE CANARYFUSE PROJECT <span> / 01</span></div>
      <h1 id="project-title">A little more<br /><em>room to trust.</em></h1>
      <div className="project-intro-bottom"><p>As agents begin to act on our behalf, their budgets need a shared place to land.</p><span>STELLAR / SOROBAN<br />AN OPEN PROTOTYPE</span></div>
    </section>

    <section className="project-principles" aria-labelledby="principles-title">
      <div className="project-section-head"><span>THE IDEA</span><h2 id="principles-title">A safety layer for<br /><em>the whole fleet.</em></h2><p>CanaryFuse explores how a fleet of spending agents can share boundaries without waiting for an off-chain monitor to react.</p></div>
      <div className="project-list">{principles.map(item => <article className="project-row" key={item.number}>
        <div className="project-row-index"><span>{item.number}</span><span>{item.label}</span></div>
        <h3>{item.title.split('\n').map((line, i) => <span key={line}>{i > 0 && <br />}{line}</span>)}</h3>
        <p>{item.text}</p>
      </article>)}</div>
    </section>

    <section className="project-path" aria-labelledby="path-title">
      <div className="project-path-copy"><span>FROM REQUEST TO PAYMENT</span><h2 id="path-title">A little care<br /><em>at every step.</em></h2><p>The current wallet prototype registers a request before payment. When it is submitted, the guard and rulebook check it before the token transfer.</p></div>
      <ol className="project-steps"><li><span>01</span><div><h3>Register</h3><p>The wallet owner records a request and its details on-chain.</p></div></li><li><span>02</span><div><h3>Check</h3><p>The guard checks shared limits and the rulebook evaluates the payment.</p></div></li><li><span>03</span><div><h3>Transfer</h3><p>If the checks pass, the configured token is transferred in the same transaction.</p></div></li></ol>
    </section>

    <section className="project-status" aria-labelledby="status-title"><div><span>WHERE WE ARE</span><h2 id="status-title">A prototype,<br /><em>in the open.</em></h2></div><div><p>CanaryFuse is an active prototype and is not ready to protect real funds. Promotion, rollback and complete live-evidence verification remain in development.</p><a href="https://github.com/sharnika-06/CanaryFuse/blob/main/status.md">Read the project status ↗</a></div></section>
    <footer className="project-footer"><a href="/" className="brand"><span>✳</span> canaryFuse</a><p>Prototype · Stellar / Soroban</p><a href="#top">Back to top ↑</a></footer>
  </main>;
}

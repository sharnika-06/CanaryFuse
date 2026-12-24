import Story from './story';

export default function Home() {
  return <main>
    <Story />
    <section className="content" id="how-it-works">
      <div className="content-head"><span>THE SAFETY LAYER</span><h2>A shared guard<br />for every agent.</h2><p>CanaryFuse is a prototype for coordinating spending limits across AI agents on Stellar and Soroban.</p></div>
      <div className="features">
        <article><span>01 / CONTROL</span><h3>One fleet budget.</h3><p>A guard contract checks payments against a shared epoch budget and per-agent limits.</p></article>
        <article><span>02 / RESPOND</span><h3>A safer alarm.</h3><p>A limited alarm key can pause agents or tighten limits while keeping spending authority separate.</p></article>
        <article><span>03 / EVOLVE</span><h3>Test the next rule.</h3><p>Planned antibody tests, shadow evaluation and timelocks provide a path for reviewing upgrades.</p></article>
      </div>
      <div className="closing"><div><span>BUILT ON STELLAR</span><h2>Give your agents<br />room to act.</h2></div><div className="closing-links"><a className="closing-secondary" href="/project">Explore how it works ↗</a><a href="/dashboard">Open dashboard ↗</a></div></div>
      <footer><strong>canaryFuse<span>✳</span></strong><p>Prototype · Stellar / Soroban</p><a href="#top">Back to top ↑</a></footer>
    </section>
  </main>;
}

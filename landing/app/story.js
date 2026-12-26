'use client';
import { useEffect, useRef, useState } from 'react';

const beats = [
  { eyebrow: 'A SAFETY LAYER FOR AI AGENTS', title: <>Let agents<br /><em>act.</em></>, copy: 'Give autonomous spending a safer place to land.', color: '#102a20', time: 1.85 },
  { eyebrow: 'ONE SHARED GUARD', title: <>One fleet.<br /><em>One limit.</em></>, copy: 'A shared budget keeps the whole fleet in view.', color: '#273c2a', time: 4.8 },
  { eyebrow: 'TIGHTEN WHEN IT MATTERS', title: <>A signal<br /><em>to pause.</em></>, copy: 'An alarm can tighten controls when something looks wrong.', color: '#464a2c', time: 10.7 },
  { eyebrow: 'DESIGNED TO EVOLVE', title: <>Safer by<br /><em>design.</em></>, copy: 'Review the next rule before the fleet takes flight.', color: '#e8edba', time: 12.65 },
];

// The endpoints of every hold are explicit, so the same scroll value controls
// the scene, the typography and the background in both directions.
const keys = [
  { p: 0, beat: 0, time: 1.85 }, { p: .14, beat: 0, time: 1.85 },
  { p: .26, beat: 1, time: 4.8 }, { p: .39, beat: 1, time: 4.8 },
  { p: .51, beat: 2, time: 10.7 }, { p: .64, beat: 2, time: 10.7 },
  { p: .80, beat: 3, time: 12.65 }, { p: .90, beat: 3, time: 12.65 }, { p: 1, beat: 3, time: 15.38 },
];
function interpolate(p) {
  const index = Math.min(keys.length - 2, Math.max(0, keys.findIndex((k, i) => i < keys.length - 1 && p <= keys[i + 1].p)));
  const a = keys[index], b = keys[index + 1];
  const t = Math.max(0, Math.min(1, (p - a.p) / (b.p - a.p)));
  const s = t * t * (3 - 2 * t);
  return { a, b, s, time: a.time + (b.time - a.time) * s };
}
function mixColor(a, b, t) {
  const parse = (hex, i) => parseInt(hex.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map(i => Math.round(parse(a, i) * (1 - t) + parse(b, i) * t).toString(16).padStart(2, '0')).join('');
}

export default function Story() {
  const section = useRef(null), canvas = useRef(null), stage = useRef(null);
  const studio = useRef(null), progress = useRef(0), frame = useRef(0);
  const [active, setActive] = useState(0);
  useEffect(() => {
    let disposed = false;
    let observer;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let previousTick;
    let birdTime = 0;
    let perchAge = 0;
    let departing = false;
    let previousProgress;
    let lastLayout;

    const update = () => {
      frame.current = 0;
      const rect = section.current.getBoundingClientRect();
      const p = Math.max(0, Math.min(1, -rect.top / (rect.height - innerHeight)));
      progress.current = p;
      const state = interpolate(p);
      const color = mixColor(beats[state.a.beat].color, beats[state.b.beat].color, state.s);
      if (previousProgress > 0 && p === 0) {
        birdTime = 0;
        perchAge = 0;
        departing = false;
      }
      previousProgress = p;
      if (p >= keys[keys.length - 3].p) departing = true;
      const scene = studio.current;
      const now = performance.now();
      const dt = previousTick == null ? 0 : Math.min(.12, (now - previousTick) / 1000);
      previousTick = now;
      if (scene) {
        if (lastLayout !== p) scene.setBackground(color);
        if (reducedMotion.matches) {
          scene.draw(state.time);
        } else if (rect.bottom > 0 && !document.hidden) {
          if (birdTime < scene.landingTime) {
            birdTime = Math.min(scene.landingTime, birdTime + dt);
          } else if (departing) {
            birdTime = Math.min(scene.duration, Math.max(scene.takeoffTime, birdTime) + dt);
          } else {
            perchAge += dt;
          }
          scene.draw(birdTime, perchAge);
          if (birdTime < scene.duration) schedule();
        }
      }
      if (lastLayout === p) return;
      lastLayout = p;
      stage.current.style.backgroundColor = color;
      stage.current.style.setProperty('--transition', state.s);
      setActive(state.s < .5 ? state.a.beat : state.b.beat);
      stage.current.querySelectorAll('[data-beat]').forEach((node, i) => {
        const opacity = state.a.beat === state.b.beat ? (i === state.a.beat ? 1 : 0)
          : i === state.a.beat ? Math.max(0, 1 - 2 * state.s) : i === state.b.beat ? Math.max(0, 2 * state.s - 1) : 0;
        node.style.opacity = opacity;
        node.style.transform = `translateY(${(1 - opacity) * 24}px)`;
      });
    };
    const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(update); };
    import('../scene/scene').then(({ createStudio }) => disposed ? null : createStudio(canvas.current, { view: 'orbit' })).then(result => {
      if (disposed) return;
      studio.current = result;
      lastLayout = undefined;
      canvas.current.classList.add('ready');
      schedule();
    }).catch(console.error);
    observer = new ResizeObserver(schedule);
    observer.observe(section.current);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('visibilitychange', schedule);
    update();
    return () => { disposed = true; observer.disconnect(); window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); document.removeEventListener('visibilitychange', schedule); cancelAnimationFrame(frame.current); frame.current = 0; studio.current = null; };
  }, []);
  return <section className="story" ref={section} id="top">
    <div className={'stage beat-' + active} ref={stage}>
      <header><a href="#top" className="brand"><span>✳</span> canaryFuse</a><nav><a href="#how-it-works">How it works</a><a className="nav-link" href="https://github.com/sharnika-06/CanaryFuse">Explore GitHub ↗</a></nav></header>
      <div className="scene"><canvas ref={canvas} aria-label="A canary perched on a branch, taking flight as you scroll" /></div>
      <div className="messages">{beats.map((beat, i) => <div className="message" data-beat key={i} aria-hidden={active !== i}><div className="eyebrow"><i />{beat.eyebrow}</div><h1>{beat.title}</h1><p>{beat.copy}</p></div>)}</div>
      <div className="story-bottom"><span>STELLAR / SOROBAN</span><span>{String(active + 1).padStart(2, '0')} <b> / 04</b></span><span>SCROLL TO EXPLORE ↓</span></div>
    </div>
  </section>;
}


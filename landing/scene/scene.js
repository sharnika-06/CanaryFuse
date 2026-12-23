import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createCanary } from './canary.js';
import { createPerch } from './perch.js';

const backdrop = new THREE.Color('#28332e');
const yaw = Math.atan2(4.6, 3.4);
const keyYaw = yaw - 1.93;
const up = new THREE.Vector3(0, 1, 0);

const motionScale = 4.15;
const metersPerUnit = .13;
const gravity = 9.81;
const approachDuration = .78;
const landingTime = approachDuration * motionScale;
const previousLandingTime = 2.2;
const portraitTime = landingTime + (4.15 - previousLandingTime);
const takeoffTime = landingTime + 8.45;
const pushTime = .09;
const duration = takeoffTime + (.8 + pushTime) * motionScale;

function brightestSource({ data, width, height }) {
  const direction = (x, y) => {
    const azimuth = ((x + .5) / width - .5) * Math.PI * 2;
    const elevation = (.5 - (y + .5) / height) * Math.PI;
    return new THREE.Vector3(
      Math.cos(elevation) * Math.cos(azimuth),
      Math.sin(elevation),
      Math.cos(elevation) * Math.sin(azimuth),
    );
  };
  const luminance = (index) => data[index] * .2126 + data[index + 1] * .7152 + data[index + 2] * .0722;
  let max = 0;
  let peak = 0;
  for (let i = 0; i < data.length; i += 4) {
    const value = luminance(i);
    if (value > max) { max = value; peak = i / 4; }
  }
  const source = new THREE.Vector3();
  const peakX = peak % width;
  const peakY = Math.floor(peak / width);
  for (let y = Math.max(0, peakY - 22); y <= Math.min(height - 1, peakY + 22); y++) {
    for (let offset = -30; offset <= 30; offset++) {
      const x = (peakX + offset + width) % width;
      const weight = luminance((y * width + x) * 4);
      if (weight > max * .06) source.addScaledVector(direction(x, y), weight);
    }
  }
  return source.normalize();
}

function studioSweep() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      center: { value: new THREE.Color('#4a5c50') },
      surround: { value: backdrop.clone() },
      size: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 center;
      uniform vec3 surround;
      uniform vec2 size;
      void main() {
        vec2 uv = gl_FragCoord.xy / size;
        vec2 delta = (uv - vec2(.52, .61)) * vec2(1.02, 1.2);
        float halo = exp(-5.5 * dot(delta, delta));
        float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
        gl_FragColor = vec4(mix(surround * .63, center, halo) + grain * .0015, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sweep = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 20), material);
  sweep.renderOrder = -10;
  return sweep;
}

function displacement(initialSpeed, acceleration, drag, seconds) {
  const terminalSpeed = acceleration / drag;
  return terminalSpeed * seconds
    + (initialSpeed - terminalSpeed) * -Math.expm1(-drag * seconds) / drag;
}

function wingStroke(phase) {
  // The power stroke is shorter than the recovery stroke.
  return Math.cos(phase + .27 * (1 - Math.cos(phase)));
}

function animateBird(bird, t, perchAge) {
  const smooth = THREE.MathUtils.smoothstep;
  const bodyShake = (start, length, rate) => {
    const phase = (perchedTime - start) / length;
    if (phase <= 0 || phase >= 1) return 0;
    return Math.sin(Math.PI * phase) ** 2 * Math.sin((perchedTime - start) * rate * Math.PI * 2);
  };
  const grounded = perchAge ?? (t - landingTime);
  const perchedTime = previousLandingTime + Math.max(0, grounded) % 8.45;
  const blink = Math.max(0, 1 - Math.abs(perchedTime - 4.92) * 13, 1 - Math.abs(perchedTime - 8.81) * 14);
  const { group } = bird;
  group.visible = t < duration;
  group.position.set(0, 0, 0);
  group.rotation.set(0, 0, 0);
  if (t < landingTime) {
    const seconds = t / motionScale;
    const arrival = seconds / approachDuration;
    const remaining = approachDuration - seconds;
    const flare = smooth(arrival, .41, .83);
    const contact = smooth(arrival, .82, 1);
    const phase = (seconds * 11.2 - .14) * Math.PI * 2;
    const stroke = wingStroke(phase);
    // Integrate the braking acceleration back from zero velocity at the branch.
    // The lateral component drops first as the bird banks into the flare.
    const lateralBrake = 1 - .58 * arrival;
    const verticalBrake = (gravity + .68) - gravity;
    const height = .5 * verticalBrake * remaining ** 2 * (1 - 2.2 * (1 - arrival) ** 2);
    const liftRipple = .006 * Math.sin(phase) * (1 - contact) * Math.sin(Math.PI * arrival) ** 2;
    group.position.set(
      (-.5 * 1.75 * remaining ** 2 * lateralBrake) / metersPerUnit,
      (height + liftRipple) / metersPerUnit,
      (-.5 * .80 * remaining ** 2) / metersPerUnit,
    );
    const alignment = smooth(arrival, .43, .96);
    group.rotation.set(-.30 * flare * (1 - contact), Math.atan2(1.75 * lateralBrake, .80) * (1 - alignment),
      .19 * (1 - flare) - .12 * flare * (1 - contact));
    bird.pose({
      spread: (1 - contact) * (1 - .15 * Math.max(0, stroke) * (1 - flare)),
      flap: .76 * stroke * (1 - .74 * flare) + .27 * flare,
      wingSweep: -.21 * flare + .14 * stroke * (1 - flare),
      wingTwist: -.19 * flare + .09 * stroke * (1 - flare),
      grip: smooth(arrival, .68, .96),
      headYaw: -.13 * contact,
      tail: .31 * flare * (1 - contact),
    });
    return;
  }
  if (t >= takeoffTime) {
    const seconds = (t - takeoffTime) / motionScale;
    const airborne = Math.max(0, seconds - pushTime);
    const turn = smooth(airborne, 0, .31);
    const phase = airborne * 10.6 * Math.PI * 2 + .54;
    const stroke = wingStroke(phase);
    const prep = smooth(seconds, 0, pushTime);
    // The feet supply the initial velocity. After release, thrust, lift,
    // gravity and air resistance govern the short climb out of frame.
    group.position.set(
      displacement(-.40, -2.25, 1.12, airborne) / metersPerUnit,
      displacement(.95, 9.23 - gravity, .76, airborne) / metersPerUnit,
      displacement(.08, .33, 1.12, airborne) / metersPerUnit,
    );
    group.rotation.set(-.24 * smooth(airborne, 0, .09) * (1 - .76 * turn), -1.4 * turn, .30 * turn);
    bird.pose({
      spread: prep * (1 - .24 * Math.max(0, stroke) * smooth(airborne, 0, .18)),
      flap: .72 * stroke,
      wingSweep: .16 * stroke,
      wingTwist: .13 * stroke,
      grip: 1 - smooth(airborne, .008, .12),
      headYaw: (-.13 + .19 * Math.sin((perchAge ?? 8.45) * 1.35)) * (1 - prep),
      crouch: .040 * Math.sin(Math.PI * prep),
      tail: -.20 * turn,
    });
    return;
  }
  const shimmy = bodyShake(6.25, .61, 10.6) + bodyShake(9.39, .44, 11);
  const headShake = bodyShake(3.18, .42, 13.2) + bodyShake(7.98, .51, 12);
  const wingFlick = bodyShake(5.38, .72, 3.5) + bodyShake(8.97, .48, 4);
  const settle = Math.exp(-grounded * 13) * Math.sin(grounded * 24);
  bird.pose({
    spread: Math.abs(shimmy) * .09 + Math.abs(wingFlick) * .19,
    flap: wingFlick * .45,
    wingTwist: wingFlick * .12,
    headYaw: -.13 + .19 * Math.sin(grounded * 1.35),
    headShake: headShake * .23 + shimmy * .045,
    bodyShake: shimmy * .075,
    crouch: .057 * Math.max(0, settle),
    breath: .2 * Math.sin(perchedTime * 5.4),
    tail: shimmy * .13 + settle * .12,
    blink,
  });
}

const inspectionViews = {
  front: [0, 0, 7],
  back: [0, 0, -7],
  left: [-7, 0, 0],
  right: [7, 0, 0],
  top: [0, 7, 0],
};

function setInspectionCamera(camera, view, aspect, controls) {
  const distance = inspectionViews[view];
  const target = new THREE.Vector3();
  if (distance) {
    const top = view === 'top';
    const side = view === 'left' || view === 'right';
    target.set(.25, .16, top ? -.28 : -.16);
    const height = side ? 3.25 : Math.max(top ? 3.05 : 3.36, 5.8 / aspect);
    camera.left = -height * aspect / 2;
    camera.right = height * aspect / 2;
    camera.top = height / 2;
    camera.bottom = -height / 2;
    camera.position.copy(target).add(new THREE.Vector3(...distance));
    if (top) camera.up.set(0, 0, -1);
  } else {
    const wholeScene = view === 'orbit';
    const home = view === 'hero';
    target.set(home ? -.06 : wholeScene ? .25 : -.03, wholeScene ? .42 : .64, -.11);
    const scale = wholeScene ? (aspect < .8 ? 1.95 : 1.66) : home ? Math.max(1, .92 / aspect) : 1;
    camera.position.copy(target).add(new THREE.Vector3(4.6, home ? .9 : 1.14, 3.4).multiplyScalar(scale));
    camera.aspect = aspect;
    if (wholeScene) {
      camera.setViewOffset(aspect * 1000, 1000, aspect < .8 ? 0 : -aspect * 195, aspect < .8 ? -170 : 0, aspect * 1000, 1000);
    }
  }
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  if (controls) {
    controls.target.copy(target);
    controls.update();
    controls.saveState();
  }
}

export async function createStudio(canvas, { view = 'hero', orbit = false, capture = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(capture ? 1 : Math.min(window.devicePixelRatio, 1.8));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const sweep = studioSweep();
  scene.add(sweep);

  const hdr = await new HDRLoader().setDataType(THREE.FloatType).loadAsync('/assets/studio-small-09.hdr');
  const source = brightestSource(hdr.image);
  const rotation = keyYaw - Math.atan2(source.x, source.z);
  source.applyAxisAngle(up, rotation);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = hdr;
  scene.environmentRotation.y = rotation;
  scene.environmentIntensity = .81;

  const key = new THREE.DirectionalLight(0xfff0d5, 2.1);
  key.position.copy(source).multiplyScalar(7);
  key.target.position.y = .62;
  key.position.y += .62;
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -3.6, right: 3.6, top: 3, bottom: -3, near: .15, far: 15 });
  key.shadow.bias = -.00013;
  key.shadow.normalBias = .006;
  key.shadow.radius = 9;
  scene.add(key, key.target);
  scene.add(new THREE.HemisphereLight(0xfff6e4, 0x23342d, .38));

  const floorGeometry = new THREE.PlaneGeometry(100, 100);
  const floorMaterial = sweep.material.clone();
  floorMaterial.uniforms = sweep.material.uniforms;
  floorMaterial.side = THREE.FrontSide;
  floorMaterial.depthWrite = true;
  const floor = new THREE.Mesh(floorGeometry, floorMaterial);
  floor.position.y = -1.08;
  floor.rotation.x = -Math.PI / 2;
  const floorShadow = new THREE.Mesh(floorGeometry, new THREE.ShadowMaterial({
    opacity: .25, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  }));
  floorShadow.position.copy(floor.position);
  floorShadow.rotation.copy(floor.rotation);
  floorShadow.receiveShadow = true;
  scene.add(floor, floorShadow);
  const perch = createPerch();
  const bird = createCanary();
  scene.add(perch, bird.group);

  const camera = inspectionViews[view]
    ? new THREE.OrthographicCamera(-1, 1, 1, -1, .05, 70)
    : new THREE.PerspectiveCamera(view === 'hero' ? 23 : 24, 1, .05, 70);
  const controls = orbit ? new OrbitControls(camera, canvas) : null;
  if (controls) {
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 2.1;
    controls.maxDistance = 17;
    controls.minPolarAngle = .035;
    controls.maxPolarAngle = Math.PI * .56;
    const keys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    canvas.addEventListener('keydown', (event) => {
      const step = keys[event.key];
      if (!step) return;
      event.preventDefault();
      const offset = camera.position.clone().sub(controls.target);
      const spherical = new THREE.Spherical().setFromVector3(offset);
      spherical.theta += step[0] * .13;
      spherical.phi = THREE.MathUtils.clamp(spherical.phi + step[1] * .13, controls.minPolarAngle, controls.maxPolarAngle);
      camera.position.copy(controls.target).add(offset.setFromSpherical(spherical));
      controls.update();
    });
  }

  let time = portraitTime;
  let initialized = false;
  const size = new THREE.Vector2();
  function draw(nextTime = time, perchAge) {
    time = nextTime;
    animateBird(bird, time, perchAge);
    controls?.update();
    renderer.render(scene, camera);
  }
  function resize() {
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(size);
    sweep.material.uniforms.size.value.copy(size);
    if (controls && initialized) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    } else {
      setInspectionCamera(camera, view, width / height, controls);
    }
    initialized = true;
    draw();
  }
  resize();
  new ResizeObserver(resize).observe(canvas);
  controls?.addEventListener('change', () => renderer.render(scene, camera));
  return { draw, setBackground(value) { sweep.material.uniforms.surround.value.set(value); sweep.material.uniforms.center.value.set(value).lerp(new THREE.Color('#b6c3a5'), .22); }, reset: () => controls?.reset(), duration, landingTime, takeoffTime, portraitTime, source };
}


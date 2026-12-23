import * as THREE from 'three'
import { stemContact } from './perch.js'

const TAU = 2 * Math.PI
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const clamp = THREE.MathUtils.clamp
const lerp = THREE.MathUtils.lerp
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b)
const v = (x, y, z) => new THREE.Vector3(x, y, z)
const color = (hex) => new THREE.Color(hex)

function randomSource(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0
    return (seed >>> 0) / 4294967296
  }
}

class Surface {
  positions = []
  colors = []
  uvs = []
  indices = []

  vertex(p, tint, u, t) {
    const i = this.positions.length / 3
    this.positions.push(p.x, p.y, p.z)
    this.colors.push(tint.r, tint.g, tint.b)
    this.uvs.push(u, t)
    return i
  }

  quad(a, b, c, d) {
    this.indices.push(a, b, d, b, c, d)
  }

  geometry() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2))
    geometry.setIndex(this.indices)
    geometry.computeVertexNormals()
    return geometry
  }
}

function plumageMaterial({ amount = 0.15, frequency = 25, sheen = 0.30 } = {}) {
  const material = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.82,
    specularIntensity: 0.19,
    sheen,
    sheenColor: color(0xffdf83),
    sheenRoughness: 0.83,
    side: THREE.DoubleSide,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBarbUV;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvBarbUV = uv;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBarbUV;')
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float featherSide = abs(vBarbUV.x - 0.5);
        float featherBarb = vBarbUV.y + featherSide * (0.42 + vBarbUV.y * 0.27);
        float featherWaves = sin(featherBarb * ${frequency.toFixed(2)} * 6.28318 + sin(vBarbUV.x * 35.0) * 0.36);
        float featherFine = sin(featherBarb * ${(frequency * 2.47).toFixed(2)} * 6.28318 + vBarbUV.x * 17.0);
        float barbResolution = 1.0 - smoothstep(0.18, 0.73, fwidth(featherBarb * ${frequency.toFixed(2)}));
        float featherRachis = (1.0 - smoothstep(0.006, 0.048, featherSide)) * (1.0 - smoothstep(0.65, 0.95, vBarbUV.y));
        diffuseColor.rgb *= 1.0 + step(vBarbUV.x, 1.0) * (${amount.toFixed(3)} * (featherWaves * 0.46 + featherFine * 0.12) * barbResolution + featherRachis * ${(amount * .24).toFixed(3)});
      `)
  }
  material.customProgramCacheKey = () => `barbs-${amount}-${frequency}`
  return material
}

const silhouette = [
  [0.24, -0.18, 0.010, 0.012], [0.29, -0.16, 0.105, 0.170],
  [0.40, -0.135, 0.226, 0.322], [0.53, -0.105, 0.308, 0.405],
  [0.65, -0.082, 0.326, 0.453], [0.77, -0.057, 0.316, 0.451],
  [0.88, -0.025, 0.286, 0.421], [0.99, 0.065, 0.250, 0.351],
  [1.09, 0.165, 0.227, 0.294], [1.19, 0.229, 0.242, 0.287],
  [1.29, 0.224, 0.235, 0.282], [1.38, 0.204, 0.199, 0.241],
  [1.44, 0.180, 0.139, 0.176], [1.48, 0.161, 0.064, 0.085],
  [1.491, 0.158, 0.0002, 0.0002],
]
const smoothProfile = new THREE.SplineCurve(silhouette.map(p => new THREE.Vector2(p[1], p[2])))
const depthProfile = new THREE.SplineCurve(silhouette.map(p => new THREE.Vector2(p[3], 0)))
const plumage = {
  throat: color(0xf9ce37),
  belly: color(0xf7c027),
  flank: color(0xe0ad24),
  rump: color(0xb48627),
  back: color(0xc9a128),
  face: color(0xffd323),
  crown: color(0xffd83d),
  soft: color(0xffe382),
  cheek: color(0xefbb27),
}

function contour(y, angle) {
  const h = clamp(y, silhouette[0][0], silhouette.at(-1)[0])
  let ring = 0
  while (ring < silhouette.length - 2 && h > silhouette[ring + 1][0]) ring++
  const t = (ring + (h - silhouette[ring][0]) / (silhouette[ring + 1][0] - silhouette[ring][0])) / (silhouette.length - 1)
  const { x: center, y: width } = smoothProfile.getPoint(t)
  const depth = depthProfile.getPoint(t).x
  const cheek = smooth(1.04, 1.18, y) * (1 - smooth(1.22, 1.35, y))
  const front = Math.cos(angle)
  const crown = smooth(1.24, 1.491, h)
  const forehead = smooth(1.17, 1.35, h) * (1 - smooth(1.39, 1.49, h)) * smooth(.14, .96, front)
  const nape = smooth(1.04, 1.19, h) * (1 - smooth(1.22, 1.40, h)) * smooth(.16, 1, -front)
  return v(Math.sin(angle) * width * (1 + .065 * cheek),
    h - .031 * crown, center + front * depth - .056 * forehead - .060 * nape)
}

function surfaceNormal(y, angle) {
  const rise = contour(y + 0.001, angle).sub(contour(y - 0.001, angle))
  const around = contour(y, angle + 0.002).sub(contour(y, angle - 0.002))
  return around.cross(rise).normalize()
}

function featherTint(y, angle, randomValue = .5) {
  const front = Math.cos(angle)
  const bird = plumage.back.clone().lerp(plumage.belly, smooth(-.52, .55, front))
  bird.lerp(plumage.flank, (1 - smooth(-.40, .72, Math.abs(front))) * .56)
  bird.lerp(plumage.rump, (1 - smooth(.4, .74, y)) * (1 - smooth(-.9, -.17, front)) * .7)
  bird.lerp(plumage.throat, smooth(.77, 1.08, y) * smooth(-.15, .7, front))
  const cap = plumage.cheek.clone().lerp(plumage.face, smooth(-.6, .45, front))
  cap.lerp(plumage.crown, smooth(1.23, 1.43, y))
  bird.lerp(cap, smooth(1.00, 1.18, y))
  bird.lerp(plumage.soft, smooth(.28, .51, y) * (1 - smooth(.54, .73, y)) * smooth(.28, .95, front) * .42)
  const variation = 1 - .55 * smooth(1.13, 1.32, y)
  return bird.multiplyScalar(1 + (lerp(.95, 1.055, randomValue) - 1) * variation)
}

function applyHeadSkin(geometry, skeleton) {
  const positions = geometry.getAttribute('position')
  const joints = []
  const weights = []
  for (let i = 0; i < positions.count; i++) {
    const muzzle = smooth(.27, .43, positions.getZ(i))
    const weight = smooth(.96, 1.20 - .047 * muzzle, positions.getY(i))
    joints.push(0, 1, 0, 0)
    weights.push(1 - weight, weight, 0, 0)
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  return (material) => {
    const mesh = new THREE.SkinnedMesh(geometry, material)
    mesh.bind(skeleton, new THREE.Matrix4())
    mesh.frustumCulled = false
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
  }
}

function torsoGeometry() {
  const skin = new Surface()
  const rings = 113
  const slices = 104
  for (let j = 0; j <= rings; j++) {
    const y = lerp(.24, 1.491, j / rings)
    for (let i = 0; i <= slices; i++) {
      const angle = TAU * i / slices
      const fleck = .5 + .13 * Math.sin(y * 91 + Math.sin(angle * 19)) * Math.cos(angle * 29)
      skin.vertex(contour(y, angle), featherTint(y, angle, fleck).multiplyScalar(.94), i / slices, j / rings)
      if (j && i) {
        const a = j * (slices + 1) + i
        skin.quad(a - slices - 2, a - slices - 1, a, a - 1)
      }
    }
  }
  return skin.geometry()
}

function mantleGeometry(random) {
  const feathers = new Surface()
  const count = 3510
  for (let i = 0; i < count; i++) {
    const y = lerp(.269, 1.486, (i + random()) / count)
    const angle = GOLDEN_ANGLE * i + (random() - .5) * .17
    const head = smooth(1.01, 1.22, y)
    const crown = smooth(1.31, 1.48, y)
    const breast = smooth(.27, .41, y) * (1 - smooth(.93, 1.04, y))
      * smooth(-.28, .58, Math.cos(angle))
    const tuft = Math.sin(17 * y + 2.6 * Math.sin(angle * 4.1)) * Math.cos(3 * angle - 8 * y)
    const center = contour(y, angle)
    const n = surfaceNormal(y, angle)
    const side = contour(y, angle + .003).sub(contour(y, angle - .003)).normalize()
    const vertical = n.clone().cross(side).normalize()
    const tailSweep = Math.sin(angle) * lerp(.36, .89, head)
    const drift = vertical.clone().multiplyScalar(lerp(-1, -.12, crown))
      .addScaledVector(side, tailSweep + (random() - .5) * .32 + breast * (.38 * tuft + .16 * Math.sin(i * 1.83)))
      .normalize()
    const swept = smooth(1.17, 1.31, y) * smooth(-.20, .92, Math.cos(angle))
    if (swept > 0) {
      const featherFlow = v(0, lerp(.70, -.18, crown), -1)
      featherFlow.addScaledVector(n, -featherFlow.dot(n)).normalize()
      drift.lerp(featherFlow, swept * .91).normalize()
    }
    const across = drift.clone().cross(n).normalize()
    const orbitalDistance = Math.hypot((y - 1.259) / .070, (Math.cos(angle) - Math.cos(1.085)) / .19)
    const orbital = head * (1 - smooth(.54, 1.23, orbitalDistance))
    const length = lerp(.149, .076, head) * lerp(.67, 1.44, random()) * (1 - .22 * swept - .32 * orbital)
    const width = length * lerp(.092, .148, random()) * (1 - breast * (.26 + .14 * tuft))
    const tint = featherTint(y, angle, random())
    const vertices = feathers.positions.length / 3
    const lift = lerp(.0040, .0016, head) * lerp(.45, 1.24, random()) * (1 - .55 * orbital)
    const crease = .002 * (random() - .5)
    for (let s = 0; s <= 5; s++) {
      const t = s / 5
      const outline = .012 + .988 * Math.pow(Math.sin(Math.PI * Math.pow(t, .83)), .85)
      for (let k = 0; k <= 4; k++) {
        const u = k / 4
        const x = 2 * u - 1
        const d = length * (t - .36) * (1 + breast * (.13 + .25 * tuft))
        const arch = lift * Math.sin(Math.PI * t) * (1 - .56 * x * x) + crease * x
        const bend = d * d * lerp(1.78, 2.75, head)
        const p = center.clone().addScaledVector(drift, d)
          .addScaledVector(across, width * outline * x)
          .addScaledVector(n, arch * (1 - .62 * breast) - bend + .0035 - .0021 * orbital - .0027 * breast)
        if (p.z > .42) {
          const gape = smooth(.42, .475, p.z) * (1 - smooth(.043, .077, Math.abs(p.x)))
            * (1 - smooth(.038, .072, Math.abs(p.y - 1.181)))
          p.addScaledVector(n, -.011 * gape)
        }
        const light = .985 + .060 * Math.sin(Math.PI * t) - .033 * Math.abs(x)
        feathers.vertex(p, tint.clone().multiplyScalar(light), u, t)
        if (s && k) {
          const at = vertices + 5 * s + k
          feathers.quad(at - 6, at - 5, at, at - 1)
        }
      }
    }
    // Fine separated barbs soften the ends of the overlapping breast feathers.
    if (breast > .025) {
      for (let barb = 0; barb < 5; barb++) {
        const noise = Math.sin(3.71 * i + 5.87 * barb)
        const start = feathers.positions.length / 3
        const offset = (barb - 2 + noise * .36) * .32
        for (let j = 0; j <= 5; j++) {
          const t = j / 5
          const d = length * (-.14 + t * (.77 + .14 * noise)) * (1 + .30 * tuft)
          const edge = center.clone().addScaledVector(drift, d)
            .addScaledVector(across, width * (offset * (1 - .48 * t) + .22 * noise * t * t))
            .addScaledVector(n, .0034 + breast * (.003 + .006 * t * t) - 1.70 * d * d)
          const halfWidth = breast * (.0014 + .00045 * noise) * (1 - .94 * t * t)
          const shade = tint.clone().multiplyScalar(1.025 + .065 * noise + .07 * t)
          feathers.vertex(edge.clone().addScaledVector(across, -halfWidth), shade, .25, t)
          feathers.vertex(edge.addScaledVector(across, halfWidth), shade, .75, t)
          if (j) {
            const at = start + j * 2
            feathers.quad(at - 2, at - 1, at + 1, at)
          }
        }
      }
    }
  }
  return feathers.geometry()
}

function feather(surface, from, to, upward, width, tint, dark, bend, bias = .05, flight = null) {
  const delta = to.clone().sub(from)
  const lateral = delta.clone().cross(upward).normalize()
  const rows = 12
  const columns = 10
  const start = surface.positions.length / 3
  for (let j = 0; j <= rows; j++) {
    const t = j / rows
    const taper = Math.pow(Math.sin(Math.PI * Math.pow(t, .7)), .51)
    const shape = flight
      ? .014 + .986 * smooth(0, flight.shoulder, t) * (1 - smooth(flight.tip, 1, t))
      : .01 + .99 * taper
    const sweep = flight ? Math.sin(Math.PI * t) * flight.sweep : 0
    for (let i = 0; i <= columns; i++) {
      const u = i / columns
      const x = (u * 2 - 1) * (u < .5 ? 1 - bias : 1 + bias)
      const dome = bend * (Math.sin(Math.PI * t) * (1.15 - .62 * x * x) + .30 * t * t)
      const p = from.clone().addScaledVector(delta, t)
        .addScaledVector(lateral, width * (shape * x + .17 * t * t) + sweep)
        .addScaledVector(upward, dome)
      const middle = (1 - smooth(.52, 1, Math.abs(x))) * smooth(.12, .48, t)
      const shade = tint.clone().lerp(dark, middle * .76).multiplyScalar(.88 + .17 * smooth(0, .65, t))
      surface.vertex(p, shade, u, t)
      if (i && j) {
        const at = start + (columns + 1) * j + i
        surface.quad(at - columns - 2, at - columns - 1, at, at - 1)
      }
    }
  }
}

function wingPoint(span, chord, lift, open) {
  if (open) return v(.040 + 1.39 * span, .016 + .14 * span - .28 * chord + lift, .080 - .24 * span - chord * .53)
  return v(.092 + .064 * Math.sin(span * Math.PI) - .169 * span * span + lift,
    .115 - .394 * span - chord * .249,
    .100 - .97 * span - chord * .116)
}

function createWing(side, material, random) {
  const rest = new Surface()
  const extended = new Surface()
  const add = (foldStart, foldEnd, openStart, openEnd, width, tint, inner, bend, bias = .08, flight = null) => {
    feather(rest, wingPoint(...foldStart, false), wingPoint(...foldEnd, false),
      v(1, 0, 0), width * .71, tint, inner, bend, bias)
    feather(extended, wingPoint(...openStart, true), wingPoint(...openEnd, true),
      v(0, 1, -.42).normalize(), flight?.width ?? width, tint, inner, flight?.camber ?? bend, flight?.bias ?? bias, flight)
  }
  // The wing core stays inside the covert layers and connects them at the shoulder.
  const addWingBase = (surface, open) => {
    const gold = color(0xe8b936)
    const shadow = color(0x987641)
    const samples = 22
    const start = surface.positions.length / 3
    for (let j = 0; j <= samples; j++) {
      const span = j / samples
      const chordScale = Math.pow(Math.sin(Math.PI * lerp(.23, .9999, span)), .75)
      for (let i = 0; i <= samples; i++) {
        const chord = i / samples
        const point = open
          ? wingPoint(span * .86 - .074 + .044 * Math.pow(2 * chord - 1, 2),
            -.012 + chord * chordScale * .77, .040 + Math.sin(chord * Math.PI) * .016, true)
          : wingPoint(span * .88 - .064, -.125 + chord * chordScale * .96,
            -.020 + Math.sin(chord * Math.PI) * .046, false)
        if (!open) point.x -= .137
        const tint = gold.clone().lerp(shadow, smooth(.21, .95, chord) * smooth(.22, .73, span))
        surface.vertex(point, tint, 2 + chord, span)
        if (i && j) {
          const at = start + j * (samples + 1) + i
          surface.quad(at - samples - 2, at - samples - 1, at, at - 1)
        }
      }
    }
  }
  addWingBase(rest, false)
  addWingBase(extended, true)
  const warm = color(0xc3a359)
  const deep = color(0x413b2b)
  const butter = color(0xf1be33)
  const olive = color(0x7b622b)
  // The inner primaries form one continuous vane. Only the longest outer tips open into slots.
  const primaryPlan = [
    // Root span, root chord, tip span, tip chord, half width, shaft sweep, tip taper
    [.38, .32, .45, 1.18, .089, -.011, .69],
    [.43, .29, .53, 1.19, .092, -.012, .71],
    [.47, .29, .602, 1.16, .083, -.019, .73],
    [.51, .27, .682, 1.10, .080, -.020, .74],
    [.54, .23, .753, 1.033, .076, -.026, .75],
    [.58, .20, .823, .947, .072, -.030, .75],
    [.62, .18, .891, .843, .071, -.029, .76],
    [.65, .15, .941, .722, .066, -.031, .75],
    [.69, .12, .991, .567, .066, -.034, .73],
    [.72, .08, 1.034, .367, .060, -.032, .73],
    [.74, .05, 1.065, .150, .050, -.030, .72],
    [.76, .025, 1.076, -.063, .041, -.024, .70],
  ]
  for (let i = 0; i < 12; i++) {
    const t = i / 11
    const f = .34 + .32 * t
    const [rootSpan, rootChord, tipSpan, tipChord, width, sweep, tip] = primaryPlan[i]
    add([f, .24 - .14 * t, -.020 + .010 * t], [.68 + .39 * t, .85 - .58 * t, .006 + .021 * t],
      [rootSpan, rootChord, -.008 - .014 * t],
      [tipSpan, tipChord, -.031 + .035 * t + .080 * smooth(.58, 1, t)],
      lerp(.090, .055, t), warm.clone().multiplyScalar(lerp(.77, 1.0, random())), deep, .016, .25,
      { width, sweep, tip, shoulder: .31, camber: .019, bias: .24 + .17 * t })
  }
  const secondaryTips = [.115, .149, .194, .227, .277, .317, .362, .407, .438, .485]
  const secondaryChords = [.75, .84, .89, .94, .98, 1.025, 1.042, 1.06, 1.073, 1.052]
  for (let i = 0; i < 10; i++) {
    const t = i / 9
    const tip = secondaryTips[i]
    add([.145 + .38 * t, .12 + .27 * t, .013], [.41 + .34 * t, .82 - .60 * t, .023],
      [tip - .063 - .042 * t, .16 + .16 * t, .005 + .018 * t],
      [tip, secondaryChords[i], -.023 + .007 * Math.sin(i * 1.9)],
      .062 + random() * .02, butter.clone().multiplyScalar(.86 + .19 * random()), olive, .018, .18,
      { width: .066 + .011 * t + .005 * Math.sin(i * 1.8), sweep: -.012 - .008 * t,
        tip: .72 + .09 * t, shoulder: .30, camber: .020, bias: .15 })
  }
  for (let i = 0; i < 14; i++) {
    const t = i / 13
    add([.012 + .36 * t, .06 + .55 * t, .027], [.27 + .35 * t, .66 - .29 * t, .033],
      [.007 + .57 * t + .009 * Math.sin(i * 2.1), -.022 + .065 * t, .030],
      [.092 + .65 * t + .014 * Math.sin(i * 1.7), .60 - .21 * t + .032 * Math.cos(i * 1.3), .042],
      .041 + random() * .023, butter.clone().multiplyScalar(.9 + .15 * random()), warm, .020, .08,
      { width: .045 + .017 * Math.sin(t * Math.PI), sweep: -.008 - .011 * t,
        tip: .63 + .06 * t, shoulder: .29, camber: .018, bias: .14 })
  }
  for (let i = 0; i < 42; i++) {
    const t = random()
    const row = random()
    add([.025 + .29 * t, -.03 + .58 * row, .041], [.15 + .30 * t, .22 + .58 * row, .048],
      [.018 + .62 * t, -.044 + .30 * row, .045], [.054 + .67 * t, .129 + .28 * row, .051],
      .020 + random() * .028, butter.clone().multiplyScalar(.89 + .20 * random()), warm, .013)
  }
  // The underwing has its own staggered covert rows. They tuck into the shoulder when folded.
  const stowed = v(0, 0, 0)
  const lowerNormal = v(0, -1, .42).normalize()
  const honey = color(0xcda44b)
  const lining = color(0xe3bf5c)
  for (let row = 0; row < 3; row++) {
    const count = 17 - row * 2
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1)
      const span = .69 * t + .024 * row + .007 * Math.sin(i * 2.3 + row)
      const rootChord = -.050 + .145 * row + .021 * Math.sin(i * 1.8 + row)
      const tipChord = rootChord + .215 + .079 * row - .052 * t
      const tint = lining.clone().lerp(honey, .16 + .15 * row + .19 * t + .07 * Math.cos(i * 2.4))
      const flight = { sweep: -.008 - .013 * t, shoulder: .29, tip: .70 - .05 * t }
      feather(rest, stowed, stowed, stowed, 0, tint, warm, 0)
      feather(extended, wingPoint(span - .048, rootChord, -.017 + .008 * row, true),
        wingPoint(span + .006 + .062 * t, tipChord, -.028 + .010 * row, true), lowerNormal,
        .036 + .011 * row + .005 * Math.sin(i * 2.0), tint, warm, .015, .14, flight)
    }
  }
  const geometry = rest.geometry()
  const extendedGeometry = extended.geometry()
  geometry.morphAttributes.position = [extendedGeometry.getAttribute('position')]
  geometry.morphAttributes.normal = [extendedGeometry.getAttribute('normal')]
  const mesh = new THREE.Mesh(geometry, material)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  const pivot = new THREE.Group()
  pivot.position.set(side * .234, .873, .108)
  pivot.scale.x = side
  pivot.add(mesh)
  return { pivot, mesh, side }
}

function makeTail(material) {
  const surface = new Surface()
  const from = color(0xd5ad40)
  const dark = color(0x79612a)
  for (let i = -3; i <= 3; i++) {
    feather(surface, v(i * .025, .024 + .007 * (3 - Math.abs(i)), .041),
      v(i * .046, -.285 + .018 * Math.abs(i), -.835 + .021 * Math.abs(i)),
      v(0, 1, .1), .051 + (3 - Math.abs(i)) * .005,
      from.clone().multiplyScalar(1 + .036 * i), dark, .03, i * .075)
  }
  for (let i = -2; i <= 2; i++) {
    feather(surface, v(i * .043, .050 + .014 * (2 - Math.abs(i)), .113),
      v(i * .047, -.096, -.46 + .046 * Math.abs(i)),
      v(0, 1, 0), .075, color(0xe9bb35), from, .032)
  }
  const mesh = new THREE.Mesh(surface.geometry(), material)
  mesh.castShadow = true
  mesh.receiveShadow = true
  const pivot = new THREE.Group()
  pivot.position.set(0, .539, -.447)
  pivot.add(mesh)
  return pivot
}

const horn = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: .61, specularIntensity: .24 })
const keratin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .74 })
const orbitalSkin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .89, side: THREE.DoubleSide })
const cornea = new THREE.MeshPhysicalMaterial({
  vertexColors: true, roughness: .115, ior: 1.40, specularIntensity: .80, envMapIntensity: 1.17,
  clearcoat: .38, clearcoatRoughness: .14, side: THREE.DoubleSide,
})
const nostril = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .98, side: THREE.DoubleSide })

const billSections = [
  // Depth, half width, gape, upper rise, lower depth.
  [.443, .078, 1.180, .062, .052],
  [.484, .073, 1.179, .070, .047],
  [.516, .060, 1.173, .052, .035],
  [.551, .043, 1.162, .034, .023],
  [.581, .025, 1.149, .019, .011],
  [.598, .012, 1.142, .011, .004],
  [.604, .007, 1.139, .007, .0025],
  [.607, .0035, 1.137, .0035, .0012],
  [.6078, .0003, 1.136, .001, .0004],
]
const billOutline = new THREE.CatmullRomCurve3(billSections.map(r => v(r[0], r[1], r[2])))
const billHeights = new THREE.SplineCurve(billSections.map(r => new THREE.Vector2(r[3], r[4])))

function billPoint(along, across, upper) {
  const { x: z, y: width, z: y } = billOutline.getPoint(along)
  const { x: rise, y: depth } = billHeights.getPoint(along)
  const angle = across * Math.PI
  const arch = Math.pow(Math.max(0, Math.sin(angle)), .83)
  const x = Math.cos(angle) * width
  if (upper) return v(x, y + arch * rise, z)
  const tip = smooth(.84, 1, along)
  return v(x * lerp(.982, .91, tip), y - lerp(.0022, .0003, tip) - arch * depth, z - .003 * tip)
}

function billGeometry(upper) {
  const surface = new Surface()
  const detail = 28
  const blush = color(upper ? 0xab8a7c : 0xa8867d)
  const hornGray = color(upper ? 0x9d9495 : 0x847a7d)
  const tip = color(0x514c51)
  const ridge = color(0xe2cab5)
  const segments = 36
  for (let j = 0; j <= segments; j++) {
    const along = j / segments
    for (let i = 0; i <= detail; i++) {
      const t = i / detail
      const cap = Math.sin(Math.PI * t)
      const tint = blush.clone().lerp(hornGray, smooth(.22, .79, along))
      if (upper) tint.lerp(ridge, .72 * Math.pow(cap, 3) * (1 - smooth(.62, .96, along)))
      tint.lerp(tip, .62 * smooth(.52, 1, along))
        .multiplyScalar(.92 + .08 * cap + .014 * Math.cos(t * 74 + along * 5))
      surface.vertex(billPoint(along, t, upper), tint, t, along)
      if (j && i) {
        const at = (detail + 1) * j + i
        if (upper) surface.quad(at - detail - 2, at - detail - 1, at, at - 1)
        else surface.quad(at - detail - 2, at - 1, at, at - detail - 1)
      }
    }
  }
  return surface.geometry()
}

function tube(points, widthAt, tintAt, steps = 22, sides = 9) {
  const path = new THREE.CatmullRomCurve3(points)
  const frames = path.computeFrenetFrames(steps, false)
  const surface = new Surface()
  for (let j = 0; j <= steps; j++) {
    const t = j / steps
    const c = path.getPointAt(t)
    const r = widthAt(t)
    for (let i = 0; i <= sides; i++) {
      const angle = TAU * i / sides
      const p = c.clone().addScaledVector(frames.normals[j], Math.cos(angle) * r)
        .addScaledVector(frames.binormals[j], Math.sin(angle) * r)
      surface.vertex(p, tintAt(t, angle), i / sides, t)
      if (j && i) {
        const at = (sides + 1) * j + i
        surface.quad(at - sides - 2, at - sides - 1, at, at - 1)
      }
    }
  }
  const mesh = new THREE.Mesh(surface.geometry(), keratin)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function makeFeet(group) {
  const feet = []
  const skin = color(0x9c7357)
  const bone = color(0xc29979)
  const claw = color(0x5d4a40)
  const legColor = (t, angle) => skin.clone().lerp(bone, .23 + .14 * Math.cos(angle) + .09 * Math.sin(t * TAU * 17))
  for (const sign of [-1, 1]) {
    const foot = new THREE.Group()
    const x = .15 * sign
    group.add(foot)
    foot.position.x = x
    const ankleAngle = -.16 + sign * .035
    const ankle = stemContact(x, ankleAngle, .014)
    ankle.x -= x
    foot.add(tube([v(sign * .034, .303, -.172), v(sign * .016, .197, -.106), ankle],
      t => lerp(.027, .018, smooth(0, .92, t)) + .004 * smooth(.82, 1, t),
      legColor, 38, 10))
    // Three forward toes oppose the hallux. Each follows its own patch of bark.
    for (const [splay, tipAngle, thickness] of [
      [-.052, 2.20, .013], [.004, 2.76, .015], [.063, 2.42, .013], [.024, -2.83, .016],
    ]) {
      const points = []
      const nail = .73
      const radiusAt = t => {
        const pad = .0014 * Math.sin(t * Math.PI * 3 / nail) ** 4
        return t < nail ? lerp(thickness, .0085, t / nail) + pad
          : lerp(.0085, .00055, (t - nail) / (1 - nail))
      }
      for (let i = 0; i <= 24; i++) {
        const t = i / 24
        const offset = sign * splay * (.1 + .9 * Math.sin(t * Math.PI * .53))
        const angle = lerp(ankleAngle, tipAngle + .055 * sign, t)
        const arch = .005 * Math.sin(Math.PI * smooth(nail, 1, t))
        const point = stemContact(x + offset, angle, radiusAt(t) * .84 + arch)
        point.x -= x
        points.push(point)
      }
      foot.add(tube(points, radiusAt, (t, angle) =>
        legColor(t, angle).lerp(claw, smooth(nail - .02, nail + .07, t)), 54, 10))
    }
    feet.push({ foot, x })
  }
  return feet
}

function makeEye(parent, sign) {
  const y = 1.259
  const angle = sign * 1.085
  const point = (u, w, lift) => {
    const h = y + .037 * w + .003 * u
    const a = angle + sign * .168 * u
    return contour(h, a).addScaledVector(surfaceNormal(h, a), lift)
  }
  const corneaLift = r => .006 + .0121 * Math.pow(Math.max(0, 1 - r * r), .58)

  const pupil = color(0x0a0908)
  const iris = color(0x211b13)
  const limbus = color(0x100e0b)
  const olive = color(0x715a2b)
  const feather = featherTint(y, angle).multiplyScalar(.93)
  const disk = (rim) => {
    const surface = new Surface()
    const steps = rim ? 6 : 12
    const slices = 34
    for (let j = 0; j <= steps; j++) {
      const t = j / steps
      const r = rim ? lerp(.98, 1.18, t) : t
      for (let i = 0; i <= slices; i++) {
        const a = TAU * i / slices
        const u = r * Math.cos(a)
        const w = r * Math.sin(a)
        const tint = rim
          ? limbus.clone().lerp(olive, smooth(0, .30, t)).lerp(feather, smooth(.43, 1, t))
          : pupil.clone().lerp(iris, smooth(.66, .88, r)).lerp(limbus, smooth(.90, 1, r))
        const lift = rim ? lerp(.0062, .0022, t) : corneaLift(r)
        surface.vertex(point(u, w, lift), tint, i / slices, t)
        if (i && j) {
          const at = j * (slices + 1) + i
          surface.quad(at - slices - 2, at - slices - 1, at, at - 1)
        }
      }
    }
    return new THREE.Mesh(surface.geometry(), rim ? orbitalSkin : cornea)
  }
  parent.add(disk(true), disk(false))

  const lidPose = (closed) => {
    const surface = new Surface()
    const columns = 28
    const rows = 9
    for (let j = 0; j <= rows; j++) {
      const t = j / rows
      for (let i = 0; i <= columns; i++) {
        const u = 2 * i / columns - 1
        const arch = Math.sqrt(Math.max(0, 1 - u * u))
        const w = arch * lerp(1.015, closed ? -1.04 : .925, t)
        const tint = feather.clone().lerp(olive, .78 * smooth(.77, 1, t))
        surface.vertex(point(u, w, corneaLift(Math.hypot(u, w)) + .0011), tint, i / columns, t)
        if (i && j) {
          const at = j * (columns + 1) + i
          surface.quad(at - columns - 2, at - columns - 1, at, at - 1)
        }
      }
    }
    return surface.geometry()
  }
  const open = lidPose(false)
  const closed = lidPose(true)
  open.morphAttributes.position = [closed.getAttribute('position')]
  open.morphAttributes.normal = [closed.getAttribute('normal')]
  const blink = new THREE.Mesh(open, orbitalSkin)
  parent.add(blink)
  return blink
}

function makeNostril(sign) {
  const surface = new Surface()
  const rings = 4
  const segments = 22
  const center = color(0x45403e)
  const border = color(0xa29186)
  for (let j = 0; j <= rings; j++) {
    const r = j / rings
    for (let i = 0; i <= segments; i++) {
      const a = TAU * i / segments
      const along = .31 + Math.cos(a) * .037 * r
      const across = .240 + (Math.sin(a) * .026 + Math.cos(a) * .009) * r
      const u = sign === 1 ? across : 1 - across
      const p = billPoint(along, u, true)
      const side = billPoint(along, u + .001, true).sub(p)
      const length = billPoint(along + .001, u, true).sub(p)
      p.addScaledVector(side.cross(length).normalize(), .00065)
      surface.vertex(p, center.clone().lerp(border, smooth(.46, 1, r)), i / segments, r)
      if (i && j) {
        const at = j * (segments + 1) + i
        surface.quad(at - segments - 2, at - segments - 1, at, at - 1)
      }
    }
  }
  return new THREE.Mesh(surface.geometry(), nostril)
}

function facialDetails(parent) {
  for (const upper of [true, false]) {
    const bill = new THREE.Mesh(billGeometry(upper), horn)
    bill.castShadow = true
    bill.receiveShadow = true
    parent.add(bill)
  }

  const seam = color(0x51443f)
  for (const sign of [-1, 1]) {
    const across = sign === 1 ? 0 : 1
    const margin = []
    for (let i = 0; i <= 12; i++) {
      const along = lerp(.19, .98, i / 12)
      const p = billPoint(along, across, true).lerp(billPoint(along, across, false), .48)
      p.x -= sign * .00075
      margin.push(p)
    }
    parent.add(tube(margin, t => .0011 + .0006 * Math.sin(Math.PI * t), () => seam, 24, 7))
    parent.add(makeNostril(sign))
  }
  return [-1, 1].map(sign => makeEye(parent, sign))
}

export function createCanary() {
  const random = randomSource(289613)
  const group = new THREE.Group()
  group.name = 'Canary'
  const body = new THREE.Group()
  const trunk = new THREE.Bone()
  const head = new THREE.Bone()
  head.position.set(0, 1.066, .194)
  trunk.add(head)
  body.add(trunk)
  body.updateMatrixWorld(true)
  const skeleton = new THREE.Skeleton([trunk, head])

  const feathers = plumageMaterial({ amount: .36, frequency: 22, sheen: .21 })
  const chest = plumageMaterial({ amount: .105, frequency: 248, sheen: .17 })
  const flights = plumageMaterial({ amount: .33, frequency: 47, sheen: .24 })
  body.add(applyHeadSkin(torsoGeometry(), skeleton)(chest))
  body.add(applyHeadSkin(mantleGeometry(random), skeleton)(feathers))

  const features = new THREE.Group()
  features.position.copy(head.position).negate()
  head.add(features)
  const eyes = facialDetails(features)

  const wings = [-1, 1].map(side => createWing(side, flights, random))
  for (const wing of wings) body.add(wing.pivot)
  const tailPivot = makeTail(flights)
  body.add(tailPivot)
  group.add(body)
  const feet = makeFeet(group)

  const pose = ({ flap = 0, spread = 0, wingSweep = 0, wingTwist = 0, crouch = 0,
    headYaw = 0, headShake = 0, bodyShake = 0, breath = 0, grip = 1, tail = 0, blink = 0 } = {}) => {
    const fold = clamp(spread, 0, 1)
    body.rotation.z = bodyShake
    body.position.y = -.078 + breath * .012 - crouch
    body.scale.set(1 + breath * .009, 1, 1 + breath * .017)
    head.rotation.set(headShake * .26, headYaw + headShake, headShake * .18)
    tailPivot.rotation.x = tail - .085 + .20 * fold
    tailPivot.rotation.y = -bodyShake * 1.2
    tailPivot.scale.x = 1 + .31 * fold
    for (const wing of wings) {
      wing.mesh.morphTargetInfluences[0] = fold
      wing.pivot.position.x = wing.side * lerp(.157, .234, fold)
      wing.pivot.rotation.x = wingTwist * fold
      wing.pivot.rotation.z = wing.side * flap * fold
      wing.pivot.rotation.y = wing.side * ((-.085 + wingSweep) * fold + bodyShake * .22)
    }
    for (const lid of eyes) lid.morphTargetInfluences[0] = clamp(blink, 0, 1)
    for (const { foot, x } of feet) {
      const tuck = 1 - clamp(grip, 0, 1)
      foot.position.set(x * (1 - .22 * tuck), .25 * tuck, -.08 * tuck)
      foot.rotation.x = -.72 * tuck
    }
  }
  pose()
  return { group, pose }
}

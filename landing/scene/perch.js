import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;
const mix = THREE.MathUtils.lerp;
const smoothstep = THREE.MathUtils.smoothstep;

function stem(x) {
  const s = Math.sign(x);
  const distance = Math.abs(x);
  const bend = smoothstep(distance, 0.19, 0.96);
  const y = bend * (0.039 * Math.sin(x * 3.13) - 0.032 * x - 0.024 * distance ** 1.6);
  const z = bend * (0.061 * Math.sin(x * 2.25) + 0.045 * s * distance ** 1.2);
  const taper = mix(0.055, 0.114, (x + 2.2) / 4.6);
  const swelling = 0.011 * Math.exp(-((x + 1.10) ** 2) / 0.10)
    + 0.023 * Math.exp(-((x - 1.30) ** 2) / 0.08)
    + 0.005 * Math.sin(x * 7.2);
  return { y, z, radius: mix(0.082, taper + swelling, bend) };
}

function makeStub(x, direction, length, base, tip, seed) {
  const original = stem(x);
  const start = new THREE.Vector3(x, original.y, original.z);
  const axis = new THREE.Vector3(...direction).normalize();
  const cross = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(0, 0, 1)).normalize();
  const up = new THREE.Vector3().crossVectors(axis, cross);
  return { start, axis, cross, up, length, base, tip, seed };
}

const stubs = [
  makeStub(-1.13, [-0.49, 0.86, -0.24], 0.235, 0.062, 0.028, 1.4),
  makeStub(-1.72, [0.33, -0.66, 0.55], 0.142, 0.047, 0.018, 3.6),
  makeStub(1.30, [-0.24, 0.94, 0.20], 0.270, 0.076, 0.038, 7.2),
];

function barkRelief(axis, across, up, radius) {
  const theta = Math.atan2(up, across);
  const warp = 0.43 * Math.sin(3 * theta + axis * 6.2) + 0.47 * Math.sin(axis * 12.6);
  const groove = Math.sin(theta * 11 + warp + axis * 1.8);
  const ridge = Math.sin(theta * 17 + 0.85 * Math.sin(axis * 8.3 + theta * 5));
  const flakes = Math.sin(axis * 33 + theta * 7) * Math.sin(axis * 17 - theta * 13);
  const root = Math.sin(theta * 3 + axis * 4.1) + 0.34 * Math.sin(theta * 5 - axis * 6.3);
  return radius * (0.053 * root + 0.056 * ridge - 0.088 * Math.max(groove, 0) ** 5 + 0.048 * flakes);
}

function crossSection(axial, across, up, radius) {
  const distance = Math.sqrt(across ** 2 + up ** 2);
  if (Math.abs(distance - radius) > 0.028) return distance - radius;
  return distance - radius - barkRelief(axial, across, up, radius);
}

// Contact point on the main stem, measured around its cross-section from the top.
export function stemContact(x, angle, clearance) {
  const section = stem(x);
  const y = Math.cos(angle);
  const z = Math.sin(angle);
  // A fleshy pad spans narrow grooves and bears its weight on the nearby ridges.
  let relief = 0;
  for (const offset of [-.22, -.11, 0, .11, .22]) {
    relief += barkRelief(x, Math.cos(angle + offset), Math.sin(angle + offset), section.radius);
  }
  const radius = section.radius + relief / 5 + clearance;
  return new THREE.Vector3(x, section.y + y * radius, section.z + z * radius);
}

function stemEnds(x, across, up) {
  const left = -2.22 - x + 0.29 * across - 0.25 * up
    + 0.012 * Math.sin(across * 110 + up * 53);
  const right = x - 2.31 + 0.30 * up + 0.34 * across;
  return Math.max(left, right);
}

function stubCoordinates(stub, x, y, z) {
  const dx = x - stub.start.x;
  const dy = y - stub.start.y;
  const dz = z - stub.start.z;
  const along = dx * stub.axis.x + dy * stub.axis.y + dz * stub.axis.z;
  const across = dx * stub.cross.x + dy * stub.cross.y + dz * stub.cross.z;
  const up = dx * stub.up.x + dy * stub.up.y + dz * stub.up.z;
  const bend = 0.12 * along * (along / stub.length);
  return { along, across: across - bend, up };
}

function stubDistances(stub, along, across, up) {
  const cap = along - stub.length + 0.38 * up + 0.34 * across
    + 0.008 * Math.sin(up * 115 + across * 48);
  const taper = mix(stub.base, stub.tip, clamp(along / stub.length, 0, 1) ** 0.72);
  const bark = crossSection(stub.seed + along, across, up, taper);
  return { cap, bark, surface: Math.max(cap, bark, -along - 0.024) };
}

function smoothUnion(a, b, radius) {
  const distance = Math.max(radius - Math.abs(a - b), 0) / radius;
  return Math.min(a, b) - distance ** 2 * radius * 0.25;
}

function crookSection(y) {
  const depth = -y - 0.106;
  const curve = Math.exp(-Math.max(depth, -0.08) * 4.9);
  const x = 2.13 + 0.45 * (1 - curve) + 0.030 * Math.sin(depth * 6.9);
  const z = 0.066 + 0.085 * Math.sin(depth * 2.7) - 0.026 * depth;
  const slope = 0.45 * 4.9 * curve + 0.207 * Math.cos(depth * 6.9);
  const radius = 0.106 + 0.027 * smoothstep(depth, 0.08, 0.7)
    + 0.048 * smoothstep(depth, 0.76, 1.06);
  return { depth, x, z, radius, correction: 1 / Math.sqrt(1 + slope * slope) };
}

// A signed field keeps the forks joined to the parent branch as one surface.
function sampleField(x, y, z, section, nearby, crook) {
  const across = y - section.y;
  const up = z - section.z;
  let distance = Math.max(crossSection(x, across, up, section.radius), stemEnds(x, across, up));
  for (const stub of nearby) {
    const { along, across, up } = stubCoordinates(stub, x, y, z);
    distance = smoothUnion(distance, stubDistances(stub, along, across, up).surface, 0.042);
  }
  if (x > 1.71 && y < 0.02) {
    const across = (x - crook.x) * crook.correction;
    const up = z - crook.z;
    const wall = crossSection(2.15 + crook.depth, across, up, crook.radius);
    const support = Math.max(wall, -crook.depth, crook.depth - 1.055);
    distance = smoothUnion(distance, support, 0.061);
  }
  return distance;
}

const gridOrigin = [-2.34, -1.21, -0.36];
const gridSpacing = [0.015, 0.009, 0.009];
const gridSize = [356, 182, 85];
const corners = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];
const edges = [
  [0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3],
  [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7],
];

function materialCoordinates(x, y, z) {
  const section = stem(x);
  const across = y - section.y;
  const up = z - section.z;
  const bark = crossSection(x, across, up, section.radius);
  const cap = stemEnds(x, across, up);
  let nearest = Math.max(bark, cap);
  let sample = [x, across, up, smoothstep(cap - bark, -0.010, 0.012)];
  for (const stub of stubs) {
    const { along, across, up } = stubCoordinates(stub, x, y, z);
    const distances = stubDistances(stub, along, across, up);
    if (distances.surface < nearest) {
      nearest = distances.surface;
      sample = [along + stub.seed, across, up, smoothstep(distances.cap - distances.bark, -0.007, 0.012)];
    }
  }
  if (x > 1.71 && y < 0.02) {
    const crook = crookSection(y);
    const across = (x - crook.x) * crook.correction;
    const up = z - crook.z;
    const wall = crossSection(2.15 + crook.depth, across, up, crook.radius);
    const support = Math.max(wall, -crook.depth, crook.depth - 1.055);
    if (support < nearest) {
      sample = [2.15 + crook.depth, across, up, 0];
    }
  }
  return sample;
}

function buildGeometry() {
  const [width, height, depth] = gridSize;
  const plane = width * height;
  const field = new Float32Array(plane * depth).fill(1);
  const vertexIds = new Int32Array(field.length).fill(-1);
  const positions = [];
  const grain = [];
  const indices = [];
  const cornerOffsets = [0, 1, width, width + 1, plane, plane + 1, plane + width, plane + width + 1];
  const yPositions = Array.from({ length: height }, (_, j) => gridOrigin[1] + j * gridSpacing[1]);
  const crookSections = yPositions.map(crookSection);

  for (let i = 0; i < width; i++) {
    const x = gridOrigin[0] + i * gridSpacing[0];
    const section = stem(x);
    const nearby = stubs.filter(({ start }) => Math.abs(start.x - x) < 0.39);
    for (let k = 0; k < depth; k++) {
      const z = gridOrigin[2] + k * gridSpacing[2];
      for (let j = 0; j < height; j++) {
        const y = yPositions[j];
        if (Math.abs(y - section.y) > 0.3 && (x < 1.71 || y > 0.02)) continue;
        field[k * plane + j * width + i] = sampleField(x, y, z, section, nearby, crookSections[j]);
      }
    }
  }

  const addQuad = (a, b, c, d, positive) => {
    if (positive) indices.push(a, b, c, a, c, d);
    else indices.push(a, c, b, a, d, c);
  };

  for (let k = 1; k < depth - 1; k++) {
    for (let j = 1; j < height - 1; j++) {
      for (let i = 1; i < width - 1; i++) {
        const offset = k * plane + j * width + i;
        const inside = field[offset] < 0;
        let crossing = false;
        for (let corner = 1; corner < 8; corner++) {
          if ((field[offset + cornerOffsets[corner]] < 0) !== inside) {
            crossing = true;
            break;
          }
        }
        if (!crossing) continue;

        let px = 0;
        let py = 0;
        let pz = 0;
        let intersections = 0;
        for (const [first, second] of edges) {
          const a = field[offset + cornerOffsets[first]];
          const b = field[offset + cornerOffsets[second]];
          if ((a < 0) === (b < 0)) continue;
          const t = a / (a - b);
          px += mix(corners[first][0], corners[second][0], t);
          py += mix(corners[first][1], corners[second][1], t);
          pz += mix(corners[first][2], corners[second][2], t);
          intersections++;
        }

        const x = gridOrigin[0] + (i + px / intersections) * gridSpacing[0];
        const y = gridOrigin[1] + (j + py / intersections) * gridSpacing[1];
        const z = gridOrigin[2] + (k + pz / intersections) * gridSpacing[2];
        const current = positions.length / 3;
        vertexIds[offset] = current;
        positions.push(x, y, z);
        grain.push(...materialCoordinates(x, y, z));

        // The other three cells sharing each crossing edge were visited earlier.
        if ((field[offset + 1] < 0) !== inside) {
          addQuad(current, vertexIds[offset - width], vertexIds[offset - width - plane], vertexIds[offset - plane], inside);
        }
        if ((field[offset + width] < 0) !== inside) {
          addQuad(current, vertexIds[offset - plane], vertexIds[offset - plane - 1], vertexIds[offset - 1], inside);
        }
        if ((field[offset + plane] < 0) !== inside) {
          addQuad(current, vertexIds[offset - 1], vertexIds[offset - 1 - width], vertexIds[offset - width], inside);
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('woodGrain', new THREE.Float32BufferAttribute(grain, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function buildMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.91 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute vec4 woodGrain; varying vec4 vWoodGrain;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWoodGrain = woodGrain;');

    shader.fragmentShader = `
      varying vec4 vWoodGrain;

      float woodHash(vec3 p) {
        p = fract(p * 0.3183099 + vec3(0.13, 0.41, 0.73));
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float woodNoise(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        vec3 s = f * f * (3.0 - 2.0 * f);
        vec4 lower = vec4(woodHash(i), woodHash(i + vec3(1,0,0)), woodHash(i + vec3(0,1,0)), woodHash(i + vec3(1,1,0)));
        vec4 upper = vec4(woodHash(i + vec3(0,0,1)), woodHash(i + vec3(1,0,1)), woodHash(i + vec3(0,1,1)), woodHash(i + vec3(1,1,1)));
        vec4 vertical = mix(lower, upper, s.z);
        return mix(mix(vertical.x, vertical.y, s.x), mix(vertical.z, vertical.w, s.x), s.y);
      }

      vec3 grainNormal(vec3 direction, vec3 normal, float height) {
        vec3 dx = dFdx(direction);
        vec3 dy = dFdy(direction);
        vec3 r1 = cross(dy, normal);
        vec3 r2 = cross(normal, dx);
        float determinant = dot(dx, r1);
        vec3 gradient = sign(determinant) * (dFdx(height) * r1 + dFdy(height) * r2);
        return normalize(max(abs(determinant), 1e-9) * normal - gradient);
      }

      ${shader.fragmentShader}`;

    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 grainPoint = vWoodGrain.xyz;
      float patches = woodNoise(grainPoint * vec3(3.5, 40.0, 40.0));
      float grayPatches = smoothstep(0.56, 0.78, woodNoise(grainPoint * vec3(8.0, 28.0, 28.0)));
      vec3 warped = grainPoint * vec3(8.0, 113.0, 113.0) + vec3(patches, -patches, patches) * 1.7;
      float cracks = 1.0 - smoothstep(0.085, 0.20, abs(woodNoise(warped) - 0.55));
      cracks *= smoothstep(0.3, 0.74, woodNoise(grainPoint * vec3(17.0, 51.0, 51.0)));
      float flecks = woodNoise(grainPoint * vec3(105.0, 185.0, 185.0));
      float fibers = woodNoise(grainPoint * vec3(28.0, 312.0, 312.0));
      float barkShade = clamp(0.22 + 0.56 * patches + 0.30 * flecks - 0.65 * cracks, 0.03, 1.0);
      vec3 barkColor = mix(vec3(0.024, 0.014, 0.008), vec3(0.245, 0.145, 0.079), barkShade);
      barkColor = mix(barkColor, vec3(0.226, 0.195, 0.149) * (0.58 + flecks * 0.57), grayPatches * 0.75);

      float rings = sin(length((grainPoint.yz - vec2(0.006, -0.004)) * vec2(1.11, 1.0)) * 377.0 + flecks * 1.5);
      float splits = max(0.0, sin(atan(grainPoint.z + 0.001, grainPoint.y) * 4.0 + patches * 0.8));
      float woodShade = 0.53 + 0.08 * rings + 0.3 * fibers - 0.23 * pow(splits, 21.0);
      vec3 exposedWood = mix(vec3(0.064, 0.034, 0.016), vec3(0.345, 0.236, 0.14), woodShade);
      diffuseColor.rgb *= mix(barkColor, exposedWood, vWoodGrain.w);
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      float barkHeight = mix(0.003 * fibers + 0.0018 * flecks - 0.0065 * cracks, 0.001 * rings + 0.002 * fibers, vWoodGrain.w);
      normal = grainNormal(-vViewPosition, normal, barkHeight);
    `);
  };
  return material;
}

export function createPerch() {
  const branch = new THREE.Mesh(buildGeometry(), buildMaterial());
  branch.name = 'Weathered hardwood perch';
  branch.castShadow = true;
  branch.receiveShadow = true;
  return branch;
}

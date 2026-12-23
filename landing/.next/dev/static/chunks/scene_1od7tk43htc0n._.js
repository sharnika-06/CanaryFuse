(()=>{"use strict";(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,"[project]/scene/canary.js [app-client] (ecmascript)",((__turbopack_context__) => {


__turbopack_context__.s([
    "createCanary",
    ()=>createCanary
]);
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/three/build/three.core.js [app-client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$scene$2f$perch$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/scene/perch.js [app-client] (ecmascript)");
;
;
const TAU = 2 * Math.PI;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const clamp = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MathUtils"].clamp;
const lerp = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MathUtils"].lerp;
const smooth = (a, b, x)=>__TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MathUtils"].smoothstep(x, a, b);
const v = (x, y, z)=>new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](x, y, z);
const color = (hex)=>new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Color"](hex);
function randomSource(seed) {
    return ()=>{
        seed = Math.imul(1664525, seed) + 1013904223 | 0;
        return (seed >>> 0) / 4294967296;
    };
}
class Surface {
    positions = [];
    colors = [];
    uvs = [];
    indices = [];
    vertex(p, tint, u, t) {
        const i = this.positions.length / 3;
        this.positions.push(p.x, p.y, p.z);
        this.colors.push(tint.r, tint.g, tint.b);
        this.uvs.push(u, t);
        return i;
    }
    quad(a, b, c, d) {
        this.indices.push(a, b, d, b, c, d);
    }
    geometry() {
        const geometry = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["BufferGeometry"]();
        geometry.setAttribute('position', new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Float32BufferAttribute"](this.positions, 3));
        geometry.setAttribute('color', new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Float32BufferAttribute"](this.colors, 3));
        geometry.setAttribute('uv', new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Float32BufferAttribute"](this.uvs, 2));
        geometry.setIndex(this.indices);
        geometry.computeVertexNormals();
        return geometry;
    }
}
function plumageMaterial({ amount = 0.15, frequency = 25, sheen = 0.30 } = {}) {
    const material = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MeshPhysicalMaterial"]({
        vertexColors: true,
        roughness: 0.82,
        specularIntensity: 0.19,
        sheen,
        sheenColor: color(0xffdf83),
        sheenRoughness: 0.83,
        side: __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["DoubleSide"]
    });
    material.onBeforeCompile = (shader)=>{
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vBarbUV;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvBarbUV = uv;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vBarbUV;').replace('#include <color_fragment>', `
        #include <color_fragment>
        float featherSide = abs(vBarbUV.x - 0.5);
        float featherBarb = vBarbUV.y + featherSide * (0.42 + vBarbUV.y * 0.27);
        float featherWaves = sin(featherBarb * ${frequency.toFixed(2)} * 6.28318 + sin(vBarbUV.x * 35.0) * 0.36);
        float featherFine = sin(featherBarb * ${(frequency * 2.47).toFixed(2)} * 6.28318 + vBarbUV.x * 17.0);
        float barbResolution = 1.0 - smoothstep(0.18, 0.73, fwidth(featherBarb * ${frequency.toFixed(2)}));
        float featherRachis = (1.0 - smoothstep(0.006, 0.048, featherSide)) * (1.0 - smoothstep(0.65, 0.95, vBarbUV.y));
        diffuseColor.rgb *= 1.0 + step(vBarbUV.x, 1.0) * (${amount.toFixed(3)} * (featherWaves * 0.46 + featherFine * 0.12) * barbResolution + featherRachis * ${(amount * .24).toFixed(3)});
      `);
    };
    material.customProgramCacheKey = ()=>`barbs-${amount}-${frequency}`;
    return material;
}
const silhouette = [
    [
        0.24,
        -0.18,
        0.010,
        0.012
    ],
    [
        0.29,
        -0.16,
        0.105,
        0.170
    ],
    [
        0.40,
        -0.135,
        0.226,
        0.322
    ],
    [
        0.53,
        -0.105,
        0.308,
        0.405
    ],
    [
        0.65,
        -0.082,
        0.326,
        0.453
    ],
    [
        0.77,
        -0.057,
        0.316,
        0.451
    ],
    [
        0.88,
        -0.025,
        0.286,
        0.421
    ],
    [
        0.99,
        0.065,
        0.250,
        0.351
    ],
    [
        1.09,
        0.165,
        0.227,
        0.294
    ],
    [
        1.19,
        0.229,
        0.242,
        0.287
    ],
    [
        1.29,
        0.224,
        0.235,
        0.282
    ],
    [
        1.38,
        0.204,
        0.199,
        0.241
    ],
    [
        1.44,
        0.180,
        0.139,
        0.176
    ],
    [
        1.48,
        0.161,
        0.064,
        0.085
    ],
    [
        1.491,
        0.158,
        0.0002,
        0.0002
    ]
];
const smoothProfile = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["SplineCurve"](silhouette.map((p)=>new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector2"](p[1], p[2])));
const depthProfile = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["SplineCurve"](silhouette.map((p)=>new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector2"](p[3], 0)));
const plumage = {
    throat: color(0xf9ce37),
    belly: color(0xf7c027),
    flank: color(0xe0ad24),
    rump: color(0xb48627),
    back: color(0xc9a128),
    face: color(0xffd323),
    crown: color(0xffd83d),
    soft: color(0xffe382),
    cheek: color(0xefbb27)
};
function contour(y, angle) {
    const h = clamp(y, silhouette[0][0], silhouette.at(-1)[0]);
    let ring = 0;
    while(ring < silhouette.length - 2 && h > silhouette[ring + 1][0])ring++;
    const t = (ring + (h - silhouette[ring][0]) / (silhouette[ring + 1][0] - silhouette[ring][0])) / (silhouette.length - 1);
    const { x: center, y: width } = smoothProfile.getPoint(t);
    const depth = depthProfile.getPoint(t).x;
    const cheek = smooth(1.04, 1.18, y) * (1 - smooth(1.22, 1.35, y));
    const front = Math.cos(angle);
    const crown = smooth(1.24, 1.491, h);
    const forehead = smooth(1.17, 1.35, h) * (1 - smooth(1.39, 1.49, h)) * smooth(.14, .96, front);
    const nape = smooth(1.04, 1.19, h) * (1 - smooth(1.22, 1.40, h)) * smooth(.16, 1, -front);
    return v(Math.sin(angle) * width * (1 + .065 * cheek), h - .031 * crown, center + front * depth - .056 * forehead - .060 * nape);
}
function surfaceNormal(y, angle) {
    const rise = contour(y + 0.001, angle).sub(contour(y - 0.001, angle));
    const around = contour(y, angle + 0.002).sub(contour(y, angle - 0.002));
    return around.cross(rise).normalize();
}
function featherTint(y, angle, randomValue = .5) {
    const front = Math.cos(angle);
    const bird = plumage.back.clone().lerp(plumage.belly, smooth(-.52, .55, front));
    bird.lerp(plumage.flank, (1 - smooth(-.40, .72, Math.abs(front))) * .56);
    bird.lerp(plumage.rump, (1 - smooth(.4, .74, y)) * (1 - smooth(-.9, -.17, front)) * .7);
    bird.lerp(plumage.throat, smooth(.77, 1.08, y) * smooth(-.15, .7, front));
    const cap = plumage.cheek.clone().lerp(plumage.face, smooth(-.6, .45, front));
    cap.lerp(plumage.crown, smooth(1.23, 1.43, y));
    bird.lerp(cap, smooth(1.00, 1.18, y));
    bird.lerp(plumage.soft, smooth(.28, .51, y) * (1 - smooth(.54, .73, y)) * smooth(.28, .95, front) * .42);
    const variation = 1 - .55 * smooth(1.13, 1.32, y);
    return bird.multiplyScalar(1 + (lerp(.95, 1.055, randomValue) - 1) * variation);
}
function applyHeadSkin(geometry, skeleton) {
    const positions = geometry.getAttribute('position');
    const joints = [];
    const weights = [];
    for(let i = 0; i < positions.count; i++){
        const muzzle = smooth(.27, .43, positions.getZ(i));
        const weight = smooth(.96, 1.20 - .047 * muzzle, positions.getY(i));
        joints.push(0, 1, 0, 0);
        weights.push(1 - weight, weight, 0, 0);
    }
    geometry.setAttribute('skinIndex', new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Uint16BufferAttribute"](joints, 4));
    geometry.setAttribute('skinWeight', new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Float32BufferAttribute"](weights, 4));
    return (material)=>{
        const mesh = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["SkinnedMesh"](geometry, material);
        mesh.bind(skeleton, new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Matrix4"]());
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    };
}
function torsoGeometry() {
    const skin = new Surface();
    const rings = 113;
    const slices = 104;
    for(let j = 0; j <= rings; j++){
        const y = lerp(.24, 1.491, j / rings);
        for(let i = 0; i <= slices; i++){
            const angle = TAU * i / slices;
            const fleck = .5 + .13 * Math.sin(y * 91 + Math.sin(angle * 19)) * Math.cos(angle * 29);
            skin.vertex(contour(y, angle), featherTint(y, angle, fleck).multiplyScalar(.94), i / slices, j / rings);
            if (j && i) {
                const a = j * (slices + 1) + i;
                skin.quad(a - slices - 2, a - slices - 1, a, a - 1);
            }
        }
    }
    return skin.geometry();
}
function mantleGeometry(random) {
    const feathers = new Surface();
    const count = 3510;
    for(let i = 0; i < count; i++){
        const y = lerp(.269, 1.486, (i + random()) / count);
        const angle = GOLDEN_ANGLE * i + (random() - .5) * .17;
        const head = smooth(1.01, 1.22, y);
        const crown = smooth(1.31, 1.48, y);
        const breast = smooth(.27, .41, y) * (1 - smooth(.93, 1.04, y)) * smooth(-.28, .58, Math.cos(angle));
        const tuft = Math.sin(17 * y + 2.6 * Math.sin(angle * 4.1)) * Math.cos(3 * angle - 8 * y);
        const center = contour(y, angle);
        const n = surfaceNormal(y, angle);
        const side = contour(y, angle + .003).sub(contour(y, angle - .003)).normalize();
        const vertical = n.clone().cross(side).normalize();
        const tailSweep = Math.sin(angle) * lerp(.36, .89, head);
        const drift = vertical.clone().multiplyScalar(lerp(-1, -.12, crown)).addScaledVector(side, tailSweep + (random() - .5) * .32 + breast * (.38 * tuft + .16 * Math.sin(i * 1.83))).normalize();
        const swept = smooth(1.17, 1.31, y) * smooth(-.20, .92, Math.cos(angle));
        if (swept > 0) {
            const featherFlow = v(0, lerp(.70, -.18, crown), -1);
            featherFlow.addScaledVector(n, -featherFlow.dot(n)).normalize();
            drift.lerp(featherFlow, swept * .91).normalize();
        }
        const across = drift.clone().cross(n).normalize();
        const orbitalDistance = Math.hypot((y - 1.259) / .070, (Math.cos(angle) - Math.cos(1.085)) / .19);
        const orbital = head * (1 - smooth(.54, 1.23, orbitalDistance));
        const length = lerp(.149, .076, head) * lerp(.67, 1.44, random()) * (1 - .22 * swept - .32 * orbital);
        const width = length * lerp(.092, .148, random()) * (1 - breast * (.26 + .14 * tuft));
        const tint = featherTint(y, angle, random());
        const vertices = feathers.positions.length / 3;
        const lift = lerp(.0040, .0016, head) * lerp(.45, 1.24, random()) * (1 - .55 * orbital);
        const crease = .002 * (random() - .5);
        for(let s = 0; s <= 5; s++){
            const t = s / 5;
            const outline = .012 + .988 * Math.pow(Math.sin(Math.PI * Math.pow(t, .83)), .85);
            for(let k = 0; k <= 4; k++){
                const u = k / 4;
                const x = 2 * u - 1;
                const d = length * (t - .36) * (1 + breast * (.13 + .25 * tuft));
                const arch = lift * Math.sin(Math.PI * t) * (1 - .56 * x * x) + crease * x;
                const bend = d * d * lerp(1.78, 2.75, head);
                const p = center.clone().addScaledVector(drift, d).addScaledVector(across, width * outline * x).addScaledVector(n, arch * (1 - .62 * breast) - bend + .0035 - .0021 * orbital - .0027 * breast);
                if (p.z > .42) {
                    const gape = smooth(.42, .475, p.z) * (1 - smooth(.043, .077, Math.abs(p.x))) * (1 - smooth(.038, .072, Math.abs(p.y - 1.181)));
                    p.addScaledVector(n, -.011 * gape);
                }
                const light = .985 + .060 * Math.sin(Math.PI * t) - .033 * Math.abs(x);
                feathers.vertex(p, tint.clone().multiplyScalar(light), u, t);
                if (s && k) {
                    const at = vertices + 5 * s + k;
                    feathers.quad(at - 6, at - 5, at, at - 1);
                }
            }
        }
        // Fine separated barbs soften the ends of the overlapping breast feathers.
        if (breast > .025) {
            for(let barb = 0; barb < 5; barb++){
                const noise = Math.sin(3.71 * i + 5.87 * barb);
                const start = feathers.positions.length / 3;
                const offset = (barb - 2 + noise * .36) * .32;
                for(let j = 0; j <= 5; j++){
                    const t = j / 5;
                    const d = length * (-.14 + t * (.77 + .14 * noise)) * (1 + .30 * tuft);
                    const edge = center.clone().addScaledVector(drift, d).addScaledVector(across, width * (offset * (1 - .48 * t) + .22 * noise * t * t)).addScaledVector(n, .0034 + breast * (.003 + .006 * t * t) - 1.70 * d * d);
                    const halfWidth = breast * (.0014 + .00045 * noise) * (1 - .94 * t * t);
                    const shade = tint.clone().multiplyScalar(1.025 + .065 * noise + .07 * t);
                    feathers.vertex(edge.clone().addScaledVector(across, -halfWidth), shade, .25, t);
                    feathers.vertex(edge.addScaledVector(across, halfWidth), shade, .75, t);
                    if (j) {
                        const at = start + j * 2;
                        feathers.quad(at - 2, at - 1, at + 1, at);
                    }
                }
            }
        }
    }
    return feathers.geometry();
}
function feather(surface, from, to, upward, width, tint, dark, bend, bias = .05, flight = null) {
    const delta = to.clone().sub(from);
    const lateral = delta.clone().cross(upward).normalize();
    const rows = 12;
    const columns = 10;
    const start = surface.positions.length / 3;
    for(let j = 0; j <= rows; j++){
        const t = j / rows;
        const taper = Math.pow(Math.sin(Math.PI * Math.pow(t, .7)), .51);
        const shape = flight ? .014 + .986 * smooth(0, flight.shoulder, t) * (1 - smooth(flight.tip, 1, t)) : .01 + .99 * taper;
        const sweep = flight ? Math.sin(Math.PI * t) * flight.sweep : 0;
        for(let i = 0; i <= columns; i++){
            const u = i / columns;
            const x = (u * 2 - 1) * (u < .5 ? 1 - bias : 1 + bias);
            const dome = bend * (Math.sin(Math.PI * t) * (1.15 - .62 * x * x) + .30 * t * t);
            const p = from.clone().addScaledVector(delta, t).addScaledVector(lateral, width * (shape * x + .17 * t * t) + sweep).addScaledVector(upward, dome);
            const middle = (1 - smooth(.52, 1, Math.abs(x))) * smooth(.12, .48, t);
            const shade = tint.clone().lerp(dark, middle * .76).multiplyScalar(.88 + .17 * smooth(0, .65, t));
            surface.vertex(p, shade, u, t);
            if (i && j) {
                const at = start + (columns + 1) * j + i;
                surface.quad(at - columns - 2, at - columns - 1, at, at - 1);
            }
        }
    }
}
function wingPoint(span, chord, lift, open) {
    if (open) return v(.040 + 1.39 * span, .016 + .14 * span - .28 * chord + lift, .080 - .24 * span - chord * .53);
    return v(.092 + .064 * Math.sin(span * Math.PI) - .169 * span * span + lift, .115 - .394 * span - chord * .249, .100 - .97 * span - chord * .116);
}
function createWing(side, material, random) {
    const rest = new Surface();
    const extended = new Surface();
    const add = (foldStart, foldEnd, openStart, openEnd, width, tint, inner, bend, bias = .08, flight = null)=>{
        feather(rest, wingPoint(...foldStart, false), wingPoint(...foldEnd, false), v(1, 0, 0), width * .71, tint, inner, bend, bias);
        feather(extended, wingPoint(...openStart, true), wingPoint(...openEnd, true), v(0, 1, -.42).normalize(), flight?.width ?? width, tint, inner, flight?.camber ?? bend, flight?.bias ?? bias, flight);
    };
    // The wing core stays inside the covert layers and connects them at the shoulder.
    const addWingBase = (surface, open)=>{
        const gold = color(0xe8b936);
        const shadow = color(0x987641);
        const samples = 22;
        const start = surface.positions.length / 3;
        for(let j = 0; j <= samples; j++){
            const span = j / samples;
            const chordScale = Math.pow(Math.sin(Math.PI * lerp(.23, .9999, span)), .75);
            for(let i = 0; i <= samples; i++){
                const chord = i / samples;
                const point = open ? wingPoint(span * .86 - .074 + .044 * Math.pow(2 * chord - 1, 2), -.012 + chord * chordScale * .77, .040 + Math.sin(chord * Math.PI) * .016, true) : wingPoint(span * .88 - .064, -.125 + chord * chordScale * .96, -.020 + Math.sin(chord * Math.PI) * .046, false);
                if (!open) point.x -= .137;
                const tint = gold.clone().lerp(shadow, smooth(.21, .95, chord) * smooth(.22, .73, span));
                surface.vertex(point, tint, 2 + chord, span);
                if (i && j) {
                    const at = start + j * (samples + 1) + i;
                    surface.quad(at - samples - 2, at - samples - 1, at, at - 1);
                }
            }
        }
    };
    addWingBase(rest, false);
    addWingBase(extended, true);
    const warm = color(0xc3a359);
    const deep = color(0x413b2b);
    const butter = color(0xf1be33);
    const olive = color(0x7b622b);
    // The inner primaries form one continuous vane. Only the longest outer tips open into slots.
    const primaryPlan = [
        // Root span, root chord, tip span, tip chord, half width, shaft sweep, tip taper
        [
            .38,
            .32,
            .45,
            1.18,
            .089,
            -.011,
            .69
        ],
        [
            .43,
            .29,
            .53,
            1.19,
            .092,
            -.012,
            .71
        ],
        [
            .47,
            .29,
            .602,
            1.16,
            .083,
            -.019,
            .73
        ],
        [
            .51,
            .27,
            .682,
            1.10,
            .080,
            -.020,
            .74
        ],
        [
            .54,
            .23,
            .753,
            1.033,
            .076,
            -.026,
            .75
        ],
        [
            .58,
            .20,
            .823,
            .947,
            .072,
            -.030,
            .75
        ],
        [
            .62,
            .18,
            .891,
            .843,
            .071,
            -.029,
            .76
        ],
        [
            .65,
            .15,
            .941,
            .722,
            .066,
            -.031,
            .75
        ],
        [
            .69,
            .12,
            .991,
            .567,
            .066,
            -.034,
            .73
        ],
        [
            .72,
            .08,
            1.034,
            .367,
            .060,
            -.032,
            .73
        ],
        [
            .74,
            .05,
            1.065,
            .150,
            .050,
            -.030,
            .72
        ],
        [
            .76,
            .025,
            1.076,
            -.063,
            .041,
            -.024,
            .70
        ]
    ];
    for(let i = 0; i < 12; i++){
        const t = i / 11;
        const f = .34 + .32 * t;
        const [rootSpan, rootChord, tipSpan, tipChord, width, sweep, tip] = primaryPlan[i];
        add([
            f,
            .24 - .14 * t,
            -.020 + .010 * t
        ], [
            .68 + .39 * t,
            .85 - .58 * t,
            .006 + .021 * t
        ], [
            rootSpan,
            rootChord,
            -.008 - .014 * t
        ], [
            tipSpan,
            tipChord,
            -.031 + .035 * t + .080 * smooth(.58, 1, t)
        ], lerp(.090, .055, t), warm.clone().multiplyScalar(lerp(.77, 1.0, random())), deep, .016, .25, {
            width,
            sweep,
            tip,
            shoulder: .31,
            camber: .019,
            bias: .24 + .17 * t
        });
    }
    const secondaryTips = [
        .115,
        .149,
        .194,
        .227,
        .277,
        .317,
        .362,
        .407,
        .438,
        .485
    ];
    const secondaryChords = [
        .75,
        .84,
        .89,
        .94,
        .98,
        1.025,
        1.042,
        1.06,
        1.073,
        1.052
    ];
    for(let i = 0; i < 10; i++){
        const t = i / 9;
        const tip = secondaryTips[i];
        add([
            .145 + .38 * t,
            .12 + .27 * t,
            .013
        ], [
            .41 + .34 * t,
            .82 - .60 * t,
            .023
        ], [
            tip - .063 - .042 * t,
            .16 + .16 * t,
            .005 + .018 * t
        ], [
            tip,
            secondaryChords[i],
            -.023 + .007 * Math.sin(i * 1.9)
        ], .062 + random() * .02, butter.clone().multiplyScalar(.86 + .19 * random()), olive, .018, .18, {
            width: .066 + .011 * t + .005 * Math.sin(i * 1.8),
            sweep: -.012 - .008 * t,
            tip: .72 + .09 * t,
            shoulder: .30,
            camber: .020,
            bias: .15
        });
    }
    for(let i = 0; i < 14; i++){
        const t = i / 13;
        add([
            .012 + .36 * t,
            .06 + .55 * t,
            .027
        ], [
            .27 + .35 * t,
            .66 - .29 * t,
            .033
        ], [
            .007 + .57 * t + .009 * Math.sin(i * 2.1),
            -.022 + .065 * t,
            .030
        ], [
            .092 + .65 * t + .014 * Math.sin(i * 1.7),
            .60 - .21 * t + .032 * Math.cos(i * 1.3),
            .042
        ], .041 + random() * .023, butter.clone().multiplyScalar(.9 + .15 * random()), warm, .020, .08, {
            width: .045 + .017 * Math.sin(t * Math.PI),
            sweep: -.008 - .011 * t,
            tip: .63 + .06 * t,
            shoulder: .29,
            camber: .018,
            bias: .14
        });
    }
    for(let i = 0; i < 42; i++){
        const t = random();
        const row = random();
        add([
            .025 + .29 * t,
            -.03 + .58 * row,
            .041
        ], [
            .15 + .30 * t,
            .22 + .58 * row,
            .048
        ], [
            .018 + .62 * t,
            -.044 + .30 * row,
            .045
        ], [
            .054 + .67 * t,
            .129 + .28 * row,
            .051
        ], .020 + random() * .028, butter.clone().multiplyScalar(.89 + .20 * random()), warm, .013);
    }
    // The underwing has its own staggered covert rows. They tuck into the shoulder when folded.
    const stowed = v(0, 0, 0);
    const lowerNormal = v(0, -1, .42).normalize();
    const honey = color(0xcda44b);
    const lining = color(0xe3bf5c);
    for(let row = 0; row < 3; row++){
        const count = 17 - row * 2;
        for(let i = 0; i < count; i++){
            const t = i / (count - 1);
            const span = .69 * t + .024 * row + .007 * Math.sin(i * 2.3 + row);
            const rootChord = -.050 + .145 * row + .021 * Math.sin(i * 1.8 + row);
            const tipChord = rootChord + .215 + .079 * row - .052 * t;
            const tint = lining.clone().lerp(honey, .16 + .15 * row + .19 * t + .07 * Math.cos(i * 2.4));
            const flight = {
                sweep: -.008 - .013 * t,
                shoulder: .29,
                tip: .70 - .05 * t
            };
            feather(rest, stowed, stowed, stowed, 0, tint, warm, 0);
            feather(extended, wingPoint(span - .048, rootChord, -.017 + .008 * row, true), wingPoint(span + .006 + .062 * t, tipChord, -.028 + .010 * row, true), lowerNormal, .036 + .011 * row + .005 * Math.sin(i * 2.0), tint, warm, .015, .14, flight);
        }
    }
    const geometry = rest.geometry();
    const extendedGeometry = extended.geometry();
    geometry.morphAttributes.position = [
        extendedGeometry.getAttribute('position')
    ];
    geometry.morphAttributes.normal = [
        extendedGeometry.getAttribute('normal')
    ];
    const mesh = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const pivot = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Group"]();
    pivot.position.set(side * .234, .873, .108);
    pivot.scale.x = side;
    pivot.add(mesh);
    return {
        pivot,
        mesh,
        side
    };
}
function makeTail(material) {
    const surface = new Surface();
    const from = color(0xd5ad40);
    const dark = color(0x79612a);
    for(let i = -3; i <= 3; i++){
        feather(surface, v(i * .025, .024 + .007 * (3 - Math.abs(i)), .041), v(i * .046, -.285 + .018 * Math.abs(i), -.835 + .021 * Math.abs(i)), v(0, 1, .1), .051 + (3 - Math.abs(i)) * .005, from.clone().multiplyScalar(1 + .036 * i), dark, .03, i * .075);
    }
    for(let i = -2; i <= 2; i++){
        feather(surface, v(i * .043, .050 + .014 * (2 - Math.abs(i)), .113), v(i * .047, -.096, -.46 + .046 * Math.abs(i)), v(0, 1, 0), .075, color(0xe9bb35), from, .032);
    }
    const mesh = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](surface.geometry(), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const pivot = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Group"]();
    pivot.position.set(0, .539, -.447);
    pivot.add(mesh);
    return pivot;
}
const horn = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MeshPhysicalMaterial"]({
    vertexColors: true,
    roughness: .61,
    specularIntensity: .24
});
const keratin = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MeshStandardMaterial"]({
    vertexColors: true,
    roughness: .74
});
const orbitalSkin = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MeshStandardMaterial"]({
    vertexColors: true,
    roughness: .89,
    side: __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["DoubleSide"]
});
const cornea = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MeshPhysicalMaterial"]({
    vertexColors: true,
    roughness: .115,
    ior: 1.40,
    specularIntensity: .80,
    envMapIntensity: 1.17,
    clearcoat: .38,
    clearcoatRoughness: .14,
    side: __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["DoubleSide"]
});
const nostril = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MeshStandardMaterial"]({
    vertexColors: true,
    roughness: .98,
    side: __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["DoubleSide"]
});
const billSections = [
    // Depth, half width, gape, upper rise, lower depth.
    [
        .443,
        .078,
        1.180,
        .062,
        .052
    ],
    [
        .484,
        .073,
        1.179,
        .070,
        .047
    ],
    [
        .516,
        .060,
        1.173,
        .052,
        .035
    ],
    [
        .551,
        .043,
        1.162,
        .034,
        .023
    ],
    [
        .581,
        .025,
        1.149,
        .019,
        .011
    ],
    [
        .598,
        .012,
        1.142,
        .011,
        .004
    ],
    [
        .604,
        .007,
        1.139,
        .007,
        .0025
    ],
    [
        .607,
        .0035,
        1.137,
        .0035,
        .0012
    ],
    [
        .6078,
        .0003,
        1.136,
        .001,
        .0004
    ]
];
const billOutline = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["CatmullRomCurve3"](billSections.map((r)=>v(r[0], r[1], r[2])));
const billHeights = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["SplineCurve"](billSections.map((r)=>new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector2"](r[3], r[4])));
function billPoint(along, across, upper) {
    const { x: z, y: width, z: y } = billOutline.getPoint(along);
    const { x: rise, y: depth } = billHeights.getPoint(along);
    const angle = across * Math.PI;
    const arch = Math.pow(Math.max(0, Math.sin(angle)), .83);
    const x = Math.cos(angle) * width;
    if (upper) return v(x, y + arch * rise, z);
    const tip = smooth(.84, 1, along);
    return v(x * lerp(.982, .91, tip), y - lerp(.0022, .0003, tip) - arch * depth, z - .003 * tip);
}
function billGeometry(upper) {
    const surface = new Surface();
    const detail = 28;
    const blush = color(upper ? 0xab8a7c : 0xa8867d);
    const hornGray = color(upper ? 0x9d9495 : 0x847a7d);
    const tip = color(0x514c51);
    const ridge = color(0xe2cab5);
    const segments = 36;
    for(let j = 0; j <= segments; j++){
        const along = j / segments;
        for(let i = 0; i <= detail; i++){
            const t = i / detail;
            const cap = Math.sin(Math.PI * t);
            const tint = blush.clone().lerp(hornGray, smooth(.22, .79, along));
            if (upper) tint.lerp(ridge, .72 * Math.pow(cap, 3) * (1 - smooth(.62, .96, along)));
            tint.lerp(tip, .62 * smooth(.52, 1, along)).multiplyScalar(.92 + .08 * cap + .014 * Math.cos(t * 74 + along * 5));
            surface.vertex(billPoint(along, t, upper), tint, t, along);
            if (j && i) {
                const at = (detail + 1) * j + i;
                if (upper) surface.quad(at - detail - 2, at - detail - 1, at, at - 1);
                else surface.quad(at - detail - 2, at - 1, at, at - detail - 1);
            }
        }
    }
    return surface.geometry();
}
function tube(points, widthAt, tintAt, steps = 22, sides = 9) {
    const path = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["CatmullRomCurve3"](points);
    const frames = path.computeFrenetFrames(steps, false);
    const surface = new Surface();
    for(let j = 0; j <= steps; j++){
        const t = j / steps;
        const c = path.getPointAt(t);
        const r = widthAt(t);
        for(let i = 0; i <= sides; i++){
            const angle = TAU * i / sides;
            const p = c.clone().addScaledVector(frames.normals[j], Math.cos(angle) * r).addScaledVector(frames.binormals[j], Math.sin(angle) * r);
            surface.vertex(p, tintAt(t, angle), i / sides, t);
            if (j && i) {
                const at = (sides + 1) * j + i;
                surface.quad(at - sides - 2, at - sides - 1, at, at - 1);
            }
        }
    }
    const mesh = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](surface.geometry(), keratin);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}
function makeFeet(group) {
    const feet = [];
    const skin = color(0x9c7357);
    const bone = color(0xc29979);
    const claw = color(0x5d4a40);
    const legColor = (t, angle)=>skin.clone().lerp(bone, .23 + .14 * Math.cos(angle) + .09 * Math.sin(t * TAU * 17));
    for (const sign of [
        -1,
        1
    ]){
        const foot = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Group"]();
        const x = .15 * sign;
        group.add(foot);
        foot.position.x = x;
        const ankleAngle = -.16 + sign * .035;
        const ankle = (0, __TURBOPACK__imported__module__$5b$project$5d2f$scene$2f$perch$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["stemContact"])(x, ankleAngle, .014);
        ankle.x -= x;
        foot.add(tube([
            v(sign * .034, .303, -.172),
            v(sign * .016, .197, -.106),
            ankle
        ], (t)=>lerp(.027, .018, smooth(0, .92, t)) + .004 * smooth(.82, 1, t), legColor, 38, 10));
        // Three forward toes oppose the hallux. Each follows its own patch of bark.
        for (const [splay, tipAngle, thickness] of [
            [
                -.052,
                2.20,
                .013
            ],
            [
                .004,
                2.76,
                .015
            ],
            [
                .063,
                2.42,
                .013
            ],
            [
                .024,
                -2.83,
                .016
            ]
        ]){
            const points = [];
            const nail = .73;
            const radiusAt = (t)=>{
                const pad = .0014 * Math.sin(t * Math.PI * 3 / nail) ** 4;
                return t < nail ? lerp(thickness, .0085, t / nail) + pad : lerp(.0085, .00055, (t - nail) / (1 - nail));
            };
            for(let i = 0; i <= 24; i++){
                const t = i / 24;
                const offset = sign * splay * (.1 + .9 * Math.sin(t * Math.PI * .53));
                const angle = lerp(ankleAngle, tipAngle + .055 * sign, t);
                const arch = .005 * Math.sin(Math.PI * smooth(nail, 1, t));
                const point = (0, __TURBOPACK__imported__module__$5b$project$5d2f$scene$2f$perch$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["stemContact"])(x + offset, angle, radiusAt(t) * .84 + arch);
                point.x -= x;
                points.push(point);
            }
            foot.add(tube(points, radiusAt, (t, angle)=>legColor(t, angle).lerp(claw, smooth(nail - .02, nail + .07, t)), 54, 10));
        }
        feet.push({
            foot,
            x
        });
    }
    return feet;
}
function makeEye(parent, sign) {
    const y = 1.259;
    const angle = sign * 1.085;
    const point = (u, w, lift)=>{
        const h = y + .037 * w + .003 * u;
        const a = angle + sign * .168 * u;
        return contour(h, a).addScaledVector(surfaceNormal(h, a), lift);
    };
    const corneaLift = (r)=>.006 + .0121 * Math.pow(Math.max(0, 1 - r * r), .58);
    const pupil = color(0x0a0908);
    const iris = color(0x211b13);
    const limbus = color(0x100e0b);
    const olive = color(0x715a2b);
    const feather = featherTint(y, angle).multiplyScalar(.93);
    const disk = (rim)=>{
        const surface = new Surface();
        const steps = rim ? 6 : 12;
        const slices = 34;
        for(let j = 0; j <= steps; j++){
            const t = j / steps;
            const r = rim ? lerp(.98, 1.18, t) : t;
            for(let i = 0; i <= slices; i++){
                const a = TAU * i / slices;
                const u = r * Math.cos(a);
                const w = r * Math.sin(a);
                const tint = rim ? limbus.clone().lerp(olive, smooth(0, .30, t)).lerp(feather, smooth(.43, 1, t)) : pupil.clone().lerp(iris, smooth(.66, .88, r)).lerp(limbus, smooth(.90, 1, r));
                const lift = rim ? lerp(.0062, .0022, t) : corneaLift(r);
                surface.vertex(point(u, w, lift), tint, i / slices, t);
                if (i && j) {
                    const at = j * (slices + 1) + i;
                    surface.quad(at - slices - 2, at - slices - 1, at, at - 1);
                }
            }
        }
        return new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](surface.geometry(), rim ? orbitalSkin : cornea);
    };
    parent.add(disk(true), disk(false));
    const lidPose = (closed)=>{
        const surface = new Surface();
        const columns = 28;
        const rows = 9;
        for(let j = 0; j <= rows; j++){
            const t = j / rows;
            for(let i = 0; i <= columns; i++){
                const u = 2 * i / columns - 1;
                const arch = Math.sqrt(Math.max(0, 1 - u * u));
                const w = arch * lerp(1.015, closed ? -1.04 : .925, t);
                const tint = feather.clone().lerp(olive, .78 * smooth(.77, 1, t));
                surface.vertex(point(u, w, corneaLift(Math.hypot(u, w)) + .0011), tint, i / columns, t);
                if (i && j) {
                    const at = j * (columns + 1) + i;
                    surface.quad(at - columns - 2, at - columns - 1, at, at - 1);
                }
            }
        }
        return surface.geometry();
    };
    const open = lidPose(false);
    const closed = lidPose(true);
    open.morphAttributes.position = [
        closed.getAttribute('position')
    ];
    open.morphAttributes.normal = [
        closed.getAttribute('normal')
    ];
    const blink = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](open, orbitalSkin);
    parent.add(blink);
    return blink;
}
function makeNostril(sign) {
    const surface = new Surface();
    const rings = 4;
    const segments = 22;
    const center = color(0x45403e);
    const border = color(0xa29186);
    for(let j = 0; j <= rings; j++){
        const r = j / rings;
        for(let i = 0; i <= segments; i++){
            const a = TAU * i / segments;
            const along = .31 + Math.cos(a) * .037 * r;
            const across = .240 + (Math.sin(a) * .026 + Math.cos(a) * .009) * r;
            const u = sign === 1 ? across : 1 - across;
            const p = billPoint(along, u, true);
            const side = billPoint(along, u + .001, true).sub(p);
            const length = billPoint(along + .001, u, true).sub(p);
            p.addScaledVector(side.cross(length).normalize(), .00065);
            surface.vertex(p, center.clone().lerp(border, smooth(.46, 1, r)), i / segments, r);
            if (i && j) {
                const at = j * (segments + 1) + i;
                surface.quad(at - segments - 2, at - segments - 1, at, at - 1);
            }
        }
    }
    return new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](surface.geometry(), nostril);
}
function facialDetails(parent) {
    for (const upper of [
        true,
        false
    ]){
        const bill = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](billGeometry(upper), horn);
        bill.castShadow = true;
        bill.receiveShadow = true;
        parent.add(bill);
    }
    const seam = color(0x51443f);
    for (const sign of [
        -1,
        1
    ]){
        const across = sign === 1 ? 0 : 1;
        const margin = [];
        for(let i = 0; i <= 12; i++){
            const along = lerp(.19, .98, i / 12);
            const p = billPoint(along, across, true).lerp(billPoint(along, across, false), .48);
            p.x -= sign * .00075;
            margin.push(p);
        }
        parent.add(tube(margin, (t)=>.0011 + .0006 * Math.sin(Math.PI * t), ()=>seam, 24, 7));
        parent.add(makeNostril(sign));
    }
    return [
        -1,
        1
    ].map((sign)=>makeEye(parent, sign));
}
function createCanary() {
    const random = randomSource(289613);
    const group = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Group"]();
    group.name = 'Canary';
    const body = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Group"]();
    const trunk = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Bone"]();
    const head = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Bone"]();
    head.position.set(0, 1.066, .194);
    trunk.add(head);
    body.add(trunk);
    body.updateMatrixWorld(true);
    const skeleton = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Skeleton"]([
        trunk,
        head
    ]);
    const feathers = plumageMaterial({
        amount: .36,
        frequency: 22,
        sheen: .21
    });
    const chest = plumageMaterial({
        amount: .105,
        frequency: 248,
        sheen: .17
    });
    const flights = plumageMaterial({
        amount: .33,
        frequency: 47,
        sheen: .24
    });
    body.add(applyHeadSkin(torsoGeometry(), skeleton)(chest));
    body.add(applyHeadSkin(mantleGeometry(random), skeleton)(feathers));
    const features = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Group"]();
    features.position.copy(head.position).negate();
    head.add(features);
    const eyes = facialDetails(features);
    const wings = [
        -1,
        1
    ].map((side)=>createWing(side, flights, random));
    for (const wing of wings)body.add(wing.pivot);
    const tailPivot = makeTail(flights);
    body.add(tailPivot);
    group.add(body);
    const feet = makeFeet(group);
    const pose = ({ flap = 0, spread = 0, wingSweep = 0, wingTwist = 0, crouch = 0, headYaw = 0, headShake = 0, bodyShake = 0, breath = 0, grip = 1, tail = 0, blink = 0 } = {})=>{
        const fold = clamp(spread, 0, 1);
        body.rotation.z = bodyShake;
        body.position.y = -.078 + breath * .012 - crouch;
        body.scale.set(1 + breath * .009, 1, 1 + breath * .017);
        head.rotation.set(headShake * .26, headYaw + headShake, headShake * .18);
        tailPivot.rotation.x = tail - .085 + .20 * fold;
        tailPivot.rotation.y = -bodyShake * 1.2;
        tailPivot.scale.x = 1 + .31 * fold;
        for (const wing of wings){
            wing.mesh.morphTargetInfluences[0] = fold;
            wing.pivot.position.x = wing.side * lerp(.157, .234, fold);
            wing.pivot.rotation.x = wingTwist * fold;
            wing.pivot.rotation.z = wing.side * flap * fold;
            wing.pivot.rotation.y = wing.side * ((-.085 + wingSweep) * fold + bodyShake * .22);
        }
        for (const lid of eyes)lid.morphTargetInfluences[0] = clamp(blink, 0, 1);
        for (const { foot, x } of feet){
            const tuck = 1 - clamp(grip, 0, 1);
            foot.position.set(x * (1 - .22 * tuck), .25 * tuck, -.08 * tuck);
            foot.rotation.x = -.72 * tuck;
        }
    };
    pose();
    return {
        group,
        pose
    };
}
if (typeof globalThis.$RefreshHelpers$ === 'object' && globalThis.$RefreshHelpers !== null) {
    __turbopack_context__.k.registerExports(__turbopack_context__.m, globalThis.$RefreshHelpers$);
}
}),"[project]/scene/perch.js [app-client] (ecmascript)",((__turbopack_context__) => {


__turbopack_context__.s([
    "createPerch",
    ()=>createPerch,
    "stemContact",
    ()=>stemContact
]);
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/three/build/three.core.js [app-client] (ecmascript)");
;
const clamp = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MathUtils"].clamp;
const mix = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MathUtils"].lerp;
const smoothstep = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MathUtils"].smoothstep;
function stem(x) {
    const s = Math.sign(x);
    const distance = Math.abs(x);
    const bend = smoothstep(distance, 0.19, 0.96);
    const y = bend * (0.039 * Math.sin(x * 3.13) - 0.032 * x - 0.024 * distance ** 1.6);
    const z = bend * (0.061 * Math.sin(x * 2.25) + 0.045 * s * distance ** 1.2);
    const taper = mix(0.055, 0.114, (x + 2.2) / 4.6);
    const swelling = 0.011 * Math.exp(-((x + 1.10) ** 2) / 0.10) + 0.023 * Math.exp(-((x - 1.30) ** 2) / 0.08) + 0.005 * Math.sin(x * 7.2);
    return {
        y,
        z,
        radius: mix(0.082, taper + swelling, bend)
    };
}
function makeStub(x, direction, length, base, tip, seed) {
    const original = stem(x);
    const start = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](x, original.y, original.z);
    const axis = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](...direction).normalize();
    const cross = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"]().crossVectors(axis, new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](0, 0, 1)).normalize();
    const up = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"]().crossVectors(axis, cross);
    return {
        start,
        axis,
        cross,
        up,
        length,
        base,
        tip,
        seed
    };
}
const stubs = [
    makeStub(-1.13, [
        -0.49,
        0.86,
        -0.24
    ], 0.235, 0.062, 0.028, 1.4),
    makeStub(-1.72, [
        0.33,
        -0.66,
        0.55
    ], 0.142, 0.047, 0.018, 3.6),
    makeStub(1.30, [
        -0.24,
        0.94,
        0.20
    ], 0.270, 0.076, 0.038, 7.2)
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
function stemContact(x, angle, clearance) {
    const section = stem(x);
    const y = Math.cos(angle);
    const z = Math.sin(angle);
    // A fleshy pad spans narrow grooves and bears its weight on the nearby ridges.
    let relief = 0;
    for (const offset of [
        -.22,
        -.11,
        0,
        .11,
        .22
    ]){
        relief += barkRelief(x, Math.cos(angle + offset), Math.sin(angle + offset), section.radius);
    }
    const radius = section.radius + relief / 5 + clearance;
    return new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](x, section.y + y * radius, section.z + z * radius);
}
function stemEnds(x, across, up) {
    const left = -2.22 - x + 0.29 * across - 0.25 * up + 0.012 * Math.sin(across * 110 + up * 53);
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
    return {
        along,
        across: across - bend,
        up
    };
}
function stubDistances(stub, along, across, up) {
    const cap = along - stub.length + 0.38 * up + 0.34 * across + 0.008 * Math.sin(up * 115 + across * 48);
    const taper = mix(stub.base, stub.tip, clamp(along / stub.length, 0, 1) ** 0.72);
    const bark = crossSection(stub.seed + along, across, up, taper);
    return {
        cap,
        bark,
        surface: Math.max(cap, bark, -along - 0.024)
    };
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
    const radius = 0.106 + 0.027 * smoothstep(depth, 0.08, 0.7) + 0.048 * smoothstep(depth, 0.76, 1.06);
    return {
        depth,
        x,
        z,
        radius,
        correction: 1 / Math.sqrt(1 + slope * slope)
    };
}
// A signed field keeps the forks joined to the parent branch as one surface.
function sampleField(x, y, z, section, nearby, crook) {
    const across = y - section.y;
    const up = z - section.z;
    let distance = Math.max(crossSection(x, across, up, section.radius), stemEnds(x, across, up));
    for (const stub of nearby){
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
const gridOrigin = [
    -2.34,
    -1.21,
    -0.36
];
const gridSpacing = [
    0.015,
    0.009,
    0.009
];
const gridSize = [
    356,
    182,
    85
];
const corners = [
    [
        0,
        0,
        0
    ],
    [
        1,
        0,
        0
    ],
    [
        0,
        1,
        0
    ],
    [
        1,
        1,
        0
    ],
    [
        0,
        0,
        1
    ],
    [
        1,
        0,
        1
    ],
    [
        0,
        1,
        1
    ],
    [
        1,
        1,
        1
    ]
];
const edges = [
    [
        0,
        1
    ],
    [
        2,
        3
    ],
    [
        4,
        5
    ],
    [
        6,
        7
    ],
    [
        0,
        2
    ],
    [
        1,
        3
    ],
    [
        4,
        6
    ],
    [
        5,
        7
    ],
    [
        0,
        4
    ],
    [
        1,
        5
    ],
    [
        2,
        6
    ],
    [
        3,
        7
    ]
];
function materialCoordinates(x, y, z) {
    const section = stem(x);
    const across = y - section.y;
    const up = z - section.z;
    const bark = crossSection(x, across, up, section.radius);
    const cap = stemEnds(x, across, up);
    let nearest = Math.max(bark, cap);
    let sample = [
        x,
        across,
        up,
        smoothstep(cap - bark, -0.010, 0.012)
    ];
    for (const stub of stubs){
        const { along, across, up } = stubCoordinates(stub, x, y, z);
        const distances = stubDistances(stub, along, across, up);
        if (distances.surface < nearest) {
            nearest = distances.surface;
            sample = [
                along + stub.seed,
                across,
                up,
                smoothstep(distances.cap - distances.bark, -0.007, 0.012)
            ];
        }
    }
    if (x > 1.71 && y < 0.02) {
        const crook = crookSection(y);
        const across = (x - crook.x) * crook.correction;
        const up = z - crook.z;
        const wall = crossSection(2.15 + crook.depth, across, up, crook.radius);
        const support = Math.max(wall, -crook.depth, crook.depth - 1.055);
        if (support < nearest) {
            sample = [
                2.15 + crook.depth,
                across,
                up,
                0
            ];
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
    const cornerOffsets = [
        0,
        1,
        width,
        width + 1,
        plane,
        plane + 1,
        plane + width,
        plane + width + 1
    ];
    const yPositions = Array.from({
        length: height
    }, (_, j)=>gridOrigin[1] + j * gridSpacing[1]);
    const crookSections = yPositions.map(crookSection);
    for(let i = 0; i < width; i++){
        const x = gridOrigin[0] + i * gridSpacing[0];
        const section = stem(x);
        const nearby = stubs.filter(({ start })=>Math.abs(start.x - x) < 0.39);
        for(let k = 0; k < depth; k++){
            const z = gridOrigin[2] + k * gridSpacing[2];
            for(let j = 0; j < height; j++){
                const y = yPositions[j];
                if (Math.abs(y - section.y) > 0.3 && (x < 1.71 || y > 0.02)) continue;
                field[k * plane + j * width + i] = sampleField(x, y, z, section, nearby, crookSections[j]);
            }
        }
    }
    const addQuad = (a, b, c, d, positive)=>{
        if (positive) indices.push(a, b, c, a, c, d);
        else indices.push(a, c, b, a, d, c);
    };
    for(let k = 1; k < depth - 1; k++){
        for(let j = 1; j < height - 1; j++){
            for(let i = 1; i < width - 1; i++){
                const offset = k * plane + j * width + i;
                const inside = field[offset] < 0;
                let crossing = false;
                for(let corner = 1; corner < 8; corner++){
                    if (field[offset + cornerOffsets[corner]] < 0 !== inside) {
                        crossing = true;
                        break;
                    }
                }
                if (!crossing) continue;
                let px = 0;
                let py = 0;
                let pz = 0;
                let intersections = 0;
                for (const [first, second] of edges){
                    const a = field[offset + cornerOffsets[first]];
                    const b = field[offset + cornerOffsets[second]];
                    if (a < 0 === b < 0) continue;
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
                if (field[offset + 1] < 0 !== inside) {
                    addQuad(current, vertexIds[offset - width], vertexIds[offset - width - plane], vertexIds[offset - plane], inside);
                }
                if (field[offset + width] < 0 !== inside) {
                    addQuad(current, vertexIds[offset - plane], vertexIds[offset - plane - 1], vertexIds[offset - 1], inside);
                }
                if (field[offset + plane] < 0 !== inside) {
                    addQuad(current, vertexIds[offset - 1], vertexIds[offset - 1 - width], vertexIds[offset - width], inside);
                }
            }
        }
    }
    const geometry = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["BufferGeometry"]();
    geometry.setAttribute('position', new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Float32BufferAttribute"](positions, 3));
    geometry.setAttribute('woodGrain', new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Float32BufferAttribute"](grain, 4));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
}
function buildMaterial() {
    const material = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MeshStandardMaterial"]({
        color: 0xffffff,
        roughness: 0.91
    });
    material.onBeforeCompile = (shader)=>{
        shader.vertexShader = `attribute vec4 woodGrain; varying vec4 vWoodGrain;\n${shader.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWoodGrain = woodGrain;');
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
function createPerch() {
    const branch = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](buildGeometry(), buildMaterial());
    branch.name = 'Weathered hardwood perch';
    branch.castShadow = true;
    branch.receiveShadow = true;
    return branch;
}
if (typeof globalThis.$RefreshHelpers$ === 'object' && globalThis.$RefreshHelpers !== null) {
    __turbopack_context__.k.registerExports(__turbopack_context__.m, globalThis.$RefreshHelpers$);
}
}),"[project]/scene/scene.js [app-client] (ecmascript)",((__turbopack_context__) => {


__turbopack_context__.s([
    "createStudio",
    ()=>createStudio
]);
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/three/build/three.core.js [app-client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$module$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__$3c$locals$3e$__ = __turbopack_context__.i("[project]/node_modules/three/build/three.module.js [app-client] (ecmascript) <locals>");
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$examples$2f$jsm$2f$loaders$2f$HDRLoader$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/three/examples/jsm/loaders/HDRLoader.js [app-client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$examples$2f$jsm$2f$controls$2f$OrbitControls$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/node_modules/three/examples/jsm/controls/OrbitControls.js [app-client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$scene$2f$canary$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/scene/canary.js [app-client] (ecmascript)");
var __TURBOPACK__imported__module__$5b$project$5d2f$scene$2f$perch$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__ = __turbopack_context__.i("[project]/scene/perch.js [app-client] (ecmascript)");
;
;
;
;
;
const backdrop = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Color"]('#28332e');
const yaw = Math.atan2(4.6, 3.4);
const keyYaw = yaw - 1.93;
const up = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](0, 1, 0);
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
    const direction = (x, y)=>{
        const azimuth = ((x + .5) / width - .5) * Math.PI * 2;
        const elevation = (.5 - (y + .5) / height) * Math.PI;
        return new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](Math.cos(elevation) * Math.cos(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.sin(azimuth));
    };
    const luminance = (index)=>data[index] * .2126 + data[index + 1] * .7152 + data[index + 2] * .0722;
    let max = 0;
    let peak = 0;
    for(let i = 0; i < data.length; i += 4){
        const value = luminance(i);
        if (value > max) {
            max = value;
            peak = i / 4;
        }
    }
    const source = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"]();
    const peakX = peak % width;
    const peakY = Math.floor(peak / width);
    for(let y = Math.max(0, peakY - 22); y <= Math.min(height - 1, peakY + 22); y++){
        for(let offset = -30; offset <= 30; offset++){
            const x = (peakX + offset + width) % width;
            const weight = luminance((y * width + x) * 4);
            if (weight > max * .06) source.addScaledVector(direction(x, y), weight);
        }
    }
    return source.normalize();
}
function studioSweep() {
    const material = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["ShaderMaterial"]({
        side: __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["BackSide"],
        depthWrite: false,
        uniforms: {
            center: {
                value: new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Color"]('#4a5c50')
            },
            surround: {
                value: backdrop.clone()
            },
            size: {
                value: new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector2"](1, 1)
            }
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
      }`
    });
    const sweep = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["SphereGeometry"](40, 32, 20), material);
    sweep.renderOrder = -10;
    return sweep;
}
function displacement(initialSpeed, acceleration, drag, seconds) {
    const terminalSpeed = acceleration / drag;
    return terminalSpeed * seconds + (initialSpeed - terminalSpeed) * -Math.expm1(-drag * seconds) / drag;
}
function wingStroke(phase) {
    // The power stroke is shorter than the recovery stroke.
    return Math.cos(phase + .27 * (1 - Math.cos(phase)));
}
function animateBird(bird, t, perchAge) {
    const smooth = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MathUtils"].smoothstep;
    const bodyShake = (start, length, rate)=>{
        const phase = (perchedTime - start) / length;
        if (phase <= 0 || phase >= 1) return 0;
        return Math.sin(Math.PI * phase) ** 2 * Math.sin((perchedTime - start) * rate * Math.PI * 2);
    };
    const grounded = perchAge ?? t - landingTime;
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
        const verticalBrake = gravity + .68 - gravity;
        const height = .5 * verticalBrake * remaining ** 2 * (1 - 2.2 * (1 - arrival) ** 2);
        const liftRipple = .006 * Math.sin(phase) * (1 - contact) * Math.sin(Math.PI * arrival) ** 2;
        group.position.set(-.5 * 1.75 * remaining ** 2 * lateralBrake / metersPerUnit, (height + liftRipple) / metersPerUnit, -.5 * .80 * remaining ** 2 / metersPerUnit);
        const alignment = smooth(arrival, .43, .96);
        group.rotation.set(-.30 * flare * (1 - contact), Math.atan2(1.75 * lateralBrake, .80) * (1 - alignment), .19 * (1 - flare) - .12 * flare * (1 - contact));
        bird.pose({
            spread: (1 - contact) * (1 - .15 * Math.max(0, stroke) * (1 - flare)),
            flap: .76 * stroke * (1 - .74 * flare) + .27 * flare,
            wingSweep: -.21 * flare + .14 * stroke * (1 - flare),
            wingTwist: -.19 * flare + .09 * stroke * (1 - flare),
            grip: smooth(arrival, .68, .96),
            headYaw: -.13 * contact,
            tail: .31 * flare * (1 - contact)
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
        group.position.set(displacement(-.40, -2.25, 1.12, airborne) / metersPerUnit, displacement(.95, 9.23 - gravity, .76, airborne) / metersPerUnit, displacement(.08, .33, 1.12, airborne) / metersPerUnit);
        group.rotation.set(-.24 * smooth(airborne, 0, .09) * (1 - .76 * turn), -1.4 * turn, .30 * turn);
        bird.pose({
            spread: prep * (1 - .24 * Math.max(0, stroke) * smooth(airborne, 0, .18)),
            flap: .72 * stroke,
            wingSweep: .16 * stroke,
            wingTwist: .13 * stroke,
            grip: 1 - smooth(airborne, .008, .12),
            headYaw: (-.13 + .19 * Math.sin((perchAge ?? 8.45) * 1.35)) * (1 - prep),
            crouch: .040 * Math.sin(Math.PI * prep),
            tail: -.20 * turn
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
        blink
    });
}
const inspectionViews = {
    front: [
        0,
        0,
        7
    ],
    back: [
        0,
        0,
        -7
    ],
    left: [
        -7,
        0,
        0
    ],
    right: [
        7,
        0,
        0
    ],
    top: [
        0,
        7,
        0
    ]
};
function setInspectionCamera(camera, view, aspect, controls) {
    const distance = inspectionViews[view];
    const target = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"]();
    if (distance) {
        const top = view === 'top';
        const side = view === 'left' || view === 'right';
        target.set(.25, .16, top ? -.28 : -.16);
        const height = side ? 3.25 : Math.max(top ? 3.05 : 3.36, 5.8 / aspect);
        camera.left = -height * aspect / 2;
        camera.right = height * aspect / 2;
        camera.top = height / 2;
        camera.bottom = -height / 2;
        camera.position.copy(target).add(new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](...distance));
        if (top) camera.up.set(0, 0, -1);
    } else {
        const wholeScene = view === 'orbit';
        const home = view === 'hero';
        target.set(home ? -.06 : wholeScene ? .25 : -.03, wholeScene ? .42 : .64, -.11);
        const scale = wholeScene ? aspect < .8 ? 1.95 : 1.66 : home ? Math.max(1, .92 / aspect) : 1;
        camera.position.copy(target).add(new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector3"](4.6, home ? .9 : 1.14, 3.4).multiplyScalar(scale));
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
async function createStudio(canvas, { view = 'hero', orbit = false, capture = false } = {}) {
    const renderer = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$module$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__$3c$locals$3e$__["WebGLRenderer"]({
        canvas,
        antialias: true,
        powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(capture ? 1 : Math.min(window.devicePixelRatio, 1.8));
    renderer.toneMapping = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["NeutralToneMapping"];
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["PCFShadowMap"];
    const scene = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Scene"]();
    const sweep = studioSweep();
    scene.add(sweep);
    const hdr = await new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$examples$2f$jsm$2f$loaders$2f$HDRLoader$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["HDRLoader"]().setDataType(__TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["FloatType"]).loadAsync('/assets/studio-small-09.hdr');
    const source = brightestSource(hdr.image);
    const rotation = keyYaw - Math.atan2(source.x, source.z);
    source.applyAxisAngle(up, rotation);
    hdr.mapping = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["EquirectangularReflectionMapping"];
    scene.environment = hdr;
    scene.environmentRotation.y = rotation;
    scene.environmentIntensity = .81;
    const key = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["DirectionalLight"](0xfff0d5, 2.1);
    key.position.copy(source).multiplyScalar(7);
    key.target.position.y = .62;
    key.position.y += .62;
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, {
        left: -3.6,
        right: 3.6,
        top: 3,
        bottom: -3,
        near: .15,
        far: 15
    });
    key.shadow.bias = -.00013;
    key.shadow.normalBias = .006;
    key.shadow.radius = 9;
    scene.add(key, key.target);
    scene.add(new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["HemisphereLight"](0xfff6e4, 0x23342d, .38));
    const floorGeometry = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["PlaneGeometry"](100, 100);
    const floorMaterial = sweep.material.clone();
    floorMaterial.uniforms = sweep.material.uniforms;
    floorMaterial.side = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["FrontSide"];
    floorMaterial.depthWrite = true;
    const floor = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](floorGeometry, floorMaterial);
    floor.position.y = -1.08;
    floor.rotation.x = -Math.PI / 2;
    const floorShadow = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Mesh"](floorGeometry, new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["ShadowMaterial"]({
        opacity: .25,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1
    }));
    floorShadow.position.copy(floor.position);
    floorShadow.rotation.copy(floor.rotation);
    floorShadow.receiveShadow = true;
    scene.add(floor, floorShadow);
    const perch = (0, __TURBOPACK__imported__module__$5b$project$5d2f$scene$2f$perch$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["createPerch"])();
    const bird = (0, __TURBOPACK__imported__module__$5b$project$5d2f$scene$2f$canary$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["createCanary"])();
    scene.add(perch, bird.group);
    const camera = inspectionViews[view] ? new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["OrthographicCamera"](-1, 1, 1, -1, .05, 70) : new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["PerspectiveCamera"](view === 'hero' ? 23 : 24, 1, .05, 70);
    const controls = orbit ? new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$examples$2f$jsm$2f$controls$2f$OrbitControls$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["OrbitControls"](camera, canvas) : null;
    if (controls) {
        controls.enableDamping = true;
        controls.enablePan = false;
        controls.minDistance = 2.1;
        controls.maxDistance = 17;
        controls.minPolarAngle = .035;
        controls.maxPolarAngle = Math.PI * .56;
        const keys = {
            ArrowLeft: [
                -1,
                0
            ],
            ArrowRight: [
                1,
                0
            ],
            ArrowUp: [
                0,
                -1
            ],
            ArrowDown: [
                0,
                1
            ]
        };
        canvas.addEventListener('keydown', (event)=>{
            const step = keys[event.key];
            if (!step) return;
            event.preventDefault();
            const offset = camera.position.clone().sub(controls.target);
            const spherical = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Spherical"]().setFromVector3(offset);
            spherical.theta += step[0] * .13;
            spherical.phi = __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["MathUtils"].clamp(spherical.phi + step[1] * .13, controls.minPolarAngle, controls.maxPolarAngle);
            camera.position.copy(controls.target).add(offset.setFromSpherical(spherical));
            controls.update();
        });
    }
    let time = portraitTime;
    let initialized = false;
    const size = new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Vector2"]();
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
    controls?.addEventListener('change', ()=>renderer.render(scene, camera));
    return {
        draw,
        setBackground (value) {
            sweep.material.uniforms.surround.value.set(value);
            sweep.material.uniforms.center.value.set(value).lerp(new __TURBOPACK__imported__module__$5b$project$5d2f$node_modules$2f$three$2f$build$2f$three$2e$core$2e$js__$5b$app$2d$client$5d$__$28$ecmascript$29$__["Color"]('#b6c3a5'), .22);
        },
        reset: ()=>controls?.reset(),
        duration,
        landingTime,
        takeoffTime,
        portraitTime,
        source
    };
}
if (typeof globalThis.$RefreshHelpers$ === 'object' && globalThis.$RefreshHelpers !== null) {
    __turbopack_context__.k.registerExports(__turbopack_context__.m, globalThis.$RefreshHelpers$);
}
})]);})()

//# sourceMappingURL=scene_1od7tk43htc0n._.js.map
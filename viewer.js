import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = (id) => document.getElementById(id);
const host = $('canvas');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 100);
let renderer;
const fail = (message) => {
  $('loading').hidden = false;
  $('loading').querySelector('strong').textContent = 'Unable to load the viewer';
  $('load-detail').textContent = message;
  $('loading').querySelector('.loader').style.display = 'none';
  $('scene-status').textContent = 'LOAD FAILED';
};
window.addEventListener('error', (event) => {
  fail(event.message || 'An unexpected rendering error occurred. Reload to try again.');
});
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
} catch (error) {
  fail('WebGL is unavailable. Enable hardware acceleration and reload.');
  throw error;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
host.appendChild(renderer.domElement);
renderer.domElement.setAttribute('aria-label', 'SWAT character. Drag to orbit, scroll to zoom, right drag to pan.');
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.minDistance = 1.2;
controls.maxDistance = 9;
controls.maxPolarAngle = Math.PI * 0.51;
controls.autoRotateSpeed = 1.3;
const pmrem = new THREE.PMREMGenerator(renderer);
const room = new RoomEnvironment();
const environment = pmrem.fromScene(room, 0.04);
scene.environment = environment.texture;
room.dispose();
pmrem.dispose();
scene.add(new THREE.HemisphereLight(0xdfe8f0, 0x485448, 0.85));
const key = new THREE.DirectionalLight(0xffeddb, 3);
key.position.set(3, 5, 4);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -3, right: 3, top: 4, bottom: -3, near: 0.1, far: 15 });
key.shadow.bias = -0.0002;
key.shadow.normalBias = 0.015;
scene.add(key);
const rim = new THREE.DirectionalLight(0xc7e9de, 2);
rim.position.set(-3, 3, -2);
scene.add(rim);
const platform = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.68, 0.07, 96), new THREE.MeshStandardMaterial({ color: 0x303b37, roughness: 0.86, metalness: 0.15 }));
platform.position.y = -0.045;
platform.receiveShadow = true;
scene.add(platform);
const ring = new THREE.Mesh(new THREE.TorusGeometry(1.58, 0.003, 8, 128), new THREE.MeshBasicMaterial({ color: 0x8fa778 }));
ring.rotation.x = -Math.PI / 2;
ring.position.y = -0.008;
scene.add(ring);
const grid = new THREE.GridHelper(12, 48, 0x506050, 0x394641);
grid.position.y = -0.085;
grid.material.transparent = true;
grid.material.opacity = 0.16;
scene.add(grid);

let model, skeleton, skeletonRoot;
let bones = new Map();
let playing = true;
let motion = 'crawl';
let time = 0;
const durations = { crawl: 2.4, idle: 4, walk: 1.2, salute: 4, pose: 4 };
const names = { crawl: 'Low crawl', idle: 'Idle', walk: 'Walk cycle', salute: 'Salute', pose: 'Original pose' };
const rest = new Map();
const offsetRotation = new THREE.Quaternion();
const offsetEuler = new THREE.Euler();
function rotate(name, x = 0, y = 0, z = 0) {
  const bone = bones.get(name);
  if (!bone) return;
  offsetRotation.setFromEuler(offsetEuler.set(x, y, z));
  bone.quaternion.copy(rest.get(bone).quaternion).multiply(offsetRotation);
}
// Two-bone IK keeps each limb on a deliberate contact path instead of
// independently oscillating joints (which makes hands and knees float).
function solveLimb(upperName, lowerName, endName, target, pole) {
  const upper = bones.get(upperName), lower = bones.get(lowerName), end = bones.get(endName);
  if (!upper || !lower || !end) return;
  model.updateWorldMatrix(true, true);
  const origin = upper.getWorldPosition(new THREE.Vector3());
  const middle = lower.getWorldPosition(new THREE.Vector3());
  const tip = end.getWorldPosition(new THREE.Vector3());
  const a = origin.distanceTo(middle), b = middle.distanceTo(tip);
  const direction = target.clone().sub(origin);
  const distance = THREE.MathUtils.clamp(direction.length(), Math.abs(a - b) + 0.001, a + b - 0.001);
  direction.normalize();
  const bend = pole.clone().sub(origin);
  bend.addScaledVector(direction, -bend.dot(direction)).normalize();
  const along = (a * a + distance * distance - b * b) / (2 * distance);
  const elbow = origin.clone().addScaledVector(direction, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
  const align = (joint, child, destination) => {
    const start = joint.getWorldPosition(new THREE.Vector3());
    const from = child.getWorldPosition(new THREE.Vector3()).sub(start).normalize();
    const to = destination.clone().sub(start).normalize();
    const world = joint.getWorldQuaternion(new THREE.Quaternion());
    world.premultiply(new THREE.Quaternion().setFromUnitVectors(from, to));
    const parent = joint.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    joint.quaternion.copy(parent.multiply(world));
    joint.updateWorldMatrix(false, true);
  };
  align(upper, lower, elbow);
  align(lower, end, origin.clone().addScaledVector(direction, distance));
}
function contactPath(cycle, front, back, height, lift) {
  const p = ((cycle % 1) + 1) % 1;
  const stance = 0.64;
  if (p < stance) return { z: THREE.MathUtils.lerp(front, back, p / stance), y: height };
  const u = (p - stance) / (1 - stance);
  const ease = u * u * (3 - 2 * u);
  return { z: THREE.MathUtils.lerp(back, front, ease), y: height + lift * Math.sin(Math.PI * u) ** 2 };
}
function poseAt(t) {
  for (const [bone, transform] of rest) {
    bone.quaternion.copy(transform.quaternion);
    bone.position.copy(transform.position);
  }
  if (motion === 'pose') return;
  const phase = t / durations[motion] * Math.PI * 2;
  const hips = bones.get('Hips');
  // Source bones use centimeters; the scene wrapper normalizes the model to 1.9m.
  rotate('LeftArm', 0, 0, -1.35);
  rotate('RightArm', 0, 0, 1.35);
  rotate('LeftForeArm', 0, -0.12, -0.08);
  rotate('RightForeArm', 0, 0.12, 0.08);
  if (motion === 'crawl') {
    const stride = Math.sin(phase);
    rotate('Hips', Math.PI / 2 - 0.06, 0, 0.018 * stride);
    if (hips) {
      hips.position.y = 23 + 0.35 * Math.cos(phase * 2);
      hips.position.x += 0.7 * stride;
      hips.position.z = -17;
    }
    rotate('Spine', -0.025, 0.018 * stride, 0);
    rotate('Spine1', -0.035, 0, -0.02 * stride);
    rotate('Neck', -0.18, 0, 0);
    rotate('Head', -0.32, -0.025 * stride, 0);
    for (const [side, sign, offset] of [['Left', 1, 0], ['Right', -1, 0.5]]) {
      const cycle = t / durations.crawl + offset;
      const hand = contactPath(cycle, 0.79, 0.55, 0.075, 0.065);
      solveLimb(`${side}Arm`, `${side}ForeArm`, `${side}Hand`,
        new THREE.Vector3(sign * 0.29, hand.y, hand.z),
        new THREE.Vector3(sign * 0.6, 0.08, 0.35));
      // Knee moves opposite the hand; the shin stays close to the ground.
      const foot = contactPath(cycle + 0.5, -0.86, -1.12, 0.09, 0.055);
      solveLimb(`${side}UpLeg`, `${side}Leg`, `${side}Foot`,
        new THREE.Vector3(sign * 0.22, foot.y, foot.z),
        new THREE.Vector3(sign * 0.42, 0.015, -0.53));
      rotate(`${side}Foot`, -0.12, 0, 0);
      // Keep palms facing down and fingers pointing forward, independent
      // of the elbow's changing bend angle.
      const wrist = bones.get(`${side}Hand`);
      const palmWorld = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -sign * Math.PI / 2, 0));
      wrist.quaternion.copy(wrist.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(palmWorld));
    }
  } else if (motion === 'idle') {
    rotate('Spine1', 0.014 * Math.sin(phase), 0, 0.012 * Math.sin(phase));
    rotate('Head', 0, 0.035 * Math.sin(phase), 0);
    if (hips) hips.position.y += 0.35 * Math.sin(phase);
  } else if (motion === 'walk') {
    const stride = Math.sin(phase);
    rotate('LeftUpLeg', 0.5 * stride, 0, 0);
    rotate('RightUpLeg', -0.5 * stride, 0, 0);
    rotate('LeftLeg', -0.65 * Math.max(0, -stride), 0, 0);
    rotate('RightLeg', -0.65 * Math.max(0, stride), 0, 0);
    rotate('LeftFoot', 0.16 * stride, 0, 0);
    rotate('RightFoot', -0.16 * stride, 0, 0);
    rotate('LeftArm', -0.32 * stride, 0, -1.35);
    rotate('RightArm', 0.32 * stride, 0, 1.35);
    rotate('Spine1', 0, 0.045 * stride, 0);
    if (hips) hips.position.y += 1.2 * (1 - Math.cos(2 * phase));
  } else if (motion === 'salute') {
    const p = t / durations.salute;
    const smooth = (v) => { v = THREE.MathUtils.clamp(v, 0, 1); return v * v * (3 - 2 * v); };
    const amount = smooth(p / 0.22) * (1 - smooth((p - 0.65) / 0.25));
    rotate('RightArm', -0.3 * amount, -0.35 * amount, 1.35 - 0.95 * amount);
    rotate('RightForeArm', 0, 0.12 + 0.35 * amount, 0.08 + 1.95 * amount);
    rotate('RightHand', 0, -0.2 * amount, -0.2 * amount);
    rotate('Head', 0, -0.07 * amount, 0);
  }
}
function resetCamera(view = 'perspective') {
  const positions = motion === 'crawl'
    ? { front: [0, 1.05, 3.4], side: [3.5, 0.9, -0.1], perspective: [2.65, 1.6, 2.65] }
    : { front: [0, 1.1, 4.5], side: [4.5, 1.1, 0], perspective: [2.7, 1.75, 4.2] };
  camera.position.set(...positions[view]);
  controls.target.set(0, motion === 'crawl' ? 0.35 : 0.95, 0);
  controls.update();
  document.querySelectorAll('[data-view]').forEach((button) => button.classList.toggle('selected', button.dataset.view === view));
}
resetCamera();
function resize() {
  const { width, height } = host.getBoundingClientRect();
  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}
new ResizeObserver(resize).observe(host);
resize();

const loader = new GLTFLoader();
loader.load('./game_ready_swat_character.glb', (gltf) => {
  model = gltf.scene;
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const scale = 1.9 / size.y;
  const wrapper = new THREE.Group();
  wrapper.scale.setScalar(scale);
  wrapper.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
  wrapper.add(model);
  scene.add(wrapper);
  let vertices = 0;
  const materials = new Set();
  model.traverse((object) => {
    if (object.isBone) {
      rest.set(object, { position: object.position.clone(), quaternion: object.quaternion.clone() });
      bones.set(object.name.replace(/^.*:/, '').replace(/^swat/, '').replace(/_0*\d+$/, ''), object);
      if (!skeletonRoot) skeletonRoot = object;
    }
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      // Animated bounds may extend beyond the bind-pose bounding sphere.
      object.frustumCulled = false;
      vertices += object.geometry.attributes.position.count;
      (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) => materials.add(material));
    }
  });
  skeleton = new THREE.SkeletonHelper(skeletonRoot || model);
  skeleton.material.depthTest = false;
  skeleton.material.transparent = true;
  skeleton.material.opacity = 0.8;
  skeleton.visible = $('skeleton').checked;
  skeleton.renderOrder = 10;
  scene.add(skeleton);
  $('vertices').textContent = vertices.toLocaleString();
  $('bones').textContent = `${rest.size} bones`;
  $('wireframe').addEventListener('change', (event) => materials.forEach((material) => { material.wireframe = event.target.checked; }));
  $('loading').hidden = true;
  $('scene-status').textContent = 'RIG READY / PROCEDURAL MOTION';
  $('play').disabled = false;
  poseAt(time);
}, (event) => {
  if (event.total) $('load-detail').textContent = `Loading geometry & textures… ${Math.round(event.loaded / event.total * 100)}%`;
}, (error) => {
  console.error(error);
  fail('Could not load the GLB. Serve this folder over HTTP and check your network connection.');
});

function updatePlayback() {
  $('play').textContent = playing ? 'Ⅱ' : '▶';
  $('play').setAttribute('aria-label', playing ? 'Pause animation' : 'Play animation');
}
$('play').addEventListener('click', () => { playing = !playing; updatePlayback(); });
$('motions').addEventListener('click', (event) => {
  const button = event.target.closest('[data-motion]');
  if (!button) return;
  motion = button.dataset.motion;
  time = 0;
  resetCamera();
  $('motion-name').textContent = names[motion];
  document.querySelectorAll('[data-motion]').forEach((item) => {
    item.classList.toggle('active', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  });
  if (model) poseAt(time);
});
$('timeline').addEventListener('input', (event) => {
  time = Number(event.target.value) * durations[motion];
  if (model) poseAt(time);
});
$('speed').addEventListener('input', (event) => { $('speed-value').textContent = `${Number(event.target.value).toFixed(2).replace(/0$/, '')}×`; });
$('skeleton').addEventListener('change', (event) => { if (skeleton) skeleton.visible = event.target.checked; });
$('rotate').addEventListener('change', (event) => { controls.autoRotate = event.target.checked; });
$('reset').addEventListener('click', () => resetCamera());
document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => resetCamera(button.dataset.view)));
window.addEventListener('keydown', (event) => {
  if (event.target.matches('input, button, a, textarea, select') || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.code === 'Space') { event.preventDefault(); if (model) { playing = !playing; updatePlayback(); } }
  if (event.key.toLowerCase() === 'r') resetCamera();
});
// Read-only scene diagnostics for checking motion and ground clearance.
export function inspectMotion() {
  scene.updateMatrixWorld(true);
  const joints = {};
  for (const name of ['Hips', 'Head', 'LeftHand', 'RightHand', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot']) {
    const bone = bones.get(name);
    if (bone) joints[name] = bone.getWorldPosition(new THREE.Vector3()).toArray();
  }
  return { motion, time, playing, frames: renderer.info.render.frame, boneNames: [...bones.keys()], joints };
}
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const delta = Math.min(clock.getDelta(), 0.05);
  if (model) {
    if (playing) time = (time + delta * Number($('speed').value)) % durations[motion];
    poseAt(time);
    $('timeline').value = time / durations[motion];
    $('time').textContent = `${time.toFixed(2)} / ${durations[motion].toFixed(2)} s`;
  }
  controls.update();
  renderer.render(scene, camera);
});

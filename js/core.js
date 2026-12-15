// 公共底座：渲染器、场景、相机、视角控制、太阳光（2026-10-30 从 index.html 拆出；主页面的变量写 shared.名字，见 web/CLAUDE.md「模块」）
import * as THREE from 'three';
import { computeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
// 合并后单个网格三角面很多，用 BVH 加速点选。先按包围球筛掉（three 自带的射线也这样，BVH 版不筛）：
// 第一人称每帧对 300 多个网格打几十条短射线，不筛的话每个网格都要求一次逆矩阵、进一次 BVH
const _rcSphere = new THREE.Sphere();
THREE.Mesh.prototype.raycast = function (raycaster, intersects) {
  const g = this.geometry, ray = raycaster.ray;
  if (g.boundsTree) {
    if (!g.boundingSphere) g.computeBoundingSphere();
    _rcSphere.copy(g.boundingSphere).applyMatrix4(this.matrixWorld);
    if (!ray.intersectsSphere(_rcSphere) || ray.origin.distanceTo(_rcSphere.center) - _rcSphere.radius > raycaster.far) return;
  }
  acceleratedRaycast.call(this, raycaster, intersects);
};

export function isDesktop() {
  const ua = navigator.userAgent;
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const mobile = navigator.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || touchMac;
  return !mobile && matchMedia('(pointer: fine)').matches && matchMedia('(hover: hover)').matches;
}

const app = document.getElementById('app');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch (error) {
  window.dispatchEvent(new Event('graphicsfailure'));
  throw error;
}
const PR_MAX = Math.min(devicePixelRatio, matchMedia('(pointer: coarse)').matches ? 1.5 : 2); // 像素比上限：触屏（手机）1.5，3 倍屏上和 2 肉眼分不出、少画 44% 像素（2026-11-02 对比截图）
renderer.setPixelRatio(PR_MAX);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // 渲染循环里按需设 needsUpdate（太阳转了/门在动/积雪在变）

app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcfd8dc);
export const roomEnvironment = (() => {
  const generator = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x141210);
  // Balanced Nordic timber cabin IBL: warm dark cedar box + 2700K ceiling + hearth glow + cool northern doorway sky.
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(10, 6, 10),
    new THREE.MeshBasicMaterial({ color: 0x261f18, side: THREE.BackSide })
  );
  envScene.add(box);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.MeshBasicMaterial({ color: 0x17130f })
  );
  floor.rotation.x = -Math.PI / 2; floor.position.y = -2.95; envScene.add(floor);
  const warmLamp1 = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 3.0),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.08, 0.88, 0.66) })
  );
  warmLamp1.position.set(1.4, 2.6, -1.0); warmLamp1.rotation.x = Math.PI / 2; envScene.add(warmLamp1);
  const warmHearth = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 2.0),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.38, 0.72, 0.30) })
  );
  warmHearth.position.set(2.8, -0.8, -2.5); warmHearth.lookAt(0, 0, 0); envScene.add(warmHearth);
  const coolDoor = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 3.2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.62, 0.74, 0.86) })
  );
  coolDoor.position.set(-1.6, 0.1, 4.9); coolDoor.rotation.y = Math.PI; envScene.add(coolDoor);
  const coolSide = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 2.8),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.42, 0.50, 0.58) })
  );
  coolSide.position.set(-4.9, 0.2, 1.2); coolSide.rotation.y = Math.PI / 2; envScene.add(coolSide);
  const texture = generator.fromScene(envScene, 0.04).texture;
  envScene.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  generator.dispose();
  return texture;
})();
scene.environment = roomEnvironment;
scene.environmentIntensity = 0.5;

const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.05, 800);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.92; // 允许从下往上看天/天花板；不钻地由渲染循环里的离地下限管
controls.autoRotateSpeed = -0.6; // 负数 = 从上往下看相机逆时针绕小屋转（开场结尾按同一角速度衔接）

scene.add(new THREE.HemisphereLight(0xdfeaf2, 0x6b5a45, 0.8));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.015;
scene.add(sun, sun.target);
const hemi = scene.children.find((o) => o.isHemisphereLight);


// 页面元素、中英切换小工具（原在太阳面板那段）
const $ = (id) => document.getElementById(id);
// 中英切换：lang() 当前语言；lbl 生成中英两份，CSS 只显示当前那份（切换时不用重画）
const lang = () => document.documentElement.dataset.lang;
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const lbl = (en, zh) => `<span class="en">${esc(en)}</span><span class="zh">${esc(zh)}</span>`;

const RM = matchMedia('(prefers-reduced-motion: reduce)'); // 系统开了「减少动态效果」：开场不飞、镜头不慢推、换房间直接到、走路不起伏（RM.matches 是活的，设置里改了立刻生效）

export { scene, sun, hemi, renderer, camera, controls, $, lang, esc, lbl, PR_MAX, RM };

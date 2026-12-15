import * as THREE from 'three';

// Rhino exports one group of six hard-edged quads per shake. Work before the
// layer merge so the snow profile, pick BVH and shadows all see the same cut.
export function shapeShingles(root) {
  root.traverse(tile => {
    if (!/^shingle_[LR]_/.test(tile.name) || tile.userData.shaped || tile.children.length !== 6) return;
    const faces = tile.children;
    // Leave the non-rectangular pieces surrounding the flue intact.
    if (!faces.every(f => f.isMesh && f.geometry.index?.count === 6 && f.geometry.attributes.position.count === 4 && !f.geometry.attributes.color)) return;
    const box = new THREE.Box3();
    for (const face of faces) {
      face.geometry.computeBoundingBox();
      box.union(face.geometry.boundingBox);
    }
    const centre = box.getCenter(new THREE.Vector3());
    const width = box.max.z - box.min.z;
    if (width < .035) return;
    // Draco quantizes each primitive independently. Snap sub-millimetre
    // differences before bending so both sides of each edge remain coincident.
    const corners = [];
    for (const face of faces) {
      const attr = face.geometry.attributes.position;
      for (let i=0; i<attr.count; i++) {
        const p = new THREE.Vector3().fromBufferAttribute(attr,i);
        const match = corners.find(q => q.distanceToSquared(p) < 1e-6);
        if (match) attr.setXYZ(i,match.x,match.y,match.z);
        else corners.push(p);
      }
    }
    const sign = Math.sign(centre.x);
    const seed = Math.sin(centre.z * 117.3 + centre.x * 249.7) * 2513.7;
    const k = seed - Math.floor(seed), cuts = 6;
    const chip = 1 + Math.floor(5 * k);
    const bend = p => {
      const u = (p.z - centre.z) / width;
      const lip = THREE.MathUtils.smoothstep(sign * (p.x - centre.x), .02, .18);
      const nick = Math.max(0, 1 - Math.abs((u + .5) * cuts - chip)) * (.007 + .014 * k);
      p.x += sign * lip * (.019 * Math.sin(seed) - nick + .014 * u * Math.cos(seed));
      p.y += lip * (.009 * Math.cos(seed) + .022 * u * u + .65 * nick);
      p.z -= u * .003;
      return p;
    };
    for (const face of faces) {
      const g = face.geometry, {position, uv, normal} = g.attributes;
      const read = i => new THREE.Vector3().fromBufferAttribute(position, i);
      const ids = [0,1,2,3].sort((a,b) => position.getZ(a) - position.getZ(b));
      if (position.getZ(ids[3]) - position.getZ(ids[0]) < width * .5) {
        for (const i of ids) {
          const p = bend(read(i));
          position.setXYZ(i,p.x,p.y,p.z);
        }
        g.computeVertexNormals();
        g.computeBoundingBox();
        g.computeBoundingSphere();
        continue;
      }
      // Pair the near and far corners of each long edge, independent of Draco vertex order.
      if (read(ids[0]).distanceToSquared(read(ids[3])) < read(ids[0]).distanceToSquared(read(ids[2]))) {
        [ids[2],ids[3]] = [ids[3],ids[2]];
      }
      const a = read(ids[0]), b = read(ids[1]), c = read(ids[2]);
      const forward = b.sub(a).cross(c.sub(a)).dot(new THREE.Vector3().fromBufferAttribute(normal,0)) > 0;
      const xyz = [], st = [], index = [];
      for (let i=0; i<=cuts; i++) {
        const t = i / cuts;
        for (let j=0; j<2; j++) {
          const l = ids[j], r = ids[j+2];
          bend(read(l).lerp(read(r),t)).toArray(xyz,xyz.length);
          st.push(THREE.MathUtils.lerp(uv.getX(l),uv.getX(r),t),THREE.MathUtils.lerp(uv.getY(l),uv.getY(r),t));
        }
        const n = i*2;
        if (i < cuts) index.push(...(forward ? [n,n+1,n+2,n+2,n+1,n+3] : [n,n+2,n+1,n+2,n+3,n+1]));
      }
      const shaped = new THREE.BufferGeometry();
      shaped.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
      shaped.setAttribute('uv',new THREE.Float32BufferAttribute(st,2));
      shaped.setIndex(index);
      shaped.computeVertexNormals();
      face.geometry = shaped;
    }
    tile.userData.shaped = true;
  });
}

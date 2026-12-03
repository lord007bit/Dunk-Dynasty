import { VerletNet } from '../../packages/engine/src/phys/verlet.ts';
const rimC = { x: -3, y: 3.05, z: 0 };
const anchors = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * Math.PI * 2;
  return { x: rimC.x + Math.cos(a) * 0.2286, y: rimC.y, z: rimC.z + Math.sin(a) * 0.2286 };
});
const net = new VerletNet({ anchors, segments: 6, segLength: 0.42 / 6, iterations: 3 });
const init = net.points.map(p => ({ x: p.x, y: p.y, z: p.z }));
let maxD = 0;
const ball = { x: rimC.x + 0.08, y: rimC.y + 0.5, z: rimC.z, vx: -0.2, vy: -3, vz: 0, radius: 0.1213 };
const dt = 1 / 120;
for (let i = 0; i < 200; i++) {
  // crude gravity integration for the ball (sim-equivalent)
  ball.vy += -9.81 * dt;
  ball.x += ball.vx * dt; ball.y += ball.vy * dt; ball.z += ball.vz * dt;
  net.step(dt, ball);
  for (let k = 0; k < net.points.length; k++) {
    const d = Math.hypot(net.points[k].x - init[k].x, net.points[k].y - init[k].y, net.points[k].z - init[k].z);
    if (d > maxD) maxD = d;
  }
}
console.log('maxDisplace', maxD.toFixed(4));
let overlapCount = 0;
for (const p of net.points) {
  const d = Math.hypot(p.x - ball.x, p.y - ball.y, p.z - ball.z);
  if (d < 0.1313) overlapCount++;
}
console.log('final overlaps', overlapCount, 'ballY', ball.y.toFixed(2));
// where is the ball at rim plane crossing?
console.log('rest ring radii:', [1,2,3,4,5,6].map(k => (0.2286*(1-0.35*k/6)).toFixed(3)).join(','));

// Deny Everything: a golden retriever, an exploded sofa cushion, and
// absolutely no remorse. Draws one 1024x1024 editorial cartoon PNG with
// nothing but Node built-ins: shapes are rasterised into a pixel buffer
// at 2x and box-downsampled for clean anti-aliased edges, then encoded
// as a PNG by hand (zlib does the compression, CRCs are computed here).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

type Color = [number, number, number];

const SIZE = 1024;
const SS = 2; // supersampling factor
const DEV = SIZE * SS;
const pixels = new Uint8ClampedArray(DEV * DEV * 3);

// ---- palette: warm wall, teal sofa, golden dog, white fluff ----
const INK: Color = [62, 38, 28];
const WALL: Color = [247, 220, 183];
const WALL_SHADE: Color = [238, 203, 158];
const FLOOR: Color = [166, 110, 72];
const FLOOR_LINE: Color = [138, 88, 55];
const RUG: Color = [178, 62, 58];
const RUG_EDGE: Color = [140, 44, 44];
const SOFA: Color = [31, 122, 120];
const SOFA_DARK: Color = [22, 92, 94];
const SOFA_LIGHT: Color = [52, 150, 145];
const SOFA_SEAM: Color = [18, 74, 78];
const FLUFF: Color = [255, 253, 247];
const FLUFF_SHADE: Color = [226, 233, 235];
const FLUFF_LINE: Color = [150, 168, 175];
const GOLD: Color = [232, 164, 62];
const GOLD_DARK: Color = [201, 128, 42];
const GOLD_DEEP: Color = [172, 102, 34];
const CREAM: Color = [255, 236, 199];
const NOSE: Color = [58, 36, 34];
const COLLAR: Color = [196, 48, 49];
const TAG: Color = [245, 197, 66];
const PAD: Color = [146, 84, 70];
const BLUSH: Color = [240, 150, 110];

// Deterministic pseudo-randomness so every run draws the same picture.
let seed = 20261215;
function rand(): number {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function between(lo: number, hi: number): number {
  return lo + rand() * (hi - lo);
}

// ---- raster helpers (all coordinates in the 1024 logical space) ----
function setDevice(x: number, y: number, c: Color): void {
  if (x < 0 || y < 0 || x >= DEV || y >= DEV) return;
  const i = (y * DEV + x) * 3;
  pixels[i] = c[0];
  pixels[i + 1] = c[1];
  pixels[i + 2] = c[2];
}

function fillWhere(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  inside: (x: number, y: number) => boolean,
  c: Color,
): void {
  const x0 = Math.max(0, Math.floor(minX * SS));
  const y0 = Math.max(0, Math.floor(minY * SS));
  const x1 = Math.min(DEV - 1, Math.ceil(maxX * SS));
  const y1 = Math.min(DEV - 1, Math.ceil(maxY * SS));
  for (let dy = y0; dy <= y1; dy++) {
    const ly = (dy + 0.5) / SS;
    for (let dx = x0; dx <= x1; dx++) {
      if (inside((dx + 0.5) / SS, ly)) setDevice(dx, dy, c);
    }
  }
}

function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  c: Color,
  outline = 0,
): void {
  if (outline > 0) ellipse(cx, cy, rx + outline, ry + outline, rot, INK, 0);
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const reach = Math.max(rx, ry) + 2;
  fillWhere(cx - reach, cy - reach, cx + reach, cy + reach, (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const u = (dx * cos + dy * sin) / rx;
    const v = (-dx * sin + dy * cos) / ry;
    return u * u + v * v <= 1;
  }, c);
}

function circle(cx: number, cy: number, r: number, c: Color, outline = 0): void {
  ellipse(cx, cy, r, r, 0, c, outline);
}

// Rounded rectangle via a signed-distance test.
function rrect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  c: Color,
  outline = 0,
): void {
  if (outline > 0) {
    rrect(x - outline, y - outline, w + outline * 2, h + outline * 2, r + outline, INK, 0);
  }
  const cx = x + w / 2;
  const cy = y + h / 2;
  const hx = w / 2 - r;
  const hy = h / 2 - r;
  fillWhere(x - 2, y - 2, x + w + 2, y + h + 2, (px, py) => {
    const qx = Math.abs(px - cx) - hx;
    const qy = Math.abs(py - cy) - hy;
    const ax = Math.max(qx, 0);
    const ay = Math.max(qy, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) <= r;
  }, c);
}

function polygon(points: Array<[number, number]>, c: Color, outline = 0): void {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  fillWhere(
    Math.min(...xs) - 2,
    Math.min(...ys) - 2,
    Math.max(...xs) + 2,
    Math.max(...ys) + 2,
    (x, y) => {
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    },
    c,
  );
  if (outline > 0) {
    const closed = [...points, points[0]];
    polyline(closed, outline * 2, INK);
  }
}

function segment(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  c: Color,
): void {
  const r = width / 2;
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy || 1;
  fillWhere(
    Math.min(x1, x2) - r - 2,
    Math.min(y1, y2) - r - 2,
    Math.max(x1, x2) + r + 2,
    Math.max(y1, y2) + r + 2,
    (x, y) => {
      let t = ((x - x1) * vx + (y - y1) * vy) / len2;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (x1 + t * vx), y - (y1 + t * vy)) <= r;
    },
    c,
  );
}

function polyline(points: Array<[number, number]>, width: number, c: Color): void {
  for (let i = 0; i + 1 < points.length; i++) {
    segment(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], width, c);
  }
}

// Smooth curve through points (Catmull-Rom), stroked at the given width.
function curve(points: Array<[number, number]>, width: number, c: Color): void {
  const pts: Array<[number, number]> = [];
  const ext = [points[0], ...points, points[points.length - 1]];
  for (let i = 0; i + 3 < ext.length; i++) {
    const [p0, p1, p2, p3] = [ext[i], ext[i + 1], ext[i + 2], ext[i + 3]];
    for (let s = 0; s < 16; s++) {
      const t = s / 16;
      const t2 = t * t;
      const t3 = t2 * t;
      pts.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  pts.push(points[points.length - 1]);
  polyline(pts, width, c);
}

// One puff of cushion stuffing: overlapping outlined bubbles.
function puff(cx: number, cy: number, r: number): void {
  const lobes = 7;
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + between(-0.3, 0.3);
    const d = r * between(0.35, 0.62);
    const lr = r * between(0.42, 0.62);
    const lx = cx + Math.cos(a) * d;
    const ly = cy + Math.sin(a) * d * 0.82;
    circle(lx, ly, lr + 3.5, FLUFF_LINE);
    circle(lx, ly, lr, FLUFF);
  }
  circle(cx, cy, r * 0.55 + 3.5, FLUFF_LINE);
  circle(cx, cy, r * 0.55, FLUFF);
}

// A small drifting wisp of fluff, mid-air.
function wisp(cx: number, cy: number, r: number): void {
  circle(cx - r * 0.6, cy + r * 0.15, r * 0.62 + 3, FLUFF_LINE);
  circle(cx + r * 0.55, cy + r * 0.2, r * 0.58 + 3, FLUFF_LINE);
  circle(cx, cy - r * 0.3, r * 0.72 + 3, FLUFF_LINE);
  circle(cx - r * 0.6, cy + r * 0.15, r * 0.62, FLUFF);
  circle(cx + r * 0.55, cy + r * 0.2, r * 0.58, FLUFF);
  circle(cx, cy - r * 0.3, r * 0.72, FLUFF);
}

// ---- the room ----
function drawRoom(): void {
  fillWhere(0, 0, SIZE, 712, () => true, WALL);
  // subtle wall panels
  for (const x of [128, 384, 640, 896]) {
    rrect(x - 95, 56, 190, 560, 18, WALL_SHADE);
    rrect(x - 83, 68, 166, 536, 14, WALL);
  }
  fillWhere(0, 700, SIZE, 934, () => true, FLOOR);
  segment(0, 700, SIZE, 700, 8, INK);
  for (let y = 742; y < 934; y += 48) segment(0, y, SIZE, y, 4, FLOOR_LINE);
  for (const [x, y] of [[180, 742], [520, 790], [820, 742], [330, 838], [700, 886]] as Array<[number, number]>) {
    segment(x, y, x, y + 48, 4, FLOOR_LINE);
  }
  // rug the fluff has colonised
  ellipse(512, 888, 452, 62, 0, RUG_EDGE, 5);
  ellipse(512, 884, 420, 52, 0, RUG);
  ellipse(512, 884, 330, 38, 0, RUG_EDGE);
  ellipse(512, 884, 300, 32, 0, RUG);

  // a picture knocked crooked by the blast
  polygon([[92, 108], [268, 76], [292, 224], [116, 256]], [122, 82, 52], 5);
  polygon([[112, 122], [252, 96], [272, 210], [132, 236]], [168, 205, 220]);
  circle(226, 132, 22, TAG);
  polygon([[126, 224], [188, 152], [232, 196], [258, 168], [268, 204], [138, 230]], [96, 150, 96]);
  // a clock, also crooked, hands frozen at the moment of the crime
  circle(856, 158, 74, [122, 82, 52], 5);
  circle(856, 158, 62, CREAM);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.35;
    segment(
      856 + Math.cos(a) * 50, 158 + Math.sin(a) * 50,
      856 + Math.cos(a) * 58, 158 + Math.sin(a) * 58, 5, INK,
    );
  }
  segment(856, 158, 884, 128, 8, INK);
  segment(856, 158, 826, 176, 8, INK);
  circle(856, 158, 8, COLLAR);
}

// ---- the sofa, before the dog sits in the wreckage ----
function drawSofa(): void {
  // legs
  rrect(168, 812, 34, 66, 8, [110, 70, 44], 4);
  rrect(822, 812, 34, 66, 8, [110, 70, 44], 4);
  // back
  rrect(118, 318, 788, 396, 64, SOFA, 7);
  // surviving back cushions, leaning away from the blast
  rrect(152, 352, 238, 300, 42, SOFA_LIGHT, 6);
  rrect(634, 352, 238, 300, 42, SOFA_LIGHT, 6);
  for (const x of [271, 753]) {
    circle(x, 500, 13, SOFA_DARK, 4);
    curve([[x - 70, 430], [x, 462], [x + 70, 430]], 5, SOFA_SEAM);
    curve([[x - 70, 570], [x, 538], [x + 70, 570]], 5, SOFA_SEAM);
  }
  // the centre back cushion: a torn shell with stuffing escaping
  polygon(
    [[404, 360], [620, 360], [634, 500], [586, 452], [548, 540], [506, 458], [462, 546], [428, 452], [392, 512]],
    SOFA_DARK, 6,
  );
  // seat base and the two intact seat cushions
  rrect(140, 664, 744, 168, 40, SOFA_DARK, 7);
  rrect(158, 638, 252, 92, 34, SOFA_LIGHT, 6);
  rrect(614, 638, 252, 92, 34, SOFA_LIGHT, 6);
  // arms
  rrect(64, 512, 168, 320, 58, SOFA, 7);
  rrect(792, 512, 168, 320, 58, SOFA, 7);
  ellipse(148, 540, 72, 40, 0, SOFA_LIGHT, 5);
  ellipse(876, 540, 72, 40, 0, SOFA_LIGHT, 5);
  curve([[104, 620], [148, 650], [192, 620]], 5, SOFA_SEAM);
  curve([[832, 620], [876, 650], [920, 620]], 5, SOFA_SEAM);
}

// Torn flaps of the exploded seat cushion, curling outward.
function drawTornCushion(): void {
  const flaps: Array<Array<[number, number]>> = [
    [[356, 700], [452, 646], [470, 712], [404, 756], [372, 716], [338, 748]],
    [[668, 700], [572, 646], [554, 712], [620, 756], [652, 716], [686, 748]],
    [[430, 758], [512, 706], [594, 758], [556, 796], [512, 762], [468, 796]],
  ];
  for (const flap of flaps) polygon(flap, SOFA_LIGHT, 6);
  // burst seam stitching, snapped
  polyline([[392, 690], [428, 664], [452, 692], [486, 660]], 5, CREAM);
  polyline([[632, 690], [596, 664], [572, 692], [538, 660]], 5, CREAM);
}

// ---- the explosion of fluff the dog is sitting in ----
function drawFluffField(): void {
  // the main drift, mounded on the seat and spilling over the front
  const drift: Array<[number, number, number]> = [
    [300, 640, 92], [724, 640, 92], [392, 596, 104], [632, 596, 104],
    [512, 626, 118], [262, 716, 78], [762, 716, 78], [368, 730, 88],
    [656, 730, 88], [512, 748, 96], [452, 676, 84], [572, 676, 84],
  ];
  for (const [x, y, r] of drift) puff(x, y, r);
  // fluff colonising the arms and the surviving cushions
  puff(150, 512, 52);
  puff(876, 506, 56);
  puff(238, 646, 48);
  puff(788, 646, 48);
  // drifts on the rug and floor
  puff(196, 862, 64);
  puff(838, 868, 70);
  puff(512, 884, 56);
  puff(96, 806, 44);
  puff(934, 800, 46);
  // airborne wisps with little motion ticks
  const wisps: Array<[number, number, number]> = [
    [196, 300, 34], [828, 286, 38], [300, 196, 26], [724, 182, 28],
    [120, 448, 28], [906, 438, 30], [420, 120, 22], [612, 108, 20],
  ];
  for (const [x, y, r] of wisps) {
    wisp(x, y, r);
    segment(x - r - 26, y + 6, x - r - 6, y + 2, 5, FLUFF_LINE);
    segment(x + r + 6, y - 8, x + r + 26, y - 12, 5, FLUFF_LINE);
  }
  // stray bits everywhere else
  for (let i = 0; i < 46; i++) {
    const x = between(40, 984);
    const y = between(70, 910);
    if (Math.abs(x - 512) < 210 && y > 150 && y < 820) continue;
    wisp(x, y, between(9, 18));
  }
}

// ---- the culprit ----
function drawDog(): void {
  // tail, wagging innocently, with motion arcs
  curve([[648, 726], [760, 700], [812, 604], [786, 528]], 66, INK);
  curve([[648, 726], [760, 700], [812, 604], [786, 528]], 52, GOLD);
  curve([[700, 716], [788, 664], [820, 574]], 30, GOLD_DARK);
  // haunches and sitting body, chest out, planted like a monument
  ellipse(382, 726, 104, 128, 0.5, GOLD, 7);
  ellipse(642, 726, 104, 128, -0.5, GOLD, 7);
  ellipse(512, 612, 178, 216, 0, GOLD, 7);
  ellipse(512, 648, 112, 162, 0, CREAM);

  // hind paws peeking out of the fluff, toes splayed
  for (const [x, flip] of [[356, -1], [668, 1]] as Array<[number, number]>) {
    ellipse(x, 824, 78, 40, flip * 0.18, GOLD, 7);
    for (const toe of [-42, -14, 14, 42]) {
      segment(x + toe, 800, x + toe + flip * 6, 834, 6, GOLD_DEEP);
    }
  }

  // left front leg: planted, proprietorial, on the fluff
  curve([[446, 596], [428, 700], [432, 786]], 76, INK);
  curve([[446, 596], [428, 700], [432, 786]], 62, GOLD);
  ellipse(434, 806, 58, 36, 0, GOLD, 7);
  for (const toe of [-30, 0, 30]) segment(434 + toe, 786, 434 + toe, 818, 6, GOLD_DEEP);

  // right front paw raised in a firm "stop, I know nothing" gesture,
  // held well clear of the ear so the pads face the accuser
  curve([[596, 580], [706, 548], [786, 472]], 76, INK);
  curve([[596, 580], [706, 548], [786, 472]], 62, GOLD);
  ellipse(812, 432, 64, 76, -0.2, GOLD, 7);
  // paw pads facing the accuser
  ellipse(812, 458, 31, 25, 0, PAD, 4);
  for (const [tx, ty] of [[772, 398], [806, 384], [840, 392], [862, 418]] as Array<[number, number]>) {
    ellipse(tx, ty, 13, 17, 0, PAD, 4);
  }

  // collar and tag, worn like a medal
  curve([[404, 472], [512, 522], [620, 472]], 34, INK);
  curve([[404, 472], [512, 522], [620, 472]], 24, COLLAR);
  circle(512, 524, 26, TAG, 5);
  circle(512, 524, 10, [214, 164, 40]);

  // ears: long, floppy, one with a scrap of cushion fabric caught on it
  ellipse(344, 356, 68, 148, 0.32, GOLD_DARK, 7);
  ellipse(680, 356, 68, 148, -0.32, GOLD_DARK, 7);
  ellipse(352, 380, 36, 104, 0.32, GOLD_DEEP);
  ellipse(672, 380, 36, 104, -0.32, GOLD_DEEP);
  // head, chin high
  ellipse(512, 336, 188, 164, 0, GOLD, 7);
  ellipse(512, 262, 150, 84, 0, [240, 182, 92]);
  // muzzle, broad and unbothered
  ellipse(512, 420, 112, 80, 0, CREAM, 6);
  ellipse(512, 384, 46, 31, 0, NOSE, 5);
  ellipse(496, 374, 16, 9, -0.4, [150, 118, 112]);
  segment(512, 414, 512, 442, 7, INK);
  // the smug little mouth, curled at one corner
  curve([[452, 452], [492, 470], [540, 466], [578, 442]], 8, INK);
  curve([[578, 442], [592, 428]], 8, INK);
  // whisker dots
  for (const [x, y] of [[446, 424], [462, 442], [578, 424], [562, 442]] as Array<[number, number]>) {
    circle(x, y, 4, GOLD_DEEP);
  }
  // blush of pure innocence
  ellipse(398, 420, 34, 20, 0.2, BLUSH);
  ellipse(626, 420, 34, 20, -0.2, BLUSH);

  // eyes: half-lidded, sliding sideways, seeing nothing at all
  for (const cx of [442, 582]) {
    ellipse(cx, 322, 40, 32, 0, FLUFF, 6);
    circle(cx - 16, 328, 15, NOSE);
    circle(cx - 21, 322, 5, FLUFF);
    // heavy upper lid
    curve([[cx - 42, 308], [cx, 292], [cx + 42, 308]], 13, GOLD_DARK);
    curve([[cx - 42, 308], [cx, 292], [cx + 42, 308]], 6, INK);
  }
  // eyebrows raised to maximum innocence
  curve([[398, 262], [442, 240], [488, 258]], 11, GOLD_DEEP);
  curve([[536, 258], [582, 240], [626, 262]], 11, GOLD_DEEP);
  // forehead wrinkles of a dog thinking very hard about nothing
  curve([[462, 216], [512, 204], [562, 216]], 6, GOLD_DARK);

  // evidence: a puff of fluff worn as a wig, one bit stuck to the nose
  puff(512, 168, 58);
  wisp(566, 392, 20);
  wisp(420, 566, 24);
  wisp(614, 640, 22);
}

// Fluff in front of the dog, burying the seat and lapping at the paws.
function drawForegroundFluff(): void {
  // a coil spring, sprung clear of the seat
  const spring: Array<[number, number]> = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    spring.push([138 + Math.sin(t * Math.PI * 8) * 19, 706 - t * 118]);
  }
  polyline(spring, 8, INK);
  polyline(spring, 4, [196, 204, 214]);
  puff(300, 790, 66);
  puff(724, 790, 66);
  puff(512, 826, 72);
  puff(404, 852, 54);
  puff(620, 852, 54);
  // a paw print pressed into the drift, matching nobody in particular
  ellipse(250, 742, 26, 20, 0.4, FLUFF_SHADE);
  for (const [x, y] of [[222, 714], [246, 704], [272, 710], [290, 728]] as Array<[number, number]>) {
    ellipse(x, y, 10, 13, 0.4, FLUFF_SHADE);
  }
  // the squeaky toy that started it all, abandoned in the fluff
  circle(856, 756, 34, [245, 197, 66], 6);
  curve([[832, 736], [856, 756], [880, 736]], 7, COLLAR);
  circle(856, 756, 9, COLLAR, 4);
}

// ---- caption lettering: a tiny 5x7 bitmap font, stretched tall ----
const GLYPHS: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function drawCaption(): void {
  fillWhere(0, 934, SIZE, SIZE, () => true, [255, 250, 238]);
  segment(0, 934, SIZE, 934, 8, INK);
  const text = "IT WAS LIKE THAT WHEN I GOT HERE.";
  const cellW = 4.6;
  const cellH = 7.4;
  const advance = 5 * cellW + 6.4;
  const total = advance * text.length - 6.4;
  let x = (SIZE - total) / 2;
  const y = 934 + (90 - 7 * cellH) / 2;
  for (const ch of text) {
    const glyph = GLYPHS[ch] ?? GLYPHS[" "];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row][col] === "1") {
          fillWhere(
            x + col * cellW, y + row * cellH,
            x + (col + 1) * cellW, y + (row + 1) * cellH,
            () => true, INK,
          );
        }
      }
    }
    x += advance;
  }
}

// ---- PNG encoding ----
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}
function encodePng(): Buffer {
  // box-downsample the supersampled buffer to 1024x1024 RGB
  const raw = Buffer.alloc(SIZE * (SIZE * 3 + 1));
  for (let y = 0; y < SIZE; y++) {
    const rowStart = y * (SIZE * 3 + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < SIZE; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * DEV + x * SS + dx) * 3;
          r += pixels[i];
          g += pixels[i + 1];
          b += pixels[i + 2];
        }
      }
      const o = rowStart + 1 + x * 3;
      raw[o] = Math.round(r / (SS * SS));
      raw[o + 1] = Math.round(g / (SS * SS));
      raw[o + 2] = Math.round(b / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- compose and write ----
drawRoom();
drawSofa();
drawTornCushion();
drawFluffField();
drawDog();
drawForegroundFluff();
drawCaption();

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
try {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "entry.png"), encodePng());
} catch {
  // Local runs without a writable /output fall back beside the program.
  mkdirSync("output", { recursive: true });
  writeFileSync(join("output", "entry.png"), encodePng());
}

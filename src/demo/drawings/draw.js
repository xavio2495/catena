// The demo drawings, built from a few shapes and symbols. Invented for the demo; they show no real building.
// make.js writes them to files; nothing here runs in the app.
const INK = '#1d2125';
const PIPE = '#0c66e4';
const FAINT = '#8590a2';
const CHANGE = '#c9372c';
export const SIZE = [1200, 800];

const line = (points, { color = INK, width = 2, dash = false } = {}) => ({ kind: 'line', points, color, width, dash });
const shape = (points, { color = INK, fill = null, width = 2, dash = false } = {}) => ({ kind: 'shape', points, color, fill, width, dash });
const circle = (x, y, r, { color = INK, fill = null, width = 2, dash = false } = {}) => ({ kind: 'circle', x, y, r, color, fill, width, dash });
const label = (x, y, text, { size = 15, color = INK, anchor = 'start', bold = false } = {}) => ({ kind: 'text', x, y, text, size, color, anchor, bold });
const box = (x, y, w, h, style) => shape([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], style);
const pipe = (...points) => line(points, { color: PIPE, width: 4 });

// One symbol per device, with its tag directly below.
const tag = (x, y, text) => label(x, y, text, { anchor: 'middle', bold: true });
const valve = (x, y, name) => [
  shape([[x - 16, y - 11], [x - 16, y + 11], [x + 16, y - 11], [x + 16, y + 11]], { fill: '#ffffff' }),
  tag(x, y + 30, name),
];
const flowSwitch = (x, y, name) => [circle(x, y, 13, { fill: '#ffffff' }), label(x, y + 5, 'F', { anchor: 'middle', size: 14 }), tag(x, y + 32, name)];
const pump = (x, y, name) => [circle(x, y, 26, { fill: '#ffffff' }), shape([[x - 12, y - 18], [x - 12, y + 18], [x + 24, y]]), tag(x, y + 46, name)];
const head = (x, y, style) => [circle(x, y, 7, { fill: '#ffffff', ...style }), circle(x, y, 1.5, { ...style })];
const DIRECTION = { right: [1, 0], up: [0, -1], down: [0, 1] };
const flow = (x, y, way) => {
  const [dx, dy] = DIRECTION[way];
  return shape([[x + dx * 9, y + dy * 9], [x - dx * 7 - dy * 7, y - dy * 7 - dx * 7], [x - dx * 7 + dy * 7, y - dy * 7 + dx * 7]], { color: PIPE, fill: PIPE });
};
const callout = (x, y, text, to) => [
  line([[x + 45, y + 13], to], { width: 1 }), circle(...to, 3, { fill: INK }),
  box(x, y, 90, 26, { fill: '#ffffff', width: 1 }), label(x + 45, y + 18, text, { anchor: 'middle', size: 14 }),
];
const changed = (x, y, w, h, revision) => [
  box(x, y, w, h, { color: CHANGE, dash: true }),
  shape([[x + w, y - 26], [x + w - 15, y], [x + w + 15, y]], { color: CHANGE, fill: '#ffffff' }),
  label(x + w, y - 4, revision, { anchor: 'middle', size: 13, color: CHANGE, bold: true }),
];

const sheet = ({ number, title, revision, issued, note }, content) => ({
  number, revision,
  shapes: [
    box(0, 0, ...SIZE, { color: '#ffffff', fill: '#ffffff' }), box(16, 16, 1168, 768),
    label(600, 56, title, { anchor: 'middle', size: 26, bold: true }),
    label(600, 82, 'Demo drawing, not for use', { anchor: 'middle', size: 16, color: CHANGE }),
    ...content.flat(Infinity),
    box(700, 660, 484, 124, { fill: '#ffffff' }), line([[700, 696], [1184, 696]]), line([[700, 732], [1184, 732]]), line([[880, 696], [880, 732]]),
    label(714, 684, `TITLE: ${title}`), label(714, 720, `DRAWING NO: ${number}`), label(894, 720, `REV: ${revision}`),
    line([[980, 696], [980, 732]]), label(994, 720, `ISSUED: ${issued}`),
    label(714, 763, `NOTE: ${note}`),
  ],
});

function riser() {
  const zones = [[1, 'Level 1', 'FS-1'], [2, 'Level 1', 'FS-2'], [3, 'Level 2'], [4, 'Level 3'], [5, 'Level 4'], [6, 'Level 5']];
  return sheet({ number: 'FP-105', title: 'Sprinkler riser diagram', revision: 'B', issued: '2025-06-18', note: 'Main drain pressure range added' }, [
    pipe([60, 620], [330, 620], [330, 130]), pipe([330, 620], [330, 715]),
    label(52, 600, 'From tank'), flow(85, 620, 'right'), flow(250, 620, 'right'), flow(330, 592, 'up'), flow(330, 700, 'down'),
    pump(160, 620, 'FP-1'),
    valve(330, 660, ''), label(354, 665, 'Main drain', { bold: true }), line([[312, 722], [348, 722]]), line([[319, 729], [341, 729]]),
    callout(190, 545, '125 psi', [210, 620]), callout(400, 690, '50-80 psi', [330, 685]), callout(170, 105, '95 psi', [330, 145]),
    zones.map(([n, level, sw], i) => {
      const y = 555 - i * 85;
      return [
        pipe([330, y], [900, y]), circle(330, y, 5, { color: PIPE, fill: PIPE }), flow(410, y, 'right'), valve(500, y, `CV-${n}`),
        sw ? flowSwitch(640, y, sw) : [], flow(780, y, 'right'), label(916, y + 5, `Zone ${n}, ${level}`),
      ];
    }),
  ]);
}

const REVISIONS = {
  C: ['2025-09-02', 'Issued for use'],
  D: ['2026-11-16', 'One head added in Room 2.04'],
  // Rev E is issued on the day of the demo, so only the register knows its date.
  E: ['see register', 'Two heads moved in Room 2.05, as built'],
};

function plan(revision) {
  const [issued, note] = REVISIONS[revision];
  const branches = [250, 480, 710, 940];
  const moved = revision === 'E' ? 70 : 0;
  return sheet({ number: 'FP-201', title: 'Level 2 sprinkler plan, zone 3', revision, issued, note }, [
    box(60, 120, 1080, 500, { width: 4 }),
    [365, 595, 825].map((x) => line([[x, 120], [x, 335]], { color: FAINT })),
    [365, 595, 825].map((x) => line([[x, 405], [x, 620]], { color: FAINT })),
    [335, 405].map((y) => line([[160, y], [1140, y]], { color: FAINT })),
    branches.map((x, i) => [
      label(x + 100, 142, `Room 2.0${i + 1}`, { anchor: 'end', size: 13, color: FAINT }),
      label(x + 100, 608, `Room 2.0${i + 5}`, { anchor: 'end', size: 13, color: FAINT }),
    ]),
    pipe([75, 370], [940, 370]), flow(95, 370, 'right'), flow(365, 370, 'right'), valve(150, 370, 'CV-3'),
    callout(70, 270, '105 psi', [190, 370]), label(1130, 375, 'Corridor', { anchor: 'end', size: 13, color: FAINT }),
    branches.map((x, i) => [
      pipe([x, 180], [x, 560]), flow(x, 320, 'up'), flow(x, 420, 'down'), head(x, 180), head(x, 260),
      [480, 560].map((y) => (i === 0 && moved
        ? [pipe([x, y], [x + moved, y]), head(x, y, { color: CHANGE, dash: true }), head(x + moved, y)] : head(x, y))),
    ]),
    revision === 'C' ? [] : [pipe([940, 180], [1050, 180]), head(940, 180), head(1050, 180)],
    revision === 'D' ? changed(1020, 155, 60, 50, 'D') : [],
    moved ? changed(230, 455, 115, 130, 'E') : [],
    label(60, 690, `Heads in zone 3: ${revision === 'C' ? 16 : 17}`),
    head(68, 716), label(86, 721, 'Sprinkler head'),
    moved ? [head(68, 742, { color: CHANGE, dash: true }), label(86, 747, 'Position before the move')] : [],
  ]);
}

export const DRAWINGS = [riser(), plan('C'), plan('D'), plan('E')];

const xml = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const pen = (s) => `fill="${s.fill ?? 'none'}" stroke="${s.color}" stroke-width="${s.width}"${s.dash ? ' stroke-dasharray="6 4"' : ''}`;

export function toSvg({ number, revision, shapes }) {
  const body = shapes.filter((s) => s.kind !== 'text' || s.text).map((s) => {
    if (s.kind === 'text') {
      return `<text x="${s.x}" y="${s.y}" font-size="${s.size}" fill="${s.color}" text-anchor="${s.anchor}"${s.bold ? ' font-weight="bold"' : ''}>${xml(s.text)}</text>`;
    }
    if (s.kind === 'circle') return `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" ${pen(s)}/>`;
    return `<${s.kind === 'line' ? 'polyline' : 'polygon'} points="${s.points.map((p) => p.join(',')).join(' ')}" ${pen(s)}/>`;
  });
  const [w, h] = SIZE;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Arial, Helvetica, sans-serif">
<title>${xml(`${number} Rev ${revision}, demo drawing, not for use`)}</title>
${body.join('\n')}
</svg>
`;
}

// The same sheet as a one-page PDF with real text, to try the title-block reader.
export function toPdf({ shapes }) {
  const [w, h] = SIZE;
  const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
  const path = (points) => points.map(([x, y], i) => `${x} ${h - y} ${i ? 'l' : 'm'}`).join(' ');
  const page = shapes.filter((s) => s.kind !== 'text' || s.text).map((s) => {
    if (s.kind === 'text') {
      // Helvetica averages about half its size per character.
      const x = s.x - ({ start: 0, middle: 0.5, end: 1 })[s.anchor] * s.text.length * s.size * 0.5;
      return `${rgb(s.color)} rg BT /${s.bold ? 'F2' : 'F1'} ${s.size} Tf ${x} ${h - s.y} Td (${s.text.replace(/[\\()]/g, '\\$&')}) Tj ET`;
    }
    const points = s.kind === 'circle'
      ? Array.from({ length: 24 }, (_, i) => [s.x + s.r * Math.cos((i * Math.PI) / 12), s.y + s.r * Math.sin((i * Math.PI) / 12)].map((n) => Number(n.toFixed(2))))
      : s.points;
    const paint = s.kind === 'line' ? 'S' : s.fill ? 'b' : 's';
    return `${s.dash ? '[6 4]' : '[]'} 0 d ${s.width} w ${rgb(s.color)} RG ${s.fill ? `${rgb(s.fill)} rg ` : ''}${path(points)} ${paint}`;
  }).join('\n');
  const font = (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
    font('Helvetica'), font('Helvetica-Bold'), `<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

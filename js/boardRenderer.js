import { TERRAIN_META, ZODIACS } from './mapData.js';
import { ZODIAC_IMG, BOARD_IMG } from './assetsData.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ZODIAC_EMOJIS = {
  'Tý': '🐭', 'Sửu': '🐂', 'Dần': '🐯', 'Mão': '🐱',
  'Thìn': '🐲', 'Tỵ': '🐍', 'Ngọ': '🐴', 'Mùi': '🐐',
  'Thân': '🐵', 'Dậu': '🐔', 'Tuất': '🐶', 'Hợi': '🐷'
};

function el(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== null) node.textContent = text;
  return node;
}

function hexPoints(cx, cy, size = 0.77) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 2;
    pts.push(`${(cx + size * Math.cos(angle)).toFixed(3)},${(cy + size * Math.sin(angle)).toFixed(3)}`);
  }
  return pts.join(' ');
}

function sectorPath(r, startDeg, endDeg) {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const x1 = (r * Math.cos(sRad)).toFixed(3);
  const y1 = (r * Math.sin(sRad)).toFixed(3);
  const x2 = (r * Math.cos(eRad)).toFixed(3);
  const y2 = (r * Math.sin(eRad)).toFixed(3);
  return `M 0,0 L ${x1},${y1} A ${r} ${r} 0 0 1 ${x2},${y2} Z`;
}

export class BoardRenderer {
  constructor(svgElement, graph, onHexClick, onHexHover = null, onHexLeave = null) {
    this.svg = svgElement;
    this.graph = graph;
    this.onHexClick = onHexClick;
    this.onHexHover = onHexHover;
    this.onHexLeave = onHexLeave;
    this.hexElements = {};
    this.clockHand = null;
    this.clockPreviewGroup = null;
    this.directionTextEl = null;
    this.lastClockHour = 12;
    this.clockVisualDeg = 0;
    this.trapLayer = null;
    this.previewLayer = null;
    this.pawnLayer = null;
    this.pawnNodes = {};
    this.baseViewBox = { x: -23, y: -20.5, w: 46, h: 41 };
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.suppressNextClick = false;
    this.render();
    this.applyViewBox();
    this.initZoomAndPan();
  }

  render() {
    this.svg.innerHTML = '';
    this.pawnNodes = {};
    this.hexElements = {};

    this.renderDefs();

    // 1. Nền giấy cổ trang toàn bàn
    this.svg.appendChild(el('rect', {
      x: -24, y: -22, width: 48, height: 44,
      fill: '#F9F3E5'
    }));

    // 2. Vực Thời Gian & Kim chỉ chiều lượt
    this.renderAbyssAndDirection();

    // 3. 4 Cuộn Bản Đồ 4 Mùa (hiển thị trọn vẹn 4 góc tranh vẽ nền)
    this.renderSeasonScrolls();

    // 4. Hệ thống Cầu nối 4 Mùa
    this.renderBridges();

    // 5. Lưới ô lục giác (trong suốt nhẹ để khớp trực tiếp lên sông/núi/rừng trên tranh nền)
    this.renderHexGrid();

    // 6. Đồng hồ 12 Con Giáp chia 4 Cung Mùa
    this.renderClock();

    // 7. 4 Bảng tên Mùa (mỗi mùa đúng 1 quy tắc dễ nhớ)
    this.renderSeasonCards();

    // 8. Họa tiết 4 góc bàn
    this.renderCornerDecorations();

    // 9. Lớp Token Bẫy, Xem trước đường đi & Quân cờ
    this.trapLayer = el('g', { 'pointer-events': 'none', id: 'trapLayer' });
    this.previewLayer = el('g', { 'pointer-events': 'none', id: 'previewLayer' });
    this.pawnLayer = el('g', { 'pointer-events': 'none', id: 'pawnLayer' });
    this.svg.appendChild(this.trapLayer);
    this.svg.appendChild(this.previewLayer);
    this.svg.appendChild(this.pawnLayer);
  }

  renderDefs() {
    const defs = el('defs');

    const filter = el('filter', { id: 'cardShadow', x: '-10%', y: '-10%', width: '120%', height: '120%' });
    filter.appendChild(el('feDropShadow', { dx: 0, dy: 0.16, stdDeviation: 0.2, 'flood-color': 'rgba(40,24,12,0.18)' }));
    defs.appendChild(filter);

    const gradAbyss = el('linearGradient', { id: 'gradAbyss', x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
    gradAbyss.appendChild(el('stop', { offset: '0%', 'stop-color': '#1A1847' }));
    gradAbyss.appendChild(el('stop', { offset: '50%', 'stop-color': '#131136' }));
    gradAbyss.appendChild(el('stop', { offset: '100%', 'stop-color': '#0C0A23' }));
    defs.appendChild(gradAbyss);

    // ClipPaths hình cuộn vuông bo góc cho 4 vùng mùa (giữ nguyên toàn bộ 4 góc tranh!)
    const scrollClips = [
      { id: 'clip-XUAN', cx: -12.4, cy: 9.4 },
      { id: 'clip-HA',   cx: -12.4, cy: -9.4 },
      { id: 'clip-THU',  cx: 12.4,  cy: -9.4 },
      { id: 'clip-DONG', cx: 12.4,  cy: 9.4 }
    ];
    for (const sc of scrollClips) {
      const cp = el('clipPath', { id: sc.id });
      cp.appendChild(el('rect', {
        x: sc.cx - 7.35, y: sc.cy - 7.35, width: 14.7, height: 14.7, rx: 0.62
      }));
      defs.appendChild(cp);
    }

    const cpAbyss = el('clipPath', { id: 'clip-abyss' });
    cpAbyss.appendChild(el('ellipse', { cx: 0, cy: 9.4, rx: 4.35, ry: 2.05 }));
    defs.appendChild(cpAbyss);

    const cpPawn = el('clipPath', { id: 'clip-pawn' });
    cpPawn.appendChild(el('circle', { cx: 0, cy: 0, r: 0.50 }));
    defs.appendChild(cpPawn);

    this.svg.appendChild(defs);
  }

  renderSeasonScrolls() {
    const g = el('g', { 'pointer-events': 'none' });
    const scrolls = [
      { cx: -12.4, cy: 9.4,  fill: '#EEF8EA', stroke: '#43A047', inner: '#A5D6A7', label: 'XUAN' },
      { cx: -12.4, cy: -9.4, fill: '#FFF2E8', stroke: '#D84315', inner: '#FFAB91', label: 'HA' },
      { cx: 12.4,  cy: -9.4, fill: '#F9EFE6', stroke: '#8D4925', inner: '#D7CCC8', label: 'THU' },
      { cx: 12.4,  cy: 9.4,  fill: '#EAF5FC', stroke: '#1E88E5', inner: '#90CAF9', label: 'DONG' }
    ];

    for (const s of scrolls) {
      const bgImg = BOARD_IMG[s.label];
      g.appendChild(el('rect', {
        x: s.cx - 7.4, y: s.cy - 7.4, width: 14.8, height: 14.8, rx: 0.65,
        fill: s.fill, filter: 'url(#cardShadow)'
      }));
      if (bgImg) {
        g.appendChild(el('image', {
          href: bgImg,
          x: s.cx - 7.4, y: s.cy - 7.4, width: 14.8, height: 14.8,
          preserveAspectRatio: 'xMidYMid slice',
          'clip-path': `url(#clip-${s.label})`
        }));
      }
      g.appendChild(el('rect', {
        x: s.cx - 7.4, y: s.cy - 7.4, width: 14.8, height: 14.8, rx: 0.65,
        fill: 'none', stroke: s.stroke, 'stroke-width': '0.28'
      }));
      g.appendChild(el('rect', {
        x: s.cx - 7.15, y: s.cy - 7.15, width: 14.3, height: 14.3, rx: 0.48,
        fill: 'none', stroke: s.inner, 'stroke-width': '0.07', opacity: '0.75'
      }));
    }
    this.svg.appendChild(g);
  }

  renderBridges() {
    const g = el('g');
    const nodes = this.graph.nodes;

    const bridgeSpecs = [
      { id: 'BRIDGE:XH_L', text: 'DÀI · 2 BƯỚC', sub: 'AN TOÀN', arrow: '▲', curveX: -0.9, curveY: 0 },
      { id: 'BRIDGE:XH_S', text: 'NGẮN · 1 BƯỚC', sub: 'ĐƯỜNG TẮT', arrow: '▲', curveX: 0.3, curveY: 0 },
      { id: 'BRIDGE:HT_L', text: 'DÀI · 2 BƯỚC', sub: 'AN TOÀN', arrow: '▶', curveX: 0, curveY: -1.1 },
      { id: 'BRIDGE:HT_S', text: 'NGẮN · 1 BƯỚC', sub: 'ĐƯỜNG TẮT', arrow: '▶', curveX: 0, curveY: 0.3 },
      { id: 'BRIDGE:TD_S', text: 'NGẮN · 1 BƯỚC', sub: 'ĐƯỜNG TẮT', arrow: '▼', curveX: -0.3, curveY: 0 },
      { id: 'BRIDGE:TD_L', text: 'DÀI · 2 BƯỚC', sub: 'AN TOÀN', arrow: '▼', curveX: 0.9, curveY: 0 }
    ];

    for (const spec of bridgeSpecs) {
      const bNode = nodes[spec.id];
      if (!bNode || !bNode.endpoints) continue;
      const na = nodes[bNode.endpoints[0]];
      const nb = nodes[bNode.endpoints[1]];
      if (!na || !nb) continue;

      const d = `M ${na.x.toFixed(3)},${na.y.toFixed(3)} Q ${(bNode.x + spec.curveX).toFixed(3)},${(bNode.y + spec.curveY).toFixed(3)} ${nb.x.toFixed(3)},${nb.y.toFixed(3)}`;
      g.appendChild(el('path', { d, fill: 'none', stroke: '#5D4037', 'stroke-width': '0.82', 'stroke-linecap': 'round' }));
      g.appendChild(el('path', { d, fill: 'none', stroke: '#D7CCC8', 'stroke-width': '0.40', 'stroke-dasharray': '0.28 0.18' }));

      const bg = el('g', { 'pointer-events': 'none' });
      bg.appendChild(el('circle', {
        cx: bNode.x, cy: bNode.y, r: 0.86,
        fill: '#FFF8E1', stroke: '#5D4037', 'stroke-width': 0.11
      }));
      bg.appendChild(el('text', {
        x: bNode.x, y: bNode.y - 0.26, 'text-anchor': 'middle',
        fill: '#3E2723', 'font-size': '0.21', 'font-weight': '900'
      }, spec.text));
      bg.appendChild(el('text', {
        x: bNode.x, y: bNode.y + 0.02, 'text-anchor': 'middle',
        fill: spec.sub === 'AN TOÀN' ? '#1B5E20' : '#BF360C',
        'font-size': '0.19', 'font-weight': '900'
      }, spec.sub));
      bg.appendChild(el('circle', {
        cx: bNode.x, cy: bNode.y + 0.36, r: 0.26,
        fill: '#D7CCC8', stroke: '#5D4037', 'stroke-width': 0.06
      }));
      bg.appendChild(el('text', {
        x: bNode.x, y: bNode.y + 0.46, 'text-anchor': 'middle',
        fill: '#3E2723', 'font-size': '0.28', 'font-weight': '900'
      }, spec.arrow));
      g.appendChild(bg);
    }

    this.svg.appendChild(g);
  }

  renderHexGrid() {
    const hexLayer = el('g');
    for (const node of Object.values(this.graph.nodes)) {
      const meta = TERRAIN_META[node.terrain];
      if (!meta) continue;
      const g = el('g', { class: 'hex-cell', 'data-id': node.id });
      const isBridge = node.season === 'BRIDGE';
      const isPlain = ['xuan_plain', 'ha_plain', 'thu_plain', 'dong_plain'].includes(node.terrain);
      const isNaturalObstacle = node.terrain === 'river' || node.terrain === 'canyon';
      const hasSeasonImg = !!BOARD_IMG[node.season];

      let fillOp = '0.82';
      let strokeOp = '0.88';
      if (isBridge) {
        fillOp = '0.01';
        strokeOp = '0.12';
      } else if (isPlain && hasSeasonImg) {
        fillOp = '0.10';
        strokeOp = '0.42';
      } else if (isNaturalObstacle && hasSeasonImg) {
        fillOp = '0.42';
        strokeOp = '0.72';
      } else if (hasSeasonImg && ['forest', 'snow', 'ice', 'lava'].includes(node.terrain)) {
        fillOp = '0.62';
        strokeOp = '0.85';
      }

      const poly = el('polygon', {
        points: hexPoints(node.x, node.y, isBridge ? 0.84 : 0.77),
        fill: isBridge ? 'rgba(255,255,255,0.01)' : meta.fill,
        'fill-opacity': fillOp,
        stroke: isBridge ? 'rgba(0,0,0,0.08)' : meta.stroke,
        'stroke-opacity': strokeOp,
        'stroke-width': isBridge ? 0.05 : 0.065
      });
      g.appendChild(poly);

      if (!isBridge) {
        this.renderHexSymbol(g, node);
      }

      g.addEventListener('click', () => {
        if (this.suppressNextClick) {
          this.suppressNextClick = false;
          return;
        }
        this.onHexClick(node.id);
      });
      if (this.onHexHover) {
        g.addEventListener('mouseenter', () => this.onHexHover(node.id));
      }
      if (this.onHexLeave) {
        g.addEventListener('mouseleave', () => this.onHexLeave(node.id));
      }
      hexLayer.appendChild(g);
      this.hexElements[node.id] = poly;
    }
    this.svg.appendChild(hexLayer);
  }

  renderHexSymbol(g, node) {
    const { x, y } = node;
    const t = node.terrain;

    if (t === 'start') {
      g.appendChild(el('polygon', {
        points: `${x},${y - 0.42} ${x + 0.38},${y + 0.24} ${x - 0.38},${y + 0.24}`,
        fill: '#FFC107', stroke: '#E65100', 'stroke-width': 0.06, 'pointer-events': 'none'
      }));
      g.appendChild(el('text', {
        x, y: y + 0.16, 'text-anchor': 'middle',
        fill: '#B71C1C', 'font-size': '0.32', 'font-weight': '900', 'pointer-events': 'none'
      }, 'XP'));
      return;
    }

    if (t === 'finish') {
      g.appendChild(el('circle', { cx: x, cy: y, r: 0.64, fill: '#FFC107', stroke: '#B71C1C', 'stroke-width': 0.10, 'pointer-events': 'none' }));
      g.appendChild(el('polygon', {
        points: `${x},${y - 0.44} ${x + 0.40},${y + 0.26} ${x - 0.40},${y + 0.26}`,
        fill: '#D32F2F', stroke: '#B71C1C', 'stroke-width': 0.06, 'pointer-events': 'none'
      }));
      g.appendChild(el('text', {
        x, y: y + 0.18, 'text-anchor': 'middle',
        fill: '#FFF8E1', 'font-size': '0.38', 'font-weight': '900', 'pointer-events': 'none'
      }, '★'));
      return;
    }

    if (t === 'river') {
      g.appendChild(el('path', {
        d: `M ${x - 0.36},${y - 0.11} Q ${x - 0.18},${y - 0.24} ${x},${y - 0.11} T ${x + 0.36},${y - 0.11} M ${x - 0.36},${y + 0.11} Q ${x - 0.18},${y} ${x},${y + 0.11} T ${x + 0.36},${y + 0.11}`,
        fill: 'none', stroke: '#FFFFFF', 'stroke-width': 0.12, 'stroke-linecap': 'round', 'pointer-events': 'none'
      }));
      return;
    }

    if (t === 'canyon') {
      g.appendChild(el('polygon', {
        points: `${x - 0.34},${y + 0.24} ${x - 0.10},${y - 0.26} ${x + 0.08},${y + 0.06} ${x + 0.20},${y - 0.16} ${x + 0.36},${y + 0.24}`,
        fill: '#5D4037', stroke: '#FFF3E0', 'stroke-width': 0.05, 'pointer-events': 'none'
      }));
      return;
    }

    if (t === 'lava') {
      g.appendChild(el('circle', { cx: x, cy: y, r: 0.46, fill: '#E64A19', stroke: '#BF360C', 'stroke-width': 0.06, 'pointer-events': 'none' }));
      g.appendChild(el('path', {
        d: `M ${x},${y - 0.33} Q ${x + 0.26},${y + 0.02} ${x + 0.15},${y + 0.22} Q ${x},${y + 0.33} ${x - 0.15},${y + 0.22} Q ${x - 0.26},${y + 0.02} ${x},${y - 0.33}`,
        fill: '#FFEB3B', stroke: '#FF9800', 'stroke-width': 0.05, 'pointer-events': 'none'
      }));
      return;
    }

    if (t === 'forest') {
      g.appendChild(el('circle', { cx: x, cy: y, r: 0.45, fill: '#7A3816', stroke: '#5D280C', 'stroke-width': 0.06, 'pointer-events': 'none' }));
      g.appendChild(el('text', {
        x, y: y + 0.13, 'text-anchor': 'middle',
        fill: '#FFE082', 'font-size': '0.32', 'font-weight': '900', 'pointer-events': 'none'
      }, '2'));
      return;
    }

    if (t === 'snow') {
      g.appendChild(el('circle', { cx: x, cy: y, r: 0.44, fill: '#ECEFF1', stroke: '#546E7A', 'stroke-width': 0.06, 'pointer-events': 'none' }));
      g.appendChild(el('text', {
        x, y: y + 0.13, 'text-anchor': 'middle',
        fill: '#37474F', 'font-size': '0.31', 'font-weight': '900', 'pointer-events': 'none'
      }, '2'));
      return;
    }

    if (t === 'ice') {
      g.appendChild(el('path', {
        d: `M ${x - 0.28},${y + 0.22} L ${x + 0.22},${y - 0.28} M ${x - 0.16},${y + 0.30} L ${x + 0.30},${y - 0.16}`,
        fill: 'none', stroke: '#FFFFFF', 'stroke-width': 0.12, 'stroke-linecap': 'round', 'pointer-events': 'none'
      }));
      return;
    }

    if (t === 'station_spring') {
      g.appendChild(el('circle', {
        cx: x, cy: y, r: 0.50,
        fill: '#FCE4EC', stroke: '#C2185B', 'stroke-width': 0.08, 'pointer-events': 'none'
      }));
      g.appendChild(el('text', {
        x, y: y + 0.12, 'text-anchor': 'middle',
        fill: '#880E4F', 'font-size': '0.28', 'font-weight': '900', 'pointer-events': 'none'
      }, '+❤️🃏'));
      return;
    }

    if (t === 'station_big' || t === 'station_sm') {
      const isBig = t === 'station_big';
      g.appendChild(el('circle', {
        cx: x, cy: y, r: isBig ? 0.50 : 0.43,
        fill: '#FFC107', stroke: '#E65100', 'stroke-width': 0.08, 'pointer-events': 'none'
      }));
      g.appendChild(el('text', {
        x, y: y + 0.13, 'text-anchor': 'middle',
        fill: '#3E2723', 'font-size': isBig ? '0.34' : '0.30', 'font-weight': '900', 'pointer-events': 'none'
      }, isBig ? '+2' : '+1'));
      return;
    }

    const dotColor = node.season === 'XUAN' ? '#43A047'
                   : (node.season === 'HA' ? '#E64A19'
                   : (node.season === 'THU' ? '#8D4925' : '#1E88E5'));
    g.appendChild(el('circle', { cx: x, cy: y, r: 0.065, fill: dotColor, opacity: '0.45', 'pointer-events': 'none' }));
  }

  renderAbyssAndDirection() {
    const g = el('g', { 'pointer-events': 'none' });

    // Kim / Biển chỉ Chiều Lượt phía trên Đồng Hồ (cy = -9.4)
    g.appendChild(el('rect', {
      x: -4.1, y: -10.5, width: 8.2, height: 2.2, rx: 1.1,
      fill: '#FFF8E1', stroke: '#B8860B', 'stroke-width': 0.12, filter: 'url(#cardShadow)'
    }));
    g.appendChild(el('text', {
      x: 0, y: -9.62, 'text-anchor': 'middle',
      fill: '#795548', 'font-size': '0.27', 'font-weight': '800'
    }, 'MŨI TÊN CHIỀU LƯỢT'));
    this.directionTextEl = el('text', {
      x: 0, y: -8.84, 'text-anchor': 'middle',
      fill: '#B71C1C', 'font-size': '0.44', 'font-weight': '900'
    }, 'THUẬN CHIỀU ↻');
    g.appendChild(this.directionTextEl);

    // Vực Thời Gian phía dưới Đồng Hồ (cy = 9.4)
    const cx = 0, cy = 9.4;
    g.appendChild(el('ellipse', { cx, cy, rx: 4.35, ry: 2.05, fill: 'url(#gradAbyss)' }));
    if (BOARD_IMG.ABYSS) {
      g.appendChild(el('image', {
        href: BOARD_IMG.ABYSS,
        x: -4.6, y: 7.2, width: 9.2, height: 4.4,
        preserveAspectRatio: 'xMidYMid slice',
        'clip-path': 'url(#clip-abyss)'
      }));
    }
    g.appendChild(el('ellipse', { cx, cy, rx: 4.35, ry: 2.05, fill: 'none', stroke: '#3F51B5', 'stroke-width': 0.13 }));
    for (const [sx, sy] of [[-2.6, 8.9], [-1.5, 10.1], [-0.4, 8.6], [1.1, 9.9], [2.3, 8.8], [2.9, 9.8]]) {
      g.appendChild(el('circle', { cx: sx, cy: sy, r: 0.05, fill: '#E0E7FF', opacity: 0.85 }));
    }
    g.appendChild(el('text', {
      x: cx, y: cy - 0.10, 'text-anchor': 'middle',
      fill: '#FFFFFF', 'font-size': '0.44', 'font-weight': '900', 'letter-spacing': '0.05em'
    }, 'VỰC THỜI GIAN'));
    g.appendChild(el('text', {
      x: cx, y: cy + 0.42, 'text-anchor': 'middle',
      fill: '#9FA8DA', 'font-size': '0.25', 'font-weight': '700'
    }, 'qua cầu để sang mùa kế tiếp'));

    this.svg.appendChild(g);
  }

  renderClock() {
    const g = el('g', { 'pointer-events': 'none' });
    const rOuter = 4.15;
    const rInner = 1.85;

    // 4 Cung Mùa trên mặt Đồng Hồ 12 Giờ:
    // Đông (12h, 1h, 2h): -105° -> -15°
    // Xuân (3h, 4h, 5h):  -15°  -> +75°
    // Hạ   (6h, 7h, 8h):  +75°  -> +165°
    // Thu  (9h, 10h, 11h):+165° -> +255°
    const sectors = [
      { start: -105, end: -15,  fill: '#E1F5FE', stroke: '#0288D1', label: 'ĐÔNG', accent: '#01579B' },
      { start: -15,  end: 75,   fill: '#E8F5E9', stroke: '#2E7D32', label: 'XUÂN', accent: '#1B5E20' },
      { start: 75,   end: 165,  fill: '#FBE9E7', stroke: '#D84315', label: 'HẠ',   accent: '#BF360C' },
      { start: 165,  end: 255,  fill: '#FFF3E0', stroke: '#EF6C00', label: 'THU',  accent: '#E65100' }
    ];

    for (const s of sectors) {
      g.appendChild(el('path', {
        d: sectorPath(rOuter, s.start, s.end),
        fill: s.fill, stroke: s.stroke, 'stroke-width': 0.08
      }));
    }

    g.appendChild(el('circle', { cx: 0, cy: 0, r: rOuter, fill: 'none', stroke: '#4A3B32', 'stroke-width': 0.16 }));

    // 12 vạch giờ lớn, rõ ràng như đồng hồ thật (12h ở đỉnh trên cùng, 3h bên phải, 6h bên dưới, 9h bên trái)
    for (let hr = 1; hr <= 12; hr++) {
      const rotDeg = (hr % 12) * 30;
      const polarRad = ((rotDeg - 90) * Math.PI) / 180;
      const zName = ZODIACS[hr - 1];

      const numX = Math.cos(polarRad) * 3.55;
      const numY = Math.sin(polarRad) * 3.55;
      const zodX = Math.cos(polarRad) * 2.58;
      const zodY = Math.sin(polarRad) * 2.58;

      const ringColor = (hr === 12 || hr <= 2) ? '#0288D1'
                      : (hr <= 5 ? '#2E7D32' : (hr <= 8 ? '#D84315' : '#EF6C00'));

      g.appendChild(el('circle', {
        cx: numX, cy: numY, r: 0.40,
        fill: '#FFFFFF', stroke: ringColor, 'stroke-width': 0.08
      }));
      g.appendChild(el('text', {
        x: numX, y: numY + 0.12, 'text-anchor': 'middle',
        fill: '#2C1E16', 'font-size': '0.32', 'font-weight': '900'
      }, `${hr}h`));

      g.appendChild(el('text', {
        x: zodX, y: zodY + 0.11, 'text-anchor': 'middle',
        fill: '#263238', 'font-size': '0.34', 'font-weight': '900'
      }, zName));
    }

    // Tâm đồng hồ
    g.appendChild(el('circle', { cx: 0, cy: 0, r: rInner, fill: '#FFFDF7', stroke: '#D4AF37', 'stroke-width': 0.12 }));
    g.appendChild(el('circle', { cx: 0, cy: 0, r: rInner - 0.14, fill: 'none', stroke: '#E0D6C3', 'stroke-width': 0.05 }));

    g.appendChild(el('text', {
      x: 0, y: -0.58, 'text-anchor': 'middle',
      fill: '#8D6E63', 'font-size': '0.23', 'font-weight': '900'
    }, '4 CUNG MÙA'));
    g.appendChild(el('text', {
      x: 0, y: -0.05, 'text-anchor': 'middle',
      fill: '#2C1E16', 'font-size': '0.38', 'font-weight': '900'
    }, 'ĐỒNG HỒ'));
    g.appendChild(el('text', {
      x: 0, y: 0.44, 'text-anchor': 'middle',
      fill: '#B71C1C', 'font-size': '0.44', 'font-weight': '900'
    }, '12 GIỜ'));
    g.appendChild(el('text', {
      x: 0, y: 0.88, 'text-anchor': 'middle',
      fill: '#6D4C41', 'font-size': '0.22', 'font-weight': '700', 'font-style': 'italic'
    }, 'kích hoạt tức thì'));

    // Kim dự báo (xem trước ở Bước 1)
    this.clockPreviewGroup = el('g', {
      'pointer-events': 'none',
      style: 'display:none; transform-origin: 0px 0px;'
    });
    this.clockPreviewGroup.appendChild(el('line', {
      x1: 0, y1: 0, x2: 0, y2: -3.15,
      stroke: '#00BCD4', 'stroke-width': 0.14, 'stroke-dasharray': '0.24 0.15', 'stroke-linecap': 'round'
    }));
    this.clockPreviewGroup.appendChild(el('circle', {
      cx: 0, cy: -3.55, r: 0.50,
      fill: 'rgba(0, 188, 212, 0.20)', stroke: '#00BCD4', 'stroke-width': 0.11
    }));
    g.appendChild(this.clockPreviewGroup);

    // Kim chính
    this.clockHand = el('g', {
      class: 'clock-hand-smooth',
      style: 'transform-origin: 0px 0px;'
    });
    this.clockHand.appendChild(el('line', {
      x1: 0, y1: 0, x2: 0, y2: -rOuter * 0.60,
      stroke: '#C62828', 'stroke-width': 0.19, 'stroke-linecap': 'round'
    }));
    this.clockHand.appendChild(el('polygon', {
      points: `0,${-rOuter * 0.78} 0.20,${-rOuter * 0.54} -0.20,${-rOuter * 0.54}`,
      fill: '#C62828'
    }));
    g.appendChild(this.clockHand);

    g.appendChild(el('circle', { cx: 0, cy: 0, r: 0.32, fill: '#D4AF37', stroke: '#3E2723', 'stroke-width': 0.08 }));
    g.appendChild(el('circle', { cx: 0, cy: 0, r: 0.12, fill: '#8D6E63' }));

    this.svg.appendChild(g);
    this.lastClockHour = 12;
    this.clockVisualDeg = 0;
    this.clockHand.style.transform = `rotate(0deg)`;
  }

  setClockHour(hour) {
    if (!this.clockHand) return;
    const h = (((Math.round(hour) - 1) % 12) + 12) % 12 + 1;
    let delta = ((h - this.lastClockHour) % 12 + 12) % 12;
    if (delta === 0) return;
    if (delta > 9) delta = -(12 - delta);
    this.lastClockHour = h;
    this.clockVisualDeg += delta * 30;
    this.clockHand.style.transform = `rotate(${this.clockVisualDeg}deg)`;
  }

  setPreviewClockHour(hour) {
    if (!this.clockPreviewGroup) return;
    if (!hour) {
      this.clockPreviewGroup.style.display = 'none';
      return;
    }
    const h = (((Math.round(hour) - 1) % 12) + 12) % 12 + 1;
    const deg = (h % 12) * 30;
    this.clockPreviewGroup.style.display = '';
    this.clockPreviewGroup.style.transform = `rotate(${deg}deg)`;
  }

  setDirection(dir = 1) {
    if (!this.directionTextEl) return;
    if (dir === -1) {
      this.directionTextEl.textContent = 'NGƯỢC CHIỀU ↺';
      this.directionTextEl.setAttribute('fill', '#6A1B9A');
    } else {
      this.directionTextEl.textContent = 'THUẬN CHIỀU ↻';
      this.directionTextEl.setAttribute('fill', '#B71C1C');
    }
  }

  renderSeasonCards() {
    const cards = [
      {
        x: -19.8, y: -19.8, w: 14.8, h: 2.35, fill: '#B53426',
        title: '☀️ MÙA HẠ (6h–8h)',
        sub1: 'Đặc trưng: Ô Lửa bỏ 1 thẻ (hoặc lùi né) · Thua trận lùi 3 ô',
        sub2: 'Đắc địa (+1 bước): Tỵ (6h) · Ngọ (7h) · Mùi (8h)',
        zodiacs: ['Tỵ', 'Ngọ', 'Mùi']
      },
      {
        x: 5.0, y: -19.8, w: 14.8, h: 2.35, fill: '#7A3E1D',
        title: '🍁 MÙA THU (9h–11h)',
        sub1: 'Đặc trưng: Rừng Phong tốn 2 bước · Nhiều khúc cua đặt Bẫy',
        sub2: 'Đắc địa (+1 bước): Thân (9h) · Dậu (10h) · Tuất (11h)',
        zodiacs: ['Thân', 'Dậu', 'Tuất']
      },
      {
        x: -19.8, y: 17.3, w: 14.8, h: 2.35, fill: '#2E7D32',
        title: '🌸 MÙA XUÂN (3h–5h)',
        sub1: 'Đặc trưng: Sông suối rẽ nhánh · Trạm Xuân hồi +1❤️ & rút thẻ',
        sub2: 'Đắc địa (+1 bước): Dần (3h) · Mão (4h) · Thìn (5h)',
        zodiacs: ['Dần', 'Mão', 'Thìn']
      },
      {
        x: 5.0, y: 17.3, w: 14.8, h: 2.35, fill: '#1565C0',
        title: '❄️ MÙA ĐÔNG (12h–2h)',
        sub1: 'Đặc trưng: Tuyết Dày 2 bước · Băng Trơn trượt thẳng +1 ô về Đích',
        sub2: 'Đắc địa (+1 bước): Hợi (12h) · Tý (1h) · Sửu (2h)',
        zodiacs: ['Hợi', 'Tý', 'Sửu']
      }
    ];

    const g = el('g', { 'pointer-events': 'none' });
    for (const c of cards) {
      g.appendChild(el('rect', {
        x: c.x, y: c.y, width: c.w, height: c.h, rx: 0.52,
        fill: c.fill, filter: 'url(#cardShadow)'
      }));

      g.appendChild(el('text', {
        x: c.x + 0.60, y: c.y + 0.72,
        fill: '#FFFFFF', 'font-size': '0.58', 'font-weight': '900'
      }, c.title));

      g.appendChild(el('text', {
        x: c.x + 0.60, y: c.y + 1.30,
        fill: '#FFFFFF', 'font-size': '0.30', 'font-weight': '700'
      }, c.sub1));

      g.appendChild(el('text', {
        x: c.x + 0.60, y: c.y + 1.88,
        fill: '#FFF59D', 'font-size': '0.30', 'font-weight': '800'
      }, c.sub2));

      c.zodiacs.forEach((zName, i) => {
        const circleX = c.x + c.w - 3.35 + i * 1.15;
        const circleY = c.y + 0.94;

        g.appendChild(el('circle', {
          cx: circleX, cy: circleY, r: 0.46,
          fill: '#FFFFFF', stroke: 'rgba(0,0,0,0.12)', 'stroke-width': 0.05
        }));

        if (ZODIAC_IMG[zName]) {
          g.appendChild(el('image', {
            href: ZODIAC_IMG[zName],
            x: circleX - 0.46, y: circleY - 0.46, width: 0.92, height: 0.92
          }));
        } else {
          g.appendChild(el('text', {
            x: circleX, y: circleY + 0.16, 'text-anchor': 'middle',
            fill: '#212121', 'font-size': '0.46', 'font-weight': '900'
          }, ZODIAC_EMOJIS[zName] || zName.substring(0, 1)));
        }

        g.appendChild(el('text', {
          x: circleX, y: c.y + 1.98, 'text-anchor': 'middle',
          fill: '#FFFFFF', 'font-size': '0.27', 'font-weight': '800'
        }, zName));
      });
    }

    this.svg.appendChild(g);
  }

  renderCornerDecorations() {
    const g = el('g', { 'pointer-events': 'none' });

    const sunX = -21.3, sunY = -18.5;
    g.appendChild(el('circle', { cx: sunX, cy: sunY, r: 0.62, fill: '#FFA000' }));
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      g.appendChild(el('line', {
        x1: sunX + Math.cos(a) * 0.78, y1: sunY + Math.sin(a) * 0.78,
        x2: sunX + Math.cos(a) * 1.12, y2: sunY + Math.sin(a) * 1.12,
        stroke: '#FFA000', 'stroke-width': 0.15, 'stroke-linecap': 'round'
      }));
    }

    const leafX = 21.3, leafY = -18.5;
    g.appendChild(el('polygon', {
      points: `${leafX},${leafY - 0.72} ${leafX + 0.54},${leafY - 0.20} ${leafX + 0.84},${leafY + 0.42} ${leafX},${leafY + 0.20} ${leafX - 0.84},${leafY + 0.42} ${leafX - 0.54},${leafY - 0.20}`,
      fill: '#D35400'
    }));

    const flwX = -21.3, flwY = 18.5;
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5 - Math.PI / 2;
      g.appendChild(el('circle', {
        cx: flwX + Math.cos(a) * 0.42, cy: flwY + Math.sin(a) * 0.42, r: 0.34,
        fill: '#F48FB1'
      }));
    }
    g.appendChild(el('circle', { cx: flwX, cy: flwY, r: 0.22, fill: '#F06292' }));

    const snwX = 21.3, snwY = 18.5;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      g.appendChild(el('line', {
        x1: snwX, y1: snwY,
        x2: snwX + Math.cos(a) * 0.82, y2: snwY + Math.sin(a) * 0.82,
        stroke: '#64B5F6', 'stroke-width': 0.14, 'stroke-linecap': 'round'
      }));
    }

    this.svg.appendChild(g);
  }

  highlightHexes(selectedId, reachableSet, challengeSet) {
    for (const [id, poly] of Object.entries(this.hexElements)) {
      poly.classList.remove('hex-selected', 'hex-reachable', 'hex-challenge');
      if (challengeSet && challengeSet.has(id)) poly.classList.add('hex-challenge');
      if (reachableSet && reachableSet.has(id)) poly.classList.add('hex-reachable');
      if (id === selectedId) poly.classList.add('hex-selected');
    }
  }

  showPathPreview(pathHexIds) {
    if (!this.previewLayer) return;
    this.previewLayer.innerHTML = '';
    if (!pathHexIds || pathHexIds.length < 2) return;

    let d = '';
    pathHexIds.forEach((hid, idx) => {
      const n = this.graph.nodes[hid];
      if (!n) return;
      if (idx === 0) d += `M ${n.x},${n.y}`;
      else d += ` L ${n.x},${n.y}`;
    });

    this.previewLayer.appendChild(el('path', {
      d, fill: 'none', stroke: '#00e676', 'stroke-width': '0.32',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: '0.48'
    }));
    this.previewLayer.appendChild(el('path', {
      d, fill: 'none', stroke: '#ffd600', 'stroke-width': '0.17',
      'stroke-dasharray': '0.26 0.15', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
    }));

    const lastNode = this.graph.nodes[pathHexIds[pathHexIds.length - 1]];
    if (lastNode) {
      this.previewLayer.appendChild(el('circle', {
        cx: lastNode.x, cy: lastNode.y, r: 0.58,
        fill: 'none', stroke: '#ffd600', 'stroke-width': 0.15,
        'stroke-dasharray': '0.20 0.13'
      }));
    }
  }

  clearPathPreview() {
    if (this.previewLayer) this.previewLayer.innerHTML = '';
  }

  drawTraps(trapsArr) {
    if (!this.trapLayer) return;
    this.trapLayer.innerHTML = '';
    for (const trap of trapsArr || []) {
      const n = this.graph.nodes[trap.hexId];
      if (!n) continue;
      const pts = `${n.x},${n.y - 0.52} ${n.x + 0.46},${n.y + 0.36} ${n.x - 0.46},${n.y + 0.36}`;
      this.trapLayer.appendChild(el('polygon', {
        points: pts, fill: '#4E342E', stroke: '#FFE082', 'stroke-width': 0.08
      }));
      this.trapLayer.appendChild(el('text', {
        x: n.x, y: n.y + 0.24, 'text-anchor': 'middle',
        fill: '#FFFFFF', 'font-size': '0.25', 'font-weight': '900'
      }, 'BẪY'));
    }
  }

  drawAllPawns(playersObj, activePlayerId = null) {
    if (!this.pawnLayer) return;
    const activeIds = new Set();
    const byHex = {};
    for (const p of Object.values(playersObj || {})) {
      if (!p.hexId) continue;
      activeIds.add(p.id);
      if (!byHex[p.hexId]) byHex[p.hexId] = [];
      byHex[p.hexId].push(p);
    }

    for (const pid of Object.keys(this.pawnNodes)) {
      if (!activeIds.has(pid)) {
        this.pawnNodes[pid].remove();
        delete this.pawnNodes[pid];
      }
    }

    for (const [hexId, list] of Object.entries(byHex)) {
      const n = this.graph.nodes[hexId];
      if (!n) continue;
      list.forEach((p, idx) => {
        const offset = list.length > 1 ? (idx - (list.length - 1) / 2) * 0.48 : 0;
        const tx = n.x + offset;
        const ty = n.y;
        const isActive = p.id === activePlayerId;
        const hasTruce = !!p.statusFlags?.truce;
        const hasPoison = !!p.statusFlags?.poisoned;

        let g = this.pawnNodes[p.id];
        if (!g) {
          g = el('g', { class: 'pawn-node', 'data-pid': p.id });
          const halo = el('circle', {
            class: 'pawn-halo', cx: 0, cy: 0, r: 0.74,
            fill: 'none', stroke: '#FFD600', 'stroke-width': 0.16,
            style: 'display:none;'
          });
          const shadow = el('circle', {
            cx: 0, cy: 0.06, r: 0.54,
            fill: 'rgba(0,0,0,0.28)'
          });

          g.appendChild(halo);
          g.appendChild(shadow);

          const zImg = ZODIAC_IMG[p.zodiac];
          if (zImg) {
            g.appendChild(el('image', {
              href: zImg,
              x: -0.50, y: -0.50, width: 1.00, height: 1.00,
              'clip-path': 'url(#clip-pawn)'
            }));
            g.appendChild(el('circle', {
              class: 'pawn-body-ring', cx: 0, cy: 0, r: 0.52,
              fill: 'none', stroke: p.color || '#D32F2F', 'stroke-width': 0.13
            }));
            g.appendChild(el('circle', {
              cx: 0, cy: 0, r: 0.58,
              fill: 'none', stroke: '#FFFFFF', 'stroke-width': 0.045
            }));
            g.appendChild(el('rect', {
              x: -0.40, y: 0.27, width: 0.80, height: 0.27, rx: 0.12,
              fill: 'rgba(18, 14, 24, 0.90)', stroke: '#FFD54F', 'stroke-width': 0.03
            }));
            g.appendChild(el('text', {
              class: 'pawn-label', x: 0, y: 0.47, 'text-anchor': 'middle',
              fill: '#FFF8E1', 'font-size': '0.20', 'font-weight': '900'
            }, (p.zodiac || 'P').toUpperCase()));
          } else {
            const body = el('circle', {
              class: 'pawn-body', cx: 0, cy: 0, r: 0.52,
              fill: p.color || '#D32F2F', stroke: '#FFFFFF', 'stroke-width': 0.12
            });
            const emoji = el('text', {
              class: 'pawn-emoji', x: 0, y: 0.02, 'text-anchor': 'middle',
              'font-size': '0.42'
            }, ZODIAC_EMOJIS[p.zodiac] || '🐾');
            const label = el('text', {
              class: 'pawn-label', x: 0, y: 0.36, 'text-anchor': 'middle',
              fill: '#FFFFFF', 'font-size': '0.20', 'font-weight': '900'
            }, (p.zodiac || 'P').toUpperCase());
            g.appendChild(body);
            g.appendChild(emoji);
            g.appendChild(label);
          }

          // Token hữu hình gắn trực tiếp trên quân cờ (Miễn chiến 🛡️ / Độc ☠️)
          const tokenBadge = el('text', {
            class: 'pawn-status-tokens', x: 0.44, y: -0.34, 'text-anchor': 'middle',
            'font-size': '0.32'
          }, '');
          g.appendChild(tokenBadge);

          this.pawnLayer.appendChild(g);
          this.pawnNodes[p.id] = g;
        }

        const haloEl = g.querySelector('.pawn-halo');
        const bodyEl = g.querySelector('.pawn-body');
        const ringEl = g.querySelector('.pawn-body-ring');
        const tokenEl = g.querySelector('.pawn-status-tokens');
        if (haloEl) haloEl.style.display = isActive ? '' : 'none';
        if (bodyEl) bodyEl.setAttribute('fill', p.color || '#D32F2F');
        if (ringEl) ringEl.setAttribute('stroke', p.color || '#D32F2F');
        if (tokenEl) {
          tokenEl.textContent = `${hasTruce ? '🛡️' : ''}${hasPoison ? '☠️' : ''}`;
        }
        g.style.transform = `translate(${tx.toFixed(3)}px, ${ty.toFixed(3)}px)`;
      });
    }
  }

  applyViewBox() {
    const w = this.baseViewBox.w / this.zoom;
    const h = this.baseViewBox.h / this.zoom;
    this.panX = Math.max(-18, Math.min(18, this.panX));
    this.panY = Math.max(-16, Math.min(16, this.panY));
    const x = -w / 2 + this.panX;
    const y = -h / 2 + this.panY;
    this.svg.setAttribute('viewBox', `${x.toFixed(3)} ${y.toFixed(3)} ${w.toFixed(3)} ${h.toFixed(3)}`);
  }

  zoomBy(factor) {
    this.zoom = Math.max(0.85, Math.min(2.6, this.zoom * factor));
    this.applyViewBox();
  }

  resetView() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.applyViewBox();
  }

  initZoomAndPan() {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startPanX = 0;
    let startPanY = 0;

    this.svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY < 0 ? 1.12 : 0.89);
    }, { passive: false });

    this.svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      startPanX = this.panX;
      startPanY = this.panY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 5) {
        moved = true;
        this.svg.classList.add('is-panning');
      }
      if (!moved) return;
      const rect = this.svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const w = this.baseViewBox.w / this.zoom;
      const h = this.baseViewBox.h / this.zoom;
      this.panX = startPanX - (dx / rect.width) * w;
      this.panY = startPanY - (dy / rect.height) * h;
      this.applyViewBox();
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      this.svg.classList.remove('is-panning');
      if (moved) {
        this.suppressNextClick = true;
        setTimeout(() => { this.suppressNextClick = false; }, 60);
      }
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
  }
}

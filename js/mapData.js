export const ZODIACS = [
  'Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ',
  'Ngọ', 'Mùi', 'Thân', 'Dậu', 'Tuất', 'Hợi'
];

export const SEASON_BONUS_ZODIACS = {
  XUAN: ['Dần', 'Mão', 'Thìn'],
  HA:   ['Tỵ', 'Ngọ', 'Mùi'],
  THU:  ['Thân', 'Dậu', 'Tuất'],
  DONG: ['Hợi', 'Tý', 'Sửu']
};

// Đồng hồ 12 Giờ chia 4 Cung Mùa:
// Đông (12h, 1h, 2h) | Xuân (3h, 4h, 5h) | Hạ (6h, 7h, 8h) | Thu (9h, 10h, 11h)
export function getClockSeason(hour12) {
  const h = (((hour12 - 1) % 12) + 12) % 12 + 1;
  if (h === 12 || h === 1 || h === 2) return 'DONG';
  if (h >= 3 && h <= 5) return 'XUAN';
  if (h >= 6 && h <= 8) return 'HA';
  return 'THU';
}

export const HEX_SCALE = 0.82;

export const SEASONS = {
  XUAN: { name: 'Mùa Xuân', cx: -12.4, cy: -9.4, svgCy:  9.4, plain: 'xuan_plain' },
  HA:   { name: 'Mùa Hạ',   cx: -12.4, cy:  9.4, svgCy: -9.4, plain: 'ha_plain' },
  THU:  { name: 'Mùa Thu',  cx:  12.4, cy:  9.4, svgCy: -9.4, plain: 'thu_plain' },
  DONG: { name: 'Mùa Đông', cx:  12.4, cy: -9.4, svgCy:  9.4, plain: 'dong_plain' }
};

export const START_HEXES = ['XUAN:0,-5', 'XUAN:1,-5', 'XUAN:2,-5', 'XUAN:3,-5', 'XUAN:4,-5'];

// Ô đầu mỗi Mùa (dùng khi Trọng Thương về 0 Mệnh Bài — đặt thẳng quân về cửa ngõ Mùa hiện tại)
export const SEASON_ENTRY_HEX = {
  XUAN: 'XUAN:2,-5',
  HA:   'HA:2,-5',
  THU:  'THU:-5,3',
  DONG: 'DONG:-2,5'
};

export const SEASON_ORDER = ['XUAN', 'HA', 'THU', 'DONG'];

export const TERRAIN_META = {
  xuan_plain:     { label: 'Đồng cỏ Xuân',        cost: 1,  passable: true,  fill: '#DFF0D8', stroke: '#81C784' },
  ha_plain:       { label: 'Đất nắng Hạ',         cost: 1,  passable: true,  fill: '#FDEBD0', stroke: '#E59866' },
  thu_plain:      { label: 'Đường mòn Thu',       cost: 1,  passable: true,  fill: '#F5E6CC', stroke: '#D4AC6E' },
  dong_plain:     { label: 'Cánh đồng Đông',      cost: 1,  passable: true,  fill: '#E8F4F8', stroke: '#90CAF9' },
  start:          { label: 'Ô Xuất Phát',         cost: 1,  passable: true,  fill: '#FFF59D', stroke: '#F57F17', text: 'XP' },
  river:          { label: 'Sông Suối',           cost: 99, passable: false, fill: '#29B6F6', stroke: '#0288D1', text: '≈' },
  canyon:         { label: 'Vách Núi / Khe Vực',  cost: 99, passable: false, fill: '#8D6E63', stroke: '#4E342E', text: '⛰' },
  lava:           { label: 'Ô Lửa (Hạ)',          cost: 1,  passable: true,  fill: '#FF7043', stroke: '#D84315', text: '🔥' },
  forest:         { label: 'Rừng Phong (2 bước)', cost: 2,  passable: true,  fill: '#A0522D', stroke: '#5D2906', text: '2' },
  snow:           { label: 'Tuyết Dày (2 bước)',  cost: 2,  passable: true,  fill: '#CFD8DC', stroke: '#607D8B', text: '2' },
  ice:            { label: 'Băng Trơn (+1 trượt)',cost: 1,  passable: true,  fill: '#80DEEA', stroke: '#0097A7', text: '»' },
  station_spring: { label: 'Trạm Xuân (+1❤️ & +1 Thẻ)', cost: 1, passable: true, fill: '#A5D6A7', stroke: '#2E7D32', text: '🌸' },
  station_big:    { label: 'Trạm Lớn (+2 Thẻ)',   cost: 1,  passable: true,  fill: '#FFD54F', stroke: '#EF6C00', text: '+2' },
  station_sm:     { label: 'Trạm Nhỏ (+1 Thẻ)',   cost: 1,  passable: true,  fill: '#FFE082', stroke: '#FFA000', text: '+1' },
  bridge_short:   { label: 'Cầu Ngắn (1 bước)',   cost: 1,  passable: true,  fill: '#BCAAA4', stroke: '#6D4C41', text: 'CẦU' },
  bridge_long:    { label: 'Cầu Dài (2 bước · An toàn)', cost: 2, passable: true, fill: '#A1887F', stroke: '#4E342E', text: 'CẦU' },
  finish:         { label: 'Thiên Đình (Đích)',   cost: 1,  passable: true,  fill: '#FFD54F', stroke: '#B71C1C', text: '★' }
};

const SQRT3 = Math.sqrt(3);
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];

function axialToSvg(q, r, cx, cyMath) {
  const lx = HEX_SCALE * SQRT3 * (q + r / 2);
  const lyMath = HEX_SCALE * 1.5 * r;
  return { x: cx + lx, y: -(cyMath + lyMath) };
}

function inScrollBounds(q, r) {
  const lx = HEX_SCALE * SQRT3 * (q + r / 2);
  const ly = HEX_SCALE * 1.5 * r;
  return Math.abs(lx) <= 6.35 && Math.abs(ly) <= 6.35;
}

function keyOf(season, q, r) {
  return `${season}:${q},${r}`;
}

export function buildBoardGraph() {
  const nodes = {};

  // Địa hình được đặt khớp trực tiếp với nét vẽ sông suối / vách núi / rừng phong / suối băng trên 4 bức tranh nền
  const special = {
    XUAN: {
      // 5 Ô Xuất Phát ở đồng cỏ đáy Mùa Xuân
      '0,-5': 'start', '1,-5': 'start', '2,-5': 'start', '3,-5': 'start', '4,-5': 'start',
      // Dòng sông xanh ngọc uốn chéo từ góc trên-trái xuống dưới-phải (chừa 2 bến cạn tự nhiên tại -2,1 và 2,-2)
      '-5,3': 'river', '-4,3': 'river', '-4,2': 'river', '-3,1': 'river',
      '-1,0': 'river', '-1,-1': 'river', '0,-2': 'river', '1,-2': 'river',
      '3,-2': 'river', '4,-3': 'river', '5,-4': 'river', '6,-5': 'river',
      // Trạm Xuân (hồi +1❤️ & rút thẻ) đặt cạnh rừng hoa đào
      '-2,-3': 'station_spring', '2,1': 'station_spring', '-1,3': 'station_big'
    },
    HA: {
      // Vách đá lửa theo sát góc núi vẽ trên tranh nền Mùa Hạ
      '-5,2': 'canyon', '-4,3': 'canyon',
      '-2,-4': 'canyon', '-1,-4': 'canyon',
      '5,-3': 'canyon', '5,-4': 'canyon', '6,-4': 'canyon', '6,-5': 'canyon',
      '1,-1': 'canyon', '2,-1': 'canyon', '3,-1': 'canyon',
      // Tuyến đường tắt xuyên Ô Lửa (nhanh nhưng phải bỏ 1 thẻ hoặc lùi né)
      '2,-3': 'lava', '3,-2': 'lava', '4,-1': 'lava',
      '1,0': 'lava', '2,0': 'lava', '3,1': 'lava', '2,2': 'lava', '1,2': 'lava',
      // Trạm tiếp tế trên tuyến đường vòng mát mẻ phía Tây
      '-2,0': 'station_sm', '0,3': 'station_big'
    },
    THU: {
      // Dòng sông Mùa Thu khớp nét vẽ nền (chừa 2 bến vượt sông tại -3,1 và 2,-2)
      '-5,3': 'river', '-4,3': 'river', '-4,2': 'river',
      '-2,1': 'river', '-1,0': 'river', '-1,-1': 'river', '0,-2': 'river', '1,-2': 'river',
      '3,-2': 'river', '4,-3': 'river', '5,-4': 'river', '6,-5': 'river',
      // Rừng Phong lá đỏ (tốn 2 bước) bám theo các cụm cây phong & đường tắt giữa bản đồ
      '-4,1': 'forest', '-3,0': 'forest', '-2,0': 'forest', '-2,-1': 'forest',
      '-3,-1': 'forest', '-2,-2': 'forest', '-1,-2': 'forest', '-1,-3': 'forest', '0,-3': 'forest',
      '0,0': 'forest', '1,0': 'forest', '1,-1': 'forest', '2,-1': 'forest',
      '2,2': 'forest', '3,2': 'forest', '2,1': 'forest',
      // Trạm rút thẻ trên đường mòn Thu
      '0,2': 'station_sm', '-3,-3': 'station_big', '3,-3': 'station_sm'
    },
    DONG: {
      // Đích Thiên Đình ở cực Nam Mùa Đông
      '3,-5': 'finish',
      // Suối băng & vách tuyết khớp tranh nền Mùa Đông
      '-5,2': 'river', '-4,2': 'river', '-4,3': 'river',
      '4,-3': 'river', '5,-3': 'river', '5,-4': 'river', '6,-4': 'river', '6,-5': 'river',
      '-1,1': 'canyon', '0,1': 'canyon', '1,1': 'canyon',
      // Rừng thông Tuyết Dày (tốn 2 bước)
      '-3,3': 'snow', '-2,3': 'snow', '-1,3': 'snow', '1,3': 'snow',
      '-3,0': 'snow', '-2,0': 'snow', '2,0': 'snow', '3,0': 'snow',
      '0,-2': 'snow', '1,-2': 'snow', '2,-2': 'snow', '1,-3': 'snow',
      // Luồng Băng Trơn (+1 trượt thẳng hướng về Thiên Đình)
      '-2,2': 'ice', '-2,1': 'ice', '-1,-1': 'ice', '0,-3': 'ice',
      '2,2': 'ice', '2,1': 'ice', '3,-1': 'ice', '3,-2': 'ice', '3,-3': 'ice',
      // Trạm tiếp tế cuối trước thềm Thiên Đình
      '0,0': 'station_sm', '-1,-3': 'station_sm'
    }
  };

  for (const [season, cfg] of Object.entries(SEASONS)) {
    for (let r = -5; r <= 5; r++) {
      for (let q = -7; q <= 7; q++) {
        if (!inScrollBounds(q, r)) continue;
        const id = keyOf(season, q, r);
        const { x, y } = axialToSvg(q, r, cfg.cx, cfg.cy);
        const terrain = special[season][`${q},${r}`] || cfg.plain;
        nodes[id] = { id, season, q, r, x, y, terrain, neighbors: [], distToFinish: Infinity };
      }
    }
  }

  for (const node of Object.values(nodes)) {
    for (const [dq, dr] of DIRS) {
      const nid = keyOf(node.season, node.q + dq, node.r + dr);
      if (nodes[nid]) node.neighbors.push(nid);
    }
  }

  const bridges = [
    { id: 'BRIDGE:XH_L', a: 'XUAN:-5,5', b: 'HA:0,-5',   terrain: 'bridge_long',  season: 'BRIDGE' },
    { id: 'BRIDGE:XH_S', a: 'XUAN:-1,5', b: 'HA:3,-5',   terrain: 'bridge_short', season: 'BRIDGE' },
    { id: 'BRIDGE:HT_L', a: 'HA:2,4',    b: 'THU:-6,4',  terrain: 'bridge_long',  season: 'BRIDGE' },
    { id: 'BRIDGE:HT_S', a: 'HA:3,2',    b: 'THU:-5,2',  terrain: 'bridge_short', season: 'BRIDGE' },
    { id: 'BRIDGE:TD_S', a: 'THU:0,-5',  b: 'DONG:-4,5', terrain: 'bridge_short', season: 'BRIDGE' },
    { id: 'BRIDGE:TD_L', a: 'THU:4,-5',  b: 'DONG:0,5',  terrain: 'bridge_long',  season: 'BRIDGE' }
  ];

  for (const br of bridges) {
    const na = nodes[br.a], nb = nodes[br.b];
    let bx = (na.x + nb.x) / 2;
    let by = (na.y + nb.y) / 2;
    if (br.id === 'BRIDGE:HT_L') by = -15.3;
    if (br.id === 'BRIDGE:HT_S') by = -11.6;
    if (br.id === 'BRIDGE:XH_L') bx = -16.8;
    if (br.id === 'BRIDGE:XH_S') bx = -9.6;
    if (br.id === 'BRIDGE:TD_S') bx = 9.6;
    if (br.id === 'BRIDGE:TD_L') bx = 16.8;
    nodes[br.id] = {
      id: br.id, season: br.season, q: null, r: null,
      x: bx, y: by,
      terrain: br.terrain, neighbors: [br.a, br.b],
      endpoints: [br.a, br.b], distToFinish: Infinity
    };
    na.neighbors.push(br.id);
    nb.neighbors.push(br.id);
  }

  const finishId = 'DONG:3,-5';
  const queue = [finishId];
  nodes[finishId].distToFinish = 0;
  while (queue.length > 0) {
    const cur = nodes[queue.shift()];
    for (const nid of cur.neighbors) {
      const next = nodes[nid];
      if (!TERRAIN_META[next.terrain].passable) continue;
      if (next.distToFinish > cur.distToFinish + 1) {
        next.distToFinish = cur.distToFinish + 1;
        queue.push(nid);
      }
    }
  }

  return { nodes, bridges, finishId };
}

export function getHexDistance(graph, idA, idB) {
  if (idA === idB) return 0;
  if (!graph.nodes[idA] || !graph.nodes[idB]) return Infinity;
  const visited = new Map([[idA, 0]]);
  const queue = [idA];
  while (queue.length > 0) {
    const cur = queue.shift();
    const d = visited.get(cur);
    for (const nid of graph.nodes[cur].neighbors) {
      if (!TERRAIN_META[graph.nodes[nid].terrain].passable) continue;
      if (nid === idB) return d + 1;
      if (!visited.has(nid)) {
        visited.set(nid, d + 1);
        queue.push(nid);
      }
    }
  }
  return Infinity;
}

export function getReachableHexes(graph, startId, maxMp, options = {}) {
  const {
    extraCost = 0,
    flatCostOne = false
  } = options;
  const startNode = graph.nodes[startId];
  if (!startNode || !TERRAIN_META[startNode.terrain]?.passable || maxMp < 0) {
    return { reachable: new Set(), bestCost: {}, prev: {}, pathByHex: {} };
  }

  const bestCost = { [startId]: 0 };
  const prev = {};
  const pq = [{ id: startId, cost: 0 }];
  const reachable = new Set();

  while (pq.length > 0) {
    pq.sort((a, b) => a.cost - b.cost);
    const current = pq.shift();
    if (current.cost > bestCost[current.id]) continue;

    for (const nid of graph.nodes[current.id].neighbors) {
      const target = graph.nodes[nid];
      const meta = TERRAIN_META[target.terrain];
      if (!meta?.passable) continue;

      const baseCost = flatCostOne ? 1 : meta.cost;
      const stepCost = Math.max(1, baseCost + extraCost);
      let nextCost = current.cost + stepCost;

      // Bước Tối Thiểu: còn ít nhất 1 bước mà ô kề tốn 2 bước -> vẫn bước được 1 ô và dùng hết bước.
      if (current.id === startId && current.cost === 0 && maxMp >= 1 && stepCost > maxMp) {
        nextCost = maxMp;
      }

      if (nextCost > maxMp) continue;
      if (nextCost >= (bestCost[nid] ?? Infinity)) continue;

      bestCost[nid] = nextCost;
      prev[nid] = current.id;
      pq.push({ id: nid, cost: nextCost });
      reachable.add(nid);
    }
  }

  const pathByHex = {};
  for (const hexId of reachable) {
    pathByHex[hexId] = reconstructPath(prev, startId, hexId);
  }

  return {
    reachable,
    bestCost,
    prev,
    pathByHex
  };
}

export function reconstructPath(prev, startId, targetId) {
  const path = [];
  let cur = targetId;
  while (cur && cur !== startId) {
    path.unshift(cur);
    cur = prev[cur];
  }
  return path;
}

// v4.0: Vùng Khiêu Chiến chuẩn hóa bán kính 1 ô (kề sát hoặc cùng ô — không cưỡng ép ở bán kính 2 ô)
export function getChallengeZone(graph, centerId, overrideRadius = 1) {
  const radius = overrideRadius !== null ? overrideRadius : 1;
  const zone = new Set();
  if (!graph.nodes[centerId]) return zone;
  const visited = new Map([[centerId, 0]]);
  const queue = [centerId];

  while (queue.length > 0) {
    const curId = queue.shift();
    const d = visited.get(curId);
    if (d >= radius) continue;
    for (const nid of graph.nodes[curId].neighbors) {
      if (!TERRAIN_META[graph.nodes[nid].terrain].passable) continue;
      if (!visited.has(nid)) {
        visited.set(nid, d + 1);
        zone.add(nid);
        queue.push(nid);
      }
    }
  }
  return zone;
}

export function computePushBackHex(graph, startId, steps, stayInSeason = false) {
  let cur = startId;
  if (!graph.nodes[startId]) return startId;
  const originSeason = graph.nodes[startId].season;
  for (let i = 0; i < steps; i++) {
    const curNode = graph.nodes[cur];
    let best = cur;
    let bestDist = curNode.distToFinish;
    for (const nid of curNode.neighbors) {
      const next = graph.nodes[nid];
      if (!TERRAIN_META[next.terrain].passable) continue;
      if (stayInSeason && originSeason !== 'BRIDGE' && next.season !== originSeason) continue;
      if (next.distToFinish > bestDist) {
        bestDist = next.distToFinish;
        best = nid;
      }
    }
    if (best === cur) break;
    cur = best;
  }
  return cur;
}

export function computeAdvanceHex(graph, startId, steps) {
  let cur = startId;
  if (!graph.nodes[startId]) return startId;
  for (let i = 0; i < steps; i++) {
    const curNode = graph.nodes[cur];
    if (cur === graph.finishId) break;
    let best = cur;
    let bestDist = curNode.distToFinish;
    for (const nid of curNode.neighbors) {
      const next = graph.nodes[nid];
      if (!TERRAIN_META[next.terrain].passable) continue;
      if (next.distToFinish < bestDist) {
        bestDist = next.distToFinish;
        best = nid;
      }
    }
    if (best === cur) break;
    cur = best;
  }
  return cur;
}

export function computeIceSlide(graph, prevId, iceId) {
  const prev = graph.nodes[prevId];
  const ice = graph.nodes[iceId];
  if (!prev || !ice || prev.season !== ice.season || prev.q === null || ice.q === null) {
    return iceId;
  }
  const dq = ice.q - prev.q;
  const dr = ice.r - prev.r;
  const nextId = `${ice.season}:${ice.q + dq},${ice.r + dr}`;
  const nextNode = graph.nodes[nextId];
  if (nextNode && TERRAIN_META[nextNode.terrain].passable) {
    return nextId;
  }
  return iceId;
}

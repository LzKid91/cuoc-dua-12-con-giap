import {
  ZODIACS, SEASON_BONUS_ZODIACS, SEASONS, START_HEXES, SEASON_ENTRY_HEX, TERRAIN_META,
  getClockSeason, getHexDistance, getReachableHexes,
  getChallengeZone, computePushBackHex, computeAdvanceHex, computeIceSlide
} from './mapData.js';
import {
  SUPPORT_CARD_DEFS, SECRET_CARD_DEFS, EVENT_CARDS, ZODIAC_DATA,
  createShuffledSupportDeck, createShuffledSecretDeck, createShuffledEventDeck, shuffle
} from './cardsData.js';
import {
  toArray, createFreshTurnObj, savePublicState, getPrivateData, savePrivateData
} from './roomSync.js';

function rollDie() {
  return Math.floor(Math.random() * 6) + 1;
}

function cloneState(s) {
  const c = JSON.parse(JSON.stringify(s));
  c.turnOrder = toArray(c.turnOrder);
  c.draftOrder = toArray(c.draftOrder);
  c.supportDeck = toArray(c.supportDeck);
  c.supportDiscard = toArray(c.supportDiscard);
  c.secretDeck = toArray(c.secretDeck);
  c.eventDeck = toArray(c.eventDeck);
  c.traps = toArray(c.traps);
  c.logs = toArray(c.logs);
  if (c.turn) {
    c.turn.dice = toArray(c.turn.dice);
    c.turn.clockIndices = toArray(c.turn.clockIndices);
    c.turn.combatTargets = toArray(c.turn.combatTargets);
    c.turn.bridgeBlockers = toArray(c.turn.bridgeBlockers);
    if (c.turn.pendingLava) {
      c.turn.pendingLava.remainingPath = toArray(c.turn.pendingLava.remainingPath);
    }
  }
  if (c.bluff) {
    c.bluff.passedBy = toArray(c.bluff.passedBy);
  }
  for (const p of Object.values(c.players || {})) {
    p.claimedStations = toArray(p.claimedStations);
    p.statusFlags = p.statusFlags || {};
  }
  return c;
}

function addLog(state, msg) {
  state.logs.unshift(`[V${state.round}] ${msg}`);
  if (state.logs.length > 35) state.logs.length = 35;
}

function grantTruce(player) {
  if (!player) return;
  player.statusFlags = player.statusFlags || {};
  player.statusFlags.truce = true;
  delete player.statusFlags.truceExpiring;
}

function clearTruce(player) {
  if (!player?.statusFlags) return;
  delete player.statusFlags.truce;
  delete player.statusFlags.truceExpiring;
}

function drawOneSecretFromDeck(state) {
  if (!state.secretDeck || state.secretDeck.length === 0) {
    state.secretDeck = createShuffledSecretDeck();
  }
  return state.secretDeck.pop();
}

function applySkillRelocation(state, graph, player, targetHexId, reason = 'Dịch chuyển') {
  const fromNode = graph.nodes[player?.hexId];
  const toNode = graph.nodes[targetHexId];
  if (!player || !fromNode || !toNode || !TERRAIN_META[toNode.terrain]?.passable) {
    return false;
  }
  player.hexId = targetHexId;
  if (targetHexId === graph.finishId) {
    state.status = 'finished';
    state.winnerId = player.id;
    addLog(state, `🏆 CHIẾN THẮNG! ${player.zodiac} dùng ${reason} chạm tới Thiên Đình!`);
  }
  return true;
}

function applySkillSwap(state, graph, player, target, reason = 'Hoán đổi') {
  if (!player || !target) return false;
  const nA = graph.nodes[player.hexId];
  const nB = graph.nodes[target.hexId];
  if (!nA || !nB || !TERRAIN_META[nA.terrain]?.passable || !TERRAIN_META[nB.terrain]?.passable) {
    return false;
  }
  const tmp = player.hexId;
  player.hexId = target.hexId;
  target.hexId = tmp;

  const finisher = player.hexId === graph.finishId ? player
    : (target.hexId === graph.finishId ? target : null);
  if (finisher) {
    state.status = 'finished';
    state.winnerId = finisher.id;
    addLog(state, `🏆 CHIẾN THẮNG! ${finisher.zodiac} chạm Thiên Đình sau pha ${reason}!`);
  }
  return true;
}

function getRankings(state, graph) {
  const list = Object.values(state.players).map(p => ({
    id: p.id,
    dist: p.hexId && graph.nodes[p.hexId] ? graph.nodes[p.hexId].distToFinish : 999
  }));
  list.sort((a, b) => a.dist - b.dist);
  const bestDist = list[0]?.dist ?? 999;
  const worstDist = list[list.length - 1]?.dist ?? 0;
  return {
    sorted: list,
    leaders: list.filter(x => x.dist === bestDist).map(x => x.id),
    lastPlace: list.filter(x => x.dist === worstDist).map(x => x.id),
    bestDist
  };
}

async function drawSupportCards(roomCode, state, playerId, count) {
  const priv = await getPrivateData(roomCode, playerId);
  const hand = toArray(priv.hand);
  const drawnNames = [];

  for (let i = 0; i < count; i++) {
    if (state.supportDeck.length === 0) {
      if (state.supportDiscard.length === 0) break;
      state.supportDeck = shuffle(state.supportDiscard);
      state.supportDiscard = [];
      addLog(state, '🔄 Xáo lại chồng bài bỏ thành chồng Thẻ Hỗ Trợ mới.');
    }
    const cardId = state.supportDeck.pop();
    hand.push(cardId);
    drawnNames.push(SUPPORT_CARD_DEFS[cardId]?.name || cardId);
  }

  const p = state.players[playerId];
  while (hand.length > 4 && p.isBot) {
    state.supportDiscard.push(hand.shift());
  }

  p.handCount = hand.length;
  await savePrivateData(roomCode, playerId, { ...priv, hand });
  return drawnNames;
}

async function discardRandomCard(roomCode, state, playerId) {
  const priv = await getPrivateData(roomCode, playerId);
  const hand = toArray(priv.hand);
  if (hand.length === 0) return null;
  const idx = Math.floor(Math.random() * hand.length);
  const [removed] = hand.splice(idx, 1);
  state.supportDiscard.push(removed);
  state.players[playerId].handCount = hand.length;
  await savePrivateData(roomCode, playerId, { ...priv, hand });
  return SUPPORT_CARD_DEFS[removed]?.name || removed;
}

async function discardAllHand(roomCode, state, playerId) {
  const priv = await getPrivateData(roomCode, playerId);
  const hand = toArray(priv.hand);
  for (const c of hand) state.supportDiscard.push(c);
  state.players[playerId].handCount = 0;
  await savePrivateData(roomCode, playerId, { ...priv, hand: [] });
}

async function stealRandomCard(roomCode, state, thiefId, victimId) {
  const vPriv = await getPrivateData(roomCode, victimId);
  const vHand = toArray(vPriv.hand);
  if (vHand.length === 0) return null;

  const idx = Math.floor(Math.random() * vHand.length);
  const [stolen] = vHand.splice(idx, 1);
  state.players[victimId].handCount = vHand.length;
  await savePrivateData(roomCode, victimId, { ...vPriv, hand: vHand });

  const tPriv = await getPrivateData(roomCode, thiefId);
  const tHand = toArray(tPriv.hand);
  tHand.push(stolen);
  while (tHand.length > 4 && state.players[thiefId].isBot) {
    state.supportDiscard.push(tHand.shift());
  }
  state.players[thiefId].handCount = tHand.length;
  await savePrivateData(roomCode, thiefId, { ...tPriv, hand: tHand });
  return SUPPORT_CARD_DEFS[stolen]?.name || stolen;
}

async function transferSpecificCard(roomCode, state, fromId, toId, cardIndex = 0) {
  const fPriv = await getPrivateData(roomCode, fromId);
  const fHand = toArray(fPriv.hand);
  if (fHand.length === 0) return null;
  const safeIdx = (cardIndex >= 0 && cardIndex < fHand.length) ? cardIndex : 0;
  const [given] = fHand.splice(safeIdx, 1);
  state.players[fromId].handCount = fHand.length;
  await savePrivateData(roomCode, fromId, { ...fPriv, hand: fHand });

  const tPriv = await getPrivateData(roomCode, toId);
  const tHand = toArray(tPriv.hand);
  tHand.push(given);
  while (tHand.length > 4 && state.players[toId].isBot) {
    state.supportDiscard.push(tHand.shift());
  }
  state.players[toId].handCount = tHand.length;
  await savePrivateData(roomCode, toId, { ...tPriv, hand: tHand });
  return SUPPORT_CARD_DEFS[given]?.name || given;
}

function healHp(state, playerId, amount = 1) {
  const p = state.players[playerId];
  const before = p.hp;
  p.hp = Math.min(3, p.hp + amount);
  return p.hp - before;
}

function resolveSeasonOfHex(graph, hexId) {
  const node = graph.nodes[hexId];
  if (!node) return 'XUAN';
  if (node.season !== 'BRIDGE') return node.season;
  const ep = node.endpoints?.[0];
  return graph.nodes[ep]?.season || 'XUAN';
}

async function applyDamage(roomCode, state, graph, playerId, reason, allowTalisman = true) {
  const p = state.players[playerId];
  if (!p) return { blocked: false, ko: false };

  if (allowTalisman) {
    const priv = await getPrivateData(roomCode, playerId);
    const hand = toArray(priv.hand);
    const idx = hand.indexOf('HO_THAN');
    if (idx !== -1) {
      hand.splice(idx, 1);
      state.supportDiscard.push('HO_THAN');
      p.handCount = hand.length;
      await savePrivateData(roomCode, playerId, { ...priv, hand });
      addLog(state, `🛡️ ${p.zodiac} tự kích hoạt Hộ Thân Phù chặn mất Mệnh Bài!`);
      return { blocked: true, ko: false };
    }
  }

  p.hp = Math.max(0, p.hp - 1);
  addLog(state, `💔 ${p.zodiac} mất 1 Mệnh Bài (${reason}) → còn ${p.hp}❤️.`);

  if (p.hp <= 0) {
    const curSeason = resolveSeasonOfHex(graph, p.hexId);
    p.hexId = SEASON_ENTRY_HEX[curSeason] || 'XUAN:2,-5';
    await discardAllHand(roomCode, state, playerId);
    p.hp = 2;
    grantTruce(p);
    addLog(state, `🚑 TRỌNG THƯƠNG! ${p.zodiac} về cửa ngõ ${SEASONS[curSeason]?.name || curSeason}, bỏ hết thẻ, hồi 2❤️ và nhận Miễn Chiến 🛡️!`);
    return { blocked: false, ko: true };
  }
  return { blocked: false, ko: false };
}

function placeTrap(state, hexId, ownerId) {
  if (hexId.startsWith('BRIDGE:') && hexId.endsWith('_L')) return false;
  state.traps = state.traps.filter(t => t.hexId !== hexId);
  state.traps.push({ id: 'T_' + Date.now() + Math.random().toString(36).slice(2, 5), hexId, type: 'CAM_BAY', ownerId });
  while (state.traps.length > 5) state.traps.shift();
  return true;
}

function initNewTurn(state) {
  const activeId = state.turnOrder[state.currentTurnIdx];
  const p = state.players[activeId];
  if (p?.statusFlags?.truce) {
    // Đánh dấu Miễn Chiến sẽ hết hạn sau khi người này đi xong lượt của họ
    p.statusFlags.truceExpiring = true;
  }
  state.turn = createFreshTurnObj(activeId);
  state.combat = null;
  state.bluff = null;
}

// =====================================================================
// 1. CHUẨN BỊ ĐẦU VÁN (CHIA 2 THẺ HỖ TRỢ + CHỌN 1 TRONG 2 LÁ TUYỆT MẬT)
// =====================================================================
export async function startGame(roomCode, rawState) {
  const state = cloneState(rawState);
  const playerIds = Object.keys(state.players);
  if (playerIds.length < 1) throw new Error('Cần ít nhất 1 người chơi!');

  state.supportDeck = createShuffledSupportDeck();
  state.supportDiscard = [];
  state.secretDeck = createShuffledSecretDeck();
  state.eventDeck = createShuffledEventDeck();
  state.traps = [];
  state.lastEvent = null;
  state.winnerId = null;
  state.combat = null;
  state.bluff = null;
  state.mapVersion = '4.0';
  state.clockHour = 12;
  state.round = 1;
  state.direction = 1;
  state.roundEventTriggered = false;
  state.turnsInRound = 0;

  for (const pid of playerIds) {
    const p = state.players[pid];
    p.hexId = null;
    p.hp = 3;
    p.hasSecret = true;
    p.claimedStations = [];
    p.statusFlags = {};

    const startHand = [];
    for (let i = 0; i < 2; i++) {
      if (state.supportDeck.length > 0) startHand.push(state.supportDeck.pop());
    }
    p.handCount = startHand.length;

    const sec1 = drawOneSecretFromDeck(state);
    let sec2 = drawOneSecretFromDeck(state);
    let guard = 0;
    while (sec2 === sec1 && guard < 6) {
      state.secretDeck.unshift(sec2);
      sec2 = drawOneSecretFromDeck(state);
      guard++;
    }

    await savePrivateData(roomCode, pid, {
      secretCard: sec1,
      secretOptions: [sec1, sec2],
      secretLocked: !!p.isBot,
      hand: startHand
    });
  }

  const rolls = playerIds.map(id => ({ id, roll: rollDie() + rollDie() + Math.random() * 0.01 }));
  rolls.sort((a, b) => b.roll - a.roll);
  state.turnOrder = rolls.map(r => r.id);
  state.draftOrder = [...state.turnOrder].reverse();
  state.draftIdx = 0;
  state.status = 'draft';

  const orderNames = state.turnOrder.map((id, i) => `${i + 1}.${state.players[id].zodiac}`).join(' → ');
  addLog(state, `🎲 Thứ tự lượt: ${orderNames} (mỗi người nhận 2 Thẻ Hỗ Trợ & chọn 1/2 lá Tuyệt Mật úp kín).`);
  addLog(state, `📍 Chọn Ngược vị trí xuất phát: ${state.players[state.draftOrder[0]].zodiac} chọn ô XP trước!`);

  await savePublicState(roomCode, state);
}

export async function pickStartHex(roomCode, rawState, playerId, hexId) {
  const state = cloneState(rawState);
  if (state.status !== 'draft') return;
  if (state.draftOrder[state.draftIdx] !== playerId) return;
  if (!START_HEXES.includes(hexId)) return;

  state.players[playerId].hexId = hexId;
  addLog(state, `📍 ${state.players[playerId].zodiac} đặt quân tại ${hexId}.`);
  state.draftIdx += 1;

  if (state.draftIdx >= state.draftOrder.length) {
    state.status = 'playing';
    state.currentTurnIdx = 0;
    initNewTurn(state);
    addLog(state, `🏁 Cuộc đua v4.0 bắt đầu! Lượt của ${state.players[state.turn.playerId].zodiac}.`);
  }

  await savePublicState(roomCode, state);
}

// =====================================================================
// 2. BƯỚC 1 – TUNG & CHIA 3 XÚC XẮC + BƯỚC 2 – ĐỒNG HỒ 12 GIỜ TỨC THÌ
// =====================================================================
export async function rollThreeDice(roomCode, rawState) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'STEP1_ROLL') return;

  const p = state.players[state.turn.playerId];
  state.turn.dice = [rollDie(), rollDie(), rollDie()];
  state.turn.clockIndices = [1, 2];
  state.turn.moveIndex = 0;
  state.turn.phase = 'STEP1_SPLIT';
  addLog(state, `🎲 ${p.zodiac} tung 3d6 ra [${state.turn.dice.join(', ')}].`);
  await savePublicState(roomCode, state);
}

export async function rerollSelectedDice(roomCode, rawState, indices, cardIndex) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'STEP1_SPLIT') return;
  if (!indices || indices.length === 0 || indices.length > 2) return;
  if (state.turn.cardsUsed >= 2) throw new Error('Đã dùng tối đa 2 Thẻ Hỗ Trợ trong lượt này!');

  const pid = state.turn.playerId;
  const p = state.players[pid];
  const priv = await getPrivateData(roomCode, pid);
  const hand = toArray(priv.hand);
  if (hand[cardIndex] !== 'DOI_VAN') return;

  hand.splice(cardIndex, 1);
  state.supportDiscard.push('DOI_VAN');
  p.handCount = hand.length;
  state.turn.cardsUsed += 1;
  await savePrivateData(roomCode, pid, { ...priv, hand });

  for (const idx of indices) {
    state.turn.dice[idx] = rollDie();
  }
  addLog(state, `🃏 ${p.zodiac} dùng Đổi Vận tung lại → [${state.turn.dice.join(', ')}].`);
  await savePublicState(roomCode, state);
}

export async function confirmDiceSplit(roomCode, rawState, graph, clockIndices) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'STEP1_SPLIT') return;
  if (!clockIndices || clockIndices.length !== 2) return;

  const pid = state.turn.playerId;
  const p = state.players[pid];
  const dice = state.turn.dice;
  const moveIndices = [0, 1, 2].filter(i => !clockIndices.includes(i));
  const moveIndex = moveIndices[0] ?? 0;
  const clockSum = dice[clockIndices[0]] + dice[clockIndices[1]];
  const moveSum = dice[moveIndex];

  state.turn.clockIndices = clockIndices;
  state.turn.moveIndex = moveIndex;
  state.turn.clockSum = clockSum;
  state.turn.moveSum = moveSum;

  state.clockHour = ((state.clockHour - 1 + clockSum) % 12) + 1;
  const hrZodiac = ZODIACS[state.clockHour - 1];
  const sector = getClockSeason(state.clockHour);
  addLog(state, `⏰ ${p.zodiac} chọn đi ${moveSum} bước & quay kim +${clockSum}h → ${state.clockHour}h (${hrZodiac} · Cung ${SEASONS[sector]?.name}).`);

  // Nếu người chơi đang cầm thẻ Bẻ Kim Đồng Hồ -> dừng nhịp ngắn ở Bước 2 để hỏi có muốn bẻ ±1h không.
  // Ngược lại (90% lượt chơi): tự động kích hoạt giờ đồng hồ và vào thẳng Bước 3 Di chuyển!
  const priv = await getPrivateData(roomCode, pid);
  const hand = toArray(priv.hand);
  const hasBendCard = !p.isBot && state.turn.cardsUsed < 2 && hand.includes('BE_KIM');

  if (hasBendCard) {
    state.turn.phase = 'STEP2_CLOCK';
  } else {
    await resolveClockEffectInternal(roomCode, state, graph);
  }

  await savePublicState(roomCode, state);
}

export async function bendClockAndResolve(roomCode, rawState, graph, delta = 0, cardIndex = null) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'STEP2_CLOCK') return;
  const pid = state.turn.playerId;
  const p = state.players[pid];

  if (delta !== 0) {
    if (state.turn.cardsUsed >= 2) throw new Error('Đã dùng tối đa 2 Thẻ Hỗ Trợ trong lượt này!');
    const priv = await getPrivateData(roomCode, pid);
    const hand = toArray(priv.hand);
    const idx = (cardIndex !== null && hand[cardIndex] === 'BE_KIM') ? cardIndex : hand.indexOf('BE_KIM');
    if (idx === -1) throw new Error('Bạn không có thẻ Bẻ Kim Đồng Hồ!');

    hand.splice(idx, 1);
    state.supportDiscard.push('BE_KIM');
    p.handCount = hand.length;
    state.turn.cardsUsed += 1;
    await savePrivateData(roomCode, pid, { ...priv, hand });

    state.clockHour = ((state.clockHour - 1 + delta + 12) % 12) + 1;
    addLog(state, `🃏 ${p.zodiac} dùng Bẻ Kim (${delta > 0 ? '+1h' : '-1h'}) → chỉnh kim sang ${state.clockHour}h (${ZODIACS[state.clockHour - 1]})!`);
  }

  await resolveClockEffectInternal(roomCode, state, graph);
  await savePublicState(roomCode, state);
}

async function triggerEventCard(roomCode, state, graph) {
  if (state.eventDeck.length === 0) state.eventDeck = createShuffledEventDeck();
  const evId = state.eventDeck.pop();
  const ev = EVENT_CARDS.find(e => e.id === evId);
  if (!ev) return;

  state.lastEvent = ev;
  state.roundEventTriggered = true;
  addLog(state, `⚡ THIÊN THỜI: ${ev.name} — ${ev.desc}`);

  const playersArr = Object.values(state.players);
  const { sorted, leaders, lastPlace } = getRankings(state, graph);

  switch (evId) {
    case 'THUAN_GIO':
      for (const item of sorted) {
        const p = state.players[item.id];
        if (!p?.hexId) continue;
        applySkillRelocation(state, graph, p, computeAdvanceHex(graph, p.hexId, 1), 'Thuận Gió');
        if (state.status === 'finished') break;
      }
      break;
    case 'MUA_LOC':
      for (const p of playersArr) {
        if ((p.handCount || 0) < 3) await drawSupportCards(roomCode, state, p.id, 1);
      }
      break;
    case 'CHUYEN_GIO':
      state.direction *= -1;
      addLog(state, `🔄 Mũi Tên Chiều Lượt lật sang: ${state.direction === -1 ? 'NGƯỢC CHIỀU ↺' : 'THUẬN CHIỀU ↻'}!`);
      break;
    case 'DAI_XA':
      for (const p of playersArr) {
        if (p.hp === 1) healHp(state, p.id, 1);
      }
      break;
    case 'THIEN_LOI':
      for (const lid of leaders) {
        const p = state.players[lid];
        if (p?.hexId && !p.statusFlags?.truce) {
          p.hexId = computePushBackHex(graph, p.hexId, 2, false);
        }
      }
      break;
    case 'CAU_VONG':
      for (const lid of lastPlace) {
        if (leaders.includes(lid)) continue;
        const p = state.players[lid];
        if (p?.hexId) applySkillRelocation(state, graph, p, computeAdvanceHex(graph, p.hexId, 2), 'Cầu Vồng');
      }
      break;
    case 'SUONG_MU_HL': {
      const order = state.turnOrder;
      if (order.length >= 2) {
        const hands = {};
        for (const id of order) hands[id] = toArray((await getPrivateData(roomCode, id)).hand);
        const passed = {};
        for (let i = 0; i < order.length; i++) {
          const fromId = order[i];
          const toId = order[(i + 1) % order.length];
          if (hands[fromId].length > 0) {
            const idx = Math.floor(Math.random() * hands[fromId].length);
            passed[toId] = hands[fromId].splice(idx, 1)[0];
          }
        }
        for (const id of order) {
          if (passed[id]) hands[id].push(passed[id]);
          const priv = await getPrivateData(roomCode, id);
          state.players[id].handCount = hands[id].length;
          await savePrivateData(roomCode, id, { ...priv, hand: hands[id] });
        }
      }
      break;
    }
    case 'QUANG_MAY':
      state.traps = [];
      for (const p of playersArr) {
        if (p.statusFlags) delete p.statusFlags.poisoned;
      }
      break;
  }
}

async function triggerZodiacTalent(roomCode, state, graph, owner) {
  const z = owner.zodiac;
  const skill = ZODIAC_DATA[z]?.skill;
  if (!skill || !owner.hexId) return;

  addLog(state, `🌟 Thiên Phú ${z} (${ZODIAC_DATA[z].hour}h – ${skill.name}): ${skill.desc}`);

  const allOthers = Object.values(state.players).filter(o => o.id !== owner.id && o.hexId);
  const attackableOthers = allOthers.filter(o => !o.statusFlags?.truce);
  const nearestAny = [...allOthers].sort((a, b) => getHexDistance(graph, owner.hexId, a.hexId) - getHexDistance(graph, owner.hexId, b.hexId))[0];
  const nearestTarget = [...attackableOthers].sort((a, b) => getHexDistance(graph, owner.hexId, a.hexId) - getHexDistance(graph, owner.hexId, b.hexId))[0];

  switch (z) {
    case 'Tý':
      applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 2), 'Lanh Lẹ');
      break;
    case 'Sửu':
      if (nearestTarget && getHexDistance(graph, owner.hexId, nearestTarget.hexId) <= 2) {
        nearestTarget.hexId = computePushBackHex(graph, nearestTarget.hexId, 2, false);
        addLog(state, `🐂 Sửu húc bật ${nearestTarget.zodiac} lùi 2 ô!`);
      } else {
        applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 1), 'Húc Bật');
      }
      break;
    case 'Dần':
      if (state.turn?.playerId === owner.id) {
        state.turn.combatBonusTurn = (state.turn.combatBonusTurn || 0) + 2;
      }
      if (nearestTarget && getHexDistance(graph, owner.hexId, nearestTarget.hexId) <= 2) {
        nearestTarget.hexId = computePushBackHex(graph, nearestTarget.hexId, 1, false);
        applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 1), 'Hổ Uy');
        addLog(state, `🐅 Dần gầm đẩy ${nearestTarget.zodiac} lùi 1 ô và tiến +1 ô!`);
      } else {
        applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 2), 'Hổ Uy');
      }
      break;
    case 'Mão': {
      const myDist = graph.nodes[owner.hexId]?.distToFinish ?? 999;
      const aheadNear = allOthers
        .filter(o => (graph.nodes[o.hexId]?.distToFinish ?? 999) < myDist && getHexDistance(graph, owner.hexId, o.hexId) <= 3)
        .sort((a, b) => getHexDistance(graph, owner.hexId, a.hexId) - getHexDistance(graph, owner.hexId, b.hexId))[0];
      if (aheadNear) {
        const leapHex = computeAdvanceHex(graph, aheadNear.hexId, 1);
        const steps = Math.min(3, Math.max(1, myDist - (graph.nodes[leapHex]?.distToFinish ?? myDist)));
        applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, steps), 'Nhảy Cóc');
        addLog(state, `🐇 Mão nhảy vọt qua đầu ${aheadNear.zodiac} (+${steps} ô)!`);
      } else {
        applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 1), 'Nhảy Cóc');
      }
      break;
    }
    case 'Thìn':
      state.direction *= -1;
      applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 1), 'Chuyển Gió');
      addLog(state, `🐉 Thìn lật Mũi Tên Chiều Lượt sang ${state.direction === -1 ? 'NGƯỢC CHIỀU ↺' : 'THUẬN CHIỀU ↻'} và tiến +1 ô!`);
      break;
    case 'Tỵ':
      if (nearestTarget && getHexDistance(graph, owner.hexId, nearestTarget.hexId) <= 3) {
        nearestTarget.statusFlags.poisoned = true;
        addLog(state, `🐍 Tỵ đặt token Độc ☠️ (-2 bước lượt tới) lên ${nearestTarget.zodiac}!`);
      } else {
        await drawSupportCards(roomCode, state, owner.id, 1);
        addLog(state, `🐍 Không có mục tiêu trong 3 ô — Tỵ rút 1 Thẻ Hỗ Trợ!`);
      }
      break;
    case 'Ngọ': {
      const steps = resolveSeasonOfHex(graph, owner.hexId) === 'HA' ? 3 : 2;
      applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, steps), 'Phi Nước Đại');
      break;
    }
    case 'Mùi':
      healHp(state, owner.id, 1);
      applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 1), 'Đàn Ấm');
      if (nearestAny && state.status !== 'finished') {
        healHp(state, nearestAny.id, 1);
        applySkillRelocation(state, graph, nearestAny, computeAdvanceHex(graph, nearestAny.hexId, 1), 'Đàn Ấm');
      }
      break;
    case 'Thân': {
      const cardHolder = [...attackableOthers]
        .filter(o => (o.handCount || 0) > 0)
        .sort((a, b) => getHexDistance(graph, owner.hexId, a.hexId) - getHexDistance(graph, owner.hexId, b.hexId))[0];
      if (cardHolder) {
        const stolen = await stealRandomCard(roomCode, state, owner.id, cardHolder.id);
        if (stolen) addLog(state, `🐒 Thân nhanh tay cướp [${stolen}] từ ${cardHolder.zodiac}!`);
      } else {
        await drawSupportCards(roomCode, state, owner.id, 1);
        addLog(state, `🐒 Đối thủ không có thẻ — Thân rút 1 thẻ từ chồng bài!`);
      }
      break;
    }
    case 'Dậu':
      state.traps = [];
      await drawSupportCards(roomCode, state, owner.id, 2);
      addLog(state, `🐓 Dậu rút 2 Thẻ Hỗ Trợ và quét sạch toàn bộ Cạm Bẫy trên bàn!`);
      break;
    case 'Tuất': {
      const { leaders } = getRankings(state, graph);
      if (!leaders.includes(owner.id)) {
        applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 2), 'Truy Đuổi');
      } else if (nearestTarget) {
        nearestTarget.hexId = computePushBackHex(graph, nearestTarget.hexId, 1, false);
        addLog(state, `🐕 Tuất đang giữ Hạng 1 nên gầm đẩy ${nearestTarget.zodiac} lùi 1 ô!`);
      }
      break;
    }
    case 'Hợi':
      if (owner.hp < 3) {
        healHp(state, owner.id, 1);
        addLog(state, `🐖 Hợi An Nhàn hồi +1❤️ (hiện ${owner.hp}❤️)!`);
      } else {
        await drawSupportCards(roomCode, state, owner.id, 1);
        addLog(state, `🐖 Hợi đã đầy 3❤️ nên rút 1 Thẻ Hỗ Trợ!`);
      }
      break;
  }
}

async function resolveClockEffectInternal(roomCode, state, graph) {
  const hr = state.clockHour;
  const hrZodiac = ZODIACS[hr - 1];
  const sectorSeason = getClockSeason(hr);
  const owner = Object.values(state.players).find(p => p.zodiac === hrZodiac);
  const activeId = state.turn.playerId;

  if (owner) {
    await triggerZodiacTalent(roomCode, state, graph, owner);
    if (owner.id === activeId && state.status !== 'finished') {
      await drawSupportCards(roomCode, state, owner.id, 1);
      addLog(state, `✨ Đúng Giờ Vàng của chính mình! ${owner.zodiac} được thưởng thêm 1 Thẻ Hỗ Trợ!`);
    }
  } else {
    // Giờ Vô Chủ -> Cộng hưởng Cung Mùa (+1 ô cho ai đang đứng đúng Mùa đó; nếu chưa ai ở mùa đó thì người đi lượt +1 bước)
    const inSector = Object.values(state.players).filter(p => p.hexId && resolveSeasonOfHex(graph, p.hexId) === sectorSeason);
    if (inSector.length > 0) {
      const names = [];
      for (const p of inSector) {
        applySkillRelocation(state, graph, p, computeAdvanceHex(graph, p.hexId, 1), `Cung ${SEASONS[sectorSeason]?.name}`);
        names.push(p.zodiac);
        if (state.status === 'finished') break;
      }
      addLog(state, `🧭 Cộng hưởng Cung ${SEASONS[sectorSeason]?.name} (${hr}h trống): ${names.join(', ')} đang đứng đúng mùa được tiến +1 ô!`);
    } else {
      state.turn.bonusMp += 1;
      addLog(state, `🧭 Cung ${SEASONS[sectorSeason]?.name} (${hr}h trống): Chưa ai ở mùa này → ${state.players[activeId].zodiac} nhận +1 bước Thuận Gió!`);
    }

    if (!state.roundEventTriggered && state.status !== 'finished') {
      await triggerEventCard(roomCode, state, graph);
    }
  }

  if (state.status !== 'finished') {
    state.turn.phase = 'STEP3_MOVE';
  }
}

// =====================================================================
// 3. BƯỚC 3 – THẺ HỖ TRỢ, TUYỆT MẬT (BLUFF) & DI CHUYỂN
// =====================================================================
export async function playSupportCard(roomCode, rawState, graph, playerId, cardIndex, targetId = null) {
  const state = cloneState(rawState);
  const turn = state.turn;
  if (!turn || turn.playerId !== playerId) throw new Error('Không phải lượt của bạn!');
  if (turn.phase !== 'STEP3_MOVE') throw new Error('Thẻ này chỉ dùng ở Bước 3 trước khi di chuyển!');
  if (turn.cardsUsed >= 2) throw new Error('Mỗi lượt chỉ được dùng tối đa 2 Thẻ Hỗ Trợ!');

  const priv = await getPrivateData(roomCode, playerId);
  const hand = toArray(priv.hand);
  const cardId = hand[cardIndex];
  const def = SUPPORT_CARD_DEFS[cardId];
  if (!def) return;

  const p = state.players[playerId];
  const others = Object.values(state.players).filter(o => o.id !== playerId && !o.statusFlags?.truce);

  let msg = `🃏 ${p.zodiac} dùng ${def.name}: `;
  if (cardId === 'THAN_HANH') {
    turn.bonusMp += 3;
    msg += '+3 bước trong lượt này!';
  } else if (cardId === 'GIO_MUA') {
    turn.flatCostOne = true;
    turn.ignoreLava = true;
    msg += 'mọi ô địa hình khó chỉ tốn 1 bước và lướt qua Ô Lửa!';
  } else if (cardId === 'CAM_BAY') {
    if (!placeTrap(state, p.hexId, playerId)) {
      throw new Error('Cầu Dài là tuyến an toàn, không thể đặt Cạm Bẫy tại đây!');
    }
    msg += 'đặt token Cạm Bẫy tại ô đang đứng!';
  } else if (cardId === 'DICH_CHUYEN') {
    const valid = others.filter(o => getHexDistance(graph, p.hexId, o.hexId) <= 3);
    const target = valid.find(o => o.id === targetId) || valid[0];
    if (!target) throw new Error('Không có đối thủ hợp lệ (không Miễn Chiến) trong tầm 3 ô để hoán đổi!');
    if (!applySkillSwap(state, graph, p, target, 'Hoán Đổi Ngắn')) {
      throw new Error('Không thể hoán đổi vị trí với mục tiêu này.');
    }
    msg += `hoán đổi vị trí với ${target.zodiac}!`;
  } else {
    throw new Error('Thẻ này dùng ở thời điểm khác (tung xúc xắc, bẻ kim hoặc giao chiến).');
  }

  hand.splice(cardIndex, 1);
  state.supportDiscard.push(cardId);
  p.handCount = hand.length;
  turn.cardsUsed += 1;
  await savePrivateData(roomCode, playerId, { ...priv, hand });

  addLog(state, msg);
  await savePublicState(roomCode, state);
  return state;
}

export async function discardCardFromHand(roomCode, rawState, playerId, cardIndex) {
  const state = cloneState(rawState);
  const priv = await getPrivateData(roomCode, playerId);
  const hand = toArray(priv.hand);
  if (cardIndex < 0 || cardIndex >= hand.length) return;
  const [removed] = hand.splice(cardIndex, 1);
  state.supportDiscard.push(removed);
  state.players[playerId].handCount = hand.length;
  await savePrivateData(roomCode, playerId, { ...priv, hand });
  addLog(state, `🗑️ ${state.players[playerId].zodiac} bỏ bớt lá ${SUPPORT_CARD_DEFS[removed]?.name}.`);
  await savePublicState(roomCode, state);
}

// =====================================================================
// 4. BỘ TUYỆT MẬT — CƠ CHẾ BLUFF ("HÔ CHIÊU – BẮT XẠO")
// =====================================================================
export async function declareSecretBluff(roomCode, rawState, graph, playerId, claimedCardId, targetId = null) {
  const state = cloneState(rawState);
  const p = state.players[playerId];
  if (!p || !p.hasSecret) throw new Error('Bạn không còn lá Tuyệt Mật úp trước mặt!');
  if (state.bluff) throw new Error('Đang có một pha Hô Chiêu Tuyệt Mật đang chờ phán quyết!');

  const def = SECRET_CARD_DEFS[claimedCardId];
  if (!def) throw new Error('Lá Tuyệt Mật tuyên bố không hợp lệ!');

  const inActive1v1 = state.combat?.type === '1V1'
    && (state.combat.attackerId === playerId || state.combat.defenderId === playerId);
  const inMyMove = state.turn?.playerId === playerId && state.turn?.phase === 'STEP3_MOVE';

  const context = inActive1v1 ? 'COMBAT' : (inMyMove ? 'MOVE' : null);
  if (!context || !def.contexts.includes(context)) {
    throw new Error(`Lá [${def.name}] không thể hô trong tình huống này!`);
  }
  if (inActive1v1) {
    if (playerId === state.combat.attackerId && state.combat.atkUsedSecret) throw new Error('Bạn đã dùng Tuyệt Mật trong trận này rồi!');
    if (playerId === state.combat.defenderId && state.combat.defUsedSecret) throw new Error('Bạn đã dùng Tuyệt Mật trong trận này rồi!');
  }

  // Khóa lựa chọn 1/2 lá đầu ván ngay khi lần đầu tung Tuyệt Mật
  const ownerPriv = await getPrivateData(roomCode, playerId);
  if (!ownerPriv.secretCard) throw new Error('Không tìm thấy lá Tuyệt Mật của bạn!');
  if (!ownerPriv.secretLocked) {
    await savePrivateData(roomCode, playerId, { ...ownerPriv, secretLocked: true });
  }

  if (inActive1v1) {
    if (playerId === state.combat.attackerId) state.combat.atkUsedSecret = true;
    else state.combat.defUsedSecret = true;
  }

  addLog(state, `🎭 ${p.zodiac} đẩy lá Tuyệt Mật úp ra bàn và HÔ TO: "${def.emoji} Ta kích hoạt [${def.name}]!"`);

  const humanOpponents = Object.values(state.players).filter(o => o.id !== playerId && !o.isBot);
  if (humanOpponents.length > 0) {
    // KHÔNG lưu lá thật lên public state để chống lộ dữ liệu!
    state.bluff = {
      ownerId: playerId,
      claimedCardId,
      targetId,
      context,
      passedBy: [],
      expiresAt: Date.now() + 9000
    };
    await savePublicState(roomCode, state);
    return state;
  }

  // Trường hợp chơi 1 người với toàn Bot: Bot đối thủ trực tiếp cân nhắc Bắt Xạo hay Tin!
  const bots = Object.values(state.players).filter(o => o.id !== playerId && o.isBot);
  const primaryBot = inActive1v1
    ? state.players[playerId === state.combat.attackerId ? state.combat.defenderId : state.combat.attackerId]
    : bots[0];

  const challengeChance = primaryBot ? (primaryBot.hp >= 3 ? 0.42 : (primaryBot.hp === 2 ? 0.30 : 0.15)) : 0;
  if (primaryBot && Math.random() < challengeChance) {
    addLog(state, `🚨 ${primaryBot.zodiac} (Bot) đập bàn hô lớn: "XẠO! Lật bài lên xem!"`);
    await resolveBluffInternal(roomCode, state, graph, playerId, claimedCardId, targetId, context, true, primaryBot.id);
  } else {
    if (primaryBot) addLog(state, `👌 ${primaryBot.zodiac} (Bot) dè chừng không dám bắt xạo — cho qua!`);
    await resolveBluffInternal(roomCode, state, graph, playerId, claimedCardId, targetId, context, false, null);
  }
  await savePublicState(roomCode, state);
  return state;
}

export async function challengeBluff(roomCode, rawState, graph, challengerId) {
  const state = cloneState(rawState);
  if (!state.bluff) return;
  const b = state.bluff;
  if (challengerId === b.ownerId || !state.players[challengerId]) return;

  state.bluff = null;
  addLog(state, `🚨 ${state.players[challengerId].zodiac} hô to: "XẠO! Lật ngửa lá Tuyệt Mật ra!"`);
  await resolveBluffInternal(roomCode, state, graph, b.ownerId, b.claimedCardId, b.targetId, b.context, true, challengerId);
  await savePublicState(roomCode, state);
}

export async function passBluff(roomCode, rawState, graph, requesterId = null, forceExpire = false) {
  const state = cloneState(rawState);
  if (!state.bluff) return;
  const b = state.bluff;

  if (!forceExpire && requesterId === b.ownerId && Date.now() < (b.expiresAt || 0)) {
    throw new Error('Hãy chờ đối thủ quyết định Tin hay Bắt Xạo!');
  }

  if (requesterId && requesterId !== b.ownerId && !b.passedBy.includes(requesterId)) {
    b.passedBy.push(requesterId);
  }

  const in1v1 = b.context === 'COMBAT' && state.combat?.type === '1V1';
  const directOppId = in1v1
    ? (b.ownerId === state.combat.attackerId ? state.combat.defenderId : state.combat.attackerId)
    : null;
  const directOpp = directOppId ? state.players[directOppId] : null;
  const humanOpponents = Object.values(state.players).filter(o => o.id !== b.ownerId && !o.isBot);

  const allHumansPassed = humanOpponents.every(o => b.passedBy.includes(o.id));
  const directHumanPassed = directOpp && !directOpp.isBot && b.passedBy.includes(directOpp.id);
  const expired = forceExpire || Date.now() >= (b.expiresAt || 0);

  if (allHumansPassed || directHumanPassed || expired) {
    state.bluff = null;
    await resolveBluffInternal(roomCode, state, graph, b.ownerId, b.claimedCardId, b.targetId, b.context, false, null);
  }

  await savePublicState(roomCode, state);
}

async function resolveBluffInternal(roomCode, state, graph, ownerId, claimedCardId, targetId, context, challenged, challengerId) {
  const owner = state.players[ownerId];
  if (!owner) return;
  const ownerPriv = await getPrivateData(roomCode, ownerId);
  const realCardId = ownerPriv.secretCard;
  const claimedDef = SECRET_CARD_DEFS[claimedCardId];
  const realDef = SECRET_CARD_DEFS[realCardId];

  if (!challenged) {
    // Không ai bắt xạo -> bỏ úp lá bài vào hộp, không lộ thật/giả, kích hoạt chiêu vừa hô!
    owner.hasSecret = false;
    await savePrivateData(roomCode, ownerId, { ...ownerPriv, secretCard: null, secretOptions: [], secretLocked: true });
    addLog(state, `🎭 Không ai bắt xạo! ${owner.zodiac} thi triển [${claimedDef.name}] và cất lá bài úp vào hộp!`);
    await applySecretCardEffect(roomCode, state, graph, ownerId, claimedCardId, targetId, context);
    return;
  }

  const challenger = state.players[challengerId];
  const isTruth = (realCardId === claimedCardId);

  if (!isTruth) {
    // BỊ BẮT XẠO TRÚNG!
    owner.hasSecret = false;
    await savePrivateData(roomCode, ownerId, { ...ownerPriv, secretCard: null, secretOptions: [], secretLocked: true });
    addLog(state, `🎯 BẮT XẠO THÀNH CÔNG! ${owner.zodiac} cầm [${realDef?.name || 'Khác'}] nhưng dám hô [${claimedDef.name}]! Chiêu bị hủy & ${owner.zodiac} mất 1❤️!`);
    await applyDamage(roomCode, state, graph, ownerId, `Bị ${challenger?.zodiac || 'đối thủ'} bắt xạo`, false);
    return;
  }

  // NÓI THẬT! Kẻ bắt xạo mất 1❤️, chiêu vẫn nổ, chủ nhân rút bù 1 lá Tuyệt Mật mới úp kín!
  addLog(state, `🔥 NÓI THẬT! ${owner.zodiac} lật ngửa đúng lá [${claimedDef.name}]! ${challenger?.zodiac} bắt xạo sai nên mất 1❤️!`);
  if (challengerId) {
    await applyDamage(roomCode, state, graph, challengerId, `Bắt xạo sai ${owner.zodiac}`, false);
  }
  const newSecret = drawOneSecretFromDeck(state);
  owner.hasSecret = true;
  await savePrivateData(roomCode, ownerId, {
    ...ownerPriv,
    secretCard: newSecret,
    secretOptions: [newSecret],
    secretLocked: true
  });
  addLog(state, `🂠 ${owner.zodiac} rút bù 1 lá Tuyệt Mật mới đặt úp trước mặt!`);
  await applySecretCardEffect(roomCode, state, graph, ownerId, claimedCardId, targetId, context);
}

async function applySecretCardEffect(roomCode, state, graph, ownerId, cardId, targetId, context) {
  const owner = state.players[ownerId];
  if (!owner || state.status === 'finished') return;

  const in1v1 = context === 'COMBAT' && state.combat?.type === '1V1'
    && (state.combat.attackerId === ownerId || state.combat.defenderId === ownerId);
  const isAtk = in1v1 && state.combat.attackerId === ownerId;

  if (cardId === 'AM_CHIEU') {
    if (in1v1) {
      if (isAtk) {
        state.combat.atkBonus += 4;
        state.combat.atkStealOnWin = true;
      } else {
        state.combat.defBonus += 4;
        state.combat.defStealOnWin = true;
      }
      addLog(state, `⚔️ Ám Chiêu: ${owner.zodiac} nhận +4 điểm chiến đấu (thắng sẽ cướp 1 thẻ)!`);
    }
  } else if (cardId === 'PHAN_DON') {
    if (in1v1) {
      if (isAtk) state.combat.atkPhanDon = true;
      else state.combat.defPhanDon = true;
      addLog(state, `🛡️ Phản Đòn: Nếu ${owner.zodiac} thua trận này sẽ không mất ❤️ và hất ngược kẻ thắng lùi 2 ô!`);
    }
  } else if (cardId === 'KIM_THIEN') {
    if (in1v1) {
      state.combat = null;
      applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 2), 'Kim Thiền');
      addLog(state, `🐇 Kim Thiền! ${owner.zodiac} thoát khỏi Giao chiến và nhảy vọt +2 ô!`);
      if (state.status !== 'finished') await finishTurnInternal(roomCode, state, graph);
    } else {
      applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 2), 'Kim Thiền');
      addLog(state, `🐇 Kim Thiền! ${owner.zodiac} phóng vọt +2 ô!`);
    }
  } else if (cardId === 'HOAN_ANH') {
    const candidates = Object.values(state.players)
      .filter(o => o.id !== ownerId && o.hexId && !o.statusFlags?.truce && getHexDistance(graph, owner.hexId, o.hexId) <= 4)
      .sort((a, b) => (graph.nodes[a.hexId]?.distToFinish ?? 999) - (graph.nodes[b.hexId]?.distToFinish ?? 999));
    const chosen = candidates.find(o => o.id === targetId) || candidates[0];

    if (in1v1) {
      state.combat = null;
      if (chosen && applySkillSwap(state, graph, owner, chosen, 'Hoán Ảnh')) {
        addLog(state, `🌀 Hoán Ảnh! ${owner.zodiac} hủy Giao chiến và đổi chỗ với ${chosen.zodiac}!`);
      } else {
        applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 2), 'Hoán Ảnh');
        addLog(state, `🌀 Hoán Ảnh! ${owner.zodiac} hủy Giao chiến và tiến +2 ô!`);
      }
      if (state.status !== 'finished') await finishTurnInternal(roomCode, state, graph);
    } else {
      if (chosen && applySkillSwap(state, graph, owner, chosen, 'Hoán Ảnh')) {
        addLog(state, `🌀 Hoán Ảnh! ${owner.zodiac} đổi chỗ với ${chosen.zodiac}!`);
      } else {
        applySkillRelocation(state, graph, owner, computeAdvanceHex(graph, owner.hexId, 2), 'Hoán Ảnh');
        addLog(state, `🌀 Hoán Ảnh! Không có ai trong 4 ô → ${owner.zodiac} tự tiến +2 ô!`);
      }
    }
  }
}

// =====================================================================
// 5. DI CHUYỂN TRÊN BẢN ĐỒ, ĐỊA HÌNH 4 MÙA & QUYẾT ĐỊNH KHIÊU CHIẾN
// =====================================================================
export function calculateCurrentMp(state, graph) {
  if (!state || !state.turn) return 0;
  const p = state.players?.[state.turn.playerId];
  if (!p) return 0;
  let mp = (state.turn.moveSum || 0) + (state.turn.bonusMp || 0);

  const season = p.hexId ? resolveSeasonOfHex(graph, p.hexId) : null;
  if (season && SEASON_BONUS_ZODIACS[season]?.includes(p.zodiac)) {
    mp += 1;
  }
  if (p.statusFlags?.poisoned) {
    mp -= 2;
  }
  return Math.max(1, mp);
}

async function checkLandingStationAndTrap(roomCode, state, pid, hexId, node) {
  const p = state.players[pid];
  if (!p || !node) return false;

  if (['station_spring', 'station_sm', 'station_big'].includes(node.terrain) && !p.claimedStations.includes(hexId)) {
    p.claimedStations.push(hexId);
    if (node.terrain === 'station_spring') {
      const healed = healHp(state, pid, 1);
      const cards = await drawSupportCards(roomCode, state, pid, 1);
      addLog(state, `🌸 ${p.zodiac} ghé Trạm Xuân: hồi +${healed}❤️ và nhận ${cards.length} Thẻ Hỗ Trợ!`);
    } else {
      const qty = node.terrain === 'station_big' ? 2 : 1;
      const cards = await drawSupportCards(roomCode, state, pid, qty);
      addLog(state, `🎁 ${p.zodiac} qua Trạm Tiếp Tế nhận ${cards.length} Thẻ Hỗ Trợ!`);
    }
  }

  const trapIdx = state.traps.findIndex(t => t.hexId === hexId && t.ownerId !== pid);
  if (trapIdx !== -1 && !state.turn.ignoreTraps && node.terrain !== 'bridge_long') {
    state.traps.splice(trapIdx, 1);
    const dropped = await discardRandomCard(roomCode, state, pid);
    addLog(state, `🪤 ${p.zodiac} dẫm phải Cạm Bẫy Gai! Bị chặn đứng${dropped ? ` và rơi mất lá [${dropped}]` : ''}!`);
    return true;
  }
  return false;
}

async function runPostMoveCombatOrFinish(roomCode, state, graph, pid, finalHex) {
  const p = state.players[pid];
  const node = graph.nodes[finalHex];
  const others = Object.values(state.players).filter(o => o.id !== pid && o.hexId && !o.statusFlags?.truce);

  const zone = getChallengeZone(graph, finalHex, 1);
  const targets = others.filter(o => o.hexId === finalHex || zone.has(o.hexId));
  const bridgeBlockers = (node?.terrain === 'bridge_short')
    ? others.filter(o => o.hexId === finalHex).map(o => o.id)
    : [];

  if (targets.length > 0) {
    state.turn.phase = 'COMBAT_DECIDE';
    state.turn.combatTargets = targets.map(t => t.id);
    state.turn.bridgeBlockers = bridgeBlockers;
    if (bridgeBlockers.length > 0) {
      const bNames = bridgeBlockers.map(id => state.players[id]?.zodiac).join(', ');
      addLog(state, `🌉 ${bNames} đang đứng chắn Cầu Ngắn! ${p.zodiac} phải chọn Đánh cướp cầu hoặc Đưa 1 thẻ qua cầu!`);
    } else {
      const tNames = targets.map(t => t.zodiac).join(', ');
      addLog(state, `⚔️ ${p.zodiac} áp sát ${tNames} — có thể tuyên bố Khiêu Chiến hoặc Đi qua hòa bình!`);
    }
    return;
  }

  await finishTurnInternal(roomCode, state, graph);
}

async function finalizePostMoveEffects(roomCode, state, graph, pid, finalHex, movedSteps) {
  const p = state.players[pid];
  p.hexId = finalHex;
  state.turn.movedHexesCount = movedSteps;
  if (p.statusFlags?.poisoned) {
    delete p.statusFlags.poisoned;
    addLog(state, `☠️ ${p.zodiac} đã gỡ bỏ token Độc sau lượt di chuyển.`);
  }
  await runPostMoveCombatOrFinish(roomCode, state, graph, pid, finalHex);
}

async function walkPathAndFinish(roomCode, state, graph, pid, startHexId, path, initialMovedSteps = 0, initialPrevHex = null) {
  const p = state.players[pid];
  const others = Object.values(state.players).filter(o => o.id !== pid && o.hexId && !o.statusFlags?.truce);

  let finalHex = startHexId;
  let prevBeforeFinal = initialPrevHex || startHexId;
  let movedSteps = initialMovedSteps;
  let bouncedBack = false;

  for (let idx = 0; idx < path.length; idx++) {
    const stepHex = path[idx];
    prevBeforeFinal = finalHex;
    finalHex = stepHex;
    movedSteps += 1;
    const node = graph.nodes[stepHex];

    // 1. Trạm Tiếp Tế & Cạm Bẫy
    const stoppedByTrap = await checkLandingStationAndTrap(roomCode, state, pid, stepHex, node);
    if (stoppedByTrap) break;

    // 2. Cầu Ngắn bị đối thủ đứng chắn trực tiếp -> dừng tại cầu để chọn Đánh cướp cầu hoặc Trả 1 thẻ qua cầu!
    if (node.terrain === 'bridge_short') {
      const blocker = others.find(o => o.hexId === stepHex);
      if (blocker) {
        break;
      }
    }

    // 3. Ô Lửa Mùa Hạ (bỏ 1 thẻ hoặc lùi lại 1 bước để né lửa)
    if (node.terrain === 'lava' && !state.turn.ignoreLava) {
      const priv = await getPrivateData(roomCode, pid);
      const hand = toArray(priv.hand);
      if (hand.length === 0) {
        finalHex = prevBeforeFinal;
        movedSteps = Math.max(0, movedSteps - 1);
        bouncedBack = true;
        addLog(state, `🔥 ${p.zodiac} không có thẻ khi gặp Ô Lửa nên phải lùi lại 1 bước né lửa!`);
        break;
      }
      if (p.isBot) {
        if (hand.length >= 2) {
          const dropped = hand.pop();
          state.supportDiscard.push(dropped);
          p.handCount = hand.length;
          await savePrivateData(roomCode, pid, { ...priv, hand });
          addLog(state, `🔥 ${p.zodiac} bỏ 1 thẻ Hỗ Trợ để băng qua Ô Lửa!`);
        } else {
          finalHex = prevBeforeFinal;
          movedSteps = Math.max(0, movedSteps - 1);
          bouncedBack = true;
          addLog(state, `🔥 ${p.zodiac} chọn lùi 1 bước né Ô Lửa để giữ thẻ!`);
          break;
        }
      } else {
        p.hexId = stepHex;
        state.turn.phase = 'STEP3_LAVA_CHOICE';
        state.turn.pendingLava = {
          lavaHexId: stepHex,
          prevHexId: prevBeforeFinal,
          remainingPath: path.slice(idx + 1),
          movedSteps
        };
        addLog(state, `🔥 ${p.zodiac} gặp Ô Lửa — chọn bỏ 1 Thẻ Hỗ Trợ đi tiếp hoặc lùi 1 bước né lửa!`);
        await savePublicState(roomCode, state);
        return;
      }
    }

    // 4. Đích Thiên Đình
    if (stepHex === graph.finishId) {
      p.hexId = stepHex;
      state.status = 'finished';
      state.winnerId = pid;
      addLog(state, `🏆 CHIẾN THẮNG! ${p.zodiac} (${p.name}) là người đầu tiên đặt chân lên Thiên Đình!`);
      await savePublicState(roomCode, state);
      return;
    }
  }

  // 5. Băng Trơn Mùa Đông (+1 trượt thẳng cùng hướng)
  if (!bouncedBack && graph.nodes[finalHex]?.terrain === 'ice') {
    const slid = computeIceSlide(graph, prevBeforeFinal, finalHex);
    if (slid !== finalHex) {
      finalHex = slid;
      addLog(state, `❄️ Băng Trơn! ${p.zodiac} trượt thẳng thêm +1 ô!`);
      await checkLandingStationAndTrap(roomCode, state, pid, finalHex, graph.nodes[finalHex]);
      if (finalHex === graph.finishId) {
        p.hexId = finalHex;
        state.status = 'finished';
        state.winnerId = pid;
        addLog(state, `🏆 CHIẾN THẮNG! ${p.zodiac} trượt băng về thẳng Thiên Đình!`);
        await savePublicState(roomCode, state);
        return;
      }
    }
  }

  await finalizePostMoveEffects(roomCode, state, graph, pid, finalHex, movedSteps);
  await savePublicState(roomCode, state);
}

export async function executeMove(roomCode, rawState, graph, targetHexId) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'STEP3_MOVE') return;

  const pid = state.turn.playerId;
  const p = state.players[pid];
  const startHexId = p?.hexId;
  if (!p || !graph.nodes[startHexId]) {
    throw new Error('Không xác định được vị trí quân cờ hiện tại.');
  }
  if (!p.isBot && (p.handCount || 0) > 4) {
    throw new Error('Bạn đang cầm quá 4 thẻ! Hãy bỏ bớt về tối đa 4 lá trước khi di chuyển.');
  }
  if (!graph.nodes[targetHexId]) {
    throw new Error('Ô đích không hợp lệ. Hãy chọn một ô viền xanh!');
  }

  if (targetHexId === startHexId) {
    await finalizePostMoveEffects(roomCode, state, graph, pid, startHexId, 0);
    await savePublicState(roomCode, state);
    return;
  }

  const mp = calculateCurrentMp(state, graph);
  const { reachable, pathByHex } = getReachableHexes(graph, startHexId, mp, {
    extraCost: 0,
    flatCostOne: state.turn.flatCostOne
  });
  if (!reachable.has(targetHexId)) {
    throw new Error(`Ô này ngoài tầm đi hiện tại (${mp} bước). Hãy chọn một ô viền xanh.`);
  }

  const path = pathByHex[targetHexId] || [];
  await walkPathAndFinish(roomCode, state, graph, pid, startHexId, path, 0, startHexId);
}

export async function resolveLavaChoice(roomCode, rawState, graph, playerId, action, cardIndex = null) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'STEP3_LAVA_CHOICE' || !state.turn.pendingLava) return;
  if (state.turn.playerId !== playerId) throw new Error('Không phải lượt của bạn!');

  const p = state.players[playerId];
  const { lavaHexId, prevHexId, remainingPath, movedSteps } = state.turn.pendingLava;
  state.turn.pendingLava = null;
  state.turn.phase = 'STEP3_MOVE';

  if (action === 'DROP_CARD') {
    const priv = await getPrivateData(roomCode, playerId);
    const hand = toArray(priv.hand);
    if (cardIndex === null || cardIndex < 0 || cardIndex >= hand.length) {
      throw new Error('Hãy chọn 1 Thẻ Hỗ Trợ hợp lệ để bỏ!');
    }
    const [dropped] = hand.splice(cardIndex, 1);
    state.supportDiscard.push(dropped);
    p.handCount = hand.length;
    await savePrivateData(roomCode, playerId, { ...priv, hand });
    addLog(state, `🔥 ${p.zodiac} bỏ lá [${SUPPORT_CARD_DEFS[dropped]?.name || dropped}] để vượt Ô Lửa!`);
    await walkPathAndFinish(roomCode, state, graph, playerId, lavaHexId, toArray(remainingPath), movedSteps, prevHexId);
  } else {
    addLog(state, `🔥 ${p.zodiac} chọn lùi lại 1 bước né Ô Lửa để giữ thẻ!`);
    await finalizePostMoveEffects(roomCode, state, graph, playerId, prevHexId, Math.max(0, movedSteps - 1));
    await savePublicState(roomCode, state);
  }
}

// =====================================================================
// 6. GIAO CHIẾN TỰ NGUYỆN, PHÍ QUA CẦU & TÁCH NHAU + MIỄN CHIẾN
// =====================================================================
async function startCombat1v1(roomCode, state, graph, attackerId, defenderId) {
  const atk = state.players[attackerId];
  const def = state.players[defenderId];
  if (!atk || !def) return;

  // Chủ động khiêu chiến sẽ tự gỡ bỏ lá chắn Miễn Chiến đang có của bản thân
  clearTruce(atk);

  const season = resolveSeasonOfHex(graph, atk.hexId);
  const atkBonus = (state.turn?.playerId === attackerId ? (state.turn.combatBonusTurn || 0) : 0);

  state.turn.phase = 'COMBAT_1V1';
  state.combat = {
    type: '1V1',
    attackerId,
    defenderId,
    season,
    atkBonus,
    defBonus: 0,
    atkReady: false,
    defReady: false,
    atkUsedSecret: false,
    defUsedSecret: false,
    atkStealOnWin: false,
    defStealOnWin: false,
    atkPhanDon: false,
    defPhanDon: false
  };
  addLog(state, `⚔️ GIAO CHIẾN 1v1 (${SEASONS[season]?.name || season}): ${atk.zodiac} khiêu chiến ${def.zodiac}!`);
}

export async function startVoluntaryCombat(roomCode, rawState, graph, targetId) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'COMBAT_DECIDE') return;
  if (!state.turn.combatTargets.includes(targetId)) return;
  await startCombat1v1(roomCode, state, graph, state.turn.playerId, targetId);
  await savePublicState(roomCode, state);
}

export async function skipVoluntaryCombat(roomCode, rawState, graph) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'COMBAT_DECIDE') return;
  if (state.turn.bridgeBlockers?.length > 0) {
    throw new Error('Đối thủ đang đứng chắn ngay trên Cầu Ngắn — hãy chọn Đánh cướp cầu hoặc Đưa 1 thẻ qua cầu!');
  }
  const p = state.players[state.turn.playerId];
  addLog(state, `🕊️ ${p.zodiac} chọn đi qua hòa bình, không gây chiến.`);
  await finishTurnInternal(roomCode, state, graph);
  await savePublicState(roomCode, state);
}

export async function payBridgeToll(roomCode, rawState, graph, blockerId, cardIndex = 0) {
  const state = cloneState(rawState);
  if (!state.turn || state.turn.phase !== 'COMBAT_DECIDE') return;
  const pid = state.turn.playerId;
  const p = state.players[pid];
  const blocker = state.players[blockerId];
  if (!p || !blocker) return;

  const givenCard = await transferSpecificCard(roomCode, state, pid, blockerId, cardIndex);
  if (!givenCard) {
    throw new Error('Bạn không có Thẻ Hỗ Trợ nào trên tay để trả phí qua cầu — buộc phải Đánh cướp cầu!');
  }

  applySkillRelocation(state, graph, p, computeAdvanceHex(graph, p.hexId, 1), 'Qua Cầu Hòa Bình');
  addLog(state, `🎫 ${p.zodiac} đưa lá [${givenCard}] cho ${blocker.zodiac} để bước qua bên kia Cầu Ngắn êm đẹp!`);
  if (state.status !== 'finished') {
    await finishTurnInternal(roomCode, state, graph);
  }
  await savePublicState(roomCode, state);
}

export async function useCombatWeaponCard(roomCode, rawState, playerId, cardIndex) {
  const state = cloneState(rawState);
  if (!state.combat || state.combat.type !== '1V1') return;
  const isAtk = state.combat.attackerId === playerId;
  const isDef = state.combat.defenderId === playerId;
  if (!isAtk && !isDef) return;

  const priv = await getPrivateData(roomCode, playerId);
  const hand = toArray(priv.hand);
  if (hand[cardIndex] !== 'VU_KHI') return;
  hand.splice(cardIndex, 1);
  state.supportDiscard.push('VU_KHI');
  state.players[playerId].handCount = hand.length;
  await savePrivateData(roomCode, playerId, { ...priv, hand });

  if (isAtk) state.combat.atkBonus += 3;
  else state.combat.defBonus += 3;
  addLog(state, `🗡️ ${state.players[playerId].zodiac} rút Vũ Khí Bí Mật (+3 điểm chiến đấu)!`);
  await savePublicState(roomCode, state);
  return state;
}

export async function combatYield(roomCode, rawState, graph, playerId) {
  const state = cloneState(rawState);
  if (!state.combat || state.combat.type !== '1V1') return;
  if (state.bluff) throw new Error('Hãy chờ giải quyết xong pha Hô Chiêu Tuyệt Mật!');

  const c = state.combat;
  if (playerId !== c.attackerId && playerId !== c.defenderId) return;
  const winnerId = playerId === c.attackerId ? c.defenderId : c.attackerId;
  const loser = state.players[playerId];
  const winner = state.players[winnerId];
  const pushSteps = c.season === 'HA' ? 3 : 2;

  addLog(state, `🏳️ ${loser.zodiac} chủ động Nhường đường trước ${winner.zodiac}!`);
  const dmgRes = await applyDamage(roomCode, state, graph, playerId, `Nhường trận trước ${winner.zodiac}`, true);
  if (!dmgRes.ko) {
    loser.hexId = computePushBackHex(graph, loser.hexId, pushSteps, false);
    grantTruce(loser);
    addLog(state, `🛡️ ${loser.zodiac} lùi ${pushSteps} ô và nhận Token Miễn Chiến tới hết lượt kế tiếp!`);
  }

  state.combat = null;
  await finishTurnInternal(roomCode, state, graph);
  await savePublicState(roomCode, state);
}

async function resolveCombat1v1Internal(roomCode, state, graph) {
  const c = state.combat;
  const { attackerId, defenderId, atkBonus, defBonus, season } = c;
  let rA, rD, tA, tD;
  do {
    rA = rollDie() + rollDie();
    rD = rollDie() + rollDie();
    tA = rA + atkBonus;
    tD = rD + defBonus;
  } while (tA === tD);

  const atkWon = tA > tD;
  const winnerId = atkWon ? attackerId : defenderId;
  const loserId = atkWon ? defenderId : attackerId;
  const atk = state.players[attackerId];
  const def = state.players[defenderId];
  const winner = state.players[winnerId];
  const loser = state.players[loserId];

  addLog(state, `🎲 Tung 2d6: ${atk.zodiac} (${rA}+${atkBonus}=${tA}) vs ${def.zodiac} (${rD}+${defBonus}=${tD}) → ${winner.zodiac} thắng!`);

  const loserHasPhanDon = atkWon ? c.defPhanDon : c.atkPhanDon;
  const winnerHasSteal = atkWon ? c.atkStealOnWin : c.defStealOnWin;

  if (loserHasPhanDon) {
    winner.hexId = computePushBackHex(graph, winner.hexId, 2, false);
    grantTruce(loser);
    addLog(state, `🛡️ Phản Đòn phát nổ! ${loser.zodiac} không mất ❤️, nhận Miễn Chiến 🛡️ và hất ngược ${winner.zodiac} lùi 2 ô!`);
  } else {
    if (winnerHasSteal) {
      const stolen = await stealRandomCard(roomCode, state, winnerId, loserId);
      if (stolen) addLog(state, `⚔️ Ám Chiêu: ${winner.zodiac} cướp lá [${stolen}] từ ${loser.zodiac}!`);
    }

    const pushSteps = season === 'HA' ? 3 : 2;
    const dmgRes = await applyDamage(roomCode, state, graph, loserId, `Thua giao chiến trước ${winner.zodiac}`, true);
    if (!dmgRes.ko) {
      loser.hexId = computePushBackHex(graph, loser.hexId, pushSteps, false);
      grantTruce(loser);
      addLog(state, `🛡️ ${loser.zodiac} lùi ${pushSteps} ô tách khỏi điểm nóng và nhận Token Miễn Chiến!`);
    }
  }

  state.combat = null;
  await finishTurnInternal(roomCode, state, graph);
}

export async function combatSetReady(roomCode, rawState, graph, playerId) {
  const state = cloneState(rawState);
  if (!state.combat || state.combat.type !== '1V1') return;
  if (state.bluff) throw new Error('Hãy giải quyết xong pha Hô Chiêu Tuyệt Mật trước khi tung 2d6!');

  const c = state.combat;
  if (playerId === c.attackerId) c.atkReady = true;
  else if (playerId === c.defenderId) c.defReady = true;
  else return;

  if (c.atkReady && c.defReady) {
    await resolveCombat1v1Internal(roomCode, state, graph);
  } else {
    addLog(state, `✅ ${state.players[playerId].zodiac} đã sẵn sàng tung 2d6!`);
  }
  await savePublicState(roomCode, state);
}

export async function resolveCombatRoll(roomCode, rawState, graph) {
  const state = cloneState(rawState);
  if (!state.combat) return;
  await resolveCombat1v1Internal(roomCode, state, graph);
  await savePublicState(roomCode, state);
}

async function finishTurnInternal(roomCode, state, graph) {
  if (state.status === 'finished') return;

  // Nếu người vừa kết thúc lượt có Token Miễn Chiến từ vòng trước -> hết hạn Miễn Chiến!
  const finishedPid = state.turn?.playerId;
  const finishedPlayer = finishedPid ? state.players[finishedPid] : null;
  if (finishedPlayer?.statusFlags?.truceExpiring) {
    clearTruce(finishedPlayer);
  }

  const n = state.turnOrder.length;
  state.turnsInRound += 1;
  if (state.turnsInRound >= n) {
    state.turnsInRound = 0;
    state.round += 1;
    state.roundEventTriggered = false;
  }

  state.currentTurnIdx = (state.currentTurnIdx + state.direction + n) % n;
  initNewTurn(state);
}

// =====================================================================
// 7. AUTO-BOT THÔNG MINH CHO LUẬT v4.0 (GỌN, BIẾT BLUFF & KHÔNG KẸT CẦU)
// =====================================================================
export async function runBotStep(roomCode, rawState, graph) {
  let state = cloneState(rawState);

  if (state.bluff) return;

  if (state.status === 'draft') {
    const pid = state.draftOrder[state.draftIdx];
    if (!state.players[pid]?.isBot) return;
    const occupied = new Set(Object.values(state.players).map(p => p.hexId));
    const free = START_HEXES.filter(h => !occupied.has(h));
    const pick = free.length > 0 ? free[Math.floor(Math.random() * free.length)] : START_HEXES[2];
    await pickStartHex(roomCode, state, pid, pick);
    return;
  }

  if (state.status !== 'playing' || !state.turn) return;

  // Bot xử lý trong Giao chiến 1v1
  if (state.turn.phase === 'COMBAT_1V1' && state.combat?.type === '1V1') {
    const c = state.combat;
    if (c.atkReady && c.defReady) {
      await resolveCombatRoll(roomCode, state, graph);
      return;
    }
    const botId = (state.players[c.attackerId]?.isBot && !c.atkReady) ? c.attackerId
      : ((state.players[c.defenderId]?.isBot && !c.defReady) ? c.defenderId : null);
    if (botId) {
      const bot = state.players[botId];
      const isAtk = botId === c.attackerId;
      const usedSec = isAtk ? c.atkUsedSecret : c.defUsedSecret;

      // Bot có cơ hội tung Tuyệt Mật (có cả nói thật lẫn nói dối!) để đấu trí với người chơi
      if (bot.hasSecret && !usedSec && Math.random() < 0.45) {
        const priv = await getPrivateData(roomCode, botId);
        const real = priv.secretCard;
        const tellTruth = real && SECRET_CARD_DEFS[real]?.contexts.includes('COMBAT') && Math.random() < 0.68;
        const pool = ['AM_CHIEU', 'PHAN_DON', 'KIM_THIEN'];
        const claim = tellTruth ? real : pool[Math.floor(Math.random() * pool.length)];
        await declareSecretBluff(roomCode, state, graph, botId, claim);
        return;
      }

      const priv = await getPrivateData(roomCode, botId);
      const wIdx = toArray(priv.hand).indexOf('VU_KHI');
      if (wIdx !== -1) {
        state = await useCombatWeaponCard(roomCode, state, botId, wIdx) || state;
      }
      await combatSetReady(roomCode, state, graph, botId);
    }
    return;
  }

  const pid = state.turn.playerId;
  const p = state.players[pid];
  if (!p?.isBot) return;

  if (state.turn.phase === 'STEP1_ROLL') {
    await rollThreeDice(roomCode, state);
  } else if (state.turn.phase === 'STEP1_SPLIT') {
    // Bot ưu tiên viên bước đi tốt nhưng tránh quay vào giờ đối thủ dẫn đầu nếu có thể
    const dice = state.turn.dice;
    const { leaders } = getRankings(state, graph);
    let bestMoveIdx = 0;
    let bestScore = -999;

    for (let mIdx = 0; mIdx < 3; mIdx++) {
      const cIdx = [0, 1, 2].filter(i => i !== mIdx);
      const cSum = dice[cIdx[0]] + dice[cIdx[1]];
      const targetHr = ((state.clockHour - 1 + cSum) % 12) + 1;
      const hrZod = ZODIACS[targetHr - 1];
      const hrOwner = Object.values(state.players).find(pl => pl.zodiac === hrZod);
      let score = dice[mIdx] * 2;
      if (hrOwner?.id === pid) score += 5;
      else if (hrOwner && leaders.includes(hrOwner.id)) score -= 3;
      if (score > bestScore) {
        bestScore = score;
        bestMoveIdx = mIdx;
      }
    }
    const clockIndices = [0, 1, 2].filter(i => i !== bestMoveIdx);
    await confirmDiceSplit(roomCode, state, graph, clockIndices);
  } else if (state.turn.phase === 'STEP2_CLOCK') {
    await bendClockAndResolve(roomCode, state, graph, 0);
  } else if (state.turn.phase === 'STEP3_MOVE') {
    if (state.turn.cardsUsed < 1) {
      const priv = await getPrivateData(roomCode, pid);
      const hand = toArray(priv.hand);
      const season = resolveSeasonOfHex(graph, p.hexId);
      let cardIdx = -1;
      if (season === 'THU' || season === 'DONG' || season === 'HA') cardIdx = hand.indexOf('GIO_MUA');
      if (cardIdx === -1) cardIdx = hand.indexOf('THAN_HANH');
      if (cardIdx !== -1) {
        state = await playSupportCard(roomCode, state, graph, pid, cardIdx) || state;
      }
    }

    const mp = calculateCurrentMp(state, graph);
    const { reachable } = getReachableHexes(graph, p.hexId, mp, {
      extraCost: 0,
      flatCostOne: state.turn.flatCostOne
    });
    let bestHex = p.hexId;
    let bestDist = graph.nodes[p.hexId]?.distToFinish ?? 999;
    for (const h of reachable) {
      const d = graph.nodes[h]?.distToFinish ?? 999;
      if (d < bestDist) {
        bestDist = d;
        bestHex = h;
      }
    }
    await executeMove(roomCode, state, graph, bestHex);
  } else if (state.turn.phase === 'STEP3_LAVA_CHOICE') {
    await resolveLavaChoice(roomCode, state, graph, pid, 'PUSH_BACK');
  } else if (state.turn.phase === 'COMBAT_DECIDE') {
    const blockers = toArray(state.turn.bridgeBlockers);
    if (blockers.length > 0) {
      if (p.hp <= 1 && (p.handCount || 0) > 0) {
        await payBridgeToll(roomCode, state, graph, blockers[0], 0);
      } else {
        await startVoluntaryCombat(roomCode, state, graph, blockers[0]);
      }
      return;
    }

    // Bot chỉ chủ động khiêu chiến nếu đối thủ đang đứng gần Đích hơn mình hoặc Bot đang sung sức (≥ 2❤️)
    const myDist = graph.nodes[p.hexId]?.distToFinish ?? 999;
    const targets = toArray(state.turn.combatTargets).map(id => state.players[id]).filter(Boolean);
    const aheadTarget = targets.find(t => (graph.nodes[t.hexId]?.distToFinish ?? 999) <= myDist);

    if (p.hp >= 2 && aheadTarget && Math.random() < 0.65) {
      await startVoluntaryCombat(roomCode, state, graph, aheadTarget.id);
    } else {
      await skipVoluntaryCombat(roomCode, state, graph);
    }
  }
}

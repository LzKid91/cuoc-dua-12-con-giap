import { db } from './firebaseConfig.js';
import {
  ref, set, get, update, onValue
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { ZODIACS } from './mapData.js';

const PAWN_COLORS = [
  '#D32F2F', '#1976D2', '#388E3C', '#7B1FA2',
  '#F57C00', '#0097A7', '#C2185B', '#5D4037',
  '#303F9F', '#AFB42B', '#E64A19', '#455A64'
];

export function toArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : Object.values(val);
}

export function getLocalPlayerId() {
  let id = localStorage.getItem('zodiac_player_id');
  if (!id) {
    id = 'P_' + Math.random().toString(36).substring(2, 9);
    localStorage.setItem('zodiac_player_id', id);
  }
  return id;
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function makePlayerObj(id, name, zodiac, color, isBot = false) {
  return {
    id,
    name,
    zodiac,
    color,
    isBot,
    hexId: null,
    hp: 3,
    handCount: 0,
    hasSecret: true,
    claimedStations: [],
    statusFlags: {}
  };
}

export function createFreshTurnObj(playerId) {
  return {
    playerId,
    phase: 'STEP1_ROLL',
    dice: [],
    clockIndices: [],
    moveIndex: 0,
    clockSum: 0,
    moveSum: 0,
    bonusMp: 0,
    combatBonusTurn: 0,
    flatCostOne: false,
    ignoreLava: false,
    ignoreTraps: false,
    cardsUsed: 0,
    pendingLava: null,
    movedHexesCount: 0,
    combatTargets: [],
    bridgeBlockers: []
  };
}

export async function createRoom(playerName) {
  const roomCode = generateRoomCode();
  const playerId = getLocalPlayerId();
  const zodiac = ZODIACS[Math.floor(Math.random() * ZODIACS.length)];

  const initialPublic = {
    hostId: playerId,
    status: 'lobby', // lobby | draft | playing | finished
    mapVersion: '4.0',
    clockHour: 12,
    round: 1,
    direction: 1, // 1: thuận ↻, -1: ngược ↺
    roundEventTriggered: false,
    turnsInRound: 0,
    turnOrder: [],
    currentTurnIdx: 0,
    draftOrder: [],
    draftIdx: 0,
    supportDeck: [],
    supportDiscard: [],
    secretDeck: [],
    eventDeck: [],
    traps: [],
    lastEvent: null,
    winnerId: null,
    turn: null,
    combat: null,
    bluff: null,
    logs: ['Phòng v4.0 đã tạo! Xem Thiên Phú Con Giáp rồi bấm Bắt đầu ván đấu!'],
    players: {
      [playerId]: makePlayerObj(playerId, playerName || 'Chủ phòng', zodiac, PAWN_COLORS[0], false)
    }
  };

  await set(ref(db, `rooms/${roomCode}/public`), initialPublic);
  await set(ref(db, `rooms/${roomCode}/private/${playerId}`), {
    secretCard: null,
    secretOptions: [],
    secretLocked: false,
    hand: []
  });

  return { roomCode, playerId };
}

export async function joinRoom(roomCode, playerName) {
  const code = roomCode.trim().toUpperCase();
  if (code.length !== 4) throw new Error('Mã phòng phải gồm đúng 4 ký tự!');

  const snap = await get(ref(db, `rooms/${code}/public`));
  if (!snap.exists()) throw new Error('Không tìm thấy mã phòng này!');

  const pub = snap.val();
  const playerId = getLocalPlayerId();
  const players = pub.players || {};

  if (!players[playerId]) {
    if (pub.status !== 'lobby') throw new Error('Ván đấu đã bắt đầu, không thể vào thêm!');
    const usedZodiacs = new Set(Object.values(players).map(p => p.zodiac));
    const available = ZODIACS.filter(z => !usedZodiacs.has(z));
    if (available.length === 0) throw new Error('Phòng đã đủ 12 Con Giáp!');

    const chosenZodiac = available[Math.floor(Math.random() * available.length)];
    const count = Object.keys(players).length;
    const pObj = makePlayerObj(playerId, playerName || `Người chơi ${count + 1}`, chosenZodiac, PAWN_COLORS[count % PAWN_COLORS.length], false);

    await set(ref(db, `rooms/${code}/public/players/${playerId}`), pObj);
    await set(ref(db, `rooms/${code}/private/${playerId}`), {
      secretCard: null,
      secretOptions: [],
      secretLocked: false,
      hand: []
    });
  }

  return { roomCode: code, playerId };
}

export async function addBotToRoom(roomCode) {
  const snap = await get(ref(db, `rooms/${roomCode}/public`));
  if (!snap.exists()) return;
  const pub = snap.val();
  if (pub.status !== 'lobby') return;

  const players = pub.players || {};
  const usedZodiacs = new Set(Object.values(players).map(p => p.zodiac));
  const available = ZODIACS.filter(z => !usedZodiacs.has(z));
  if (available.length === 0) throw new Error('Đã đủ 12 Con Giáp!');

  const chosenZodiac = available[Math.floor(Math.random() * available.length)];
  const count = Object.keys(players).length;
  const botId = 'BOT_' + Math.random().toString(36).substring(2, 7);
  const botObj = makePlayerObj(botId, `Bot ${chosenZodiac}`, chosenZodiac, PAWN_COLORS[count % PAWN_COLORS.length], true);

  await set(ref(db, `rooms/${roomCode}/public/players/${botId}`), botObj);
  await set(ref(db, `rooms/${roomCode}/private/${botId}`), {
    secretCard: null,
    secretOptions: [],
    secretLocked: true,
    hand: []
  });
}

export function normalizePublicState(state) {
  if (!state) return null;
  state.turnOrder = toArray(state.turnOrder);
  state.draftOrder = toArray(state.draftOrder);
  state.supportDeck = toArray(state.supportDeck);
  state.supportDiscard = toArray(state.supportDiscard);
  state.secretDeck = toArray(state.secretDeck);
  state.eventDeck = toArray(state.eventDeck);
  state.traps = toArray(state.traps);
  state.logs = toArray(state.logs);
  if (state.turn) {
    state.turn.dice = toArray(state.turn.dice);
    state.turn.clockIndices = toArray(state.turn.clockIndices);
    state.turn.combatTargets = toArray(state.turn.combatTargets);
    state.turn.bridgeBlockers = toArray(state.turn.bridgeBlockers);
    state.turn.bonusMp = state.turn.bonusMp || 0;
    state.turn.moveSum = state.turn.moveSum || 0;
    state.turn.combatBonusTurn = state.turn.combatBonusTurn || 0;
    if (state.turn.pendingLava) {
      state.turn.pendingLava.remainingPath = toArray(state.turn.pendingLava.remainingPath);
    }
  }
  if (state.bluff) {
    state.bluff.passedBy = toArray(state.bluff.passedBy);
  }
  if (state.players) {
    for (const pid of Object.keys(state.players)) {
      const p = state.players[pid];
      if (p) {
        p.claimedStations = toArray(p.claimedStations);
        p.statusFlags = p.statusFlags || {};
      }
    }
  }
  return state;
}

export function subscribePublic(roomCode, onChange) {
  return onValue(ref(db, `rooms/${roomCode}/public`), (snap) => {
    if (snap.exists()) {
      onChange(normalizePublicState(snap.val()));
    }
  });
}

export function subscribePrivate(roomCode, playerId, onChange) {
  return onValue(ref(db, `rooms/${roomCode}/private/${playerId}`), (snap) => {
    if (snap.exists()) onChange(snap.val());
  });
}

export async function getPrivateData(roomCode, playerId) {
  const snap = await get(ref(db, `rooms/${roomCode}/private/${playerId}`));
  return snap.exists()
    ? snap.val()
    : { secretCard: null, secretOptions: [], secretLocked: false, hand: [] };
}

export async function savePublicState(roomCode, newState) {
  await set(ref(db, `rooms/${roomCode}/public`), newState);
}

export function subscribeConnection(onChange) {
  return onValue(ref(db, '.info/connected'), (snap) => {
    onChange(snap.val() === true);
  });
}

export async function savePublicStatePatch(roomCode, patch) {
  await update(ref(db, `rooms/${roomCode}/public`), patch);
}

export async function savePrivateData(roomCode, playerId, data) {
  await set(ref(db, `rooms/${roomCode}/private/${playerId}`), data);
}

export async function selectSecretCardOption(roomCode, playerId, cardId) {
  const priv = await getPrivateData(roomCode, playerId);
  const opts = toArray(priv.secretOptions);
  if (priv.secretLocked || !opts.includes(cardId)) return;
  await update(ref(db, `rooms/${roomCode}/private/${playerId}`), {
    secretCard: cardId,
    secretLocked: true
  });
}

export async function leaveRoom(roomCode, playerId) {
  if (!roomCode || !playerId) return;
  try {
    const snap = await get(ref(db, `rooms/${roomCode}/public`));
    if (!snap.exists()) return;
    const pub = normalizePublicState(snap.val());
    const players = pub.players || {};
    const leaver = players[playerId];
    delete players[playerId];

    const remainingIds = Object.keys(players);
    if (remainingIds.length === 0) {
      await set(ref(db, `rooms/${roomCode}`), null);
      return;
    }

    const updates = {
      [`rooms/${roomCode}/public/players/${playerId}`]: null,
      [`rooms/${roomCode}/private/${playerId}`]: null
    };

    if (pub.hostId === playerId) {
      const humanHost = remainingIds.find(id => !players[id]?.isBot);
      updates[`rooms/${roomCode}/public/hostId`] = humanHost || remainingIds[0];
    }

    if (leaver) {
      const logs = [...toArray(pub.logs)];
      logs.unshift(`🚪 ${leaver.zodiac} (${leaver.name}) đã rời phòng.`);
      if (logs.length > 35) logs.length = 35;
      updates[`rooms/${roomCode}/public/logs`] = logs;
    }

    if (pub.status === 'draft' || pub.status === 'playing') {
      const oldTurnOrder = toArray(pub.turnOrder);
      const removedTurnIdx = oldTurnOrder.indexOf(playerId);
      const newTurnOrder = oldTurnOrder.filter(id => id !== playerId);
      updates[`rooms/${roomCode}/public/turnOrder`] = newTurnOrder;

      let newTurnIdx = pub.currentTurnIdx || 0;
      if (removedTurnIdx !== -1 && removedTurnIdx < newTurnIdx) {
        newTurnIdx -= 1;
      }
      newTurnIdx = newTurnOrder.length > 0
        ? ((newTurnIdx % newTurnOrder.length) + newTurnOrder.length) % newTurnOrder.length
        : 0;
      updates[`rooms/${roomCode}/public/currentTurnIdx`] = newTurnIdx;

      if (pub.bluff?.ownerId === playerId) {
        updates[`rooms/${roomCode}/public/bluff`] = null;
      }

      if (pub.status === 'draft') {
        const oldDraftOrder = toArray(pub.draftOrder);
        const removedDraftIdx = oldDraftOrder.indexOf(playerId);
        const newDraftOrder = oldDraftOrder.filter(id => id !== playerId);
        let newDraftIdx = pub.draftIdx || 0;
        if (removedDraftIdx !== -1 && removedDraftIdx < newDraftIdx) {
          newDraftIdx -= 1;
        }
        updates[`rooms/${roomCode}/public/draftOrder`] = newDraftOrder;
        updates[`rooms/${roomCode}/public/draftIdx`] = newDraftIdx;

        if (newDraftIdx >= newDraftOrder.length && newTurnOrder.length > 0) {
          updates[`rooms/${roomCode}/public/status`] = 'playing';
          updates[`rooms/${roomCode}/public/currentTurnIdx`] = 0;
          updates[`rooms/${roomCode}/public/turn`] = createFreshTurnObj(newTurnOrder[0]);
        }
      } else if (pub.status === 'playing' && newTurnOrder.length > 0) {
        const combat = pub.combat;
        const combatInvolvesLeaver = combat && (
          combat.attackerId === playerId || combat.defenderId === playerId
        );
        if (combatInvolvesLeaver || pub.turn?.playerId === playerId) {
          updates[`rooms/${roomCode}/public/combat`] = null;
          updates[`rooms/${roomCode}/public/turn`] = createFreshTurnObj(newTurnOrder[newTurnIdx]);
        }
      }
    }

    await update(ref(db), updates);
  } catch (err) {
    console.warn('[leaveRoom] Error removing player from room:', err);
  }
}

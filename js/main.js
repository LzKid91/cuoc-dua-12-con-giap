import {
  buildBoardGraph, getReachableHexes, getChallengeZone, getHexDistance,
  getClockSeason, TERRAIN_META, ZODIACS, SEASONS, START_HEXES
} from './mapData.js';
import { SUPPORT_CARD_DEFS, SECRET_CARD_DEFS, ZODIAC_DATA } from './cardsData.js';
import { BoardRenderer } from './boardRenderer.js';
import {
  createRoom, joinRoom, addBotToRoom, leaveRoom, subscribePublic,
  subscribePrivate, subscribeConnection, selectSecretCardOption, toArray
} from './roomSync.js';
import {
  startGame, pickStartHex, rollThreeDice, rerollSelectedDice,
  confirmDiceSplit, bendClockAndResolve,
  playSupportCard, discardCardFromHand,
  declareSecretBluff, challengeBluff, passBluff,
  calculateCurrentMp, executeMove, resolveLavaChoice,
  startVoluntaryCombat, skipVoluntaryCombat, payBridgeToll,
  useCombatWeaponCard, combatSetReady, combatYield,
  runBotStep
} from './gameEngine.js';
import {
  isSfxMuted, toggleSfxMuted, playDiceRoll, playClockTick,
  playMoveStep, playCardPlay, playSkillTrigger, playCombatStart,
  playCallOut, playVictory
} from './soundFx.js';
import { ZODIAC_IMG, BOARD_IMG, CARD_IMG, CARD_FALLBACK_EMOJI } from './assetsData.js';
import { initStarfield } from './starfield.js';

const graph = buildBoardGraph();
let currentRoom = null;
let myPlayerId = null;
let pubState = null;
let privState = { secretCard: null, secretOptions: [], secretLocked: false, hand: [] };
let selectedMoveDie = 0;
let rerollPickIndices = [];
let rerollMode = null; // null | { cardIndex }

let unsubPublic = null;
let unsubPrivate = null;
let unsubConnection = null;
let toastTimer = null;
let starfieldController = null;
let bluffCountdownTimer = null;
let bluffAutoResolving = false;
let autoBotEnabled = true;
let botTimer = null;
let botBusy = false;
let eventFlashTimer = null;
let prevStateSnap = null;

const $ = (id) => document.getElementById(id);

const ZODIAC_EMOJIS = {
  'Tý': '🐭', 'Sửu': '🐂', 'Dần': '🐯', 'Mão': '🐱',
  'Thìn': '🐲', 'Tỵ': '🐍', 'Ngọ': '🐴', 'Mùi': '🐐',
  'Thân': '🐵', 'Dậu': '🐔', 'Tuất': '🐶', 'Hợi': '🐷'
};

const SEASON_NAMES = {
  XUAN: 'Mùa Xuân',
  HA: 'Mùa Hạ',
  THU: 'Mùa Thu',
  DONG: 'Mùa Đông'
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderZodiacAvatarHtml(zodiac, imgClass = 'avatar-img') {
  const src = ZODIAC_IMG[zodiac];
  if (src) {
    return `<img class="${imgClass}" src="${src}" alt="${escapeHtml(zodiac)}" />`;
  }
  return `<span>${ZODIAC_EMOJIS[zodiac] || '🐾'}</span>`;
}

function renderCardThumbHtml(cardId, thumbClass = 'hand-card-thumb') {
  const src = CARD_IMG[cardId];
  const name = SUPPORT_CARD_DEFS[cardId]?.name || cardId;
  if (src) {
    return `<img class="${thumbClass}" src="${src}" alt="${escapeHtml(name)}" />`;
  }
  return `<span class="${thumbClass} card-thumb-fallback" aria-hidden="true">${CARD_FALLBACK_EMOJI[cardId] || '🃏'}</span>`;
}

function showToast(message) {
  const toast = $('toastNotification');
  if (!toast) return;
  toast.textContent = message;
  toast.style.display = 'block';
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.style.display = 'none';
  }, 2500);
}

function handleHexHover(hexId) {
  const node = graph.nodes[hexId];
  if (!node) return;
  const meta = TERRAIN_META[node.terrain];

  if (pubState?.status === 'playing' && pubState.turn?.phase === 'STEP3_MOVE' && pubState.turn.playerId === myPlayerId) {
    const me = pubState.players?.[myPlayerId];
    if (me?.hexId) {
      const mp = calculateCurrentMp(pubState, graph);
      const { reachable, bestCost, pathByHex } = getReachableHexes(graph, me.hexId, mp, {
        extraCost: 0,
        flatCostOne: pubState.turn.flatCostOne
      });

      if (reachable.has(hexId)) {
        const path = pathByHex[hexId] || [];
        renderer.showPathPreview([me.hexId, ...path]);
        const cost = bestCost[hexId];
        const diff = node.distToFinish < graph.nodes[me.hexId].distToFinish
          ? `tiến +${graph.nodes[me.hexId].distToFinish - node.distToFinish} ô`
          : 'ngang cự ly';
        $('hexInfo').innerHTML = `
          <div style="color:#1b5e20;"><strong>👉 Bấm để đi tới đây! (${diff})</strong></div>
          <strong>${meta.label}</strong> (Tốn: <b>${cost} bước</b> | Dư: <b>${mp - cost} bước</b>)<br/>
          Mã ô: <code>${node.id}</code> | Cách Thiên Đình: <strong>${node.distToFinish} ô</strong>
        `;
        return;
      } else if (hexId !== me.hexId) {
        $('hexInfo').innerHTML = `
          <div style="color:#c62828;"><strong>🚫 Ngoài tầm đi lượt này</strong> (Hiện có: ${mp} bước)</div>
          <strong>${meta.label}</strong> (${meta.passable ? meta.cost + ' bước' : 'Cấm đi'}) | Cách Thiên Đình: <strong>${node.distToFinish === Infinity ? '—' : node.distToFinish + ' ô'}</strong>
        `;
        return;
      }
    }
  }

  $('hexInfo').innerHTML = `
    <strong>${meta.label}</strong> (${meta.passable ? meta.cost + ' bước' : 'Cấm đi'})<br/>
    Mã ô: <code>${node.id}</code> | Cách Thiên Đình: <strong>${node.distToFinish === Infinity ? '—' : node.distToFinish + ' ô'}</strong>
  `;
}

function handleHexLeave() {
  renderer.clearPathPreview();
}

const renderer = new BoardRenderer(
  $('gameBoard'),
  graph,
  async (hexId) => {
    const node = graph.nodes[hexId];
    if (!node) return;
    const meta = TERRAIN_META[node.terrain];

    if (!currentRoom || !pubState) {
      $('hexInfo').innerHTML = `<strong>${meta.label}</strong> (${meta.passable ? meta.cost + ' bước' : 'Cấm đi'}) | Cách Thiên Đình: ${node.distToFinish} ô.`;
      return;
    }

    if (pubState.status === 'draft') {
      const drafterId = toArray(pubState.draftOrder)[pubState.draftIdx];
      if (drafterId === myPlayerId && START_HEXES.includes(hexId)) {
        await pickStartHex(currentRoom, pubState, myPlayerId, hexId);
      }
      return;
    }

    if (pubState.status === 'playing' && pubState.turn?.phase === 'STEP3_MOVE' && pubState.turn.playerId === myPlayerId) {
      const me = pubState.players?.[myPlayerId];
      const mp = calculateCurrentMp(pubState, graph);
      const { reachable } = getReachableHexes(graph, me.hexId, mp, {
        extraCost: 0,
        flatCostOne: pubState.turn.flatCostOne
      });
      if (reachable.has(hexId)) {
        try {
          renderer.clearPathPreview();
          playMoveStep();
          await executeMove(currentRoom, pubState, graph, hexId);
        } catch (error) {
          alert(error?.message || 'Không thể di chuyển tới ô đã chọn.');
        }
        return;
      }
    }

    $('hexInfo').innerHTML = `
      <strong>${meta.label}</strong> (${meta.passable ? meta.cost + ' bước' : 'Cấm đi'})<br/>
      Mã ô: <code>${node.id}</code> | Cách Thiên Đình: <strong>${node.distToFinish === Infinity ? '—' : node.distToFinish + ' ô'}</strong>
    `;
  },
  (hexId) => handleHexHover(hexId),
  () => handleHexLeave()
);

function updateScreenVisibility(state) {
  const welcomeScreen = $('welcomeScreen');
  const waitingScreen = $('lobbyWaitingScreen');
  const gameLayout = $('gameLayout');
  const roomInfoBar = $('roomInfoBar');
  const roomBadge = $('roomBadge');
  const topbar = $('gameTopbar');

  if (!currentRoom || !state) {
    if (welcomeScreen) welcomeScreen.style.display = 'flex';
    if (waitingScreen) waitingScreen.style.display = 'none';
    if (gameLayout) gameLayout.style.display = 'none';
    if (topbar) topbar.style.display = 'none';
    if (roomInfoBar) roomInfoBar.style.display = 'none';
    if (roomBadge) roomBadge.textContent = 'Chưa vào phòng';
    if (starfieldController) starfieldController.resume();
    return;
  }

  if (starfieldController) starfieldController.pause();
  if (roomBadge) roomBadge.textContent = `Phòng: ${currentRoom}`;

  if (state.status === 'lobby') {
    if (welcomeScreen) welcomeScreen.style.display = 'none';
    if (waitingScreen) waitingScreen.style.display = 'flex';
    if (gameLayout) gameLayout.style.display = 'none';
    if (topbar) topbar.style.display = 'none';
    if (roomInfoBar) roomInfoBar.style.display = 'none';
    renderWaitingRoom(state);
  } else {
    if (welcomeScreen) welcomeScreen.style.display = 'none';
    if (waitingScreen) waitingScreen.style.display = 'none';
    if (gameLayout) gameLayout.style.display = 'grid';
    if (topbar) topbar.style.display = 'flex';
    if (roomInfoBar) roomInfoBar.style.display = 'flex';
  }
}

function renderWaitingRoom(state) {
  if (!state || state.status !== 'lobby') return;

  const roomCodeEl = $('waitingRoomCodeText');
  if (roomCodeEl) roomCodeEl.textContent = currentRoom || '----';

  const players = state.players || {};
  const playerList = Object.values(players);
  const count = playerList.length;

  const countEl = $('waitingPlayerCount');
  if (countEl) countEl.textContent = `${count}/12`;

  const me = players[myPlayerId];
  const isHost = state.hostId === myPlayerId;

  const myCardEl = $('waitingMyZodiacCard');
  if (myCardEl) {
    if (me) {
      const zInfo = ZODIAC_DATA[me.zodiac];
      const seasonName = SEASON_NAMES[zInfo.season] || zInfo.season;

      myCardEl.innerHTML = `
        <div class="my-zodiac-header">
          <div class="my-zodiac-avatar" style="background:${me.color}; box-shadow: 0 0 24px ${me.color}88;">
            ${renderZodiacAvatarHtml(me.zodiac)}
          </div>
          <div class="my-zodiac-title">
            <div class="my-zodiac-label">LINH THÚ CỦA BẠN · LUẬT TINH GỌN v4.0</div>
            <h3>${me.zodiac}</h3>
            <div class="my-zodiac-badges">
              <span class="zodiac-meta-pill">⏰ Giờ Vàng: <strong>${zInfo.hour}h</strong></span>
              <span class="zodiac-meta-pill">Đắc địa (+1 bước): <strong>${seasonName}</strong></span>
            </div>
          </div>
        </div>

        <div class="skills-overview-frameless">
          <div class="skill-flow-item thien">
            <div class="skill-flow-tag">🌟 Thiên Phú Bản Năng — ${zInfo.skill.name} <small>[Kích hoạt tức thì]</small></div>
            <div class="skill-flow-desc">${zInfo.skill.desc}</div>
          </div>
        </div>

        <div class="secret-choice-frameless">
          <div class="secret-choice-header">
            <span>🎭 Bộ 4 Lá Tuyệt Mật — Cơ Chế Bluff (Hô Chiêu · Bắt Xạo)</span>
            <small>Đầu ván được chia 2 lá • Chọn giữ 1 lá úp trước mặt</small>
          </div>
          <div class="hidden-cards-row">
            ${Object.values(SECRET_CARD_DEFS).map(sc => `
              <div class="hidden-card-btn" style="cursor:default;">
                <div class="hidden-card-top">
                  <span class="hidden-var-name">${sc.emoji} ${sc.name}</span>
                </div>
                <div class="hidden-card-desc">${sc.desc}</div>
              </div>
            `).join('')}
          </div>
          <div class="secret-riddle-quote">
            💡 <em>Khi kích hoạt, bạn giữ úp lá bài và có quyền <b>NÓI THẬT hoặc NÓI DỐI</b> tên lá! Đối thủ đoán sai khi hô "XẠO!" sẽ mất 1❤️.</em>
          </div>
        </div>
      `;
    } else {
      myCardEl.innerHTML = `<p style="color:rgba(255,255,255,0.6);padding:16px;">Đang kết nối dữ liệu người chơi...</p>`;
    }
  }

  const rosterEl = $('waitingRosterList');
  if (rosterEl) {
    const ORDER_12 = ['Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi', 'Thân', 'Dậu', 'Tuất', 'Hợi'];
    const takenZodiacs = new Set(playerList.map((p) => p.zodiac));

    let dotsHtml = `<div class="zodiac-dots-tracker">`;
    ORDER_12.forEach((z) => {
      const isTaken = takenZodiacs.has(z);
      dotsHtml += `
        <div class="zodiac-dot-pill ${isTaken ? 'is-active' : ''}" title="${z} (${ZODIAC_DATA[z].hour}h): ${isTaken ? 'Đã có người nhận' : 'Còn trống'}">
          <span class="dot-emoji">${renderZodiacAvatarHtml(z, 'dot-avatar-img')}</span>
          <span class="dot-name">${z}</span>
        </div>
      `;
    });
    dotsHtml += `</div>`;

    let playersHtml = `<div class="roster-cards-list">`;
    playerList.forEach((p) => {
      const isMe = p.id === myPlayerId;
      const isPlayerHost = p.id === state.hostId;
      playersHtml += `
        <div class="slot-card ${isMe ? 'is-me' : ''}">
          <div class="slot-avatar" style="background:${p.color}; box-shadow: 0 0 14px ${p.color}88;">
            ${renderZodiacAvatarHtml(p.zodiac)}
            <span class="status-pulse-dot" title="Sẵn sàng"></span>
          </div>
          <div class="slot-info">
            <div class="slot-name-row">
              <span class="slot-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>
              ${isMe ? '<span class="badge-you">Bạn</span>' : ''}
              ${isPlayerHost ? '<span class="badge-host">Chủ phòng</span>' : ''}
              ${p.isBot ? '<span class="badge-bot">Bot</span>' : ''}
            </div>
            <div class="slot-sub">
              <span class="slot-zodiac-text">Linh thú: <strong>${p.zodiac} (${ZODIAC_DATA[p.zodiac]?.hour}h)</strong></span>
            </div>
          </div>
        </div>
      `;
    });
    playersHtml += `</div>`;

    const emptyCount = 12 - count;
    const inviteHtml = emptyCount > 0 ? `
      <div class="roster-empty-invite">
        <div class="invite-icon">✨</div>
        <div class="invite-content">
          <div class="invite-title">Còn <strong>${emptyCount} vị trí linh thú</strong> (Giờ trống vẫn kích hoạt Cung Mùa!)</div>
          <div class="invite-sub">Chia sẻ mã <code class="invite-code">${currentRoom}</code> cho bạn bè hoặc bấm <b>+ Thêm Bot Test</b> để đua ngay!</div>
        </div>
      </div>
    ` : '';

    rosterEl.innerHTML = dotsHtml + playersHtml + inviteHtml;
  }

  const hostCtrl = $('waitingHostControls');
  const guestNotice = $('waitingGuestNotice');
  const guestText = $('waitingGuestText');

  if (isHost) {
    if (hostCtrl) hostCtrl.style.display = 'flex';
    if (guestNotice) guestNotice.style.display = 'none';
  } else {
    if (hostCtrl) hostCtrl.style.display = 'none';
    if (guestNotice) guestNotice.style.display = 'flex';
    if (guestText) {
      const hostPlayer = players[state.hostId];
      guestText.textContent = `Đang chờ Chủ phòng (${hostPlayer?.name || 'Chủ phòng'}) bấm Bắt đầu ván đấu...`;
    }
  }
}

function clearTimersAndSubs() {
  if (unsubPublic) { unsubPublic(); unsubPublic = null; }
  if (unsubPrivate) { unsubPrivate(); unsubPrivate = null; }
  if (unsubConnection) { unsubConnection(); unsubConnection = null; }
  if (bluffCountdownTimer) { clearInterval(bluffCountdownTimer); bluffCountdownTimer = null; }
  if (botTimer) { clearTimeout(botTimer); botTimer = null; }
  if (eventFlashTimer) { clearTimeout(eventFlashTimer); eventFlashTimer = null; }
  bluffAutoResolving = false;
  botBusy = false;
  prevStateSnap = null;
  renderer.setPreviewClockHour(null);
}

async function handleLeaveRoom() {
  if (!currentRoom) return;
  if (!confirm('Bạn có chắc chắn muốn rời phòng?')) return;

  try {
    clearTimersAndSubs();
    await leaveRoom(currentRoom, myPlayerId);
  } catch (err) {
    console.warn('Lỗi khi rời phòng:', err);
  } finally {
    currentRoom = null;
    pubState = null;
    privState = { secretCard: null, secretOptions: [], secretLocked: false, hand: [] };
    updateScreenVisibility(null);
    showToast('Đã rời phòng.');
  }
}

function enterRoom(roomCode, playerId) {
  clearTimersAndSubs();
  currentRoom = roomCode;
  myPlayerId = playerId;
  updateScreenVisibility(pubState);

  unsubPublic = subscribePublic(roomCode, (data) => {
    pubState = data;
    renderAll();
  });
  unsubPrivate = subscribePrivate(roomCode, playerId, (data) => {
    privState = data || { secretCard: null, secretOptions: [], secretLocked: false, hand: [] };
    renderHand();
    renderActionPanel();
    if (pubState?.status === 'lobby') {
      renderWaitingRoom(pubState);
    }
  });
  unsubConnection = subscribeConnection((connected) => {
    console.info('[Firebase] Realtime Database connected:', connected);
  });
}

function scheduleAutoBot() {
  if (botTimer) { clearTimeout(botTimer); botTimer = null; }
  if (!autoBotEnabled || !currentRoom || !pubState || pubState.hostId !== myPlayerId || botBusy) return;
  if (pubState.bluff) return;

  const players = pubState.players || {};
  let needsBotAction = false;

  if (pubState.status === 'draft') {
    const drafterId = toArray(pubState.draftOrder)[pubState.draftIdx];
    needsBotAction = !!players[drafterId]?.isBot;
  } else if (pubState.status === 'playing' && pubState.turn) {
    const turn = pubState.turn;
    if (turn.phase === 'COMBAT_1V1' && pubState.combat?.type === '1V1') {
      const c = pubState.combat;
      needsBotAction = (!!players[c.attackerId]?.isBot && !c.atkReady)
        || (!!players[c.defenderId]?.isBot && !c.defReady)
        || (!!c.atkReady && !!c.defReady);
    } else {
      needsBotAction = !!players[turn.playerId]?.isBot;
    }
  }

  if (!needsBotAction) return;

  const roomSnap = currentRoom;
  botTimer = setTimeout(async () => {
    botTimer = null;
    if (!autoBotEnabled || !currentRoom || currentRoom !== roomSnap || !pubState || pubState.hostId !== myPlayerId || botBusy) return;
    if (pubState.bluff) return;
    botBusy = true;
    let succeeded = false;
    try {
      await runBotStep(roomSnap, pubState, graph);
      succeeded = true;
    } catch (err) {
      console.warn('[AutoBot] Step failed:', err);
    } finally {
      botBusy = false;
      if (succeeded) scheduleAutoBot();
    }
  }, 680);
}

function showEventFlashBanner(title, subtitle = '', tone = 'event') {
  const banner = $('eventFlashBanner');
  if (!banner) return;
  banner.className = `event-flash-banner tone-${tone}`;
  banner.innerHTML = `<strong>${escapeHtml(title)}</strong>${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ''}`;
  banner.style.display = 'flex';
  if (eventFlashTimer) clearTimeout(eventFlashTimer);
  eventFlashTimer = setTimeout(() => {
    banner.style.display = 'none';
  }, 3400);
}

function detectAudioAndBannerTriggers(state) {
  const snap = {
    room: currentRoom,
    clockHour: state.clockHour,
    phase: state.turn?.phase || null,
    lastEventId: state.lastEvent?.id || null,
    bluffAt: state.bluff?.expiresAt || null,
    status: state.status
  };

  if (!prevStateSnap || prevStateSnap.room !== currentRoom) {
    prevStateSnap = snap;
    return;
  }

  if (snap.status === 'finished' && prevStateSnap.status !== 'finished') {
    const w = state.players?.[state.winnerId];
    playVictory();
    showEventFlashBanner(`🏆 ${w?.zodiac || ''} CHIẾN THẮNG!`, `${w?.name || ''} đã đặt chân lên Thiên Đình!`, 'victory');
  } else if (snap.lastEventId && snap.lastEventId !== prevStateSnap.lastEventId) {
    playSkillTrigger();
    showEventFlashBanner(`⚡ THIÊN THỜI: ${state.lastEvent.name}`, state.lastEvent.desc, 'event');
  } else if (snap.phase === 'COMBAT_1V1' && snap.phase !== prevStateSnap.phase && state.combat) {
    playCombatStart();
    const a = state.players?.[state.combat.attackerId];
    const d = state.players?.[state.combat.defenderId];
    showEventFlashBanner('⚔️ GIAO CHIẾN 1v1!', `${a?.zodiac || ''} vs ${d?.zodiac || ''} (${SEASONS[state.combat.season]?.name || state.combat.season})`, 'combat');
  } else if (snap.bluffAt && snap.bluffAt !== prevStateSnap.bluffAt) {
    playCallOut();
    const owner = state.players?.[state.bluff?.ownerId];
    const claimed = SECRET_CARD_DEFS[state.bluff?.claimedCardId];
    showEventFlashBanner('🎭 HÔ CHIÊU TUYỆT MẬT!', `${owner?.zodiac || ''} hô [${claimed?.name || ''}] — Tin hay Bắt Xạo?`, 'callout');
  } else if (snap.clockHour !== prevStateSnap.clockHour) {
    playClockTick();
  }

  prevStateSnap = snap;
}

function renderAll() {
  if (!pubState) return;

  updateScreenVisibility(pubState);
  detectAudioAndBannerTriggers(pubState);

  const players = pubState.players || {};
  const activeId = pubState.status === 'playing' ? pubState.turn?.playerId
                 : (pubState.status === 'draft' ? toArray(pubState.draftOrder)[pubState.draftIdx] : null);

  renderer.drawAllPawns(players, activeId);
  renderer.drawTraps(toArray(pubState.traps));
  renderer.setClockHour(pubState.clockHour || 12);
  renderer.setDirection(pubState.direction || 1);

  const hr = (((pubState.clockHour || 12) - 1) % 12 + 12) % 12 + 1;
  const z = ZODIACS[hr - 1];
  const sec = getClockSeason(hr);
  $('clockReadout').textContent = `Vòng ${pubState.round || 1} | ⏰ ${hr}h (${z} · Cung ${SEASONS[sec]?.name}) | ${pubState.direction === -1 ? 'Ngược ↺' : 'Thuận ↻'}`;

  const me = players[myPlayerId];
  let reachable = new Set();
  let challenge = new Set();
  const selectedHex = me?.hexId || null;

  if (pubState.status === 'draft') {
    const drafterId = toArray(pubState.draftOrder)[pubState.draftIdx];
    if (drafterId === myPlayerId) reachable = new Set(START_HEXES);
  } else if (pubState.status === 'playing' && me?.hexId) {
    challenge = getChallengeZone(graph, me.hexId, 1);
    if (pubState.turn?.phase === 'STEP3_MOVE' && pubState.turn.playerId === myPlayerId) {
      const mp = calculateCurrentMp(pubState, graph);
      reachable = getReachableHexes(graph, me.hexId, mp, {
        extraCost: 0,
        flatCostOne: pubState.turn.flatCostOne
      }).reachable;
    }
  }
  renderer.highlightHexes(selectedHex, reachable, challenge);

  renderPlayerList();
  renderActionPanel();
  renderHand();
  renderLogs();
  renderBluffBanner();
  scheduleAutoBot();
}

function renderPlayerList() {
  const players = Object.values(pubState.players || {});
  players.sort((a, b) => {
    const da = a.hexId && graph.nodes[a.hexId] ? graph.nodes[a.hexId].distToFinish : 999;
    const db = b.hexId && graph.nodes[b.hexId] ? graph.nodes[b.hexId].distToFinish : 999;
    return da - db;
  });

  const activeId = pubState.turn?.playerId;
  $('playerList').innerHTML = players.map((p, idx) => {
    const dist = p.hexId && graph.nodes[p.hexId] ? graph.nodes[p.hexId].distToFinish : '—';
    const isMe = p.id === myPlayerId;
    const isTurn = pubState.status === 'playing' && p.id === activeId;
    const secretTag = p.hasSecret ? '🂠 Tuyệt Mật: Úp' : '🂠 Đã dùng';
    const truceTag = p.statusFlags?.truce ? ' · 🛡️Miễn chiến' : '';
    const poisonTag = p.statusFlags?.poisoned ? ' · ☠️Độc (-2)' : '';
    const hr = ZODIAC_DATA[p.zodiac]?.hour || '?';

    return `
      <div class="player-row ${isTurn ? 'active-turn' : ''}">
        <div class="player-row-left">
          <span class="player-mini-avatar" style="border-color:${p.color};">${renderZodiacAvatarHtml(p.zodiac)}</span>
          <div>
            <strong style="color:${p.color}">#${idx + 1} ${p.zodiac} (${hr}h)</strong> ${escapeHtml(p.name)} ${isMe ? '<b>(Bạn)</b>' : ''} ${isTurn ? '⭐' : ''}
            <div class="sub-meta">${secretTag} | 🃏${p.handCount || 0}${truceTag}${poisonTag}</div>
          </div>
        </div>
        <div class="right-meta">
          <span>❤️${p.hp}</span><br/>
          <small>Đích: ${dist}</small>
        </div>
      </div>
    `;
  }).join('');
}

async function openTargetPickerModal({ title, subtitle, targets, meHexId }) {
  return new Promise((resolve) => {
    const modal = $('targetModal');
    const titleEl = $('targetModalTitle');
    const subEl = $('targetModalSubtitle');
    const listEl = $('targetModalList');
    const cancelBtn = $('btnCancelTargetModal');
    if (!modal || !listEl) {
      resolve(targets[0]?.id || null);
      return;
    }

    titleEl.textContent = title;
    subEl.textContent = subtitle || '';
    listEl.innerHTML = targets.map(t => {
      const distGoal = t.hexId ? (graph.nodes[t.hexId]?.distToFinish ?? '—') : '—';
      const distMe = (meHexId && t.hexId) ? getHexDistance(graph, meHexId, t.hexId) : '—';
      return `
        <button type="button" class="target-option-btn" data-tid="${t.id}">
          <span class="target-avatar" style="background:${t.color || '#d84315'};">${renderZodiacAvatarHtml(t.zodiac)}</span>
          <span class="target-main">
            <strong>${t.zodiac} · ${escapeHtml(t.name)}</strong>
            <small>❤️ ${t.hp} | 🃏 ${t.handCount || 0} thẻ | Cách bạn: ${distMe} ô | Cách Đích: ${distGoal} ô</small>
          </span>
          <span class="target-go">Chọn ▶</span>
        </button>
      `;
    }).join('');

    const close = (pickedId) => {
      modal.style.display = 'none';
      cancelBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      resolve(pickedId);
    };
    const onCancel = () => close(null);
    const onBackdrop = (e) => { if (e.target === modal) close(null); };

    cancelBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    listEl.querySelectorAll('.target-option-btn').forEach(btn => {
      btn.addEventListener('click', () => close(btn.dataset.tid));
    });
    modal.style.display = 'flex';
  });
}

async function openBluffClaimModal(context) {
  const realId = privState.secretCard;
  const realDef = SECRET_CARD_DEFS[realId];
  const allowed = Object.values(SECRET_CARD_DEFS).filter(c => c.contexts.includes(context));

  const pickedClaim = await new Promise((resolve) => {
    const modal = $('bluffModal');
    const subEl = $('bluffModalSubtitle');
    const listEl = $('bluffModalList');
    const cancelBtn = $('btnCancelBluffModal');
    if (!modal || !listEl) {
      resolve(null);
      return;
    }

    subEl.innerHTML = `Lá thật đang úp của bạn là <strong>${realDef ? `${realDef.emoji} ${realDef.name}` : '?'}</strong>. Chọn lá bạn muốn <b>HÔ TO</b> với cả bàn:`;
    listEl.innerHTML = allowed.map(sc => {
      const isTruth = sc.id === realId;
      return `
        <button type="button" class="bluff-option-btn" data-cid="${sc.id}">
          <div>
            <strong>${sc.emoji} Hô: "${sc.name}"</strong>
            <div style="font-size:0.79rem;color:#5d4037;margin-top:2px;">${sc.desc}</div>
          </div>
          <span class="${isTruth ? 'badge-truth' : 'badge-lie'}">${isTruth ? 'NÓI THẬT ✔' : 'NÓI DỐI 🎭'}</span>
        </button>
      `;
    }).join('');

    const close = (cid) => {
      modal.style.display = 'none';
      cancelBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      resolve(cid);
    };
    const onCancel = () => close(null);
    const onBackdrop = (e) => { if (e.target === modal) close(null); };

    cancelBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    listEl.querySelectorAll('.bluff-option-btn').forEach(btn => {
      btn.addEventListener('click', () => close(btn.dataset.cid));
    });
    modal.style.display = 'flex';
  });

  if (!pickedClaim) return;

  let targetId = null;
  if (pickedClaim === 'HOAN_ANH') {
    const me = pubState?.players?.[myPlayerId];
    const candidates = Object.values(pubState?.players || {})
      .filter(o => o.id !== myPlayerId && o.hexId && !o.statusFlags?.truce && me?.hexId && getHexDistance(graph, me.hexId, o.hexId) <= 4);
    if (candidates.length > 1) {
      targetId = await openTargetPickerModal({
        title: '🌀 Hoán Ảnh (Tầm 4 ô)',
        subtitle: 'Chọn đối thủ muốn đổi chỗ nếu chiêu kích hoạt thành công:',
        targets: candidates,
        meHexId: me.hexId
      });
      if (!targetId) return;
    } else if (candidates.length === 1) {
      targetId = candidates[0].id;
    }
  }

  try {
    playCallOut();
    await declareSecretBluff(currentRoom, pubState, graph, myPlayerId, pickedClaim, targetId);
  } catch (e) {
    alert(e.message);
  }
}

function renderActionPanel() {
  const panel = $('actionPanel');
  if (!pubState) return;
  renderer.setPreviewClockHour(null);
  const players = pubState.players || {};
  const me = players[myPlayerId];
  const isHost = pubState.hostId === myPlayerId;

  // 0. Kết thúc ván đấu
  if (pubState.status === 'finished') {
    const w = players[pubState.winnerId];
    panel.innerHTML = `
      <div class="banner-win ${BOARD_IMG.VICTORY ? 'has-victory-art' : ''}" ${BOARD_IMG.VICTORY ? `style="background-image:linear-gradient(rgba(28,18,6,0.55),rgba(28,18,6,0.82)),url('${BOARD_IMG.VICTORY}');"` : ''}>
        <div class="winner-portrait">${w ? renderZodiacAvatarHtml(w.zodiac) : '🏆'}</div>
        <div>🏆 <strong>${w?.zodiac} (${escapeHtml(w?.name)})</strong> ĐÃ ĐẶT CHÂN LÊN THIÊN ĐÌNH VÀ CHIẾN THẮNG!</div>
      </div>
      ${isHost ? '<button id="btnRestartGame" class="btn-green" style="width:100%;margin-top:8px;">🔄 Chơi ván mới</button>' : ''}
    `;
    $('btnRestartGame')?.addEventListener('click', () => startGame(currentRoom, pubState));
    return;
  }

  // 1. Sảnh chờ fallback
  if (pubState.status === 'lobby') {
    panel.innerHTML = `<p>Đang ở Sảnh Chờ (${Object.keys(players).length}/12 người).</p>`;
    return;
  }

  // 2. Chọn Ngược vị trí xuất phát
  if (pubState.status === 'draft') {
    const drafterId = toArray(pubState.draftOrder)[pubState.draftIdx];
    const drafter = players[drafterId];
    panel.innerHTML = `
      <p><strong>📍 Chọn Ngược vị trí xuất phát</strong></p>
      <p style="margin-top:6px;">
        ${drafterId === myPlayerId
          ? '👉 <strong>Tới lượt bạn!</strong> Hãy bấm vào 1 trong 5 ô <strong>XP (viền xanh)</strong> ở đáy Mùa Xuân.'
          : `Đang chờ <strong>${drafter?.zodiac} (${escapeHtml(drafter?.name)})</strong> chọn ô xuất phát...`}
      </p>
      <small style="display:block;margin-top:6px;color:#6a1b9a;">💡 Nhớ xem mục <b>Tuyệt Mật</b> bên dưới để chọn giữ 1 trong 2 lá bí mật được chia!</small>
      ${isHost && drafter?.isBot ? `
        <div class="btn-row" style="margin-top:8px;">
          <button id="btnToggleAutoBot" class="btn-muted">${autoBotEnabled ? '🤖 Auto-Bot: BẬT' : '⏸️ Auto-Bot: TẮT'}</button>
          <button id="btnBotStep">🤖 Cho Bot chọn ô</button>
        </div>
      ` : ''}
    `;
    $('btnToggleAutoBot')?.addEventListener('click', () => {
      autoBotEnabled = !autoBotEnabled;
      renderActionPanel();
      scheduleAutoBot();
    });
    $('btnBotStep')?.addEventListener('click', () => runBotStep(currentRoom, pubState, graph));
    return;
  }

  // 3. Đang chơi — Nhịp 3 Bước Tinh Gọn
  const turn = pubState.turn;
  const active = players[turn.playerId];
  const isMyTurn = turn.playerId === myPlayerId;
  const canBotAct = isHost && active?.isBot;

  let html = `<div class="turn-header">Lượt của: <strong style="color:${active.color}">${active.zodiac} (${escapeHtml(active.name)})</strong></div>`;
  if (pubState.lastEvent) {
    html += `<div class="event-pill">⚡ Thiên Thời gần nhất: <strong>${pubState.lastEvent.name}</strong> — ${pubState.lastEvent.desc}</div>`;
  }

  // Ưu tiên 1: Giao chiến 1v1
  if (turn.phase === 'COMBAT_1V1' && pubState.combat) {
    const c = pubState.combat;
    const atk = players[c.attackerId], def = players[c.defenderId];
    const isAtk = myPlayerId === c.attackerId;
    const isDef = myPlayerId === c.defenderId;
    const inCombat = isAtk || isDef;
    const myReady = isAtk ? c.atkReady : (isDef ? c.defReady : false);
    const myUsedSecret = isAtk ? c.atkUsedSecret : (isDef ? c.defUsedSecret : true);
    const bothReadyPending = !!(c.atkReady && c.defReady);
    const hasBotUnready = isHost && ((atk?.isBot && !c.atkReady) || (def?.isBot && !c.defReady) || bothReadyPending);

    html += `
      <div class="combat-box">
        <strong>⚔️ GIAO CHIẾN 1v1 (${SEASONS[c.season]?.name || c.season})</strong>
        <div class="combat-versus">
          <span><b>${atk?.zodiac}</b> (+${c.atkBonus}) ${c.atkReady ? '✅' : '⏳'} ${c.atkPhanDon ? '🛡️' : ''}</span>
          <strong>VS</strong>
          <span><b>${def?.zodiac}</b> (+${c.defBonus}) ${c.defReady ? '✅' : '⏳'} ${c.defPhanDon ? '🛡️' : ''}</span>
        </div>
        ${inCombat ? `
          <div class="btn-row" style="margin-top:8px;">
            ${!myReady
              ? '<button id="btnCombatReady" class="btn-green">✅ Sẵn sàng & Tung 2d6</button>'
              : '<button class="btn-muted" disabled>⏳ Đã sẵn sàng — chờ đối thủ...</button>'}
            ${me?.hasSecret && !myUsedSecret && !pubState.bluff ? '<button id="btnBluffCombat" class="btn-purple">🎭 Hô Tuyệt Mật (Bluff)</button>' : ''}
            <button id="btnYield" class="btn-muted">🏳️ Nhường (lùi + nhận 🛡️)</button>
          </div>
          <small style="display:block;margin-top:6px;">
            Có thể dùng lá <b>Vũ Khí Bí Mật (+3)</b> ở dưới hoặc <b>Hô Tuyệt Mật</b> trước khi Sẵn sàng. Kẻ thua lùi ${c.season === 'HA' ? 3 : 2} ô & nhận <b>Miễn Chiến 🛡️</b>!
          </small>
        ` : '<p style="margin-top:6px;">Đang chờ 2 bên phân định Giao chiến 2d6...</p>'}
        ${hasBotUnready && !pubState.bluff ? `<button id="btnBotStep" class="btn-muted" style="margin-top:6px;width:100%;">${bothReadyPending ? '⚔️ Phân định Giao chiến ngay' : '🤖 Cho Bot Sẵn sàng'}</button>` : ''}
      </div>
    `;
    panel.innerHTML = html;
    $('btnCombatReady')?.addEventListener('click', async () => { try { await combatSetReady(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); } });
    $('btnBluffCombat')?.addEventListener('click', () => openBluffClaimModal('COMBAT'));
    $('btnYield')?.addEventListener('click', async () => { try { await combatYield(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); } });
    $('btnBotStep')?.addEventListener('click', () => runBotStep(currentRoom, pubState, graph));
    return;
  }

  // Ưu tiên 2: Ô Lửa Mùa Hạ
  if (turn.phase === 'STEP3_LAVA_CHOICE' && turn.pendingLava && isMyTurn) {
    const hand = toArray(privState.hand);
    html += `
      <div class="lava-choice-box">
        <strong>🔥 Ô LỬA MÙA HẠ!</strong>
        <p style="margin:4px 0 8px;font-size:0.82rem;">Chọn 1 Thẻ Hỗ Trợ bỏ đi để băng qua lửa, hoặc lùi 1 bước để giữ thẻ:</p>
        <div class="btn-row">
          ${hand.map((cid, idx) => `<button class="lava-drop-btn" data-idx="${idx}">${renderCardThumbHtml(cid, 'lava-card-thumb')} Bỏ ${SUPPORT_CARD_DEFS[cid]?.name || cid}</button>`).join('')}
          <button id="btnLavaPushBack" class="btn-muted">↩️ Lùi 1 bước né lửa</button>
        </div>
      </div>
    `;
    panel.innerHTML = html;
    panel.querySelectorAll('.lava-drop-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        try { await resolveLavaChoice(currentRoom, pubState, graph, myPlayerId, 'DROP_CARD', Number(btn.dataset.idx)); } catch (e) { alert(e.message); }
      });
    });
    $('btnLavaPushBack')?.addEventListener('click', async () => {
      try { await resolveLavaChoice(currentRoom, pubState, graph, myPlayerId, 'PUSH_BACK'); } catch (e) { alert(e.message); }
    });
    return;
  }

  // Ưu tiên 3: Bot đang đi lượt
  if (canBotAct) {
    html += `
      <div class="btn-row" style="margin-top:8px;">
        <button id="btnToggleAutoBot" class="btn-muted">${autoBotEnabled ? '🤖 Auto-Bot: BẬT' : '⏸️ Auto-Bot: TẮT'}</button>
        <button id="btnBotStep" style="flex:1;background:#455a64;">🤖 Bước tiếp (${active.zodiac})</button>
      </div>
    `;
    panel.innerHTML = html;
    $('btnToggleAutoBot')?.addEventListener('click', () => {
      autoBotEnabled = !autoBotEnabled;
      renderActionPanel();
      scheduleAutoBot();
    });
    $('btnBotStep')?.addEventListener('click', () => runBotStep(currentRoom, pubState, graph));
    return;
  }

  // Ưu tiên 4: Đang chờ người chơi khác
  if (!isMyTurn) {
    html += `<p style="margin-top:8px;">Đang ở <strong>${phaseLabel(turn.phase)}</strong>. Chờ <strong>${active.zodiac}</strong> thao tác...</p>`;
    panel.innerHTML = html;
    return;
  }

  // ---- ĐIỀU KHIỂN LƯỢT CỦA BẠN (ĐÚNG 3 BƯỚC GỌN) ----
  if (turn.phase === 'STEP1_ROLL') {
    html += `
      <p style="margin:6px 0;"><strong>Bước 1/3:</strong> Tung 3 viên xúc xắc (1 viên Đi · 2 viên Quay Đồng Hồ 12h).</p>
      <button id="btnRollDice" class="btn-green" style="width:100%;font-size:1.02rem;padding:12px;font-weight:800;">🎲 Tung 3 Xúc Xắc (3d6)</button>
    `;
  } else if (turn.phase === 'STEP1_SPLIT') {
    const dice = toArray(turn.dice);
    if (selectedMoveDie < 0 || selectedMoveDie > 2) selectedMoveDie = 0;
    const moveIdx = selectedMoveDie;
    const clockIndices = [0, 1, 2].filter(i => i !== moveIdx);
    const cSum = (dice[clockIndices[0]] || 0) + (dice[clockIndices[1]] || 0);
    const mSum = dice[moveIdx] || 0;

    const targetHour = ((pubState.clockHour - 1 + cSum) % 12) + 1;
    const targetZodiac = ZODIACS[targetHour - 1];
    const targetSector = getClockSeason(targetHour);
    const targetOwner = Object.values(players).find(p => p.zodiac === targetZodiac);
    renderer.setPreviewClockHour(targetHour);

    let forecastHtml = '';
    if (targetOwner) {
      const sk = ZODIAC_DATA[targetZodiac].skill;
      const isMeOwner = targetOwner.id === myPlayerId;
      forecastHtml = `
        <div class="clock-forecast-box ${isMeOwner ? 'forecast-self' : 'forecast-warn'}">
          <div class="forecast-title">
            🔮 <strong>Dự báo ${targetHour}h (${targetZodiac}):</strong>
            <span class="forecast-tag">${isMeOwner ? '✨ Giờ Vàng của BẠN (+1 thẻ)!' : `⚠️ Kích hoạt cho ${escapeHtml(targetOwner.name)}`}</span>
          </div>
          <div class="forecast-desc"><b>${sk.name}</b>: ${sk.desc}</div>
        </div>
      `;
    } else {
      forecastHtml = `
        <div class="clock-forecast-box forecast-empty">
          <div class="forecast-title">
            🔮 <strong>Dự báo ${targetHour}h (${targetZodiac} – Giờ Trống):</strong>
            <span class="forecast-tag">🧭 Cung ${SEASONS[targetSector]?.name} (+1 ô)</span>
          </div>
          <div class="forecast-desc">
            Ai đang đứng ở <b>${SEASONS[targetSector]?.name}</b> tiến +1 ô${!pubState.roundEventTriggered ? ' · Lật 1 lá <b>Thiên Thời</b>!' : ' (vòng này đã mở Thiên Thời).'
          }</div>
        </div>
      `;
    }

    html += `
      <p style="margin:6px 0;"><strong>Bước 1/3:</strong> ${
        rerollMode
          ? 'Chọn 1–2 viên muốn <b>TUNG LẠI</b> bằng Đổi Vận:'
          : 'Bấm chọn <b>1 viên Bước Đi (xanh)</b>; 2 viên còn lại <b>Quay Kim 12h (đỏ)</b>:'
      }</p>
      <div class="dice-row">
        ${dice.map((val, idx) => {
          const isMove = idx === moveIdx;
          const isReroll = rerollPickIndices.includes(idx);
          const cls = rerollMode ? (isReroll ? 'die-reroll' : '') : (isMove ? 'die-move' : 'die-clock');
          const label = rerollMode ? (isReroll ? 'Tung lại' : '') : (isMove ? '🏃 Bước' : '⏰ Kim');
          return `<button class="die-btn ${cls}" data-idx="${idx}">${val}<small>${label}</small></button>`;
        }).join('')}
      </div>
      <div style="font-size:0.86rem;margin:8px 0;background:rgba(0,0,0,0.04);padding:8px 12px;border-radius:8px;border:1px solid rgba(0,0,0,0.08);">
        🏃 <strong>Bước đi gốc:</strong> <span style="color:#10b981;font-weight:800;">${mSum} bước</span> &nbsp;|&nbsp;
        ⏰ <strong>Quay kim:</strong> <span style="color:#ef4444;font-weight:800;">+${cSum}h → ${targetHour}h</span>
      </div>
      ${forecastHtml}
      ${rerollMode ? `
        <div class="btn-row">
          <button id="btnDoReroll" class="btn-green">🎲 Xác nhận tung lại</button>
          <button id="btnCancelReroll" class="btn-muted">Hủy</button>
        </div>
      ` : `
        <button id="btnConfirmSplit" class="btn-green" style="width:100%;padding:10px;font-weight:800;">
          ✔ Xác nhận (Đi ${mSum} bước & Quay tới ${targetHour}h)
        </button>
      `}
    `;
  } else if (turn.phase === 'STEP2_CLOCK') {
    const hr = pubState.clockHour;
    const z = ZODIACS[hr - 1];
    const minusHr = ((hr - 2 + 12) % 12) + 1;
    const plusHr = (hr % 12) + 1;
    html += `
      <p style="margin:6px 0;"><strong>Bước 2/3:</strong> Kim đang trỏ <strong>${hr}h (${z})</strong> — bạn có lá <b>Bẻ Kim Đồng Hồ</b> trên tay!</p>
      <div class="btn-row" style="margin-top:8px;">
        <button id="btnBendMinus" class="btn-gold">⏪ Bẻ -1h (${minusHr}h ${ZODIACS[minusHr - 1]})</button>
        <button id="btnBendPlus" class="btn-gold">⏩ Bẻ +1h (${plusHr}h ${ZODIACS[plusHr - 1]})</button>
      </div>
      <button id="btnKeepClock" class="btn-green" style="width:100%;margin-top:6px;">▶ Giữ nguyên ${hr}h & Kích hoạt ngay</button>
    `;
  } else if (turn.phase === 'STEP3_MOVE') {
    const mp = calculateCurrentMp(pubState, graph);
    const { reachable, bestCost } = getReachableHexes(graph, me.hexId, mp, {
      extraCost: 0,
      flatCostOne: turn.flatCostOne
    });
    const moveOptions = [...reachable]
      .map(hexId => ({ id: hexId, node: graph.nodes[hexId], cost: bestCost[hexId] }))
      .sort((a, b) => a.node.distToFinish - b.node.distToFinish || a.cost - b.cost);

    const bestOption = moveOptions[0] || null;
    const currentDist = graph.nodes[me.hexId]?.distToFinish ?? 999;
    const stationOptions = moveOptions.filter(o =>
      ['station_spring', 'station_sm', 'station_big'].includes(o.node.terrain) && !toArray(me.claimedStations).includes(o.id)
    );

    html += `
      <div class="step5-banner">
        <div>
          <span class="mp-badge">🏃 Bước 3/3: ${mp} Bước</span>
          <span style="font-size:0.79rem;color:#1b5e20;margin-left:6px;font-weight:600;">(${moveOptions.length} ô tới được)</span>
        </div>
        <small style="color:#5d4037;font-weight:700;">Cách Đích: <b>${currentDist === Infinity ? '—' : currentDist + ' ô'}</b></small>
      </div>

      <p style="margin:5px 0 8px;font-size:0.82rem;color:#3e2723;">
        👉 <strong>Bấm trực tiếp vào ô lục giác viền xanh</strong> trên bản đồ để đi (có thể dùng tối đa 2 Thẻ Hỗ Trợ hoặc Hô Tuyệt Mật trước khi đi):
      </p>

      ${bestOption && bestOption.node.distToFinish < currentDist ? `
        <button type="button" class="best-move-btn move-option-btn" data-hex-id="${bestOption.id}">
          <span>⭐ <b>Tiến gần Đích nhất:</b> ${TERRAIN_META[bestOption.node.terrain]?.label || bestOption.id}</span>
          <span>${bestOption.cost} bước (còn ${bestOption.node.distToFinish} ô) ▶</span>
        </button>
      ` : ''}

      ${stationOptions.length > 0 ? `
        <div style="margin:6px 0 4px;font-size:0.8rem;font-weight:700;color:#c2185b;">🎁 Trạm chưa ghé trong tầm đi:</div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px;">
          ${stationOptions.map(st => `
            <button type="button" class="station-move-btn move-option-btn" data-hex-id="${st.id}">
              ${st.node.terrain === 'station_spring' ? '🌸 Trạm Xuân (+❤️🃏)' : (st.node.terrain === 'station_big' ? '🎁 Trạm +2 Thẻ' : '🎁 Trạm +1 Thẻ')} (${st.cost} bước)
            </button>
          `).join('')}
        </div>
      ` : ''}

      <details class="move-fallback">
        <summary>📋 Danh sách điểm đến hợp lệ (${moveOptions.length} ô)</summary>
        <div class="move-option-list">
          ${moveOptions.map(option => {
            const meta = TERRAIN_META[option.node.terrain];
            const diff = currentDist - option.node.distToFinish;
            const diffText = diff > 0 ? `tiến +${diff} ô` : (diff === 0 ? 'ngang cự ly' : `lùi ${Math.abs(diff)} ô`);
            return `<button type="button" class="move-option-btn" data-hex-id="${option.id}">
              <div>
                <strong>${meta?.label || option.node.terrain}</strong>
                <small>${option.id} · Tốn <b>${option.cost} bước</b> (${diffText})</small>
              </div>
              <span class="badge" style="background:#e0e0e0;color:#333;font-size:0.72rem;">Đích: ${option.node.distToFinish}</span>
            </button>`;
          }).join('')}
        </div>
      </details>

      <div class="btn-row" style="margin-top:8px;">
        <button id="btnStayStill" class="btn-muted">Đứng yên (0 ô)</button>
        ${me?.hasSecret && !pubState.bluff ? '<button id="btnBluffMove" class="btn-purple">🎭 Hô Tuyệt Mật (Bluff)</button>' : ''}
      </div>
    `;
  } else if (turn.phase === 'COMBAT_DECIDE') {
    const targets = toArray(turn.combatTargets).map(id => players[id]).filter(Boolean);
    const blockers = toArray(turn.bridgeBlockers).map(id => players[id]).filter(Boolean);
    const hand = toArray(privState.hand);

    if (blockers.length > 0) {
      const b = blockers[0];
      html += `
        <div class="combat-decide-box">
          <strong>🌉 ${b.zodiac} (${escapeHtml(b.name)}) ĐANG CHẮN CẦU NGẮN!</strong>
          <p style="font-size:0.82rem;margin:5px 0 8px;">Chọn đánh cướp đường hoặc trả 1 Thẻ Hỗ Trợ để lướt qua bên kia cầu:</p>
          <div class="btn-row">
            <button class="btn-green pick-fight-btn" data-tid="${b.id}">⚔️ Đánh cướp cầu với ${b.zodiac}</button>
            ${hand.length > 0 ? `<button id="btnPayBridgeToll" class="btn-gold">🎫 Đưa 1 thẻ (${SUPPORT_CARD_DEFS[hand[0]]?.name}) qua cầu</button>` : ''}
          </div>
        </div>
      `;
    } else {
      html += `
        <div class="combat-decide-box">
          <strong>⚔️ Áp sát đối thủ trong tầm 1 ô!</strong>
          <p style="font-size:0.82rem;margin:5px 0 8px;">Giao chiến là tự nguyện — bạn muốn Khiêu chiến hay đi qua hòa bình?</p>
          <div class="btn-row">
            ${targets.map(t => `<button class="pick-fight-btn" data-tid="${t.id}">⚔️ Khiêu chiến ${t.zodiac}</button>`).join('')}
            <button id="btnSkipFight" class="btn-muted">🕊️ Đi qua hòa bình</button>
          </div>
        </div>
      `;
    }
  }

  panel.innerHTML = html;

  $('btnRollDice')?.addEventListener('click', () => {
    playDiceRoll();
    rollThreeDice(currentRoom, pubState);
  });

  document.querySelectorAll('.die-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      if (rerollMode) {
        if (rerollPickIndices.includes(idx)) rerollPickIndices = rerollPickIndices.filter(x => x !== idx);
        else if (rerollPickIndices.length < 2) rerollPickIndices.push(idx);
      } else {
        selectedMoveDie = idx;
      }
      renderActionPanel();
    });
  });

  $('btnCancelReroll')?.addEventListener('click', () => {
    rerollMode = null;
    rerollPickIndices = [];
    renderActionPanel();
  });

  $('btnDoReroll')?.addEventListener('click', async () => {
    if (rerollPickIndices.length === 0) return alert('Hãy chọn 1 hoặc 2 viên xúc xắc để tung lại!');
    const cardIndex = rerollMode.cardIndex;
    const picks = [...rerollPickIndices];
    rerollMode = null;
    rerollPickIndices = [];
    try {
      playDiceRoll();
      await rerollSelectedDice(currentRoom, pubState, picks, cardIndex);
    } catch (e) { alert(e.message); }
  });

  $('btnConfirmSplit')?.addEventListener('click', async () => {
    const clockIndices = [0, 1, 2].filter(i => i !== selectedMoveDie);
    renderer.setPreviewClockHour(null);
    try {
      await confirmDiceSplit(currentRoom, pubState, graph, clockIndices);
    } catch (e) { alert(e.message); }
  });

  $('btnBendMinus')?.addEventListener('click', async () => {
    try { playCardPlay(); await bendClockAndResolve(currentRoom, pubState, graph, -1); } catch (e) { alert(e.message); }
  });
  $('btnBendPlus')?.addEventListener('click', async () => {
    try { playCardPlay(); await bendClockAndResolve(currentRoom, pubState, graph, 1); } catch (e) { alert(e.message); }
  });
  $('btnKeepClock')?.addEventListener('click', async () => {
    try { await bendClockAndResolve(currentRoom, pubState, graph, 0); } catch (e) { alert(e.message); }
  });

  $('btnStayStill')?.addEventListener('click', async () => {
    try { await executeMove(currentRoom, pubState, graph, me.hexId); } catch (e) { alert(e.message); }
  });

  $('btnBluffMove')?.addEventListener('click', () => openBluffClaimModal('MOVE'));

  document.querySelectorAll('.move-option-btn').forEach(btn => {
    const targetHexId = btn.dataset.hexId;
    btn.addEventListener('mouseenter', () => {
      if (me?.hexId && targetHexId) {
        const mp = calculateCurrentMp(pubState, graph);
        const { pathByHex } = getReachableHexes(graph, me.hexId, mp, {
          extraCost: 0,
          flatCostOne: pubState.turn?.flatCostOne
        });
        renderer.showPathPreview([me.hexId, ...(pathByHex[targetHexId] || [])]);
      }
    });
    btn.addEventListener('mouseleave', () => renderer.clearPathPreview());
    btn.addEventListener('click', async () => {
      try {
        renderer.clearPathPreview();
        playMoveStep();
        await executeMove(currentRoom, pubState, graph, targetHexId);
      } catch (e) { alert(e.message); }
    });
  });

  document.querySelectorAll('.pick-fight-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      try { await startVoluntaryCombat(currentRoom, pubState, graph, btn.dataset.tid); } catch (e) { alert(e.message); }
    });
  });

  $('btnSkipFight')?.addEventListener('click', async () => {
    try { await skipVoluntaryCombat(currentRoom, pubState, graph); } catch (e) { alert(e.message); }
  });

  $('btnPayBridgeToll')?.addEventListener('click', async () => {
    const bId = toArray(turn.bridgeBlockers)[0];
    if (!bId) return;
    try { await payBridgeToll(currentRoom, pubState, graph, bId, 0); } catch (e) { alert(e.message); }
  });
}

function renderHand() {
  const handEl = $('handPanel');
  if (!pubState || !myPlayerId || !handEl) return;

  const hand = toArray(privState.hand);
  const me = pubState.players?.[myPlayerId];
  const turn = pubState.turn;
  const isMyTurn = turn?.playerId === myPlayerId;
  const in1v1Combat = pubState.combat?.type === '1V1'
    && (pubState.combat.attackerId === myPlayerId || pubState.combat.defenderId === myPlayerId);
  const myCombatUsedSecret = in1v1Combat && (
    (pubState.combat.attackerId === myPlayerId && pubState.combat.atkUsedSecret)
    || (pubState.combat.defenderId === myPlayerId && pubState.combat.defUsedSecret)
  );

  let secretHtml = '';
  if (me?.hasSecret && privState.secretCard) {
    const sDef = SECRET_CARD_DEFS[privState.secretCard];
    const opts = toArray(privState.secretOptions);
    const canChooseInitial = !privState.secretLocked && opts.length >= 2;
    const canBluffNow = !pubState.bluff && (
      (in1v1Combat && !myCombatUsedSecret) || (isMyTurn && turn?.phase === 'STEP3_MOVE')
    );

    secretHtml = `
      <div class="secret-hand-box">
        <div class="secret-hand-top">
          <strong>🂠 Tuyệt Mật Úp: ${sDef ? `${sDef.emoji} ${sDef.name}` : 'Bí mật'}</strong>
          <span class="secret-hand-badge">Chỉ bạn thấy</span>
        </div>
        <div class="secret-hand-desc">${sDef?.desc || ''}</div>
        ${canChooseInitial ? `
          <div style="margin-top:7px;font-size:0.75rem;color:#ffe082;font-weight:700;">👇 Chọn giữ 1 trong 2 lá được chia đầu ván:</div>
          <div class="secret-pick-row">
            ${opts.map(cid => {
              const cd = SECRET_CARD_DEFS[cid];
              const active = cid === privState.secretCard;
              return `<button type="button" class="secret-pick-btn ${active ? 'active' : ''}" data-sec-id="${cid}">
                <strong>${cd?.emoji || ''} ${cd?.name || cid} ${active ? '✔' : ''}</strong>
                <small>${cd?.desc || ''}</small>
              </button>`;
            }).join('')}
          </div>
        ` : ''}
        ${canBluffNow ? `
          <button type="button" id="btnHandBluff" class="btn-purple" style="width:100%;margin-top:8px;">
            🎭 Hô Chiêu Tuyệt Mật (Nói thật hoặc Nói dối!)
          </button>
        ` : ''}
      </div>
    `;
  } else if (me && pubState.status === 'playing') {
    secretHtml = `
      <div style="font-size:0.78rem;color:#795548;margin-bottom:8px;padding:6px 9px;background:rgba(0,0,0,0.04);border-radius:8px;">
        🂠 <em>Lá Tuyệt Mật của bạn đã sử dụng xong.</em>
      </div>
    `;
  }

  if (hand.length === 0) {
    handEl.innerHTML = secretHtml + '<small style="color:#6d4c41;">Chưa có Thẻ Hỗ Trợ trên tay (ghé Trạm Tiếp Tế hoặc quay trúng Giờ Vàng để rút).</small>';
    bindSecretButtons(in1v1Combat);
    return;
  }

  const overWarn = hand.length > 4 ? '<div class="warn-bar">⚠️ Bạn đang cầm quá 4 thẻ! Hãy bấm 🗑️ bỏ bớt về tối đa 4 lá trước khi di chuyển.</div>' : '';

  const cardsHtml = hand.map((cardId, idx) => {
    const def = SUPPORT_CARD_DEFS[cardId];
    if (!def) return '';
    let actionBtn = '';

    if (def.timing === 'ACTION') {
      if (isMyTurn && turn?.phase === 'STEP3_MOVE') {
        actionBtn = turn.cardsUsed >= 2
          ? `<button class="card-use-btn btn-muted" disabled>Đã dùng 2 thẻ</button>`
          : `<button class="card-use-btn" data-act="NORMAL" data-idx="${idx}">Dùng</button>`;
      } else {
        actionBtn = `<button class="card-use-btn btn-muted" disabled>Bước 3</button>`;
      }
    } else if (cardId === 'DOI_VAN') {
      actionBtn = (isMyTurn && turn?.phase === 'STEP1_SPLIT' && turn.cardsUsed < 2)
        ? `<button class="card-use-btn" data-act="DOI_VAN" data-idx="${idx}">Tung lại</button>`
        : `<button class="card-use-btn btn-muted" disabled>Bước 1</button>`;
    } else if (cardId === 'BE_KIM') {
      actionBtn = (isMyTurn && turn?.phase === 'STEP2_CLOCK' && turn.cardsUsed < 2)
        ? `<button class="card-use-btn" data-act="BE_KIM_P" data-idx="${idx}">+1h</button><button class="card-use-btn" data-act="BE_KIM_M" data-idx="${idx}">-1h</button>`
        : `<button class="card-use-btn btn-muted" disabled>Bước 2</button>`;
    } else if (cardId === 'VU_KHI') {
      actionBtn = in1v1Combat
        ? `<button class="card-use-btn" data-act="VU_KHI" data-idx="${idx}">+3 Điểm</button>`
        : `<button class="card-use-btn btn-muted" disabled>Giao chiến</button>`;
    } else if (cardId === 'HO_THAN') {
      actionBtn = `<span class="tag-passive">🛡️ Tự chặn mất ❤️</span>`;
    }

    const tagLabel = def.timing === 'ACTION' ? 'Bước 3' : (def.timing === 'STEP1' ? 'Bước 1' : (def.timing === 'STEP2' ? 'Bước 2' : (def.timing === 'COMBAT' ? 'Giao chiến' : 'Tự động')));

    return `
      <div class="hand-card">
        <div class="hand-card-main">
          ${renderCardThumbHtml(cardId, 'hand-card-thumb')}
          <div>
            <strong>${def.name}</strong> <span class="tag">${tagLabel}</span>
            <div class="card-desc">${def.desc}</div>
          </div>
        </div>
        <div class="card-actions">
          ${actionBtn}
          <button class="card-drop-btn" data-idx="${idx}" title="Bỏ thẻ">🗑️</button>
        </div>
      </div>
    `;
  }).join('');

  handEl.innerHTML = secretHtml + overWarn + cardsHtml;
  bindSecretButtons(in1v1Combat);

  handEl.querySelectorAll('.card-use-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.idx);
      const act = btn.dataset.act;
      try {
        if (act === 'DOI_VAN') {
          rerollMode = { cardIndex: idx };
          rerollPickIndices = [];
          renderActionPanel();
        } else if (act === 'BE_KIM_P') {
          playCardPlay();
          await bendClockAndResolve(currentRoom, pubState, graph, 1, idx);
        } else if (act === 'BE_KIM_M') {
          playCardPlay();
          await bendClockAndResolve(currentRoom, pubState, graph, -1, idx);
        } else if (act === 'VU_KHI') {
          playCardPlay();
          await useCombatWeaponCard(currentRoom, pubState, myPlayerId, idx);
        } else if (act === 'NORMAL') {
          const cardId = hand[idx];
          if (cardId === 'DICH_CHUYEN') {
            const others = Object.values(pubState.players).filter(o => o.id !== myPlayerId && o.hexId && !o.statusFlags?.truce);
            const valid = others.filter(o => getHexDistance(graph, me.hexId, o.hexId) <= 3);
            if (valid.length === 0) {
              alert('Không có đối thủ hợp lệ (không Miễn Chiến) trong tầm 3 ô để hoán đổi!');
              return;
            }
            const targetId = valid.length === 1
              ? valid[0].id
              : await openTargetPickerModal({
                  title: '🌀 Hoán Đổi Ngắn (3 ô)',
                  subtitle: 'Chọn đối thủ muốn đổi chỗ:',
                  targets: valid,
                  meHexId: me.hexId
                });
            if (!targetId) return;
            playCardPlay();
            await playSupportCard(currentRoom, pubState, graph, myPlayerId, idx, targetId);
          } else {
            playCardPlay();
            await playSupportCard(currentRoom, pubState, graph, myPlayerId, idx);
          }
        }
      } catch (e) { alert(e.message); }
    });
  });

  handEl.querySelectorAll('.card-drop-btn').forEach(btn => {
    btn.addEventListener('click', () => discardCardFromHand(currentRoom, pubState, myPlayerId, Number(btn.dataset.idx)));
  });
}

function bindSecretButtons(in1v1Combat) {
  document.querySelectorAll('.secret-pick-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const cid = btn.dataset.secId;
      if (!cid) return;
      await selectSecretCardOption(currentRoom, myPlayerId, cid);
      showToast(`🂠 Đã khóa chọn lá Tuyệt Mật: ${SECRET_CARD_DEFS[cid]?.name || cid}`);
    });
  });
  $('btnHandBluff')?.addEventListener('click', () => {
    openBluffClaimModal(in1v1Combat ? 'COMBAT' : 'MOVE');
  });
}

function renderBluffBanner() {
  const box = $('calloutBanner');
  if (bluffCountdownTimer) {
    clearInterval(bluffCountdownTimer);
    bluffCountdownTimer = null;
  }
  if (!pubState?.bluff) {
    box.style.display = 'none';
    bluffAutoResolving = false;
    return;
  }

  const b = pubState.bluff;
  const owner = pubState.players[b.ownerId];
  const isOwner = myPlayerId === b.ownerId;
  const alreadyPassed = toArray(b.passedBy).includes(myPlayerId);
  const claimed = SECRET_CARD_DEFS[b.claimedCardId];
  const secsLeft = Math.max(0, Math.ceil(((b.expiresAt || Date.now()) - Date.now()) / 1000));

  box.style.display = 'block';
  box.innerHTML = `
    <div class="callout-header-row">
      <span class="callout-owner-avatar">${renderZodiacAvatarHtml(owner?.zodiac)}</span>
      <strong>🎭 ${owner?.zodiac} (${escapeHtml(owner?.name)}) HÔ TUYỆT MẬT: "${claimed?.emoji || ''} ${claimed?.name || ''}"!</strong>
      <span class="callout-timer">⏱️ Còn <b id="bluffTimerText">${secsLeft}</b>s</span>
    </div>
    <div style="font-size:0.84rem;margin:4px 0;">Hiệu ứng tuyên bố: <em>${claimed?.desc || ''}</em></div>
    <div style="font-size:0.78rem;color:#ffe082;">Lật bắt xạo đúng → ${owner?.zodiac} mất chiêu & mất 1❤️ | Bắt xạo sai → Người bắt mất 1❤️ & chiêu vẫn nổ!</div>
    <div class="btn-row" style="margin-top:8px;justify-content:center;">
      ${!isOwner && !alreadyPassed ? `
        <button id="btnChallengeBluff" style="background:#d32f2f;color:#fff;font-weight:800;">🚨 HÔ "XẠO!" (Lật bài kiểm tra)</button>
        <button id="btnPassBluff" class="btn-green">👌 Tin / Cho qua</button>
      ` : (!isOwner && alreadyPassed
        ? '<small style="color:#c8e6c9;">✔ Đã chọn Cho qua — đang chờ người chơi khác...</small>'
        : '<small style="color:#ffe082;">⏳ Đang xem ai dám hô "XẠO!" lật lá bài của bạn...</small>')}
    </div>
  `;

  $('btnChallengeBluff')?.addEventListener('click', async () => {
    try { await challengeBluff(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); }
  });
  $('btnPassBluff')?.addEventListener('click', async () => {
    try { await passBluff(currentRoom, pubState, graph, myPlayerId, false); } catch (e) { alert(e.message); }
  });

  bluffCountdownTimer = setInterval(async () => {
    if (!pubState?.bluff || !currentRoom) {
      clearInterval(bluffCountdownTimer);
      bluffCountdownTimer = null;
      return;
    }
    const remMs = (pubState.bluff.expiresAt || 0) - Date.now();
    const timerEl = $('bluffTimerText');
    if (timerEl) timerEl.textContent = String(Math.max(0, Math.ceil(remMs / 1000)));
    if (remMs <= 0 && !bluffAutoResolving && (myPlayerId === pubState.bluff.ownerId || myPlayerId === pubState.hostId)) {
      bluffAutoResolving = true;
      clearInterval(bluffCountdownTimer);
      bluffCountdownTimer = null;
      try {
        await passBluff(currentRoom, pubState, graph, myPlayerId, true);
      } catch (err) {
        console.warn('[Bluff] Auto-resolve failed:', err);
        bluffAutoResolving = false;
      }
    }
  }, 250);
}

function renderLogs() {
  const logs = toArray(pubState.logs);
  $('logPanel').innerHTML = logs.slice(0, 15).map(l => `<div class="log-line">${l}</div>`).join('');
}

function phaseLabel(ph) {
  const map = {
    STEP1_ROLL: 'Bước 1/3 (Tung 3d6)',
    STEP1_SPLIT: 'Bước 1/3 (Chia Bước Đi & Quay Kim)',
    STEP2_CLOCK: 'Bước 2/3 (Chọn Bẻ Kim Đồng Hồ)',
    STEP3_MOVE: 'Bước 3/3 (Dùng Thẻ & Di chuyển)',
    STEP3_LAVA_CHOICE: 'Bước 3/3 (Xử lý Ô Lửa)',
    COMBAT_DECIDE: 'Quyết định Khiêu Chiến / Qua Cầu',
    COMBAT_1V1: 'Giao chiến 1v1 (2d6)'
  };
  return map[ph] || ph;
}

function buildGuideModal() {
  const summaryHtml = `
    <div class="guide-v4-summary">
      <strong>⚡ Tóm Tắt Luật Tinh Gọn v4.0 (Chơi được ngay sau 2 phút)</strong>
      <ul>
        <li><b>3 Bước mỗi lượt:</b> (1) Tung 3d6: chọn 1 viên Đi, 2 viên Quay Đồng Hồ 12h → (2) Giờ có chủ kích hoạt <b>Thiên Phú tức thì</b> (trúng giờ mình +1 thẻ); Giờ trống thưởng <b>+1 ô Cung Mùa</b> & tối đa 1 lá Thiên Thời/vòng → (3) Dùng tối đa 2 thẻ & Di chuyển.</li>
        <li><b>4 Mùa trực quan:</b> Xuân (Trạm Xuân hồi +1❤️ & +1 thẻ) · Hạ (Ô Lửa bỏ 1 thẻ/lùi né; thua trận lùi 3 ô) · Thu (Rừng Phong 2 bước) · Đông (Tuyết 2 bước, Băng Trơn trượt +1 ô). Đứng đúng mùa Đắc Địa được <b>+1 bước</b>.</li>
        <li><b>Giao chiến & Chống kẹt cầu:</b> Áp sát là tự nguyện (có thể đi qua hòa bình, hoặc trả 1 thẻ qua Cầu Ngắn). Thua trận mất 1❤️, lùi 2–3 ô và nhận <b>Miễn Chiến 🛡️</b> suốt 1 vòng. Về 0❤️ (Trọng Thương) lùi về cửa ngõ Mùa hiện tại & hồi 2❤️.</li>
        <li><b>Tuyệt Mật (Hô Chiêu – Bắt Xạo):</b> Đầu ván chọn giữ 1 lá úp kín. Khi dùng, giữ úp lá bài và được quyền <b>nói thật hoặc nói dối</b> tên lá! Ai bắt xạo sai mất 1❤️ (người nói thật được rút bù lá mới).</li>
      </ul>
    </div>
  `;

  const zodiacHtml = ZODIACS.map(z => {
    const d = ZODIAC_DATA[z];
    return `
      <div class="guide-item">
        <div class="guide-item-head">
          <span class="guide-avatar">${renderZodiacAvatarHtml(z)}</span>
          <h4>${z} — Giờ ${d.hour}h · Đắc địa: ${SEASON_NAMES[d.season] || d.season} (+1 bước)</h4>
        </div>
        <div><b>🌟 Thiên Phú [${d.skill.name}]:</b> ${d.skill.desc}</div>
      </div>
    `;
  }).join('');

  $('guideBody').innerHTML = summaryHtml + zodiacHtml;
}

function enhanceWelcomeZodiacOrbit() {
  document.querySelectorAll('.zodiac-nodes-ring .zodiac-node').forEach((node) => {
    const span = node.querySelector('span');
    const zName = span?.textContent?.trim();
    if (!zName) return;
    if (ZODIAC_IMG[zName]) {
      node.classList.add('has-art');
      node.innerHTML = `<img class="orbit-avatar-img" src="${ZODIAC_IMG[zName]}" alt="${escapeHtml(zName)}" /><span class="orbit-label">${escapeHtml(zName)}</span>`;
    }
  });
}

$('btnWelcomeCreate')?.addEventListener('click', async () => {
  const name = $('welcomePlayerName')?.value.trim() || 'Người chơi';
  localStorage.setItem('zodiac_player_name', name);
  try {
    const { roomCode, playerId } = await createRoom(name);
    enterRoom(roomCode, playerId);
  } catch (e) {
    alert('Lỗi tạo phòng: ' + e.message);
  }
});

$('btnWelcomeJoin')?.addEventListener('click', async () => {
  const code = $('welcomeRoomCode')?.value.trim().toUpperCase() || '';
  const name = $('welcomePlayerName')?.value.trim() || 'Người chơi';
  if (!code) return alert('Vui lòng nhập mã phòng 4 ký tự!');
  localStorage.setItem('zodiac_player_name', name);
  try {
    const { roomCode, playerId } = await joinRoom(code, name);
    enterRoom(roomCode, playerId);
  } catch (e) {
    alert(e.message);
  }
});

$('welcomeRoomCode')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btnWelcomeJoin')?.click();
});

$('welcomePlayerName')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    if ($('welcomeRoomCode')?.value.trim()) $('btnWelcomeJoin')?.click();
    else $('btnWelcomeCreate')?.click();
  }
});

$('btnWelcomeGuide')?.addEventListener('click', () => { $('guideModal').style.display = 'flex'; });
$('btnWaitingGuide')?.addEventListener('click', () => { $('guideModal').style.display = 'flex'; });
$('btnOpenGuide')?.addEventListener('click', () => { $('guideModal').style.display = 'flex'; });
$('btnCloseGuide')?.addEventListener('click', () => { $('guideModal').style.display = 'none'; });

$('btnCopyRoomCode')?.addEventListener('click', async () => {
  if (!currentRoom) return;
  try {
    await navigator.clipboard.writeText(currentRoom);
    showToast(`📋 Đã sao chép mã phòng: ${currentRoom}`);
  } catch {
    prompt('Mã phòng của bạn (nhấn Ctrl+C):', currentRoom);
  }
});

$('btnWaitingLeave')?.addEventListener('click', handleLeaveRoom);
$('btnTopbarLeave')?.addEventListener('click', handleLeaveRoom);

$('btnWaitingAddBot')?.addEventListener('click', async () => {
  try {
    await addBotToRoom(currentRoom);
    showToast('🤖 Đã thêm 1 Bot vào phòng!');
  } catch (e) {
    alert(e.message);
  }
});

$('btnWaitingStartGame')?.addEventListener('click', async () => {
  try {
    await startGame(currentRoom, pubState);
  } catch (e) {
    alert('Không thể bắt đầu ván đấu: ' + e.message);
  }
});

$('btnCreateRoom')?.addEventListener('click', async () => {
  try {
    const { roomCode, playerId } = await createRoom($('playerNameInput').value.trim());
    enterRoom(roomCode, playerId);
  } catch (e) { alert('Lỗi tạo phòng: ' + e.message); }
});

$('btnJoinRoom')?.addEventListener('click', async () => {
  try {
    const { roomCode, playerId } = await joinRoom($('roomCodeInput').value.trim(), $('playerNameInput').value.trim());
    enterRoom(roomCode, playerId);
  } catch (e) { alert(e.message); }
});

function syncSfxButton() {
  const btn = $('btnToggleSfx');
  if (!btn) return;
  btn.textContent = isSfxMuted() ? '🔇 Tắt tiếng' : '🔊 Âm thanh';
}
syncSfxButton();
$('btnToggleSfx')?.addEventListener('click', () => {
  toggleSfxMuted();
  syncSfxButton();
});
$('btnZoomIn')?.addEventListener('click', () => renderer.zoomBy(1.2));
$('btnZoomOut')?.addEventListener('click', () => renderer.zoomBy(0.83));
$('btnZoomReset')?.addEventListener('click', () => renderer.resetView());
$('btnToggleLegend')?.addEventListener('click', () => {
  const drawer = $('boardLegendDrawer');
  if (drawer) drawer.style.display = drawer.style.display === 'none' ? 'block' : 'none';
});
$('btnCloseLegend')?.addEventListener('click', () => {
  const drawer = $('boardLegendDrawer');
  if (drawer) drawer.style.display = 'none';
});

const savedPlayerName = localStorage.getItem('zodiac_player_name') || '';
if (savedPlayerName) {
  if ($('welcomePlayerName')) $('welcomePlayerName').value = savedPlayerName;
  if ($('playerNameInput')) $('playerNameInput').value = savedPlayerName;
}

buildGuideModal();
enhanceWelcomeZodiacOrbit();
starfieldController = initStarfield('welcomeScreen', 'starfieldCanvas');
updateScreenVisibility(null);

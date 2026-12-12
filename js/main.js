import {
  buildBoardGraph, getReachableHexes, getChallengeZone, getHexDistance,
  TERRAIN_META, ZODIACS, START_HEXES
} from './mapData.js';
import { SUPPORT_CARD_DEFS, ZODIAC_DATA } from './cardsData.js';
import { BoardRenderer } from './boardRenderer.js';
import {
  createRoom, joinRoom, addBotToRoom, leaveRoom, subscribePublic,
  subscribePrivate, subscribeConnection, setHiddenChoice, toArray, normalizePublicState
} from './roomSync.js';
import {
  startGame, pickStartHex, rollThreeDice, rerollSelectedDice,
  confirmDiceSplit, bendClockCard, proceedToStep4, chooseLinhKhi,
  resolveSkillChoice, useSavedSkill,
  playSupportCard, discardCardFromHand, declareHiddenSkill,
  submitCallOut, resolveCallOutNoCaller, calculateCurrentMp,
  proceedToStep5, useTyBurrowMove, executeMove, resolveLavaChoice,
  chooseCombatTarget, useCombatWeaponCard, combatSetReady,
  combatPeace, combatDeclinePeace, combatYield, resolveCombatRoll,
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
let privState = { hiddenChoice: 'A', hand: [], peekedSecrets: [] };
let firebaseConnected = null;
let selectedMoveDie = 0;
let rerollPickIndices = [];
let rerollMode = null; // null | { type: 'CARD', cardIndex } | { type: 'SKILL' }

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function handleHexHover(hexId) {
  const node = graph.nodes[hexId];
  if (!node) return;
  const meta = TERRAIN_META[node.terrain];

  if (pubState?.status === 'playing' && pubState.turn?.phase === 'STEP5_MOVE' && pubState.turn.playerId === myPlayerId) {
    const me = pubState.players?.[myPlayerId];
    if (me?.hexId) {
      const mp = calculateCurrentMp(pubState, graph);
      const extraCost = pubState.blizzardRoundsLeft > 0 ? 1 : 0;
      const { reachable, bestCost, pathByHex } = getReachableHexes(graph, me.hexId, mp, {
        extraCost,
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
          <div style="color:#1b5e20;"><strong>👉 Bấm để di chuyển tới đây! (${diff})</strong></div>
          <strong>${meta.label}</strong> (Tốn: <b>${cost} MP</b> | Còn dư: <b>${mp - cost} MP</b>)<br/>
          Mã ô: <code>${node.id}</code> | Cách Đích: <strong>${node.distToFinish} ô</strong>
        `;
        return;
      } else if (hexId !== me.hexId) {
        $('hexInfo').innerHTML = `
          <div style="color:#c62828;"><strong>🚫 Ngoài tầm đi lượt này</strong> (Hiện có: ${mp} MP)</div>
          <strong>${meta.label}</strong> (${meta.passable ? meta.cost + ' MP' : 'Cấm đi'}) | Cách Đích: <strong>${node.distToFinish === Infinity ? '—' : node.distToFinish + ' ô'}</strong>
        `;
        return;
      }
    }
  }

  $('hexInfo').innerHTML = `
    <strong>${meta.label}</strong> (${meta.passable ? meta.cost + ' MP' : 'Cấm đi'})<br/>
    Mã ô: <code>${node.id}</code> | Cách Đích: <strong>${node.distToFinish === Infinity ? '—' : node.distToFinish + ' ô'}</strong>
  `;
}

function handleHexLeave(hexId) {
  renderer.clearPathPreview();
}

const renderer = new BoardRenderer(
  $('gameBoard'),
  graph,
  async (hexId) => {
    const node = graph.nodes[hexId];
    const meta = TERRAIN_META[node.terrain];

    if (!currentRoom || !pubState) {
      $('hexInfo').innerHTML = `<strong>${meta.label}</strong> (${meta.passable ? meta.cost + ' MP' : 'Cấm đi'}) | Cách Đích: ${node.distToFinish} ô.`;
      return;
    }

    // 1. Giai đoạn Chọn Ngược vị trí xuất phát
    if (pubState.status === 'draft') {
      const drafterId = toArray(pubState.draftOrder)[pubState.draftIdx];
      if (drafterId === myPlayerId && START_HEXES.includes(hexId)) {
        await pickStartHex(currentRoom, pubState, myPlayerId, hexId);
      }
      return;
    }

    // 2. Giai đoạn Bước 5: Chỉ di chuyển khi tới lượt mình & bấm vào ô viền xanh hợp lệ
    if (pubState.status === 'playing' && pubState.turn?.phase === 'STEP5_MOVE' && pubState.turn.playerId === myPlayerId) {
      const me = pubState.players?.[myPlayerId];
      const mp = calculateCurrentMp(pubState, graph);
      const extraCost = pubState.blizzardRoundsLeft > 0 ? 1 : 0;
      const { reachable } = getReachableHexes(graph, me.hexId, mp, {
        extraCost,
        flatCostOne: pubState.turn.flatCostOne
      });
      if (reachable.has(hexId)) {
        try {
          renderer.clearPathPreview();
          playMoveStep();
          await executeMove(currentRoom, pubState, graph, hexId);
        } catch (error) {
          alert(error?.message || 'Không thể thực hiện di chuyển. Hãy thử chọn ô bằng danh sách bên dưới.');
        }
        return;
      }
    }

    // Mặc định chỉ hiển thị thông tin ô (không tự ý di chuyển!)
    $('hexInfo').innerHTML = `
      <strong>${meta.label}</strong> (${meta.passable ? meta.cost + ' MP' : 'Cấm đi'})<br/>
      Mã ô: <code>${node.id}</code> | Cách Đích: <strong>${node.distToFinish === Infinity ? '—' : node.distToFinish + ' ô'}</strong>
    `;
  },
  (hexId) => handleHexHover(hexId),
  (hexId) => handleHexLeave(hexId)
);

// Bắt sự kiện chuyển sang Bước 5 mượt mà, phản hồi ngay lập tức
document.addEventListener('click', async (event) => {
  const button = event.target.closest('#btnToStep5');
  if (!button) return;

  event.preventDefault();
  event.stopPropagation();
  if (button.dataset.processing === 'true') return;

  button.dataset.processing = 'true';
  button.disabled = true;
  button.textContent = 'Đang sang Bước 5...';

  try {
    if (!currentRoom || !pubState) {
      throw new Error('Chưa đồng bộ được dữ liệu phòng. Hãy tải lại phòng rồi thử lại.');
    }
    if (pubState.turn?.phase !== 'STEP4_ACTION') {
      throw new Error(`Pha lượt hiện tại là "${pubState.turn?.phase || 'không xác định'}", không phải STEP4_ACTION.`);
    }

    const newState = await proceedToStep5(currentRoom, pubState, graph);
    if (newState) {
      pubState = normalizePublicState(newState);
      renderAll();
    }
  } catch (error) {
    console.error('[STEP4 → STEP5] Không thể chuyển bước:', error);
    button.disabled = false;
    button.dataset.processing = 'false';
    button.textContent = '▶ Sang Bước 5: Di chuyển';
    alert(error?.message || 'Không thể chuyển sang Bước 5.');
  }
});

let unsubPublic = null;
let unsubPrivate = null;
let unsubConnection = null;
let toastTimer = null;
let starfieldController = null;
let calloutCountdownTimer = null;
let calloutAutoResolving = false;
let autoBotEnabled = true;
let botTimer = null;
let botBusy = false;
let eventFlashTimer = null;
let prevStateSnap = null;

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

  // Tạm dừng vẽ starfield khi đã vào phòng để tối ưu tài nguyên máy
  if (starfieldController) starfieldController.pause();

  if (roomBadge) roomBadge.textContent = `Phòng: ${currentRoom}`;

  if (state.status === 'lobby') {
    // 2. Màn hình Phòng Chờ (Lobby)
    if (welcomeScreen) welcomeScreen.style.display = 'none';
    if (waitingScreen) waitingScreen.style.display = 'flex';
    if (gameLayout) gameLayout.style.display = 'none';
    if (topbar) topbar.style.display = 'none';
    if (roomInfoBar) roomInfoBar.style.display = 'none';
    renderWaitingRoom(state);
  } else {
    // 3. Màn hình Bản đồ & Trận đấu (draft | playing | finished)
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

  // 1. Render Cột Linh Thú Của Bạn & Kỹ Năng Ẩn
  const myCardEl = $('waitingMyZodiacCard');
  if (myCardEl) {
    if (me) {
      const emoji = ZODIAC_EMOJIS[me.zodiac] || '🐾';
      const zInfo = ZODIAC_DATA[me.zodiac];
      const seasonName = SEASON_NAMES[zInfo.season] || zInfo.season;
      const isPickA = privState.hiddenChoice === 'A';

      myCardEl.innerHTML = `
        <div class="my-zodiac-header">
          <div class="my-zodiac-avatar" style="background:${me.color}; box-shadow: 0 0 24px ${me.color}88;">
            ${renderZodiacAvatarHtml(me.zodiac)}
          </div>
          <div class="my-zodiac-title">
            <div class="my-zodiac-label">LINH THÚ ĐẠI DIỆN</div>
            <h3>${me.zodiac}</h3>
            <div class="my-zodiac-badges">
              <span class="zodiac-meta-pill">⏰ Giờ ${zInfo.hours[0]}h & ${zInfo.hours[1]}h</span>
              <span class="zodiac-meta-pill">Đắc địa: <strong>${seasonName}</strong></span>
            </div>
          </div>
        </div>

        <div class="skills-overview-frameless">
          <div class="skill-flow-item thien">
            <div class="skill-flow-tag">☀️ Thiên – ${zInfo.thien.name} <small>[${zInfo.thien.type}]</small></div>
            <div class="skill-flow-desc">${zInfo.thien.desc}</div>
          </div>
          <div class="skill-flow-item dia">
            <div class="skill-flow-tag">🌙 Địa – ${zInfo.dia.name} <small>[${zInfo.dia.type}]</small></div>
            <div class="skill-flow-desc">${zInfo.dia.desc}</div>
          </div>
        </div>

        <div class="secret-choice-frameless">
          <div class="secret-choice-header">
            <span>🔒 Lựa chọn Kỹ Năng Ẩn (Bí Mật)</span>
            <small>Chỉ riêng bạn thấy • Kích hoạt bất ngờ</small>
          </div>

          <div class="hidden-cards-row">
            <button id="waitingPickA" class="hidden-card-btn ${isPickA ? 'selected' : ''}">
              <div class="hidden-card-top">
                <span class="hidden-var-name">Biến thể A: ${zInfo.hiddenA.name}</span>
                ${isPickA ? '<span class="hidden-selected-badge">ĐANG CHỌN ✔</span>' : ''}
              </div>
              <div class="hidden-card-desc">${zInfo.hiddenA.desc}</div>
            </button>

            <button id="waitingPickB" class="hidden-card-btn ${!isPickA ? 'selected' : ''}">
              <div class="hidden-card-top">
                <span class="hidden-var-name">Biến thể B: ${zInfo.hiddenB.name}</span>
                ${!isPickA ? '<span class="hidden-selected-badge">ĐANG CHỌN ✔</span>' : ''}
              </div>
              <div class="hidden-card-desc">${zInfo.hiddenB.desc}</div>
            </button>
          </div>

          <div class="secret-riddle-quote">
            💡 <em>Câu đố khi kích hoạt: “${zInfo.riddle}”</em>
          </div>
        </div>
      `;

      $('waitingPickA')?.addEventListener('click', () => {
        setHiddenChoice(currentRoom, myPlayerId, 'A');
        privState.hiddenChoice = 'A';
        renderWaitingRoom(pubState);
      });
      $('waitingPickB')?.addEventListener('click', () => {
        setHiddenChoice(currentRoom, myPlayerId, 'B');
        privState.hiddenChoice = 'B';
        renderWaitingRoom(pubState);
      });
    } else {
      myCardEl.innerHTML = `<p style="color:rgba(255,255,255,0.6);padding:16px;">Đang kết nối dữ liệu người chơi...</p>`;
    }
  }

  // 2. Render Cột Danh Sách Người Chơi
  const rosterEl = $('waitingRosterList');
  if (rosterEl) {
    const ORDER_12 = ['Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi', 'Thân', 'Dậu', 'Tuất', 'Hợi'];
    const takenZodiacs = new Set(playerList.map((p) => p.zodiac));

    // Thanh điểm danh 12 con giáp (Zodiac Constellation Tracker)
    let dotsHtml = `<div class="zodiac-dots-tracker">`;
    ORDER_12.forEach((z) => {
      const isTaken = takenZodiacs.has(z);
      dotsHtml += `
        <div class="zodiac-dot-pill ${isTaken ? 'is-active' : ''}" title="${z}: ${isTaken ? 'Đã có người nhận' : 'Còn trống'}">
          <span class="dot-emoji">${renderZodiacAvatarHtml(z, 'dot-avatar-img')}</span>
          <span class="dot-name">${z}</span>
        </div>
      `;
    });
    dotsHtml += `</div>`;

    // Danh sách thẻ người chơi đã kết nối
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
              <span class="slot-zodiac-text">Linh thú: <strong>${p.zodiac}</strong></span>
            </div>
          </div>
        </div>
      `;
    });
    playersHtml += `</div>`;

    // Thay vì 11 ô vuông nét đứt lặp lại nhàm chán, hiển thị banner mời / slot sáng tạo
    const emptyCount = 12 - count;
    let inviteHtml = '';
    if (emptyCount > 0) {
      inviteHtml = `
        <div class="roster-empty-invite">
          <div class="invite-icon">✨</div>
          <div class="invite-content">
            <div class="invite-title">Còn <strong>${emptyCount} vị trí linh thú</strong> đang chờ</div>
            <div class="invite-sub">Chia sẻ mã <code class="invite-code">${currentRoom}</code> để bạn bè cùng so tài hoặc thêm Bot để bắt đầu ngay!</div>
          </div>
        </div>
      `;
    }

    rosterEl.innerHTML = dotsHtml + playersHtml + inviteHtml;
  }

  // 3. Render Thanh Thao Tác Phía Dưới (Host vs Guest)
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
      guestText.textContent = `Đang chờ Chủ phòng (${hostPlayer?.name || 'Chủ phòng'}) bấm Bắt đầu ván đấu... Hãy chuẩn bị sẵn sàng!`;
    }
  }
}

function clearTimersAndSubs() {
  if (unsubPublic) { unsubPublic(); unsubPublic = null; }
  if (unsubPrivate) { unsubPrivate(); unsubPrivate = null; }
  if (unsubConnection) { unsubConnection(); unsubConnection = null; }
  if (calloutCountdownTimer) { clearInterval(calloutCountdownTimer); calloutCountdownTimer = null; }
  if (botTimer) { clearTimeout(botTimer); botTimer = null; }
  if (eventFlashTimer) { clearTimeout(eventFlashTimer); eventFlashTimer = null; }
  calloutAutoResolving = false;
  botBusy = false;
  prevStateSnap = null;
  renderer.setPreviewClockHour(null);
}

async function handleLeaveRoom() {
  if (!currentRoom) return;
  const ok = confirm('Bạn có chắc chắn muốn rời phòng?');
  if (!ok) return;

  try {
    clearTimersAndSubs();
    await leaveRoom(currentRoom, myPlayerId);
  } catch (err) {
    console.warn('Lỗi khi rời phòng:', err);
  } finally {
    currentRoom = null;
    pubState = null;
    privState = { hiddenChoice: 'A', hand: [], peekedSecrets: [] };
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
    privState = data || { hiddenChoice: 'A', hand: [], peekedSecrets: [] };
    renderHand();
    renderActionPanel();
    if (pubState?.status === 'lobby') {
      renderWaitingRoom(pubState);
    }
  });
  unsubConnection = subscribeConnection((connected) => {
    firebaseConnected = connected;
    console.info('[Firebase] Realtime Database connected:', connected);
  });
}

function scheduleAutoBot() {
  if (botTimer) { clearTimeout(botTimer); botTimer = null; }
  if (!autoBotEnabled || !currentRoom || !pubState || pubState.hostId !== myPlayerId || botBusy) return;
  if (pubState.callout) return;

  const players = pubState.players || {};
  let needsBotAction = false;

  if (pubState.status === 'draft') {
    const drafterId = toArray(pubState.draftOrder)[pubState.draftIdx];
    needsBotAction = !!players[drafterId]?.isBot;
  } else if (pubState.pendingSkillChoice) {
    needsBotAction = !!players[pubState.pendingSkillChoice.playerId]?.isBot;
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
  }, 700);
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
  }, 3600);
}

function detectAudioAndBannerTriggers(state) {
  const snap = {
    room: currentRoom,
    clockHour: state.clockHour,
    phase: state.turn?.phase || null,
    lastEventId: state.lastEvent?.id || null,
    calloutAt: state.callout?.expiresAt || null,
    status: state.status
  };

  if (!prevStateSnap || prevStateSnap.room !== currentRoom) {
    prevStateSnap = snap;
    return;
  }

  if (snap.status === 'finished' && prevStateSnap.status !== 'finished') {
    const w = state.players?.[state.winnerId];
    playVictory();
    showEventFlashBanner(`🏆 ${w?.zodiac || ''} CHIẾN THẮNG!`, `${w?.name || ''} đã chạm tới Thiên Đình!`, 'victory');
  } else if (snap.lastEventId && snap.lastEventId !== prevStateSnap.lastEventId) {
    playSkillTrigger();
    showEventFlashBanner(`⚡ SỰ KIỆN: ${state.lastEvent.name}`, state.lastEvent.desc, 'event');
  } else if ((snap.phase === 'COMBAT_1V1' || snap.phase === 'COMBAT_MELEE') && snap.phase !== prevStateSnap.phase) {
    playCombatStart();
    if (snap.phase === 'COMBAT_MELEE') {
      showEventFlashBanner('⚔️ HỖN CHIẾN!', `${state.combat?.participants?.length || 3} linh thú đụng độ tại cùng 1 ô!`, 'combat');
    } else if (state.combat) {
      const a = state.players?.[state.combat.attackerId];
      const d = state.players?.[state.combat.defenderId];
      showEventFlashBanner('⚔️ GIAO CHIẾN 1v1!', `${a?.zodiac || ''} vs ${d?.zodiac || ''} (${state.combat.season})`, 'combat');
    }
  } else if (snap.calloutAt && snap.calloutAt !== prevStateSnap.calloutAt) {
    playCallOut();
    const owner = state.players?.[state.callout?.ownerId];
    showEventFlashBanner('👁️ KỸ NĂNG ẨN!', `${owner?.zodiac || ''} tuyên bố kích hoạt — 8s để Call Out!`, 'callout');
  } else if (snap.clockHour !== prevStateSnap.clockHour) {
    playClockTick();
  }

  prevStateSnap = snap;
}

function renderAll() {
  if (!pubState) return;

  // Cập nhật chế độ hiển thị màn hình (Lobby Waiting vs Map & Game Layout)
  updateScreenVisibility(pubState);
  detectAudioAndBannerTriggers(pubState);

  const players = pubState.players || {};
  const activeId = pubState.status === 'playing' ? pubState.turn?.playerId
                 : (pubState.status === 'draft' ? toArray(pubState.draftOrder)[pubState.draftIdx] : null);

  renderer.drawAllPawns(players, activeId);
  renderer.drawTraps(toArray(pubState.traps));
  renderer.setClockHour(pubState.clockHour || 3);

  const hr = pubState.clockHour || 3;
  const z = ZODIACS[(hr - 1) % 12];
  $('clockReadout').textContent = `Vòng ${pubState.round || 1} | ⏰ ${hr}h (${z} – ${hr <= 12 ? 'Thiên' : 'Địa'}) | Chiều: ${pubState.direction === -1 ? 'Ngược ↺' : 'Thuận ↻'}`;

  // Highlight bản đồ theo đúng pha
  const me = players[myPlayerId];
  let reachable = new Set();
  let challenge = new Set();
  let selectedHex = me?.hexId || null;

  if (pubState.status === 'draft') {
    const drafterId = toArray(pubState.draftOrder)[pubState.draftIdx];
    if (drafterId === myPlayerId) reachable = new Set(START_HEXES);
  } else if (pubState.status === 'playing' && me?.hexId) {
    challenge = getChallengeZone(graph, me.hexId);
    if (pubState.turn?.phase === 'STEP5_MOVE' && pubState.turn.playerId === myPlayerId) {
      const mp = calculateCurrentMp(pubState, graph);
      const extraCost = pubState.blizzardRoundsLeft > 0 ? 1 : 0;
      reachable = getReachableHexes(graph, me.hexId, mp, {
        extraCost,
        flatCostOne: pubState.turn.flatCostOne
      }).reachable;
    }
  }
  renderer.highlightHexes(selectedHex, reachable, challenge);

  renderPlayerList();
  renderActionPanel();
  renderHand();
  renderLogs();
  renderCalloutBanner();
  scheduleAutoBot();
}

function renderPlayerList() {
  const players = Object.values(pubState.players || {});
  players.sort((a, b) => {
    const da = a.hexId ? graph.nodes[a.hexId].distToFinish : 999;
    const db = b.hexId ? graph.nodes[b.hexId].distToFinish : 999;
    return da - db;
  });

  const activeId = pubState.turn?.playerId;
  $('playerList').innerHTML = players.map((p, idx) => {
    const dist = p.hexId ? graph.nodes[p.hexId].distToFinish : '—';
    const isMe = p.id === myPlayerId;
    const isTurn = pubState.status === 'playing' && p.id === activeId;
    const cd = p.cooldownTD > 0 ? '⏳Hồi chiêu' : '✅Sẵn sàng';
    const savedTag = p.savedSkill ? `<span class="badge-saved-skill" title="${p.savedSkill.desc}">💾 ${p.savedSkill.name}</span>` : '';
    const hiddenTag = p.hiddenRevealed ? `Ẩn ${p.revealedVariant}` : 'Ẩn: ?';
    return `
      <div class="player-row ${isTurn ? 'active-turn' : ''}">
        <div class="player-row-left">
          <span class="player-mini-avatar" style="border-color:${p.color};">${renderZodiacAvatarHtml(p.zodiac)}</span>
          <div>
            <strong style="color:${p.color}">#${idx + 1} ${p.zodiac}</strong> ${escapeHtml(p.name)} ${isMe ? '<b>(Bạn)</b>' : ''} ${isTurn ? '⭐' : ''}
            <div class="sub-meta">${cd} ${savedTag} | ${hiddenTag} | 🃏${p.handCount || 0}</div>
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

function renderActionPanel() {
  const panel = $('actionPanel');
  if (!pubState) return;
  renderer.setPreviewClockHour(null);
  const players = pubState.players || {};
  const me = players[myPlayerId];
  const isHost = pubState.hostId === myPlayerId;

  // 0. Màn hình kết thúc
  if (pubState.status === 'finished') {
    const w = players[pubState.winnerId];
    panel.innerHTML = `
      <div class="banner-win ${BOARD_IMG.VICTORY ? 'has-victory-art' : ''}" ${BOARD_IMG.VICTORY ? `style="background-image:linear-gradient(rgba(28,18,6,0.55),rgba(28,18,6,0.82)),url('${BOARD_IMG.VICTORY}');"` : ''}>
        <div class="winner-portrait">${w ? renderZodiacAvatarHtml(w.zodiac) : '🏆'}</div>
        <div>🏆 <strong>${w?.zodiac} (${escapeHtml(w?.name)})</strong> ĐÃ CHẠM TỚI THIÊN ĐÌNH VÀ CHIẾN THẮNG!</div>
      </div>
      ${isHost ? '<button id="btnRestartGame" class="btn-green" style="width:100%;margin-top:8px;">Chơi ván mới</button>' : ''}
    `;
    $('btnRestartGame')?.addEventListener('click', () => startGame(currentRoom, pubState));
    return;
  }

  // 1. Sảnh chờ (Lobby)
  if (pubState.status === 'lobby') {
    const zInfo = me ? ZODIAC_DATA[me.zodiac] : null;
    panel.innerHTML = `
      <p><strong>Sảnh chờ (${Object.keys(players).length}/12 người)</strong></p>
      ${zInfo ? `
        <div class="secret-box">
          <div>Con Giáp của bạn: <strong>${me.zodiac}</strong> (Giờ ${zInfo.hours[0]}h / ${zInfo.hours[1]}h)</div>
          <div style="margin:6px 0;font-size:0.82rem;">Chọn bí mật Kỹ năng Ẩn (chỉ mình bạn thấy):</div>
          <div class="btn-row">
            <button id="pickA" class="${privState.hiddenChoice === 'A' ? 'btn-active' : 'btn-muted'}">A: ${zInfo.hiddenA.name}</button>
            <button id="pickB" class="${privState.hiddenChoice === 'B' ? 'btn-active' : 'btn-muted'}">B: ${zInfo.hiddenB.name}</button>
          </div>
          <small style="display:block;margin-top:5px;color:#5d4037;">
            ${privState.hiddenChoice === 'A' ? zInfo.hiddenA.desc : zInfo.hiddenB.desc}
          </small>
        </div>
      ` : ''}
      ${isHost ? `
        <div class="btn-row" style="margin-top:10px;">
          <button id="btnAddBot" class="btn-muted">+ Thêm Bot Test</button>
          <button id="btnStartGame" class="btn-green">▶ Bắt đầu ván đấu</button>
        </div>
      ` : '<p style="margin-top:8px;font-style:italic;">Đang chờ chủ phòng bấm Bắt đầu...</p>'}
    `;
    $('pickA')?.addEventListener('click', () => setHiddenChoice(currentRoom, myPlayerId, 'A'));
    $('pickB')?.addEventListener('click', () => setHiddenChoice(currentRoom, myPlayerId, 'B'));
    $('btnAddBot')?.addEventListener('click', async () => {
      try { await addBotToRoom(currentRoom); } catch (e) { alert(e.message); }
    });
    $('btnStartGame')?.addEventListener('click', () => startGame(currentRoom, pubState));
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

  // 3. Đang chơi — 5 Bước lượt
  const turn = pubState.turn;
  const active = players[turn.playerId];
  const isMyTurn = turn.playerId === myPlayerId;
  const canBotAct = isHost && active?.isBot;

  let html = `<div class="turn-header">Lượt của: <strong style="color:${active.color}">${active.zodiac} (${escapeHtml(active.name)})</strong></div>`;
  if (pubState.lastEvent) {
    html += `<div class="event-pill">⚡ Sự kiện gần nhất: <strong>${pubState.lastEvent.name}</strong> — ${pubState.lastEvent.desc}</div>`;
  }

  // Ưu tiên 1: Quyết định kích hoạt giờ Con Giáp (luôn hiển thị cho chủ nhân dù không phải lượt của họ!)
  if (pubState.pendingSkillChoice) {
    const sc = pubState.pendingSkillChoice;
    if (sc.playerId === myPlayerId) {
      html += `
        <div class="skill-choice-box">
          <div class="skill-choice-header">
            🌟 <strong>GIỜ CON GIÁP CỦA BẠN: ${sc.zodiac} (${sc.isThien ? 'Thiên' : 'Địa'} – ${sc.name})</strong>
          </div>
          <div class="skill-choice-desc">${sc.desc} <span class="tag">${sc.type}</span></div>
          ${me?.savedSkill ? `<div class="warn-bar" style="margin:6px 0;">⚠️ Bạn đang giữ: <b>${me.savedSkill.name}</b> (${me.savedSkill.isThien ? 'Thiên' : 'Địa'}). Nếu giữ kỹ năng mới sẽ thay thế.</div>` : ''}
          <div class="btn-row" style="margin-top:8px;">
            <button id="btnUseSkillNow" class="btn-green">⚡ Sử dụng luôn bây giờ</button>
            <button id="btnSaveSkillLater" class="btn-gold">💾 Giữ lại cho vòng sau</button>
            ${me?.savedSkill ? '<button id="btnKeepOldSkill" class="btn-muted">❌ Giữ nguyên chiêu cũ</button>' : ''}
          </div>
        </div>
      `;
    } else {
      const scOwner = pubState.players[sc.playerId];
      html += `
        <div class="skill-choice-box waiting">
          ⏰ Kim dừng tại giờ <strong>${sc.zodiac} (${escapeHtml(scOwner?.name || 'Đối thủ')})</strong>:
          <b>${sc.name}</b> (${sc.isThien ? 'Thiên' : 'Địa'}).
          <br/>
          <em>Đang chờ ${sc.zodiac} chọn Sử dụng luôn hay Giữ lại cho vòng sau...</em>
          ${isHost && scOwner?.isBot ? '<button id="btnBotResolveSkill" class="btn-muted" style="margin-top:6px;width:100%;">🤖 Cho Bot chọn</button>' : ''}
        </div>
      `;
    }
    panel.innerHTML = html;
    $('btnUseSkillNow')?.addEventListener('click', async () => {
      try { await resolveSkillChoice(currentRoom, pubState, graph, 'USE'); } catch (e) { alert(e.message); }
    });
    $('btnSaveSkillLater')?.addEventListener('click', async () => {
      try { await resolveSkillChoice(currentRoom, pubState, graph, 'SAVE'); } catch (e) { alert(e.message); }
    });
    $('btnKeepOldSkill')?.addEventListener('click', async () => {
      try { await resolveSkillChoice(currentRoom, pubState, graph, 'KEEP_OLD'); } catch (e) { alert(e.message); }
    });
    $('btnBotResolveSkill')?.addEventListener('click', async () => {
      try {
        const scItem = pubState.pendingSkillChoice;
        if (!scItem) return;
        const choice = (scItem.type === 'Tự thân' && pubState.turn?.playerId !== scItem.playerId) ? 'SAVE' : 'USE';
        await resolveSkillChoice(currentRoom, pubState, graph, choice);
      } catch (e) { alert(e.message); }
    });
    return;
  }

  // Ưu tiên 2: Giao chiến 1v1 (luôn hiển thị cho cả 2 bên bất kể lượt ai hay đấu với Bot!)
  if (turn.phase === 'COMBAT_1V1' && pubState.combat) {
    const c = pubState.combat;
    const atk = players[c.attackerId], def = players[c.defenderId];
    const isAtk = myPlayerId === c.attackerId;
    const isDef = myPlayerId === c.defenderId;
    const inCombat = isAtk || isDef;
    const myReady = isAtk ? c.atkReady : (isDef ? c.defReady : false);
    const myBanned = isAtk ? c.atkBanCards : (isDef ? c.defBanCards : false);
    const bothReadyPending = !!(c.atkReady && c.defReady);
    const hasBotUnready = isHost && ((atk?.isBot && !c.atkReady) || (def?.isBot && !c.defReady) || bothReadyPending);

    html += `
      <div class="combat-box">
        <strong>⚔️ GIAO CHIẾN 1v1 (${c.season})</strong>
        <div class="combat-versus">
          <span><b>${atk?.zodiac}</b> (+${c.atkBonus}) ${c.atkReady ? '✅' : '⏳'} ${c.atkBanCards ? '🚫Thẻ' : ''}</span>
          <strong>VS</strong>
          <span><b>${def?.zodiac}</b> (+${c.defBonus}) ${c.defReady ? '✅' : '⏳'} ${c.defBanCards ? '🚫Thẻ' : ''}</span>
        </div>
        ${inCombat ? `
          ${c.peaceProposedBy && c.peaceProposedBy !== myPlayerId ? `
            <div class="peace-prompt">
              🕊️ <strong>${players[c.peaceProposedBy]?.zodiac}</strong> đề nghị <strong>HÒA BÌNH</strong>!
              <div class="btn-row" style="margin-top:6px;">
                <button id="btnPeace" class="btn-green">🕊️ Đồng ý Hòa bình</button>
                <button id="btnDeclinePeace" class="btn-muted">❌ Từ chối</button>
              </div>
            </div>
          ` : (c.peaceProposedBy === myPlayerId ? '<div class="peace-prompt">🕊️ Đã gửi đề nghị Hòa bình — đang chờ đối thủ...</div>' : '')}
          <div class="btn-row" style="margin-top:8px;">
            ${!myReady
              ? '<button id="btnCombatReady" class="btn-green">✅ Sẵn sàng & Tung 2d6</button>'
              : '<button class="btn-muted" disabled>⏳ Đã sẵn sàng — chờ đối thủ...</button>'}
            ${c.season !== 'THU' && !c.peaceProposedBy ? '<button id="btnPeace" class="btn-green">🕊️ Đề nghị Hòa bình</button>' : ''}
            <button id="btnYield" class="btn-muted">🏳️ Nhường</button>
            ${me && me.hiddenUses < 2 && me.cooldownHidden === 0 ? '<button id="btnUseHidden">👁️ Kỹ năng Ẩn</button>' : ''}
          </div>
          <small style="display:block;margin-top:5px;">
            ${myBanned ? '🚫 Bạn đang bị Răng Nanh Ngầm cấm dùng Thẻ Hỗ Trợ trận này.' : 'Có thể dùng lá <b>Vũ Khí Bí Mật (+3)</b> ở mục Thẻ trên tay trước khi bấm Sẵn sàng!'}
          </small>
        ` : '<p style="margin-top:6px;">Đang chờ 2 bên phân định Giao chiến...</p>'}
        ${hasBotUnready ? `<button id="btnBotStep" class="btn-muted" style="margin-top:6px;width:100%;">${bothReadyPending ? '⚔️ Phân định Giao chiến ngay' : '🤖 Cho Bot Sẵn sàng'}</button>` : ''}
      </div>
    `;
    panel.innerHTML = html;
    $('btnCombatReady')?.addEventListener('click', async () => { try { await combatSetReady(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); } });
    $('btnPeace')?.addEventListener('click', async () => { try { await combatPeace(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); } });
    $('btnDeclinePeace')?.addEventListener('click', async () => { try { await combatDeclinePeace(currentRoom, pubState, myPlayerId); } catch (e) { alert(e.message); } });
    $('btnYield')?.addEventListener('click', async () => { try { await combatYield(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); } });
    $('btnUseHidden')?.addEventListener('click', async () => { try { await declareHiddenSkill(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); } });
    $('btnBotStep')?.addEventListener('click', () => runBotStep(currentRoom, pubState, graph));
    return;
  }

  // Ưu tiên 3: Hỗn chiến
  if (turn.phase === 'COMBAT_MELEE' && pubState.combat) {
    html += `
      <div class="combat-box">
        <strong>⚔️ HỖN CHIẾN ${pubState.combat.participants.length} NGƯỜI!</strong>
        ${isMyTurn ? '<button id="btnMeleeRoll" style="width:100%;margin-top:8px;">🎲 Tung 2d6 Phân Định Hỗn Chiến</button>'
          : (canBotAct ? '<button id="btnBotStep" style="width:100%;margin-top:8px;">🤖 Cho Bot tung Hỗn chiến</button>' : '<p>Đang chờ phân định Hỗn chiến...</p>')}
      </div>
    `;
    panel.innerHTML = html;
    $('btnMeleeRoll')?.addEventListener('click', () => resolveCombatRoll(currentRoom, pubState, graph));
    $('btnBotStep')?.addEventListener('click', () => runBotStep(currentRoom, pubState, graph));
    return;
  }

  // Ưu tiên 4: Ô Lửa Mùa Hạ (người chơi chọn bỏ thẻ nào hoặc lùi lại 1 ô)
  if (turn.phase === 'STEP5_LAVA_CHOICE' && turn.pendingLava && isMyTurn) {
    const hand = toArray(privState.hand);
    html += `
      <div class="lava-choice-box">
        <strong>🔥 Ô LỬA MÙA HẠ!</strong>
        <p style="margin:4px 0 8px;font-size:0.82rem;">Chọn 1 Thẻ Hỗ Trợ để bỏ qua lửa, hoặc lùi lại 1 ô để giữ thẻ:</p>
        <div class="btn-row">
          ${hand.map((cid, idx) => `<button class="lava-drop-btn" data-idx="${idx}">${renderCardThumbHtml(cid, 'lava-card-thumb')} Bỏ ${SUPPORT_CARD_DEFS[cid]?.name || cid}</button>`).join('')}
          <button id="btnLavaPushBack" class="btn-muted">↩️ Lùi lại 1 ô (giữ thẻ)</button>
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

  // Ưu tiên 5: Bot đang giữ lượt
  if (canBotAct) {
    html += `
      <div class="btn-row" style="margin-top:8px;">
        <button id="btnToggleAutoBot" class="btn-muted">${autoBotEnabled ? '🤖 Auto-Bot: BẬT' : '⏸️ Auto-Bot: TẮT'}</button>
        <button id="btnBotStep" style="flex:1;background:#455a64;">🤖 Bước tiếp (${active.zodiac})</button>
      </div>
      ${me && me.hiddenUses < 2 && me.cooldownHidden === 0 ? '<button id="btnUseHidden" style="width:100%;margin-top:6px;">👁️ Kích hoạt Kỹ năng Ẩn ngoài lượt</button>' : ''}
    `;
    panel.innerHTML = html;
    $('btnToggleAutoBot')?.addEventListener('click', () => {
      autoBotEnabled = !autoBotEnabled;
      renderActionPanel();
      scheduleAutoBot();
    });
    $('btnBotStep')?.addEventListener('click', () => runBotStep(currentRoom, pubState, graph));
    $('btnUseHidden')?.addEventListener('click', async () => {
      try { await declareHiddenSkill(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); }
    });
    return;
  }

  // Ưu tiên 6: Đang chờ người chơi khác (vẫn cho phép bật Kỹ năng Ẩn ngoài lượt!)
  if (!isMyTurn) {
    html += `<p style="margin-top:8px;">Đang ở pha <strong>${phaseLabel(turn.phase)}</strong>. Chờ ${active.zodiac} thao tác...</p>`;
    if (me && me.hiddenUses < 2 && me.cooldownHidden === 0) {
      html += `<button id="btnUseHidden" style="width:100%;margin-top:8px;">👁️ Kích hoạt Kỹ năng Ẩn ngoài lượt</button>`;
    }
    panel.innerHTML = html;
    $('btnUseHidden')?.addEventListener('click', async () => {
      try { await declareHiddenSkill(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); }
    });
    return;
  }

  // ---- Bảng điều khiển riêng cho NGƯỜI ĐANG ĐI LƯỢT ----
  if (turn.phase === 'STEP1_ROLL') {
    html += `
      <p style="margin:6px 0;"><strong>Bước 1:</strong> Tung 3 viên xúc xắc dùng chung.</p>
      <button id="btnRollDice" class="btn-green" style="width:100%;font-size:1.02rem;padding:12px;font-weight:800;">🎲 Tung 3 Xúc Xắc (3d6)</button>
    `;
  } else if (turn.phase === 'STEP2_SPLIT') {
    const dice = toArray(turn.dice);
    if (selectedMoveDie < 0 || selectedMoveDie > 2) selectedMoveDie = 0;
    const moveIdx = selectedMoveDie;
    const clockIndices = [0, 1, 2].filter(i => i !== moveIdx);
    const cSum = (dice[clockIndices[0]] || 0) + (dice[clockIndices[1]] || 0);
    const mSum = dice[moveIdx] || 0;
    const hasFreeReroll = toArray(me.pendingSelf).includes('HOI_THIEN') && !turn.rerolledFree;

    const targetHour = ((pubState.clockHour - 1 + cSum) % 24) + 1;
    const targetZodiac = ZODIACS[(targetHour - 1) % 12];
    const targetIsThien = targetHour <= 12;
    const targetOwner = Object.values(players).find(p => p.zodiac === targetZodiac);
    const hasPair = dice.length >= 3 && (dice[0] === dice[1] || dice[1] === dice[2] || dice[0] === dice[2]);
    const isTriple = dice.length >= 3 && (dice[0] === dice[1] && dice[1] === dice[2]);
    renderer.setPreviewClockHour(targetHour);

    let forecastHtml = '';
    if (targetOwner) {
      const sk = targetIsThien ? ZODIAC_DATA[targetZodiac].thien : ZODIAC_DATA[targetZodiac].dia;
      const isMeOwner = targetOwner.id === myPlayerId;
      const onCd = targetOwner.cooldownTD > 0;
      forecastHtml = `
        <div class="clock-forecast-box ${onCd ? 'forecast-muted' : (isMeOwner ? 'forecast-self' : 'forecast-warn')}">
          <div class="forecast-title">
            🔮 <strong>Dự báo ${targetHour}h (${targetZodiac} – ${targetIsThien ? 'Thiên' : 'Địa'}):</strong>
            <span class="forecast-tag">${onCd ? '⏳ Đang hồi chiêu' : (isMeOwner ? '✨ Chiêu của BẠN!' : `⚠️ Cho ${escapeHtml(targetOwner.name)}`)}</span>
          </div>
          <div class="forecast-desc"><b>${sk.name}</b> [${sk.type}]: ${sk.desc}</div>
        </div>
      `;
    } else {
      forecastHtml = `
        <div class="clock-forecast-box forecast-empty">
          <div class="forecast-title">
            🔮 <strong>Dự báo ${targetHour}h (${targetZodiac} – Giờ Trống):</strong>
            <span class="forecast-tag">${pubState.roundEventTriggered ? '✨ Linh Khí (+1 MP / xoay ±1h)' : '⚡ Kích hoạt Thẻ Sự Kiện!'}</span>
          </div>
        </div>
      `;
    }

    const ngoPairHint = me?.zodiac === 'Ngọ' && (isTriple || hasPair)
      ? `<div class="forecast-ngo-pill">🐎 Ngọ có ${isTriple ? 'bộ ba (+5 MP)' : 'đôi (+3 MP)'} nếu kích hoạt Thiên Mã!</div>`
      : '';

    html += `
      <p style="margin:6px 0;"><strong>Bước 2:</strong> ${
        rerollMode
          ? 'Chọn 1–2 viên muốn <b>TUNG LẠI</b> rồi bấm xác nhận:'
          : 'Bấm chọn <b>1 viên Di chuyển (MP – xanh)</b>; 2 viên còn lại sẽ dùng để <b>Quay Kim Đồng Hồ (đỏ)</b>:'
      }</p>
      <div class="dice-row">
        ${dice.map((val, idx) => {
          const isMove = idx === moveIdx;
          const isReroll = rerollPickIndices.includes(idx);
          const cls = rerollMode ? (isReroll ? 'die-reroll' : '') : (isMove ? 'die-move' : 'die-clock');
          const label = rerollMode ? (isReroll ? 'Lại' : '') : (isMove ? '🏃 MP' : '⏰ Kim');
          return `<button class="die-btn ${cls}" data-idx="${idx}" title="${isMove ? 'Viên này dùng để Di chuyển' : 'Viên này dùng để Quay kim'}">${val}<small>${label}</small></button>`;
        }).join('')}
      </div>
      <div style="font-size:0.86rem;margin:8px 0;background:rgba(0,0,0,0.04);padding:8px 12px;border-radius:8px;border:1px solid rgba(0,0,0,0.08);line-height:1.5;">
        🏃 <strong>Di chuyển:</strong> <span style="color:#10b981;font-weight:800;font-size:0.95rem;">${mSum} MP</span> (Viên số ${moveIdx + 1}: ${mSum}) &nbsp;|&nbsp; ⏰ <strong>Quay kim:</strong> <span style="color:#ef4444;font-weight:800;font-size:0.95rem;">+${cSum}h</span> (Viên ${dice[clockIndices[0]]} + ${dice[clockIndices[1]]})
      </div>
      ${forecastHtml}
      ${ngoPairHint}
      ${rerollMode ? `
        <div class="btn-row">
          <button id="btnDoReroll" class="btn-green">Xác nhận tung lại</button>
          <button id="btnCancelReroll" class="btn-muted">Hủy</button>
        </div>
      ` : `
        <div class="btn-row">
          <button id="btnConfirmSplit" class="btn-green">✔ Xác nhận (Đi ${mSum} MP & Quay +${cSum}h)</button>
          ${hasFreeReroll ? '<button id="btnFreeReroll">🐷 Phúc Lộc (Tung lại)</button>' : ''}
        </div>
      `}
    `;
  } else if (turn.phase === 'STEP3_CLOCK') {
    const hr = pubState.clockHour;
    const z = ZODIACS[(hr - 1) % 12];
    html += `
      <p style="margin:6px 0;"><strong>Bước 3:</strong> Kim đã dừng tại <strong>${hr}h (${z} – ${hr <= 12 ? 'Thiên' : 'Địa'})</strong>.</p>
      <small style="display:block;margin-bottom:8px;">Nếu muốn dùng thẻ <b>Bẻ Kim Đồng Hồ</b>, hãy bấm ở mục Thẻ trên tay trước khi tiếp tục.</small>
      <button id="btnToStep4" class="btn-green" style="width:100%;">▶ Tiếp tục sang Bước 4 (Hiệu ứng giờ)</button>
    `;
  } else if (turn.phase === 'STEP4_ACTION') {
    html += `<p style="margin:6px 0;"><strong>Bước 4:</strong> Hiệu ứng giờ & Thẻ Hỗ Trợ (${turn.cardsUsed}/2 thẻ đã dùng).</p>`;
    if (turn.linhKhiPending) {
      html += `
        <div class="linhkhi-box">
          <strong>✨ Chọn Linh Khí Thời Gian:</strong>
          <div class="btn-row" style="margin-top:6px;">
            <button id="lkMp" class="btn-green">+1 MP</button>
            <button id="lkPlus">Kim +1h</button>
            <button id="lkMinus">Kim -1h</button>
          </div>
        </div>
      `;
    } else {
      html += `
        <div class="btn-row" style="margin-top:6px;">
          <button type="button" id="btnToStep5" class="btn-green">▶ Sang Bước 5: Di chuyển</button>
          ${me && me.hiddenUses < 2 && me.cooldownHidden === 0 ? '<button id="btnUseHidden">👁️ Dùng Kỹ năng Ẩn</button>' : ''}
          ${me?.savedSkill && me.cooldownTD === 0 ? `<button id="btnUseSavedSkillAction" class="btn-purple">⚡ Dùng Kỹ Năng Đã Giữ (${me.savedSkill.name})</button>` : ''}
        </div>
        <p id="step5Status" role="status" aria-live="polite" style="display:none;margin-top:8px;padding:7px 9px;border-radius:6px;font-size:0.8rem;line-height:1.35;"></p>
      `;
    }
  } else if (turn.phase === 'STEP5_MOVE') {
    const mp = calculateCurrentMp(pubState, graph);
    const extraCost = pubState.blizzardRoundsLeft > 0 ? 1 : 0;
    const { reachable, bestCost } = getReachableHexes(graph, me.hexId, mp, {
      extraCost,
      flatCostOne: turn.flatCostOne
    });
    const hasTyBurrow = toArray(me.pendingSelf).includes('Tý_DIA');
    const moveOptions = [...reachable]
      .map(hexId => {
        const node = graph.nodes[hexId];
        return { id: hexId, node, cost: bestCost[hexId] };
      })
      .sort((a, b) => a.node.distToFinish - b.node.distToFinish || a.cost - b.cost);

    const bestOption = moveOptions.length > 0 ? moveOptions[0] : null;
    const currentDist = graph.nodes[me.hexId]?.distToFinish ?? 999;
    const stationOptions = moveOptions.filter(o => o.node.terrain === 'station_sm' || o.node.terrain === 'station_big');

    html += `
      <div class="step5-banner">
        <div>
          <span class="mp-badge">🏃 ${mp} MP</span>
          <span style="font-size:0.8rem;color:#1b5e20;margin-left:6px;font-weight:600;">(${moveOptions.length} ô có thể đến)</span>
        </div>
        <small style="color:#5d4037;font-weight:600;">Cách Đích: <b>${currentDist === Infinity ? '—' : currentDist + ' ô'}</b></small>
      </div>

      <p style="margin:5px 0 8px;font-size:0.82rem;color:#3e2723;">
        👉 <strong>Bấm trực tiếp vào ô viền xanh phát sáng</strong> trên bản đồ để đi, hoặc bấm chọn nhanh:
      </p>

      ${hasTyBurrow ? `
        <button type="button" id="btnUseTyBurrow" class="btn-purple" style="width:100%;margin-bottom:6px;">
          🐀 Dùng Đào Hang (nhảy sau lưng đối thủ phía trước thay cho di chuyển)
        </button>
      ` : ''}

      ${bestOption && bestOption.node.distToFinish < currentDist ? `
        <button type="button" class="best-move-btn move-option-btn" data-hex-id="${bestOption.id}">
          <span>⭐ <b>Tiến gần Đích nhất:</b> ${TERRAIN_META[bestOption.node.terrain]?.label || bestOption.id}</span>
          <span>Tốn ${bestOption.cost} MP (cách ${bestOption.node.distToFinish} ô) ▶</span>
        </button>
      ` : ''}

      ${stationOptions.length > 0 ? `
        <div style="margin:6px 0 4px;font-size:0.8rem;font-weight:700;color:#e65100;">🎁 Trạm Rút Thẻ trong tầm đi:</div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px;">
          ${stationOptions.map(st => `
            <button type="button" class="station-move-btn move-option-btn" data-hex-id="${st.id}">
              ${st.node.terrain === 'station_big' ? '🎁 Trạm +2 Thẻ' : '🎁 Trạm +1 Thẻ'} (${st.cost} MP)
            </button>
          `).join('')}
        </div>
      ` : ''}

      <details class="move-fallback" ${moveOptions.length <= 6 ? 'open' : ''}>
        <summary>📋 Toàn bộ điểm đến hợp lệ (${moveOptions.length} ô)</summary>
        <div class="move-option-list">
          ${moveOptions.length ? moveOptions.map(option => {
            const meta = TERRAIN_META[option.node.terrain];
            const diff = currentDist - option.node.distToFinish;
            const diffText = diff > 0 ? `tiến +${diff} ô` : (diff === 0 ? 'ngang cự ly' : `lùi ${Math.abs(diff)} ô`);
            return `<button type="button" class="move-option-btn" data-hex-id="${option.id}">
              <div>
                <strong>${meta?.label || option.node.terrain}</strong>
                <small>${option.id} · Chi phí: <b>${option.cost} MP</b> (${diffText})</small>
              </div>
              <div style="text-align:right;">
                <span class="badge" style="background:#e0e0e0;color:#333;font-size:0.72rem;">Đích: ${option.node.distToFinish}</span>
              </div>
            </button>`;
          }).join('') : '<p class="move-empty">Không có ô nào hợp lệ để di chuyển. Bạn có thể chọn Đứng yên.</p>'}
        </div>
      </details>

      <div class="btn-row" style="margin-top:8px;">
        <button id="btnStayStill" class="btn-muted">Đứng yên (0 ô)</button>
        ${me && me.hiddenUses < 2 && me.cooldownHidden === 0 ? '<button id="btnUseHidden">👁️ Dùng Kỹ năng Ẩn</button>' : ''}
        ${me?.savedSkill && me.cooldownTD === 0 ? `<button id="btnUseSavedSkillAction" class="btn-purple">⚡ Dùng Kỹ Năng Đã Giữ (${me.savedSkill.name})</button>` : ''}
      </div>
    `;
  } else if (turn.phase === 'COMBAT_CHOOSE') {
    html += `<p style="margin:6px 0;"><strong>Chọn 1 đối thủ để Giao chiến 1v1:</strong></p><div class="btn-row">`;
    for (const tid of toArray(turn.combatTargets)) {
      const t = players[tid];
      html += `<button class="pick-target-btn" data-tid="${tid}">⚔️ Đánh ${t.zodiac} (${escapeHtml(t.name)})</button>`;
    }
    html += `</div>`;
  }

  panel.innerHTML = html;

  $('btnUseTyBurrow')?.addEventListener('click', async () => {
    try {
      playSkillTrigger();
      await useTyBurrowMove(currentRoom, pubState, graph, myPlayerId);
    } catch (e) { alert(e.message); }
  });
  $('btnUseSavedSkillAction')?.addEventListener('click', async () => {
    try {
      playSkillTrigger();
      await useSavedSkill(currentRoom, pubState, graph, myPlayerId);
    } catch (e) { alert(e.message); }
  });

  const onRollDice = () => {
    playDiceRoll();
    rollThreeDice(currentRoom, pubState);
  };
  $('btnRollDice')?.addEventListener('click', onRollDice);
  $('btnRoll4d6')?.addEventListener('click', onRollDice);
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
  $('btnFreeReroll')?.addEventListener('click', () => {
    rerollMode = { type: 'SKILL' };
    rerollPickIndices = [];
    renderActionPanel();
  });
  $('btnCancelReroll')?.addEventListener('click', () => {
    rerollMode = null;
    rerollPickIndices = [];
    renderActionPanel();
  });
  $('btnDoReroll')?.addEventListener('click', async () => {
    if (rerollPickIndices.length === 0) return alert('Chọn ít nhất 1 viên xúc xắc!');
    const mode = rerollMode;
    const picks = [...rerollPickIndices];
    rerollMode = null;
    rerollPickIndices = [];
    try {
      playDiceRoll();
      await rerollSelectedDice(currentRoom, pubState, picks, mode.type === 'SKILL', mode.cardIndex);
    } catch (e) { alert(e.message); }
  });
  $('btnConfirmSplit')?.addEventListener('click', () => {
    const clockIndices = [0, 1, 2].filter(i => i !== selectedMoveDie);
    if (clockIndices.length !== 2) return alert('Hãy chọn đúng 1 viên cho Di chuyển và 2 viên cho Quay Kim!');
    renderer.setPreviewClockHour(null);
    confirmDiceSplit(currentRoom, pubState, clockIndices);
  });
  $('btnToStep4')?.addEventListener('click', () => proceedToStep4(currentRoom, pubState, graph));
  $('lkMp')?.addEventListener('click', () => chooseLinhKhi(currentRoom, pubState, 'MP'));
  $('lkPlus')?.addEventListener('click', () => chooseLinhKhi(currentRoom, pubState, 'CLOCK_PLUS'));
  $('lkMinus')?.addEventListener('click', () => chooseLinhKhi(currentRoom, pubState, 'CLOCK_MINUS'));
  $('btnStayStill')?.addEventListener('click', async () => {
    try {
      await executeMove(currentRoom, pubState, graph, me.hexId);
    } catch (error) {
      alert(error?.message || 'Không thể kết thúc bước di chuyển.');
    }
  });
  document.querySelectorAll('.move-option-btn').forEach(btn => {
    const targetHexId = btn.dataset.hexId;
    btn.addEventListener('mouseenter', () => {
      const me = pubState?.players?.[myPlayerId];
      if (me?.hexId && targetHexId) {
        const mp = calculateCurrentMp(pubState, graph);
        const { pathByHex } = getReachableHexes(graph, me.hexId, mp, {
          extraCost: pubState.blizzardRoundsLeft > 0 ? 1 : 0,
          flatCostOne: pubState.turn?.flatCostOne
        });
        const path = pathByHex[targetHexId] || [];
        renderer.showPathPreview([me.hexId, ...path]);
      }
    });
    btn.addEventListener('mouseleave', () => {
      renderer.clearPathPreview();
    });
    btn.addEventListener('click', async () => {
      try {
        renderer.clearPathPreview();
        playMoveStep();
        await executeMove(currentRoom, pubState, graph, targetHexId);
      } catch (error) {
        alert(error?.message || 'Không thể di chuyển tới ô đã chọn.');
      }
    });
  });
  $('btnUseHidden')?.addEventListener('click', async () => {
    try { await declareHiddenSkill(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); }
  });
  document.querySelectorAll('.pick-target-btn').forEach(btn => {
    btn.addEventListener('click', () => chooseCombatTarget(currentRoom, pubState, graph, btn.dataset.tid));
  });
}

function openTargetPickerModal({ title, subtitle, targets, meHexId }) {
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

function renderHand() {
  const handEl = $('handPanel');
  if (!pubState || !myPlayerId) return;
  const hand = toArray(privState.hand);
  const peeked = toArray(privState.peekedSecrets);
  const me = pubState.players?.[myPlayerId];
  const turn = pubState.turn;
  const isMyTurn = turn?.playerId === myPlayerId;
  const in1v1Combat = pubState.combat?.type === '1V1'
    && (pubState.combat.attackerId === myPlayerId || pubState.combat.defenderId === myPlayerId);
  const myCombatCardsBanned = in1v1Combat && (
    (pubState.combat.attackerId === myPlayerId && pubState.combat.atkBanCards)
    || (pubState.combat.defenderId === myPlayerId && pubState.combat.defBanCards)
  );

  let peekedHtml = '';
  if (peeked.length > 0) {
    peekedHtml = `
      <div class="peeked-secrets-box">
        <div style="font-size:0.74rem;font-weight:800;color:#4a148c;">☀️ THÔNG TIN SOI KÍN (RIÊNG BẠN THẤY)</div>
        ${peeked.map(s => `<div>• <strong>${s.targetZodiac}</strong> (${escapeHtml(s.targetName)}): Biến thể <b>${s.hiddenChoice}</b></div>`).join('')}
      </div>
    `;
  }

  let savedSkillHtml = '';
  if (me?.savedSkill) {
    savedSkillHtml = `
      <div class="saved-skill-card">
        <div style="flex:1;">
          <div style="font-size:0.75rem;font-weight:700;color:#512da8;">💾 KỸ NĂNG THIÊN/ĐỊA ĐANG GIỮ</div>
          <strong>${me.savedSkill.name}</strong> <span class="tag" style="background:#ede7f6;color:#4a148c;font-weight:700;">${me.savedSkill.isThien ? 'Thiên' : 'Địa'}</span>
          <div class="card-desc">${me.savedSkill.desc}</div>
        </div>
        <div class="card-actions">
          ${isMyTurn && (turn?.phase === 'STEP4_ACTION' || turn?.phase === 'STEP5_MOVE') && me.cooldownTD === 0
            ? `<button id="btnUseSavedSkillHand" class="btn-purple" style="padding:5px 9px;">Kích hoạt</button>`
            : `<button class="card-use-btn btn-muted" disabled title="${me.cooldownTD > 0 ? 'Kỹ năng đang hồi chiêu' : (isMyTurn ? 'Dùng ở Bước 4 hoặc Bước 5' : 'Dùng khi đến lượt bạn')}">${me.cooldownTD > 0 ? 'Hồi chiêu' : (isMyTurn ? 'Bước 4/5' : 'Chờ lượt')}</button>`
          }
        </div>
      </div>
    `;
  }

  if (hand.length === 0) {
    handEl.innerHTML = peekedHtml + savedSkillHtml + '<small style="color:#6d4c41;">Chưa có Thẻ Hỗ Trợ trên tay (đi qua Trạm +1 / +2 Thẻ để rút).</small>';
    $('btnUseSavedSkillHand')?.addEventListener('click', async () => {
      try { await useSavedSkill(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); }
    });
    return;
  }

  let overWarn = hand.length > 4 ? '<div class="warn-bar">⚠️ Bạn đang cầm quá 4 thẻ! Hãy bấm nút 🗑️ bỏ bớt cho còn 4 lá.</div>' : '';
  const cardsHtml = hand.map((cardId, idx) => {
    const def = SUPPORT_CARD_DEFS[cardId];
    if (!def) return '';
    let actionBtn = '';
    const isActionCard = ['THAN_HANH', 'GIO_MUA', 'HOI_SINH', 'DICH_CHUYEN', 'CAM_BAY', 'KHOA_CHIEU', 'DOAT_BAO'].includes(cardId)
      || ['STEP4', 'STEP5', 'ACTION'].includes(def.timing);

    if (isMyTurn) {
      if (isActionCard) {
        if (turn?.phase === 'STEP4_ACTION' || turn?.phase === 'STEP5_MOVE') {
          if (turn.cardsUsed >= 2) {
            actionBtn = `<button class="card-use-btn btn-muted" disabled title="Đã dùng tối đa 2 thẻ lượt này">Đã dùng 2 thẻ</button>`;
          } else {
            actionBtn = `<button class="card-use-btn" data-act="NORMAL" data-idx="${idx}">Dùng</button>`;
          }
        } else {
          actionBtn = `<button class="card-use-btn btn-muted" disabled title="Dùng ở Bước 4 (Hành động) hoặc Bước 5 (Di chuyển)">Bước 4/5</button>`;
        }
      } else if (cardId === 'DOI_VAN') {
        if (turn?.phase === 'STEP2_SPLIT') {
          actionBtn = `<button class="card-use-btn" data-act="DOI_VAN" data-idx="${idx}">Dùng</button>`;
        } else {
          actionBtn = `<button class="card-use-btn btn-muted" disabled title="Dùng ở Bước 2 để gieo lại xúc xắc">Bước 2</button>`;
        }
      } else if (cardId === 'BE_KIM') {
        if (turn?.phase === 'STEP3_CLOCK') {
          actionBtn = `<button class="card-use-btn" data-act="BE_KIM_P" data-idx="${idx}">+1h</button><button class="card-use-btn" data-act="BE_KIM_M" data-idx="${idx}">-1h</button>`;
        } else {
          actionBtn = `<button class="card-use-btn btn-muted" disabled title="Dùng ở Bước 3 khi kim dừng">Bước 3</button>`;
        }
      } else if (cardId === 'VU_KHI') {
        if (in1v1Combat) {
          actionBtn = myCombatCardsBanned
            ? `<button class="card-use-btn btn-muted" disabled title="Bị Răng Nanh Ngầm cấm thẻ">Cấm thẻ</button>`
            : `<button class="card-use-btn" data-act="VU_KHI" data-idx="${idx}">+3 Điểm</button>`;
        } else {
          actionBtn = `<button class="card-use-btn btn-muted" disabled title="Dùng khi tham gia giao chiến 1v1">Khi giao chiến</button>`;
        }
      } else if (cardId === 'HO_THAN') {
        actionBtn = `<span class="tag-passive" title="Tự động kích hoạt khi bạn nhận sát thương">🛡️ Tự kích hoạt</span>`;
      } else if (cardId === 'SUONG_MU') {
        actionBtn = `<span class="tag-passive" title="Tự động kích hoạt khi bị Call Out">🌫️ Tự kích hoạt</span>`;
      }
    } else {
      // Không phải lượt của mình
      if (cardId === 'VU_KHI' && in1v1Combat) {
        actionBtn = myCombatCardsBanned
          ? `<button class="card-use-btn btn-muted" disabled title="Bị Răng Nanh Ngầm cấm thẻ">Cấm thẻ</button>`
          : `<button class="card-use-btn" data-act="VU_KHI" data-idx="${idx}">+3 Điểm</button>`;
      } else if (cardId === 'HO_THAN') {
        actionBtn = `<span class="tag-passive" title="Tự động kích hoạt khi bạn nhận sát thương">🛡️ Tự kích hoạt</span>`;
      } else if (cardId === 'SUONG_MU') {
        actionBtn = `<span class="tag-passive" title="Tự động kích hoạt khi bị Call Out">🌫️ Tự kích hoạt</span>`;
      } else {
        actionBtn = `<button class="card-use-btn btn-muted" disabled title="Chỉ dùng khi đến lượt của bạn">Chờ lượt</button>`;
      }
    }

    const tagLabel = isActionCard ? 'Bước 4/5' : def.timing;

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

  handEl.innerHTML = peekedHtml + savedSkillHtml + overWarn + cardsHtml;

  $('btnUseSavedSkillHand')?.addEventListener('click', async () => {
    try { await useSavedSkill(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); }
  });

  handEl.querySelectorAll('.card-use-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.idx);
      const act = btn.dataset.act;
      try {
        if (act === 'DOI_VAN') {
          rerollMode = { type: 'CARD', cardIndex: idx };
          rerollPickIndices = [];
          renderActionPanel();
        } else if (act === 'BE_KIM_P') {
          playCardPlay();
          await bendClockCard(currentRoom, pubState, 1, idx);
        } else if (act === 'BE_KIM_M') {
          playCardPlay();
          await bendClockCard(currentRoom, pubState, -1, idx);
        } else if (act === 'VU_KHI') {
          playCardPlay();
          await useCombatWeaponCard(currentRoom, pubState, myPlayerId, idx);
        } else if (act === 'NORMAL') {
          const cardId = hand[idx];
          if (cardId === 'DICH_CHUYEN') {
            const others = Object.values(pubState.players).filter(o => o.id !== myPlayerId && !o.statusFlags?.immuneUntilNextTurn);
            const valid = others.filter(o => getHexDistance(graph, me.hexId, o.hexId) <= 3);
            if (valid.length === 0) {
              alert('Không có đối thủ nào trong phạm vi 3 ô để hoán đổi vị trí!');
              return;
            }
            const targetId = valid.length === 1
              ? valid[0].id
              : await openTargetPickerModal({
                  title: '🌀 Dịch Chuyển Ngắn',
                  subtitle: 'Chọn đối thủ trong phạm vi 3 ô để hoán đổi vị trí:',
                  targets: valid,
                  meHexId: me.hexId
                });
            if (!targetId) return;
            playCardPlay();
            await playSupportCard(currentRoom, pubState, graph, myPlayerId, idx, targetId);
          } else if (cardId === 'KHOA_CHIEU') {
            const others = Object.values(pubState.players).filter(o => o.id !== myPlayerId && !o.statusFlags?.immuneUntilNextTurn);
            if (others.length === 0) {
              alert('Không có đối thủ hợp lệ để khóa chiêu!');
              return;
            }
            const targetId = others.length === 1
              ? others[0].id
              : await openTargetPickerModal({
                  title: '🔒 Khóa Chiêu',
                  subtitle: 'Chọn đối thủ để khóa hồi chiêu Thiên/Địa thêm 1 vòng:',
                  targets: others,
                  meHexId: me.hexId
                });
            if (!targetId) return;
            playCardPlay();
            await playSupportCard(currentRoom, pubState, graph, myPlayerId, idx, targetId);
          } else if (cardId === 'DOAT_BAO') {
            const mySeason = graph.nodes[me.hexId]?.season;
            const others = Object.values(pubState.players).filter(o => o.id !== myPlayerId && !o.statusFlags?.immuneUntilNextTurn);
            const valid = others.filter(o => graph.nodes[o.hexId]?.season === mySeason && o.handCount > 0);
            if (valid.length === 0) {
              alert('Không có đối thủ nào cùng Mùa đang cầm thẻ để cướp!');
              return;
            }
            const targetId = valid.length === 1
              ? valid[0].id
              : await openTargetPickerModal({
                  title: '🧤 Đoạt Bảo',
                  subtitle: 'Chọn đối thủ cùng Mùa để cướp ngẫu nhiên 1 Thẻ Hỗ Trợ:',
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

function renderCalloutBanner() {
  const box = $('calloutBanner');
  if (calloutCountdownTimer) {
    clearInterval(calloutCountdownTimer);
    calloutCountdownTimer = null;
  }
  if (!pubState?.callout) {
    box.style.display = 'none';
    calloutAutoResolving = false;
    return;
  }
  const c = pubState.callout;
  const owner = pubState.players[c.ownerId];
  const me = pubState.players[myPlayerId];
  const isOwner = myPlayerId === c.ownerId;
  const canCall = me && !isOwner && me.hp >= 2;
  const zInfo = ZODIAC_DATA[owner.zodiac];
  const secsLeft = Math.max(0, Math.ceil(((c.expiresAt || Date.now()) - Date.now()) / 1000));

  box.style.display = 'block';
  box.innerHTML = `
    <div class="callout-header-row">
      <span class="callout-owner-avatar">${renderZodiacAvatarHtml(owner.zodiac)}</span>
      <strong>👁️ ${owner.zodiac} (${escapeHtml(owner.name)}) kích hoạt Kỹ năng Ẩn!</strong>
      <span class="callout-timer">⏱️ Còn <b id="calloutTimerText">${secsLeft}</b>s</span>
    </div>
    <div style="font-size:0.83rem;margin:4px 0;"><em>${zInfo.riddle}</em></div>
    <div style="font-size:0.8rem;">A: ${zInfo.hiddenA.name} | B: ${zInfo.hiddenB.name}</div>
    <div class="btn-row" style="margin-top:8px;justify-content:center;">
      ${canCall ? `
        <button id="btnCallA">🚨 Call Out: A</button>
        <button id="btnCallB">🚨 Call Out: B</button>
      ` : ''}
      ${!isOwner
        ? '<button id="btnSkipCall" class="btn-muted">Không Call Out → Cho kích hoạt</button>'
        : '<small style="color:#ffe082;">⏳ Đang chờ đối thủ quyết định Call Out...</small>'}
    </div>
  `;
  $('btnCallA')?.addEventListener('click', () => submitCallOut(currentRoom, pubState, graph, myPlayerId, 'A'));
  $('btnCallB')?.addEventListener('click', () => submitCallOut(currentRoom, pubState, graph, myPlayerId, 'B'));
  $('btnSkipCall')?.addEventListener('click', async () => {
    try { await resolveCallOutNoCaller(currentRoom, pubState, graph, myPlayerId); } catch (e) { alert(e.message); }
  });

  calloutCountdownTimer = setInterval(async () => {
    if (!pubState?.callout || !currentRoom) {
      clearInterval(calloutCountdownTimer);
      calloutCountdownTimer = null;
      return;
    }
    const remMs = (pubState.callout.expiresAt || 0) - Date.now();
    const timerEl = $('calloutTimerText');
    if (timerEl) timerEl.textContent = String(Math.max(0, Math.ceil(remMs / 1000)));
    if (remMs <= 0 && !calloutAutoResolving && (myPlayerId === pubState.callout.ownerId || myPlayerId === pubState.hostId)) {
      calloutAutoResolving = true;
      clearInterval(calloutCountdownTimer);
      calloutCountdownTimer = null;
      try {
        await resolveCallOutNoCaller(currentRoom, pubState, graph, myPlayerId);
      } catch (err) {
        console.warn('[CallOut] Auto-resolve failed:', err);
        calloutAutoResolving = false;
      }
    }
  }, 250);
}

function renderLogs() {
  const logs = toArray(pubState.logs);
  $('logPanel').innerHTML = logs.slice(0, 14).map(l => `<div class="log-line">${l}</div>`).join('');
}

function phaseLabel(ph) {
  const map = {
    STEP1_ROLL: 'Bước 1 (Tung 3d6)',
    STEP2_SPLIT: 'Bước 2 (Chia xúc xắc)',
    STEP3_CLOCK: 'Bước 3 (Quay đồng hồ)',
    STEP4_ACTION: 'Bước 4 (Kỹ năng & Thẻ)',
    STEP5_MOVE: 'Bước 5 (Di chuyển)',
    STEP5_LAVA_CHOICE: 'Bước 5 (Chọn xử lý Ô Lửa)',
    COMBAT_CHOOSE: 'Chọn mục tiêu Giao chiến',
    COMBAT_1V1: 'Giao chiến 1v1',
    COMBAT_MELEE: 'Hỗn chiến'
  };
  return map[ph] || ph;
}

// Modal Bảng tra cứu 12 Con Giáp công khai
function buildGuideModal() {
  $('guideBody').innerHTML = ZODIACS.map(z => {
    const d = ZODIAC_DATA[z];
    return `
      <div class="guide-item">
        <div class="guide-item-head">
          <span class="guide-avatar">${renderZodiacAvatarHtml(z)}</span>
          <h4>${z} (Giờ ${d.hours[0]}h / ${d.hours[1]}h – Đắc địa: ${d.season})</h4>
        </div>
        <div><b>Thiên – ${d.thien.name}</b> [${d.thien.type}]: ${d.thien.desc}</div>
        <div><b>Địa – ${d.dia.name}</b> [${d.dia.type}]: ${d.dia.desc}</div>
        <div style="color:#6a1b9a;margin-top:3px;"><b>Ẩn A – ${d.hiddenA.name}:</b> ${d.hiddenA.desc}</div>
        <div style="color:#00695c;"><b>Ẩn B – ${d.hiddenB.name}:</b> ${d.hiddenB.desc}</div>
      </div>
    `;
  }).join('');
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

// 1. Thao tác Màn hình Chào (Welcome Screen)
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
  if (!code) {
    alert('Vui lòng nhập mã phòng 4 ký tự!');
    return;
  }
  localStorage.setItem('zodiac_player_name', name);
  try {
    const { roomCode, playerId } = await joinRoom(code, name);
    enterRoom(roomCode, playerId);
  } catch (e) {
    alert(e.message);
  }
});

$('welcomeRoomCode')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    $('btnWelcomeJoin')?.click();
  }
});

$('welcomePlayerName')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    if ($('welcomeRoomCode')?.value.trim()) {
      $('btnWelcomeJoin')?.click();
    } else {
      $('btnWelcomeCreate')?.click();
    }
  }
});

$('btnWelcomeGuide')?.addEventListener('click', () => {
  $('guideModal').style.display = 'flex';
});

// 2. Thao tác Màn hình Phòng Chờ (Lobby Waiting Screen)
$('btnCopyRoomCode')?.addEventListener('click', async () => {
  if (!currentRoom) return;
  try {
    await navigator.clipboard.writeText(currentRoom);
    showToast(`📋 Đã sao chép mã phòng: ${currentRoom}`);
  } catch (err) {
    prompt('Mã phòng của bạn (hãy nhấn Ctrl+C để sao chép):', currentRoom);
  }
});

$('btnWaitingGuide')?.addEventListener('click', () => {
  $('guideModal').style.display = 'flex';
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

// 3. Tương thích ngược với thanh lobby cũ nếu dùng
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

$('btnOpenGuide')?.addEventListener('click', () => { $('guideModal').style.display = 'flex'; });
$('btnCloseGuide')?.addEventListener('click', () => { $('guideModal').style.display = 'none'; });

// Nút âm thanh, phóng to/thu nhỏ bản đồ & chú giải địa hình
function syncSfxButton() {
  const btn = $('btnToggleSfx');
  if (!btn) return;
  const muted = isSfxMuted();
  btn.textContent = muted ? '🔇 Tắt tiếng' : '🔊 Âm thanh';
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
  if (!drawer) return;
  drawer.style.display = drawer.style.display === 'none' ? 'block' : 'none';
});
$('btnCloseLegend')?.addEventListener('click', () => {
  const drawer = $('boardLegendDrawer');
  if (drawer) drawer.style.display = 'none';
});

// Khôi phục tên đã lưu từ lần chơi trước
const savedPlayerName = localStorage.getItem('zodiac_player_name') || '';
if (savedPlayerName) {
  if ($('welcomePlayerName')) $('welcomePlayerName').value = savedPlayerName;
  if ($('playerNameInput')) $('playerNameInput').value = savedPlayerName;
}

buildGuideModal();
enhanceWelcomeZodiacOrbit();

// Khởi tạo hiệu ứng nền vũ trụ Thời Không cho trang đầu (Starfield Warp Speed)
starfieldController = initStarfield('welcomeScreen', 'starfieldCanvas');

// Khởi tạo màn hình: Khi chưa vào phòng thì ẩn bản đồ và hiện màn hình Chào
updateScreenVisibility(null);

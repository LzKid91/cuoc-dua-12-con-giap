export const SUPPORT_CARD_DEFS = {
  DOI_VAN:     { id: 'DOI_VAN',     name: 'Đổi Vận',          count: 10, timing: 'STEP1',    desc: 'Tung lại tối đa 2 viên xúc xắc vừa gieo ở Bước 1.' },
  BE_KIM:      { id: 'BE_KIM',      name: 'Bẻ Kim Đồng Hồ',   count: 8,  timing: 'STEP2',    desc: 'Cộng hoặc trừ 1 vạch giờ ngay trước khi chốt Giờ Đồng Hồ.' },
  THAN_HANH:   { id: 'THAN_HANH',   name: 'Thần Hành Phù',    count: 10, timing: 'ACTION',   desc: 'Cộng +3 bước di chuyển trong lượt này (Bước 3).' },
  GIO_MUA:     { id: 'GIO_MUA',     name: 'Gió Mùa',          count: 8,  timing: 'ACTION',   desc: 'Lượt này Rừng Phong, Tuyết Dày, Cầu Dài chỉ tốn 1 bước và đi qua Ô Lửa miễn phí.' },
  VU_KHI:      { id: 'VU_KHI',      name: 'Vũ Khí Bí Mật',    count: 8,  timing: 'COMBAT',   desc: 'Cộng +3 điểm khi tung 2d6 Giao chiến 1v1.' },
  HO_THAN:     { id: 'HO_THAN',     name: 'Hộ Thân Phù',      count: 6,  timing: 'REACTION', desc: 'Tự động chặn 1 lần mất Mệnh Bài (từ Giao chiến hoặc Bẫy).' },
  CAM_BAY:     { id: 'CAM_BAY',     name: 'Cạm Bẫy Gai',      count: 6,  timing: 'ACTION',   desc: 'Đặt 1 token Bẫy tại ô đang đứng; đối thủ dẫm phải bị dừng bước và rơi 1 thẻ.' },
  DICH_CHUYEN: { id: 'DICH_CHUYEN', name: 'Hoán Đổi Ngắn',    count: 6,  timing: 'ACTION',   desc: 'Đổi vị trí với 1 đối thủ trong tầm 3 ô (không đổi người đang Miễn Chiến).' }
};

export const SECRET_CARD_DEFS = {
  AM_CHIEU: {
    id: 'AM_CHIEU',
    name: 'Ám Chiêu',
    emoji: '⚔️',
    contexts: ['COMBAT'],
    desc: 'Khi Giao chiến: Cộng +4 điểm chiến đấu; nếu thắng cướp thêm 1 Thẻ Hỗ Trợ.'
  },
  PHAN_DON: {
    id: 'PHAN_DON',
    name: 'Phản Đòn',
    emoji: '🛡️',
    contexts: ['COMBAT'],
    desc: 'Khi Giao chiến: Nếu trận này bạn thua, không mất Mệnh Bài và hất kẻ thắng lùi 2 ô.'
  },
  KIM_THIEN: {
    id: 'KIM_THIEN',
    name: 'Kim Thiền',
    emoji: '🐇',
    contexts: ['COMBAT', 'MOVE'],
    desc: 'Khi Giao chiến hoặc Bước 3: Hủy giao chiến (nếu có) và lập tức nhảy tiến +2 ô.'
  },
  HOAN_ANH: {
    id: 'HOAN_ANH',
    name: 'Hoán Ảnh',
    emoji: '🌀',
    contexts: ['COMBAT', 'MOVE'],
    desc: 'Khi Giao chiến hoặc Bước 3: Hủy giao chiến (nếu có) và đổi chỗ với 1 người trong 4 ô (hoặc tự tiến +2 ô).'
  }
};

export function createShuffledSupportDeck() {
  const deck = [];
  for (const def of Object.values(SUPPORT_CARD_DEFS)) {
    for (let i = 0; i < def.count; i++) deck.push(def.id);
  }
  return shuffle(deck);
}

export function createShuffledSecretDeck() {
  const deck = [];
  for (const id of Object.keys(SECRET_CARD_DEFS)) {
    for (let i = 0; i < 6; i++) deck.push(id);
  }
  return shuffle(deck);
}

export const EVENT_CARDS = [
  { id: 'THUAN_GIO',   name: 'Thuận Gió Bốn Phương', desc: 'Tất cả người chơi cùng tiến +1 ô về phía Thiên Đình.' },
  { id: 'MUA_LOC',     name: 'Mưa Lộc Đầu Mùa',      desc: 'Ai đang cầm dưới 3 Thẻ Hỗ Trợ được rút ngay 1 thẻ.' },
  { id: 'CHUYEN_GIO',  name: 'Gió Xoay Chiều',       desc: 'Lật Mũi Tên Chiều Lượt ngược lại ngay lập tức.' },
  { id: 'DAI_XA',      name: 'Cam Lộ Thiên Đình',    desc: 'Mọi người chơi đang còn đúng 1❤️ được hồi thêm +1❤️.' },
  { id: 'THIEN_LOI',   name: 'Thiên Lôi Cảnh Cáo',   desc: 'Người đang dẫn đầu (Hạng 1) bị đẩy lùi 2 ô.' },
  { id: 'CAU_VONG',    name: 'Cầu Vồng Bắt Nhịp',    desc: 'Người đang đứng cuối bảng (Chót bảng) tiến ngay +2 ô.' },
  { id: 'SUONG_MU_HL', name: 'Gió Cuốn Lá Bài',      desc: 'Mỗi người có thẻ tự chuyền ngẫu nhiên 1 Thẻ Hỗ Trợ cho người kế tiếp.' },
  { id: 'QUANG_MAY',   name: 'Trời Quang Mây Tạnh',  desc: 'Xóa toàn bộ Cạm Bẫy trên bàn và gỡ mọi token Độc.' }
];

export function createShuffledEventDeck() {
  return shuffle(EVENT_CARDS.map(e => e.id));
}

export function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// v4.0: 12 Thiên Phú Bản Năng — Mỗi con giáp ĐÚNG 1 chiêu tức thì gắn với 1 giờ trên Đồng Hồ 12 Giờ
export const ZODIAC_DATA = {
  'Tý': {
    hour: 1, season: 'DONG',
    skill: { name: 'Lanh Lẹ', desc: 'Tiến ngay +2 ô (lách xuyên qua mọi đối thủ trên đường).' }
  },
  'Sửu': {
    hour: 2, season: 'DONG',
    skill: { name: 'Húc Bật', desc: 'Hất 1 đối thủ gần nhất trong tầm 2 ô lùi 2 ô (nếu không có ai gần, Sửu tiến +1 ô).' }
  },
  'Dần': {
    hour: 3, season: 'XUAN',
    skill: { name: 'Hổ Uy', desc: 'Gầm đẩy đối thủ gần nhất trong tầm 2 ô lùi 1 ô và Dần tiến +1 ô (nếu đứng một mình, Dần tiến +2 ô; lượt Dần thêm +2 điểm chiến đấu).' }
  },
  'Mão': {
    hour: 4, season: 'XUAN',
    skill: { name: 'Nhảy Cóc', desc: 'Nhảy vọt lên trước 1 người đang đứng phía trước gần Mão nhất trong tầm 3 ô (tối đa +3 ô; không có ai thì tiến +1 ô).' }
  },
  'Thìn': {
    hour: 5, season: 'XUAN',
    skill: { name: 'Chuyển Gió', desc: 'Lật Mũi Tên Chiều Lượt ngược lại ngay lập tức và Thìn tiến +1 ô.' }
  },
  'Tỵ': {
    hour: 6, season: 'HA',
    skill: { name: 'Phun Độc', desc: 'Đặt token Độc (-2 bước lượt tới) lên 1 đối thủ gần nhất trong tầm 3 ô (không có ai gần thì Tỵ rút 1 thẻ).' }
  },
  'Ngọ': {
    hour: 7, season: 'HA',
    skill: { name: 'Phi Nước Đại', desc: 'Tiến ngay +2 ô (hoặc +3 ô nếu Ngọ đang đứng tại Mùa Hạ).' }
  },
  'Mùi': {
    hour: 8, season: 'HA',
    skill: { name: 'Đàn Ấm', desc: 'Mùi và 1 người đứng gần Mùi nhất cùng tiến +1 ô và hồi +1❤️.' }
  },
  'Thân': {
    hour: 9, season: 'THU',
    skill: { name: 'Nhanh Tay', desc: 'Cướp ngẫu nhiên 1 Thẻ Hỗ Trợ từ đối thủ gần nhất đang có thẻ (không ai có thẻ thì rút 1 thẻ).' }
  },
  'Dậu': {
    hour: 10, season: 'THU',
    skill: { name: 'Báo Thức', desc: 'Rút ngay 2 Thẻ Hỗ Trợ và xóa sạch toàn bộ Cạm Bẫy đang đặt trên bàn.' }
  },
  'Tuất': {
    hour: 11, season: 'THU',
    skill: { name: 'Truy Đuổi', desc: 'Nếu Tuất không phải Hạng 1, tiến ngay +2 ô; nếu đang Hạng 1, đẩy đối thủ gần nhất lùi 1 ô.' }
  },
  'Hợi': {
    hour: 12, season: 'DONG',
    skill: { name: 'An Nhàn', desc: 'Hồi ngay +1❤️ (nếu đã đầy 3❤️ thì rút 1 Thẻ Hỗ Trợ).' }
  }
};

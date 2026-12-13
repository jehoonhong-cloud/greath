// 원스톱 매물 광고: 주소 → 건축물대장 → 광고처별 완성본 (순수 함수 모음)

export const JUSO_URL = 'https://business.juso.go.kr/addrlink/addrLinkApi.do';
export const BLDG_URL = 'https://apis.data.go.kr/1613000/BldRgstHubService';

export const CHANNELS = {
  naver: '네이버부동산(제휴사 입력용)',
  hanbang: '한방',
  nemo: '네모',
  zigbang: '직방',
  dabang: '다방',
  daangn: '당근 부동산',
  blog: '네이버 블로그',
  instagram: '인스타그램',
};

const pad4 = (n) => String(parseInt(n || '0', 10)).padStart(4, '0');

// 도로명주소 검색 API 결과 1건 → 건축물대장 조회 키
export function jusoToKey(j) {
  const admCd = String(j.admCd || '');
  if (admCd.length !== 10) throw new Error('법정동코드가 없는 주소예요');
  const mountain = String(j.mtYn) === '1';
  const key = {
    sigunguCd: admCd.slice(0, 5),
    bjdongCd: admCd.slice(5, 10),
    platGbCd: mountain ? '1' : '0',
    bun: pad4(j.lnbrMnnm),
    ji: pad4(j.lnbrSlno),
  };
  key.pnu = key.sigunguCd + key.bjdongCd + (mountain ? '2' : '1') + key.bun + key.ji;
  return key;
}

export function simplifyJuso(j) {
  return {
    roadAddr: j.roadAddr,
    jibunAddr: j.jibunAddr,
    bdNm: j.bdNm || '',
    admCd: j.admCd,
    lnbrMnnm: j.lnbrMnnm,
    lnbrSlno: j.lnbrSlno,
    mtYn: j.mtYn,
  };
}

// data.go.kr 응답에서 item 배열 꺼내기 (item이 객체 1개일 때도 배열로)
export function items(json) {
  const body = json?.response?.body;
  const it = body?.items?.item ?? body?.items ?? [];
  if (!it || it === '') return [];
  return Array.isArray(it) ? it : [it];
}

const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

// 표제부(getBrTitleInfo) → 매물 기본 정보. 동이 여러 개면 dongNm으로 고르고, 없으면 연면적 가장 큰 동.
export function pickTitle(list, dongNm) {
  if (!list.length) return null;
  const main = list.filter((t) => t.mainAtchGbCdNm !== '부속건축물');
  const pool = main.length ? main : list;
  if (dongNm) {
    const nd = (v) => String(v || '').replace(/\s/g, '').replace(/동$/, '');
    return pool.find((t) => nd(t.dongNm) === nd(dongNm)) || null; // 없는 동이면 다른 동으로 대신하지 않음
  }
  return pool.slice().sort((a, b) => num(b.totArea) - num(a.totArea))[0];
}

export function normalizeTitle(t) {
  if (!t) return {};
  const parking = ['indrMechUtcnt', 'oudrMechUtcnt', 'indrAutoUtcnt', 'oudrAutoUtcnt']
    .map((k) => num(t[k]) || 0)
    .reduce((a, b) => a + b, 0);
  return {
    bld_nm: t.bldNm || '',
    dong_nm: String(t.dongNm || '').trim(),
    main_purps: t.mainPurpsCdNm || '',
    etc_purps: t.etcPurps || '',
    structure: t.strctCdNm || '',
    tot_area: num(t.totArea),
    plat_area: num(t.platArea),
    grnd_flr_cnt: num(t.grndFlrCnt),
    ugrnd_flr_cnt: num(t.ugrndFlrCnt),
    use_apr_day: t.useAprDay || '',
    parking_cnt: parking > 0 ? parking : null, // 대장에 없으면 직접 입력
    elevator_cnt: (num(t.rideUseElvtCnt) || 0) + (num(t.emgenUseElvtCnt) || 0),
    hhld_cnt: num(t.hhldCnt),
    ho_cnt: num(t.hoCnt),
    plat_plc: t.platPlc || '',
    new_plat_plc: t.newPlatPlc || '',
  };
}

// 전유공용면적(getBrExposPubuseAreaInfo) → 해당 호 전용면적·공용면적
export const normHo = (v) => String(v || '').replace(/\s/g, '').replace(/호$/, '');
export const normDong = (v) => String(v || '').replace(/\s/g, '').replace(/동$/, '');

export function exclusiveArea(list, hoNm, dongNm) {
  const ho = normHo(hoNm);
  const dong = normDong(dongNm);
  let mine = list.filter((r) => normHo(r.hoNm) === ho);
  if (dong) mine = mine.filter((r) => normDong(r.dongNm) === dong);
  if (!mine.length) {
    const cands = [...new Set(list.map((r) => r.hoNm).filter((h) => h && normHo(h).endsWith(ho)))].slice(0, 10);
    return { error: `${hoNm}호가 대장에 없어요`, candidates: cands };
  }
  const dongs = [...new Set(mine.map((r) => normDong(r.dongNm)))];
  if (dongs.length > 1) return { error: '같은 호수가 여러 동에 있어요. 동을 넣어 주세요', dongs };
  let excl = 0;
  let common = 0;
  let floor = '';
  let purps = '';
  for (const r of mine) {
    if (r.exposPubuseGbCdNm === '전유') { excl += num(r.area) || 0; floor = r.flrNoNm || floor; purps = r.mainPurpsCdNm || purps; }
    else common += num(r.area) || 0;
  }
  if (!excl) return { error: '전유 면적이 대장에 없어요' };
  return { excl_area: round2(excl), common_area: round2(common), floor, unit_purps: purps };
}

const round2 = (n) => Math.round(n * 100) / 100;
const pyeong = (m2) => (m2 ? (m2 / 3.3058).toFixed(1) : '');
const ymd = (s) => (s && s.length === 8 ? `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}` : s || '');

export function priceText(p) {
  const man = (v) => {
    if (v === null || v === undefined || v === '') return '';
    const n = Number(v);
    const eok = Math.floor(n / 10000);
    const rest = n % 10000;
    return eok ? `${eok}억${rest ? ` ${rest.toLocaleString('ko-KR')}만` : ''}` : `${n.toLocaleString('ko-KR')}만`;
  };
  if (p.deal_type === '월세' || p.deal_type === '단기') return `보증금 ${man(p.price)}원 / 월 ${man(p.monthly_rent)}원`;
  if (p.deal_type === '전세') return `전세 ${man(p.price)}원`;
  return `매매 ${man(p.price)}원`;
}

// 공인중개사법 제18조의2 및 국토부 '중개대상물의 표시·광고 명시사항 세부기준' 항목
export const REQUIRED = [
  ['office.name', '중개사무소 명칭'],
  ['office.addr', '중개사무소 소재지'],
  ['office.tel', '중개사무소 연락처'],
  ['office.reg_no', '중개사무소 등록번호'],
  ['office.ceo', '개업공인중개사 성명'],
  ['p.addr', '소재지'],
  ['p.area', '면적'],
  ['p.price', '가격'],
  ['p.kind', '중개대상물 종류'],
  ['p.deal_type', '거래 형태'],
  ['p.total_floor', '총 층수'],
  ['p.floor', '해당 층'],
  ['p.use_apr_day', '사용승인일'],
  ['p.direction', '방향'],
  ['p.rooms', '방 수'],
  ['p.baths', '욕실 수'],
  ['p.move_in', '입주가능일'],
  ['p.parking', '주차대수'],
  ['p.maintenance_fee', '관리비'],
];

export function adFacts(p, office) {
  const area = p.excl_area; // 연면적(건물 전체)은 매물 면적으로 쓰지 않음
  return {
    office: { name: office.name, addr: office.addr, tel: office.tel, reg_no: office.reg_no, ceo: office.ceo },
    p: {
      addr: p.road_addr || p.jibun_addr,
      area: area ? `전용 ${area}㎡(${pyeong(area)}평)` : '',
      price: p.price ? priceText(p) : '',
      kind: p.unit_purps || p.main_purps, // 상가 섞인 건물은 호실 용도 우선
      deal_type: p.deal_type,
      total_floor: p.grnd_flr_cnt ? `지상 ${p.grnd_flr_cnt}층${p.ugrnd_flr_cnt ? ` / 지하 ${p.ugrnd_flr_cnt}층` : ''}` : '',
      floor: p.floor,
      use_apr_day: ymd(p.use_apr_day),
      direction: p.direction,
      rooms: p.rooms ?? '',
      baths: p.baths ?? '',
      move_in: p.move_in,
      parking: p.parking_cnt !== null && p.parking_cnt !== undefined && p.parking_cnt !== '' ? `${p.parking_cnt}대${p.parking_note ? `(${p.parking_note})` : ''}` : '',
      maintenance_fee: p.maintenance_fee !== null && p.maintenance_fee !== undefined && p.maintenance_fee !== '' ? `${p.maintenance_fee}만원` : '',
    },
  };
}

const get = (o, path) => path.split('.').reduce((a, k) => (a ? a[k] : undefined), o);

export function checkRequired(facts) {
  const missing = REQUIRED.filter(([k]) => {
    const v = get(facts, k);
    return v === undefined || v === null || String(v).trim() === '';
  }).map(([, label]) => label);
  return { ok: missing.length === 0, missing };
}

function factLines(f) {
  return [
    `소재지: ${f.p.addr}`,
    `종류: ${f.p.kind} / 거래: ${f.p.deal_type}`,
    `가격: ${f.p.price}`,
    `면적: ${f.p.area}`,
    `층: ${f.p.floor} / ${f.p.total_floor}`,
    `방 ${f.p.rooms}개 · 욕실 ${f.p.baths}개 · 방향 ${f.p.direction}`,
    `사용승인일: ${f.p.use_apr_day}`,
    `주차: ${f.p.parking} · 관리비: ${f.p.maintenance_fee}`,
    `입주가능일: ${f.p.move_in}`,
  ];
}

function officeLines(f) {
  return [
    `${f.office.name} (등록번호 ${f.office.reg_no})`,
    `대표 공인중개사 ${f.office.ceo}`,
    `${f.office.addr} · ${f.office.tel}`,
  ];
}

// 광고처별 완성본. 게시는 반드시 사장님(개업공인중개사) 계정에서 사장님이 직접.
export function buildAd(channel, p, office) {
  const f = adFacts(p, office);
  const check = checkRequired(f);
  // priceText가 '매매'/'전세'를 이미 붙이므로 월세·단기만 거래형태를 따로 붙임
  const dealPrefix = p.deal_type === '월세' || p.deal_type === '단기' ? `${p.deal_type} ` : '';
  const title = `${p.bld_nm || f.p.kind} ${dealPrefix}${f.p.price}`.trim();
  let body;
  switch (channel) {
    case 'blog':
      body = [
        `[${f.p.deal_type}] ${title}`,
        '',
        `${f.p.addr}에 있는 ${f.p.kind} 매물 소개해 드려요.`,
        '',
        ...factLines(f),
        '',
        p.ad_desc ? `한 줄 소개: ${p.ad_desc}` : '',
        '',
        '건물 정보는 국토교통부 건축물대장 기준이에요. 방문 전 연락 주시면 자세히 안내해 드려요.',
        '',
        ...officeLines(f),
      ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
      break;
    case 'instagram':
      body = [
        `${title}`,
        `📍 ${f.p.addr}`,
        `📐 ${f.p.area} · ${f.p.floor}/${f.p.total_floor}`,
        `🛏 방 ${f.p.rooms} · 욕실 ${f.p.baths} · ${f.p.direction}`,
        `🚗 주차 ${f.p.parking} · 관리비 ${f.p.maintenance_fee}`,
        `📅 입주 ${f.p.move_in} · 사용승인 ${f.p.use_apr_day}`,
        '',
        ...officeLines(f),
      ].join('\n');
      break;
    case 'daangn':
      body = [
        title,
        '',
        p.ad_desc || `${f.p.kind} ${f.p.deal_type} 매물이에요.`,
        '',
        ...factLines(f),
        '',
        ...officeLines(f),
      ].join('\n');
      break;
    default:
      // 네이버부동산(제휴사)·한방·네모·직방·다방: 각 중개사 프로그램 입력 칸 순서대로 정리
      body = [
        `■ ${CHANNELS[channel] || channel} 입력용 정리표`,
        `거래유형: ${f.p.deal_type}`,
        `매물종류(건축물대장 기준): ${f.p.kind}`,
        `주소: ${f.p.addr}${p.dong_nm ? ` ${p.dong_nm}` : ''}${p.ho_nm ? ` ${p.ho_nm}호(광고 노출 시 호수는 비공개 선택)` : ''}`,
        `가격: ${f.p.price}`,
        `면적: ${f.p.area}`,
        `해당층/총층: ${f.p.floor} / ${f.p.total_floor}`,
        `방/욕실: ${f.p.rooms} / ${f.p.baths}`,
        `방향: ${f.p.direction}`,
        `사용승인일: ${f.p.use_apr_day}`,
        `총주차대수: ${f.p.parking}`,
        `관리비: ${f.p.maintenance_fee}`,
        `입주가능일: ${f.p.move_in}`,
        `매물설명: ${p.ad_desc || ''}`,
      ].join('\n');
  }
  return { channel, label: CHANNELS[channel] || channel, body, check_ok: check.ok, missing: check.missing };
}

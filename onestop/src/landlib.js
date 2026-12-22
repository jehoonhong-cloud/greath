// 토지 매물 칸 (0002, 2자 토론 12-19 A안). 순수 함수 모음
// - 매물 칸: jimok(지목), land_area_m2(토지 면적 ㎡), zoning(용도지역), road_side(도로 접함)
// - 묶음 기준은 중개사가 고친 매물 값. 의뢰 답을 묶음 때 다시 읽지 않음
// - 한방 면적1~3 뜻·단위·지목 위치를 표본으로 확인하기 전에는 토지 매물을 묶음에서 뺌('규격 확인 대기')
// - 이 차단은 스위치(FORMS_ON 등)와 상관없이 항상 적용 → 스위치를 꺼도 토지가 빈 면적으로 나가지 않음

// 법정 지목 28종 (공간정보의 구축 및 관리 등에 관한 법률 제67조)
export const LEGAL_JIMOK = Object.freeze([
  '전', '답', '과수원', '목장용지', '임야', '광천지', '염전', '대', '공장용지', '학교용지', '주차장', '주유소용지', '창고용지', '도로',
  '철도용지', '제방', '하천', '구거', '유지', '양어장', '수도용지', '공원', '체육용지', '유원지', '종교용지', '사적지', '묘지', '잡종지',
]);
// 한방 표본 확인 전(false)에는 토지 매물을 묶음에 넣지 않음. 표본 확인 뒤 사람이 true로 바꾸고 칸을 연결
export const HANBANG_LAND_SPEC_CONFIRMED = false;
export const LAND_HOLD_SPEC = '규격 확인 대기';
export const LAND_HOLD_MISSING = '필수 칸 누락';
export const LAND_COLS = Object.freeze(['jimok', 'land_area_m2', 'zoning', 'road_side']);

export const isLandProperty = (p) => !!p && (p.unit_purps === '토지' || (!p.unit_purps && p.main_purps === '토지'));
export const legalJimok = (v) => { const s = String(v ?? '').trim(); return LEGAL_JIMOK.includes(s) ? s : null; };
// ㎡ 숫자만. 문장·단위 붙은 값('30평', '약 100')은 받지 않음 → 빈칸
export function landAreaM2(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  const s = String(v ?? '').trim().replace(/,/g, '').replace(/\s*(㎡|m2|m²)$/i, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? Math.round(n * 100) / 100 : null;
}

// 토지 매물 묶음 상태: null(토지 아님·문제 없음) | { hold, missing }
export function landHold(p, confirmed = HANBANG_LAND_SPEC_CONFIRMED) {
  if (!isLandProperty(p)) return null;
  if (!confirmed) return { hold: LAND_HOLD_SPEC, missing: [] };
  const missing = [];
  if (!legalJimok(p.jimok)) missing.push('지목');
  if (landAreaM2(p.land_area_m2) === null) missing.push('토지 면적');
  return missing.length ? { hold: LAND_HOLD_MISSING, missing } : null;
}

// 중개사 수정 화면에서 들어온 토지 칸 검사. 빈 값('')은 지우기로 허용, 잘못된 값은 저장 거부
export function checkLandPatch(b = {}) {
  const errs = [];
  if (b.jimok !== undefined && b.jimok !== '' && b.jimok !== null && !legalJimok(b.jimok)) errs.push('지목은 법정 지목 28종 중에서 골라 주세요');
  if (b.land_area_m2 !== undefined && b.land_area_m2 !== '' && b.land_area_m2 !== null && landAreaM2(b.land_area_m2) === null) errs.push('토지 면적은 0보다 큰 숫자(㎡)로 넣어 주세요');
  return errs;
}

// 의뢰 답 → 토지 매물 칸 (가져올 때). 목록 밖 지목('기타' 등)·숫자 아닌 면적은 빈칸으로 → '필수 칸 누락'
export function landAnswersToCols(v) {
  const out = {
    jimok: legalJimok(v('jimok')),
    land_area_m2: landAreaM2(v('land_area')),
    zoning: v('zoning') ? String(v('zoning')).slice(0, 100) : null,
    road_side: v('road') ? String(v('road')).slice(0, 100) : null,
  };
  return Object.fromEntries(Object.entries(out).filter(([, x]) => x !== null && x !== undefined));
}

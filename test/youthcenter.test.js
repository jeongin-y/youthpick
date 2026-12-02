import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPage, regionScope, toNoticeText, fileIdFor, applyStatus, todayKst, hasMoneyAmount, collectRank } from '../src/youthcenter.js';

// 가상 응답 (필드 이름은 공개 사용 사례 기반 가정 — 실제 응답 확인 후 갱신)
const item = {
  plcyNo: '20260000000000000001',
  plcyNm: '[가상] 청년 월세 지원',
  sprvsnInstCdNm: '서울특별시',
  lclsfNm: '주거',
  plcySprtCn: '월 최대 20만원, 최대 12개월',
  sprtTrgtMinAge: '19',
  sprtTrgtMaxAge: '34',
  earnMinAmt: '0',
  earnCndSeCd: '0043002',
  earnMaxAmt: '36000000',
  addAplyQlfcCndCn: '부모와 따로 사는 무주택 독립 가구',
  aplyYmd: '20261201 ~ 20261220',
  sbmsnDcmntCn: '임대차계약서, 소득금액증명원',
  zipCd: '11110,11140,11170',
};

test('응답에서 목록과 전체 건수를 꺼낸다', () => {
  const page = readPage({ result: { pagging: { totCount: 2345 }, youthPolicyList: [item] } });
  assert.equal(page.total, 2345);
  assert.equal(page.list.length, 1);
  assert.equal(readPage({ resultCode: 500 }), null);
});

test('법정동 코드로 지역 판정', () => {
  assert.equal(regionScope(item), 'seoul');
  assert.equal(regionScope({ zipCd: '26110,26140' }), 'other'); // 부산
  const allSido = ['11', '26', '27', '28', '29', '30', '31', '36', '41', '43', '44', '46', '47', '48', '50', '51', '52'];
  assert.equal(regionScope({ zipCd: allSido.map((s) => `${s}110`).join(',') }), 'national');
  assert.equal(regionScope({}), 'unknown');
});

test('공고 텍스트: 값이 있는 항목만, 0원은 비움', () => {
  const text = toNoticeText(item);
  assert.match(text, /^정책명: \[가상\] 청년 월세 지원/);
  assert.match(text, /대상 지역\n서울/);
  assert.match(text, /지원 대상 연령\n만 19세 ~ 만 34세/);
  assert.match(text, /소득 범위\n ~ 3,600만원/); // 원 단위로 들어온 값
  // 실제 응답은 대부분 만원 단위 ("연소득 5천만 원 이하" → 5000)
  assert.match(toNoticeText({ ...item, earnMinAmt: '2580', earnMaxAmt: '5000' }), /소득 범위\n2,580만원 ~ 5,000만원/);
  // 소득 구분이 '기타'면 금액 칸은 무시 (지원금이 잘못 들어간 사례)
  assert.doesNotMatch(toNoticeText({ ...item, earnCndSeCd: '0043003', earnMinAmt: '10000000', earnMaxAmt: '15000000' }), /소득 범위/);
  assert.doesNotMatch(text, /참여 제한 대상/);
  assert.equal(fileIdFor(item), 'yc-20260000000000000001');
});

test('신청 상태: 상시·마감 코드와 신청 기간', () => {
  const today = '20261210';
  assert.equal(applyStatus(item, today), 'open');
  assert.equal(applyStatus(item, '20261221'), 'closed');
  assert.equal(applyStatus({ aplyPrdSeCd: '0057002', aplyYmd: '' }, today), 'always');
  assert.equal(applyStatus({ aplyPrdSeCd: '0057003', aplyYmd: '20261201 ~ 20261231' }, today), 'closed');
  assert.equal(applyStatus({ aplyPrdSeCd: '0057001', aplyYmd: '' }, today), 'unknown');
  assert.match(toNoticeText({ ...item, aplyPrdSeCd: '0057002', aplyYmd: '' }), /신청 기간\n상시 모집/);
});

test('수집 우선순위: 금액 있는 서울 혜택 먼저, 참여·기반은 제외', () => {
  assert.equal(hasMoneyAmount(item), true); // "월 최대 20만원"
  assert.equal(hasMoneyAmount({ plcySprtCn: '월 500천원 지급' }), true);
  assert.equal(hasMoneyAmount({ plcySprtCn: '최대 1.5억원 대출' }), true);
  assert.equal(hasMoneyAmount({ plcySprtCn: '1:1 상담, 동아리 활동' }), false);

  const national = { ...item, zipCd: ['11', '26', '27', '28', '29', '30', '31', '36', '41', '43', '44', '46', '47', '48', '50'].map((s) => `${s}110`).join(',') };
  const noMoney = { ...item, plcySprtCn: '교육 및 상담' };
  assert.equal(collectRank(item), 0);
  assert.equal(collectRank(national), 1);
  assert.equal(collectRank(noMoney), 2);
  assert.equal(collectRank({ ...national, plcySprtCn: '교육' }), 3);
  assert.equal(collectRank({ ...item, lclsfNm: '참여･기반' }), null);
  assert.equal(collectRank({ ...item, lclsfNm: '일자리,참여･기반' }), 0);
});

test('한국 시간 기준 오늘', () => {
  assert.equal(todayKst(new Date('2026-12-01T15:30:00Z')), '20261202');
  assert.equal(todayKst(new Date('2026-12-01T14:30:00Z')), '20261201');
});

test('같은 입력이면 같은 텍스트 (변경 감지용)', () => {
  assert.equal(toNoticeText(item), toNoticeText({ ...item }));
});

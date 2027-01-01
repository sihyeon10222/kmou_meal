import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Attachment, Button } from '../../../src/clients/telegram/client.js';
import { parsePostRequest } from '../../../src/domain/post-request.js';
import { DEFAULT_SETTINGS } from '../../../src/domain/settings.js';
import { latestRun, previewMessage, reportRun, runMessage, type ReportContext, type RunRecord } from '../../../src/services/telegram-report.js';

const context = (notify: 'off' | 'failures' | 'all', jobFailed = false): ReportContext => ({ settings: { ...DEFAULT_SETTINGS, notify }, jobFailed, url: 'https://github.com/owner/repo/actions/runs/1' });
const fine: RunRecord = { preview: false, baseDate: '2026-12-30', results: [
  { mode: 'today_dormitory_full', targetDate: '2026-12-30', status: 'published' }, { mode: 'today_badaro_full', targetDate: '2026-12-30', status: 'skipped', vacation: '학기' },
  { mode: 'today_snack', targetDate: '2026-12-30', status: 'skipped', held: '식당 꺼짐' }, { mode: 'today_teacher_full', targetDate: '2026-12-30', status: 'published' },
] };
const broken: RunRecord = { preview: false, weeks: ['2026-W53'], results: [
  { kind: 'badaro', week: '2026-W53', status: 'skipped' }, { kind: 'snack', week: '2026-W53', status: 'replaced', replacedMediaId: '1', replacedDeleted: true }, { kind: 'teacher', week: '2026-W53', status: 'failed', error: '토큰 만료' },
] };

test('a run is reported as the operator chose', () => {
  assert.equal(runMessage(fine, context('failures')), undefined);
  assert.equal(runMessage(broken, context('off')), undefined);
  assert.deepEqual(runMessage(fine, context('all')), { silent: true, buttons: [], text: '✅ Story 12/30(수)\n게시: 기숙사, 교직원식당\n방학에 식단 없음: 승선생활관\n꺼 둠: 학식' });
  assert.deepEqual(runMessage(broken, context('failures')), { silent: false, buttons: [[{ text: '📤 12/28~1/3 주간 식단표 다시 올리기', data: 'n:weekly:2026-12-28:teacher' }], [{ text: '게시 현황 보기', data: 'm:posts' }]], text: '❌ 주간 식단표 12/28~1/3\n다시 올림: 학식\n바뀐 것 없음: 승선생활관\n실패: 교직원식당 (토큰 만료)\n\nhttps://github.com/owner/repo/actions/runs/1' });
  const resting = { kind: 'snack', week: '2026-W53', status: 'skipped', held: '쉬는 요일' };
  assert.equal(runMessage({ preview: false, weeks: ['2026-W53'], results: [resting, { ...resting, kind: 'badaro', held: '식당 꺼짐' }] } as RunRecord, context('all'))!.text, '✅ 주간 식단표 12/28~1/3\n쉬는 요일: 학식\n꺼 둠: 승선생활관');
  const twoWeeks = { preview: false, weeks: ['2026-W53', '2027-W01'], results: [{ ...resting, held: undefined }, { kind: 'snack', week: '2027-W01', status: 'published' }, { kind: 'teacher', week: '2027-W01', status: 'failed', error: '토큰 만료' }] } as unknown as RunRecord;
  assert.match(runMessage(twoWeeks, context('all'))!.text, /^❌ 주간 식단표 12\/28~1\/3, 1\/4~1\/10\n\n12\/28~1\/3\n바뀐 것 없음: 학식\n\n1\/4~1\/10\n새로 올림: 학식\n실패: 교직원식당 \(토큰 만료\)/);
  assert.match(runMessage({ ...fine, results: [{ mode: 'today_teacher_full', targetDate: '2026-12-30', status: 'published', warning: '확인 실패' }] } as RunRecord, context('failures'))!.text, /확인 필요: 교직원식당 \(확인 실패\)/);
});

test('a run that posted everything still speaks up when the operator has something to do', () => {
  const text = (record: RunRecord, notify: 'failures' | 'all' = 'failures') => runMessage(record, context(notify));
  const noticed = text({ ...fine, notices: ['⚠️ 음식 그림 AI 실패: 교직원식당. **토큰이 거절됐습니다.** Secret `CLOUDFLARE_API_TOKEN`에 등록하세요.'] } as RunRecord)!;
  assert.equal(noticed.silent, false);
  assert.match(noticed.text, /^⚠️ Story 12\/30\(수\)\n게시: [\s\S]*\n\n⚠️ 음식 그림 AI 실패: 교직원식당\. 토큰이 거절됐습니다\. Secret CLOUDFLARE_API_TOKEN에[\s\S]*runs\/1$/, 'without the marks GitHub would format');
  const left = text({ preview: false, weeks: ['2026-W53'], results: [{ kind: 'dormitory', week: '2026-W53', status: 'replaced', replacedMediaId: '1' }] })!;
  assert.match(left.text, /^⚠️ 주간 식단표 12\/28~1\/3\n예전 게시물이 지워지지 않았습니다: 기숙사\./);
  assert.equal(left.silent, false);

  // Blank menus are usual the evening before; only days of them are news, and those come as a notice.
  const blank = { ...fine, results: [{ mode: 'today_teacher_full', targetDate: '2026-12-30', status: 'published', emptyMenu: true }] } as RunRecord;
  assert.equal(text(blank), undefined);
  assert.match(text(blank, 'all')!.text, /식단 없이 게시: 교직원식당/);
});

test('money spent on pictures is told without a sound', () => {
  const gemini = { images: 1, usd: 0.037, budget: 2.9, drawn: [{ name: '순대전골', usd: 0.037 }], month: { month: '2026-12', usd: 1.2458, images: 24 } };
  assert.deepEqual(runMessage({ ...fine, gemini } as RunRecord, context('failures')), { silent: true, buttons: [[{ text: '그림 비용과 잔고 보기', data: 'm:art' }]],
    text: '✅ Story 12/30(수)\n게시: 기숙사, 교직원식당\n방학에 식단 없음: 승선생활관\n꺼 둠: 학식\n새로 그린 그림: 순대전골 55원\n이번 달 그림 비용(계산값): 24장 1,862원 / 월 예산 4,336원' });
  assert.equal(runMessage({ ...fine, gemini } as RunRecord, context('off')), undefined);
  const event = runMessage({ ...fine, results: fine.results.map(result => ({ ...result, art: { status: 'applied', notFood: [{ meal: 'dinner', items: ['해오름제'] }] } })) } as unknown as RunRecord, context('failures'))!;
  assert.ok(event.silent && event.text.split('음식이 아니라고 보고 그림을 넣지 않은 이름: 해오름제').length === 2, 'told once and without a sound');
  assert.equal(runMessage({ ...fine, gemini: { ...gemini, images: 0, drawn: [] } } as RunRecord, context('failures')), undefined);
});

test('news about the picture models leads to the screen that changes the model', () => {
  const message = runMessage({ ...fine, notices: ['🆕 새 그림 모델이 나왔습니다: `gemini-nano-banana-4`'], opens: ['model', 'info'] } as RunRecord, context('failures'))!;
  assert.deepEqual([message.silent, message.buttons], [false, [[{ text: '그림 모델 바꾸기', data: 'm:model' }], [{ text: '식당 정보 바꾸기', data: 'm:info' }]]]);
  assert.match(message.text, /\n\n🆕 새 그림 모델이 나왔습니다: gemini-nano-banana-4/);
});

test('a failure says why, and what the operator can do from a phone', () => {
  const text = (record: RunRecord | undefined, extra: Partial<ReportContext> = {}) => runMessage(record, { ...context('failures', true), ...extra })!.text;
  assert.match(text(undefined), /^❌ 게시 실행이 결과를 남기지 못하고 끝났습니다\.\n\nhttps/);
  assert.match(text(undefined, { reason: 'main의 코드 검사가 실패했습니다.' }), /^❌ 게시 실행이 아무것도 올리지 못했습니다\.\nmain의 코드 검사가 실패했습니다\.\n\nhttps/);
  assert.match(text({ ...fine, results: [{ mode: 'today_snack', targetDate: '2026-12-30', status: 'failed', stage: 'fetch', error: '학교 응답 없음' }] } as RunRecord),
    /실패: 학식 \(fetch: 학교 응답 없음\)\n아래 버튼으로 다시 올릴 수 있습니다/);
  const down = { status: 'failed', stage: 'health', vacation: '학기', error: 'Instagram 토큰 거절', targetDate: '2026-12-30' };
  const accounts = text({ ...fine, results: [{ ...down, mode: 'today_snack' }, { ...down, mode: 'today_teacher_full' }] } as RunRecord);
  assert.equal(accounts.match(/토큰 거절/g)?.length, 1, 'one broken account, not one failure per restaurant');
  assert.doesNotMatch(accounts, /다시 올릴 수/, 'no Story was due');
  assert.match(text(fine), /^❌ [\s\S]*정리 단계가 오류로 끝났습니다/, 'every Story is up, so the results alone would not explain it');
});

test('a failed Story comes with a button that asks for it again, and leads to a confirmation', () => {
  const failed = (...modes: string[]) => ({ ...fine, results: [{ mode: 'today_teacher_full', targetDate: '2026-12-30', status: 'published' }, ...modes.map(mode => ({ mode, targetDate: '2026-12-30', status: 'failed', stage: 'fetch', error: '학교 응답 없음' }))] }) as RunRecord;
  const buttons = (record: RunRecord) => runMessage(record, context('failures'))!.buttons.flat().map(button => 'data' in button && button.data);
  assert.deepEqual(buttons(failed('today_snack')), ['n:story:2026-12-30:snack', 'm:meals'], 'a menu that could not be read can be typed');
  assert.deepEqual(buttons(failed('today_snack', 'today_dormitory_full')), ['n:story:2026-12-30:all', 'm:meals'], 'the ones that are up are skipped');
  for (const button of buttons(failed('today_snack')).slice(0, 1)) assert.deepEqual(parsePostRequest(String(button).slice(2), '2026-12-29'), { feed: 'story', date: '2026-12-30', restaurant: 'snack' });
});

test('a run the operator asked for is always answered, and says what was not posted and why', () => {
  const manual = { ...context('off'), manual: true };
  assert.deepEqual(runMessage({ ...fine, results: [{ mode: 'today_teacher_full', targetDate: '2026-12-30', status: 'skipped', held: '이미 올림' }, { mode: 'today_badaro_full', targetDate: '2026-12-30', status: 'skipped', vacation: '학기' }] } as RunRecord, manual),
    { silent: false, buttons: [], text: '✅ Story 12/30(수)\n방학에 식단 없음: 승선생활관\n이미 올라가 있음: 교직원식당' });
  const weekly = { preview: false, weeks: ['2027-W01'], results: [{ kind: 'badaro', week: '2027-W01', status: 'skipped', vacation: '학기' }, { kind: 'snack', week: '2027-W01', status: 'skipped', mediaId: '1', vacation: '학기' }] } as unknown as RunRecord;
  assert.equal(runMessage(weekly, manual)!.text, '✅ 주간 식단표 1/4~1/10\n바뀐 것 없음: 학식\n방학에 식단 없음: 승선생활관');
  assert.match(runMessage(undefined, { ...manual, jobFailed: true })!.text, /^❌/);
});

test('long errors never push out what to do, the notices or the link', () => {
  const failed = (mode: string) => ({ mode, targetDate: '2026-12-30', status: 'failed', stage: 'render', error: `browserType.launch: 실패\n${'x'.repeat(4000)}` });
  const record = { ...fine, results: ['today_dormitory_full', 'today_badaro_full', 'today_snack', 'today_teacher_full'].map(failed), notices: [`⚠️ ${'y'.repeat(5000)}`] } as RunRecord;
  const { text } = runMessage(record, context('failures'))!;
  assert.ok(text.length <= 4096);
  assert.match(text, /다시 올릴 수[\s\S]*\n\n⚠️ y+…\n\nhttps:\/\/github\.com\/owner\/repo\/actions\/runs\/1$/);
});

test('a preview sends every image once under a readable name, without the undecorated copies', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'kmou-report-'));
  try {
    const path = async (name: string) => { await writeFile(join(directory, name), name); return join(directory, name); };
    await path('2026-12-30-today_teacher_full.base.jpg');
    const story = { preview: true, baseDate: '2026-12-30', results: [
      { mode: 'today_teacher_full', targetDate: '2026-12-30', status: 'preview', imagePath: await path('teacher.jpg') }, { mode: 'today_snack', targetDate: '2026-12-30', status: 'failed', stage: 'fetch', error: '학교 응답 없음' },
    ] } as RunRecord;
    const weekly = { preview: true, weeks: ['2026-W53'], results: [{ kind: 'dormitory', week: '2026-W53', status: 'preview', images: [await path('1.jpg'), await path('2.jpg')] }] } as RunRecord;
    await writeFile(join(directory, 'old.run.json'), JSON.stringify(story)); await utimes(join(directory, 'old.run.json'), 1, 1);
    await writeFile(join(directory, 'new.run.json'), JSON.stringify(weekly));
    assert.deepEqual(await latestRun(directory), weekly);
    assert.equal(await latestRun(join(directory, 'missing')), undefined);

    const files: Attachment[][] = [], sent: { text: string; buttons: string[] }[] = [], order: string[] = [];
    const telegram = { send: async (_: number, text: string, buttons: Button[][] = []) => { order.push('text'); sent.push({ text, buttons: buttons.flat().flatMap(button => 'data' in button ? button.data : []) }); }, sendFiles: async (_: number, images: readonly Attachment[]) => { order.push('files'); files.push([...images]); } };
    const today = '2026-12-29';
    await reportRun(telegram, 1, story, true, context('off'), today);
    await reportRun(telegram, 1, weekly, true, { ...context('off'), defaults: true }, today);
    await reportRun(telegram, 1, undefined, true, context('off', true), today);
    assert.deepEqual(order, ['files', 'text', 'files', 'text', 'text'], 'the text and its buttons stand below the images');
    assert.deepEqual(files.map(group => group.map(file => file.name)), [['2026-12-30 교직원식당.jpg'], ['2026-12-28~01-03 기숙사 1.jpg', '2026-12-28~01-03 기숙사 2.jpg']]);
    assert.equal(new TextDecoder().decode(files[0]![0]!.bytes), 'teacher.jpg');
    assert.match(sent[0]!.text, /^테스트 이미지: 12\/30\(수\) Story\n실패: 학식 \(fetch: 학교 응답 없음\)/);
    assert.deepEqual(sent[0]!.buttons, ['n:story:2026-12-30:all', 't:story:2026-12-30:all', 'm:test', 'm:home']);
    assert.match(sent[1]!.text, /기본값으로 만들었습니다/);
    assert.deepEqual(sent[1]!.buttons.slice(0, 2), ['n:weekly:2026-12-28:dormitory', 't:weekly:2026-12-28:dormitory']);
    assert.match(sent[2]!.text, /테스트 이미지를 만들지 못했습니다/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a preview says what its images cannot show: what would not be posted, and the words of the post', async () => {
  const say = async (record: unknown, posting: object = {}, today = '2026-12-29') => {
    const settings = { ...DEFAULT_SETTINGS, posting: { ...DEFAULT_SETTINGS.posting, ...posting } };
    return previewMessage(record as RunRecord, { settings, jobFailed: false }, today);
  };
  const image = fileURLToPath(import.meta.url), preview = (mode: string, extra: object = {}, targetDate = '2026-12-31') => ({ mode, targetDate, status: 'preview', imagePath: image, ...extra });
  const story = { preview: true, baseDate: '2026-12-31', results: [preview('today_dormitory_full'), preview('today_badaro_full', { unposted: true }), preview('today_snack')] };
  assert.match((await say(story, { restaurants: { ...DEFAULT_SETTINGS.posting.restaurants, snack: 'weekly' } })).text, /실제로는 저절로 올라가지 않는 식당: 승선생활관\(방학에 식단 없음\), 학식\(주간 피드만 올리는 식당\)/);
  assert.match((await say(story, { enabled: false })).text, /자동 게시를 꺼 두어 저절로 올라가지 않습니다/);
  assert.doesNotMatch((await say(story, { enabled: false, resumeOn: '2026-12-29' })).text, /꺼 두어/, 'the pause is over');
  const later = await say(story);
  assert.ok(!later.buttons.flat().some(button => 'data' in button && button.data.startsWith('n:')), 'Thursday cannot be posted on Tuesday');

  const past = await say({ preview: true, baseDate: '2025-10-15', results: [preview('today_teacher_full', { unposted: true }, '2025-10-15')] });
  assert.equal(past.text, '테스트 이미지: 2025년 10/15(수) Story', 'nothing about posts on a day that is over');
  const weekend = await say({ preview: true, baseDate: '2027-01-02', results: [preview('today_dormitory_full', {}, '2027-01-02'), { mode: 'today_snack', targetDate: '2027-01-02', status: 'skipped' }, { mode: 'today_teacher_full', targetDate: '2027-01-02', status: 'skipped' }] });
  assert.match(weekend.text, /주말에 쉽니다/);

  const caption = (tag: string) => `학교 측에서 아직 식단을 올리지 않은 날은 '학교 업데이트 전'으로 표시됩니다.\n\n#해양대학교 #${tag}`;
  const weekly = await say({ preview: true, weeks: ['2027-W01'], results: ['teacher', 'snack'].map(kind => ({ kind, week: '2027-W01', status: 'preview', images: [image], caption: caption(kind) })) });
  assert.match(weekly.text, /^테스트 이미지: 1\/4~1\/10 주간 식단표\n/);
  assert.equal(weekly.text.split('학교 측에서 아직').length, 2, 'the same words are shown once, without the tags');
  assert.doesNotMatch(weekly.text, /#/);
});

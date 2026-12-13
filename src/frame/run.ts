/* 다층 강골조 Gen 실행 단계 (호출 함수 주입 — 화면 actions/frame.ts 와 scripts/live-frame.ts 공용).
   전송: doc/new → DB PUT → ope/STOR → 읽어 개수 확인. 해석: doc/anal. 회수: 평형 → 층 표 → 고유치 → 기둥 강축 → 요소력.
   주의(docs/gen-api-cautions.md): Assign 본문 DELETE·STEELCODECHECK 금지, 결과 회수 중 모델 변경 금지. */
import { sectionArea } from '../domain/sections'
import { gravityTotals } from './loads'
import { framePayloads, selfWeight, type FramePayloads } from './gen'
import { buildFrame } from './geometry'
import { designMembers, runFrameDesign, type FrameDesign } from './design'
import { fetchElementForces, n, reactionSums, rows, table, type ElementForces, type Request } from './results'
import { parseEigen, storyReview, type StoryItem, type StoryTables } from './story'
import { CAPTURE_SIZE, captureFile, helperCaptureFile, type CaptureShot } from './captures'
import { isConnectionError } from '../mapi/timeouts'
import { SYNC_DBS } from '../domain/genSync'
import type { FrameModel, FrameSpec } from './types'

export const GEN_OK = 'MIDAS GEN NX command complete'
/** Gen 명령은 거부도 HTTP 200 + message 로 돌려준다 → 메시지 확인 */
export function expectOk(r: any, what: string): void {
  if (r?.message !== GEN_OK) throw new Error(`${what}: ${r?.message ?? JSON.stringify(r)}`)
}

const DB_ORDER = ['UNIT', 'MATL', 'SECT', 'NODE', 'ELEM', 'CONS', 'STLD', 'BODF', 'FBLD', 'FBLA', 'BMLD', 'CNLD', 'STOR'] as const
const DB_AFTER_STOR = ['STYP', 'LTOM', 'EIGV', 'SPFC', 'SPLC', 'LCOM-GEN'] as const
/** EIGENVALUEMODE COMPONENTS — 빼면 Gen NX 가 매번 Unknown Error (gen-api-cautions.md 4). 매뉴얼 예제 목록.
    raw request() 는 SDK 표 기본값을 넣지 않으므로 이 목록이 꼭 필요하다 (verify-frame-report 가 검사) */
export const EIGEN_COMPONENTS = ['Node', 'Mode', 'UX', 'UY', 'UZ', 'RX', 'RY', 'RZ']
/** 주기·참여질량 표 요청 본문 */
export const eigenRequest = () => ({ Argument: { TABLE_NAME: 'EV', TABLE_TYPE: 'EIGENVALUEMODE', UNIT: { FORCE: 'KN', DIST: 'M' }, COMPONENTS: EIGEN_COMPONENTS } })
/** Gen 모델 동일성 비교 대상 (actions/frame.ts assertFrameGen) — 공통 목록(LCOM-GEN 포함) + 바닥하중 + 층 정의 + 층 자료 DB.
    STOR: 해석 직전 ope/STOR 는 Gen 의 층 정의로 층 자료를 다시 만드므로, Gen 에서 층을 고쳤으면 해석 전에 멈춘다.
    STYP·LTOM·EIGV·SPFC·SPLC: 해석 직전 storyData 가 앱 값으로 다시 PUT 하므로, Gen 에서 고쳤으면 말없이 덮어쓰지 않고 멈춘다 */
export const FRAME_SYNC_DBS = [...SYNC_DBS, 'FBLD', 'FBLA', 'STOR', 'STYP', 'LTOM', 'EIGV', 'SPFC', 'SPLC'] as const
/** Gen GET 에 나오지 않는 보낸 필드 (라이브 2026-10-22, 5개 DB 전 필드 대조) — 비교에서 뺀다. EIGV 는 LANCZOS 에서 쓰지 않는 반복·허용오차·진동수 범위 */
const SYNC_OMITTED: Record<string, readonly string[]> = { EIGV: ['iITER', 'iDIM', 'TOL', 'FRMIN', 'FRMAX'], SPFC: ['CALC_OPT'], SPLC: ['aACCECC_ECCEN_LIST'] }
/** 비교할 보낸 값 — Gen 이 다시 쓰는 필드는 뺀다. MATL PARAM.MASS: 보낸 7.85 t/m³ 를 Gen 이 0 으로 저장(라이브 2026-10-21, 층 질량은 DEN 으로 맞음).
    STOR: ope/STOR 가 받는 폭·중심·편심을 평면과 SEIS_ECC/WIND_ECC 인수로 다시 계산해 쓴다(라이브 2026-10-21) → 층 정의(이름·높이·강막)만 */
export function frameSyncPayload(P: FramePayloads): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const db of FRAME_SYNC_DBS) if ((P as any)[db]) out[db] = (P as any)[db]
  if (out.MATL) out.MATL = Object.fromEntries(Object.entries(out.MATL).map(([id, m]: [string, any]) =>
    [id, { ...m, PARAM: (m.PARAM ?? []).map(({ MASS: _mass, ...p }: Record<string, unknown>) => p) }]))
  if (out.STOR) out.STOR = Object.fromEntries(Object.entries(out.STOR).map(([id, st]: [string, any]) =>
    [id, { STORY_NAME: st.STORY_NAME, STORY_LEVEL: st.STORY_LEVEL, bFLOOR_DIAPHRAGM: st.bFLOOR_DIAPHRAGM }]))
  for (const [db, fields] of Object.entries(SYNC_OMITTED)) if (out[db]) out[db] = Object.fromEntries(Object.entries(out[db]).map(([id, v]: [string, any]) =>
    [id, Object.fromEntries(Object.entries(v).filter(([k]) => !fields.includes(k)))]))
  return out
}
/** 층 자료 호출 수 — ope/STOR + 층에 기대는 DB */
export const STORY_CALLS = 1 + DB_AFTER_STOR.length
/** 전송 호출 수 (진행 막대) — new + DB + 층 자료 + 읽기 5 */
export const SEND_CALLS = 1 + DB_ORDER.length + STORY_CALLS + 5

export interface SendCounts { NODE: number; ELEM: number; CONS: number; FBLA: number; LCOM: number }

/** 새 문서에 모델·하중·질량·RS·조합 전송 후 개수 확인. 열린 문서 저장(백업)은 호출하는 쪽에서 먼저 */
export async function sendFrame(req: Request, P: FramePayloads, model: FrameModel): Promise<SendCounts> {
  expectOk(await req('POST', '/doc/new', {}), 'doc/new')
  for (const db of DB_ORDER) await req('PUT', `/db/${db}`, { Assign: (P as any)[db] })
  await storyData(req, P)
  const count = async (db: string) => Object.keys((await req('GET', `/db/${db}`))?.[db] ?? {}).length
  const counts: SendCounts = { NODE: await count('NODE'), ELEM: await count('ELEM'), CONS: await count('CONS'), FBLA: await count('FBLA'), LCOM: await count('LCOM-GEN') }
  const want: SendCounts = { NODE: model.nodes.length, ELEM: model.elements.length, CONS: model.supports.length, FBLA: Object.keys(P.FBLA).length, LCOM: P.combos.length }
  const bad = (Object.keys(want) as (keyof SendCounts)[]).filter((k) => counts[k] !== want[k])
  if (bad.length) throw new Error(`Gen readback mismatch: ${bad.map((k) => `${k} ${counts[k]}/${want[k]}`).join(', ')}`)
  return counts
}

/** 층 자료 만들기(ope/STOR) + 층에 기대는 자료(질량·RS·조합). 전송 때, 그리고 화면의 해석 직전에 다시 부른다:
    Gen 에서 절점을 고쳤다 되돌리면(동일성 비교는 통과) Gen 이 해석 때 'Check Changed Story Information' 창을 띄워 MAPI 가 멈춘다.
    층 자료를 다시 만들면 창이 뜨지 않는다 (라이브 2026-10-21, gen-api-cautions.md 4-2).
    거부는 HTTP 200 으로 오므로 돌려준 항목 수를 확인한다: ope/STOR 는 만든 STOR 표({ STOR: {…} }, 메시지 없음 — 라이브 2026-10-21), PUT 은 넣은 항목 */
export async function storyData(req: Request, P: FramePayloads): Promise<void> {
  const items = (r: any, db: string) => Object.keys(r?.[db] ?? {}).length
  const expect = (r: any, db: string, want: number, what: string) => {
    if (items(r, db) !== want) throw new Error(`${what}: ${items(r, db)}/${want} — ${r?.message ?? String(JSON.stringify(r) ?? 'no answer').slice(0, 200)}`)
  }
  expect(await req('POST', '/ope/STOR', { Argument: { SEIS_ECC: { INC_SEIS_ECC: true, SEIS_ECC_VALUE: 5 }, WIND_ECC: { INC_WIND_ECC: true, WIND_ECC_VALUE: 15 } } }), 'STOR', Object.keys(P.STOR).length, 'ope/STOR')
  for (const db of DB_AFTER_STOR) expect(await req('PUT', `/db/${db}`, { Assign: (P as any)[db] }), db, Object.keys((P as any)[db]).length, `PUT ${db}`)
}

/** 해석 호출 수 — (층 자료) + 저장 + doc/anal */
export const analyzeCalls = (story = true) => (story ? STORY_CALLS : 0) + 2
/** 해석 — 층 자료 다시 만들기 → 저장(save, 저장 안 된 문서의 해석은 확인 창: gen-api-cautions.md 2) → doc/anal.
    화면(actions/frame.ts)·runRound·라이브 스크립트가 모두 이 순서를 쓴다. story = false: 방금 sendFrame 으로 보낸 문서(층 자료가 이미 새것) */
export async function analyze(req: Request, P: FramePayloads, save: () => Promise<unknown>, story = true): Promise<void> {
  if (story) await storyData(req, P)
  await save()
  expectOk(await req('POST', '/doc/anal', {}), 'doc/anal')
}

/** Gen 화면을 ISO 전체 보기로 (Steel 앱 build.ts 와 같은 방법). view/ANGLE 은 각도만 바꾸고 확대는 그대로라 doc/new 직후 원점 근처가
    크게 확대된 채 남는다. 맞춤 전용 API 는 없고 view/CAPTURE 의 ZOOM_LEVEL 100(Zoom Fit)이 캡처 뒤에도 화면에 남는다(라이브 2026-10-19,
    Steel 앱). 작은 PNG 하나가 저장 폴더에 남는다. 화면 조작이라 실패해도 모델 생성은 성공으로 둔다 — 취소 플래그는 다음 호출에서 다시 걸린다 */
export const VIEW_CALLS = 2
export async function fitView(req: Request, pngPath: string): Promise<boolean> {
  try {
    await req('POST', '/view/ANGLE', { Argument: { HORIZONTAL: 30, VERTICAL: 15 } })
    await req('POST', '/view/CAPTURE', { Argument: { EXPORT_PATH: pngPath, WIDTH: 400, HEIGHT: 300, ZOOM_LEVEL: 100 } })
    return true
  } catch { return false }
}

export interface Equilibrium { gen: number; app: number }
export interface FrameAnalysis {
  /** 케이스 → Gen 반력 합 vs 앱 하중 합 (DL·LL·WX·WY, 적설 시 SL·LF) */
  equilibrium: Record<string, Equilibrium>
  story: StoryTables
  /** 기둥 강축 휨이 일어나는 골조 방향 (WX 에서 Moment-y vs Moment-z 로 판별) */
  colStrongAxis: 'X' | 'Y'
  /** 표 회수 실패 (표 종류 → 메시지) — 해당 층 지표는 '확인 불가' */
  missing: Record<string, string>
}

/** 표 회수 호출 수 (진행 막대) */
export const COLLECT_CALLS = 1 + 13 + 2 + 1

/** 해석 결과 회수 (층 표·고유치·평형·강축). 표 하나가 실패해도 나머지는 계속 */
export async function collectAnalysis(req: Request, spec: FrameSpec, model: FrameModel, P: FramePayloads, log: (m: string) => void = () => {}): Promise<FrameAnalysis> {
  const g = gravityTotals(spec, model), sw = selfWeight(model, (s) => sectionArea(s, 'CN'))
  const snow = g.snow > 0
  const reac = await reactionSums(req, ['DL(ST)', 'LL(ST)', 'WX(ST)', 'WY(ST)', ...(snow ? ['SL(ST)', 'LF(ST)'] : [])])
  const equilibrium: FrameAnalysis['equilibrium'] = {
    DL: { gen: reac.DL?.FZ ?? NaN, app: g.dlExceptSelf + sw }, LL: { gen: reac.LL?.FZ ?? NaN, app: g.ll },
    WX: { gen: -(reac.WX?.FX ?? NaN), app: P.wind[0].base }, WY: { gen: -(reac.WY?.FY ?? NaN), app: P.wind[1].base },
    ...(snow ? { SL: { gen: reac.SL?.FZ ?? NaN, app: g.snow }, LF: { gen: reac.LF?.FZ ?? NaN, app: g.lf } } : {}),
  }

  const story: Record<string, unknown> = {}, missing: Record<string, string> = {}
  const tryTable = async (key: string, type: string, loads?: string[], extra?: object) => {
    try { story[key] = rows(await table(req, type, { loads, extra })) } catch (e: any) { missing[key] = e?.message ?? String(e); log(`${type}: ${missing[key]}`) }
  }
  await tryTable('mass', 'STORY_MASS')
  await tryTable('shearX', 'STORY_SHEAR_FORCE_COEFFICIENT', ['RX(RS)'])
  await tryTable('shearY', 'STORY_SHEAR_FORCE_COEFFICIENT', ['RY(RS)'])
  await tryTable('driftX', 'STORY_DRIFT_X', ['RX(RS)'])
  await tryTable('driftY', 'STORY_DRIFT_Y', ['RY(RS)'])
  await tryTable('dispX', 'STORY_DISPLACEMENT_X', ['RX(RS)'])
  await tryTable('dispY', 'STORY_DISPLACEMENT_Y', ['RY(RS)'])
  const SD = { ADDITIONAL: { SET_CALCULATION_METHOD: { STORY_DRIFT_METHOD: 'Drift at the Center of Mass', STORY_STIFFNESS_METHOD: 'Story Shear / Story Drift' } } }
  await tryTable('stiffX', 'STIFFNESS_IRREGULARITY_X', ['RX(RS)'], SD)
  await tryTable('stiffY', 'STIFFNESS_IRREGULARITY_Y', ['RY(RS)'], SD)
  await tryTable('torsionX', 'TORSIONAL_IRREGULARITY_X', ['RX(RS)'])
  await tryTable('torsionY', 'TORSIONAL_IRREGULARITY_Y', ['RY(RS)'])
  /* 倾覆弯矩 — 머리글에 같은 이름(각도별 Frame/Wall)이 반복되어 원본 표 그대로 둔다 (story.ts overturning) */
  for (const [key, lc] of [['otmX', 'RX(RS)'], ['otmY', 'RY(RS)']] as const) {
    try { story[key] = await table(req, 'OVERTURNING_MOMENT', { loads: [lc] }) } catch (e: any) { missing[key] = e?.message ?? String(e); log(`OVERTURNING_MOMENT ${lc}: ${missing[key]}`) }
  }
  const ev = await fetchEigen(req, log)
  if (ev.error) missing.eigen = ev.error
  story.eigen = ev.eigen

  const colIds = model.elements.filter((e) => e.role === 'column').map((e) => e.id)
  let my = 0, mz = 0
  for (const r of rows(await table(req, 'BEAMFORCE', { loads: ['WX(ST)'], keys: colIds }))) { my += Math.abs(n(r['Moment-y'])); mz += Math.abs(n(r['Moment-z'])) }
  return { equilibrium, story: story as unknown as StoryTables, colStrongAxis: my >= mz ? 'X' : 'Y', missing }
}

/** 주기·참여질량 — COMPONENTS 필수(EIGEN_COMPONENTS). Gen 오류 응답이면 한 번 재시도하고,
    응답 없이 끊겼으면(시간 초과·연결 실패) 같은 요청이 Gen 대기열에 쌓이기만 하므로 재시도하지 않는다 */
export async function fetchEigen(req: Request, log: (m: string) => void): Promise<{ eigen: StoryTables['eigen']; error?: string }> {
  let error: string | undefined
  for (let i = 0; i < 2; i++) {
    try {
      const eigen = parseEigen((await req('POST', '/post/TABLE', eigenRequest()))?.EV)
      if (eigen) return { eigen }
      error = 'no EIGENVALUE ANALYSIS table'
    } catch (e: any) {
      error = e?.message ?? String(e)
      log(`EIGENVALUEMODE try ${i + 1}: ${error}`)
      if (isConnectionError(e)) break
    }
  }
  return { eigen: null, error }
}

/** 조합별 요소력 (설계 검토 입력) */
export function collectForces(req: Request, model: FrameModel, P: FramePayloads, onProgress?: (done: number, total: number) => void): Promise<ElementForces> {
  return fetchElementForces(req, model.elements.map((e) => e.id), P.combos.map((c) => c.name), onProgress)
}

/** 평형 오차 (상대) — 0.1 % 넘으면 하중 전송 이상 */
export const equilibriumError = (e: Equilibrium) => Math.abs(e.gen - e.app) / Math.max(1e-9, Math.abs(e.app))

export interface FrameRound { spec: FrameSpec; model: FrameModel; P: FramePayloads; counts: SendCounts; analysis: FrameAnalysis; forces: ElementForces; review: StoryItem[]; design: FrameDesign }

/** 최적화 한 회 — 화면(actions/frame.ts)과 scripts/live-frame.ts --opt 공용. save = 전송 뒤 문서 저장(해석 확인 창 방지), stage = 진행 표시 */
export async function runRound(req: Request, spec: FrameSpec, o: { save(): Promise<void>; viewPath?: string; stage?(key: 'st_send' | 'st_anal' | 'st_results' | 'st_check', calls: number): void; log?(m: string): void; onSent?(model: FrameModel, P: FramePayloads, counts: SendCounts): void }): Promise<FrameRound> {
  const model = buildFrame(spec), P = framePayloads(spec, model)
  o.stage?.('st_send', SEND_CALLS + (o.viewPath ? VIEW_CALLS : 0))
  const counts = await sendFrame(req, P, model)
  if (o.viewPath) await fitView(req, o.viewPath)
  o.onSent?.(model, P, counts)
  o.stage?.('st_anal', analyzeCalls(false))
  await analyze(req, P, o.save, false) // sendFrame 이 층 자료를 막 만들었다
  o.stage?.('st_results', COLLECT_CALLS)
  const analysis = await collectAnalysis(req, spec, model, P, o.log)
  o.stage?.('st_results', P.combos.length)
  const forces = await collectForces(req, model, P)
  o.stage?.('st_check', 0)
  const review = storyReview(spec, model, analysis.story, analysis.colStrongAxis)
  const design = runFrameDesign(spec, designMembers(spec, model, analysis.colStrongAxis), forces, P.combos.map((c) => ({ name: c.name, seismic: c.seismic })), model)
  return { spec, model, P, counts, analysis, forces, review, design }
}

/** 상세 계산서 캡처 — 결과 그래픽 전환 → CAPTURE (dir 는 Gen PC 경로). 한 장 실패는 기록만 하고 계속, fatal(e) 이면 바로 던짐(취소).
    끝나면 ISO 전체·전처리 모드로 되돌린다. 반환: 장별 파일명·성공 여부 */
export async function captureGen(req: Request, shots: CaptureShot[], dir: string, stamp: string,
  o: { fatal?(e: unknown): boolean; onShot?(i: number, n: number, key: string): void } = {}): Promise<{ key: string; file: string; ok: boolean; error?: string }[]> {
  const out: { key: string; file: string; ok: boolean; error?: string }[] = []
  /* Gen NX 2027: pre 모드에서 RESULTGRAPHIC 은 'Post Mode is not available'(400). 모드는 CAPTURE 의 SET_MODE 로만 바뀌므로
     결과 그림 앞에서 post 가 아니면 모드 전환용 한 장을 먼저 찍는다 (라이브 2026-12-13, gen-api-cautions.md 8) */
  let mode = ''
  for (const [i, s] of shots.entries()) {
    o.onShot?.(i, shots.length, s.key)
    const file = captureFile(stamp, s.key)
    try {
      if (s.resultGraphic) {
        if (mode !== 'post') {
          expectOk(await req('POST', '/view/CAPTURE', { Argument: { EXPORT_PATH: `${dir}/${helperCaptureFile('mode')}`, ...CAPTURE_SIZE, ZOOM_LEVEL: 100, SET_MODE: 'post' } }), 'post mode')
          mode = 'post'
        }
        await req('POST', '/view/RESULTGRAPHIC', { Argument: s.resultGraphic })
      }
      expectOk(await req('POST', '/view/CAPTURE', { Argument: { EXPORT_PATH: `${dir}/${file}`, ...CAPTURE_SIZE, ZOOM_LEVEL: 100, ...s.capture, ...(s.resultGraphic ? { RESULT_GRAPHIC: s.resultGraphic } : {}) } }), `capture ${s.key}`)
      if (typeof s.capture.SET_MODE === 'string') mode = s.capture.SET_MODE
      out.push({ key: s.key, file, ok: true })
    } catch (e) {
      if (o.fatal?.(e)) throw e
      out.push({ key: s.key, file, ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  }
  await fitView(req, `${dir}/${helperCaptureFile('end')}`)
  return out
}

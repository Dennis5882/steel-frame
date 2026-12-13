/* 人字 가새 보의 불평형력 검토 (GB/T 50011-2010 8.2.6 第2款) — 순수. 식은 코드 KB 라이브러리(codes/lib/cn/gb50011-chevron.ts).
   - 대상: 가새 꼭짓점이 있는 보(가새 둘이 만나는 절점). 최상층(지붕) 보는 원문 注 대로 제외.
   - 「不计入支撑支点作用」: 보를 기둥 사이 단순보(지간 L)로 보고 꼭짓점의 횡지지·연직 지지를 모두 뺀다 (l1 = L).
     단순보 가정은 중앙 휨이 가장 큰 쪽이라 보 끝이 강접이어도 안전 측.
   - 하중: 중력 1.3(D + 0.5L) (지진 조합의 중력대표값, frameCombos 와 같음) + 꼭짓점 불평형 집중력 V + 보 축력 H/2.
     바닥하중은 Gen FBLA 양방향 분배와 같은 45° 규칙(패널 쪽 깊이 d/2 까지)으로 보에 싣고, 외곽 보 선하중·보 자중(78.5 kN/m³)을 더한다.
   - 검토: 보 검토 식(checkMember, 지진 조합 γRE)을 그대로 쓴다 — 강도 6.1.1·전단 6.1.3·횡비틀림 6.2.3 (βb 는 等分布 하중 값, 집중하중보다 작아 안전 측). */
import { checkMember, memberStatic, type ComboCheck, type MemberInput, type MemberStatic, type Station } from '../codes/cnFrameSteel'
import { chevronUnbalanced, type ChevronUnbalanced } from '../codes/lib/cn/gb50011-chevron'
import type { FrameModel, FrameSpec } from './types'
import type { DesignMember } from './design'
import { hSection } from './design'

export interface ChevronBeam {
  /** 보 설계 부재 번호, 꼭짓점 절점, 지간 (m), I 단에서 꼭짓점까지 (m) */
  member: number; apex: number; L: number; a: number
  /** 두 가새 설계 부재 번호 */
  braces: [number, number]
  force: ChevronUnbalanced
  /** 중력 1.3(D+0.5L) 선하중 최대값 (kN/m) — 계산서 표시용 */
  wMax: number
  st: MemberStatic
  check: ComboCheck
}

/** 계산서·화면에 쓰는 조합 이름 */
export const CHEVRON_COMBO = '1.3(D+0.5L)+Pub'
const STATIONS = 41

/** 人字 가새 보 검토 목록 (없으면 빈 배열). 가새 φ·fy 는 모델의 가새 단면으로 직접 계산 (μ = 1, design.ts 와 같음) —
    최적화가 종류별로 따로 검토해도 현재 가새 단면을 쓴다 */
export function chevronBeams(spec: FrameSpec, model: FrameModel, members: DesignMember[]): ChevronBeam[] {
  const ns = model.levels.length - 1
  const node = new Map(model.nodes.map((n) => [n.id, n]))
  const bracesAt = new Map<number, typeof model.elements>()
  for (const e of model.elements) if (e.role === 'brace') (bracesAt.get(e.n2) ?? bracesAt.set(e.n2, []).get(e.n2)!).push(e)
  const elemOf = new Map(model.elements.map((e) => [e.id, e]))
  const out: ChevronBeam[] = []

  for (const m of members) {
    if (m.role !== 'beam' || m.elements.length < 2) continue
    const els = m.elements.map((id) => elemOf.get(id)!)
    const level = els[0].story
    if (level >= ns) continue // 注: 顶层 제외
    const apexIdx = els.findIndex((e, i) => i > 0 && bracesAt.has(e.n1))
    if (apexIdx < 0) continue
    const apex = els[apexIdx].n1, br = bracesAt.get(apex)!
    if (br.length !== 2) continue
    const I = node.get(els[0].n1)!, J = node.get(els[els.length - 1].n2)!, P = node.get(apex)!
    const L = Math.hypot(J.x - I.x, J.y - I.y), a = Math.hypot(P.x - I.x, P.y - I.y)

    const braceIn = br.map((e) => {
      const s = hSection(e.section), lo = node.get(e.n1)!, hi = node.get(e.n2)!
      const h = hi.z - lo.z, len = Math.hypot(hi.x - lo.x, hi.y - lo.y, h)
      const st = memberStatic({ role: 'brace', section: s, grade: spec.material, L: len, muX: 1, muY: 1, l1: len, midLateralSupport: false,
        netArea: spec.design.netAreaRatio, seismicGrade: spec.design.seismicGrade })
      return { A: s.A, fy: st.st.fy, phi: Math.min(st.phiX, st.phiY), sin: h / len, cos: Math.hypot(hi.x - lo.x, hi.y - lo.y) / len }
    }) as [Parameters<typeof chevronUnbalanced>[0][0], Parameters<typeof chevronUnbalanced>[0][1]]
    const force = chevronUnbalanced(braceIn)

    /* 중력 선하중 w(x) (kN/m, 1.3(D+0.5L)) */
    const top = level === ns
    const qD = top ? spec.loads.roofDead : spec.loads.floorDead, qL = top ? spec.loads.roofLive : spec.loads.floorLive
    const ux = (J.x - I.x) / L, uy = (J.y - I.y) / L
    const depths: number[] = []
    for (const r of model.floorRegions) {
      if (r.level !== level) continue
      const k = r.nodes.indexOf(els[0].n1), k2 = r.nodes.indexOf(els[els.length - 1].n2), n = r.nodes.length
      if (k < 0 || k2 < 0 || !((k + 1) % n === k2 || (k2 + 1) % n === k)) continue
      /* 패널의 보 직각 방향 폭 */
      const perp = r.nodes.map((id) => { const p = node.get(id)!; return Math.abs(-(p.x - I.x) * uy + (p.y - I.y) * ux) })
      depths.push(Math.max(...perp))
    }
    const sec = hSection(m.section), self = sec.A * 1e-6 * 78.5
    const edge = els[0].edge ? (top ? spec.loads.edgeRoof : spec.loads.edgeFloor) : 0
    const w = (x: number) => {
      const t = depths.reduce((acc, d) => acc + Math.max(0, Math.min(x, L - x, d / 2)), 0)
      return 1.3 * (t * (qD + 0.5 * qL) + edge + self)
    }

    /* 단순보 위치력: 수치 적분 (Simpson 분할) */
    const n = 400, dx = L / n, xs = Array.from({ length: n + 1 }, (_, i) => i * dx), ws = xs.map(w)
    let W = 0, Mw0 = 0
    for (let i = 0; i < n; i++) { const wm = (ws[i] + ws[i + 1]) / 2, xm = (xs[i] + xs[i + 1]) / 2; W += wm * dx; Mw0 += wm * dx * xm }
    const RJ = (Mw0 + force.V * a) / L, RI = W + force.V - RJ
    const st = memberStatic(memberInput(spec, m, L))
    const stations: Station[] = []
    for (let s = 0; s < STATIONS; s++) {
      const x = L * s / (STATIONS - 1)
      let Wl = 0, Ml = 0
      for (let i = 0; i < n && xs[i] < x - 1e-12; i++) {
        const x1 = Math.min(xs[i + 1], x), wm = (w(xs[i]) + w(x1)) / 2, seg = x1 - xs[i]
        Wl += wm * seg; Ml += wm * seg * (x - (xs[i] + x1) / 2)
      }
      const past = x > a + 1e-9 ? 1 : 0
      stations.push({ N: -force.H / 2, Vx: 0, Vy: RI - Wl - past * force.V, Mx: RI * x - Ml - past * force.V * (x - a), My: 0 })
    }
    const check = { ...checkMember(memberInput(spec, m, L), st, CHEVRON_COMBO, true, stations), combo: CHEVRON_COMBO }
    out.push({ member: m.id, apex, L, a, braces: [br[0].member, br[1].member], force, wMax: Math.max(...ws), st, check })
  }
  return out
}

/** 「不计入支撑支点作用」: 꼭짓점 횡지지 없음 → l1 = L */
function memberInput(spec: FrameSpec, m: DesignMember, L: number): MemberInput {
  return {
    role: 'beam', section: hSection(m.section), grade: spec.material, L, muX: 1, muY: 1, l1: L, midLateralSupport: false,
    netArea: spec.design.netAreaRatio, seismicGrade: spec.design.seismicGrade,
  }
}

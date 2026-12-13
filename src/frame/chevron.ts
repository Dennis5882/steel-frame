/* 人字 가새 보의 불평형력 검토 (GB/T 50011-2010 8.2.6 第2款) — 순수.
   조항 규칙(불평형력 식·지붕 제외·중력 1.3(D+0.5L)·단순보 l1 = L·보 검토)은 코드 KB 라이브러리 codes/lib/cn/gb50011-chevron.ts.
   이 파일은 앱 모델에서 입력만 만든다:
   - 대상 보: 가새 둘이 만나는 꼭짓점 절점이 보 중간에 있는 보.
   - 가새 φ·fy: 모델의 가새 단면으로 직접 계산 (μ = 1, design.ts 와 같음) — 최적화가 종류별로 따로 검토해도 현재 가새 단면을 쓴다.
   - 중력 선하중: 바닥하중을 Gen FBLA 양방향 분배와 같은 45° 규칙(패널 쪽 깊이 d/2 까지)으로 보에 싣고,
     외곽 보 선하중·보 자중(78.5 kN/m³)을 더한다. */
import { memberStatic, type ComboCheck, type MemberStatic } from '../codes/cnFrameSteel'
import { chevronApplies, chevronBeamCheck, chevronGravity, chevronUnbalanced, type ChevronBrace, type ChevronUnbalanced } from '../codes/lib/cn/gb50011-chevron'
import type { FrameModel, FrameSpec } from './types'
import type { DesignMember } from './design'
import { hSection } from './design'

export { CHEVRON_COMBO } from '../codes/lib/cn/gb50011-chevron'

export interface ChevronBeam {
  /** 보 설계 부재 번호, 꼭짓점 절점, 지간 (m), I 단에서 꼭짓점까지 (m) */
  member: number; apex: number; L: number; a: number
  /** 두 가새 설계 부재 번호 */
  braces: [number, number]
  force: ChevronUnbalanced
  /** 중력 1.3(D+0.5L) 선하중 최대값 (kN/m) — 계산서 표시용 */
  wMax: number
  /** 이 검토의 고정 성질 (l1 = L, μ = 1) — 계산서 상세가 지배 조합이 불평형력일 때 쓴다 */
  st: MemberStatic
  check: ComboCheck
}

/** 人字 가새 보 검토 목록 (없으면 빈 배열) */
export function chevronBeams(spec: FrameSpec, model: FrameModel, members: DesignMember[]): ChevronBeam[] {
  const roof = model.levels.length - 1
  const node = new Map(model.nodes.map((n) => [n.id, n]))
  const bracesAt = new Map<number, typeof model.elements>()
  for (const e of model.elements) if (e.role === 'brace') (bracesAt.get(e.n2) ?? bracesAt.set(e.n2, []).get(e.n2)!).push(e)
  const elemOf = new Map(model.elements.map((e) => [e.id, e]))
  const out: ChevronBeam[] = []

  for (const m of members) {
    if (m.role !== 'beam' || m.elements.length < 2) continue
    const els = m.elements.map((id) => elemOf.get(id)!)
    const level = els[0].story
    if (!chevronApplies(level, roof)) continue
    const apexIdx = els.findIndex((e, i) => i > 0 && bracesAt.has(e.n1))
    if (apexIdx < 0) continue
    const apex = els[apexIdx].n1, br = bracesAt.get(apex)!
    if (br.length !== 2) continue
    const I = node.get(els[0].n1)!, J = node.get(els[els.length - 1].n2)!, P = node.get(apex)!
    const L = Math.hypot(J.x - I.x, J.y - I.y), a = Math.hypot(P.x - I.x, P.y - I.y)

    const braceIn = br.map((e): ChevronBrace => {
      const s = hSection(e.section), lo = node.get(e.n1)!, hi = node.get(e.n2)!
      const h = hi.z - lo.z, len = Math.hypot(hi.x - lo.x, hi.y - lo.y, h)
      const st = memberStatic({ role: 'brace', section: s, grade: spec.material, L: len, muX: 1, muY: 1, l1: len, midLateralSupport: false,
        netArea: spec.design.netAreaRatio, seismicGrade: spec.design.seismicGrade })
      return { A: s.A, fy: st.st.fy, phi: Math.min(st.phiX, st.phiY), sin: h / len, cos: Math.hypot(hi.x - lo.x, hi.y - lo.y) / len }
    })
    const force = chevronUnbalanced([braceIn[0], braceIn[1]])

    /* 바닥 패널 중 이 보를 변으로 갖는 것의 보 직각 방향 폭 */
    const ux = (J.x - I.x) / L, uy = (J.y - I.y) / L
    const depths: number[] = []
    for (const r of model.floorRegions) {
      if (r.level !== level) continue
      const k = r.nodes.indexOf(els[0].n1), k2 = r.nodes.indexOf(els[els.length - 1].n2), n = r.nodes.length
      if (k < 0 || k2 < 0 || !((k + 1) % n === k2 || (k2 + 1) % n === k)) continue
      const perp = r.nodes.map((id) => { const p = node.get(id)!; return Math.abs(-(p.x - I.x) * uy + (p.y - I.y) * ux) })
      depths.push(Math.max(...perp))
    }
    const sec = hSection(m.section), self = sec.A * 1e-6 * 78.5
    const edge = els[0].edge ? spec.loads.edgeFloor : 0 // 지붕 보는 대상 밖
    const { floorDead: qD, floorLive: qL } = spec.loads
    const w = (x: number) => {
      const t = depths.reduce((acc, d) => acc + Math.max(0, Math.min(x, L - x, d / 2)), 0)
      return chevronGravity(t * qD + edge + self, t * qL)
    }
    const r = chevronBeamCheck({ section: sec, grade: spec.material, netArea: spec.design.netAreaRatio, seismicGrade: spec.design.seismicGrade, L, a, w, force })
    out.push({ member: m.id, apex, L, a, braces: [br[0].member, br[1].member], force, wMax: r.wMax, st: r.st, check: r.check })
  }
  return out
}

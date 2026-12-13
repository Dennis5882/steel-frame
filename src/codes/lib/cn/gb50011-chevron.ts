/* GB/T 50011-2010 (2024年版) 8.2.6 第2款 — 人字支撑·V形支撑 框架梁의 支撑 屈曲 시 不平衡力.
   원문 KB: ../knowledge/gb50011-2010/08-多层和高层钢结构房屋/8.2.md, 条文说明 8.2.6.
   「人字支撑和V形支撑的框架梁在支撑连接处应保持连续，并按不计入支撑支点作用的梁验算重力荷载和支撑屈曲时不平衡力作用下的承载力；
     不平衡力应按受拉支撑的最小屈服承载力和受压支撑最大屈曲承载力的0.3倍计算。」 注: 顶层和出屋面房间的梁可不执行本款.
   条文说明: 不平衡集中力 = 受拉支撑的竖向分量 − 受压支撑屈曲压力竖向分量의 30%.
   - 受拉支撑 最小屈服承载力 = A·fy (fy = 屈服强度 표준값, GB 50017 表4.4.1 두께별)
   - 受压支撑 最大屈曲承载力 = φ·A·fy (φ = 축심 압축 안정계수, GB 50017 附录 D)
   두 가새 중 어느 쪽이 인장이 되어도 되도록 두 경우를 모두 보고 연직 불평형력이 큰 쪽을 돌려준다.
   보 검토(chevronBeamCheck): 「不计入支撑支点作用」 → 기둥 사이 단순보(지간 L), 꼭짓점의 연직·횡지지 없음(l1 = L, μ = 1).
     단순보 가정은 중앙 휨이 가장 큰 쪽이라 보 끝이 강접이어도 안전 측.
     하중 = 중력 1.3(D + 0.5L) (GB 50011 5.1.3 重力荷载代表值 × 5.4.1 γG) + 꼭짓점 V + 보 축압 H/2 (양쪽 기둥이 반씩 받는다고 봄).
     검토 = GB 50017 보 검토(checkMember, 지진 조합 γRE): 강도 6.1.1·전단 6.1.3·횡비틀림 6.2.3(βb 는 等分布 값, 집중하중보다 작아 안전 측)
     + 축압 H/2 에 대한 압축휨 안정 8.2.5 (beamColumn).
   단위: A mm², fy N/mm², 결과 kN. 순수 함수 — 앱 의존 없음. */
import { checkMember, memberStatic, type ComboCheck, type HSection, type MemberStatic, type SteelGrade, type Station } from './gb50017-frame-member'

export interface ChevronBrace {
  /** 단면적 (mm²), 屈服强度 fy (N/mm²), 축심 압축 안정계수 φ */
  A: number; fy: number; phi: number
  /** 가새 축과 수평면이 이루는 각의 sin·cos */
  sin: number; cos: number
}

export interface ChevronUnbalanced {
  /** 보에 가해지는 연직 불평형 집중력 (kN, 아래 방향 +) */
  V: number
  /** 같은 경우의 수평 분력 합 (kN) — 보 축력으로 전달 */
  H: number
  /** 인장 가새 (0 | 1) */
  tension: 0 | 1
  /** 인장 가새 최소 항복내력 A·fy, 압축 가새 최대 좌굴내력 φ·A·fy (kN) */
  Ny: number; Ncr: number
}

/** 8.2.6-2 不平衡力: V = A_t·fy·sinθ_t − 0.3·φ·A_c·fy·sinθ_c, H = A_t·fy·cosθ_t + 0.3·φ·A_c·fy·cosθ_c */
export function chevronUnbalanced(braces: [ChevronBrace, ChevronBrace]): ChevronUnbalanced {
  for (const b of braces) if (!(b.A > 0 && b.fy > 0 && b.phi > 0 && b.phi <= 1 && b.sin > 0 && b.cos >= 0)) throw new Error('GB 50011 8.2.6-2: invalid brace input')
  const one = (t: 0 | 1): ChevronUnbalanced => {
    const bt = braces[t], bc = braces[1 - t]
    const Ny = bt.A * bt.fy / 1e3, Ncr = bc.phi * bc.A * bc.fy / 1e3
    return { V: Ny * bt.sin - 0.3 * Ncr * bc.sin, H: Ny * bt.cos + 0.3 * Ncr * bc.cos, tension: t, Ny, Ncr }
  }
  const a = one(0), b = one(1)
  return Math.abs(b.V) > Math.abs(a.V) ? b : a
}

/** 注: 顶层和出屋面房间的梁可不执行本款 — 대상 층(level < 지붕 층)이면 true */
export const chevronApplies = (level: number, roofLevel: number) => level < roofLevel

/** 重力荷载代表值 (5.1.3: 恒 + 0.5 楼面活) × γG (5.4.1, 2024年版 1.3) — 면하중·선하중 어느 단위든 같은 계수 */
export const CHEVRON_GAMMA_G = 1.3
export const CHEVRON_LIVE_PSI = 0.5
export const chevronGravity = (dead: number, live: number) => CHEVRON_GAMMA_G * (dead + CHEVRON_LIVE_PSI * live)

/** 계산서·화면에 쓰는 하중 조합 이름 */
export const CHEVRON_COMBO = '1.3(D+0.5L)+Pub'

export interface ChevronBeamInput {
  section: HSection; grade: SteelGrade; netArea: number; seismicGrade: 1 | 2 | 3 | 4
  /** 기둥 사이 지간 L, I 단에서 꼭짓점까지 a (m) */
  L: number; a: number
  /** 계수 중력 선하중 w(x) (kN/m, chevronGravity 적용 값, 보 자중 포함), x = I 단에서 거리 (m) */
  w: (x: number) => number
  force: ChevronUnbalanced
}

export interface ChevronBeamCheck {
  st: MemberStatic; check: ComboCheck
  /** 위치별 단면력 (I…J 등간격) */
  stations: Station[]
  /** 선하중 최대값 (kN/m) */
  wMax: number
}

/** 8.2.6-2 보 검토. 단면력은 단순보 평형 — w 는 사다리꼴 적분(n 분할), 위치는 stations 개 등간격 (n 은 stations − 1 의 배수) */
export function chevronBeamCheck(p: ChevronBeamInput, stations = 41, n = 400): ChevronBeamCheck {
  const { L, a, force } = p
  if (!(L > 0 && a > 0 && a < L)) throw new Error('GB 50011 8.2.6-2: 0 < a < L')
  if (n % (stations - 1) !== 0) throw new Error('chevronBeamCheck: n must be a multiple of stations - 1')
  const dx = L / n, ws = Array.from({ length: n + 1 }, (_, i) => p.w(i * dx))
  /* 누적 하중 W(x) = ∫w, 누적 1차 모멘트 Q(x) = ∫w·ξ  →  x 왼쪽 하중의 x 점 모멘트 = x·W − Q */
  const W = [0], Q = [0]
  for (let i = 0; i < n; i++) { const wm = (ws[i] + ws[i + 1]) / 2; W.push(W[i] + wm * dx); Q.push(Q[i] + wm * dx * (i + 0.5) * dx) }
  const RJ = (Q[n] + force.V * a) / L, RI = W[n] + force.V - RJ
  const input = { role: 'beam' as const, section: p.section, grade: p.grade, L, muX: 1, muY: 1, l1: L, midLateralSupport: false,
    netArea: p.netArea, seismicGrade: p.seismicGrade, beamColumn: true }
  const st = memberStatic(input)
  const out: Station[] = [], step = n / (stations - 1)
  for (let s = 0; s < stations; s++) {
    const i = s * step, x = i * dx, past = x > a + 1e-9 ? 1 : 0
    out.push({ N: -force.H / 2, Vx: 0, Vy: RI - W[i] - past * force.V, Mx: RI * x - (x * W[i] - Q[i]) - past * force.V * (x - a), My: 0 })
  }
  const check = { ...checkMember(input, st, CHEVRON_COMBO, true, out), combo: CHEVRON_COMBO }
  return { st, check, stations: out, wMax: Math.max(...ws) }
}

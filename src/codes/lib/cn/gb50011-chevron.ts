/* GB/T 50011-2010 (2024年版) 8.2.6 第2款 — 人字支撑·V形支撑 框架梁의 支撑 屈曲 시 不平衡力.
   원문 KB: ../knowledge/gb50011-2010/08-多层和高层钢结构房屋/8.2.md, 条文说明 8.2.6.
   「人字支撑和V形支撑的框架梁在支撑连接处应保持连续，并按不计入支撑支点作用的梁验算重力荷载和支撑屈曲时不平衡力作用下的承载力；
     不平衡力应按受拉支撑的最小屈服承载力和受压支撑最大屈曲承载力的0.3倍计算。」 注: 顶层和出屋面房间的梁可不执行本款.
   条文说明: 不平衡集中力 = 受拉支撑的竖向分量 − 受压支撑屈曲压力竖向分量의 30%.
   - 受拉支撑 最小屈服承载力 = A·fy (fy = 屈服强度 표준값, GB 50017 表4.4.1 두께별)
   - 受压支撑 最大屈曲承载力 = φ·A·fy (φ = 축심 압축 안정계수, GB 50017 附录 D)
   두 가새 중 어느 쪽이 인장이 되어도 되도록 두 경우를 모두 보고 연직 불평형력이 큰 쪽을 돌려준다.
   단위: A mm², fy N/mm², 결과 kN. 순수 함수 — 앱 의존 없음. */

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

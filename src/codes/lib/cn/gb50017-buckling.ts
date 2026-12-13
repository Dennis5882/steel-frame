/* GB 50017-2017 附录 D — 축심 압축 부재 안정계수 φ (식 D.0.5-1·2, 表 D.0.5 α1·α2·α3).
   원문 KB: ../knowledge/gb50017-2017. 단위 N·mm. 순수 함수 — 앱 의존 없음. */

export type Curve = 'a' | 'b' | 'c' | 'd'

/** λn = (λ/π)√(fy/E). λn ≤ 0.215 → 1 − α1λn², 그 외 D.0.5-2 (≤ 1) */
export function bucklingPhi(lambda: number, fy: number, E = 206000, curve: Curve = 'b'): number {
  const n = lambda / Math.PI * Math.sqrt(fy / E)
  const values = curve === 'a' ? [.41, .986, .152] : curve === 'b' ? [.65, .965, .3] : curve === 'c' ? [.73, n <= 1.05 ? .906 : 1.216, n <= 1.05 ? .595 : .302] : [1.35, n <= 1.05 ? .868 : 1.375, n <= 1.05 ? .915 : .432]
  if (n <= .215) return 1 - values[0] * n * n
  const x = values[1] + values[2] * n + n * n
  return Math.min(1, 2 / (x + Math.sqrt(Math.max(0, x * x - 4 * n * n))))
}

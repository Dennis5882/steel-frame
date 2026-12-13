/* 규준 식 라이브러리 동기화 — 원본 E:/MIDAS PROGRAM/COde/CN/lib/*.ts → src/codes/lib/cn/ (읽기 전용 사본).
   식은 원본에서만 고친다(사용자 결정 2026-12-13). Vercel 은 프로젝트 폴더만 올리므로 사본을 저장소에 둔다.
   Run: npm run sync-codes            (복사)
        node scripts/sync-codes.mjs --check   (사본이 원본과 같은지 — verify 첫 단계. 원본 폴더가 없으면 건너뜀)
   원본 위치는 환경변수 CODE_LIB_CN 으로 바꿀 수 있다. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SRC = process.env.CODE_LIB_CN ?? 'E:/MIDAS PROGRAM/COde/CN/lib'
const DST = resolve(import.meta.dirname, '..', 'src/codes/lib/cn')
const check = process.argv.includes('--check')
const norm = (s) => s.replace(/\r\n/g, '\n')
const tsFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.ts')).sort() : [])

if (!existsSync(SRC)) {
  console.log(`code lib source not found (${SRC}) — ${check ? 'check skipped' : 'nothing copied'}`)
  process.exit(check ? 0 : 1)
}
const src = tsFiles(SRC), dst = tsFiles(DST)
if (!src.length) { console.error(`no .ts files in ${SRC}`); process.exit(1) }

if (check) {
  const bad = []
  for (const f of src) if (!dst.includes(f) || norm(readFileSync(join(SRC, f), 'utf8')) !== norm(readFileSync(join(DST, f), 'utf8'))) bad.push(f)
  for (const f of dst) if (!src.includes(f)) bad.push(`${f} (not in source)`)
  if (bad.length) { console.error(`code lib copy differs from source: ${bad.join(', ')} — run npm run sync-codes (edit formulas in ${SRC} only)`); process.exit(1) }
  console.log(`code lib copy matches source (${src.length} files)`)
  process.exit(0)
}

mkdirSync(DST, { recursive: true })
for (const f of dst) if (!src.includes(f)) rmSync(join(DST, f))
for (const f of src) writeFileSync(join(DST, f), norm(readFileSync(join(SRC, f), 'utf8')))
console.log(`copied ${src.length} files: ${SRC} → src/codes/lib/cn`)

// Verificacion de SOLO LECTURA contra el servidor en marcha: genera los informes PDF de varios
// modulos y descarga el adjunto de radicado MAS ANTIGUO (el primero en quedar fuera de alcance
// cuando los adjuntos vivian dentro de cada release). No escribe nada salvo una sesion temporal
// del superadministrador, que se borra al terminar.
//
// Uso: node --env-file=<.env> scripts/verify-reports.mjs

import { pool, query } from '../server/db.mjs'
import { createSessionToken, hashToken } from '../server/security.mjs'

const BASE = `http://127.0.0.1:${process.env.PORT || 3100}/api`

async function main() {
  const admin = await query(
    `SELECT m.id FROM memberships m JOIN roles r ON r.id = m.role_id WHERE r.key = 'SUPERADMIN' AND m.active ORDER BY m.id LIMIT 1`)
  const token = createSessionToken()
  await query(`INSERT INTO sessions (token_hash, membership_id, expires_at, user_agent) VALUES ($1,$2,NOW() + INTERVAL '5 minutes','verify-reports')`,
    [hashToken(token), admin.rows[0].id])
  const headers = { Cookie: `sgimr_session=${token}` }
  let failures = 0
  async function probe(label, path) {
    const res = await fetch(BASE + path, { headers })
    const body = Buffer.from(await res.arrayBuffer())
    const isPdf = body.subarray(0, 5).toString() === '%PDF-'
    const ok = res.status === 200 && (path.endsWith('.pdf') || path.includes('report') ? isPdf : body.length > 0)
    if (!ok) failures += 1
    console.log(`${ok ? 'OK   ' : 'FALLO'} ${label} · ${res.status} · ${Math.round(body.length / 1024)} KB`)
  }
  try {
    await probe('Informe Asistencias Técnicas', '/almera/assistances/report.pdf')
    await probe('Informe Radicados', '/radicados/report.pdf')
    const survey = await query(`SELECT id FROM surveys WHERE status <> 'BORRADOR' ORDER BY id LIMIT 1`)
    if (survey.rows[0]) await probe('Informe Encuesta', `/surveys/${survey.rows[0].id}/report.pdf`)
    await probe('Informe Mapa de riesgos', '/risks/report.pdf')
    const oldest = await query(
      `SELECT a.id, a.radicado_id, a.original_name, r.numero_radicado, a.created_at FROM radicado_adjuntos a
       JOIN radicados r ON r.id = a.radicado_id WHERE r.deleted_at IS NULL ORDER BY a.created_at, a.id LIMIT 1`)
    const total = await query('SELECT COUNT(*)::int AS n FROM radicado_adjuntos')
    console.log(`Adjuntos de radicados registrados en la base: ${total.rows[0].n}`)
    if (oldest.rows[0]) {
      const row = oldest.rows[0]
      await probe(`Adjunto más antiguo (${row.numero_radicado}, ${new Date(row.created_at).toISOString().slice(0, 10)})`, `/radicados/${row.radicado_id}/adjuntos/${row.id}`)
    }
  } finally {
    await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)])
  }
  if (failures) process.exitCode = 1
}

main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => pool.end())

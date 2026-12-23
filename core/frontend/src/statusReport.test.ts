import { describe, expect, it } from 'vitest'
import type { SyncErrorDetail, SyncStats } from './sync'
import { buildStatusReport, fmtAgo, fmtBytes, fmtStamp, headlineText, scrub, syncErrorDetailText, type ModuleReport, type ServerCheck, type StatusReportInput } from './statusReport'

const NOW = Date.parse('2026-03-04T10:05:00Z')

const stats = (over: Partial<SyncStats> = {}): SyncStats => ({ moduleKey: 'testmod', lastOkAt: NOW - 20_000, lastDurationMs: 400, runs: 3, failures: 0, bytesDown: 2870, bytesUp: 0, rowsDown: 0, rowsUp: 0, ...over })

const mod = (over: Partial<ModuleReport> = {}): ModuleReport => ({ title: 'Milchkühe', status: 'synced', pending: 0, error: null, detail: null, stats: stats(), ...over })

const serverOk: ServerCheck = {
  loading: false,
  ms: 23,
  error: null,
  data: { server_time: '2026-03-04T10:05:00Z', started_at: '2026-03-04T09:28:00Z', instanz: null, db: { ok: true, ms: 2, size_bytes: 84_000_000 } },
}
const serverDown: ServerCheck = { loading: false, ms: null, error: 'Server antwortet nicht (Failed to fetch)', data: null }

const input = (over: Partial<StatusReportInput> = {}): StatusReportInput => ({
  now: NOW,
  url: 'https://fmis.example.test/dairy',
  userAgent: 'Mozilla/5.0 (Testgerät) Testbrowser/1.0',
  online: true,
  modules: [mod()],
  server: serverOk,
  storage: { usage: 76_000_000, quota: 10_800_000_000, persisted: true },
  app: { commit: 'abc1234def5678', commit_date: '2026-03-04T09:07:00Z', build_time: '2026-03-04T09:08:00Z' },
  live: { commit: 'abc1234def5678', commit_date: '2026-03-04T09:07:00Z', build_time: '2026-03-04T09:08:00Z' },
  ...over,
})

const pullFailed: SyncErrorDetail = { step: 'pull', area: 'server', request: 'GET /betrieb/sync/pull', message: 'TypeError: Failed to fetch', at: NOW - 60_000 }

describe('Statustext zum Kopieren', () => {
  it('alles in Ordnung: Kopf, Module, Dienste, Speicher, Fassung, Browser', () => {
    const text = buildStatusReport(input())
    expect(text).toBe(
      [
        `FMIS Status · ${fmtStamp('2026-03-04T10:05:00Z')} · https://fmis.example.test/dairy`,
        '✓ Alles in Ordnung: Daten sind gesendet, Server und Datenbank antworten.',
        '',
        'Abgleich je Modul',
        '- Milchkühe: ✓ in Ordnung · alles gesendet · letzter Abgleich vor 20 s (0.4 s)',
        '  seit dem Öffnen: 0 Zeilen geholt (2.8 kB), 0 gesendet (0 B)',
        '',
        'Dienste',
        'Server: ✓ antwortet in 23 ms',
        'Datenbank: ✓ in Ordnung (2 ms), 80.1 MB',
        `Server läuft seit: ${fmtStamp('2026-03-04T09:28:00Z')}`,
        'Netz dieses Geräts: ✓ online',
        '',
        'Daten auf diesem Gerät',
        'Belegter Speicher: 72.5 MB von 10.06 GB (0.7 %)',
        'Vor dem Aufräumen geschützt: ✓ ja',
        '',
        'Programmversion',
        `Diese App: abc1234 vom ${fmtStamp('2026-03-04T09:07:00Z')}`,
        `Gebaut am: ${fmtStamp('2026-03-04T09:08:00Z')}`,
        `Auf dem Server: gleiche Fassung (abc1234, ${fmtStamp('2026-03-04T09:07:00Z')})`,
        'Browser: Mozilla/5.0 (Testgerät) Testbrowser/1.0',
        '',
      ].join('\n'),
    )
  })

  it('Fehler in einem Modul: übersetzter Text und technische Angabe stehen unter dem Modul', () => {
    const failed = mod({
      title: 'Betrieb',
      status: 'error',
      error: 'Keine Verbindung zum Server. Später nochmals versuchen.',
      detail: pullFailed,
      stats: stats({ moduleKey: 'betrieb', lastOkAt: null, lastDurationMs: null, runs: 3, failures: 3, bytesDown: 0 }),
    })
    const lines = buildStatusReport(input({ modules: [failed, mod()] })).split('\n')
    expect(lines[1]).toBe('⚠ Ein Abgleich meldet einen Fehler (siehe unten).')
    const i = lines.findIndex((l) => l.startsWith('- Betrieb:'))
    expect(lines.slice(i, i + 5)).toEqual([
      '- Betrieb: ✕ Fehler · alles gesendet · seit dem Öffnen der App noch nicht abgeglichen',
      '  seit dem Öffnen: 0 Zeilen geholt (0 B), 0 gesendet (0 B) · 3 von 3 Abgleichen fehlgeschlagen',
      '  Keine Verbindung zum Server. Später nochmals versuchen.',
      `  Technisch: Holen (Pull), Anfrage an den Server (GET /betrieb/sync/pull) · TypeError: Failed to fetch · ${fmtStamp(new Date(NOW - 60_000).toISOString(), true)}`,
      '- Milchkühe: ✓ in Ordnung · alles gesendet · letzter Abgleich vor 20 s (0.4 s)',
    ])
  })

  it('technische Angabe ohne aktuellen Fehlertext (gleicht gerade ab, offline) heisst «Letzter Fehler»', () => {
    const text = buildStatusReport(input({ modules: [mod({ status: 'syncing', detail: { ...pullFailed, step: 'push', area: 'local', request: null } })] }))
    expect(text).toContain('- Milchkühe: ⟳ gleicht ab …')
    expect(text).toContain('  Letzter Fehler, technisch: Senden (Push), lokale Datenbank · TypeError: Failed to fetch · ')
  })

  it('offene Änderungen: Anzahl je Modul und im Kopfsatz', () => {
    const text = buildStatusReport(input({ modules: [mod({ pending: 2 }), mod({ title: 'Tiergruppen', pending: 1 })] }))
    expect(text).toContain('⚠ 3 Änderungen sind noch nicht auf dem Server.')
    expect(text).toContain('- Milchkühe: ✓ in Ordnung · 2 noch nicht gesendet · ')
    expect(text).toContain('- Tiergruppen: ✓ in Ordnung · 1 noch nicht gesendet · ')
    expect(buildStatusReport(input({ modules: [mod({ pending: 1 })] }))).toContain('⚠ 1 Änderung ist noch nicht auf dem Server.')
  })

  it('Server nicht erreichbar, Gerät offline', () => {
    const text = buildStatusReport(input({ server: serverDown, online: false, modules: [mod({ status: 'offline' })], live: null }))
    expect(text).toContain('⚠ Server antwortet nicht (Failed to fetch). Deine Eingaben bleiben auf diesem Gerät und werden später gesendet.')
    expect(text).toContain('Server: ✕ nicht erreichbar\nDatenbank: –\nNetz dieses Geräts: ○ offline')
    expect(text).not.toContain('Server läuft seit')
    expect(text).toContain('Auf dem Server: Fassung nicht abrufbar')
  })

  it('Datenbank des Servers meldet einen Fehler; Testumgebung wird genannt', () => {
    const server: ServerCheck = { ...serverOk, data: { ...serverOk.data!, instanz: 'dev', db: { ok: false, fehler: 'timeout' } } }
    const text = buildStatusReport(input({ server }))
    expect(text).toContain('⚠ Die Datenbank des Servers antwortet nicht.')
    expect(text).toContain('Datenbank: ✕ Fehler (timeout)')
    expect(text).toContain('Instanz: Testumgebung')
  })

  it('fehlende Angaben: kein Modul, Prüfung läuft noch, kein Speicher, keine Fassung, kein Browser', () => {
    const text = buildStatusReport(
      input({
        modules: [],
        server: { loading: true, data: null, ms: null, error: null },
        storage: { usage: null, quota: null, persisted: null },
        app: { commit: null, commit_date: null, build_time: null },
        live: null,
        userAgent: '',
      }),
    )
    expect(text).toContain('\nPrüfe …\n')
    expect(text).toContain('Abgleich je Modul\nNoch kein Modul geöffnet.')
    expect(text).toContain('Server: wird geprüft …\nDatenbank: wird geprüft …')
    expect(text).toContain('Belegter Speicher: keine Angabe\nVor dem Aufräumen geschützt: keine Angabe')
    expect(text).toContain('Diese App: ohne Commit-Angabe\nGebaut am: –\nAuf dem Server: Fassung nicht abrufbar\nBrowser: keine Angabe')
  })

  it('neuere Fassung auf dem Server; Speicher ohne Schutz und ohne Obergrenze', () => {
    const live = { commit: 'fedcba9876543', commit_date: '2026-03-04T09:30:00Z', build_time: '2026-03-04T09:31:00Z' }
    const text = buildStatusReport(input({ live, storage: { usage: 1500, quota: null, persisted: false } }))
    expect(text).toContain(`Auf dem Server liegt eine neuere Fassung (fedcba9, ${fmtStamp('2026-03-04T09:30:00Z')}).`)
    expect(text).toContain('Belegter Speicher: 1.5 kB\nVor dem Aufräumen geschützt: nein')
    // ohne Commit auf dem Server: Bauzeit
    expect(buildStatusReport(input({ live: { ...live, commit: null } }))).toContain(`neuere Fassung (gebaut ${fmtStamp('2026-03-04T09:31:00Z')}).`)
  })

  it('gibt nichts Persönliches weiter: keine Parameter der Adresse, keine Mailadressen, keine Tokens', () => {
    const text = buildStatusReport(
      input({
        url: 'https://fmis.example.test/dairy/tierinfo?tier=00000000-0000-0000-0000-000000000001#oben',
        modules: [mod({ status: 'error', error: 'Gibt es schon: E-Mail «person@example.test» ist bereits erfasst.', detail: { ...pullFailed, message: 'Error: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abc123' } })],
      }),
    )
    expect(text.split('\n')[0]).toMatch(/ · https:\/\/fmis\.example\.test\/dairy\/tierinfo$/)
    expect(text).not.toContain('person@example.test')
    expect(text).not.toContain('eyJ')
    expect(text).toContain('E-Mail «[Mailadresse entfernt]» ist bereits erfasst.')
  })
})

describe('Bausteine der Status-Anzeige', () => {
  it('headlineText: ein Fehler des Servers geht einem Fehler im Modul vor', () => {
    expect(headlineText([{ status: 'error', pending: 0 }], serverDown)).toContain('Server antwortet nicht')
    expect(headlineText([{ status: 'error', pending: 4 }], serverOk)).toBe('⚠ Ein Abgleich meldet einen Fehler (siehe unten).')
    expect(headlineText([], serverOk)).toMatch(/^✓ Alles in Ordnung/)
  })

  it('syncErrorDetailText nennt die Anfrage nur, wenn der Fehler bei ihr auftrat', () => {
    expect(syncErrorDetailText(pullFailed)).toMatch(/^Holen \(Pull\), Anfrage an den Server \(GET \/betrieb\/sync\/pull\) · TypeError: Failed to fetch · \d{2}\.\d{2}\.2026, \d{2}:\d{2}:\d{2}$/)
    expect(syncErrorDetailText({ ...pullFailed, area: 'local' })).toMatch(/^Holen \(Pull\), lokale Datenbank · TypeError/)
    expect(syncErrorDetailText({ ...pullFailed, step: 'push', request: null })).toMatch(/^Senden \(Push\), Anfrage an den Server · TypeError/)
  })

  it('scrub lässt gewöhnlichen Text stehen', () => {
    const plain = 'Server antwortet nicht (Antwort 502). 3 von 3 Abgleichen fehlgeschlagen · GET /betrieb/sync/pull'
    expect(scrub(plain)).toBe(plain)
    expect(scrub('token=abcdefgh12345678 danach')).toBe('token= [entfernt] danach')
  })

  it('fmtBytes, fmtAgo, fmtStamp', () => {
    expect([fmtBytes(null), fmtBytes(0), fmtBytes(2870), fmtBytes(20_480), fmtBytes(84_000_000), fmtBytes(10_800_000_000)]).toEqual(['–', '0 B', '2.8 kB', '20 kB', '80.1 MB', '10.06 GB'])
    expect([fmtAgo(null, NOW), fmtAgo(NOW - 3000, NOW), fmtAgo(NOW - 20_000, NOW), fmtAgo(NOW - 600_000, NOW), fmtAgo(NOW - 3_900_000, NOW)]).toEqual(['seit dem Öffnen noch nicht', 'gerade eben', 'vor 20 s', 'vor 10 min', 'vor 1 h 5 min'])
    expect(fmtStamp('2026-03-04T10:05:00Z')).toMatch(/^\d{2}\.\d{2}\.2026, \d{2}:\d{2}$/)
    expect([fmtStamp(null), fmtStamp('kein Datum')]).toEqual(['–', '–'])
  })
})

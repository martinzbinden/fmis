import { describe, expect, it } from 'vitest'
import { alertText, buildReaderLists, deviceText, lactationText, MAX_ALERTS, vidText, type ReaderEntry } from './readerLists'

const today = '2026-11-12'
const entry = (p: Partial<ReaderEntry> = {}): ReaderEntry => ({
  earTag: 'CH113900000103',
  laufNr: '101',
  group: 'Ablammgruppe',
  facts: { lastBirth: '2026-03-12', pregnancy: { date: '2026-10-10', result: 'ja' }, lastService: '2026-09-20', nursing: 1 },
  ...p,
})

describe('deviceText', () => {
  it('Umlaute ausschreiben, Kommas und Leerraum weg, Unbekanntes als ?', () => {
    expect(deviceText('Lämmer,  Böcke')).toBe('Laemmer Boecke')
    expect(deviceText('Gruppe ñ')).toBe('Gruppe ?')
  })
})

describe('VID: Laufnummer, UID, Tage in Laktation, saugende Lämmer', () => {
  it('«101 (0010) 245d 1L»', () => {
    expect(vidText(entry(), 'gruppe', today)).toBe('101 (0010) 245d 1L')
    expect(vidText(entry(), 'traechtigkeit', today)).toBe('101 (0010) 245d 1L')
  })
  it('ohne saugende Lämmer kein «L», trockengestellt «trocken», ohne Geburt nur Nummer und UID', () => {
    expect(vidText(entry({ facts: { lastBirth: '2026-03-12', pregnancy: null, nursing: 0 } }), 'gruppe', today)).toBe('101 (0010) 245d')
    expect(vidText(entry({ dry: true, facts: { lastBirth: '2026-03-12', pregnancy: null, nursing: 0 } }), 'gruppe', today)).toBe('101 (0010) trocken')
    expect(vidText(entry({ facts: { lastBirth: null, pregnancy: null } }), 'gruppe', today)).toBe('101 (0010)')
    expect(lactationText(entry({ dry: true }), today)).toBe('trocken')
  })
  it('UID sind die vier grossen Ziffern der Marke: Schaf Kurzform, Rind ohne Prüfziffer', () => {
    expect(vidText(entry({ earTag: 'CH90000130' }), 'gruppe', today)).toBe('101 (0130) 245d 1L')
    expect(vidText(entry({ earTag: 'CH120900000203' }), 'gruppe', today)).toBe('101 (0020) 245d 1L')
  })
  it('ohne Laufnummer die kurze Ohrmarke, höchstens 20 Zeichen', () => {
    expect(vidText(entry({ laufNr: null }), 'gruppe', today)).toMatch(/^9000\.0010 \(0010\)/)
    const long = entry({ laufNr: '12345678', facts: { lastBirth: '2020-01-01', pregnancy: null, nursing: 12 } })
    expect(vidText(long, 'gruppe', today).length).toBeLessThanOrEqual(20)
  })
})

describe('Gruppenwechsel', () => {
  it('Alarm: letzte Ablammung und Gruppe', () => {
    expect(alertText(entry(), 'gruppe', today)).toBe('Abl 12.03. Ablammgru')
    expect(alertText(entry({ group: 'Stall' }), 'gruppe', today)).toBe('Abl 12.03. Stall')
  })
  it('ohne Ablammung nur die Gruppe, ohne beides kein Alarm', () => {
    expect(alertText(entry({ facts: { lastBirth: null, pregnancy: null }, group: 'Stall' }), 'gruppe', today)).toBe('Stall')
    expect(alertText(entry({ facts: null, group: null }), 'gruppe', today)).toBe('')
  })
})

describe('Trächtigkeitsuntersuchung', () => {
  it('Alarm: Belegung und letzte Untersuchung', () => {
    expect(alertText(entry(), 'traechtigkeit', today)).toBe('Bel 20.09. US ja 33T')
  })
  it('ohne Belegung nur die Untersuchung, ohne Untersuchung die Belegung', () => {
    const f = (over: object) => entry({ facts: { lastBirth: '2026-03-12', pregnancy: null, lastService: null, ...over } })
    expect(alertText(f({ pregnancy: { date: '2026-10-10', result: 'ja' } }), 'traechtigkeit', today)).toBe('US 10.10. ja 33T')
    expect(alertText(f({ lastService: '2026-09-20' }), 'traechtigkeit', today)).toBe('Bel 20.09. 53T US?')
  })
  it('Ergebnisse: leer und unsicher', () => {
    const e = (result: 'nein' | 'unsicher') => entry({ facts: { lastBirth: '2026-03-12', pregnancy: { date: '2026-10-10', result }, lastService: null } })
    expect(alertText(e('nein'), 'traechtigkeit', today)).toBe('US 10.10. leer 33T')
    expect(alertText(e('unsicher'), 'traechtigkeit', today)).toBe('US 10.10. ? 33T')
  })
  it('keine Untersuchung seit der Ablammung', () => {
    expect(alertText(entry({ facts: { lastBirth: '2026-03-12', pregnancy: null } }), 'traechtigkeit', today)).toBe('keine US seit Abl.')
  })
  it('alle Texte höchstens 20 Zeichen', () => {
    const long = entry({ laufNr: '12345678', facts: { lastBirth: '2020-01-01', pregnancy: { date: '2020-02-02', result: 'nein' } } })
    for (const v of ['gruppe', 'traechtigkeit'] as const) {
      expect(vidText(long, v, today).length).toBeLessThanOrEqual(20)
      expect(alertText(long, v, today).length).toBeLessThanOrEqual(20)
    }
  })
})

describe('buildReaderLists', () => {
  it('Link-Liste mit 15-stelliger Nummer, Alarm-Nummer und Dateikopf wie AgriLink', () => {
    const out = buildReaderLists([entry()], 'gruppe', today)
    const lines = out.linkList.split('\r\n')
    expect(lines[0]).toBe('[FileType]')
    expect(lines[1]).toBe('FileType=AgriLink Linklist File, File Version 1.00')
    expect(lines).toContain('[LinkList]')
    expect(lines).toContain('756000090000010,101 (0010) 245d 1L,1')
    const alerts = out.alertList.split('\r\n')
    expect(alerts[1]).toBe('FileType=AgriLink Alertlist File, File Version 1.00')
    expect(alerts).toContain('[AlertList]')
    expect(alerts).toContain('1,Abl 12.03. Ablammgru')
  })

  it('gleicher Alarmtext teilt sich eine Nummer, Tiere ohne Ablammung bekommen nur die Gruppe', () => {
    const a = entry()
    const b = entry({ earTag: 'CH113900000114', laufNr: '102' })
    const c = entry({ earTag: 'CH113900000125', laufNr: '103', facts: null })
    const out = buildReaderLists([a, b, c], 'gruppe', today)
    expect(out.stats).toEqual({ animals: 3, withAlert: 3, noTag: 0, alertOverflow: 0, alerts: 2 })
    expect(out.linkList).toContain('756000090000011,102 (0011) 245d 1L,1')
    expect(out.linkList).toContain('756000090000012,103 (0012),2')
  })

  it('Tiere ohne verwertbare Ohrmarke fehlen in der Liste', () => {
    const out = buildReaderLists([entry({ earTag: 'FR0099' })], 'gruppe', today)
    expect(out.stats.noTag).toBe(1)
    expect(out.linkList).not.toContain('FR0099')
  })

  it('mehr als 250 verschiedene Alarmtexte: der Rest bleibt ohne Alarm', () => {
    const many = Array.from({ length: MAX_ALERTS + 3 }, (_, i) =>
      entry({ earTag: `CH1139${String(i + 1).padStart(7, "0")}1`, laufNr: String(i), facts: { lastBirth: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), pregnancy: null } }),
    )
    const out = buildReaderLists(many, 'gruppe', today)
    expect(out.stats.alerts).toBe(MAX_ALERTS)
    expect(out.stats.alertOverflow).toBe(3)
    expect(out.linkList.split('\r\n').filter((l) => l.endsWith(',0')).length).toBe(3)
  })
})

describe('Zeilen fürs direkte Senden', () => {
  it('rows entsprechen der Link-Liste, mit Ohrmarke aus 15 Ziffern', () => {
    const out = buildReaderLists([entry(), entry({ earTag: 'CH113900000114', laufNr: '102' })], 'gruppe', today)
    expect(out.rows).toEqual([
      { iso: '756000090000010', vid: '101 (0010) 245d 1L', alert: 1 },
      { iso: '756000090000011', vid: '102 (0011) 245d 1L', alert: 1 },
    ])
    for (const r of out.rows) expect(r.iso).toMatch(/^\d{15}$/)
  })
})

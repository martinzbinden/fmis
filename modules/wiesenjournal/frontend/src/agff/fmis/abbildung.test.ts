import { describe, expect, it } from 'vitest'
import { aufenthalteVonTiere, einstellungsId, herdenVonTiere, herdeWeideNachFmis, laufhofZeichen, nachFmis, vonFmis, type TiereDaten } from './abbildung'

const g = (id: string, species = 'schafe') => ({ id, name: `Gruppe ${id}`, species, active: true, sort_order: 0, notes: null, updated_at: '2026-01-01T00:00:00Z', deleted_at: null })
const stay = (id: string, slot: 'stall' | 'weide', from: string, to: string | null, extra: Partial<TiereDaten['stays'][number]> = {}) => ({
  id, group_id: 'g1', slot, location_id: slot === 'stall' ? 'l1' : null, parcel_id: slot === 'weide' ? 'p1' : null, day_only: false,
  from_date: from, to_date: to, updated_at: '2026-01-01T00:00:00Z', deleted_at: null, ...extra,
})

describe('Abbildung FMIS ↔ AGFF', () => {
  it('Laufhof: Zeichen bleiben, altes Häkchen true = L, false = automatisch', () => {
    expect(['X', 'L', '0', true, 'true', false, 'false', null].map(laufhofZeichen)).toEqual(['X', 'L', '0', 'L', 'L', null, null, null])
  })

  it('Gaben: Spalten umbenannt, geplante bleiben draussen, zurück nur FMIS-Spalten', () => {
    const r = vonFmis('fertilization_entries', { id: 'a', duengung_code: 'RGv', track_id: 't', is_planned: false, incomplete: null })!
    expect(r).toMatchObject({ code: 'RGv', trip_id: 't', incomplete: false })
    expect(r).not.toHaveProperty('duengung_code')
    expect(vonFmis('fertilization_entries', { id: 'b', is_planned: true })).toBeNull()
    const z = nachFmis('fertilization_entries', { ...r, herde: 'x', updated_at: 'egal' }, ['id', 'duengung_code', 'track_id', 'incomplete'])
    expect(z).toEqual({ id: 'a', duengung_code: 'RGv', track_id: 't', incomplete: false })
  })

  it('Parzellen: source fields ↔ gelan, gespeicherte Quelle bleibt beim Zurückschreiben', () => {
    const r = vonFmis('parcels', { id: 'p', source: 'fields', farm_id: 'F1', favorit: null })!
    expect(r).toMatchObject({ source: 'gelan', farm_uid: 'F1', favorit: false })
    expect(nachFmis('parcels', { ...r, favorit: true }, ['id', 'source', 'farm_id', 'favorit'])).toEqual({ id: 'p', farm_id: 'F1', favorit: true })
  })

  it('JSON-Felder: Ernte und Brix als Objekt im Store, als Text im FMIS', () => {
    const ernte = { kg_je_einheit: 250, ts_pct: 35, flaeche_a: null }
    const u = vonFmis('usage_entries', { id: 'u', is_planned: false, ernte: JSON.stringify(ernte), messart: 'herbometer', klicks: 12 })!
    expect(u).toMatchObject({ ernte, messart: 'herbometer', klicks: 12 })
    expect(nachFmis('usage_entries', u, ['id', 'ernte', 'messart', 'klicks'])).toEqual({ id: 'u', ernte: JSON.stringify(ernte), messart: 'herbometer', klicks: 12 })
    expect(nachFmis('usage_entries', { id: 'v', ernte: null }, ['id', 'ernte'])).toEqual({ id: 'v', ernte: null })
    const d = vonFmis('daily_farm_log', { id: 'd', brix: '{"morgen":[8.5],"abend":[]}' })!
    expect(d.brix).toEqual({ morgen: [8.5], abend: [] })
    expect(vonFmis('daily_farm_log', { id: 'e', brix: 'kaputt' })!.brix).toBeNull()
    expect(nachFmis('daily_farm_log', d, ['id', 'brix']).brix).toBe('{"morgen":[8.5],"abend":[]}')
  })

  it('Lager: Grundriss, Chargen und Ballen als JSON-Text, Vorgaben für neue Zeilen (schema/0031)', () => {
    const plan = { breite_m: 8, tiefe_m: 5, bild: null, elemente: [{ id: 'e1', typ: 'box' }] }
    const o = vonFmis('lagerorte', { id: 'o', name: 'Heustock Test', plan: JSON.stringify(plan), aktiv: false })!
    expect(o.plan).toEqual(plan)
    const spalten = ['id', 'name', 'art', 'aktiv', 'sort_order', 'plan']
    expect(nachFmis('lagerorte', o, spalten)).toEqual({ id: 'o', name: 'Heustock Test', aktiv: false, art: 'heustock', sort_order: 0, plan: JSON.stringify(plan) })
    expect(nachFmis('lagerorte', { id: 'p', name: 'Silo Test', plan: null }, spalten)).toMatchObject({ plan: null, aktiv: true })
    const ballen = { anzahl: 12, art: 'rund', durchmesser_m: 1.25 }
    const e = vonFmis('stock_entnahmen', { id: 's', bis: '2026-08-01', art: 'umgelagert', chargen: '["u1","u2"]', ballen: JSON.stringify(ballen) })!
    expect(e).toMatchObject({ chargen: ['u1', 'u2'], ballen })
    const z = nachFmis('stock_entnahmen', e, ['id', 'bis', 'tage', 'bezug', 'art', 'chargen', 'ballen'])
    expect(z).toEqual({ id: 's', bis: '2026-08-01', tage: 7, bezug: 'fs', art: 'umgelagert', chargen: '["u1","u2"]', ballen: JSON.stringify(ballen) })
  })

  it('Weideleistung: Tabellen 1:1, JSON-Felder bleiben Text, Vorgaben für neue Zeilen (schema/0032)', () => {
    const posten = JSON.stringify([{ futtermittel_id: 'f1', kg_fs: 4 }])
    const r = vonFmis('stallrationen', { id: 'r', gilt_ab: '2027-04-01', herde_id: null, posten })!
    expect(r.posten).toBe(posten)
    expect(nachFmis('stallrationen', { id: 'r', gilt_ab: '2027-04-01', posten: null }, ['id', 'gilt_ab', 'herde_id', 'posten'])).toEqual({ id: 'r', gilt_ab: '2027-04-01', posten: '[]' })
    expect(nachFmis('futtermittel', { id: 'f', name: 'Heu Test' }, ['id', 'name', 'gruppe', 'quelle', 'aktiv', 'sort_order'])).toEqual({
      id: 'f', name: 'Heu Test', gruppe: 'grund', quelle: 'eigen', aktiv: true, sort_order: 0,
    })
    const w = nachFmis('weide_wochen', { id: 'w', bis: '2027-05-02', milch_kg: 3100, updated_at: 'x' }, ['id', 'bis', 'milch_kg', 'weidetage', 'abgeschlossen', 'hinweise_ok'])
    expect(w).toEqual({ id: 'w', bis: '2027-05-02', milch_kg: 3100, weidetage: 0, abgeschlossen: false, hinweise_ok: '[]' })
    expect(nachFmis('tierverkaeufe', { id: 't', datum: '2027-09-01' }, ['id', 'datum', 'kategorie', 'gewicht_art'])).toEqual({ id: 't', datum: '2027-09-01', kategorie: 'jungtier', gewicht_art: 'sg' })
  })

  it('Herde: Weidewerte (Bedarf, Anteil Stallfutter) aus herden_weide, ohne Zeile die Richtwerte', () => {
    const t: TiereDaten = { groups: [g('g1', 'rinder'), g('g2', 'rinder')], stays: [], locations: [], bestand: new Map(), weide: new Map([['g1', { bedarf_mj: 45, stallanteil_pct: 20 }]]) }
    expect(herdenVonTiere(t).map((h) => [h.id, h.bedarf_mj, h.stallanteil_pct])).toEqual([
      ['g1', 45, 20],
      ['g2', null, 0],
    ])
  })

  it('Herde: Weidewerte nur schreiben, wenn sie sich ändern oder eigene Werte neu dazukommen', () => {
    // Richtwerte und keine Zeile: nichts
    expect(herdeWeideNachFmis({ id: 'g', bedarf_mj: null, stallanteil_pct: 0 }, undefined)).toBeNull()
    // eigener Wert: neue Zeile
    expect(herdeWeideNachFmis({ id: 'g', bedarf_mj: 40 }, undefined)).toEqual({ id: 'g', bedarf_mj: 40, stallanteil_pct: 0, deleted_at: null })
    // gleich wie gespeichert (z. B. nur der Name der Herde geändert): nichts
    expect(herdeWeideNachFmis({ id: 'g', bedarf_mj: 40, stallanteil_pct: 0 }, { bedarf_mj: 40, stallanteil_pct: 0 })).toBeNull()
    // zurück auf Richtwert: Zeile bleibt, Wert leer
    expect(herdeWeideNachFmis({ id: 'g', bedarf_mj: null, stallanteil_pct: 0 }, { bedarf_mj: 40, stallanteil_pct: 0 })).toEqual({ id: 'g', bedarf_mj: null, stallanteil_pct: 0, deleted_at: null })
    // Herde gelöscht: vorhandene Zeile mitlöschen, sonst nichts
    expect(herdeWeideNachFmis({ id: 'g', deleted_at: '2027-01-01T00:00:00Z' }, { bedarf_mj: 40, stallanteil_pct: 0 })).toMatchObject({ deleted_at: '2027-01-01T00:00:00Z' })
    expect(herdeWeideNachFmis({ id: 'g', bedarf_mj: 40, deleted_at: '2027-01-01T00:00:00Z' }, undefined)).toBeNull()
  })

  it('Einstellungen: gleiche id für denselben Schlüssel, Form einer uuid', async () => {
    const a = await einstellungsId('klein')
    expect(a).toBe(await einstellungsId('klein'))
    expect(a).not.toBe(await einstellungsId('weide_neu_tage'))
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('Herde: Kategorie mit den meisten Tieren, Anzahl aus dem Bestand', () => {
    const t: TiereDaten = { groups: [g('g1', 'rinder')], stays: [], locations: [], bestand: new Map([['g1', new Map([['kuehe', 12], ['kaelber', 3]])]]) }
    expect(herdenVonTiere(t)[0]).toMatchObject({ id: 'g1', kategorie: 'kuehe', anzahl: 15 })
    // Laufhof-Schema führt das Modul Tiere, nicht das AGFF-Journal
    expect(herdenVonTiere(t)[0]).toMatchObject({ laufhof_tage: null, laufhof_extra: null, laufhof_erfasst_bis: null })
  })

  it('Herde: Geflügelgruppe ist im Journal «Legehennen», auch ohne Tiere', () => {
    const t: TiereDaten = {
      groups: [{ ...g('h1'), species: 'gefluegel' }, { ...g('h2'), species: 'gefluegel' }],
      stays: [],
      locations: [],
      bestand: new Map([['h1', new Map([['legehennen', 30]])]]),
    }
    expect(herdenVonTiere(t).map((h) => [h.id, h.kategorie, h.anzahl])).toEqual([
      ['h1', 'legehennen', 30],
      ['h2', 'legehennen', null],
    ])
  })

  it('Herde: Farbe aus herd_groups.color, ohne Farbe automatisch (null)', () => {
    const t: TiereDaten = { groups: [{ ...g('g1', 'rinder'), color: 'magenta' }, g('g2'), { ...g('g3'), color: null }], stays: [], locations: [], bestand: new Map() }
    expect(herdenVonTiere(t).map((h) => [h.id, h.farbe])).toEqual([
      ['g1', 'magenta'],
      ['g2', null],
      ['g3', null],
    ])
  })

  it('Stall füllt nur die Lücken zwischen den Weiden', () => {
    const t: TiereDaten = {
      groups: [g('g1')],
      stays: [stay('s', 'stall', '2026-01-01', null), stay('w1', 'weide', '2026-04-10', '2026-04-20'), stay('w2', 'weide', '2026-05-01', null)],
      locations: [{ id: 'l1', laufhof: 'staendig' }],
      bestand: new Map(),
    }
    const a = aufenthalteVonTiere(t).sort((x, y) => (x.von < y.von ? -1 : 1))
    expect(a.map((x) => [x.ort, x.von, x.bis, x.auslauf])).toEqual([
      ['stall', '2026-01-01', '2026-04-09', 'L'],
      ['weide', '2026-04-10', '2026-04-20', null],
      ['stall', '2026-04-21', '2026-04-30', 'L'],
      ['weide', '2026-05-01', null, null],
    ])
    expect(a[0].id).toBe('s')
    expect(a[2].id).toBe('s~1')
    expect(a[2].fmis_slot).toBe('stall')
  })

  it('Weide an einem Ort (Alp) gilt nicht als Weide auf einer Parzelle', () => {
    const t: TiereDaten = { groups: [g('g1')], stays: [stay('w', 'weide', '2026-06-01', null, { parcel_id: null, location_id: 'alp' })], locations: [], bestand: new Map() }
    expect(aufenthalteVonTiere(t)[0]).toMatchObject({ ort: 'stall', fmis_slot: 'weide_ort' })
  })
})

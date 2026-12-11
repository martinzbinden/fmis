// Fläche aus dem Luftbild: Rechteck in Metern (LV95), Griffe, Kacheln, Zoomstufe und Abbildung des gedrehten Ausschnitts.
import { describe, expect, it } from 'vitest'
import {
  bildMatrix, bildPlanen, bildPunktQuelle, eckenLv95, kachelnFuer, lv95ZuMercatorPx, lv95ZuPlan, matrixAnwenden, mitteLatLng, pixelJeMeter, planZuLv95, rechteckBei, rechteckDrehen, rechteckEcke, rechteckMasse,
  rechteckVerschieben, zoomFuerRechteck, betriebsMitte, KACHELN_MAX, type LuftRechteck,
} from './luftbild'
import { lv95ToWgs84 } from './lv95'

const R: LuftRechteck = { e: 2600000, n: 1200000, b: 12, t: 8, grad: 0 }
const nah = (a: number, b: number, d = 6) => expect(a).toBeCloseTo(b, d)

describe('Luftbild: Rechteck in echten Metern', () => {
  it('Plan ↔ LV95: bei 0° oben = Norden, rechts = Osten; Umkehrung stimmt bei jeder Drehung', () => {
    expect(planZuLv95(R, 0, -4)).toEqual([2600000, 1200004])
    nah(planZuLv95(R, 6, 0)[0], 2600006)
    const r = { ...R, grad: 90 } // Oberkante zeigt nach Osten, rechte Kante nach Süden
    nah(planZuLv95(r, 0, -4)[0], 2600004)
    nah(planZuLv95(r, 0, -4)[1], 1200000)
    nah(planZuLv95(r, 6, 0)[1], 1199994)
    for (const g of [0, 17, 90, 133, 271, 359]) {
      const q = { ...R, grad: g }
      const [e, n] = planZuLv95(q, 3.3, -1.7)
      const [x, y] = lv95ZuPlan(q, e, n)
      nah(x, 3.3)
      nah(y, -1.7)
    }
  })
  it('Ecken haben die richtigen Abstände in Metern (Breite, Tiefe), auch gedreht', () => {
    for (const g of [0, 30, 145]) {
      const c = eckenLv95({ ...R, grad: g })
      nah(Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]), 12)
      nah(Math.hypot(c[3][0] - c[0][0], c[3][1] - c[0][1]), 8)
      nah(Math.hypot(c[2][0] - c[0][0], c[2][1] - c[0][1]), Math.hypot(12, 8))
    }
  })
  it('Verschieben, Masse, Standort-Rechteck', () => {
    expect(rechteckVerschieben(R, 5, -3)).toMatchObject({ e: 2600005, n: 1199997 })
    expect(rechteckMasse(R, 0, 999)).toMatchObject({ b: 1, t: 200 })
    const r = rechteckBei(46.9524, 7.4396, 12, 8, 370)
    expect(r.grad).toBe(10)
    const [lat, lng] = mitteLatLng(r)
    nah(lat, 46.9524, 4)
    nah(lng, 7.4396, 4)
  })
  it('Eckgriff: die Gegenecke bleibt stehen, auch gedreht; Grenzen 1–200 m; Raster 0,1 m', () => {
    for (const g of [0, 40, 200]) {
      const r = { ...R, grad: g }
      for (const ecke of [0, 1, 2, 3] as const) {
        const alt = eckenLv95(r)
        const [ze, zn] = planZuLv95(r, [-1, 1, 1, -1][ecke] * 9, [-1, -1, 1, 1][ecke] * 7) // Zeiger weiter aussen
        const neu = rechteckEcke(r, ecke, ze, zn)
        expect(neu.b).toBe(15) // Zeiger 9 m aussen, Gegenecke 6 m auf der anderen Seite
        expect(neu.t).toBe(11)
        const gegen = (ecke + 2) % 4
        const nc = eckenLv95(neu)
        nah(nc[gegen][0], alt[gegen][0], 4)
        nah(nc[gegen][1], alt[gegen][1], 4)
        nah(nc[ecke][0], ze, 4)
        nah(nc[ecke][1], zn, 4)
        expect(neu.grad).toBe(g)
      }
    }
    const klein = rechteckEcke(R, 2, R.e - 100, R.n + 100) // über die Gegenecke hinaus gezogen: Mindestmass
    expect(klein.b).toBe(1)
    expect(klein.t).toBe(1)
    expect(rechteckEcke(R, 2, R.e + 6.04, R.n - 4.04).b).toBe(12)
  })
  it('Drehgriff: Oberkante zeigt zum Zeiger (Azimut ab Nord, im Uhrzeigersinn), ganze Grad', () => {
    expect(rechteckDrehen(R, R.e, R.n + 10).grad).toBe(0)
    expect(rechteckDrehen(R, R.e + 10, R.n).grad).toBe(90)
    expect(rechteckDrehen(R, R.e, R.n - 10).grad).toBe(180)
    expect(rechteckDrehen(R, R.e - 10, R.n).grad).toBe(270)
    expect(rechteckDrehen(R, R.e + 10, R.n + 10).grad).toBe(45)
    expect(rechteckDrehen(R, R.e - 1, R.n + 10).grad).toBe(354)
  })
})

describe('Luftbild: Kacheln, Zoom, Abbildung', () => {
  it('Pixel je Meter: etwa 9,8 bei Zoom 20 auf 47° Breite', () => {
    nah(pixelJeMeter(47, 20), 9.8, 1)
    nah(pixelJeMeter(47, 19), 4.9, 1)
  })
  it('Mercator-Pixel: bekannter Punkt (Bern, Zoom 8)', () => {
    const [lng, lat] = lv95ToWgs84([2600000, 1200000])
    nah(lng, 7.4386, 3)
    const [x, y] = lv95ZuMercatorPx(2600000, 1200000, 8)
    expect(Math.floor(x / 256)).toBe(133)
    expect(Math.floor(y / 256)).toBe(90)
    void lat
  })
  it('Zoomstufe 20 für Stall-Ausschnitte (8–12 Pixel je Meter), Bild höchstens 12 Pixel je Meter', () => {
    const p = bildPlanen(R)
    expect(p.zoom).toBe(20)
    expect(p.pxJeM).toBeGreaterThanOrEqual(8)
    expect(p.pxJeM).toBeLessThanOrEqual(12)
    expect(p.w).toBe(Math.round(12 * p.pxJeM))
    expect(p.h).toBe(Math.round(8 * p.pxJeM))
    expect(p.kacheln.every((k) => k.z === 20)).toBe(true)
    expect(p.kacheln.length).toBeGreaterThanOrEqual(1)
    expect(p.kacheln.length).toBeLessThanOrEqual(4)
  })
  it('grosse Fläche: höchstens 1400 px an der längsten Seite und höchstens KACHELN_MAX Kacheln', () => {
    const p = bildPlanen({ ...R, b: 200, t: 200, grad: 33 })
    expect(Math.max(p.w, p.h)).toBeLessThanOrEqual(1400)
    expect(p.kacheln.length).toBeLessThanOrEqual(KACHELN_MAX)
    expect(p.zoom).toBeLessThanOrEqual(20)
  })
  it('Kacheln decken alle Ecken ab, gedreht grösserer Block', () => {
    const grade = bildPlanen({ ...R, b: 60, t: 40 }).kacheln.length
    const gedreht = bildPlanen({ ...R, b: 60, t: 40, grad: 45 }).kacheln.length
    expect(gedreht).toBeGreaterThanOrEqual(grade)
    for (const [e, n] of eckenLv95({ ...R, b: 60, t: 40, grad: 45 })) {
      const [px, py] = lv95ZuMercatorPx(e, n, 20)
      expect(kachelnFuer({ ...R, b: 60, t: 40, grad: 45 }, 20).some((k) => k.x === Math.floor(px / 256) && k.y === Math.floor(py / 256))).toBe(true)
    }
  })
  it('Abbildung: Ecken des Rechtecks landen auf den Ecken des Bildes, Mitte in der Mitte, in jeder Drehung', () => {
    for (const g of [0, 30, 90, 215]) {
      const r = { ...R, grad: g }
      const p = bildPlanen(r)
      const m = bildMatrix(r, p.zoom, p.w, p.h)
      const px = eckenLv95(r).map(([e, n]) => lv95ZuMercatorPx(e, n, p.zoom))
      const soll = [[0, 0], [p.w, 0], [p.w, p.h], [0, p.h]]
      px.forEach(([x, y], i) => {
        const [ox, oy] = matrixAnwenden(m, x, y)
        nah(ox, soll[i][0], 2)
        nah(oy, soll[i][1], 2)
      })
      const [cx, cy] = lv95ZuMercatorPx(r.e, r.n, p.zoom)
      const [mx, my] = matrixAnwenden(m, cx, cy)
      nah(mx, p.w / 2, 1)
      nah(my, p.h / 2, 1)
      // Umkehrung
      const [qx, qy] = bildPunktQuelle(m, p.w / 4, p.h / 4)
      const [bx, by] = matrixAnwenden(m, qx, qy)
      nah(bx, p.w / 4, 6)
      nah(by, p.h / 4, 6)
    }
  })
  it('Abbildung: der Massstab stimmt (Pixel je Meter) und die Drehung ist gerade gestellt (Oberkante bleibt oben)', () => {
    const r = { ...R, grad: 60 }
    const p = bildPlanen(r)
    const m = bildMatrix(r, p.zoom, p.w, p.h)
    // ein Punkt 4 m rechts der Mitte liegt im Bild 4 × pxJeM Pixel rechts der Mitte und auf gleicher Höhe
    const [pe, pn] = planZuLv95(r, 4, 0)
    const [x, y] = lv95ZuMercatorPx(pe, pn, p.zoom)
    const [ox, oy] = matrixAnwenden(m, x, y)
    nah(ox, p.w / 2 + 4 * (p.w / 12), 3)
    nah(oy, p.h / 2, 1)
    const [ue, un] = planZuLv95(r, 0, -3)
    const [ux, uy] = lv95ZuMercatorPx(ue, un, p.zoom)
    const [oux, ouy] = matrixAnwenden(m, ux, uy)
    nah(oux, p.w / 2, 1)
    nah(ouy, p.h / 2 - 3 * (p.h / 8), 3)
  })
  it('Zoom für die Ansicht: Rechteck füllt etwa die Hälfte der kürzeren Kartenseite; 14–22', () => {
    const z = zoomFuerRechteck(47, { b: 12, t: 8 }, 390, 480)
    expect(z).toBeGreaterThanOrEqual(19)
    expect(z).toBeLessThanOrEqual(21)
    expect(zoomFuerRechteck(47, { b: 200, t: 200 }, 390, 480)).toBeLessThan(z)
    expect(zoomFuerRechteck(47, { b: 1, t: 1 }, 390, 480)).toBe(22)
  })
  it('Mitte des Betriebs aus den Parzellen; ohne Parzellen null', () => {
    const g = JSON.stringify({ type: 'Polygon', coordinates: [[[7.1, 46.7], [7.2, 46.7], [7.2, 46.8], [7.1, 46.8], [7.1, 46.7]]] })
    const m = betriebsMitte([{ base_geometry: g }, { base_geometry: null }])!
    nah(m[0], 46.75, 2)
    nah(m[1], 7.15, 2)
    expect(betriebsMitte([{ base_geometry: null }])).toBeNull()
  })
})

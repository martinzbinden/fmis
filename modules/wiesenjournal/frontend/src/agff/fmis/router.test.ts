// Umlegen der AGFF-Adressen auf /wiesenjournal/… (router.tsx, UMLEITUNG).
import { describe, expect, it } from 'vitest'
import { fmisPfad } from './router'

describe('fmisPfad', () => {
  it('Lager-Seite: «Lagerorte anlegen» im Schnitt-Dialog (ErnteAngaben, Link auf /lager) führt ins Modul', () => {
    expect(fmisPfad('/lager')).toBe('/wiesenjournal/lager')
    expect(fmisPfad('/lager?ort=abc')).toBe('/wiesenjournal/lager?ort=abc')
  })

  it('Weideleistung und Jahresvergleich liegen im Modul', () => {
    expect(fmisPfad('/weideleistung')).toBe('/wiesenjournal/weideleistung')
    expect(fmisPfad('/jahresvergleich')).toBe('/wiesenjournal/jahresvergleich')
  })

  it('lässt Adressen im Modul und relative Adressen unverändert', () => {
    expect(fmisPfad('/wiesenjournal/lager')).toBe('/wiesenjournal/lager')
    expect(fmisPfad('lager')).toBe('lager')
  })

  it('Seiten, die das FMIS selbst hat, gehen ausserhalb des Moduls', () => {
    expect(fmisPfad('/herden')).toBe('/tiere')
    expect(fmisPfad('/tag')).toBe('/wiesenjournal/heute')
  })
})

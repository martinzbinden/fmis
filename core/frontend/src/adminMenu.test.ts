import { describe, expect, it } from 'vitest'
import { adminEntries } from './AdminMenu'

// Früheres Zahnrad im Profil-Menü: «Einstellungen» nur, wenn die offene Seite welche anmeldet (pageSettings.ts).
describe('Einträge im Profil-Menü (früher Zahnrad)', () => {
  const none = { pageSettings: false, canModules: false, canUsers: false, canViewAs: false, stall: false }

  it('Seite ohne Einstellungen, ohne Verwaltungsrechte: kein Eintrag', () => {
    expect(adminEntries(none)).toEqual([])
  })

  it('Seite mit Einstellungen: Eintrag «Einstellungen» auch ohne Verwaltungsrechte', () => {
    expect(adminEntries({ ...none, pageSettings: true })).toEqual(['einstellungen'])
  })

  it('Verwaltung je nach Recht, Einstellungen zuerst', () => {
    expect(adminEntries({ pageSettings: true, canModules: true, canUsers: true, canViewAs: true, stall: false })).toEqual(['einstellungen', 'module', 'benutzer', 'ansicht'])
    expect(adminEntries({ ...none, canUsers: true, canViewAs: true })).toEqual(['benutzer', 'ansicht'])
  })

  it('Stallmodus: keine Einträge (wie früher kein Zahnrad)', () => {
    expect(adminEntries({ pageSettings: true, canModules: true, canUsers: true, canViewAs: true, stall: true })).toEqual([])
  })
})

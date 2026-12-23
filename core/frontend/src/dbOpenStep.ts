/** Wobei das Öffnen der lokalen Datenbank gerade ist — für den Hinweis, wenn es ungewöhnlich lange dauert. */
export type DbOpenStep = 'sperre' | 'anderer-tab' | 'laden' | 'tabellen'

export const STEP_TEXT: Record<DbOpenStep, string> = {
  sperre: 'Sperre anfordern',
  'anderer-tab': 'auf anderes fmis-Fenster warten',
  laden: 'lokale Daten laden',
  tabellen: 'Tabellen vorbereiten',
}

let step: DbOpenStep = 'sperre'
export const setDbOpenStep = (s: DbOpenStep): void => void (step = s)
export const getDbOpenStep = (): DbOpenStep => step

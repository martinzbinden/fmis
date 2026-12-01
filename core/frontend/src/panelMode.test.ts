import { describe, expect, it } from 'vitest'
import { isPanelBesideContent, panelBesideContent, PANEL_BESIDE_MIN_PX } from './panelMode'

describe('Seitenfenster neben dem Inhalt (PC) oder grosse Ansicht (Handy)', () => {
  it('PC mit Maus ab 640 px: Seitenfenster', () => {
    expect(panelBesideContent(1280, true)).toBe(true)
    expect(panelBesideContent(PANEL_BESIDE_MIN_PX, true)).toBe(true)
  })
  it('Handy hochkant: grosse Ansicht', () => {
    expect(panelBesideContent(390, false)).toBe(false)
  })
  it('Handy quer (breiter als 640 px, aber Finger): grosse Ansicht wie bisher', () => {
    expect(panelBesideContent(844, false)).toBe(false)
  })
  it('schmales Fenster am PC: grosse Ansicht', () => {
    expect(panelBesideContent(600, true)).toBe(false)
  })
  it('ohne matchMedia (Test, alter Browser): Handy-Verhalten', () => {
    expect(isPanelBesideContent()).toBe(false)
  })
})

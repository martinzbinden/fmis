// Browserspeicher der App (localStorage und sessionStorage) hinter einer Hülle. Alle Stellen der App gehen hierüber.
// In der Demo-Ansicht (lib/demoAnsicht.ts) zeigt die Hülle auf einen Speicher im Arbeitsspeicher dieses Tabs: gelesen und
// geschrieben wird dort, der echte Speicher des Browsers (den der normale Tab mit seinen Einstellungen, der Anmeldung und
// dem Sicherungsstand teilt) bleibt unberührt. Ausserhalb der Demo reicht die Hülle jeden Aufruf unverändert weiter.

import { demoAnsichtBetrieb, istDemoAnsicht } from './demoAnsicht'

export const JAHR_KEY = 'journal_season_year'

class SpeicherImArbeitsspeicher {
  private m = new Map<string, string>()
  constructor(start: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(start)) this.m.set(k, v)
  }
  get length() {
    return this.m.size
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.m.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v))
  }
  removeItem(k: string) {
    this.m.delete(k)
  }
  clear() {
    this.m.clear()
  }
}

/** Hülle um einen Speicher: im Demo-Modus im Arbeitsspeicher (mit `start` vorbelegt), sonst der echte, erst beim Aufruf geholt. */
export function speicherHuelle(echt: () => Storage, demo: boolean, start: Record<string, string> = {}): Storage {
  if (demo) return new SpeicherImArbeitsspeicher(start) as unknown as Storage
  return {
    get length() {
      return echt().length
    },
    key: (i: number) => echt().key(i),
    getItem: (k: string) => echt().getItem(k),
    setItem: (k: string, v: string) => echt().setItem(k, v),
    removeItem: (k: string) => echt().removeItem(k),
    clear: () => echt().clear(),
  } as Storage
}

const demo = istDemoAnsicht()
const jahr = demoAnsichtBetrieb()?.jahr

/** localStorage dieser App (Demo-Ansicht: Arbeitsspeicher, mit der Saison der Demo vorbelegt) */
export const lokal: Storage = speicherHuelle(() => localStorage, demo, jahr ? { [JAHR_KEY]: String(jahr) } : {})
/** sessionStorage dieser App (Demo-Ansicht: Arbeitsspeicher) */
export const sitzung: Storage = speicherHuelle(() => sessionStorage, demo)

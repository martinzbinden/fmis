# Entwürfe von Eingabemasken

FMIS läuft nur in einem Browser-Tab. Wechselt man das Register, lädt neu, stürzt der Browser ab oder tippt man am Handy
weg, sind ungespeicherte Eingaben sonst verloren. Eine Maske mit Entwurf legt ihre Eingabewerte deshalb laufend im
Browser ab und bekommt sie beim nächsten Öffnen zurück.

Bisher nutzen das die Geburtserfassung (`dairy`/`dairy_schafe` → `geburt`), die Milchwägung, die Belegung und die
Behandlung samt Journaleintrag. Für die übrigen Masken gibt es unten eine Liste mit Einschätzung.

## So funktioniert es

| Teil | Datei | Aufgabe |
|---|---|---|
| Speicher und Logik | `core/frontend/src/drafts.ts` (Tests in `drafts.test.ts`) | Schlüssel, Lesen und Schreiben, Ablauf, Aufräumen, Ablauf einer offenen Maske (`createDraftController`), ohne React |
| Hook | `core/frontend/src/useDraft.ts` | `useDraft()` für die Maske, `useDraftModules()` für den Punkt am Register |
| Leiste | `core/frontend/src/DraftBar.tsx` | «Entwurf von 14:32 wiederhergestellt · Verwerfen · ×» |

- **Speicherort:** `localStorage`. Die Entwürfe sind kleine JSON-Objekte, das Lesen geht synchron, und die Maske
  erscheint deshalb gleich gefüllt (Wiederherstellen in `useLayoutEffect`). Weil nur ein Tab läuft, kommen sich keine
  zwei Fenster in die Quere.
- **Schlüssel:** `fmis_draft:<Nutzer-ID>:<Modul>:<Maske>[:<Objekt>]`, gebaut mit `draftScope(moduleKey, maske, objekt?)`.
  Die Nutzer-ID ist das `sub` aus dem Anmelde-Token, wie bei `wakeLock.ts`. Am gemeinsamen Gerät sieht so niemand den
  Entwurf eines anderen.
  - Der Modul-Key steht immer zuerst. Daran erkennt die Register-Leiste, wo ein Entwurf liegt, und `dairy` und
    `dairy_schafe` bleiben getrennt.
  - Die Instanz trennt der Browser selbst, weil `localStorage` je Adresse gilt.
- **Schreiben:** 400 ms nach der letzten Änderung. Sofort geschrieben wird bei `pagehide`, bei `visibilitychange`
  (App im Hintergrund) und beim Verlassen der Seite (Unmount, auch beim Wechsel des Registers).
  - Geschrieben wird nur, was vom Ausgangszustand beim Öffnen abweicht. Eine Vorbelegung allein ist also noch kein
    Entwurf.
  - Meldet `isEmpty`, dass die Eingabe leer ist, wird der Entwurf gelöscht.
- **Zeit:** Zeit des Browsers (`Date.now()`), nie die Zeit eines Lesegeräts. Die Uhr im APR600 geht falsch.
- **Version:** Jede Maske hat eine Versionsnummer. Ändert sich die Form der gespeicherten Werte, zählt man sie hoch,
  und alte Entwürfe werden dann verworfen statt falsch eingespielt.
- **Ablauf:** Nach 14 Tagen gilt ein Entwurf als vergessen. Beim ersten Öffnen einer Maske mit Entwurf werden
  abgelaufene und kaputte Entwürfe aller Personen weggeräumt.
- **Löschen:**
  - nach erfolgreichem Speichern mit `draft.clear()`
  - bei «Verwerfen» in der Leiste, das die Maske auch auf den leeren Zustand setzt
  - automatisch, wenn die Eingabe wieder leer ist
  - beim bewussten Abmelden im Profil-Menü (`logout({ forgetDrafts: true })`), nur die Entwürfe dieser Person
  - Ein erzwungenes Abmelden (Token abgelaufen, 401) lässt sie stehen: Nach dem neuen Anmelden ist dann nichts Getipptes
    verloren.
  - Bekommt die Testumgebung einen neuen Datenstand, löscht `instance.ts` alle Entwürfe zusammen mit der lokalen
    Datenbank.
- **Register:** Am PC bekommt das Register eines Programmteils mit Entwurf einen kleinen orangen Punkt am Symbol (Titel
  «… · ungespeicherter Entwurf»). Das Register führt zur zuletzt offenen Seite des Moduls. Das ist nicht unbedingt die
  Maske mit dem Entwurf.

### Vorbelegung und fremder Entwurf

Wird eine Maske mit Vorbelegung geöffnet (z.B. `?tier=X`) und passt ein gespeicherter Entwurf nicht dazu, sagt das die
Maske mit `accept: (d) => …`. Der Entwurf wird dann weder geladen noch überschrieben. Die Leiste bietet ihn an:
«Entwurf für Aue … von 14:32 ist noch offen · Öffnen · Verwerfen».

Solange nicht entschieden ist, wird die neue Eingabe nicht gesichert. Auch ein Speichern der neuen Eingabe lässt den
fremden Entwurf stehen.

### Wiederherstellen, das nicht mehr gilt

`restore` darf `false` zurückgeben, wenn vom Entwurf nichts mehr gilt, z.B. weil der Wert inzwischen in der Datenbank
steht. Der Entwurf wird dann still gelöscht, und es erscheint keine Leiste.

### Was in einen Entwurf gehört

- Nur Eingabewerte, JSON-tauglich.
- Nichts Abgeleitetes: Das rechnet die Maske neu.
- Keine Fotos und Blobs: Die sind zu gross für `localStorage`.
- Keine Geheimnisse wie Passwörter, Tokens oder IBAN.
- Ids von Datenbankzeilen sind in Ordnung. Fehlt die Zeile beim Wiederherstellen, lässt die Maske den Teil weg.

## Benutzen

```tsx
import { draftScope } from '@fmis/core/drafts'
import { useDraft } from '@fmis/core/useDraft'
import DraftBar from '@fmis/core/DraftBar'

interface FeedDraft { groupId: string | null; amount: string; notes: string }

function FeedEntry({ moduleKey }: { moduleKey: string }) {
  const [groupId, setGroupId] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [notes, setNotes] = useState('')

  const draft = useDraft<FeedDraft>({
    scope: draftScope(moduleKey, 'futter'),            // je Objekt: draftScope(moduleKey, 'tier', animal.id)
    version: 1,                                          // hochzählen, wenn FeedDraft sich ändert
    value: { groupId, amount, notes },
    isEmpty: (d) => !d.amount.trim() && !d.notes.trim(),
    restore: (d) => { setGroupId(d.groupId); setAmount(d.amount); setNotes(d.notes) },
    reset: () => { setGroupId(null); setAmount(''); setNotes('') },
    // accept: (d) => !preset || d.groupId === preset,   // nur mit Vorbelegung aus der Adresse
  })

  async function save() {
    await writeFeed(/* … */)
    draft.clear()
    // Maske leeren wie bisher
  }

  return (
    <>
      <DraftBar draft={draft} />
      {/* Felder … */}
    </>
  )
}
```

- `scope: null` schaltet den Entwurf ab, z.B. bei reinem Leserecht oder solange das Objekt nicht geladen ist. Wechselt
  der Scope, wird der alte sofort geschrieben und der neue gelesen.
- Setzt die Maske beim Öffnen selbst Werte, die einem wiederhergestellten Wert widersprechen (Beispiel: Geburt, der
  Vater kommt aus der Belegung), muss sie das für den Entwurf unterlassen. Die Geburt merkt sich dafür in einem Ref,
  dass der Vater aus dem Entwurf stammt.

## Umgesetzt

### Geburt (`modules/dairy/frontend/src/pages/BirthEntry.tsx`)

- **Schlüssel:** `<moduleKey>:geburt`, also eine Geburt je Modul (Kühe und Schafe getrennt) und Person.
- **Gesichert werden:** Mutter, Datum, Vater, Geburtsverlauf, Bemerkung und die Jungtiere samt Farbe und
  Schwanzlänge.
- **Als Entwurf gilt erst:** eine Angabe zu einem Jungtier (auch eine Anzahl über 1), ein Geburtsverlauf oder eine
  Bemerkung. Die Mutter allein, der Vater allein und das Datum allein zählen nicht. Damit wird aus einem Aufruf von
  der Tierseite (`?tier=X`), bei dem nichts eingetragen wird, kein Entwurf.
- **Vorbelegung:** Gehört der Entwurf zu einer anderen Mutter als `?tier=X` (oder hat er keine Mutter), wird er nicht
  geladen. Er bleibt liegen, und die Leiste bietet ihn zum Öffnen oder Verwerfen an. Begründung:
  - Das Tier aus der Adresse ist eine bewusste Wahl.
  - Den alten Entwurf still zu überschreiben, verlöre Eingaben.
  - Beides zu mischen, ergäbe Jungtiere am falschen Muttertier.
  - Ohne Vorbelegung wird der Entwurf immer geladen.
- **Vater:** Ein Vater aus dem Entwurf wird nicht von der Vorbelegung aus der Belegung überschrieben, solange die
  Mutter dieselbe bleibt.

### Milchwägung (`modules/dairy/frontend/src/pages/Milchwaegung.tsx`, Logik in `lib/milkDraft.ts`)

Schon dauerhaft in der Datenbank stehen:

- Bänke
- Plätze: vom Lesegerät, vom Server oder von Hand aufgenommen
- mit ✓ bestätigte Mengen
- das Gewogen-Häkchen
- gespeicherte Notizen samt Kopie ins Tierjournal
- die mit «Fertig» gespeicherte Reihenfolge

Verlässt man die Seite mit offener, veränderter Zeile, speichert die Seite die Menge schon bisher.

Flüchtig waren nur:

- die Menge der offenen Zeile vor ✓, bei Neuladen oder Absturz
- eine Notiz im Entstehen
- eine umgestellte Reihenfolge vor «Fertig»

Genau das wird gesichert, je Bank: Schlüssel `<moduleKey>:milchwaegung:<bankId>`.

- **Wiederherstellen:** Steht der Wert inzwischen in der Datenbank oder fehlt der Platz, fällt der Teil weg. Bleibt
  nichts, wird der Entwurf still gelöscht.
- **Gesperrte Bank oder nur Leserecht:** kein Entwurf.
- **Nicht gesichert:** das Eingabefeld «Manuell» (ein Suchbegriff, kein Eingabewert) und der Platz dazu.

### Belegung (`modules/dairy/frontend/src/pages/MatingEntry.tsx`, Logik in `lib/matingDraft.ts`)

- **Schlüssel:** `<moduleKey>:belegung`.
- **Gesichert werden:** Tierauswahl, Vater (nur `key`, `ear_tag`, `name`), Art, von, bis, Bemerkung, Farbe.
- **Als Entwurf gilt erst:** Tiere ausser der Vorbelegung, ein anderer Vater als der zuletzt eingesetzte, eine
  Bemerkung, ein «bis» oder eine andere Farbe (nur bei Natursprung). Art und «von» allein zählen nicht.
- **Nach dem Speichern** bleiben Vater, Art, Daten und Farbe wie bisher stehen. Sie gelten dann als Ausgangswerte,
  sonst entstünde sofort ein neuer Entwurf.
- **Vorbelegung `?tier=X`:** wie bei der Geburt. Ein Entwurf ohne X bleibt liegen und wird angeboten.
- **Verwerfen** setzt die Maske auf den Zustand beim Öffnen (Vater und Farbe neu vorbelegt).
- Tiere, die es nicht mehr gibt (nicht aktiv, nicht weiblich), fallen beim Wiederherstellen und beim Speichern weg.

### Behandlung und Journaleintrag (`components/TreatmentForm.tsx`, `components/JournalForm.tsx`, Logik in `lib/treatmentDraft.ts`)

Die Masken sind an mehreren Orten eingebettet. Der Aufrufer gibt mit `draftKey` den Objekt-Teil des Schlüssels vor;
ohne `draftKey` gibt es keinen Entwurf.

- **Schlüssel:** `<moduleKey>:behandlung:<draftKey>` und `<moduleKey>:journal:<draftKey>` (Journal nur für die Arten
  ausser Behandlung).

| Aufrufer | draftKey |
|---|---|
| Beobachtung / Behandlung (`pages/JournalEntry.tsx`) | `neu`, Tierauswahl im Entwurf |
| Behandlungsjournal, Tierseite: Korrektur | `korrektur-<Eintrag>` |
| Behandlungsjournal, Tierseite: Folgebehandlung / Verlauf | `fall-<Fall>` |
| Tierseite, neuer Eintrag | `tier-<Tier>` |
| Lämmer, Tierlisten (`ListActions`) | keiner: Tiere frei angekreuzt, Aktion legt die Art fest |

- **Gesichert werden:** bei der Behandlung alle Felder ausser Fotos, beim Journal Art, Datum, Text, Befund. Dazu immer
  `animals` (sortierte Ids, Jungtiere ohne Ohrmarke als `o:<offspring_id>`).
- **Als Entwurf gilt erst:** Behandlung: Indikation/Befund, Präparat, Organ, Bemerkung, Folgebehandlung oder Favorit.
  Journal: Text abweichend von der Vorgabe oder ein Befund. Bei einer Korrektur jede Abweichung vom korrigierten
  Eintrag.
- **Freie Tierauswahl (`neu`):** Ohne Auswahl wird jeder Entwurf geöffnet und bringt seine Tiere mit
  (`onDraftAnimals`). Mit einer anderen Auswahl (z.B. `?tier=X`) bleibt er liegen und wird angeboten.
- **Art beim Öffnen:** Liegt ein Behandlungs-Entwurf, startet `JournalForm` bei «Behandlung» (`hasDraft()` in
  `useDraft.ts`, synchron). Liegen beide, gewinnt die Behandlung.
- **Verwerfen** setzt die Maske wie frisch geöffnet. «Abbrechen» auf der Tierseite lässt den Entwurf stehen.

## Übrige Masken

Einschätzung:

- **ja**: lohnt sich (lang, häufig unterbrochen, im Stall oder Feld am Handy)
- **vielleicht**
- **nein**: kurz, selten, ein Feld oder sofort gespeichert

«Objekt» heisst: Die Maske bearbeitet eine bestehende Zeile, und der Schlüssel braucht deren Id. Alle `dairy`-Masken
brauchen den Modul-Key, weil das Modul zweimal läuft (`dairy`, `dairy_schafe`). Die übrigen Module laufen je einmal.

### dairy (Milchkühe, Milchschafe)

| Maske | Datei | Einschätzung | Besonderheiten |
|---|---|---|---|
| Belegung | `pages/MatingEntry.tsx` | **umgesetzt** | mehrere Tiere, Vater, von–bis; Vorbelegung `?tier=` → `accept` wie bei der Geburt |
| Trächtigkeit (Durchgang) | `pages/PregnancyEntry.tsx` | ja | Durchgang steht schon in der DB, Befunde je Tier werden sofort gespeichert; sichern: Kopf des neuen Durchgangs und den offenen Befund; Objekt = Durchgang (`?durchgang=`); Lesegerät |
| Klauenpflege | `pages/ClawEntry.tsx` | ja | Befunde je Klaue, Notiz; **Fotos nicht** in den Entwurf; Korrektur = Objekt (editId); `?durchgang=`, `?tier=`, `?datum=`; Lesegerät |
| Journal | `pages/JournalEntry.tsx`, `components/JournalForm.tsx` | **umgesetzt** | Korrektur (`corrects`) = Objekt; `?tier=`, `?art=`; Fotos nicht |
| Behandlung | `components/TreatmentForm.tsx`, `TreatmentItems.tsx` | **umgesetzt** | viele Felder, Präparate-Liste; wird an mehreren Orten eingebettet (Journal, Tierseite, Lämmer) → Schlüssel nach Aufrufer plus Tier oder Fall; Fotos nicht |
| Behandlungsvorlagen | `pages/TreatmentJournal.tsx` | vielleicht | Vorlage = Objekt |
| Lämmer: Absetzen, Wägen | `pages/Lambs.tsx` | ja | Wägen = kg je Lamm, mehrere Tiere; `?aktion=`, `?mutter=`, `?tier=` |
| Ohrmarken nachtragen | `pages/EarTagPending.tsx` | vielleicht | je Karte kurz; Objekt = Jungtier; `?lamm=`; Lesegerät |
| Zuchtauswahl nach Geburt | `components/BreedingChoiceDialog.tsx`, `BirthFollowUp.tsx` | vielleicht | Objekt = Geburt |
| Geburt korrigieren | `components/BirthEdit.tsx` | vielleicht | Objekt = Geburt |
| Begleitdokument | `pages/Begleitdokument.tsx` | vielleicht | rund 12 Felder; `?dokument=` lädt ein bestehendes (Objekt); Halterdaten liegen schon in localStorage |
| Tierseite: Befund, Gewicht, Absetzen, Pendenz, Belegung korrigieren | `components/AnimalRecords.tsx` | nein | je Kasten wenige Felder; sonst Objekt = Zeilen-Id |
| Schlachtwert schätzen, CH-TAX | `components/CarcassSection.tsx` | nein | kurz |
| Neue Gruppe aus Tieren | `pages/GroupCompare.tsx` | vielleicht | Tierliste per Lesegerät |
| Merklisten, Gruppe aus Liste, Gruppe umbenennen | `pages/Watchlists.tsx`, `components/ToHerdGroup.tsx`, `GroupEditModal.tsx` | nein | ein bis drei Felder |
| Fertalys-Text einfügen | `components/FertalysPaste.tsx` | vielleicht | eingefügter Text kann gross sein; nur der Text |
| Stallregeln, Dashboard-Ansichten, Joghurt-Planer, Anpaarung | `pages/Stall.tsx`, `pages/Board.tsx`, `components/BoardViewsMenu.tsx`, `YogurtPlanner.tsx`, `pages/MatingPlanner.tsx` | nein | wenige Felder oder Einstellungen |
| Selektion, Ausmerzen, TVD, Prüfbericht | `pages/LambSelection.tsx`, `Culling.tsx`, `SlaughterLambs.tsx`, `TvdBirths.tsx`, `Pruefbericht.tsx` | nein | Entscheide sofort gespeichert, Tabellen |

### livestock (Mastplaner)

| Maske | Datei | Einschätzung | Besonderheiten |
|---|---|---|---|
| Gewichte erfassen | `pages/WeighIn.tsx` | ja | kg je Tier einer Gruppe, im Stall; `?gruppe=` → `accept` |
| Medikament | `pages/MedicationEntry.tsx` | ja | rund 11 Felder; `?gruppe=` |
| Futter | `pages/FeedEntry.tsx` | vielleicht | rund 8 Felder; `?gruppe=` |
| Schlachtung erfassen | `pages/SlaughterEntry.tsx` | vielleicht | rund 11 Felder, meist am Pult mit Abrechnung |
| Schlachtung bearbeiten | `pages/Slaughterings.tsx` | vielleicht | Objekt = Schlachtung |
| Tierseite (Daten, Wägung, Medikament, Schlachtresultat) | `pages/AnimalDetail.tsx` | vielleicht | Objekt = Tier (`useParams`) bzw. Zeile |
| Gruppenseite (Daten, Futter, Ausgabe, Mitglied) | `pages/GroupDetail.tsx` | vielleicht | Objekt = Gruppe |
| Referenzen Futter, Medikamente; Vermarktung; Lämmer übernehmen | `pages/FeedReference.tsx`, `MedicationReference.tsx`, `Vermarktung.tsx`, `components/IntakePanel.tsx` | nein | Stammdaten, selten |

### tiere (Tiergruppen)

| Maske | Datei | Einschätzung | Besonderheiten |
|---|---|---|---|
| Tiere zügeln | `pages/Herds.tsx` (MoveDialog) | ja | Quelle, Ziel, Datum, Tierliste per Lesegerät; im Stall |
| Stall/Weide | `pages/Herds.tsx` (StayDialog) | vielleicht | drei Felder; `?gruppe=` |
| Gruppe scannen | `components/GroupScanDialog.tsx` | (hat schon einen) | eigener Entwurf `tiere_scan_draft` in `lib/groupScan.ts`, ohne Person und Ablauf → auf `useDraft` umstellen (`tiere:scan`) |
| Nummern erfassen | `pages/Herds.tsx` (IdentifyDialog) | vielleicht | Ohrmarken je Tier, Lesegerät |
| Gruppe, Aufenthalt korrigieren, Zählung, Orte, Gruppe speichern, Gruppen vom Gerät | `pages/Herds.tsx`, `components/ScanSaveDialog.tsx`, `ReaderGroupImport.tsx` | nein | kurz; Aufenthalt korrigieren: Objekt = Aufenthalt |
| Merkblatt | `pages/Documents.tsx` | nein | Datei-Upload nicht in den Entwurf; selten |
| Auslauf-Journal, Weidejahr | `pages/OutdoorJournal.tsx`, `GrazingYear.tsx` | nein | Tipp speichert sofort |

### betrieb

| Maske | Datei | Einschätzung | Besonderheiten |
|---|---|---|---|
| Arbeit erledigt | `components/WorkTaskViews.tsx` (CompleteTaskDialog) | ja | viele Felder inkl. Lieferschein-Empfänger; Objekt = Arbeit; Fotos nicht |
| Arbeit planen | `components/TaskCreateDialog.tsx` | ja | rund 10 Felder, Parzellen; neu oder Objekt = Arbeit; Fotos nicht |
| Übergabe-Notiz | `components/HandoverForm.tsx` | ja | Text, Ziele, Gültigkeit; Objekt = Schicht (Standort + Tag + Tageszeit) |
| Wartungseintrag | `components/MachineMaintenance.tsx` (EntryDialog) | vielleicht | Objekt = Maschine bzw. Eintrag |
| Einstellgrössen-Messung | `components/MachineSettingsCard.tsx` | vielleicht | im Feld; Objekt = Maschine |
| Düngung planen | `components/PlanCreateDialog.tsx` | vielleicht | Parzellenwahl |
| Dienst-Typ bearbeiten | `pages/Duty.tsx` (TypeEditor) | vielleicht | viele Felder, aber Büro; Objekt = Dienst-Typ |
| Wochenvorlage | `components/DutyPlanning.tsx` | vielleicht | gross; Objekt = Vorlage |
| Maschine | `components/MachineForm.tsx` | vielleicht | rund 19 Felder, selten; Objekt = Maschine |
| Arbeit ausserhalb Dienst, Tausch/Antrag, Abwesenheit | `pages/Duty.tsx`, `components/AbsenceDialog.tsx`, `AbsenceCalendar.tsx` | nein | drei bis sechs Felder |
| Pendenz, Wartungsaufgabe, Folgearbeit, Plan erledigt, Journal ändern | `MachineMaintenance.tsx`, `FollowUpDialog.tsx`, `CompletePlanDialog.tsx`, `WorkTaskViews.tsx` | nein | kurz |
| Tracking starten | `components/StartTrackDialog.tsx` | nein | merkt sich die letzten Werte schon selbst |
| Betriebsdaten, Personen, Standorte | `pages/FarmData.tsx`, `pages/Duty.tsx` | nein | wenige Felder |
| Shop-Anbindung | `components/ShopSettings.tsx` | nein | **Token: nie in einen Entwurf** |

### wiesenjournal

| Maske | Datei | Einschätzung | Besonderheiten |
|---|---|---|---|
| Tageseintrag Parzelle | `components/DayEntryEditor.tsx`, `DayEntryEditorClassic.tsx` | ja | viele Zeilen (Nutzung, Düngung), im Feld; Objekt = Parzelle + Datum |
| Tagesmeldung | `components/DailyLogEditor.tsx` | ja | täglich; Objekt = Datum |
| Problempflanze | `components/WeedForm.tsx` | vielleicht | im Feld; Position aus der Karte |
| Koppel, N-Gaben, Fläche zeichnen | `pages/Map.tsx`, `components/GabenPanel.tsx`, `ExtentPicker.tsx` | nein | kurz bzw. Geometrie |
| Düngerarten, Parzellen | `pages/FertilizerTypes.tsx`, `pages/Parcels.tsx` | nein | Stammdaten, selten |
| AGFF-Spiegel | `src/agff/…` | nein | fremder Code (Spiegel), nicht hier ändern |

### fields, bau

| Maske | Datei | Einschätzung | Besonderheiten |
|---|---|---|---|
| Planen, Planungsparzelle, Nachfolge-Kultur, Sammeländerung, Planebene | `components/PlanDialog.tsx`, `PlanParcelDetails.tsx`, `pages/Rotation.tsx`, `pages/Fields.tsx` | nein | wenige Felder, am Pult |
| Planungstabelle | `components/PlanAttributeTable.tsx` | nein | je Zeile |
| Direktzahlungen | `pages/DirectPayments.tsx` | nein | speichert jede Änderung sofort |
| Projekt, Objekt-Eigenschaften, Variante | `bau/…/ProjectForm.tsx`, `FeatureForm.tsx`, `VariantsDialog.tsx` | vielleicht (FeatureForm), sonst nein | Objekt = Projekt bzw. Objekt |
| Neues Objekt, Messpunkt, Export, Import | `bau/…/NewObjectDialog.tsx`, `SurveyPanel.tsx`, `ExportPanel.tsx`, `ImportDialog.tsx` | nein | kurz |

### Kern und Rahmen

| Maske | Datei | Einschätzung | Besonderheiten |
|---|---|---|---|
| Mail-Abruf | `core/…/MailSettings.tsx` | nein | **Passwort: nie in einen Entwurf** |
| Verwaltung (Module, Rollen, Personen) | `core/…/Admin.tsx` | nein | hat schon eine eigene Speichern-Leiste |
| Meine Links, Anmeldung, Import | `core/…/ProfileMenu.tsx`, `Login.tsx`, `frontend/src/pages/Upload.tsx`, `PasteImport.tsx` | nein | Anmeldung: Geheimnis; Import: Dateien |

### Reihenfolge-Vorschlag

1. dairy: ~~Behandlung und Journal, Belegung~~ (umgesetzt), Klauenpflege
2. livestock: Gewichte
3. betrieb: Arbeit erledigt, Arbeit planen
4. wiesenjournal: Tageseintrag
5. tiere: Zügeln und `tiere_scan_draft` umstellen
6. Danach die «vielleicht», je nachdem was im Alltag fehlt.

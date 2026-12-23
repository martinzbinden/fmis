// Deutsche Texte der Zeichenwerkzeuge (leaflet-draw kennt nur Englisch). Gilt für alle Karten der App; kurz, damit die
// Knöpfe «Fertig · Punkt zurück · Abbrechen» am Handy neben das Werkzeug passen.
import L from 'leaflet'
import 'leaflet-draw'

type DrawAction = { callback: unknown }
type EditToolbar = { _map?: L.Map; _clearAllLayers: unknown; getActions: (handler: unknown) => DrawAction[] }

/** «Alle löschen» löscht ohne Rückfrage sämtliche Flächen: am Handy weglassen, dort ist man mit dem Finger schnell daneben. */
export function withoutClearAll<A extends DrawAction>(actions: A[], clearAll: unknown, phone: boolean): A[] {
  return phone ? actions.filter((a) => a.callback !== clearAll) : actions
}

const toolbar = (L as unknown as { EditToolbar: { prototype: EditToolbar } }).EditToolbar.prototype
const libraryActions = toolbar.getActions
toolbar.getActions = function (this: EditToolbar, handler) {
  return withoutClearAll(libraryActions.call(this, handler), this._clearAllLayers, !!this._map?.getContainer().closest('[data-map-phone]'))
}

export function germanDraw(polygonLabel: string): void {
  const d = (L as unknown as { drawLocal: Record<string, any> }).drawLocal // eslint-disable-line @typescript-eslint/no-explicit-any
  d.draw.toolbar.buttons.polygon = polygonLabel
  d.draw.toolbar.actions = { title: 'Zeichnen abbrechen', text: 'Abbrechen' }
  d.draw.toolbar.finish = { title: 'Fläche schliessen und speichern', text: 'Fertig' }
  d.draw.toolbar.undo = { title: 'Letzten Punkt löschen', text: 'Punkt zurück' }
  d.draw.handlers.polygon.tooltip = { start: 'Ersten Eckpunkt setzen', cont: 'Nächsten Eckpunkt setzen', end: 'Ersten Punkt antippen schliesst die Fläche' }
  d.edit.toolbar.buttons = { edit: 'Flächen bearbeiten', editDisabled: 'Nichts zu bearbeiten', remove: 'Flächen löschen', removeDisabled: 'Nichts zu löschen' }
  d.edit.toolbar.actions = {
    save: { title: 'Änderungen speichern', text: 'Speichern' },
    cancel: { title: 'Abbrechen, Änderungen verwerfen', text: 'Abbrechen' },
    clearAll: { title: 'Alle Flächen löschen', text: 'Alle löschen' },
  }
  d.edit.handlers.edit.tooltip = { text: 'Eckpunkte ziehen', subtext: '«Abbrechen» verwirft die Änderungen' }
  d.edit.handlers.remove.tooltip = { text: 'Fläche zum Löschen antippen' }
}

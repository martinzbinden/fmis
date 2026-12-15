import { describe, expect, it } from 'vitest'
import type { AnimalRef } from '@fmis/core/animals'
import { planWean, type WeanMove } from './weaning'

const ref = (id: string) => ({ id, moduleKey: 'dairy_schafe', species: 'schafe' }) as AnimalRef
const bucht = { id: 'bucht', name: 'Testbucht', wean_on_entry: true }
const weide = { id: 'weide', name: 'Testweide', wean_on_entry: null }
const member = (animal_id: string, group_id: string) => ({ animal_id, group_id, from_date: '2026-01-01', to_date: null, deleted_at: null })
const plan = (moves: WeanMove[], members = [member('dam', 'melk'), member('lamm', 'melk')], dams = new Map([['lamm', 'dam']])) =>
  planWean({ moves, dams, members, date: '2026-02-01' }).map((m) => m.animal.id)

describe('planWean', () => {
  it('schlägt saugende Jungtiere vor, die ohne Mutter in eine Absetzgruppe kommen', () => {
    expect(plan([{ animal: ref('lamm'), toGroup: bucht }])).toEqual(['lamm'])
  })
  it('schlägt bei gewöhnlichen Gruppen nichts vor', () => {
    expect(plan([{ animal: ref('lamm'), toGroup: weide }])).toEqual([])
  })
  it('lässt schon Abgesetzte und Tiere weg, die bereits in der Gruppe stehen', () => {
    expect(plan([{ animal: ref('anderes'), toGroup: bucht }])).toEqual([])
    expect(plan([{ animal: ref('lamm'), toGroup: bucht }], [member('lamm', 'bucht')])).toEqual([])
  })
  it('lässt Jungtiere weg, die mit der Mutter kommen oder zu ihr', () => {
    expect(plan([{ animal: ref('lamm'), toGroup: bucht }, { animal: ref('dam'), toGroup: bucht }])).toEqual([])
    expect(plan([{ animal: ref('lamm'), toGroup: bucht }], [member('dam', 'bucht')])).toEqual([])
    // die Mutter verlässt die Gruppe im selben Schritt
    expect(plan([{ animal: ref('lamm'), toGroup: bucht }, { animal: ref('dam'), toGroup: weide }], [member('dam', 'bucht')])).toEqual(['lamm'])
  })
})

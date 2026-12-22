import { describe, expect, it } from 'vitest'
import { findForm, type TierDocument } from './documents'

const doc = (p: Partial<TierDocument>) => ({ id: 'a', title: 'Test', topic: null, kind: 'merkblatt', form_key: null, ...p }) as TierDocument

describe('findForm', () => {
  it('findet ein zugeordnetes Formular unabhängig von der Art, ohne Zuordnung nichts', () => {
    expect(findForm([doc({}), doc({ id: 'b', form_key: 'gesundheitsmeldung_gefluegel' })], 'gesundheitsmeldung_gefluegel')?.id).toBe('b')
    expect(findForm([doc({})], 'gesundheitsmeldung_gefluegel')).toBeUndefined()
  })
})

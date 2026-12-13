import { describe, expect, it } from 'vitest'
import {
  classifyFieldSlot,
  profileFactList,
  questionsAreClose,
  suggestProfileReuse,
  type ApplicantProfile,
} from './applicantProfile'

const profile: ApplicantProfile = {
  slots: {
    full_name: { value: 'Jane Doe', label: 'Name', source: 'neopply' },
    given_name: { value: 'Jane', label: 'First name', source: 'neopply' },
    family_name: { value: 'Doe', label: 'Last name', source: 'neopply' },
    email: { value: 'jane@example.com', label: 'Email', source: 'fill' },
    phone: { value: '555-0100', label: 'Phone', source: 'fill' },
    school: { value: 'Lincoln High', label: 'School', source: 'fill' },
  },
  answers: [
    {
      id: 'why do you want to join this program',
      label: 'Why do you want to join this program?',
      value: 'I want to build things with other students.',
      updatedAt: 2,
    },
    {
      id: 'favorite color',
      label: 'Favorite color',
      value: 'Blue',
      updatedAt: 1,
    },
  ],
}

describe('questionsAreClose', () => {
  it('matches the same question with filler words', () => {
    expect(
      questionsAreClose(
        'Why do you want to join this program?',
        'Please tell us why you want to join this program',
      ),
    ).toBe(true)
  })

  it('does not match unrelated questions that share one word', () => {
    expect(questionsAreClose('Full name', 'School name')).toBe(false)
  })

  it('reuses a count only when the thing being counted matches', () => {
    expect(
      questionsAreClose('How many roommates do you want?', 'How many roommates?'),
    ).toBe(true)
    expect(
      questionsAreClose('How many roommates do you want?', 'Number of roommates'),
    ).toBe(true)
    expect(
      questionsAreClose('How many roommates do you want?', 'How many clubs do you want?'),
    ).toBe(false)
    expect(
      questionsAreClose('How many people are in your family?', 'How many people are on your team?'),
    ).toBe(false)
    expect(questionsAreClose('How many?', 'How many roommates?')).toBe(false)
  })
})

describe('classifyFieldSlot', () => {
  it('maps common identity labels', () => {
    expect(classifyFieldSlot({ label: 'Email address' })).toBe('email')
    expect(classifyFieldSlot({ label: 'First name' })).toBe('given_name')
    expect(classifyFieldSlot({ label: 'What is your full name?' })).toBe('full_name')
    expect(classifyFieldSlot({ label: 'Parent email' })).toBe('parent_guardian_email')
  })

  it('does not treat incidental wording as a profile field', () => {
    expect(
      classifyFieldSlot({
        label: 'Please list your major time commitments from April 22 to Saturday, April 24',
      }),
    ).toBe(null)
    expect(
      classifyFieldSlot({ label: 'Is there anything else you would like us to know' }),
    ).toBe(null)
  })
})

describe('suggestProfileReuse', () => {
  it('reuses a stored name for a similar name question', () => {
    const hits = suggestProfileReuse({
      field: { label: 'Legal name' },
      profile,
      currentText: '',
    })
    expect(hits[0]?.value).toBe('Jane Doe')
  })

  it('adapts a stored full name to a first-name field', () => {
    const hits = suggestProfileReuse({
      field: { label: 'First name' },
      profile,
      currentText: '',
    })
    expect(hits[0]?.value).toBe('Jane')
  })

  it('reuses a similar past answer', () => {
    const hits = suggestProfileReuse({
      field: { label: 'Why do you want to join this program?' },
      profile,
      currentText: '',
    })
    expect(hits.some((hit) => hit.value.includes('build things'))).toBe(true)
  })

  it('does not suggest a value that is already in the field', () => {
    const hits = suggestProfileReuse({
      field: { label: 'Email' },
      profile,
      currentText: 'jane@example.com',
    })
    expect(hits).toEqual([])
  })

  it('can reuse a matching value already filled on the page', () => {
    const hits = suggestProfileReuse({
      field: { label: 'Student email' },
      profile: { slots: {}, answers: [] },
      pageFields: [{ label: 'Email', plaintext: 'jane@example.com' }],
      currentText: '',
    })
    expect(hits[0]?.value).toBe('jane@example.com')
  })
})

describe('profileFactList', () => {
  it('lists compact identity facts first', () => {
    const rows = profileFactList(profile)
    expect(rows[0]?.label).toBe('Name')
    expect(rows.some((row) => row.value === 'jane@example.com')).toBe(true)
  })

  it('hides derived name parts and keeps the answered question', () => {
    const rows = profileFactList({
      slots: {
        full_name: { value: 'Jane Doe', label: 'Name', source: 'neopply' },
        given_name: { value: 'Jane', label: 'First name', derived: true },
      },
      answers: [
        {
          id: 'why join',
          label: 'Why join?',
          question: 'Why join?',
          value: 'To build things.',
        },
      ],
    })
    expect(rows.some((row) => row.label === 'First name')).toBe(false)
    expect(rows.some((row) => row.label === 'Why join?')).toBe(true)
    expect(rows.find((row) => row.label === 'Name')?.source).toBe('neopply')
  })
})

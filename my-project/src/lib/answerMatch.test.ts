import { createContext, runInContext } from 'node:vm'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const code = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../browser-extension/answer-match.js'),
  'utf8',
)

type MatchApi = {
  applyAnswerMatches: (
    profile: unknown,
    request: unknown,
    heuristic: unknown,
    matches: unknown,
    classifySlot: (field: { label?: string }) => string | null,
  ) => {
    texts: Array<{ index: number; value: string }>
    choices: Array<{ index: number; options: string[]; otherText: string }>
    partials: Array<{ kind: string; index: number; value: string; score?: number }>
  }
  choiceFitsAnswer: (answer: string, option: string) => boolean
  mapChoiceValue: (
    group: { question?: string; kind?: string; options?: string[] },
    rawValue: string,
    rawValues?: string[],
  ) => { options: string[]; otherText: string }
  otherIsPlausible: (question: string, options: string[], value: string) => boolean
  scoreAnswerForQuestion: (
    question: { label: string; target?: string; kind?: string; options?: string[] },
    answer: { label: string; value: string; selected?: string[] },
  ) => { score: number; relation: string; value: string; picks?: string[] }
  looksLikeWeakOpenAnswer: (value: string) => boolean
  looksLikePlaceholderOrBoilerplate: (value: string) => boolean
  looksLikeOpenResponse: (label: string) => boolean
  asksAreCompatible: (questionLabel: string, answerLabel: string) => boolean
  openContentFitness: (value: string) => number
  valueUsableForQuestion: (label: string, value: string) => boolean
}

const sandbox: { PadderAnswerMatch?: MatchApi; self?: unknown } = {}
sandbox.self = sandbox
runInContext(code, createContext(sandbox))

const api = sandbox.PadderAnswerMatch!

/** null = AI offline (local fallback). [] = AI abstained after judging fit. */
const AI_OFFLINE = null
const AI_ABSTAINED: unknown[] = []

const profile = {
  slots: {
    email: { value: 'jane@example.com', label: 'Email' },
  },
  answers: [
    {
      id: 'grad-year',
      label: 'What year are you graduating?',
      question: 'What year are you graduating?',
      value: '2027',
      kind: 'text',
    },
    {
      id: 'orchestra',
      label: 'Staff positions interested in',
      question: 'Staff positions interested in',
      value: 'Orchestra conductor',
      kind: 'text',
    },
    {
      id: 'harvard-roommate',
      label: 'Top 3 things your roommates might like to know about you.',
      question: 'Top 3 things your roommates might like to know about you.',
      value: 'I stay up late building things, I cook, and I keep the room quiet.',
      kind: 'text',
    },
    {
      id: 'stanford-roommate',
      label:
        "Virtually all of Stanford's undergraduates live on campus. Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.",
      question:
        "Virtually all of Stanford's undergraduates live on campus. Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.",
      value:
        'Dear Roomie, I am Hoyoon Song. I was born in South Korea and moved to the US at seven, learning English by watching Harry Potter with Korean subtitles.',
      kind: 'text',
    },
  ],
}

const majorOptions = [
  'Psychology',
  'History',
  'Design',
  'Computer Science',
  'Art',
  'Political Science',
]

describe('choiceFitsAnswer', () => {
  it('matches a graduation year to the same year option', () => {
    expect(api.choiceFitsAnswer('2027', '2027')).toBe(true)
    expect(api.choiceFitsAnswer('Class of 2027', '2027')).toBe(true)
    expect(api.choiceFitsAnswer('2027', '2028')).toBe(false)
  })

  it('does not treat a compound major string as a single option', () => {
    expect(api.choiceFitsAnswer('Political Science + Design', 'Political Science')).toBe(false)
    expect(api.choiceFitsAnswer('Political Science + Design', 'Design')).toBe(false)
  })
})

describe('mapChoiceValue multi-select render', () => {
  it('splits + / and maps both majors onto checkboxes', () => {
    const mapped = api.mapChoiceValue(
      { question: 'What major(s) are you?', kind: 'checkbox', options: majorOptions },
      'Political Science + Design',
    )
    expect(mapped.options).toEqual(['Political Science', 'Design'])
  })

  it('uses AI values arrays when provided', () => {
    const mapped = api.mapChoiceValue(
      { question: 'What major(s) are you?', kind: 'checkbox', options: majorOptions },
      'Political Science',
      ['Political Science', 'Design'],
    )
    expect(mapped.options).toEqual(['Political Science', 'Design'])
  })
})

describe('year choice safety', () => {
  it('rejects orchestra conductor as an Other value for Year', () => {
    expect(
      api.otherIsPlausible(
        'Year',
        ['2027', '2028', '2029', '2030', 'Coterm', 'Graduate student', 'Other'],
        'Orchestra conductor',
      ),
    ).toBe(false)
  })

  it('scores graduation year above a staff role for Year', () => {
    const question = {
      label: 'Year',
      target: 'choice',
      options: ['2027', '2028', '2029', '2030', 'Coterm', 'Graduate student', 'Other'],
    }
    const year = api.scoreAnswerForQuestion(question, {
      label: 'What year are you graduating?',
      value: '2027',
    })
    const role = api.scoreAnswerForQuestion(question, {
      label: 'Staff positions interested in',
      value: 'Orchestra conductor',
    })
    expect(year.relation).toBe('same')
    expect(year.value).toBe('2027')
    expect(year.score).toBeGreaterThan(role.score)
    expect(role.relation).toBe('none')
  })
})

describe('applyAnswerMatches', () => {
  it('fills Year from graduation history and ignores orchestra conductor', () => {
    const request = {
      texts: [],
      choices: [
        {
          question: 'Year',
          kind: 'choice',
          options: ['2027', '2028', '2029', '2030', 'Coterm', 'Graduate student', 'Other'],
          selected: [],
        },
      ],
    }
    const plan = api.applyAnswerMatches(
      profile,
      request,
      {
        texts: [],
        choices: [{ index: 0, options: ['Other'], otherText: 'Orchestra conductor' }],
      },
      [{ question: 0, answer: 2, relation: 'same', value: 'Orchestra conductor', score: 80 }],
      () => null,
    )
    expect(plan.choices[0]?.options).toEqual(['2027'])
    expect(plan.choices[0]?.otherText || '').toBe('')
  })

  it('checks both majors from a compound saved answer offline', () => {
    const majorProfile = {
      slots: {},
      answers: [
        {
          id: 'major',
          label: 'Major',
          question: 'Major',
          value: 'Political Science + Design',
          kind: 'text',
        },
      ],
    }
    const request = {
      texts: [],
      choices: [
        {
          question: 'What major(s) are you?',
          kind: 'checkbox',
          options: majorOptions,
          selected: [],
        },
      ],
    }
    const plan = api.applyAnswerMatches(
      majorProfile,
      request,
      { texts: [], choices: [] },
      AI_OFFLINE,
      () => null,
    )
    expect(plan.choices[0]?.options).toEqual(['Political Science', 'Design'])
  })

  it('uses AI values to check both majors when AI is online', () => {
    const majorProfile = {
      slots: {},
      answers: [
        {
          id: 'major',
          label: 'Major',
          question: 'Major',
          value: 'Political Science + Design',
          kind: 'text',
        },
      ],
    }
    const request = {
      texts: [],
      choices: [
        {
          question: 'What major(s) are you?',
          kind: 'checkbox',
          options: majorOptions,
          selected: [],
        },
      ],
    }
    const plan = api.applyAnswerMatches(
      majorProfile,
      request,
      { texts: [], choices: [] },
      [
        {
          question: 0,
          answer: 0,
          relation: 'same',
          score: 94,
          ask: 'college majors',
          values: ['Political Science', 'Design'],
        },
      ],
      () => null,
    )
    expect(plan.choices[0]?.options).toEqual(['Political Science', 'Design'])
  })

  it('keeps a partial roommate essay for Populate instead of filling it', () => {
    const harvardOnly = {
      slots: {},
      answers: [profile.answers[2]],
    }
    const request = {
      texts: [
        {
          label:
            'Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.',
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      harvardOnly,
      request,
      { texts: [{ index: 0, value: 'should not fill' }], choices: [] },
      [{ question: 0, answer: 0, relation: 'partial', score: 60 }],
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials[0]?.value).toContain('stay up late')
  })

  it('keeps a profile slot fill', () => {
    const request = {
      texts: [{ label: 'Email', current: '' }],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      profile,
      request,
      { texts: [{ index: 0, value: 'jane@example.com' }], choices: [] },
      AI_OFFLINE,
      (field) => (field.label === 'Email' ? 'email' : null),
    )
    expect(plan.texts[0]?.value).toBe('jane@example.com')
  })

  it('never fills bare "1" into roommate essays', () => {
    const junkProfile = {
      slots: {},
      answers: [
        {
          id: 'top-3',
          label: 'Top 3 things your roommates might like to know about you.',
          question: 'Top 3 things your roommates might like to know about you.',
          value: '1',
          kind: 'text',
        },
        {
          id: 'stanford-note',
          label:
            'Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.',
          question:
            'Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.',
          value: '1',
          kind: 'text',
        },
      ],
    }
    const request = {
      texts: [
        {
          label: 'Top 3 things your roommates might like to know about you.',
          current: '',
        },
        {
          label:
            'Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.',
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      junkProfile,
      request,
      {
        texts: [
          { index: 0, value: '1' },
          { index: 1, value: '1' },
        ],
        choices: [],
      },
      [
        { question: 0, answer: 0, relation: 'same', value: '1', score: 99 },
        { question: 1, answer: 1, relation: 'same', value: '1', score: 99 },
      ],
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials).toEqual([])
  })

  it('populates the same Stanford roommate note from history offline', () => {
    const request = {
      texts: [
        {
          label:
            "Virtually all of Stanford's undergraduates live on campus. Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.",
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      profile,
      request,
      { texts: [], choices: [] },
      AI_OFFLINE,
      () => null,
    )
    expect(plan.texts[0]?.value).toContain('Hoyoon Song')
    expect(plan.partials).toEqual([])
  })

  it('rejects Todd-to-Win junk and offers the similar roommate essay instead', () => {
    const mixed = {
      slots: {},
      answers: [
        {
          id: 'top-3',
          label: 'Top 3 things your roommates might like to know about you.',
          question: 'Top 3 things your roommates might like to know about you.',
          value: 'I would like for Todd to Win!!!! November 3!!! :)',
          kind: 'text',
        },
        profile.answers[3],
      ],
    }
    const request = {
      texts: [
        {
          label: 'Top 3 things your roommates might like to know about you.',
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      mixed,
      request,
      { texts: [], choices: [] },
      AI_OFFLINE,
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials[0]?.value).toContain('Hoyoon Song')
  })

  it('does not autofill URL dumps when AI abstains after fit judgment', () => {
    const urls = [
      'https://www.linkedin.com/in/jimsteyer',
      'https://en.wikipedia.org/wiki/Jim_Steyer',
      'https://techcrunch.com/2012/11/03/jim-steyer',
      'https://www.commonsensemedia.org/about',
    ].join('\n')
    const polluted = {
      slots: {},
      answers: [
        {
          id: 'top-3',
          label: 'Top 3 things your roommates might like to know about you.',
          question: 'Top 3 things your roommates might like to know about you.',
          value: urls,
          kind: 'text',
          source: 'doc',
        },
        profile.answers[3],
      ],
    }
    const request = {
      texts: [
        {
          label: 'Top 3 things your roommates might like to know about you.',
          current: '',
        },
      ],
      choices: [],
    }
    expect(api.looksLikeWeakOpenAnswer(urls)).toBe(true)
    const plan = api.applyAnswerMatches(
      polluted,
      request,
      { texts: [], choices: [] },
      AI_ABSTAINED,
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials.some((row) => String(row.value || '').includes('linkedin'))).toBe(false)
  })

  it('still autofills a known roommate essay when AI abstains', () => {
    const request = {
      texts: [
        {
          label:
            "Virtually all of Stanford's undergraduates live on campus. Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.",
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      profile,
      request,
      { texts: [], choices: [] },
      AI_ABSTAINED,
      () => null,
    )
    expect(plan.texts[0]?.value).toContain('Hoyoon Song')
  })

  it('offers Populate for a similar roommate essay when AI abstains', () => {
    const stanfordOnly = {
      slots: {},
      answers: [profile.answers[3]],
    }
    const request = {
      texts: [
        {
          label: 'Top 3 things your roommates might like to know about you.',
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      stanfordOnly,
      request,
      { texts: [], choices: [] },
      AI_ABSTAINED,
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials[0]?.value).toContain('Hoyoon Song')
  })

  it('prefers a roommate essay over thank-you/asdf boilerplate for top-3', () => {
    const junk = 'Thank you for your interest in the asdfasdfasdfasdfasdf'
    const mixed = {
      slots: {},
      answers: [
        {
          id: 'anything-else',
          label: 'Is there anything else you would like us to know about you?',
          question: 'Is there anything else you would like us to know about you?',
          value: junk,
          kind: 'text',
        },
        profile.answers[3],
      ],
    }
    const request = {
      texts: [
        {
          label: 'Top 3 things your roommates might like to know about you.',
          current: '',
        },
      ],
      choices: [],
    }
    expect(api.looksLikePlaceholderOrBoilerplate(junk)).toBe(true)
    expect(api.openContentFitness(junk)).toBe(0)
    const plan = api.applyAnswerMatches(
      mixed,
      request,
      { texts: [], choices: [] },
      AI_ABSTAINED,
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials[0]?.value).toContain('Hoyoon Song')
    expect(plan.partials.some((row) => String(row.value || '').includes('asdf'))).toBe(false)
  })

  it('rejects AI same fills that are placeholder boilerplate', () => {
    const junk = 'Thank you for your interest in the asdfasdfasdfasdfasdf'
    const mixed = {
      slots: {},
      answers: [
        {
          id: 'anything-else',
          label: 'Is there anything else you would like us to know about you?',
          question: 'Is there anything else you would like us to know about you?',
          value: junk,
          kind: 'text',
        },
        profile.answers[3],
      ],
    }
    const request = {
      texts: [
        {
          label: 'Top 3 things your roommates might like to know about you.',
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      mixed,
      request,
      { texts: [], choices: [] },
      [{ question: 0, answer: 0, relation: 'same', score: 95, value: junk }],
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials[0]?.value).toContain('Hoyoon Song')
  })

  it('offers Populate when only a similar roommate essay exists offline', () => {
    const stanfordOnly = {
      slots: {},
      answers: [profile.answers[3]],
    }
    const request = {
      texts: [
        {
          label: 'Top 3 things your roommates might like to know about you.',
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      stanfordOnly,
      request,
      { texts: [{ index: 0, value: '1' }], choices: [] },
      AI_OFFLINE,
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials[0]?.value).toContain('Hoyoon Song')
  })

  it('maps N/A style text answers onto No for Yes/No questions', () => {
    const injuryProfile = {
      slots: {},
      answers: [
        {
          id: 'knee',
          label: 'Have you ever had a lower leg or knee injury?',
          question: 'Have you ever had a lower leg or knee injury?',
          value: 'N/A',
          kind: 'text',
        },
      ],
    }
    const request = {
      texts: [],
      choices: [
        {
          question: 'Have you ever had a lower leg or knee injury?',
          kind: 'choice',
          options: ['Yes', 'No', 'Other'],
          selected: [],
        },
      ],
    }
    const plan = api.applyAnswerMatches(
      injuryProfile,
      request,
      { texts: [], choices: [] },
      AI_OFFLINE,
      () => null,
    )
    expect(plan.choices[0]?.options).toEqual(['No'])
    expect(plan.choices[0]?.otherText || '').toBe('')
  })

  it('rejects question-text dumps into Other', () => {
    expect(
      api.otherIsPlausible(
        'Have you ever had a lower leg or knee injury?',
        ['Yes', 'No', 'Other'],
        'Have you ever had a lower leg or knee injury?',
      ),
    ).toBe(false)
  })

  it('does not dump an essay into a SUID / payee short field', () => {
    const essay =
      'As I traveled the world, I would try as many new delicacies as I could. Food taught me curiosity, and volleyball taught me grit.'
    const request = {
      texts: [
        {
          label: 'Reimbursement Payee + SUID#:',
          current: '',
        },
      ],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      {
        ...profile,
        answers: [
          {
            id: 'about',
            label: 'Tell us about yourself',
            value: essay,
            updatedAt: 9,
          },
        ],
      },
      request,
      { texts: [], choices: [] },
      [
        {
          question: 0,
          answer: 0,
          relation: 'same',
          value: essay,
          score: 88,
        },
      ],
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(api.valueUsableForQuestion('Reimbursement Payee + SUID#:', essay)).toBe(false)
  })

  it('does not fill a bare surname into Purchaser Name', () => {
    const request = {
      texts: [{ label: 'Purchaser Name:', current: '' }],
      choices: [],
    }
    const plan = api.applyAnswerMatches(
      profile,
      request,
      { texts: [], choices: [] },
      [
        {
          question: 0,
          answer: 0,
          relation: 'same',
          value: 'Song',
          score: 90,
        },
      ],
      () => 'full_name',
    )
    expect(plan.texts).toEqual([])
    expect(api.valueUsableForQuestion('Purchaser Name:', 'Song')).toBe(false)
    expect(api.valueUsableForQuestion('Purchaser Name:', 'Hoyoon Song')).toBe(true)
    // Split name boxes must accept one-word values ("First name" ≠ full name).
    expect(api.valueUsableForQuestion('First name', 'Hoyoon')).toBe(true)
    expect(api.valueUsableForQuestion('Last name*', 'Song')).toBe(true)
    expect(api.valueUsableForQuestion('Given name', 'Hayoon')).toBe(true)
  })

  it('does not offer a roommate essay for unrelated factual questions', () => {
    const essay = {
      id: 'stanford-roommate',
      label:
        "Virtually all of Stanford's undergraduates live on campus. Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.",
      question:
        "Virtually all of Stanford's undergraduates live on campus. Write a note to your future roommate that reveals something about you or that will help your roommate – and us – get to know you better.",
      value:
        'As I traveled the world, I would try as many new delicacies as possible. For example, we had heard that deep-fried tarantula from the Siem Reap Night Market is a must-try Cambodian food.',
      kind: 'text',
    }
    const questions = [
      'How many API requests do you expect to make per hour and per day?',
      'Will you use the results internally, show them to end users, or share them with third parties?',
      'How will you protect API credentials, uploaded files, outputs, and sensitive content?',
    ]
    expect(api.looksLikeOpenResponse(questions[0]!)).toBe(false)
    expect(
      api.asksAreCompatible(questions[0]!, essay.label),
    ).toBe(false)
    for (const label of questions) {
      const plan = api.applyAnswerMatches(
        { slots: {}, answers: [essay] },
        { texts: [{ label, current: '' }], choices: [] },
        { texts: [], choices: [] },
        AI_OFFLINE,
        () => null,
      )
      expect(plan.texts).toEqual([])
      expect(plan.partials).toEqual([])
      const aiPlan = api.applyAnswerMatches(
        { slots: {}, answers: [essay] },
        { texts: [{ label, current: '' }], choices: [] },
        { texts: [], choices: [] },
        [{ question: 0, answer: 0, relation: 'partial', score: 62, value: essay.value }],
        () => null,
      )
      expect(aiPlan.partials).toEqual([])
    }
  })

  it('still offers Populate for a roommate essay on a nearby roommate prompt', () => {
    const stanfordOnly = {
      slots: {},
      answers: [profile.answers[3]],
    }
    const plan = api.applyAnswerMatches(
      stanfordOnly,
      {
        texts: [
          {
            label: 'Top 3 things your roommates might like to know about you.',
            current: '',
          },
        ],
        choices: [],
      },
      { texts: [], choices: [] },
      AI_OFFLINE,
      () => null,
    )
    expect(plan.partials[0]?.value).toContain('Hoyoon Song')
  })

  it('does not dump roommate essays into Yes/No Other or similar cards', () => {
    const request = {
      texts: [],
      choices: [
        {
          question: 'Have you ever had a lower leg or knee injury?',
          kind: 'choice',
          options: ['Yes', 'No', 'Other'],
          selected: [],
        },
      ],
    }
    const plan = api.applyAnswerMatches(
      profile,
      request,
      {
        texts: [],
        choices: [
          {
            index: 0,
            options: ['Other'],
            otherText:
              'Warmly, Hoyoon Song Sophomore, Stanford University Dear Roomie essay dump',
          },
        ],
      },
      [
        {
          question: 0,
          answer: 3,
          relation: 'partial',
          value:
            'Dear Roomie, I am Hoyoon Song. I was born in South Korea and moved to the US at seven.',
          score: 80,
        },
      ],
      () => null,
    )
    expect(plan.texts).toEqual([])
    expect(plan.partials).toEqual([])
    expect(plan.choices.some((row) => (row.otherText || '').includes('Hoyoon'))).toBe(false)
    expect(plan.choices.some((row) => (row.options || []).includes('Other'))).toBe(false)
  })
})

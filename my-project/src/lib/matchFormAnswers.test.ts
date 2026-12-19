import { describe, expect, it } from 'vitest'
import {
  judgeSavePrompt,
  matchFormAnswersPrompt,
  parseJudgeSaveResponse,
  parseMatchResponse,
  sanitizeRefinedAnswer,
} from '../../server/matchFormAnswers'

describe('parseMatchResponse', () => {
  it('reads same and partial matches from fenced JSON', () => {
    const matches = parseMatchResponse(
      '```json\n{"matches":[{"question":0,"answer":1,"relation":"same","score":92,"value":"2027"},{"question":1,"answer":0,"relation":"partial","score":58}]}\n```',
      2,
      2,
    )
    expect(matches).toEqual([
      { question: 0, answer: 1, relation: 'same', value: '2027', score: 92 },
      { question: 1, answer: 0, relation: 'partial', score: 58 },
    ])
  })

  it('reads multi-select values and ask from the semantic match response', () => {
    const matches = parseMatchResponse(
      JSON.stringify({
        matches: [
          {
            question: 0,
            answer: 0,
            relation: 'same',
            score: 94,
            ask: 'college majors',
            values: ['Political Science', 'Design'],
          },
        ],
      }),
      1,
      1,
    )
    expect(matches).toEqual([
      {
        question: 0,
        answer: 0,
        relation: 'same',
        score: 94,
        ask: 'college majors',
        value: 'Political Science, Design',
        values: ['Political Science', 'Design'],
      },
    ])
  })

  it('drops low-score same matches', () => {
    expect(
      parseMatchResponse(
        '{"matches":[{"question":0,"answer":0,"relation":"same","score":20,"value":"Orchestra conductor"}]}',
        1,
        1,
      ),
    ).toEqual([])
  })

  it('drops matches that point outside the lists', () => {
    const matches = parseMatchResponse(
      '{"matches":[{"question":4,"answer":0,"relation":"same"},{"question":0,"answer":9,"relation":"partial"},{"question":0,"answer":0,"relation":"maybe"}]}',
      1,
      1,
    )
    expect(matches).toEqual([])
  })

  it('keeps the first match for a question', () => {
    const matches = parseMatchResponse(
      '{"matches":[{"question":0,"answer":0,"relation":"same"},{"question":0,"answer":1,"relation":"partial"}]}',
      1,
      2,
    )
    expect(matches).toEqual([{ question: 0, answer: 0, relation: 'same' }])
  })
})

describe('matchFormAnswersPrompt', () => {
  it('includes question options and saved answers', () => {
    const prompt = matchFormAnswersPrompt({
      questions: [
        {
          index: 0,
          kind: 'choice',
          label: 'Year',
          options: ['2027', '2028', 'Other'],
        },
      ],
      answers: [
        {
          index: 0,
          label: 'What year are you graduating?',
          value: '2027',
        },
      ],
    })
    expect(prompt).toContain('What year are you graduating?')
    expect(prompt).toContain('2027')
    expect(prompt).toContain('"label":"Year"')
  })
})

describe('sanitizeRefinedAnswer', () => {
  it('returns the rewritten draft', () => {
    expect(sanitizeRefinedAnswer('```\nA note for my roommate.\n```')).toBe(
      'A note for my roommate.',
    )
  })
})

describe('parseJudgeSaveResponse', () => {
  it('reads save decisions and fills missing indexes as reject', () => {
    const decisions = parseJudgeSaveResponse(
      '```json\n{"decisions":[{"index":0,"save":true,"reason":"email"},{"index":2,"save":false,"reason":"filter"}]}\n```',
      3,
    )
    expect(decisions).toEqual([
      { index: 0, save: true, reason: 'email' },
      { index: 1, save: false, reason: 'missing decision' },
      { index: 2, save: false, reason: 'filter' },
    ])
  })
})

describe('judgeSavePrompt', () => {
  it('includes labels and values for judgment', () => {
    const prompt = judgeSavePrompt({
      items: [
        {
          index: 0,
          kind: 'text',
          label: 'Email',
          value: 'a@b.com',
          hostname: 'forms.google.com',
        },
      ],
    })
    expect(prompt).toContain('Email')
    expect(prompt).toContain('a@b.com')
    expect(prompt).toContain('forms.google.com')
  })
})

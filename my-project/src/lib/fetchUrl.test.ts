import { describe, expect, it } from 'vitest'
import { fetchUrlAsText } from '../../server/fetchUrl'

describe('fetchUrlAsText', () => {
  it('rejects non-http URLs', async () => {
    expect(await fetchUrlAsText('file:///etc/passwd')).toMatch(/only http/i)
  })

  it('rejects localhost', async () => {
    expect(await fetchUrlAsText('http://localhost:3000/secret')).toMatch(
      /not allowed/i,
    )
  })

  it('fetches a public page with readable text', async () => {
    const text = await fetchUrlAsText('https://www.neopply.com/about')
    expect(text).toMatch(/Fetched:/i)
    expect(text.toLowerCase()).toMatch(/neopply|common application/)
  }, 20_000)
})

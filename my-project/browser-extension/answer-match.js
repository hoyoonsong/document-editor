/**
 * Rank saved answers against form questions, then apply AI matches safely.
 * Loaded by the MV3 service worker via importScripts.
 */
;(() => {
  const STOP_WORDS = new Set([
    'a', 'an', 'the', 'your', 'you', 'yours', 'my', 'our', 'me', 'we', 'us', 'i',
    'is', 'are', 'was', 'were', 'be', 'been', 'am', 'do', 'does', 'did', 'have',
    'has', 'had', 'please', 'kindly', 'briefly', 'just', 'what', 'whats', 'who',
    'whos', 'where', 'when', 'why', 'how', 'which', 'of', 'to', 'for', 'and', 'or',
    'in', 'on', 'at', 'by', 'with', 'from', 'about', 'into', 'onto', 'tell',
    'describe', 'explain', 'share', 'enter', 'provide', 'list', 'write', 'give',
    'this', 'that', 'these', 'those', 'it', 'its', 'if', 'so', 'than', 'then',
    'also', 'any', 'some', 'can', 'will', 'would', 'could', 'should', 'may',
    'might', 'there', 'their', 'them', 'they', 'he', 'she', 'his', 'her',
  ])

  const YEAR_WORDS = new Set([
    'year', 'years', 'graduating', 'graduation', 'graduate', 'class', 'cohort',
    'batch', 'grade', 'senior', 'junior', 'sophomore', 'freshman', 'coterm',
  ])

  const YEAR_STATUS =
    /\b(coterm|co term|graduate student|grad student|undergraduate|undergrad|freshman|sophomore|junior|senior|phd|ph d|masters?|mba|postdoc)\b/i

  function cleanText(value) {
    return String(value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  function cleanLabel(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function normalizeLabel(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function isOtherOption(label) {
    return /^other\b/.test(normalizeLabel(label))
  }

  function yearsIn(text) {
    return [...String(text || '').matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => match[0])
  }

  function stemToken(word) {
    if (word.length > 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
    if (word.length > 4 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
    return word
  }

  function contentTokens(text) {
    return normalizeLabel(text)
      .split(' ')
      .filter((word) => word && !STOP_WORDS.has(word))
      .map(stemToken)
  }

  function looksLikeYearOptions(options) {
    const nonOther = (options || []).map(cleanLabel).filter((label) => label && !isOtherOption(label))
    if (nonOther.length < 2) return false
    const yearish = nonOther.filter((label) => yearsIn(label).length > 0 || YEAR_STATUS.test(label))
    return yearish.length >= Math.max(2, Math.ceil(nonOther.length * 0.4))
  }

  function looksLikeYearQuestion(label, options) {
    if (looksLikeYearOptions(options)) return true
    const tokens = contentTokens(label)
    if (tokens.some((token) => YEAR_WORDS.has(token))) return true
    return /\b(class of|graduating|graduation year|year in school)\b/i.test(label || '')
  }

  function yesNoPolarity(text) {
    const a = normalizeLabel(text)
    if (!a || a.length > 48) return ''
    if (/^(y|yes|true|yep|yeah)$/.test(a)) return 'yes'
    if (/^(n|no|n a|na|none|never|nope|false|not applicable)$/.test(a)) return 'no'
    return ''
  }

  /** Split compound saved answers for rendering onto checkboxes / multi-select. */
  function splitMultiValues(value) {
    const cleaned = cleanLabel(value)
    if (!cleaned) return []
    const parts = cleaned
      .split(/\s*(?:,|;|\/|\+|\&|\band\b)\s*/i)
      .map(cleanLabel)
      .filter(Boolean)
    return parts.length > 0 ? parts : [cleaned]
  }

  function choiceFitsAnswer(answer, option) {
    const a = normalizeLabel(answer)
    const b = normalizeLabel(option)
    if (!a || !b || isOtherOption(b)) return false
    if (a === b) return true
    // Long-text / N/A style answers → Yes/No when the question is binary.
    const polar = yesNoPolarity(answer)
    if (polar && (b === 'yes' || b === 'no') && polar === b) return true
    const answerYears = yearsIn(answer)
    const optionYears = yearsIn(option)
    if (answerYears.length > 0 && optionYears.length > 0) {
      return answerYears.some((year) => optionYears.includes(year))
    }
    if (/^\d+$/.test(a) || /^\d+$/.test(b)) return a === b
    if (YEAR_STATUS.test(answer) && YEAR_STATUS.test(option)) {
      const aKey = (answer.match(YEAR_STATUS) || [''])[0].toLowerCase()
      const bKey = (option.match(YEAR_STATUS) || [''])[0].toLowerCase()
      if (aKey && bKey && (aKey.includes(bKey) || bKey.includes(aKey))) return true
    }
    // Prefix match only when the leftover is empty — never treat
    // "political science design" as a hit on "political science" alone.
    if (a.length >= 4 && b.length >= 4) {
      if (a.startsWith(b) && !a.slice(b.length).trim()) return true
      if (b.startsWith(a) && !b.slice(a.length).trim()) return true
    }
    return false
  }

  function optionFit(options, value, selected) {
    const labels = Array.isArray(options) ? options.map(cleanLabel).filter(Boolean) : []
    const picks = []
    const parts = []
    if (Array.isArray(selected) && selected.length > 0) {
      selected.forEach((item) => {
        const part = cleanLabel(item)
        if (part) parts.push(part)
      })
    }
    splitMultiValues(value).forEach((part) => {
      if (part && !parts.includes(part)) parts.push(part)
    })
    if (parts.length === 0) return { score: 0, pick: '', picks: [], otherText: '' }
    for (const part of parts) {
      const hit = labels.find((option) => choiceFitsAnswer(part, option))
      if (hit && !picks.includes(hit)) picks.push(hit)
    }
    if (picks.length === 0) return { score: 0, pick: '', picks: [], otherText: '' }
    return {
      score: picks.length > 1 ? 98 : 100,
      pick: picks[0],
      picks,
      otherText: '',
    }
  }

  function otherIsPlausible(questionLabel, options, value) {
    const cleaned = cleanLabel(value)
    if (!cleaned) return false
    if (cleaned.length > 40) return false
    if (/\?$/.test(cleaned)) return false
    if (normalizeLabel(cleaned) === normalizeLabel(questionLabel)) return false
    if (yesNoPolarity(cleaned)) return false
    const labels = Array.isArray(options) ? options.map(cleanLabel).filter(Boolean) : []
    if (!labels.some((option) => isOtherOption(option))) return false
    if (looksLikeYearQuestion(questionLabel, labels)) {
      return yearsIn(cleaned).length > 0 || YEAR_STATUS.test(cleaned)
    }
    // Open-ended Other is fine for short custom answers when the list is not a
    // year/class set. Long essays / question echoes do not belong in Other.
    return cleaned.length <= 40
  }

  function valueIsBareNumber(value) {
    const text = cleanText(value)
    return /^\d[\d\s().+-]*$/.test(text) && /\d/.test(text) && !/[a-z]/i.test(text)
  }

  function questionWantsNumber(label) {
    const hay = normalizeLabel(label)
    return /\b(phone|mobile|cell|telephone|tel|zip|postal|postcode|year|grade|age|dob|birth|birthday|number|how many|quantity|count|extension|ssn|id)\b/.test(
      hay,
    )
  }

  function wordCount(value) {
    return cleanText(value).split(/\s+/).filter(Boolean).length
  }

  function looksLikeShortStructuredField(label) {
    const hay = normalizeLabel(label)
    if (!hay) return false
    if (
      /\b(suid|student id|employee id|badge id|ssn|dob|zip|postal|phone|email|payee|purchaser|amount)\b/.test(
        hay,
      )
    ) {
      return true
    }
    if (looksLikeOpenResponse(label)) return false
    return (
      hay.length <= 72 &&
      /\b(name|id|uid|number|code|title|major|school|address|city|state|country|role)\b/.test(hay) &&
      !/\b(essay|describe|tell us|why|write|about yourself|roommate|personal statement)\b/.test(hay)
    )
  }

  function looksLikeFactualPrompt(label) {
    const hay = normalizeLabel(label)
    return /\b(how many|how much|how often|how long|per hour|per day|per week|api requests?|credentials?|passwords?|quota|rate limit|quantity|volume)\b/.test(
      hay,
    )
  }

  function openAskFamily(label) {
    const hay = normalizeLabel(label)
    if (!hay) return ''
    if (
      /\b(roommate|roommates|get to know|top \d|three things|things your roommates)\b/.test(hay)
    ) {
      return 'roommate'
    }
    if (/\b(research|thesis|dissertation)\b/.test(hay)) return 'research'
    if (
      /\b(personal statement|about yourself|tell us about yourself|describe yourself)\b/.test(hay)
    ) {
      return 'personal'
    }
    if (/\b(why do you|why are you|motivat)\b/.test(hay)) return 'motivation'
    return ''
  }

  function looksLikeOpenResponse(label) {
    const hay = normalizeLabel(label)
    // Identity / ID logistics stay short even when the help text is long.
    if (
      /\b(suid|student id|employee id|ssn|payee|purchaser name|email|phone|zip|postal)\b/.test(hay)
    ) {
      return false
    }
    if (looksLikeFactualPrompt(label)) return false
    if (openAskFamily(label)) return true
    return /\b(essay|note to|tell us about|personal statement|why do you|describe|write a|write an|anything else|about yourself)\b/.test(
      hay,
    )
  }

  function questionLabelSimilarity(questionLabel, answerLabel) {
    return questionSimilarity(questionLabel, answerLabel, '')
  }

  function asksAreCompatible(questionLabel, answerLabel) {
    const question = normalizeLabel(questionLabel)
    const saved = normalizeLabel(answerLabel)
    if (!question || !saved) return false
    if (question === saved) return true
    const questionFamily = openAskFamily(questionLabel)
    const savedFamily = openAskFamily(answerLabel)
    if (questionFamily && questionFamily === savedFamily) return true
    const labelScore = questionLabelSimilarity(questionLabel, answerLabel)
    if (labelScore >= 40) return true
    if (
      looksLikeOpenResponse(questionLabel) &&
      looksLikeOpenResponse(answerLabel) &&
      labelScore >= 28
    ) {
      return true
    }
    if (
      !looksLikeOpenResponse(questionLabel) &&
      !looksLikeOpenResponse(answerLabel) &&
      labelScore >= 25
    ) {
      return true
    }
    return false
  }

  function minUsableLength(label) {
    const hay = normalizeLabel(label)
    if (
      hay.length >= 80 ||
      /\b(write a|note to|personal statement|essay|describe yourself|why do you want|get to know)\b/.test(hay)
    ) {
      return 40
    }
    if (
      looksLikeOpenResponse(label) ||
      /\btop \d|list \d|three things|things your roommates|might like to know\b/.test(hay)
    ) {
      return 12
    }
    return 2
  }

  function maxUsableLength(label) {
    if (looksLikeOpenResponse(label)) return 4000
    const hay = normalizeLabel(label)
    if (looksLikeShortStructuredField(label)) {
      if (/\b(suid|student id|employee id|ssn|zip|postal|phone|email|id|uid)\b/.test(hay)) return 96
      if (/\bname\b/.test(hay)) return 100
      return 140
    }
    if (hay.length <= 72) return 280
    return 4000
  }

  function wantsFullPersonName(label) {
    const hay = normalizeLabel(label)
    // "First name" / "Last name" match /^[a-z]+ name$/ — those are split boxes,
    // not full-name prompts. A one-word "Hayoon" must still be usable there.
    if (
      /\b(first|given|fore|middle|last|family|sur|maiden)\s*names?\b/.test(hay) ||
      /\b(fname|lname|forename|surname)\b/.test(hay)
    ) {
      return false
    }
    return (
      /\b(full name|legal name|first and last|purchaser name|student name|applicant name|payee)\b/.test(
        hay,
      ) ||
      hay === 'name' ||
      /^(what is your |your )?name$/.test(hay) ||
      /^[a-z]+ name$/.test(hay)
    )
  }

  /** Refuse junk like "1" on essays; leave blank instead of guessing. */
  function valueUsableForQuestion(label, value) {
    const text = cleanText(value)
    if (!text) return false
    if (valueIsBareNumber(text) && !questionWantsNumber(label)) return false
    if (text.length < minUsableLength(label)) return false
    if (text.length > maxUsableLength(label)) return false
    // Full-name prompts need first + last — not a bare surname like "Song".
    if (wantsFullPersonName(label) && wordCount(text) < 2) return false
    // Short ID / name / payee boxes must not receive paragraph essays.
    if (
      looksLikeShortStructuredField(label) &&
      (wordCount(text) > 18 || (text.match(/[.!?]/g) || []).length >= 2)
    ) {
      return false
    }
    return true
  }

  /** Placeholder / form-closing boilerplate — never a real open answer. */
  function looksLikePlaceholderOrBoilerplate(value) {
    const text = cleanText(value)
    if (!text) return true
    if (/asdf|qwer|zxcv|lorem ipsum|test test|xxx{3,}|placeholder/i.test(text)) return true
    if (/(.)\1{5,}/i.test(text.replace(/\s+/g, ''))) return true
    if (/^thank you for your (interest|time)\b/i.test(text)) return true
    if (/^thanks for (your )?(interest|time)\b/i.test(text)) return true
    return false
  }

  /**
   * How well saved prose can serve an open / get-to-know ask.
   * Label overlap is separate — this is content fitness only.
   */
  function openContentFitness(value) {
    const text = cleanText(value)
    if (!text) return 0
    if (looksLikePlaceholderOrBoilerplate(text)) return 0
    if (looksLikeWeakOpenAnswer(text)) return 0
    let score = 35
    if (text.length >= 80) score += 15
    if (text.length >= 180) score += 15
    if (text.length >= 320) score += 10
    if (/\b(i|i'm|i’m|i’ve|i've|my|me)\b/i.test(text)) score += 15
    if ((text.match(/[.!?]/g) || []).length >= 2) score += 10
    if (/^(dear|hi\b|hello)\b/i.test(text)) score += 10
    return Math.max(0, Math.min(100, score))
  }

  /** Thin offline rail: content that is not usable prose for an open ask. */
  function looksLikeWeakOpenAnswer(value) {
    const text = cleanText(value)
    if (!text) return true
    if (looksLikePlaceholderOrBoilerplate(text)) return true
    if (text.length < 40) return true
    if ((text.match(/!/g) || []).length >= 3) return true
    if (/!{2,}|\?{2,}/.test(text) && text.length < 100) return true
    const letters = (text.match(/[a-zA-Z\u00c0-\u024f]/g) || []).length
    if (letters < 24) return true
    const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean)
    const linkLines = lines.filter((line) =>
      /https?:\/\//i.test(line) ||
      /\b[\w.-]+\.(com|org|edu|net|io|co)\b/i.test(line),
    )
    if (lines.length >= 2 && linkLines.length >= Math.ceil(lines.length * 0.6)) return true
    if (linkLines.length >= 3 && letters < 200) return true
    return false
  }

  function questionSimilarity(questionLabel, answerLabel, answerValue) {
    const qTokens = contentTokens(questionLabel)
    const aLabelTokens = contentTokens(answerLabel)
    const aValueTokens = contentTokens(answerValue)
    const aTokens = [...aLabelTokens, ...aValueTokens]
    if (qTokens.length === 0 || aTokens.length === 0) return 0
    const aSet = new Set(aTokens)
    const aLabelSet = new Set(aLabelTokens)
    const shared = qTokens.filter((token) => aSet.has(token)).length
    const sharedInLabel = qTokens.filter((token) => aLabelSet.has(token)).length
    let score = Math.round((shared / Math.max(qTokens.length, 1)) * 70)
    // Overlap on the saved question title matters more than words inside the answer body.
    score += Math.round((sharedInLabel / Math.max(qTokens.length, 1)) * 40)
    const qYear = looksLikeYearQuestion(questionLabel, [])
    const aYear =
      yearsIn(answerValue).length > 0 ||
      yearsIn(answerLabel).length > 0 ||
      contentTokens(answerLabel).some((token) => YEAR_WORDS.has(token)) ||
      YEAR_STATUS.test(answerLabel) ||
      YEAR_STATUS.test(answerValue || '')
    if (qYear && aYear) score += 35
    if (qYear && !aYear) score -= 25
    if (normalizeLabel(questionLabel) === normalizeLabel(answerLabel)) score += 25
    return Math.max(0, Math.min(100, score))
  }

  function scoreAnswerForQuestion(question, answer) {
    const labelScore = questionSimilarity(question.label, answer.label, answer.value)
    if (question.target === 'choice' || (question.options || []).length > 0) {
      const fit = optionFit(question.options, answer.value, answer.selected)
      if (fit.score > 0) {
        return {
          score: Math.min(100, Math.round(fit.score * 0.65 + labelScore * 0.35)),
          relation: 'same',
          value: fit.picks.join(', ') || fit.pick,
          picks: fit.picks,
        }
      }
      if (otherIsPlausible(question.label, question.options, answer.value) && labelScore >= 45) {
        return {
          score: Math.min(100, Math.round(55 + labelScore * 0.35)),
          relation: 'same',
          value: cleanLabel(answer.value),
          otherText: cleanLabel(answer.value),
        }
      }
      // Never offer "similar essay → Populate" on Yes/No / multiple choice.
      // Either an option matches, or we leave it blank.
      return { score: labelScore, relation: 'none', value: '' }
    }
    if (!valueUsableForQuestion(question.label, answer.value)) {
      return { score: 0, relation: 'none', value: '' }
    }
    const open = looksLikeOpenResponse(question.label)
    const fitness = open ? openContentFitness(answer.value) : 100
    const weak = open && (fitness < 30 || looksLikeWeakOpenAnswer(answer.value))
    const compatible = asksAreCompatible(question.label, answer.label)
    // Rank open answers by ask overlap + content fitness — never let a
    // boilerplate "anything else" line beat a real personal essay.
    const ranked = open
      ? Math.min(100, Math.round(labelScore * 0.4 + fitness * 0.6))
      : labelScore
    if (labelScore >= 88 && !weak && normalizeLabel(question.label) === normalizeLabel(answer.label)) {
      return { score: Math.max(labelScore, ranked), relation: 'same', value: answer.value }
    }
    if (!compatible) {
      return { score: ranked || labelScore, relation: 'none', value: '' }
    }
    const longAnswer = String(answer.value || '').length >= 40
    if (!weak && longAnswer && labelScore >= 55) {
      return { score: ranked, relation: 'partial', value: answer.value }
    }
    if (!weak && open && longAnswer && labelScore >= 28) {
      return { score: Math.max(ranked, 48), relation: 'partial', value: answer.value }
    }
    // Same ask family can still be a draft when the saved wording differs
    // (roommate note ↔ top-3), even if raw label overlap is modest.
    if (open && !weak && fitness >= 70 && longAnswer && compatible) {
      return { score: Math.max(ranked, 52), relation: 'partial', value: answer.value }
    }
    if (!weak && compatible && labelScore >= 25) {
      return { score: Math.max(ranked, 48), relation: 'partial', value: answer.value }
    }
    return { score: ranked || labelScore, relation: 'none', value: '' }
  }

  function answerCatalog(profile) {
    const rows = []
    const slots = profile?.slots && typeof profile.slots === 'object' ? profile.slots : {}
    for (const [key, slot] of Object.entries(slots)) {
      if (!slot || typeof slot.value !== 'string' || !slot.value.trim() || slot.derived) continue
      rows.push({
        id: `slot:${key}`,
        label: cleanLabel(slot.question || slot.label || key).slice(0, 220),
        value: cleanText(slot.value).slice(0, 4000),
        kind: 'text',
        options: [],
        selected: [],
        slot: key,
      })
    }
    for (const answer of profile?.answers || []) {
      const value = cleanText(answer?.value || answer?.answer || '')
      if (!value || !answer) continue
      rows.push({
        id: String(answer.id || answer.label || rows.length),
        label: cleanLabel(answer.question || answer.label || '').slice(0, 220),
        value: value.slice(0, 4000),
        kind: answer.kind || 'text',
        options: Array.isArray(answer.options) ? answer.options.map(cleanLabel).filter(Boolean) : [],
        selected: Array.isArray(answer.selected)
          ? answer.selected.map(cleanLabel).filter(Boolean)
          : [],
        slot: answer.slot || null,
      })
    }
    return rows.slice(0, 80)
  }

  function matchPayload(profile, request) {
    const questions = []
    const texts = Array.isArray(request?.texts) ? request.texts : []
    const choices = Array.isArray(request?.choices) ? request.choices : []
    texts.forEach((field, index) => {
      if (!field || field.otherChoice || cleanText(field.current)) return
      const label = cleanLabel(field.label)
      if (!label) return
      questions.push({
        index: questions.length,
        target: 'text',
        targetIndex: index,
        kind: 'text',
        label,
        options: [],
      })
    })
    choices.forEach((group, index) => {
      if (!group || (Array.isArray(group.selected) && group.selected.length > 0)) return
      const label = cleanLabel(group.question)
      if (!label) return
      questions.push({
        index: questions.length,
        target: 'choice',
        targetIndex: index,
        kind: group.kind === 'checkbox' ? 'checkbox' : 'choice',
        label,
        options: Array.isArray(group.options) ? group.options.map(cleanLabel).filter(Boolean) : [],
      })
    })
    const catalog = answerCatalog(profile)
    const keep = new Set()
    for (const question of questions) {
      const ranked = catalog
        .map((answer, index) => ({ index, ...scoreAnswerForQuestion(question, answer) }))
        .sort((a, b) => b.score - a.score)
      for (const row of ranked.slice(0, 10)) {
        if (row.score >= 18) keep.add(row.index)
      }
      // Always keep a few recent rows so AI can still discover weak links.
      ranked.slice(0, 3).forEach((row) => keep.add(row.index))
    }
    if (keep.size === 0) {
      catalog.slice(0, 24).forEach((_, index) => keep.add(index))
    }
    const answers = [...keep]
      .sort((a, b) => a - b)
      .slice(0, 36)
      .map((index) => {
        const row = catalog[index]
        return {
          index,
          label: row.label,
          value: row.value,
          kind: row.kind,
          options: row.options,
          selected: row.selected,
        }
      })
    return { questions, answers, catalog }
  }

  function slotFilled(profile, field, heuristicValue, classifySlot) {
    if (!heuristicValue || typeof classifySlot !== 'function') return false
    return Boolean(classifySlot(field))
  }

  function mapChoiceValue(group, rawValue, rawValues) {
    const options = Array.isArray(group?.options) ? group.options.map(cleanLabel) : []
    const question = cleanLabel(group?.question)
    const values = []
    if (Array.isArray(rawValues)) {
      rawValues.forEach((item) => {
        splitMultiValues(item).forEach((part) => {
          if (part && !values.includes(part)) values.push(part)
        })
      })
    }
    splitMultiValues(rawValue).forEach((part) => {
      if (part && !values.includes(part)) values.push(part)
    })
    const picks = []
    const unmatched = []
    for (const value of values) {
      if (!value) continue
      const hit = options.find((option) => choiceFitsAnswer(value, option))
      if (hit) {
        if (!picks.includes(hit)) picks.push(hit)
      } else {
        unmatched.push(value)
      }
    }
    if (group?.kind === 'choice' && picks.length > 1) picks.length = 1
    let otherText = ''
    const otherOption = options.find((option) => isOtherOption(option))
    const custom = unmatched.filter((value) => otherIsPlausible(question, options, value))
    if (custom.length > 0 && otherOption && (group?.kind !== 'choice' || picks.length === 0)) {
      otherText = custom.join(', ')
      if (!picks.includes(otherOption)) picks.push(otherOption)
    }
    return { options: picks, otherText }
  }

  function bestLocalMatch(question, catalog) {
    let best = null
    catalog.forEach((answer, index) => {
      const scored = scoreAnswerForQuestion(question, answer)
      if (scored.relation === 'none') return
      if (!best || scored.score > best.score) {
        best = {
          ...scored,
          answerIndex: index,
          previousQuestion: answer.label,
        }
      }
    })
    return best
  }

  function validateAiMatch(question, catalog, match) {
    if (!match || !Number.isInteger(match.answer) || !catalog[match.answer]) return null
    const saved = catalog[match.answer]
    const aiValues = Array.isArray(match.values)
      ? match.values.map(cleanLabel).filter(Boolean)
      : []
    const value = cleanLabel(match.value) || (aiValues.length ? aiValues.join(', ') : '') || saved.value
    if (question.target === 'choice' || (question.options || []).length > 0) {
      if (match.relation === 'partial') return null
      const mapped = mapChoiceValue(
        { question: question.label, kind: question.kind, options: question.options },
        value,
        aiValues.length ? aiValues : undefined,
      )
      // Require a real option hit. Essay dumps into Other are not matches.
      if (mapped.options.length === 0 || (mapped.otherText && !mapped.options.some((opt) => !isOtherOption(opt)))) {
        if (!mapped.options.some((opt) => !isOtherOption(opt))) return null
      }
      const realPicks = mapped.options.filter((opt) => !isOtherOption(opt))
      if (realPicks.length === 0) return null
      // AI already judged ask+fit; keep a light render check only.
      const aiScore = typeof match.score === 'number' ? match.score : 70
      return {
        relation: 'same',
        score: Math.max(aiScore, 60),
        value: realPicks.join(', '),
        otherText: '',
        picks: realPicks,
        previousQuestion: saved.label,
        answerIndex: match.answer,
        fromAi: true,
      }
    }
    const candidate = match.relation === 'same' ? value || saved.value : saved.value
    if (!valueUsableForQuestion(question.label, candidate)) return null
    if (
      !asksAreCompatible(question.label, saved.label) &&
      normalizeLabel(question.label) !== normalizeLabel(saved.label)
    ) {
      return null
    }
    if (looksLikeOpenResponse(question.label)) {
      if (looksLikeWeakOpenAnswer(candidate) || openContentFitness(candidate) < 30) return null
    }
    const aiScore = typeof match.score === 'number' ? match.score : match.relation === 'same' ? 70 : 50
    if (match.relation === 'partial') {
      if (!valueUsableForQuestion(question.label, saved.value)) return null
      if (looksLikeWeakOpenAnswer(saved.value) || openContentFitness(saved.value) < 30) return null
      return {
        relation: 'partial',
        score: Math.max(aiScore, 45),
        value: saved.value,
        previousQuestion: saved.label,
        answerIndex: match.answer,
        fromAi: true,
      }
    }
    return {
      relation: 'same',
      score: Math.max(aiScore, 60),
      value: candidate,
      previousQuestion: saved.label,
      answerIndex: match.answer,
      fromAi: true,
    }
  }

  function localSameIsTrusted(question, local, isChoice) {
    if (!local || local.relation !== 'same' || !local.value) return false
    if (isChoice) return Array.isArray(local.picks) && local.picks.length > 0
    if (looksLikeWeakOpenAnswer(local.value)) return false
    if (normalizeLabel(question.label) === normalizeLabel(local.previousQuestion || '')) return true
    return local.score >= 88
  }

  function applyAnswerMatches(profile, request, heuristic, aiMatches, classifySlot) {
    const payload = matchPayload(profile, request)
    const catalog = payload.catalog
    // null = AI unavailable (offline fallback). [] = AI ran and abstained.
    const aiOnline = Array.isArray(aiMatches)
    const byQuestion = new Map()
    for (const match of aiOnline ? aiMatches : []) {
      if (!match || !Number.isInteger(match.question)) continue
      byQuestion.set(match.question, match)
    }

    const texts = []
    const choices = []
    const partials = []
    const heuristicTexts = new Map((heuristic?.texts || []).map((item) => [item.index, item]))
    const fields = Array.isArray(request?.texts) ? request.texts : []
    const groups = Array.isArray(request?.choices) ? request.choices : []

    for (const question of payload.questions) {
      const local = bestLocalMatch(question, catalog)
      const ai = validateAiMatch(question, catalog, byQuestion.get(question.index))
      const open = looksLikeOpenResponse(question.label)
      const isChoice = question.target === 'choice' || (question.options || []).length > 0

      // AI judges ask+fit when present. Trusted local same (exact essay / mapped
      // choices) still autofills if AI abstains or only offers partial.
      let chosen = null
      if (aiOnline) {
        if (ai && ai.relation === 'same') chosen = ai
        else if (localSameIsTrusted(question, local, isChoice)) chosen = local
        else if (ai && ai.relation === 'partial') chosen = ai
        else if (
          local &&
          local.relation === 'partial' &&
          local.score >= 48 &&
          !looksLikeWeakOpenAnswer(local.value)
        ) {
          chosen = local
        }
      } else {
        chosen =
          local && local.relation === 'same' && local.score >= 55
            ? local
            : local && local.relation === 'partial' && local.score >= 48
              ? local
              : null
      }

      // Prefer a strong similar essay over a weak exact slogan for open prompts.
      if (
        chosen?.relation === 'same' &&
        open &&
        looksLikeWeakOpenAnswer(chosen.value)
      ) {
        const partial =
          ai && ai.relation === 'partial' && String(ai.value || '').length >= 80
            ? ai
            : local && local.relation === 'partial' && String(local.value || '').length >= 80
              ? local
              : null
        chosen = partial
      }

      if (question.target === 'text') {
        const field = fields[question.targetIndex]
        const prior = heuristicTexts.get(question.targetIndex)
        if (prior && slotFilled(profile, field, prior.value, classifySlot)) {
          texts.push(prior)
          continue
        }
        if (
          chosen?.relation === 'same' &&
          chosen.value &&
          valueUsableForQuestion(question.label, chosen.value) &&
          !(open && looksLikeWeakOpenAnswer(chosen.value))
        ) {
          texts.push({ index: question.targetIndex, value: cleanText(chosen.value) })
          continue
        }
        if (
          chosen?.relation === 'partial' &&
          chosen.value &&
          valueUsableForQuestion(question.label, chosen.value) &&
          !looksLikeWeakOpenAnswer(chosen.value)
        ) {
          partials.push({
            kind: 'text',
            index: question.targetIndex,
            value: chosen.value,
            label: question.label,
            previousQuestion: chosen.previousQuestion || '',
            score: chosen.score,
          })
        }
        continue
      }

      const group = groups[question.targetIndex]
      if (chosen?.relation === 'same') {
        const mapped =
          chosen.picks || chosen.otherText
            ? { options: chosen.picks || [], otherText: chosen.otherText || '' }
            : mapChoiceValue(group, chosen.value)
        if (mapped.options.length > 0 || mapped.otherText) {
          choices.push({
            index: question.targetIndex,
            options: mapped.options,
            otherText: mapped.otherText,
          })
          continue
        }
      }
      // Choice questions never get similar/Populate cards.
    }

    for (const item of heuristic?.choices || []) {
      if (choices.some((row) => row.index === item.index)) continue
      if (partials.some((row) => row.kind === 'choice' && row.index === item.index)) continue
      const group = groups[item.index]
      if (!group) continue
      const mapped = mapChoiceValue(group, (item.options || []).join(', ') || item.otherText || '')
      // Preserve only heuristic fills that still map onto real options.
      if ((item.options || []).some((option) => !isOtherOption(option) && mapped.options.includes(option))) {
        choices.push({
          index: item.index,
          options: mapped.options.filter((option) => !isOtherOption(option) || mapped.otherText),
          otherText: mapped.otherText,
        })
      }
    }

    return { texts, choices, partials }
  }

  function bestQuestionMatch(profile, field, aiMatches) {
    const catalog = answerCatalog(profile)
    const question = {
      index: 0,
      target: 'text',
      targetIndex: 0,
      kind: 'text',
      label: cleanLabel(field?.label),
      options: [],
    }
    const local = bestLocalMatch(question, catalog)
    const ai = validateAiMatch(
      question,
      catalog,
      Array.isArray(aiMatches) ? aiMatches.find((match) => match?.question === 0) : null,
    )
    const chosen =
      local && local.relation === 'same' && local.score >= 55
        ? local
        : ai && ai.relation === 'same'
          ? ai
          : local || ai
    if (!chosen || chosen.relation === 'none') return null
    return {
      relation: chosen.relation,
      value: chosen.value,
      previousQuestion: chosen.previousQuestion || '',
      label: question.label,
      score: chosen.score,
    }
  }

  self.PadderAnswerMatch = {
    answerCatalog,
    matchPayload,
    applyAnswerMatches,
    bestQuestionMatch,
    bestLocalMatch,
    scoreAnswerForQuestion,
    choiceFitsAnswer,
    mapChoiceValue,
    splitMultiValues,
    otherIsPlausible,
    looksLikeYearOptions,
    looksLikeWeakOpenAnswer,
    looksLikePlaceholderOrBoilerplate,
    looksLikeOpenResponse,
    asksAreCompatible,
    openContentFitness,
    valueUsableForQuestion,
  }
})()

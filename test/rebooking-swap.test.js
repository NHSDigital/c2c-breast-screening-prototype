const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const express = require('express')
const nunjucks = require('nunjucks')
const router = require('../app/routes/rebooking')
const defaults = require('../app/data/session-data-defaults')

const templates = {
  'rebooking/rearrange-participants': fs.readFileSync(path.join(__dirname, '../app/views/rebooking/rearrange-participants.html'), 'utf8'),
  'rebooking/book-participants': fs.readFileSync(path.join(__dirname, '../app/views/rebooking/book-participants.html'), 'utf8'),
  'rebooking/book-participants-rearranged': fs.readFileSync(path.join(__dirname, '../app/views/rebooking/book-participants-rearranged.html'), 'utf8'),
  'rebooking/_slot-time.html': fs.readFileSync(path.join(__dirname, '../app/views/rebooking/_slot-time.html'), 'utf8'),
  'layout.html': '{% block header %}{% endblock %}{% block beforeContent %}{% endblock %}{% block content %}{% endblock %}{% block pageScripts %}{% endblock %}{% block footer %}{% endblock %}',
  'mission-1/current-iteration/includes/primary-navigation.html': '{% macro primaryNavigation() %}{% endmacro %}',
  '_macros/clinic-listing.html': '{% macro clinic_listing(clinics) %}{% endmacro %}'
}
const loader = new nunjucks.Loader()
loader.getSource = name => templates[name] ? { src: templates[name], path: name, noCache: true } : null
const env = new nunjucks.Environment(loader, { autoescape: true, throwOnUndefined: true })

async function setup (t, initialParticipants) {
  const participants = initialParticipants || Array.from({ length: 10 }, (_, index) => ({
    participantId: `p${index + 1}`,
    status: 'staged',
    display_name: `Participant ${index + 1}`,
    nhs_number: `Number ${index + 1}`,
    date_of_birth: `Date ${index + 1}`,
    age: 50 + index
  }))
  const data = { ...defaults, participants: { default: participants } }
  const app = express()
  app.use(express.urlencoded({ extended: true }))
  app.use((req, res, next) => {
    req.session = { data }
    res.render = (page, locals) => res.send(env.render(page, {
      ...locals, data, serviceName: 'Test', bsoName: 'Test', footer: () => ''
    }))
    next()
  })
  app.use(router)
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
  })
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}/rebooking/rearrange-participants`
  const post = values => fetch(url, {
    method: 'POST',
    body: new URLSearchParams(values.map(value => ['_swapParticipants', value])),
    redirect: 'manual'
  })
  return { data, participants, url, post }
}

function slotRows (html) {
  return [...html.matchAll(/<tr class="nhsuk-table__row">([\s\S]*?)<\/tr>/g)]
    .map(match => match[1])
    .filter(row => row.includes('nhsuk-checkboxes__input'))
}

test('swaps participants across the break and retains the order on refresh', async t => {
  const { data, participants, url, post } = await setup(t)
  const response = await post(['p2', '_unchecked', 'p8'])
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('location'), '/rebooking/rearrange-participants')
  const html = await (await fetch(url)).text()
  const rows = slotRows(html)
  assert.equal(rows.length, 10)
  assert.match(rows[1], /08:40[\s\S]*Participant 8[\s\S]*Number 8[\s\S]*Date 8[\s\S]*\(57 years\)/)
  assert.match(rows[7], /10:40[\s\S]*Participant 2[\s\S]*Number 2[\s\S]*Date 2[\s\S]*\(51 years\)/)
  assert.match(html, /09:20[\s\S]*to 10:20[\s\S]*Staff break/)
  assert.deepEqual(data.rebookingParticipantOrder, ['p1', 'p8', 'p3', 'p4', 'p5', 'p6', 'p7', 'p2', 'p9', 'p10'])
  assert.equal(participants[1].participantId, 'p2')

  const bookUrl = url.replace('/rearrange-participants', '/book-participants')
  const rearrangedBookPage = await (await fetch(`${bookUrl}-rearranged`)).text()
  const bookingRows = [...rearrangedBookPage.matchAll(/<tr class="nhsuk-table__row">([\s\S]*?)<\/tr>/g)]
    .map(match => match[1])
    .filter(row => row.includes('<td'))
    .map(row => row.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
  const expectedTimes = ['08:30 to 08:40', '08:40 to 08:50', '08:50 to 09:00', '09:00 to 09:10', '09:10 to 09:20',
    '10:20 to 10:30', '10:30 to 10:40', '10:40 to 10:50', '10:50 to 11:00', '11:00 to 11:10']
  assert.equal(bookingRows.length, 10)
  data.rebookingParticipantOrder.forEach((id, index) => {
    const participant = participants.find(item => item.participantId === id)
    assert.ok(bookingRows[index].startsWith(expectedTimes[index]), bookingRows[index])
    assert.ok(bookingRows[index].includes(participant.display_name), bookingRows[index])
  })
  const bookingPage = await (await fetch(bookUrl)).text()
  assert.doesNotMatch(bookingPage, /<th[^>]*>\s*Time\s*<\/th>/)

  participants[7].status = 'unstaged'
  const updatedRows = slotRows(await (await fetch(url)).text())
  assert.equal(updatedRows.length, 9)
  assert.doesNotMatch(updatedRows.join(''), /Participant 8</)
  assert.match(updatedRows[1], /Participant 3</)
})

test('rejects invalid selections without changing the order', async t => {
  const { data, post } = await setup(t)
  for (const selection of [[], ['p1'], ['p1', 'p2', 'p3'], ['p1', 'p1'], ['p1', 'unknown']]) {
    const response = await post(selection)
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.match(html, /Select 2 participants to swap their slots/)
    assert.match(slotRows(html)[0], /Participant 1</)
    assert.equal(data.rebookingParticipantOrder, undefined)
    if (selection.includes('p1')) {
      assert.match(slotRows(html)[0], /value="p1" checked/)
    }
  }
})

test('shows and swaps ten default participants in a fresh session without staging them', async t => {
  const initialParticipants = structuredClone(defaults.participants.default)
  const { data, participants, url, post } = await setup(t, initialParticipants)
  const bookUrl = url.replace('/rearrange-participants', '/book-participants')
  const bookingPage = await (await fetch(bookUrl)).text()
  const rearrangePage = await (await fetch(url)).text()
  const rows = slotRows(rearrangePage)
  assert.equal(rows.length, 10)
  assert.match(bookingPage, /You are booking 10 participants/)
  assert.match(bookingPage, /Show chosen participants/)
  assert.match(bookingPage, /href="06-booked"/)
  for (const participant of participants.slice(0, 10)) {
    assert.ok(bookingPage.includes(participant.display_name))
    assert.ok(rearrangePage.includes(participant.display_name))
    assert.equal(participant.status, 'unstaged')
  }
  assert.ok(!bookingPage.includes(participants[10].display_name))
  assert.equal(data.stagedCount, 0)

  assert.equal((await post([participants[0].participantId, participants[9].participantId])).status, 302)
  const swappedRows = slotRows(await (await fetch(url)).text())
  assert.ok(swappedRows[0].includes(participants[9].display_name))
  assert.ok(swappedRows[9].includes(participants[0].display_name))
  const swappedBookPage = await (await fetch(bookUrl)).text()
  assert.ok(swappedBookPage.indexOf(participants[9].display_name) < swappedBookPage.indexOf(participants[0].display_name))
  const rearrangedBookPage = await (await fetch(`${bookUrl}-rearranged`)).text()
  assert.ok(rearrangedBookPage.indexOf(participants[9].display_name) < rearrangedBookPage.indexOf(participants[0].display_name))
  assert.equal(data.rebookingParticipantOrder, undefined)

  participants[0].status = 'staged'
  participants[9].status = 'staged'
  const stagedRows = slotRows(await (await fetch(url)).text())
  assert.equal(stagedRows.length, 2)
  assert.ok(stagedRows[0].includes(participants[0].display_name))
  assert.ok(stagedRows[1].includes(participants[9].display_name))
  const stagedBookPage = await (await fetch(bookUrl)).text()
  assert.match(stagedBookPage, /You are booking 2 participants/)
  assert.doesNotMatch(stagedBookPage, /example participants/)
  assert.match(stagedBookPage, /href="06-booked"/)
})
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const express = require('express')
const nunjucks = require('nunjucks')
const router = require('../app/routes/mission-1')

const templates = {
  'mission-1/current-iteration/06-booked': fs.readFileSync(path.join(__dirname, '../app/views/mission-1/current-iteration/06-booked.html'), 'utf8'),
  'mission-1/current-iteration/rearrange-participants': fs.readFileSync(path.join(__dirname, '../app/views/mission-1/current-iteration/rearrange-participants.html'), 'utf8'),
  'mission-1/current-iteration/includes/day-list.html': fs.readFileSync(path.join(__dirname, '../app/views/mission-1/current-iteration/includes/day-list.html'), 'utf8'),
  'mission-1/current-iteration/includes/primary-navigation.html': '{% macro primaryNavigation() %}{% endmacro %}',
  'layout.html': '{% block header %}{% endblock %}{% block beforeContent %}{% endblock %}{% block content %}{% endblock %}{% block footer %}{% endblock %}'
}
const loader = new nunjucks.Loader()
loader.getSource = name => templates[name] ? { src: templates[name], path: name, noCache: true } : null
const env = new nunjucks.Environment(loader, { autoescape: true, throwOnUndefined: true })

async function setup (t, count = 10) {
  const participants = Array.from({ length: count }, (_, index) => ({
    participantId: `p${index + 1}`,
    status: 'staged',
    display_name: `Participant ${index + 1}`,
    nhs_number: `Number ${index + 1}`,
    date_of_birth: `Date ${index + 1}`
  }))
  const data = {
    participants,
    stagedCount: count,
    clinicTimespan: '1 September 2026',
    clinicId: 'Clinic ID',
    clinicName: 'Clinic',
    unitName: 'Unit',
    locationName: 'Location',
    rebookingParticipantOrder: ['p3', 'p2', 'p1']
  }
  const app = express()
  app.use(express.urlencoded({ extended: true }))
  app.use((req, res, next) => {
    req.session = { data }
    res.render = (page, locals) => res.send(env.render(page, {
      ...locals, data, serviceName: 'Test', bsoName: 'Test',
      footer: () => '', notificationBanner: options => new nunjucks.runtime.SafeString(`<div data-banner-type="${options.type}">${options.html}</div>`),
      actionLink: options => new nunjucks.runtime.SafeString(`<a href="${options.href}">${options.text}</a>`)
    }))
    next()
  })
  app.use(router)
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
  })
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}/mission-1/current-iteration/06-booked`
  const rearrangeUrl = url.replace('06-booked', 'rearrange-participants')
  const post = values => fetch(rearrangeUrl, {
    method: 'POST',
    body: new URLSearchParams(values.map(value => ['_swapParticipants', value])),
    redirect: 'manual'
  })
  return { data, participants, url, rearrangeUrl, post }
}

function participantRows (html) {
  return [...html.matchAll(/<tr class="nhsuk-table__row">([\s\S]*?)<\/tr>/g)]
    .map(match => match[1])
    .filter(row => row.includes('/mission-1/participants/'))
}

test('swaps booked slots across staff breaks and persists appointment details', async t => {
  const { data, participants, url, rearrangeUrl, post } = await setup(t)
  const initial = await (await fetch(url)).text()
  assert.equal(participantRows(initial).length, 10)
  assert.doesNotMatch(initial, /type="checkbox"|Swap participant slots|Confirm participant order/)
  assert.match(initial, /href="\/mission-1\/current-iteration\/rearrange-participants"[^>]*>\s*Change participant order/)
  assert.match(initial, /Download \.csv/)
  assert.equal((initial.match(/class="nhsuk-table__row slot is-staff-break"/g) || []).length, 2)
  assert.equal(participants[1].booked_appointment.time, '09:10')
  assert.equal(participants[7].booked_appointment.time, '10:30')

  const rearrange = await (await fetch(rearrangeUrl)).text()
  assert.equal(participantRows(rearrange).length, 10)
  assert.match(rearrange, /type="checkbox"/)
  assert.match(rearrange, /Swap participant slots/)
  assert.match(rearrange, /Confirm participant order/)
  assert.doesNotMatch(rearrange, /Download \.csv/)
  assert.doesNotMatch(rearrange, /Participant order updated/)

  const response = await post(['p2', '_unchecked', 'p8'])
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('location'), '/mission-1/current-iteration/rearrange-participants?_orderUpdated=1')
  assert.equal(participants[1].booked_appointment.time, '10:30')
  assert.equal(participants[7].booked_appointment.time, '09:10')
  assert.equal(participants[1].episode_stage, 'scheduled')

  const html = await (await fetch(`${rearrangeUrl}?_orderUpdated=1`)).text()
  assert.match(html, /data-banner-type="success"[\s\S]*Participant order updated/)
  const rows = participantRows(html)
  assert.match(rows[1], /09:10[\s\S]*Number 8[\s\S]*Participant 8[\s\S]*Date 8/)
  assert.match(rows[7], /10:30[\s\S]*Number 2[\s\S]*Participant 2[\s\S]*Date 2/)
  assert.match(html, /10:10[\s\S]*Staff break[\s\S]*10:20[\s\S]*Staff break/)
  assert.deepEqual(data.rebookingParticipantOrder, ['p3', 'p2', 'p1'])
  assert.equal(participants[1].participantId, 'p2')

  assert.equal((await post(['p2', 'p8'])).status, 302)
  const restored = participantRows(await (await fetch(rearrangeUrl)).text())
  assert.match(restored[1], /09:10[\s\S]*Number 2[\s\S]*Participant 2/)
  assert.equal(participants[1].booked_appointment.time, '09:10')
})

test('rejects invalid selections and retains the checked participants', async t => {
  const { data, url, post } = await setup(t)
  await fetch(url)
  for (const selection of [[], ['p1'], ['p1', 'p1'], ['p1', 'unknown']]) {
    const response = await post(selection)
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.match(html, /Select 2 participants to swap their slots/)
    assert.doesNotMatch(html, /Participant order updated/)
    assert.match(participantRows(html)[0], /Participant 1/)
    if (selection.includes('p1')) assert.match(participantRows(html)[0], /value="p1" checked/)
    assert.equal(data.missionOneBookedOrder, undefined)
    assert.equal(data.participants[0].booked_appointment.time, '09:00')
  }
})

test('shows a specific error when more than two participants are selected', async t => {
  const { data, post } = await setup(t)
  const response = await post(['p1', 'p2', '_unchecked', 'p3'])
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.match(html, /Too many participants selected\. Choose 2 participants to swap their slots\./)
  assert.doesNotMatch(html, /Participant order updated/)
  const rows = participantRows(html)
  for (const [index, id] of ['p1', 'p2', 'p3'].entries()) {
    assert.ok(rows[index].includes(`value="${id}" checked`))
  }
  assert.equal(data.missionOneBookedOrder, undefined)
})

test('confirms the current order without swapping selected participants', async t => {
  const { data, participants, url, post } = await setup(t, 2)
  assert.match(await (await fetch(url)).text(), /2 participants booked/)
  assert.equal((await post(['p1', 'p2'])).status, 302)

  const response = await fetch(url.replace('06-booked', 'confirm-participant-order'), {
    method: 'POST',
    body: new URLSearchParams([['_swapParticipants', 'p1'], ['_swapParticipants', 'p2']]),
    redirect: 'manual'
  })
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('location'), '/mission-1/current-iteration/06-booked?_orderConfirmed=1')
  const html = await (await fetch(`${url}?_orderConfirmed=1`)).text()
  assert.match(html, /Participant order confirmed/)
  assert.doesNotMatch(html, /2 participants booked/)
  assert.match(participantRows(html)[0], /09:00[\s\S]*Participant 2/)
  assert.match(participantRows(html)[1], /09:10[\s\S]*Participant 1/)
  assert.doesNotMatch(html, /type="checkbox"|Swap participant slots/)
  assert.deepEqual(data.missionOneBookedOrder, ['p2', 'p1'])
  assert.equal(participants[0].booked_appointment.time, '09:10')

  assert.equal((await post(['p1', 'p2'])).status, 302)
  const afterSwap = await (await fetch(url)).text()
  assert.match(afterSwap, /2 participants booked/)
  assert.doesNotMatch(afterSwap, /Participant order confirmed/)
})

test('handles an empty list and keeps newly staged participants in the list', async t => {
  const { data, participants, url, rearrangeUrl, post } = await setup(t, 2)
  await fetch(url)
  assert.equal((await post(['p1', 'p2'])).status, 302)
  participants.push({ participantId: 'p3', status: 'staged', display_name: 'Participant 3', nhs_number: 'Number 3', date_of_birth: 'Date 3' })
  const rows = participantRows(await (await fetch(rearrangeUrl)).text())
  assert.match(rows[0], /Participant 2/)
  assert.match(rows[2], /Participant 3/)
  await fetch(url)
  assert.equal(participants[2].booked_appointment.time, '09:20')

  participants.forEach(participant => { participant.status = 'unstaged' })
  const response = await post([])
  const html = await response.text()
  assert.match(html, /href="#swap-button"/)
  assert.equal(participantRows(html).length, 0)
  assert.equal(data.missionOneBookedOrder.length, 2)
})

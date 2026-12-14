const express = require('express')
const router = express.Router()

const page = 'rebooking/rearrange-participants'
const pageAlt = 'rebooking/rearrange-participants-alt'

function participantSelection (data) {
  const participants = Array.isArray(data.participants) ? data.participants : []
  const staged = participants.filter(participant => participant.status === 'staged')
  const selected = staged.length ? staged : participants.slice(0, 10)
  const selectedById = new Map(selected.map(participant => [participant.participantId, participant]))
  const orderKey = staged.length ? 'rebookingParticipantOrder' : 'rebookingExampleParticipantOrder'
  const order = Array.isArray(data[orderKey]) ? data[orderKey] : []
  const ordered = []

  for (const id of order) {
    if (selectedById.has(id)) {
      ordered.push(selectedById.get(id))
      selectedById.delete(id)
    }
  }

  ordered.push(...selectedById.values())
  return { participants: ordered, orderKey }
}

router.get(['/rebooking/book-participants', '/rebooking/book-participants-rearranged'], function (req, res) {
  const selection = participantSelection(req.session.data)
  const view = req.path.endsWith('-rearranged') ? 'rebooking/book-participants-rearranged' : 'rebooking/book-participants'
  res.render(view, {
    rebookingParticipants: selection.participants
  })
})

router.get('/rebooking/rearrange-participants', function (req, res) {
  const selection = participantSelection(req.session.data)
  res.render(page, {
    rearrangedParticipants: selection.participants,
    selectedParticipantIds: []
  })
})

router.get('/rebooking/rearrange-participants-alt', function (req, res) {
  const selection = participantSelection(req.session.data)
  res.render(pageAlt, {
    rearrangedParticipants: selection.participants
  })
})

router.post('/rebooking/rearrange-participants', function (req, res) {
  const selection = participantSelection(req.session.data)
  const participants = selection.participants
  const selected = [].concat(req.body._swapParticipants || []).filter(value => value !== '_unchecked')
  const indices = selected.map(id => participants.findIndex(participant => participant.participantId === id))

  if (selected.length !== 2 || indices.includes(-1) || indices[0] === indices[1]) {
    return res.render(page, {
      rearrangedParticipants: participants,
      selectedParticipantIds: selected,
      swapError: 'Select 2 participants to swap their slots'
    })
  }

  const [first, second] = indices
  const firstParticipant = participants[first]
  participants[first] = participants[second]
  participants[second] = firstParticipant
  req.session.data[selection.orderKey] = participants.map(participant => participant.participantId)
  res.redirect('/rebooking/rearrange-participants')
})

router.post('/rebooking/rearrange-participants-alt', function (req, res) {
  const selection = participantSelection(req.session.data)
  const participantIds = (req.body.participantOrder || '').split(',').filter(Boolean)
  
  if (participantIds.length === 0) {
    return res.redirect('/rebooking/rearrange-participants-alt')
  }
  
  const participantMap = new Map(selection.participants.map(p => [p.participantId, p]))
  const ordered = participantIds
    .map(id => participantMap.get(id))
    .filter(Boolean)
  
  req.session.data[selection.orderKey] = ordered.map(participant => participant.participantId)
  res.redirect('/rebooking/book-participants-rearranged')
})

module.exports = router
const express = require('express')
const { randomUUID } = require('crypto')
const router = express.Router()

const view = 'z-sketching/chunks-sketch'
const path = '/z-sketching/chunks-sketch'

function formatTime (totalMinutes) {
  const minutes = ((totalMinutes % 1440) + 1440) % 1440
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60

  return `${String(hours).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

function buildSlots (values) {
  const { start: startMinutes } = chunkTimeRange(values)
  const duration = Number(values.slotDuration)
  const count = Number(values.slotCount)
  const slotTypes = values.slotTypes || {}

  return Array.from({ length: count }, function (_, index) {
    const slotStart = startMinutes + (index * duration)
    const type = slotTypes[index] || {}

    return {
      index,
      startTime: formatTime(slotStart),
      endTime: formatTime(slotStart + duration),
      duration,
      isNonBookable: type.kind === 'nonBookable',
      isHold: type.kind === 'hold',
      isSpecialAppointment: type.kind === 'specialAppointment',
      reason: type.reason || null
    }
  })
}

function chunkTimeRange (values) {
  const start = values.startMinutes === undefined
    ? Number(values.startTime.slice(0, 2)) * 60 + Number(values.startTime.slice(2))
    : values.startMinutes
  const end = start + Number(values.slotDuration) * Number(values.slotCount)
  return { start, end }
}

function getChunks (sessionData) {
  const chunks = sessionData.chunksSketch || []
  chunks.forEach(function (chunk) {
    if (!chunk.id) chunk.id = randomUUID()
  })
  return chunks
}

function renderSchedule (storedChunks) {
  const chunks = storedChunks.map(function (values, index) {
    const slots = buildSlots(values)
    const { start, end } = chunkTimeRange(values)

    return {
      id: values.id,
      index,
      startTime: formatTime(start),
      startMinutes: start,
      endMinutes: end,
      endTime: slots[slots.length - 1].endTime,
      slots
    }
  }).sort((a, b) => a.startMinutes - b.startMinutes || a.index - b.index)

  let latestEnd = 0
  chunks.forEach(function (chunk, index) {
    if (index > 0 && chunk.startMinutes > latestEnd) {
      chunk.gapBefore = {
        startTime: formatTime(latestEnd),
        endTime: chunk.startTime,
        duration: chunk.startMinutes - latestEnd
      }
    }

    latestEnd = Math.max(latestEnd, chunk.endMinutes)
  })

  const sessionTime = chunks.length > 0
    ? { startTime: chunks[0].startTime, endTime: formatTime(latestEnd) }
    : null
  const totalSlots = chunks.reduce((total, chunk) => total + chunk.slots.length, 0)

  return { chunks, sessionTime, totalSlots }
}

function validateChunk (body) {
  const startTime = typeof body['start-time'] === 'string' ? body['start-time'].trim() : ''
  const endTime = typeof body['end-time'] === 'string' ? body['end-time'].trim() : ''
  const slotDuration = typeof body['slot-duration'] === 'string' ? body['slot-duration'].trim() : ''
  const errors = []
  const validTime = (time) => /^\d{4}$/.test(time) && Number(time.slice(0, 2)) <= 23 && Number(time.slice(2)) <= 59
  const validStart = validTime(startTime)
  const validEnd = validTime(endTime)
  const validDuration = /^[1-9]\d*$/.test(slotDuration)
  let slotCount = ''

  if (!validStart) {
    errors.push('Enter a valid start time using 4 digits in 24-hour format, for example 0830.')
  }

  if (!validEnd) {
    errors.push('Enter a valid end time using 4 digits in 24-hour format, for example 1300.')
  }

  if (!validDuration) {
    errors.push('Enter a duration as a whole number of minutes from 1.')
  }

  if (validStart && validEnd) {
    const startMinutes = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(2))
    const endMinutes = Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(2))

    if (endMinutes <= startMinutes) {
      errors.push('Enter an end time after the start time on the same day.')
    } else if (validDuration) {
      slotCount = Math.floor((endMinutes - startMinutes) / Number(slotDuration))
      if (slotCount === 0) {
        errors.push('The time between the start and end must fit at least one slot.')
      }
    }
  }

  return {
    values: {
      startTime,
      endTime,
      slotDuration,
      slotCount: String(slotCount)
    },
    errors
  }
}

router.get(path, function (req, res) {
  res.render(view, renderSchedule(getChunks(req.session.data)))
})

router.post(path, function (req, res) {
  const { values, errors } = validateChunk(req.body || {})
  const storedChunks = getChunks(req.session.data)

  if (errors.length === 0) {
    const range = chunkTimeRange(values)
    const overlaps = storedChunks.some(function (chunk) {
      const existing = chunkTimeRange(chunk)
      return range.start < existing.end && existing.start < range.end
    })

    if (overlaps) {
      errors.push('You’re trying to insert slots where slots already exist. Check your start time, end time and duration.')
    }
  }

  if (errors.length > 0) {
    return res.render(view, { errors, values, ...renderSchedule(storedChunks) })
  }

  const { startTime, slotDuration, slotCount } = values
  storedChunks.push({ startTime, slotDuration, slotCount, id: randomUUID() })
  req.session.data.chunksSketch = storedChunks

  res.render(view, {
    success: 'Chunk added successfully.',
    values,
    ...renderSchedule(storedChunks)
  })
})

function parseSelections (chunks, body, emptyError) {
  const submitted = (body || {}).computedSlots
  // The prototype kit submits '_unchecked' for each unchecked checkbox
  const selections = (submitted === undefined ? [] : [].concat(submitted))
    .filter(selection => selection !== '_unchecked')
  const errors = []
  const selectedByChunk = new Map()
  const chunksById = new Map(chunks.map(chunk => [chunk.id, chunk]))

  if (selections.length === 0) {
    errors.push(emptyError)
  } else {
    for (const selection of selections) {
      const match = typeof selection === 'string' && /^([0-9a-f-]+)-(0|[1-9]\d*)$/.exec(selection)
      const chunk = match && chunksById.get(match[1])
      const index = match && Number(match[2])

      if (!chunk || !Number.isSafeInteger(index) || index >= Number(chunk.slotCount)) {
        errors.push('Some selected slots are no longer available. Review the schedule and try again.')
        break
      }

      if (!selectedByChunk.has(chunk.id)) selectedByChunk.set(chunk.id, new Set())
      selectedByChunk.get(chunk.id).add(index)
    }
  }

  return { errors, selectedByChunk }
}

router.post(`${path}/delete-slots`, function (req, res) {
  const chunks = getChunks(req.session.data)
  const { errors, selectedByChunk } = parseSelections(chunks, req.body, 'Select at least one slot to delete.')

  if (errors.length > 0) {
    return res.render(view, { errors, ...renderSchedule(chunks) })
  }

  const remainingChunks = []
  chunks.forEach(function (chunk) {
    const selected = selectedByChunk.get(chunk.id)
    if (!selected) {
      remainingChunks.push(chunk)
      return
    }

    const { start } = chunkTimeRange(chunk)
    const duration = Number(chunk.slotDuration)
    const count = Number(chunk.slotCount)
    let runStart = null

    for (let index = 0; index <= count; index++) {
      if (index < count && !selected.has(index)) {
        if (runStart === null) runStart = index
      } else if (runStart !== null) {
        const startMinutes = start + runStart * duration
        const slotTypes = {}
        for (let oldIndex = runStart; oldIndex < index; oldIndex++) {
          const type = (chunk.slotTypes || {})[oldIndex]
          if (type) slotTypes[oldIndex - runStart] = type
        }

        remainingChunks.push({
          id: randomUUID(),
          startTime: formatTime(startMinutes).replace(':', ''),
          startMinutes,
          slotDuration: chunk.slotDuration,
          slotCount: String(index - runStart),
          slotTypes
        })
        runStart = null
      }
    }
  })

  const before = JSON.parse(JSON.stringify(chunks))
  req.session.data.chunksSketch = remainingChunks
  // Undo only applies while the schedule is unchanged since this delete
  req.session.data.chunksSketchUndo = {
    before,
    after: JSON.parse(JSON.stringify(remainingChunks))
  }
  res.redirect(path)
})

router.post(`${path}/undo-delete`, function (req, res) {
  const chunks = getChunks(req.session.data)
  const undo = req.session.data.chunksSketchUndo

  if (!undo || JSON.stringify(chunks) !== JSON.stringify(undo.after)) {
    return res.render(view, {
      errors: ['This delete can no longer be undone.'],
      ...renderSchedule(chunks)
    })
  }

  req.session.data.chunksSketch = undo.before
  delete req.session.data.chunksSketchUndo
  res.redirect(path)
})

// A missing type clears the slot; a missing reason means "Other"
function slotTypeHandler (type) {
  return function (req, res) {
    const chunks = getChunks(req.session.data)
    const { errors, selectedByChunk } = parseSelections(chunks, req.body, 'Select at least one slot.')

    if (errors.length > 0) {
      return res.render(view, { errors, ...renderSchedule(chunks) })
    }

    chunks.forEach(function (chunk) {
      const selected = selectedByChunk.get(chunk.id)
      if (!selected) return

      const slotTypes = { ...(chunk.slotTypes || {}) }
      selected.forEach(function (index) {
        if (type) {
          slotTypes[index] = { ...type }
        } else {
          delete slotTypes[index]
        }
      })
      chunk.slotTypes = slotTypes
    })

    req.session.data.chunksSketch = chunks
    res.redirect(path)
  }
}

const slotTypeRoutes = {
  'mark-special-appointment': { kind: 'specialAppointment' },
  'mark-hold-rebooking': { kind: 'hold', reason: 'rebooking' },
  'mark-hold-web-rebooking': { kind: 'hold', reason: 'online booking' },
  'mark-hold-technical-recall': { kind: 'hold', reason: 'technical recall' },
  'mark-hold-generic': { kind: 'hold' },
  'mark-staff-break': { kind: 'nonBookable', reason: 'staff break' },
  'mark-staff-meeting': { kind: 'nonBookable', reason: 'staff meeting' },
  'mark-admin': { kind: 'nonBookable', reason: 'admin' },
  'mark-downtime': { kind: 'nonBookable', reason: 'downtime' },
  'mark-non-bookable-generic': { kind: 'nonBookable' },
  'clear-slot-type': null
}

Object.entries(slotTypeRoutes).forEach(function ([action, type]) {
  router.post(`${path}/${action}`, slotTypeHandler(type))
})

module.exports = router
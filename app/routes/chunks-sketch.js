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

  return Array.from({ length: count }, function (_, index) {
    const slotStart = startMinutes + (index * duration)

    return {
      index,
      startTime: formatTime(slotStart),
      endTime: formatTime(slotStart + duration),
      duration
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
        endTime: chunk.startTime
      }
    }

    latestEnd = Math.max(latestEnd, chunk.endMinutes)
  })

  return { chunks }
}

function validateChunk (body) {
  const startTime = typeof body['start-time'] === 'string' ? body['start-time'].trim() : ''
  const slotDuration = typeof body['slot-duration'] === 'string' ? body['slot-duration'].trim() : ''
  const slotCount = typeof body['slot-count'] === 'string' ? body['slot-count'].trim() : ''
  const errors = []

  if (!/^\d{4}$/.test(startTime) || Number(startTime.slice(0, 2)) > 23 || Number(startTime.slice(2)) > 59) {
    errors.push('Enter a valid start time using 4 digits in 24-hour format, for example 0830.')
  }

  if (!/^[1-9]\d*$/.test(slotDuration)) {
    errors.push('Enter a duration as a whole number of minutes from 1.')
  }

  if (!/^[1-9]\d*$/.test(slotCount)) {
    errors.push('Enter the number of slots as a whole number from 1.')
  }

  return {
    values: {
      startTime,
      slotDuration,
      slotCount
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
      errors.push('This chunk overlaps an existing chunk. Choose a different start time, duration or number of slots.')
    }
  }

  if (errors.length > 0) {
    return res.render(view, { errors, values, ...renderSchedule(storedChunks) })
  }

  storedChunks.push({ ...values, id: randomUUID() })
  req.session.data.chunksSketch = storedChunks

  res.render(view, {
    success: 'Chunk added successfully.',
    values,
    ...renderSchedule(storedChunks)
  })
})

router.post(`${path}/delete-slots`, function (req, res) {
  const chunks = getChunks(req.session.data)
  const submitted = (req.body || {}).computedSlots
  // The prototype kit submits '_unchecked' for each unchecked checkbox
  const selections = (submitted === undefined ? [] : [].concat(submitted))
    .filter(selection => selection !== '_unchecked')
  const errors = []
  const selectedByChunk = new Map()
  const chunksById = new Map(chunks.map(chunk => [chunk.id, chunk]))

  if (selections.length === 0) {
    errors.push('Select at least one slot to delete.')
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
        remainingChunks.push({
          id: randomUUID(),
          startTime: formatTime(startMinutes).replace(':', ''),
          startMinutes,
          slotDuration: chunk.slotDuration,
          slotCount: String(index - runStart)
        })
        runStart = null
      }
    }
  })

  req.session.data.chunksSketch = remainingChunks
  res.redirect(path)
})

module.exports = router
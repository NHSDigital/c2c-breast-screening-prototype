const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const nunjucks = require('nunjucks')

const templates = {
  review: fs.readFileSync(path.join(__dirname, '../app/views/mission-1/current-iteration/05-review.html'), 'utf8'),
  'layout.html': '{% block header %}{% endblock %}{% block beforeContent %}{% endblock %}{% block content %}{% endblock %}{% block footer %}{% endblock %}',
  'mission-1/current-iteration/includes/primary-navigation.html': '{% macro primaryNavigation() %}{% endmacro %}',
  '_macros/clinic-listing.html': '{% macro clinic_listing(clinics) %}{% endmacro %}'
}
const loader = new nunjucks.Loader()
loader.getSource = name => templates[name] ? { src: templates[name], path: name, noCache: true } : null
const env = new nunjucks.Environment(loader, { autoescape: true })

test('uses singular slot only when one slot remains', () => {
  for (const [available, expected] of [[2, '0 slots'], [3, '1 slot'], [4, '2 slots']]) {
    const html = env.render('review', {
      data: { stagedCount: 2, clinicCapacityAvailable: available, participants: [] },
      footer: () => ''
    })
    assert.ok(html.includes(`will leave ${expected} available`))
  }
})

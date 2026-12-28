// A link opens a local preview only. No owner connection or model calls on this origin.
;(() => {
  const pattern = /^#run=([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})$/
  const key = 'flockwork.language'
  let ru = false
  try {
    ru = localStorage.getItem(key) === 'ru'
  } catch {
    /* Storage may be unavailable. */
  }
  const invalid = () =>
    ru
      ? 'Проверьте ссылку. Скопируйте её целиком из сообщения владельца.'
      : 'Check the link. Copy the entire link from the owner’s message.'
  let invite = ''
  function readFragment() {
    const hash = location.hash
    if (hash || location.search) history.replaceState(null, '', location.pathname)
    invite = pattern.exec(hash)?.[1] || ''
    return hash && !invite ? invalid() : ''
  }
  const error = readFragment()
  addEventListener('DOMContentLoaded', () => {
    const byId = (id) => document.getElementById(id)
    if (window.top !== window.self) {
      byId('intro').textContent = ru
        ? 'Откройте приглашение в отдельной вкладке браузера на Mac.'
        : 'Open this invitation in a separate browser tab on your Mac.'
      return
    }
    const field = byId('link')
    const form = byId('invite')
    const language = byId('language')
    const entries = Array.from(document.querySelectorAll('[data-ru]'), (el) => [el, el.textContent])
    function translate() {
      document.documentElement.lang = language.value = ru ? 'ru' : 'en'
      language.setAttribute('aria-label', ru ? 'Язык' : 'Language')
      for (const [el, en] of entries) el.textContent = ru ? el.dataset.ru : en
      document.title = 'Flockwork · ' + byId('heading').textContent
      field.placeholder = ru ? 'Вставьте ссылку из сообщения' : 'Paste the link from your message'
      if (invite)
        byId('intro').textContent = ru
          ? 'Проверьте задания на своём Mac. После подтверждения агенты используют ваши подписки, а владелец увидит прогресс и получит ответы.'
          : 'Review the tasks on your Mac. Once you confirm, agents will use your subscriptions. The owner will see progress and receive the responses.'
      if (byId('error').textContent) byId('error').textContent = invalid()
    }
    language.addEventListener('change', () => {
      ru = language.value === 'ru'
      try {
        localStorage.setItem(key, language.value)
      } catch {
        /* Keep the choice for this page. */
      }
      translate()
    })
    function render(message) {
      form.hidden = false
      byId('entry').hidden = !!invite
      field.disabled = !!invite
      field.value = ''
      translate()
      byId('help').hidden = true
      byId('local').hidden = !invite
      byId('error').textContent = message
    }
    let attempted = false
    function openPreview() {
      attempted = true
      location.assign('potok-workspace://invite/#run=' + invite)
    }
    render(error)
    // Some browsers require a second user gesture for a registered app scheme.
    // Keep the button available regardless of the result of this request.
    if (invite && navigator.platform.startsWith('Mac') && navigator.maxTouchPoints === 0) {
      addEventListener(
        'load',
        () =>
          setTimeout(() => {
            if (attempted || document.hidden || !invite) return
            try {
              openPreview()
            } catch {
              /* Use the button below. */
            }
          }, 300),
        { once: true },
      )
    }
    addEventListener('hashchange', () => render(readFragment()))
    field.addEventListener('input', () => {
      byId('error').textContent = ''
    })
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      if (!invite) {
        const input = field.value.trim()
        const match = pattern.exec(input.slice(input.indexOf('#')))
        if (
          !match ||
          ![
            location.origin,
            location.origin + '/',
            'http://127.0.0.1:4317/',
            'http://127.0.0.1:4317',
          ].includes(input.split('#')[0])
        ) {
          byId('error').textContent = invalid()
          field.focus()
          return
        }
        invite = match[1]
        render('')
      }
      byId('help').hidden = false
      openPreview()
    })
    byId('local').addEventListener('click', () => {
      attempted = true
      if (invite) location.assign('http://127.0.0.1:4317/#run=' + invite)
    })
  })
})()
